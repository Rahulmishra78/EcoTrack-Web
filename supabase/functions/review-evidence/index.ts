import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResp(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return jsonResp(405, { error: "Method not allowed." });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) return jsonResp(401, { error: "Authentication required." });

    const adminClient = createClient(supabaseUrl, serviceKey);
    const { data: reviewerProfile } = await adminClient
      .from("profiles")
      .select("id, role")
      .eq("id", userData.user.id)
      .single();

    if (!reviewerProfile || reviewerProfile.role !== "admin") {
      return jsonResp(403, { error: "Administrator privileges required." });
    }

    const body = await req.json();
    const evidenceId = String(body.evidence_id || "").trim();
    const decision = String(body.decision || "").trim();
    const reviewNote = String(body.review_note || "").trim();

    if (!evidenceId) return jsonResp(400, { error: "evidence_id is required." });
    if (decision !== "approved" && decision !== "rejected") {
      return jsonResp(400, { error: "Decision must be 'approved' or 'rejected'." });
    }
    if (reviewNote.length < 4) {
      return jsonResp(400, { error: "Please provide a clear review decision note (at least 4 characters)." });
    }

    const { data: ev, error: evErr } = await adminClient
      .from("evidence")
      .select("*, challenges(title, points)")
      .eq("id", evidenceId)
      .single();

    if (evErr || !ev) return jsonResp(404, { error: "Evidence submission not found." });
    if (ev.user_id === reviewerProfile.id) {
      return jsonResp(403, { error: "Reviewers cannot approve or reject their own evidence submission." });
    }
    if (ev.review_status !== "pending") {
      return jsonResp(400, { error: `Evidence has already been ${ev.review_status} and cannot be reviewed again.` });
    }

    const nowIso = new Date().toISOString();
    const { data: updatedEv, error: updErr } = await adminClient
      .from("evidence")
      .update({
        review_status: decision,
        reviewed_by: reviewerProfile.id,
        reviewed_at: nowIso,
        review_note: reviewNote.slice(0, 500),
      })
      .eq("id", evidenceId)
      .eq("review_status", "pending")
      .select("*")
      .single();

    if (updErr || !updatedEv) return jsonResp(400, { error: updErr?.message || "Could not update evidence." });

    let rewardTx = null;
    let rewardCreated = false;
    const chalTitle = ev.challenges?.title ?? "Challenge";
    const chalPoints = Number(ev.challenges?.points ?? 0);

    if (decision === "approved") {
      await adminClient
        .from("user_challenges")
        .update({ status: "completed", completed_at: nowIso })
        .eq("user_id", ev.user_id)
        .eq("challenge_id", ev.challenge_id);

      const idempotencyKey = `reward:evidence:${evidenceId}`;
      const { data: existingTx } = await adminClient
        .from("reward_transactions")
        .select("*")
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();

      if (existingTx) {
        rewardTx = existingTx;
      } else if (chalPoints > 0) {
        const { data: insertedTx, error: txErr } = await adminClient
          .from("reward_transactions")
          .insert({
            user_id: ev.user_id,
            points_delta: chalPoints,
            reason: `Approved challenge: ${chalTitle}`,
            evidence_id: evidenceId,
            challenge_id: ev.challenge_id,
            created_by: reviewerProfile.id,
            idempotency_key: idempotencyKey,
          })
          .select("*")
          .single();
        if (txErr) throw txErr;
        rewardTx = insertedTx;
        rewardCreated = true;
      }
    } else {
      await adminClient
        .from("user_challenges")
        .update({ status: "joined" })
        .eq("user_id", ev.user_id)
        .eq("challenge_id", ev.challenge_id)
        .eq("status", "submitted");
    }

    await adminClient.from("audit_logs").insert({
      actor_id: reviewerProfile.id,
      action: `evidence.${decision}`,
      target_type: "evidence",
      target_id: evidenceId,
      metadata: {
        citizen_id: ev.user_id,
        challenge_id: ev.challenge_id,
        review_note: reviewNote.slice(0, 200),
        reward_created: rewardCreated,
        points_awarded: decision === "approved" ? chalPoints : 0,
      },
    });

    return jsonResp(200, {
      evidence: updatedEv,
      reward_transaction: rewardTx,
      reward_created: rewardCreated,
    });
  } catch (err) {
    return jsonResp(500, { error: (err as Error).message || "Internal server error." });
  }
});
