"""Administrator-only evidence review, idempotent reward issuance, challenge/community management, and audit logs."""

from __future__ import annotations

import json
import sqlite3
import uuid
from typing import Any

from backend.auth import utc_now_iso
from backend.domain.rewards import issue_reward_idempotent, record_audit_log


def _require_admin(actor: dict[str, Any]) -> None:
    if not actor or actor.get("role") != "admin":
        raise PermissionError("Administrator privileges required.")


def list_review_queue(
    conn: sqlite3.Connection,
    actor: dict[str, Any],
    *,
    status_filter: str = "pending",
) -> list[dict[str, Any]]:
    _require_admin(actor)
    if status_filter not in ("pending", "approved", "rejected", "all"):
        raise ValueError("Invalid review status filter.")

    where_sql = "" if status_filter == "all" else "WHERE e.review_status = ?"
    params: tuple[Any, ...] = () if status_filter == "all" else (status_filter,)

    rows = conn.execute(
        f"""
        SELECT e.id, e.user_id, u.display_name AS citizen_name,
               c.name AS community_name,
               e.challenge_id, ch.title AS challenge_title, ch.rules AS challenge_rules,
               ch.points AS challenge_points,
               e.file_name, e.mime_type, e.file_size, e.note,
               e.review_status, e.submitted_at, e.reviewed_by,
               rev.display_name AS reviewer_name, e.reviewed_at, e.review_note
        FROM evidence e
        JOIN profiles u ON u.id = e.user_id
        LEFT JOIN communities c ON c.id = u.community_id
        JOIN challenges ch ON ch.id = e.challenge_id
        LEFT JOIN profiles rev ON rev.id = e.reviewed_by
        {where_sql}
        ORDER BY CASE WHEN e.review_status = 'pending' THEN 0 ELSE 1 END, e.submitted_at DESC
        """,
        params,
    ).fetchall()
    return [dict(r) for r in rows]


def review_evidence(
    conn: sqlite3.Connection,
    actor: dict[str, Any],
    *,
    evidence_id: str,
    decision: str,
    review_note: str,
) -> dict[str, Any]:
    _require_admin(actor)
    if decision not in ("approved", "rejected"):
        raise ValueError("Decision must be 'approved' or 'rejected'.")

    clean_note = (review_note or "").strip()
    if len(clean_note) < 4:
        raise ValueError("Please provide a clear review decision note (at least 4 characters).")

    ev = conn.execute(
        """
        SELECT e.*, ch.title AS challenge_title, ch.points AS challenge_points
        FROM evidence e
        JOIN challenges ch ON ch.id = e.challenge_id
        WHERE e.id = ?
        """,
        (evidence_id,),
    ).fetchone()
    if ev is None:
        raise LookupError("Evidence submission not found.")

    if ev["user_id"] == actor["id"]:
        raise PermissionError("Reviewers cannot approve or reject their own evidence submission.")

    if ev["review_status"] != "pending":
        raise ValueError(
            f"Evidence has already been {ev['review_status']} and cannot be reviewed again."
        )

    now = utc_now_iso()
    conn.execute(
        """
        UPDATE evidence
        SET review_status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?
        WHERE id = ? AND review_status = 'pending'
        """,
        (decision, actor["id"], now, clean_note[:500], evidence_id),
    )

    reward_tx = None
    reward_created = False
    if decision == "approved":
        conn.execute(
            """
            UPDATE user_challenges
            SET status = 'completed', completed_at = ?
            WHERE user_id = ? AND challenge_id = ?
            """,
            (now, ev["user_id"], ev["challenge_id"]),
        )
        reward_tx, reward_created = issue_reward_idempotent(
            conn,
            user_id=ev["user_id"],
            points_delta=int(ev["challenge_points"]),
            reason=f"Approved challenge: {ev['challenge_title']}",
            evidence_id=evidence_id,
            challenge_id=ev["challenge_id"],
            created_by=actor["id"],
            idempotency_key=f"reward:evidence:{evidence_id}",
        )
    else:
        conn.execute(
            """
            UPDATE user_challenges
            SET status = 'joined'
            WHERE user_id = ? AND challenge_id = ? AND status = 'submitted'
            """,
            (ev["user_id"], ev["challenge_id"]),
        )

    record_audit_log(
        conn,
        actor_id=actor["id"],
        action=f"evidence.{decision}",
        target_type="evidence",
        target_id=evidence_id,
        metadata={
            "citizen_id": ev["user_id"],
            "challenge_id": ev["challenge_id"],
            "review_note": clean_note[:200],
            "reward_created": reward_created,
            "points_awarded": int(ev["challenge_points"]) if decision == "approved" else 0,
        },
    )
    conn.commit()

    updated = conn.execute("SELECT * FROM evidence WHERE id = ?", (evidence_id,)).fetchone()
    return {
        "evidence": dict(updated),
        "reward_transaction": reward_tx,
        "reward_created": reward_created,
    }


