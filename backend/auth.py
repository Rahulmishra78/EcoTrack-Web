"""Authentication, password hashing, and session management."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any


PBKDF2_ITERATIONS = 120_000


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def hash_password(password: str) -> str:
    """Hash password using PBKDF2-HMAC-SHA256 with a random 16-byte salt."""
    if not isinstance(password, str) or len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification of a PBKDF2-HMAC-SHA256 password hash."""
    try:
        scheme, iter_str, salt_hex, hash_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        derived = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(derived, expected)
    except Exception:
        return False


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_session(conn: sqlite3.Connection, user_id: str, ttl_seconds: int) -> str:
    """Create a persistent server-side session and return the raw bearer token."""
    raw_token = secrets.token_urlsafe(32)
    token_digest = hash_token(raw_token)
    now = datetime.now(timezone.utc)
    expires_at = (now + timedelta(seconds=ttl_seconds)).replace(microsecond=0).isoformat()
    session_id = secrets.token_hex(16)
    conn.execute(
        """
        INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (session_id, user_id, token_digest, expires_at, now.replace(microsecond=0).isoformat()),
    )
    return raw_token


def get_user_by_token(conn: sqlite3.Connection, raw_token: str | None) -> dict[str, Any] | None:
    """Validate bearer/cookie token and return authenticated user profile, or None."""
    if not raw_token:
        return None
    token_digest = hash_token(raw_token)
    row = conn.execute(
        """
        SELECT p.id, p.email, p.display_name, p.role, p.community_id, p.is_demo, p.created_at,
               s.expires_at
        FROM sessions s
        JOIN profiles p ON p.id = s.user_id
        WHERE s.token_hash = ?
        """,
        (token_digest,),
    ).fetchone()
    if row is None:
        return None
    expires_at = datetime.fromisoformat(row["expires_at"])
    if expires_at < datetime.now(timezone.utc):
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_digest,))
        conn.commit()
        return None
    return {
        "id": row["id"],
        "email": row["email"],
        "display_name": row["display_name"],
        "role": row["role"],
        "community_id": row["community_id"],
        "is_demo": bool(row["is_demo"]),
        "created_at": row["created_at"],
    }


def revoke_session(conn: sqlite3.Connection, raw_token: str | None) -> None:
    if not raw_token:
        return
    conn.execute("DELETE FROM sessions WHERE token_hash = ?", (hash_token(raw_token),))
