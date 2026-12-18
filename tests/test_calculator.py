"""Unit tests for deterministic carbon calculation engine and leaderboard normalization."""

from __future__ import annotations

import math
import unittest

from backend.db import DOCUMENTED_FACTORS
from backend.domain.calculator import (
    CalculationValidationError,
    bucket_for_date,
    calculate_emission,
    compute_dedup_key,
    summarize_logs,
)
from backend.domain.leaderboard import LEADERBOARD_METHODOLOGY, rank_communities


def _factor_by_id(fid: str) -> dict:
    for f in DOCUMENTED_FACTORS:
        if f["id"] == fid:
            return dict(f)
    raise KeyError(fid)


class CalculatorUnitTests(unittest.TestCase):
    def test_electricity_calculation_uses_documented_cea_factor(self) -> None:
        factor = _factor_by_id("fac-electricity-in-cea-v20")
        res = calculate_emission(100, "kWh", "2026-12-10", factor)
        self.assertEqual(res.factor_value, 0.727)
        self.assertAlmostEqual(res.co2e_kg, 72.7, places=6)
        self.assertEqual(res.unit, "kWh")

        # Prompt TEST 1: 120 kWh * 0.727 = 87.24 kg CO2e
        res120 = calculate_emission(120, "kWh", "2026-12-17", factor)
        self.assertAlmostEqual(res120.co2e_kg, 87.24, places=6)

    def test_petrol_litre_vs_km_not_mixed(self) -> None:
        petrol_litre = _factor_by_id("fac-petrol-litre-igp")
        res = calculate_emission(10, "litre", "2026-12-10", petrol_litre)
        self.assertAlmostEqual(res.co2e_kg, 23.1, places=6)

        # Passing km to a per-litre factor must raise CalculationValidationError
        with self.assertRaises(CalculationValidationError):
            calculate_emission(10, "km", "2026-12-10", petrol_litre)

    def test_missing_and_inactive_factor_rejected(self) -> None:
        with self.assertRaises(CalculationValidationError):
            calculate_emission(50, "kWh", "2026-12-10", None)

        inactive = {**_factor_by_id("fac-electricity-in-cea-v20"), "active": 0}
        with self.assertRaises(CalculationValidationError):
            calculate_emission(50, "kWh", "2026-12-10", inactive)

    def test_invalid_quantities_rejected(self) -> None:
        factor = _factor_by_id("fac-electricity-in-cea-v20")
        for bad in (0, -5, "abc", None, True, math.nan, math.inf, 2_000_000):
            with self.assertRaises(CalculationValidationError):
                calculate_emission(bad, "kWh", "2026-12-10", factor)

    def test_invalid_and_out_of_range_dates_rejected(self) -> None:
        factor = _factor_by_id("fac-electricity-in-cea-v20")
        for bad_date in ("2026-13-40", "10-12-2026", "2023-01-01", "2028-01-01", ""):
            with self.assertRaises(CalculationValidationError):
                calculate_emission(10, "kWh", bad_date, factor)

    def test_dedup_key_deterministic(self) -> None:
        k1 = compute_dedup_key("u1", "electricity", "grid_electricity", 100, "kWh", "2026-12-10", "Home  bill")
        k2 = compute_dedup_key("u1", "electricity", "grid_electricity", 100.0, "kWh", "2026-12-10", "home bill")
        k3 = compute_dedup_key("u1", "electricity", "grid_electricity", 101, "kWh", "2026-12-10", "home bill")
        self.assertEqual(k1, k2)
        self.assertNotEqual(k1, k3)

    def test_date_boundary_summaries(self) -> None:
        self.assertEqual(bucket_for_date("2026-12-17", "daily"), "2026-12-17")
        self.assertEqual(bucket_for_date("2026-12-17", "monthly"), "2026-12")
        self.assertTrue(bucket_for_date("2026-12-17", "weekly").startswith("2026-W"))

        rows = [
            {"activity_type": "electricity", "co2e_kg": 72.7, "activity_date": "2026-12-01"},
            {"activity_type": "petrol", "co2e_kg": 23.1, "activity_date": "2026-12-02"},
        ]
        summary = summarize_logs(rows, granularity="monthly")
        self.assertAlmostEqual(summary["total_co2e_kg"], 95.8, places=3)
        self.assertEqual(summary["entry_count"], 2)
        self.assertEqual(summary["series"], [{"period": "2026-12", "co2e_kg": 95.8}])

    def test_leaderboard_normalization_does_not_favor_raw_size(self) -> None:
        ranked = rank_communities(
            [
                {
                    "id": "big-low-engagement",
                    "name": "Big Ward",
                    "locality": "City A",
                    "description": "Large ward",
                    "member_count": 100,
                    "active_logging_members": 10,
                    "total_estimated_co2e_kg": 5000.0,
                    "verified_activities_count": 5,
                    "total_reward_points": 500,  # 5.0 pts/member
                },
                {
                    "id": "small-high-engagement",
                    "name": "Small Block",
                    "locality": "City B",
                    "description": "Active block",
                    "member_count": 4,
                    "active_logging_members": 4,
                    "total_estimated_co2e_kg": 200.0,
                    "verified_activities_count": 4,
                    "total_reward_points": 400,  # 100.0 pts/member
                },
            ]
        )
        self.assertEqual(ranked[0]["id"], "small-high-engagement")
        self.assertEqual(ranked[0]["rank"], 1)
        self.assertIn("Normalized", LEADERBOARD_METHODOLOGY["title"])


if __name__ == "__main__":
    unittest.main()