def list_all_challenges_admin(conn: sqlite3.Connection, actor: dict[str, Any]) -> list[dict[str, Any]]:
    _require_admin(actor)
    rows = conn.execute("SELECT * FROM challenges ORDER BY created_at DESC").fetchall()
    return [
        {**dict(r), "active": bool(r["active"]), "is_demo": bool(r["is_demo"])}
        for r in rows
    ]


def create_challenge(conn: sqlite3.Connection, actor: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    _require_admin(actor)
    title = str(payload.get("title") or "").strip()
    description = str(payload.get("description") or "").strip()
    rules = str(payload.get("rules") or "").strip()
    category = str(payload.get("category") or "general").strip()
    start_at = str(payload.get("start_at") or "").strip()
    end_at = str(payload.get("end_at") or "").strip()
    try:
        points = int(payload.get("points"))
    except (TypeError, ValueError) as exc:
        raise ValueError("Challenge points must be a positive integer.") from exc

    if len(title) < 4 or len(description) < 8 or len(rules) < 8:
        raise ValueError("Title, description, and evidence rules are required.")
    if points <= 0 or points > 5000:
        raise ValueError("Points must be between 1 and 5000.")
    if not start_at or not end_at:
        raise ValueError("Start and end dates are required.")

    chal_id = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO challenges (id, title, description, rules, category, points, start_at, end_at, active, is_demo, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)
        """,
        (chal_id, title[:120], description[:500], rules[:500], category, points, start_at, end_at, now),
    )
    record_audit_log(
        conn,
        actor_id=actor["id"],
        action="challenge.created",
        target_type="challenge",
        target_id=chal_id,
        metadata={"title": title, "points": points},
    )
    conn.commit()
    row = conn.execute("SELECT * FROM challenges WHERE id = ?", (chal_id,)).fetchone()
    return {**dict(row), "active": bool(row["active"]), "is_demo": bool(row["is_demo"])}


def toggle_challenge_active(
    conn: sqlite3.Connection, actor: dict[str, Any], challenge_id: str, active: bool
) -> dict[str, Any]:
    _require_admin(actor)
    existing = conn.execute("SELECT id FROM challenges WHERE id = ?", (challenge_id,)).fetchone()
    if existing is None:
        raise LookupError("Challenge not found.")
    conn.execute("UPDATE challenges SET active = ? WHERE id = ?", (1 if active else 0, challenge_id))
    record_audit_log(
        conn,
        actor_id=actor["id"],
        action="challenge.toggled",
        target_type="challenge",
        target_id=challenge_id,
        metadata={"active": bool(active)},
    )
    conn.commit()
    row = conn.execute("SELECT * FROM challenges WHERE id = ?", (challenge_id,)).fetchone()
    return {**dict(row), "active": bool(row["active"]), "is_demo": bool(row["is_demo"])}


def create_community(conn: sqlite3.Connection, actor: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    _require_admin(actor)
    name = str(payload.get("name") or "").strip()
    locality = str(payload.get("locality") or "").strip()
    description = str(payload.get("description") or "").strip()
    if len(name) < 3 or len(locality) < 3 or len(description) < 8:
        raise ValueError("Community name, locality, and description are required.")

    comm_id = str(uuid.uuid4())
    now = utc_now_iso()
    try:
        conn.execute(
            """
            INSERT INTO communities (id, name, locality, description, is_demo, created_at)
            VALUES (?, ?, ?, ?, 0, ?)
            """,
            (comm_id, name[:100], locality[:100], description[:400], now),
        )
    except sqlite3.IntegrityError as exc:
        raise ValueError("A community with this name already exists.") from exc

    record_audit_log(
        conn,
        actor_id=actor["id"],
        action="community.created",
        target_type="community",
        target_id=comm_id,
        metadata={"name": name, "locality": locality},
    )
    conn.commit()
    row = conn.execute("SELECT * FROM communities WHERE id = ?", (comm_id,)).fetchone()
    return dict(row)


def list_audit_logs(conn: sqlite3.Connection, actor: dict[str, Any], limit: int = 100) -> list[dict[str, Any]]:
    _require_admin(actor)
    rows = conn.execute(
        """
        SELECT a.id, a.actor_id, p.display_name AS actor_name, p.role AS actor_role,
               a.action, a.target_type, a.target_id, a.metadata_json, a.created_at
        FROM audit_logs a
        LEFT JOIN profiles p ON p.id = a.actor_id
        ORDER BY a.created_at DESC
        LIMIT ?
        """,
        (min(max(1, limit), 250),),
    ).fetchall()
    result = []
    for r in rows:
        item = dict(r)
        try:
            item["metadata"] = json.loads(item.pop("metadata_json"))
        except Exception:
            item["metadata"] = {}
        result.append(item)
    return result
