"""EcoTrack HTTP REST API and static frontend server."""

from __future__ import annotations

import base64
import json
import mimetypes
import re
import sqlite3
import threading
import uuid
from email.parser import BytesParser
from email.policy import default as email_policy
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from backend.auth import (
    create_session,
    get_user_by_token,
    hash_password,
    revoke_session,
    utc_now_iso,
    verify_password,
)
from backend.config import BASE_DIR, Settings
from backend.db import get_connection, init_db
from backend.domain.calculator import CalculationValidationError
from backend.domain.rewards import record_audit_log
from backend.services import (
    activity_service,
    admin_service,
    ai_service,
    challenge_service,
    community_service,
)

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
FRONTEND_DIR = BASE_DIR / "frontend"


class EcoTrackApp:
    """Thread-safe application container holding settings and database factory."""

    def __init__(self, settings: Settings, *, seed_demo: bool = True) -> None:
        self.settings = settings
        self.settings.upload_dir.mkdir(parents=True, exist_ok=True)
        init_db(self.settings.db_path, seed_demo=seed_demo)
        self._db_lock = threading.Lock()

    def connect(self) -> sqlite3.Connection:
        return get_connection(self.settings.db_path)


def _extract_token(handler: BaseHTTPRequestHandler) -> str | None:
    auth_header = handler.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
        if token:
            return token
    cookie_header = handler.headers.get("Cookie", "")
    if cookie_header:
        cookie = SimpleCookie()
        try:
            cookie.load(cookie_header)
            if "ecotrack_session" in cookie:
                return cookie["ecotrack_session"].value
        except Exception:
            return None
    return None


def _parse_multipart(content_type: str, body: bytes) -> tuple[dict[str, str], dict[str, tuple[str, str, bytes]]]:
    """Parse multipart/form-data using Python stdlib email parser (no deprecated cgi)."""
    raw_message = (
        f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8") + body
    )
    msg = BytesParser(policy=email_policy).parsebytes(raw_message)
    if not msg.is_multipart():
        raise ValueError("Invalid multipart/form-data payload.")

    fields: dict[str, str] = {}
    files: dict[str, tuple[str, str, bytes]] = {}
    for part in msg.iter_parts():
        disp = part.get("Content-Disposition", "")
        name = part.get_param("name", header="Content-Disposition")
        filename = part.get_param("filename", header="Content-Disposition")
        if not name:
            continue
        payload = part.get_payload(decode=True) or b""
        if filename is not None:
            files[name] = (filename, part.get_content_type(), payload)
        else:
            fields[name] = payload.decode("utf-8", errors="replace")
    return fields, files


