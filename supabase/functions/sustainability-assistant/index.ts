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

function summarizeLogs(logs: Array<{ activity_type: string; co2e_kg: number }>) {
  const total = logs.reduce((acc, r) => acc + Number(r.co2e_kg || 0), 0);
  const byCat = new Map<string, { activity_type: string; co2e_kg: number; count: number }>();
  for (const r of logs) {
    const cur = byCat.get(r.activity_type) || { activity_type: r.activity_type, co2e_kg: 0, count: 0 };
    cur.co2e_kg += Number(r.co2e_kg || 0);
    cur.count += 1;
    byCat.set(r.activity_type, cur);
  }
  const breakdown = [...byCat.values()]
    .map((c) => ({
      activity_type: c.activity_type,
      co2e_kg: Math.round(c.co2e_kg * 1000) / 1000,
      count: c.count,
      share_pct: total > 0 ? Math.round((c.co2e_kg / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.co2e_kg - a.co2e_kg);
  return { total_estimated_co2e_kg: Math.round(total * 1000) / 1000, entry_count: logs.length, category_breakdown: breakdown };
}

function offlineExplanation(context: {
  all_time: ReturnType<typeof summarizeLogs>;
  last_30_days: ReturnType<typeof summarizeLogs>;
  verified_activities_count: number;
  reward_points_balance: number;
}) {
  const all = context.all_time;
  if (!all.category_breakdown.length || all.total_estimated_co2e_kg <= 0) {
    return "You do not have any logged activities yet in EcoTrack, so there are no calculated estimated CO2e emissions to break down. Start by logging an electricity reading or a commute in Carbon Tracker.";
  }
  const top = all.category_breakdown[0];
  const label = top.activity_type.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  const lines = [
    `Summary from your recorded EcoTrack data (all-time total: ${all.total_estimated_co2e_kg.toFixed(2)} kg estimated CO2e across ${all.entry_count} entries; last 30 days: ${context.last_30_days.total_estimated_co2e_kg.toFixed(2)} kg estimated CO2e):`,
    "",
    `1. Largest emission category: ${label} accounts for ${top.co2e_kg.toFixed(2)} kg estimated CO2e (${top.share_pct}% of your recorded total across ${top.count} entries).`,
  ];
  if (all.category_breakdown.length > 1) {
    const others = all.category_breakdown
      .slice(1)
      .map((b) => `${b.activity_type.replace(/_/g, " ")}: ${b.co2e_kg.toFixed(2)} kg (${b.share_pct}%)`)
      .join(", ");
    lines.push(`2. Other recorded categories: ${others}.`);
  }
  lines.push(
    "",
    `Verification note: You have ${context.verified_activities_count} admin-verified activity submission(s) and ${context.reward_points_balance} reward points. Estimated CO2e figures reflect recorded inputs multiplied by documented factors and are not certified carbon credits.`
  );
  return lines.join("\n");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return jsonResp(405, { error: "Method not allowed." });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const geminiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
    const geminiModel = (Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash").trim() || "gemini-2.5-flash";

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) return jsonResp(401, { error: "Authentication required." });
    const userId = userData.user.id;

    const body = await req.json();
    const prompt = String(body.prompt || "").trim();
    if (prompt.length < 3) return jsonResp(400, { error: "Please enter a question of at least 3 characters." });
    if (prompt.length > 600) return jsonResp(400, { error: "Question exceeds maximum length of 600 characters." });

    const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
    const { count: recentCount } = await userClient
      .from("ai_recommendations")
      .select("id", { count: "exact", head: true })
      .gte("created_at", oneMinuteAgo);
    if ((recentCount ?? 0) >= 10) {
      return jsonResp(429, { error: "Rate limit exceeded (10 requests per minute). Please wait briefly." });
    }

    const thirtyDaysAgo = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    const [logsRes, evRes, rewRes] = await Promise.all([
      userClient.from("emission_logs").select("activity_type, co2e_kg, activity_date"),
      userClient.from("evidence").select("id").eq("review_status", "approved"),
      userClient.from("reward_transactions").select("points_delta"),
    ]);

    const allLogs = logsRes.data || [];
    const last30Logs = allLogs.filter((l) => String(l.activity_date) >= thirtyDaysAgo);
    const pointsBalance = (rewRes.data || []).reduce((acc, r) => acc + Number(r.points_delta || 0), 0);

    const context = {
      all_time: summarizeLogs(allLogs),
      last_30_days: summarizeLogs(last30Logs),
      verified_activities_count: (evRes.data || []).length,
      reward_points_balance: pointsBalance,
    };

    let provider = "offline-analytical-summary";
    let fallbackNotice: string | null = null;
    let responseText = "";

    if (geminiKey) {
      try {
        const gRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              system_instruction: {
                parts: [
                  {
                    text: "You are the EcoTrack Sustainability Assistant. Explain only the user's already-calculated database numbers in the JSON context and suggest practical reduction actions. Never invent emission factors, alter logs, or award points.",
                  },
                ],
              },
              contents: [
                {
                  role: "user",
                  parts: [{ text: `User question: ${prompt}\n\nAuthorized user summary JSON:\n${JSON.stringify(context)}` }],
                },
              ],
              generationConfig: { temperature: 0.3, maxOutputTokens: 600 },
            }),
          }
        );
        if (!gRes.ok) throw new Error(`Gemini HTTP ${gRes.status}`);
        const gData = await gRes.json();
        const text = (gData.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || "").join("\n").trim();
        if (!text) throw new Error("Empty Gemini response");
        responseText = text;
        provider = `gemini:${geminiModel}`;
      } catch (err) {
        fallbackNotice = `Live Gemini API request could not complete (${(err as Error).message}); showing deterministic analytical summary.`;
        responseText = offlineExplanation(context);
      }
    } else {
      fallbackNotice = "GEMINI_API_KEY is not configured in Supabase Edge Function secrets; showing deterministic analytical summary from your recorded database totals.";
      responseText = offlineExplanation(context);
    }

    const { data: savedRec, error: saveErr } = await userClient
      .from("ai_recommendations")
      .insert({
        user_id: userId,
        prompt,
        response_text: responseText,
        provider,
        data_snapshot: context,
      })
      .select("id, prompt, response_text, provider, created_at")
      .single();

    if (saveErr) throw saveErr;

    return jsonResp(200, {
      ...savedRec,
      fallback_notice: fallbackNotice,
      data_snapshot: context,
    });
  } catch (err) {
    return jsonResp(500, { error: (err as Error).message || "Internal server error." });
  }
});
