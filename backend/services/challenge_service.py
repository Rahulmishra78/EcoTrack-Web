"""Challenges, user participation, secure evidence upload, and reward history."""

from __future__ import annotations

import sqlite3
import uuid
from pathlib import Path
from typing import Any

from backend.auth import utc_now_iso
from backend.domain.rewards import record_audit_log

ALLOWED_UPLOAD_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".pdf", ".txt"}
ALLOWED_MIME_TYPES = {
    "image/png",
    "image/jpeg",
    "image/webp",
    "application/pdf",
    "text/plain",
}


class EvidenceValidationError(ValueError):
    """Raised when uploaded evidence fails validation."""


def list_challenges_for_user(conn: sqlite3.Connection, user_id: str) -> list[dict[str, Any]]:
    challenges = conn.execute(
        """
        SELECT id, title, description, rules, category, points, start_at, end_at, active, is_demo, created_at
        FROM challenges
        WHERE active = 1
        ORDER BY created_at DESC
        """
    ).fetchall()

    participations = conn.execute(
        "SELECT challenge_id, status, joined_at, completed_at FROM user_challenges WHERE user_id = ?",
        (user_id,),
    ).fetchall()
    part_map = {r["challenge_id"]: dict(r) for r in participations}

    evidence_rows = conn.execute(
        """
        SELECT id, challenge_id, file_name, mime_type, file_size, note, review_status,
               submitted_at, reviewed_at, review_note
        FROM evidence
        WHERE user_id = ?
        ORDER BY submitted_at DESC
        """,
        (user_id,),
    ).fetchall()
    ev_by_challenge: dict[str, list[dict[str, Any]]] = {}
    for ev in evidence_rows:
        ev_dict = dict(ev)
        ev_by_challenge.setdefault(ev_dict["challenge_id"], []).append(ev_dict)

    result: list[dict[str, Any]] = []
    for c in challenges:
        c_dict = dict(c)
        c_dict["is_demo"] = bool(c_dict["is_demo"])
        c_dict["active"] = bool(c_dict["active"])
        c_dict["participation"] = part_map.get(c_dict["id"])
        c_dict["my_evidence"] = ev_by_challenge.get(c_dict["id"], [])
        result.append(c_dict)
    return result


def join_challenge(conn: sqlite3.Connection, user_id: str, challenge_id: str) -> dict[str, Any]:
    chal = conn.execute(
        "SELECT id, title, active FROM challenges WHERE id = ?",
        (challenge_id,),
    ).fetchone()
    if chal is None or not chal["active"]:
        raise ValueError("Challenge not found or no longer active.")

    existing = conn.execute(
        "SELECT * FROM user_challenges WHERE user_id = ? AND challenge_id = ?",
        (user_id, challenge_id),
    ).fetchone()
    if existing is not None:
        return dict(existing)

    uc_id = str(uuid.uuid4())
    now = utc_now_iso()
    conn.execute(
        """
        INSERT INTO user_challenges (id, user_id, challenge_id, status, joined_at)
        VALUES (?, ?, ?, 'joined', ?)
        """,
        (uc_id, user_id, challenge_id, now),
    )
    record_audit_log(
        conn,
        actor_id=user_id,
        action="challenge.joined",
        target_type="challenge",
        target_id=challenge_id,
        metadata={"user_challenge_id": uc_id},
    )
    conn.commit()
    return dict(conn.execute("SELECT * FROM user_challenges WHERE id = ?", (uc_id,)).fetchone())


def _validate_file_signature(ext: str, data: bytes) -> None:
    if ext == ".png" and not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise EvidenceValidationError("File content does not match PNG signature.")
    if ext in (".jpg", ".jpeg") and not data.startswith(b"\xff\xd8\xff"):
        raise EvidenceValidationError("File content does not match JPEG signature.")
    if ext == ".webp" and not (data.startswith(b"RIFF") and data[8:12] == b"WEBP"):
        raise EvidenceValidationError("File content does not match WEBP signature.")
    if ext == ".pdf" and not data.startswith(b"%PDF"):
        raise EvidenceValidationError("File content does not match PDF signature.")
    if ext == ".txt":
        try:
            data.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise EvidenceValidationError("Text evidence file must be valid UTF-8.") from exc


