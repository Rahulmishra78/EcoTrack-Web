"""Idempotent server-side reward transaction and audit log helpers."""

from __future__ import annotations

import json
import sqlite3
import uuid
from typing import Any

from backend.auth import utc_now_iso


def record_audit_log(
    conn: sqlite3.Connection,
    *,
    actor_id: str,
    action: str,
    target_type: str,
    target_id: str,
    metadata: dict[str, Any],
) -> str:
    audit_id = str(uuid.uuid4())
    conn.execute(
        """
        INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (audit_id, actor_id, action, target_type, target_id, json.dumps(metadata), utc_now_iso()),
    )
    return audit_id


def issue_reward_idempotent(
    conn: sqlite3.Connection,
    *,
    user_id: str,
    points_delta: int,
    reason: str,
    evidence_id: str,
    challenge_id: str,
    created_by: str,
    idempotency_key: str,
) -> tuple[dict[str, Any], bool]:
    """
    Append-only idempotent reward issuance.
    Returns (transaction_dict, created_bool). If idempotency_key already exists,
    does not create a second reward transaction.
    """
    if points_delta <= 0:
        raise ValueError("Reward points_delta must be positive.")

    existing = conn.execute(
        "SELECT * FROM reward_transactions WHERE idempotency_key = ?",
        (idempotency_key,),
    ).fetchone()
    if existing is not None:
        return dict(existing), False

    tx_id = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO reward_transactions (
            id, user_id, points_delta, reason, evidence_id, challenge_id, created_by, idempotency_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (tx_id, user_id, points_delta, reason, evidence_id, challenge_id, created_by, idempotency_key, now),
    )
    created_row = conn.execute(
        "SELECT * FROM reward_transactions WHERE id = ?",
        (tx_id,),
    ).fetchone()
    return dict(created_row), True
