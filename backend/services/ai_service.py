"""Server-side AI sustainability assistant with strict integrity boundaries."""

from __future__ import annotations

import json
import sqlite3
import time
import urllib.error
import urllib.request
import uuid
from collections import defaultdict
from typing import Any

from backend.auth import utc_now_iso
from backend.config import Settings
from backend.services.activity_service import get_dashboard_summary


class RateLimitError(RuntimeError):
    """Raised when a user exceeds the AI assistant request rate limit."""


# Sliding-window per-user rate limit: max 10 requests per 60 seconds
_RATE_BUCKETS: dict[str, list[float]] = defaultdict(list)
RATE_LIMIT_MAX = 10
RATE_LIMIT_WINDOW_SEC = 60.0


def _check_rate_limit(user_id: str) -> None:
    now = time.monotonic()
    window = [t for t in _RATE_BUCKETS[user_id] if now - t < RATE_LIMIT_WINDOW_SEC]
    if len(window) >= RATE_LIMIT_MAX:
        _RATE_BUCKETS[user_id] = window
        raise RateLimitError("Rate limit exceeded (10 requests per minute). Please wait briefly.")
    window.append(now)
    _RATE_BUCKETS[user_id] = window


def _build_authorized_context(conn: sqlite3.Connection, user_id: str) -> dict[str, Any]:
    """Fetch ONLY the authenticated user's already-calculated data from SQLite."""
    summary_30d = get_dashboard_summary(conn, user_id, period="30d", granularity="weekly")
    summary_all = get_dashboard_summary(conn, user_id, period="all", granularity="monthly")
    return {
        "last_30_days": {
            "total_estimated_co2e_kg": summary_30d["estimated_emissions"]["total_co2e_kg"],
            "entry_count": summary_30d["estimated_emissions"]["entry_count"],
            "category_breakdown": summary_30d["estimated_emissions"]["category_breakdown"],
        },
        "all_time": {
            "total_estimated_co2e_kg": summary_all["estimated_emissions"]["total_co2e_kg"],
            "entry_count": summary_all["estimated_emissions"]["entry_count"],
            "category_breakdown": summary_all["estimated_emissions"]["category_breakdown"],
        },
        "verified_activities_count": summary_all["verified_activities_count"],
        "reward_points_balance": summary_all["reward_points_balance"],
    }


def _offline_analytical_explanation(prompt: str, context: dict[str, Any]) -> str:
    """
    Deterministic analytical explanation using ONLY database-calculated totals.
    Never invents emission factors or alters records.
    """
    all_time = context["all_time"]
    last_30 = context["last_30_days"]
    breakdown = all_time["category_breakdown"]
    total = all_time["total_estimated_co2e_kg"]

    if not breakdown or total <= 0:
        return (
            "You do not have any logged activities yet in EcoTrack, so there are no calculated "
            "estimated CO2e emissions to break down. Start by logging an electricity reading or a "
            "commute in the Carbon Calculator; each entry will display its official emission factor, "
            "unit, geography, and source."
        )

    top = breakdown[0]
    cat_label = top["activity_type"].replace("_", " ").title()
    lines = [
        f"Summary from your recorded EcoTrack data (all-time total: {total:.2f} kg estimated CO2e across "
        f"{all_time['entry_count']} entries; last 30 days: {last_30['total_estimated_co2e_kg']:.2f} kg estimated CO2e):",
        "",
        f"1. Largest emission category: {cat_label} accounts for {top['co2e_kg']:.2f} kg estimated CO2e "
        f"({top['share_pct']}% of your recorded total across {top['count']} entries).",
    ]

    if len(breakdown) > 1:
        others = ", ".join(
            f"{b['activity_type'].replace('_', ' ').title()}: {b['co2e_kg']:.2f} kg ({b['share_pct']}%)"
            for b in breakdown[1:]
        )
        lines.append(f"2. Other recorded categories: {others}.")

    lines.append("")
    lines.append("Practical next actions based on your highest category:")
    if top["activity_type"] == "electricity":
        lines.extend(
            [
                "- Raise cooling setpoints to 24–26°C, clean AC filters monthly, and switch off standby loads.",
                "- Consider joining the '24°C Cooling & Standby Audit' challenge and submitting meter/setpoint evidence for verified reward points.",
            ]
        )
    elif top["activity_type"] in ("petrol", "diesel"):
        lines.extend(
            [
                "- Shift short solo car trips to city bus or suburban rail where available, or bundle errands to cut total kilometres.",
                "- Log any transit shifts accurately and submit tickets under the 'Public Transit Commute Week' challenge.",
            ]
        )
    else:
        lines.extend(
            [
                "- Continue prioritizing shared rail and bus commutes over private fuel-powered trips.",
                "- Track household electricity alongside transit to spot seasonal peaks before claiming reductions.",
            ]
        )

    lines.extend(
        [
            "",
            f"Note on verification: You currently have {context['verified_activities_count']} admin-verified "
            f"activity submission(s) and {context['reward_points_balance']} reward points. "
            "Estimated CO2e figures reflect recorded activity inputs multiplied by documented factors and are not certified carbon credits.",
        ]
    )
    return "\n".join(lines)