def submit_evidence(
    conn: sqlite3.Connection,
    *,
    user_id: str,
    challenge_id: str,
    file_name: str,
    mime_type: str,
    file_bytes: bytes,
    note: str,
    upload_dir: Path,
    max_upload_bytes: int,
) -> dict[str, Any]:
    chal = conn.execute("SELECT id, active FROM challenges WHERE id = ?", (challenge_id,)).fetchone()
    if chal is None or not chal["active"]:
        raise ValueError("Challenge not found or inactive.")

    participation = conn.execute(
        "SELECT id, status FROM user_challenges WHERE user_id = ? AND challenge_id = ?",
        (user_id, challenge_id),
    ).fetchone()
    if participation is None:
        raise EvidenceValidationError("Please join the challenge before submitting evidence.")

    pending_existing = conn.execute(
        "SELECT id FROM evidence WHERE user_id = ? AND challenge_id = ? AND review_status = 'pending'",
        (user_id, challenge_id),
    ).fetchone()
    if pending_existing is not None:
        raise EvidenceValidationError(
            "You already have a pending evidence submission awaiting review for this challenge."
        )

    approved_existing = conn.execute(
        "SELECT id FROM evidence WHERE user_id = ? AND challenge_id = ? AND review_status = 'approved'",
        (user_id, challenge_id),
    ).fetchone()
    if approved_existing is not None:
        raise EvidenceValidationError("This challenge has already been verified and rewarded for your account.")

    safe_original_name = Path(file_name or "evidence").name
    ext = Path(safe_original_name).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise EvidenceValidationError(
            "Unsupported file type. Allowed formats: PNG, JPG, WEBP, PDF, or TXT."
        )

    clean_mime = (mime_type or "").split(";")[0].strip().lower()
    if clean_mime and clean_mime not in ALLOWED_MIME_TYPES:
        raise EvidenceValidationError(f"Unsupported MIME type '{clean_mime}'.")

    if not file_bytes or len(file_bytes) == 0:
        raise EvidenceValidationError("Uploaded evidence file is empty.")
    if len(file_bytes) > max_upload_bytes:
        raise EvidenceValidationError("Evidence file exceeds 5 MB limit.")

    _validate_file_signature(ext, file_bytes)

    upload_dir.mkdir(parents=True, exist_ok=True)
    stored_filename = f"{uuid.uuid4().hex}{ext}"
    stored_path = upload_dir / stored_filename
    stored_path.write_bytes(file_bytes)

    ev_id = str(uuid.uuid4())
    now = utc_now_iso()
    clean_note = (note or "").strip()[:500]
    conn.execute(
        """
        INSERT INTO evidence (
            id, user_id, challenge_id, file_name, mime_type, file_size,
            storage_path, note, review_status, submitted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
        """,
        (
            ev_id,
            user_id,
            challenge_id,
            safe_original_name[:120],
            clean_mime or "application/octet-stream",
            len(file_bytes),
            stored_filename,
            clean_note,
            now,
        ),
    )
    conn.execute(
        "UPDATE user_challenges SET status = 'submitted' WHERE id = ? AND status = 'joined'",
        (participation["id"],),
    )
    record_audit_log(
        conn,
        actor_id=user_id,
        action="evidence.submitted",
        target_type="evidence",
        target_id=ev_id,
        metadata={"challenge_id": challenge_id, "file_name": safe_original_name, "file_size": len(file_bytes)},
    )
    conn.commit()
    return dict(conn.execute("SELECT * FROM evidence WHERE id = ?", (ev_id,)).fetchone())


def get_evidence_file_for_user(
    conn: sqlite3.Connection,
    *,
    requester: dict[str, Any],
    evidence_id: str,
    upload_dir: Path,
) -> tuple[Path, str, str]:
    ev = conn.execute("SELECT * FROM evidence WHERE id = ?", (evidence_id,)).fetchone()
    if ev is None:
        raise FileNotFoundError("Evidence record not found.")

    if ev["user_id"] != requester["id"] and requester["role"] != "admin":
        raise PermissionError("You are not authorized to access another user's private evidence file.")

    storage_name = ev["storage_path"]
    if storage_name == "demo-seeded":
        # Return deterministic demo receipt content safely without filesystem escape
        demo_file = upload_dir / "demo-transit-receipt.txt"
        upload_dir.mkdir(parents=True, exist_ok=True)
        if not demo_file.exists():
            demo_file.write_text(
                "EcoTrack Demo Seeded Evidence\nChallenge: Public Transit Commute Week [Demo]\n"
                "Note: Demo placeholder text receipt for seeded citizen-2.\n",
                encoding="utf-8",
            )
        return demo_file, ev["mime_type"], ev["file_name"]

    resolved = (upload_dir / Path(storage_name).name).resolve()
    if not str(resolved).startswith(str(upload_dir.resolve())) or not resolved.exists():
        raise FileNotFoundError("Evidence file missing from private storage.")
    return resolved, ev["mime_type"], ev["file_name"]


def get_user_rewards(conn: sqlite3.Connection, user_id: str) -> dict[str, Any]:
    balance = conn.execute(
        "SELECT COALESCE(SUM(points_delta), 0) FROM reward_transactions WHERE user_id = ?",
        (user_id,),
    ).fetchone()[0]
    txs = conn.execute(
        """
        SELECT rt.id, rt.points_delta, rt.reason, rt.evidence_id, rt.challenge_id,
               rt.idempotency_key, rt.created_at, p.display_name AS issued_by_name
        FROM reward_transactions rt
        LEFT JOIN profiles p ON p.id = rt.created_by
        WHERE rt.user_id = ?
        ORDER BY rt.created_at DESC
        """,
        (user_id,),
    ).fetchall()
    return {
        "balance": int(balance),
        "transactions": [dict(t) for t in txs],
    }
