"""Unit, API integration, and security isolation tests for Personal Carbon Emission Budget."""

from __future__ import annotations

import tempfile
import threading
import unittest
from pathlib import Path

from backend.config import Settings
from backend.domain.budget import evaluate_daily_budget
from backend.domain.calculator import CalculationValidationError
from backend.server import build_server
from tests.test_security_rls import _http_json


class DailyBudgetDomainTests(unittest.TestCase):
    def test_exact_threshold_matrix_tests_1_to_5(self) -> None:
        target = {"daily_target_kg": 5.0, "warning_threshold_pct": 70.0, "updated_at": "2026-12-18T00:00:00Z"}
        today = "2026-12-18"

        # TEST 1: 0 kg / 5 kg => 0%, GREEN
        r1 = evaluate_daily_budget([], local_date=today, target_row=target)
        self.assertEqual(r1["usage_pct"], 0.0)
        self.assertEqual(r1["status_color"], "green")
        self.assertEqual(r1["status"], "within_target")
        self.assertEqual(r1["remaining_budget_kg"], 5.0)
        self.assertEqual(r1["warning_message"], "Your estimated emissions are within your daily target.")

        # TEST 2: 2.5 kg / 5 kg => 50%, GREEN
        r2 = evaluate_daily_budget(
            [{"activity_type": "electricity", "co2e_kg": 2.5, "activity_date": today}],
            local_date=today,
            target_row=target,
        )
        self.assertEqual(r2["usage_pct"], 50.0)
        self.assertEqual(r2["status_color"], "green")
        self.assertEqual(r2["remaining_budget_kg"], 2.5)

        # TEST 3: 4.25 kg / 5 kg => 85%, YELLOW
        r3 = evaluate_daily_budget(
            [{"activity_type": "petrol", "co2e_kg": 4.25, "activity_date": today}],
            local_date=today,
            target_row=target,
        )
        self.assertEqual(r3["usage_pct"], 85.0)
        self.assertEqual(r3["status_color"], "yellow")
        self.assertEqual(r3["status"], "approaching_target")
        self.assertEqual(r3["remaining_budget_kg"], 0.75)
        self.assertEqual(r3["warning_message"], "You are approaching your daily emission target.")

        # TEST 4: 5.0 kg / 5 kg => 100%, YELLOW
        r4 = evaluate_daily_budget(
            [{"activity_type": "diesel", "co2e_kg": 5.0, "activity_date": today}],
            local_date=today,
            target_row=target,
        )
        self.assertEqual(r4["usage_pct"], 100.0)
        self.assertEqual(r4["status_color"], "yellow")
        self.assertEqual(r4["remaining_budget_kg"], 0.0)

        # TEST 5: 6.0 kg / 5 kg => 120%, RED, excess = 1.0 kg
        r5 = evaluate_daily_budget(
            [
                {"activity_type": "electricity", "co2e_kg": 4.0, "activity_date": today},
                {"activity_type": "petrol", "co2e_kg": 2.0, "activity_date": today},
            ],
            local_date=today,
            target_row=target,
        )
        self.assertEqual(r5["usage_pct"], 120.0)
        self.assertEqual(r5["status_color"], "red")
        self.assertEqual(r5["status"], "target_exceeded")
        self.assertEqual(r5["excess_kg"], 1.0)
        self.assertEqual(r5["warning_message"], "Your daily emission target has been exceeded.")
        self.assertEqual(r5["largest_contributor"]["activity_type"], "electricity")

    def test_missing_or_zero_target_handled_safely_without_division_error(self) -> None:
        r_none = evaluate_daily_budget(
            [{"activity_type": "electricity", "co2e_kg": 3.0, "activity_date": "2026-12-18"}],
            local_date="2026-12-18",
            target_row=None,
        )
        self.assertFalse(r_none["target_configured"])
        self.assertIsNone(r_none["usage_pct"])
        self.assertEqual(r_none["daily_emissions_kg"], 3.0)

        r_zero = evaluate_daily_budget(
            [{"activity_type": "electricity", "co2e_kg": 3.0, "activity_date": "2026-12-18"}],
            local_date="2026-12-18",
            target_row={"daily_target_kg": 0},
        )
        self.assertFalse(r_zero["target_configured"])
        self.assertIsNone(r_zero["usage_pct"])

    def test_invalid_date_rejected(self) -> None:
        with self.assertRaises(CalculationValidationError):
            evaluate_daily_budget([], local_date="bad-date", target_row=None)


class DailyBudgetIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        root = Path(self.tmpdir.name)
        self.settings = Settings(
            host="127.0.0.1",
            port=0,
            db_path=root / "budget_test.db",
            upload_dir=root / "uploads",
            gemini_api_key="",
            gemini_model="gemini-2.5-flash",
        )
        self.server, _ = build_server(self.settings, seed_demo=True)
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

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
        self.c1_token = c1["token"]
        self.c2_token = c2["token"]

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmpdir.cleanup()

    def test_save_delete_day_reset_and_user_isolation_tests_6_to_9(self) -> None:
        today = "2026-12-18"
        next_day = "2026-12-19"

        # Invalid zero/negative targets and client tampering rejected
        st_zero, _ = _http_json(
            f"{self.base_url}/api/daily-budget",
            "PUT",
            {"daily_target_kg": 0},
            token=self.c1_token,
        )
        self.assertEqual(st_zero, 400)

        st_tamper, _ = _http_json(
            f"{self.base_url}/api/daily-budget",
            "PUT",
            {"daily_target_kg": 5, "daily_emissions_kg": 0},
            token=self.c1_token,
        )
        self.assertEqual(st_tamper, 400)

        # Citizen 1 sets daily target = 5 kg CO2e
        st_set, set_res = _http_json(
            f"{self.base_url}/api/daily-budget",
            "PUT",
            {"daily_target_kg": 5, "warning_threshold_pct": 70, "local_date": today},
            token=self.c1_token,
        )
        self.assertEqual(st_set, 200)
        self.assertEqual(set_res["daily_budget"]["daily_target_kg"], 5.0)
        self.assertEqual(set_res["daily_budget"]["status_color"], "green")

        # TEST 6: Save activity on today (2026-12-18): 6 kWh electricity = 4.362 kg => 87.24% YELLOW
        st_act, act_res = _http_json(
            f"{self.base_url}/api/activities",
            "POST",
            {
                "factor_id": "fac-electricity-in-cea-v20",
                "unit": "kWh",
                "quantity": 6,
                "activity_date": today,
                "notes": "Budget test reading",
            },
            token=self.c1_token,
        )
        self.assertEqual(st_act, 201)
        act_id = act_res["activity"]["id"]

        st_dash, dash = _http_json(
            f"{self.base_url}/api/dashboard?period=30d&local_date={today}",
            token=self.c1_token,
        )
        self.assertEqual(st_dash, 200)
        budget = dash["daily_budget"]
        self.assertAlmostEqual(budget["daily_emissions_kg"], 4.362, places=3)
        self.assertEqual(budget["status_color"], "yellow")
        self.assertEqual(budget["largest_contributor"]["activity_type"], "electricity")

        # TEST 8: Next local calendar day (2026-12-19) resets today's total to 0 kg GREEN
        _, dash_next = _http_json(
            f"{self.base_url}/api/dashboard?period=30d&local_date={next_day}",
            token=self.c1_token,
        )
        self.assertEqual(dash_next["daily_budget"]["daily_emissions_kg"], 0.0)
        self.assertEqual(dash_next["daily_budget"]["status_color"], "green")

        # TEST 9: Citizen 2 does NOT see Citizen 1's target or Citizen 1's daily emissions
        _, c2_budget_res = _http_json(
            f"{self.base_url}/api/daily-budget?local_date={today}",
            token=self.c2_token,
        )
        self.assertFalse(c2_budget_res["daily_budget"]["target_configured"])
        self.assertEqual(c2_budget_res["daily_budget"]["daily_emissions_kg"], 0.0)

        # TEST 7: Citizen 1 deletes activity => daily emissions return to 0 kg GREEN
        st_del, _ = _http_json(
            f"{self.base_url}/api/activities/{act_id}",
            "DELETE",
            token=self.c1_token,
        )
        self.assertEqual(st_del, 200)
        _, dash_after_del = _http_json(
            f"{self.base_url}/api/dashboard?period=30d&local_date={today}",
            token=self.c1_token,
        )
        self.assertEqual(dash_after_del["daily_budget"]["daily_emissions_kg"], 0.0)
        self.assertEqual(dash_after_del["daily_budget"]["status_color"], "green")


if __name__ == "__main__":
    unittest.main()