def _call_gemini_api(settings: Settings, prompt: str, context: dict[str, Any]) -> str:
    system_instruction = (
        "You are the EcoTrack Sustainability Assistant. Your ONLY job is to explain the user's "
        "already-calculated database emissions data and suggest practical, realistic carbon-reduction habits. "
        "STRICT RULES: "
        "1. NEVER invent emission factors or calculate new authoritative totals from scratch; cite only numbers provided in the JSON context. "
        "2. Distinguish 'estimated CO2e' from 'verified activities' and 'reward points'. Never call reward points certified carbon credits. "
        "3. Do not claim a reduction occurred unless comparable periods exist in the context. "
        "4. You cannot edit logs, approve evidence, or award points."
    )
    user_content = (
        f"User question: {prompt}\n\n"
        f"Authorized user summary JSON (computed deterministically from SQLite):\n"
        f"{json.dumps(context, indent=2)}"
    )
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.gemini_model}:generateContent?key={settings.gemini_api_key}"
    )
    body = json.dumps(
        {
            "system_instruction": {"parts": [{"text": system_instruction}]},
            "contents": [{"role": "user", "parts": [{"text": user_content}]}],
            "generationConfig": {"temperature": 0.3, "maxOutputTokens": 600},
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    candidates = data.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini returned no candidates.")
    parts = candidates[0].get("content", {}).get("parts", [])
    text = "\n".join(p.get("text", "") for p in parts if p.get("text")).strip()
    if not text:
        raise RuntimeError("Gemini returned an empty response.")
    return text


def generate_explanation(
    conn: sqlite3.Connection,
    settings: Settings,
    *,
    user_id: str,
    prompt: str,
) -> dict[str, Any]:
    clean_prompt = (prompt or "").strip()
    if len(clean_prompt) < 3:
        raise ValueError("Please enter a question of at least 3 characters.")
    if len(clean_prompt) > 600:
        raise ValueError("Question exceeds maximum length of 600 characters.")

    _check_rate_limit(user_id)
    context = _build_authorized_context(conn, user_id)

    provider = "offline-analytical-summary"
    fallback_notice = None
    if settings.gemini_api_key:
        try:
            response_text = _call_gemini_api(settings, clean_prompt, context)
            provider = f"gemini:{settings.gemini_model}"
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, RuntimeError) as exc:
            fallback_notice = (
                f"Live Gemini API request could not complete ({type(exc).__name__}); "
                "showing deterministic analytical summary from your recorded data."
            )
            response_text = _offline_analytical_explanation(clean_prompt, context)
    else:
        fallback_notice = (
            "GEMINI_API_KEY is not configured in server environment; "
            "showing deterministic analytical summary from your recorded database totals."
        )
        response_text = _offline_analytical_explanation(clean_prompt, context)

    rec_id = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO ai_recommendations (id, user_id, prompt, response_text, provider, data_snapshot_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (rec_id, user_id, clean_prompt, response_text, provider, json.dumps(context), now),
    )
    conn.commit()

    return {
        "id": rec_id,
        "prompt": clean_prompt,
        "response_text": response_text,
        "provider": provider,
        "fallback_notice": fallback_notice,
        "data_snapshot": context,
        "created_at": now,
    }


def list_recommendation_history(conn: sqlite3.Connection, user_id: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT id, prompt, response_text, provider, created_at
        FROM ai_recommendations
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 20
        """,
        (user_id,),
    ).fetchall()
    return [dict(r) for r in rows]
