"""Normalized community leaderboard calculation and transparent methodology disclosure."""

from __future__ import annotations

from typing import Any

LEADERBOARD_METHODOLOGY = {
    "title": "Normalized Per-Member Engagement & Footprint Disclosure",
    "formula": (
        "Primary Rank = Verified Reward Points per Member "
        "(Total Approved Challenge Points / Registered Members). "
        "Tie-breaker = Lower Estimated kg CO2e per Active Logging Member."
    ),
    "why_normalized": (
        "Dividing verified reward points and estimated emissions by member count prevents "
        "larger neighbourhoods from winning solely due to population size. Estimated CO2e "
        "and verified challenge reward points are always reported separately."
    ),
}


def rank_communities(raw_stats: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Compute normalized community metrics and rank communities fairly without
    exposing any individual member's private activity records.
    """
    enriched: list[dict[str, Any]] = []
    for item in raw_stats:
        members = int(item.get("member_count", 0))
        active_loggers = int(item.get("active_logging_members", 0))
        total_co2e = float(item.get("total_estimated_co2e_kg", 0.0))
        verified_count = int(item.get("verified_activities_count", 0))
        total_points = int(item.get("total_reward_points", 0))

        points_per_member = round(total_points / members, 2) if members > 0 else 0.0
        avg_co2e_per_active_member = (
            round(total_co2e / active_loggers, 2) if active_loggers > 0 else None
        )
        participation_rate_pct = round((active_loggers / members) * 100.0, 1) if members > 0 else 0.0

        enriched.append(
            {
                "id": item["id"],
                "name": item["name"],
                "locality": item["locality"],
                "description": item["description"],
                "is_demo": bool(item.get("is_demo", 0)),
                "member_count": members,
                "active_logging_members": active_loggers,
                "participation_rate_pct": participation_rate_pct,
                "total_estimated_co2e_kg": round(total_co2e, 2),
                "avg_estimated_co2e_per_active_member": avg_co2e_per_active_member,
                "verified_activities_count": verified_count,
                "total_reward_points": total_points,
                "points_per_member": points_per_member,
            }
        )

    enriched.sort(
        key=lambda row: (
            -row["points_per_member"],
            row["avg_estimated_co2e_per_active_member"]
            if row["avg_estimated_co2e_per_active_member"] is not None
            else float("inf"),
            -row["member_count"],
            row["name"],
        )
    )

    for idx, row in enumerate(enriched, start=1):
        row["rank"] = idx

    return enriched
