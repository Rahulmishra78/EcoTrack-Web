"""Security, authorization, RLS-equivalent isolation, and idempotent reward tests."""

from __future__ import annotations

import base64
import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from backend.config import Settings
from backend.db import get_connection
from backend.domain.rewards import issue_reward_idempotent
from backend.server import build_server

VALID_PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc```\x00\x00"
    b"\x00\x04\x00\x01\xf6\x178U\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _http_json(url: str, method: str = "GET", body: dict | None = None, token: str | None = None) -> tuple[int, dict]:
    headers = {}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read().decode("utf-8"))


class SecurityAndIsolationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        root = Path(self.tmpdir.name)
        self.settings = Settings(
            host="127.0.0.1",
            port=0,
            db_path=root / "test.db",
            upload_dir=root / "uploads",
            gemini_api_key="",
            gemini_model="gemini-2.5-flash",
        )
        self.server, self.app = build_server(self.settings, seed_demo=True)
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

        # Authenticate 2 citizens and 1 admin
        _, c1 = _http_json(
            f"{self.base_url}/api/auth/login",
            "POST",
            {"email": "citizen1@ecotrack.local", "password": "CitizenPass123!"},
        )
        _, c2 = _http_json(
            f"{self.base_url}/api/auth/login",
            "POST",
            {"email": "citizen2@ecotrack.local", "password": "CitizenPass123!"},
        )
        _, adm = _http_json(
            f"{self.base_url}/api/auth/login",
            "POST",
            {"email": "admin@ecotrack.local", "password": "AdminPass123!"},
        )
        self.c1_token = c1["token"]
        self.c2_token = c2["token"]
        self.admin_token = adm["token"]

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmpdir.cleanup()

    def test_registration_cannot_assign_admin_role_and_profile_cannot_escalate(self) -> None:
        status, reg = _http_json(
            f"{self.base_url}/api/auth/register",
            "POST",
            {
                "email": "attacker@example.com",
                "password": "Password123!",
                "display_name": "Attacker",
                "role": "admin",
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(reg["user"]["role"], "citizen")

        status2, patch_res = _http_json(
            f"{self.base_url}/api/profile",
            "PATCH",
            {"role": "admin", "display_name": "Attacker"},
            token=reg["token"],
        )
        self.assertEqual(status2, 403)
        self.assertIn("Role", patch_res["error"])

    def test_two_citizens_isolated_activities_and_private_evidence(self) -> None:
        # Citizen 1 creates a private activity
        st, created = _http_json(
            f"{self.base_url}/api/activities",
            "POST",
            {
                "factor_id": "fac-electricity-in-cea-v20",
                "unit": "kWh",
                "quantity": 55,
                "activity_date": "2026-12-16",
                "notes": "Citizen 1 private reading",
            },
            token=self.c1_token,
        )
        self.assertEqual(st, 201)
        log_id = created["activity"]["id"]

        # Citizen 2 cannot see Citizen 1's log in their list
        st2, c2_logs = _http_json(f"{self.base_url}/api/activities", token=self.c2_token)
        self.assertEqual(st2, 200)
        self.assertFalse(any(a["id"] == log_id for a in c2_logs["activities"]))

        # Citizen 2 cannot delete Citizen 1's log
        st_del, _ = _http_json(f"{self.base_url}/api/activities/{log_id}", "DELETE", token=self.c2_token)
        self.assertEqual(st_del, 403)

        # Citizen 1 joins challenge & uploads private evidence
        _http_json(f"{self.base_url}/api/challenges/chal-ac-setpoint/join", "POST", {}, token=self.c1_token)
        st_ev, ev_res = _http_json(
            f"{self.base_url}/api/challenges/chal-ac-setpoint/evidence",
            "POST",
            {
                "file_name": "meter.png",
                "mime_type": "image/png",
                "file_base64": base64.b64encode(VALID_PNG_BYTES).decode("ascii"),
                "note": "Citizen 1 private evidence",
            },
            token=self.c1_token,
        )
        self.assertEqual(st_ev, 201)
        ev_id = ev_res["evidence"]["id"]

        # Citizen 2 must get 403 fetching Citizen 1's private evidence file
        req_c2 = urllib.request.Request(
            f"{self.base_url}/api/evidence/{ev_id}/file",
            headers={"Authorization": f"Bearer {self.c2_token}"},
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req_c2)
        self.assertEqual(ctx.exception.code, 403)

        # Admin IS allowed to inspect Citizen 1's evidence file
        req_adm = urllib.request.Request(
            f"{self.base_url}/api/evidence/{ev_id}/file",
            headers={"Authorization": f"Bearer {self.admin_token}"},
        )
        with urllib.request.urlopen(req_adm) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.read(), VALID_PNG_BYTES)

    def test_citizen_cannot_access_admin_endpoints_or_self_approve(self) -> None:
        st_q, _ = _http_json(f"{self.base_url}/api/admin/review-queue", token=self.c1_token)
        self.assertEqual(st_q, 403)

        st_aud, _ = _http_json(f"{self.base_url}/api/admin/audit-logs", token=self.c1_token)
        self.assertEqual(st_aud, 403)

        # Even if an admin joins a challenge and submits their own evidence, they cannot approve it!
        _http_json(f"{self.base_url}/api/challenges/chal-ac-setpoint/join", "POST", {}, token=self.admin_token)
        _, ev_res = _http_json(
            f"{self.base_url}/api/challenges/chal-ac-setpoint/evidence",
            "POST",
            {
                "file_name": "self.png",
                "mime_type": "image/png",
                "file_base64": base64.b64encode(VALID_PNG_BYTES).decode("ascii"),
                "note": "Admin self submission",
            },
            token=self.admin_token,
        )
        ev_id = ev_res["evidence"]["id"]
        st_self, self_err = _http_json(
            f"{self.base_url}/api/admin/evidence/{ev_id}/review",
            "POST",
            {"decision": "approved", "review_note": "Trying self approval"},
            token=self.admin_token,
        )
        self.assertEqual(st_self, 403)
        self.assertIn("own evidence", self_err["error"].lower())

    def test_community_endpoint_does_not_expose_private_member_records(self) -> None:
        st, comm = _http_json(f"{self.base_url}/api/communities")
        self.assertEqual(st, 200)
        serialized = json.dumps(comm)
        self.assertNotIn("citizen1@ecotrack.local", serialized)
        self.assertNotIn("Demo seeded household billing period", serialized)

    def test_append_only_triggers_and_idempotent_reward_issuance(self) -> None:
        conn = get_connection(self.settings.db_path)
        try:
            # Calling issue_reward_idempotent twice with the same key must create only 1 row
            tx1, created1 = issue_reward_idempotent(
                conn,
                user_id="user-demo-citizen-1",
                points_delta=50,
                reason="Test idempotency",
                evidence_id="ev-demo-1",
                challenge_id="chal-transit-week",
                created_by="user-demo-admin",
                idempotency_key="reward:test:unique-1",
            )
            tx2, created2 = issue_reward_idempotent(
                conn,
                user_id="user-demo-citizen-1",
                points_delta=50,
                reason="Test idempotency",
                evidence_id="ev-demo-1",
                challenge_id="chal-transit-week",
                created_by="user-demo-admin",
                idempotency_key="reward:test:unique-1",
            )
            conn.commit()
            self.assertTrue(created1)
            self.assertFalse(created2)
            self.assertEqual(tx1["id"], tx2["id"])

            # Direct UPDATE or DELETE on reward_transactions must abort at DB level
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE reward_transactions SET points_delta = 9999")
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("DELETE FROM audit_logs")
        finally:
            conn.close()

    def test_client_cannot_tamper_factor_or_co2e(self) -> None:
        st_prev, _ = _http_json(
            f"{self.base_url}/api/activities/preview",
            "POST",
            {
                "factor_id": "fac-electricity-in-cea-v20",
                "unit": "kWh",
                "quantity": 120,
                "activity_date": "2026-12-17",
                "factor_value": 0.001,
            },
            token=self.c1_token,
        )
        self.assertEqual(st_prev, 400)

        st_save, _ = _http_json(
            f"{self.base_url}/api/activities",
            "POST",
            {
                "factor_id": "fac-electricity-in-cea-v20",
                "unit": "kWh",
                "quantity": 120,
                "activity_date": "2026-12-17",
                "co2e_kg": 0.01,
            },
            token=self.c1_token,
        )
        self.assertEqual(st_save, 400)

        st_mismatch, _ = _http_json(
            f"{self.base_url}/api/activities/preview",
            "POST",
            {
                "factor_id": "fac-electricity-in-cea-v20",
                "activity_type": "petrol",
                "unit": "kWh",
                "quantity": 120,
                "activity_date": "2026-12-17",
            },
            token=self.c1_token,
        )
        self.assertEqual(st_mismatch, 400)


if __name__ == "__main__":
    unittest.main()
