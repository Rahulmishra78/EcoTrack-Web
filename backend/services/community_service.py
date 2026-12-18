"""Community membership and privacy-safe aggregate leaderboard service."""

from __future__ import annotations

import sqlite3
from typing import Any

from backend.domain.leaderboard import LEADERBOARD_METHODOLOGY, rank_communities
from backend.domain.rewards import record_audit_log


def list_communities_and_leaderboard(conn: sqlite3.Connection) -> dict[str, Any]:
    """
    Aggregate community metrics only. Never exposes individual member emails or
    individual activity records.
    """
    rows = conn.execute(
        """
        SELECT
            c.id,
            c.name,
            c.locality,
            c.description,
            c.is_demo,
            (SELECT COUNT(*) FROM profiles p WHERE p.community_id = c.id) AS member_count,
            (
                SELECT COUNT(DISTINCT el.user_id)
                FROM emission_logs el
                JOIN profiles p ON p.id = el.user_id
                WHERE p.community_id = c.id
            ) AS active_logging_members,
            (
                SELECT COALESCE(SUM(el.co2e_kg), 0.0)
                FROM emission_logs el
                JOIN profiles p ON p.id = el.user_id
                WHERE p.community_id = c.id
            ) AS total_estimated_co2e_kg,
            (
                SELECT COUNT(*)
                FROM evidence ev
                JOIN profiles p ON p.id = ev.user_id
                WHERE p.community_id = c.id AND ev.review_status = 'approved'
            ) AS verified_activities_count,
            (
                SELECT COALESCE(SUM(rt.points_delta), 0)
                FROM reward_transactions rt
                JOIN profiles p ON p.id = rt.user_id
                WHERE p.community_id = c.id
            ) AS total_reward_points
        FROM communities c
        ORDER BY c.name ASC
        """
    ).fetchall()

    ranked = rank_communities([dict(r) for r in rows])
    return {
        "methodology": LEADERBOARD_METHODOLOGY,
        "communities": ranked,
    }


def join_community(conn: sqlite3.Connection, user_id: str, community_id: str | None) -> dict[str, Any]:
    if community_id is not None:
        comm = conn.execute("SELECT id, name FROM communities WHERE id = ?", (community_id,)).fetchone()
        if comm is None:
            raise ValueError("Selected community does not exist.")

    # Only community_id is modified; role cannot be touched here.
    conn.execute("UPDATE profiles SET community_id = ? WHERE id = ?", (community_id, user_id))
    record_audit_log(
        conn,
        actor_id=user_id,
        action="profile.community_updated",
        target_type="profile",
        target_id=user_id,
        metadata={"community_id": community_id},
    )
    conn.commit()
    row = conn.execute(
        "SELECT id, email, display_name, role, community_id, is_demo, created_at FROM profiles WHERE id = ?",
        (user_id,),
    ).fetchone()
    return dict(row)
