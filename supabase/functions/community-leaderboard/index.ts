import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const METHODOLOGY = {
  title: "Normalized Per-Member Engagement & Footprint Disclosure",
  formula:
    "Primary Rank = Verified Reward Points per Member (Total Approved Challenge Points / Registered Members). Tie-breaker = Lower Estimated kg CO2e per Active Logging Member.",
  why_normalized:
    "Dividing verified reward points and estimated emissions by member count prevents larger neighbourhoods from winning solely due to population size. Estimated CO2e and verified challenge reward points are always reported separately.",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  try {
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const [commRes, profRes, logsRes, evRes, rewRes] = await Promise.all([
      supabaseAdmin.from("communities").select("id, name, locality, description, is_demo").order("name"),
      supabaseAdmin.from("profiles").select("id, community_id"),
      supabaseAdmin.from("emission_logs").select("user_id, co2e_kg"),
      supabaseAdmin.from("evidence").select("user_id").eq("review_status", "approved"),
      supabaseAdmin.from("reward_transactions").select("user_id, points_delta"),
    ]);

    if (commRes.error) throw commRes.error;
    if (profRes.error) throw profRes.error;
    if (logsRes.error) throw logsRes.error;
    if (evRes.error) throw evRes.error;
    if (rewRes.error) throw rewRes.error;

    const userComm = new Map<string, string>();
    const memberCount = new Map<string, number>();
    for (const p of profRes.data || []) {
      if (p.community_id) {
        userComm.set(p.id, p.community_id);
        memberCount.set(p.community_id, (memberCount.get(p.community_id) || 0) + 1);
      }
    }

    const activeLoggers = new Map<string, Set<string>>();
    const totalCo2e = new Map<string, number>();
    for (const l of logsRes.data || []) {
      const cid = userComm.get(l.user_id);
      if (!cid) continue;
      if (!activeLoggers.has(cid)) activeLoggers.set(cid, new Set());
      activeLoggers.get(cid)!.add(l.user_id);
      totalCo2e.set(cid, (totalCo2e.get(cid) || 0) + Number(l.co2e_kg || 0));
    }

    const verifiedCount = new Map<string, number>();
    for (const ev of evRes.data || []) {
      const cid = userComm.get(ev.user_id);
      if (cid) verifiedCount.set(cid, (verifiedCount.get(cid) || 0) + 1);
    }

    const totalPoints = new Map<string, number>();
    for (const rt of rewRes.data || []) {
      const cid = userComm.get(rt.user_id);
      if (cid) totalPoints.set(cid, (totalPoints.get(cid) || 0) + Number(rt.points_delta || 0));
    }

    const enriched = (commRes.data || []).map((c) => {
      const members = memberCount.get(c.id) || 0;
      const loggers = activeLoggers.get(c.id)?.size || 0;
      const co2e = totalCo2e.get(c.id) || 0;
      const verified = verifiedCount.get(c.id) || 0;
      const pts = totalPoints.get(c.id) || 0;
      return {
        id: c.id,
        name: c.name,
        locality: c.locality,
        description: c.description,
        is_demo: Boolean(c.is_demo),
        member_count: members,
        active_logging_members: loggers,
        participation_rate_pct: members > 0 ? Math.round((loggers / members) * 1000) / 10 : 0,
        total_estimated_co2e_kg: Math.round(co2e * 100) / 100,
        avg_estimated_co2e_per_active_member: loggers > 0 ? Math.round((co2e / loggers) * 100) / 100 : null,
        verified_activities_count: verified,
        total_reward_points: pts,
        points_per_member: members > 0 ? Math.round((pts / members) * 100) / 100 : 0,
      };
    });

    enriched.sort((a, b) => {
      if (b.points_per_member !== a.points_per_member) return b.points_per_member - a.points_per_member;
      const aCo2 = a.avg_estimated_co2e_per_active_member ?? Number.POSITIVE_INFINITY;
      const bCo2 = b.avg_estimated_co2e_per_active_member ?? Number.POSITIVE_INFINITY;
      if (aCo2 !== bCo2) return aCo2 - bCo2;
      if (b.member_count !== a.member_count) return b.member_count - a.member_count;
      return a.name.localeCompare(b.name);
    });

    const ranked = enriched.map((row, idx) => ({ ...row, rank: idx + 1 }));

    return new Response(JSON.stringify({ methodology: METHODOLOGY, communities: ranked }), {
      status: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message || "Internal error" }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
});
