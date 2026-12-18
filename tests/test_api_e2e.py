"""End-to-end API workflow test covering citizen -> admin -> rewards -> AI assistant."""

from __future__ import annotations

import base64
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from backend.config import Settings
from backend.server import build_server
from tests.test_security_rls import VALID_PNG_BYTES, _http_json


class EndToEndWorkflowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        root = Path(self.tmpdir.name)
        self.settings = Settings(
            host="127.0.0.1",
            port=0,
            db_path=root / "e2e.db",
            upload_dir=root / "uploads",
            gemini_api_key="",
            gemini_model="gemini-2.5-flash",
        )
        self.server, _ = build_server(self.settings, seed_demo=True)
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmpdir.cleanup()

    def test_full_citizen_to_admin_to_ai_story(self) -> None:
        # 1. Register new citizen in Adyar Coastal Ward
        st, reg = _http_json(
            f"{self.base_url}/api/auth/register",
            "POST",
            {
                "email": "new.citizen@example.com",
                "password": "StrongPassword1!",
                "display_name": "Kavya Rao",
                "community_id": "comm-adyar",
            },
        )
        self.assertEqual(st, 201)
        token = reg["token"]

        # 2. Preview electricity activity & verify factor disclosure
        st_prev, prev = _http_json(
            f"{self.base_url}/api/activities/preview",
            "POST",
            {
                "factor_id": "fac-electricity-in-cea-v20",
                "unit": "kWh",
                "quantity": 200,
                "activity_date": "2026-12-15",
            },
            token=token,
        )
        self.assertEqual(st_prev, 200)
        self.assertAlmostEqual(prev["estimated_co2e_kg"], 145.4, places=3)
        self.assertEqual(prev["factor"]["version"], "CEA-v20.0")

        # 3. Save activity and ensure duplicate save returns 409
        payload = {
            "factor_id": "fac-electricity-in-cea-v20",
            "unit": "kWh",
            "quantity": 200,
            "activity_date": "2026-12-15",
            "notes": "December meter reading",
        }
        st_save, _ = _http_json(f"{self.base_url}/api/activities", "POST", payload, token=token)
        self.assertEqual(st_save, 201)
        st_dup, _ = _http_json(f"{self.base_url}/api/activities", "POST", payload, token=token)
        self.assertEqual(st_dup, 409)

        # 4. Dashboard reflects exact calculated CO2e
        st_dash, dash = _http_json(f"{self.base_url}/api/dashboard?period=30d", token=token)
        self.assertEqual(st_dash, 200)
        self.assertAlmostEqual(dash["estimated_emissions"]["total_co2e_kg"], 145.4, places=2)
        self.assertEqual(dash["reward_points_balance"], 0)

        # 5. Join challenge and submit valid PNG evidence
        st_join, _ = _http_json(
            f"{self.base_url}/api/challenges/chal-ac-setpoint/join", "POST", {}, token=token
        )
        self.assertEqual(st_join, 200)
        st_ev, ev_res = _http_json(
            f"{self.base_url}/api/challenges/chal-ac-setpoint/evidence",
            "POST",
            {
                "file_name": "thermostat.png",
                "mime_type": "image/png",
                "file_base64": base64.b64encode(VALID_PNG_BYTES).decode("ascii"),
                "note": "AC set to 25C",
            },
            token=token,
        )
        self.assertEqual(st_ev, 201)
        ev_id = ev_res["evidence"]["id"]

        # 6. Admin reviews and approves evidence
        _, adm_login = _http_json(
            f"{self.base_url}/api/auth/login",
            "POST",
            {"email": "admin@ecotrack.local", "password": "AdminPass123!"},
        )
        admin_token = adm_login["token"]

        st_rev, rev_res = _http_json(
            f"{self.base_url}/api/admin/evidence/{ev_id}/review",
            "POST",
            {"decision": "approved", "review_note": "Clear thermostat proof verified."},
            token=admin_token,
        )
        self.assertEqual(st_rev, 200)
        self.assertTrue(rev_res["reward_created"])
        self.assertEqual(rev_res["reward_transaction"]["points_delta"], 90)

        # Re-reviewing same evidence must fail cleanly without duplicating reward
        st_re, _ = _http_json(
            f"{self.base_url}/api/admin/evidence/{ev_id}/review",
            "POST",
            {"decision": "approved", "review_note": "Duplicate attempt"},
            token=admin_token,
        )
        self.assertEqual(st_re, 400)

        # 7. Citizen sees updated reward balance & verified count
        _, rew = _http_json(f"{self.base_url}/api/rewards", token=token)
        self.assertEqual(rew["balance"], 90)

        # 8. AI Assistant explains largest category without altering DB records
        st_ai, ai_res = _http_json(
            f"{self.base_url}/api/assistant/explain",
            "POST",
            {"prompt": "Explain my largest emission category"},
            token=token,
        )
        self.assertEqual(st_ai, 200)
        self.assertIn("145.40", ai_res["response_text"])
        self.assertIn("Electricity", ai_res["response_text"])

        # Verify DB total unchanged after AI call
        _, dash_after = _http_json(f"{self.base_url}/api/dashboard?period=30d", token=token)
        self.assertAlmostEqual(dash_after["estimated_emissions"]["total_co2e_kg"], 145.4, places=2)
        self.assertAlmostEqual(dash_after["category_totals"]["electricity"], 145.4, places=2)

        # 9. Test custom/this_month/this_year filters and factor-preserving activity edit
        st_m, dash_m = _http_json(f"{self.base_url}/api/dashboard?period=this_month", token=token)
        self.assertEqual(st_m, 200)
        self.assertGreaterEqual(dash_m["estimated_emissions"]["entry_count"], 1)

        st_c, dash_c = _http_json(
            f"{self.base_url}/api/dashboard?period=custom&start_date=2026-12-15&end_date=2026-12-15",
            token=token,
        )
        self.assertEqual(st_c, 200)
        self.assertAlmostEqual(dash_c["estimated_emissions"]["total_co2e_kg"], 145.4, places=2)

        # Edit quantity from 200 -> 120 kWh; original factor snapshot 0.727 (CEA-v20.0) preserved => 87.24 kg
        _, acts = _http_json(f"{self.base_url}/api/activities", token=token)
        act_id = acts["activities"][0]["id"]
        st_edit, edit_res = _http_json(
            f"{self.base_url}/api/activities/{act_id}",
            "PATCH",
            {"quantity": 120, "notes": "Updated reading"},
            token=token,
        )
        self.assertEqual(st_edit, 200)
        self.assertAlmostEqual(edit_res["activity"]["co2e_kg"], 87.24, places=2)
        self.assertEqual(edit_res["activity"]["factor_version_snapshot"], "CEA-v20.0")

        # Cross-user edit must fail with 403
        _, c1_login = _http_json(
            f"{self.base_url}/api/auth/login",
            "POST",
            {"email": "citizen1@ecotrack.local", "password": "CitizenPass123!"},
        )
        st_cross, _ = _http_json(
            f"{self.base_url}/api/activities/{act_id}",
            "PATCH",
            {"quantity": 10},
            token=c1_login["token"],
        )
        self.assertEqual(st_cross, 403)


if __name__ == "__main__":
    unittest.main()