def create_handler_class(app: EcoTrackApp) -> type[BaseHTTPRequestHandler]:
    class EcoTrackHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep server console clean unless debugging
            pass

        def _send_json(self, status: int, data: Any, extra_headers: dict[str, str] | None = None) -> None:
            body = json.dumps(data).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _send_file(self, file_path: Path, mime_type: str, download_name: str | None = None) -> None:
            data = file_path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mime_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            if download_name:
                safe_name = Path(download_name).name.replace('"', "")
                self.send_header("Content-Disposition", f'inline; filename="{safe_name}"')
            self.end_headers()
            self.wfile.write(data)

        def _read_body(self, max_bytes: int = 8 * 1024 * 1024) -> bytes:
            raw_len = self.headers.get("Content-Length")
            if not raw_len:
                return b""
            try:
                length = int(raw_len)
            except ValueError as exc:
                raise ValueError("Invalid Content-Length header.") from exc
            if length < 0 or length > max_bytes:
                raise ValueError("Request body exceeds allowed size.")
            return self.rfile.read(length) if length > 0 else b""

        def _read_json(self) -> dict[str, Any]:
            raw = self._read_body(max_bytes=1024 * 1024)
            if not raw:
                return {}
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError as exc:
                raise ValueError("Malformed JSON payload.") from exc
            if not isinstance(parsed, dict):
                raise ValueError("JSON body must be an object.")
            return parsed

        def _current_user(self, conn: sqlite3.Connection) -> dict[str, Any] | None:
            return get_user_by_token(conn, _extract_token(self))

        def _require_auth(self, conn: sqlite3.Connection) -> dict[str, Any] | None:
            user = self._current_user(conn)
            if user is None:
                self._send_json(401, {"error": "Authentication required."})
                return None
            return user

        def _require_admin(self, conn: sqlite3.Connection) -> dict[str, Any] | None:
            user = self._require_auth(conn)
            if user is None:
                return None
            if user["role"] != "admin":
                self._send_json(403, {"error": "Administrator privileges required."})
                return None
            return user

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            query = parse_qs(parsed.query)

            if not path.startswith("/api/"):
                self._serve_static(path)
                return

            with app._db_lock:
                conn = app.connect()
                try:
                    self._route_get(conn, path, query)
                except PermissionError as exc:
                    self._send_json(403, {"error": str(exc)})
                except FileNotFoundError as exc:
                    self._send_json(404, {"error": str(exc)})
                except (ValueError, CalculationValidationError) as exc:
                    self._send_json(400, {"error": str(exc)})
                except Exception:
                    self._send_json(500, {"error": "Internal server error."})
                finally:
                    conn.close()

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            with app._db_lock:
                conn = app.connect()
                try:
                    self._route_post(conn, path)
                except activity_service.DuplicateActivityError as exc:
                    self._send_json(409, {"error": str(exc)})
                except ai_service.RateLimitError as exc:
                    self._send_json(429, {"error": str(exc)})
                except PermissionError as exc:
                    self._send_json(403, {"error": str(exc)})
                except LookupError as exc:
                    self._send_json(404, {"error": str(exc)})
                except (
                    ValueError,
                    CalculationValidationError,
                    challenge_service.EvidenceValidationError,
                ) as exc:
                    self._send_json(400, {"error": str(exc)})
                except Exception:
                    self._send_json(500, {"error": "Internal server error."})
                finally:
                    conn.close()

        def do_PUT(self) -> None:
            self.do_PATCH()

        def do_PATCH(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            with app._db_lock:
                conn = app.connect()
                try:
                    self._route_patch(conn, path)
                except activity_service.DuplicateActivityError as exc:
                    self._send_json(409, {"error": str(exc)})
                except PermissionError as exc:
                    self._send_json(403, {"error": str(exc)})
                except LookupError as exc:
                    self._send_json(404, {"error": str(exc)})
                except (ValueError, CalculationValidationError) as exc:
                    self._send_json(400, {"error": str(exc)})
                except Exception:
                    self._send_json(500, {"error": "Internal server error."})
                finally:
                    conn.close()

        def do_DELETE(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            with app._db_lock:
                conn = app.connect()
                try:
                    self._route_delete(conn, path)
                except PermissionError as exc:
                    self._send_json(403, {"error": str(exc)})
                except LookupError as exc:
                    self._send_json(404, {"error": str(exc)})
                except ValueError as exc:
                    self._send_json(400, {"error": str(exc)})
                except Exception:
                    self._send_json(500, {"error": "Internal server error."})
                finally:
                    conn.close()

        def _serve_static(self, path: str) -> None:
            clean = path.lstrip("/")
            if not clean or clean == "/":
                target = FRONTEND_DIR / "index.html"
                self._send_file(target, "text/html; charset=utf-8")
                return

            candidate = (FRONTEND_DIR / clean).resolve()
            if (
                str(candidate).startswith(str(FRONTEND_DIR.resolve()))
                and candidate.is_file()
            ):
                mime, _ = mimetypes.guess_type(str(candidate))
                self._send_file(candidate, mime or "application/octet-stream")
                return

            # SPA client-side route fallback
            self._send_file(FRONTEND_DIR / "index.html", "text/html; charset=utf-8")

        def _route_get(self, conn: sqlite3.Connection, path: str, query: dict[str, list[str]]) -> None:
            if path == "/api/health":
                self._send_json(
                    200,
                    {
                        "status": "ok",
                        "gemini_configured": bool(app.settings.gemini_api_key),
                        "demo_mode_available": True,
                    },
                )
                return

            if path == "/api/auth/me":
                user = self._current_user(conn)
                self._send_json(200, {"user": user})
                return

            if path == "/api/factors":
                self._send_json(200, {"factors": activity_service.list_factors(conn)})
                return

            if path == "/api/communities":
                data = community_service.list_communities_and_leaderboard(conn)
                self._send_json(200, data)
                return

            if path == "/api/dashboard":
                user = self._require_auth(conn)
                if user is None:
                    return
                period = (query.get("period") or ["30d"])[0]
                granularity = (query.get("granularity") or ["daily"])[0]
                category = (query.get("category") or [None])[0]
                start_date = (query.get("start_date") or [None])[0]
                end_date = (query.get("end_date") or [None])[0]
                local_date = (query.get("local_date") or [None])[0]
                summary = activity_service.get_dashboard_summary(
                    conn,
                    user["id"],
                    period=period,
                    granularity=granularity,
                    category=category,
                    start_date=start_date,
                    end_date=end_date,
                    local_date=local_date,
                )
                self._send_json(200, summary)
                return

            if path == "/api/daily-budget":
                user = self._require_auth(conn)
                if user is None:
                    return
                local_date = (query.get("local_date") or [None])[0]
                budget = activity_service.get_daily_budget(conn, user["id"], local_date=local_date)
                self._send_json(200, {"daily_budget": budget})
                return

            if path == "/api/activities":
                user = self._require_auth(conn)
                if user is None:
                    return
                category = (query.get("category") or [None])[0]
                start_date = (query.get("start_date") or [None])[0]
                end_date = (query.get("end_date") or [None])[0]
                rows = activity_service.list_user_activities(
                    conn, user["id"], category=category, start_date=start_date, end_date=end_date
                )
                self._send_json(200, {"activities": rows})
                return

            if path == "/api/challenges":
                user = self._require_auth(conn)
                if user is None:
                    return
                items = challenge_service.list_challenges_for_user(conn, user["id"])
                self._send_json(200, {"challenges": items})
                return

            if path == "/api/rewards":
                user = self._require_auth(conn)
                if user is None:
                    return
                data = challenge_service.get_user_rewards(conn, user["id"])
                self._send_json(200, data)
                return

            m_ev_file = re.fullmatch(r"/api/evidence/([a-zA-Z0-9-]+)/file", path)
            if m_ev_file:
                user = self._require_auth(conn)
                if user is None:
                    return
                ev_id = m_ev_file.group(1)
                resolved, mime, fname = challenge_service.get_evidence_file_for_user(
                    conn, requester=user, evidence_id=ev_id, upload_dir=app.settings.upload_dir
                )
                self._send_file(resolved, mime, download_name=fname)
                return

            if path == "/api/assistant/history":
                user = self._require_auth(conn)
                if user is None:
                    return
                rows = ai_service.list_recommendation_history(conn, user["id"])
                self._send_json(
                    200,
                    {
                        "history": rows,
                        "gemini_configured": bool(app.settings.gemini_api_key),
                    },
                )
                return

            if path == "/api/admin/review-queue":
                admin = self._require_admin(conn)
                if admin is None:
                    return
                status_filter = (query.get("status") or ["pending"])[0]
                items = admin_service.list_review_queue(conn, admin, status_filter=status_filter)
                self._send_json(200, {"queue": items})
                return

            if path == "/api/admin/challenges":
                admin = self._require_admin(conn)
                if admin is None:
                    return
                items = admin_service.list_all_challenges_admin(conn, admin)
                self._send_json(200, {"challenges": items})
                return

            if path == "/api/admin/audit-logs":
                admin = self._require_admin(conn)
                if admin is None:
                    return
                rows = admin_service.list_audit_logs(conn, admin)
                self._send_json(200, {"audit_logs": rows})
                return

            self._send_json(404, {"error": "Endpoint not found."})

        def _route_post(self, conn: sqlite3.Connection, path: str) -> None:
            if path == "/api/auth/register":
                body = self._read_json()
                email = str(body.get("email") or "").strip().lower()
                password = str(body.get("password") or "")
                display_name = str(body.get("display_name") or "").strip()
                community_id = body.get("community_id") or None

                if not EMAIL_RE.match(email):
                    raise ValueError("Please provide a valid email address.")
                if len(display_name) < 2:
                    raise ValueError("Display name must be at least 2 characters.")
                if len(password) < 8:
                    raise ValueError("Password must be at least 8 characters.")
                if community_id is not None:
                    comm = conn.execute("SELECT id FROM communities WHERE id = ?", (community_id,)).fetchone()
                    if comm is None:
                        raise ValueError("Selected community does not exist.")

                existing = conn.execute("SELECT id FROM profiles WHERE email = ?", (email,)).fetchone()
                if existing is not None:
                    self._send_json(409, {"error": "An account with this email already exists."})
                    return

                # Security rule: Self-registration ALWAYS creates 'citizen' role regardless of client payload
                user_id = str(uuid.uuid4())
                now = utc_now_iso()
                pw_hash = hash_password(password)
                conn.execute(
                    """
                    INSERT INTO profiles (id, email, password_hash, display_name, role, community_id, is_demo, created_at)
                    VALUES (?, ?, ?, ?, 'citizen', ?, 0, ?)
                    """,
                    (user_id, email, pw_hash, display_name[:80], community_id, now),
                )
                record_audit_log(
                    conn,
                    actor_id=user_id,
                    action="auth.registered",
                    target_type="profile",
                    target_id=user_id,
                    metadata={"role": "citizen", "community_id": community_id},
                )
                token = create_session(conn, user_id, app.settings.session_ttl_seconds)
                conn.commit()
                user = get_user_by_token(conn, token)
                self._send_json(
                    201,
                    {"user": user, "token": token},
                    extra_headers={
                        "Set-Cookie": f"ecotrack_session={token}; HttpOnly; Path=/; SameSite=Lax"
                    },
                )
                return

            if path == "/api/auth/login":
                body = self._read_json()
                email = str(body.get("email") or "").strip().lower()
                password = str(body.get("password") or "")
                row = conn.execute("SELECT * FROM profiles WHERE email = ?", (email,)).fetchone()
                if row is None or not verify_password(password, row["password_hash"]):
                    self._send_json(401, {"error": "Invalid email or password."})
                    return

                token = create_session(conn, row["id"], app.settings.session_ttl_seconds)
                conn.commit()
                user = get_user_by_token(conn, token)
                self._send_json(
                    200,
                    {"user": user, "token": token},
                    extra_headers={
                        "Set-Cookie": f"ecotrack_session={token}; HttpOnly; Path=/; SameSite=Lax"
                    },
                )
                return

            if path == "/api/auth/logout":
                revoke_session(conn, _extract_token(self))
                conn.commit()
                self._send_json(
                    200,
                    {"ok": True},
                    extra_headers={
                        "Set-Cookie": "ecotrack_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax"
                    },
                )
                return

            if path == "/api/activities/preview":
                user = self._require_auth(conn)
                if user is None:
                    return
                body = self._read_json()
                result = activity_service.preview_activity(conn, body)
                self._send_json(200, result)
                return

            if path == "/api/activities":
                user = self._require_auth(conn)
                if user is None:
                    return
                body = self._read_json()
                created = activity_service.create_activity(conn, user["id"], body)
                self._send_json(201, {"activity": created})
                return

            if path == "/api/communities/join":
                user = self._require_auth(conn)
                if user is None:
                    return
                body = self._read_json()
                community_id = body.get("community_id") or None
                updated_user = community_service.join_community(conn, user["id"], community_id)
                self._send_json(200, {"user": updated_user})
                return

            m_join_chal = re.fullmatch(r"/api/challenges/([a-zA-Z0-9-]+)/join", path)
            if m_join_chal:
                user = self._require_auth(conn)
                if user is None:
                    return
                chal_id = m_join_chal.group(1)
                part = challenge_service.join_challenge(conn, user["id"], chal_id)
                self._send_json(200, {"participation": part})
                return

            m_ev_sub = re.fullmatch(r"/api/challenges/([a-zA-Z0-9-]+)/evidence", path)
            if m_ev_sub:
                user = self._require_auth(conn)
                if user is None:
                    return
                chal_id = m_ev_sub.group(1)
                ctype = self.headers.get("Content-Type", "")
                if ctype.startswith("multipart/form-data"):
                    raw_body = self._read_body(max_bytes=app.settings.max_upload_bytes + 64 * 1024)
                    fields, files = _parse_multipart(ctype, raw_body)
                    if "file" not in files:
                        raise challenge_service.EvidenceValidationError("Evidence file is required.")
                    fname, fmime, fbytes = files["file"]
                    note = fields.get("note", "")
                else:
                    body = self._read_json()
                    fname = str(body.get("file_name") or "")
                    fmime = str(body.get("mime_type") or "")
                    b64_data = str(body.get("file_base64") or "")
                    try:
                        fbytes = base64.b64decode(b64_data, validate=True)
                    except Exception as exc:
                        raise challenge_service.EvidenceValidationError("Invalid base64 file encoding.") from exc
                    note = str(body.get("note") or "")

                ev = challenge_service.submit_evidence(
                    conn,
                    user_id=user["id"],
                    challenge_id=chal_id,
                    file_name=fname,
                    mime_type=fmime,
                    file_bytes=fbytes,
                    note=note,
                    upload_dir=app.settings.upload_dir,
                    max_upload_bytes=app.settings.max_upload_bytes,
                )
                self._send_json(201, {"evidence": ev})
                return

            if path == "/api/assistant/explain":
                user = self._require_auth(conn)
                if user is None:
                    return
                body = self._read_json()
                result = ai_service.generate_explanation(
                    conn,
                    app.settings,
                    user_id=user["id"],
                    prompt=str(body.get("prompt") or ""),
                )
                self._send_json(200, result)
                return

            m_review = re.fullmatch(r"/api/admin/evidence/([a-zA-Z0-9-]+)/review", path)
            if m_review:
                admin = self._require_admin(conn)
                if admin is None:
                    return
                ev_id = m_review.group(1)
                body = self._read_json()
                result = admin_service.review_evidence(
                    conn,
                    admin,
                    evidence_id=ev_id,
                    decision=str(body.get("decision") or ""),
                    review_note=str(body.get("review_note") or ""),
                )
                self._send_json(200, result)
                return

            if path == "/api/admin/challenges":
                admin = self._require_admin(conn)
                if admin is None:
                    return
                body = self._read_json()
                chal = admin_service.create_challenge(conn, admin, body)
                self._send_json(201, {"challenge": chal})
                return

            if path == "/api/admin/communities":
                admin = self._require_admin(conn)
                if admin is None:
                    return
                body = self._read_json()
                comm = admin_service.create_community(conn, admin, body)
                self._send_json(201, {"community": comm})
                return

            self._send_json(404, {"error": "Endpoint not found."})

        def _route_patch(self, conn: sqlite3.Connection, path: str) -> None:
            if path == "/api/profile":
                user = self._require_auth(conn)
                if user is None:
                    return
                body = self._read_json()
                # Explicitly block client-side privilege escalation attempts
                if "role" in body and body["role"] != user["role"]:
                    raise PermissionError("Role cannot be modified by profile updates.")

                display_name = str(body.get("display_name") or user["display_name"]).strip()
                if len(display_name) < 2:
                    raise ValueError("Display name must be at least 2 characters.")

                community_id = body["community_id"] if "community_id" in body else user["community_id"]
                if community_id == "":
                    community_id = None
                if community_id is not None:
                    comm = conn.execute("SELECT id FROM communities WHERE id = ?", (community_id,)).fetchone()
                    if comm is None:
                        raise ValueError("Selected community does not exist.")

                conn.execute(
                    "UPDATE profiles SET display_name = ?, community_id = ? WHERE id = ?",
                    (display_name[:80], community_id, user["id"]),
                )
                record_audit_log(
                    conn,
                    actor_id=user["id"],
                    action="profile.updated",
                    target_type="profile",
                    target_id=user["id"],
                    metadata={"community_id": community_id},
                )
                conn.commit()
                updated = conn.execute(
                    "SELECT id, email, display_name, role, community_id, is_demo, created_at FROM profiles WHERE id = ?",
                    (user["id"],),
                ).fetchone()
                self._send_json(200, {"user": {**dict(updated), "is_demo": bool(updated["is_demo"])}})
                return

            if path == "/api/daily-budget":
                user = self._require_auth(conn)
                if user is None:
                    return
                body = self._read_json()
                local_date = str(body.get("local_date") or "").strip() or None
                budget = activity_service.upsert_daily_target(
                    conn, user["id"], body, local_date=local_date
                )
                self._send_json(200, {"daily_budget": budget})
                return

            m_act_patch = re.fullmatch(r"/api/activities/([a-zA-Z0-9-]+)", path)
            if m_act_patch:
                user = self._require_auth(conn)
                if user is None:
                    return
                body = self._read_json()
                updated = activity_service.update_user_activity(
                    conn, user["id"], m_act_patch.group(1), body
                )
                self._send_json(200, {"activity": updated})
                return

            m_toggle_chal = re.fullmatch(r"/api/admin/challenges/([a-zA-Z0-9-]+)", path)
            if m_toggle_chal:
                admin = self._require_admin(conn)
                if admin is None:
                    return
                chal_id = m_toggle_chal.group(1)
                body = self._read_json()
                active = bool(body.get("active", True))
                updated = admin_service.toggle_challenge_active(conn, admin, chal_id, active)
                self._send_json(200, {"challenge": updated})
                return

            self._send_json(404, {"error": "Endpoint not found."})

        def _route_delete(self, conn: sqlite3.Connection, path: str) -> None:
            m_act = re.fullmatch(r"/api/activities/([a-zA-Z0-9-]+)", path)
            if m_act:
                user = self._require_auth(conn)
                if user is None:
                    return
                deleted = activity_service.delete_user_activity(conn, user["id"], m_act.group(1))
                if not deleted:
                    raise LookupError("Emission record not found.")
                self._send_json(200, {"deleted": True})
                return

            self._send_json(404, {"error": "Endpoint not found."})

    return EcoTrackHandler


def build_server(settings: Settings, *, seed_demo: bool = True) -> tuple[ThreadingHTTPServer, EcoTrackApp]:
    app = EcoTrackApp(settings, seed_demo=seed_demo)
    handler_cls = create_handler_class(app)
    server = ThreadingHTTPServer((settings.host, settings.port), handler_cls)
    return server, app
