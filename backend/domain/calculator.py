"""Deterministic carbon calculation engine and date-boundary aggregators."""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from datetime import date
from typing import Any


class CalculationValidationError(ValueError):
    """Raised when activity inputs, units, dates, or factors fail validation."""


@dataclass(frozen=True)
class CalculationResult:
    quantity: float
    unit: str
    factor_id: str
    factor_value: float
    factor_unit: str
    co2e_kg: float
    activity_date: str


def validate_iso_date(date_str: str) -> date:
    if not isinstance(date_str, str) or len(date_str.strip()) != 10:
        raise CalculationValidationError("Activity date must be in YYYY-MM-DD format.")
    try:
        return date.fromisoformat(date_str.strip())
    except ValueError as exc:
        raise CalculationValidationError("Activity date is not a valid calendar date.") from exc


def validate_positive_quantity(quantity: Any) -> float:
    if isinstance(quantity, bool):
        raise CalculationValidationError("Quantity must be a positive number.")
    try:
        value = float(quantity)
    except (TypeError, ValueError) as exc:
        raise CalculationValidationError("Quantity must be a valid number.") from exc
    if not math.isfinite(value) or value <= 0:
        raise CalculationValidationError("Quantity must be strictly greater than zero.")
    if value > 1_000_000:
        raise CalculationValidationError("Quantity exceeds maximum supported single-entry limit (1,000,000).")
    return value


def calculate_emission(
    quantity: Any,
    unit: str,
    activity_date: str,
    factor: dict[str, Any] | None,
) -> CalculationResult:
    """
    Deterministic formula:
      CO2e (kg) = activity quantity * compatible emission factor.
    Rejects missing factors, unit mismatches, non-positive quantities, and out-of-validity dates.
    """
    if factor is None:
        raise CalculationValidationError(
            "No approved emission factor is configured for this activity category and unit."
        )
    if not factor.get("active", 1):
        raise CalculationValidationError("Selected emission factor is inactive.")

    qty = validate_positive_quantity(quantity)
    parsed_date = validate_iso_date(activity_date)

    if not isinstance(unit, str) or not unit.strip():
        raise CalculationValidationError("Activity unit is required.")
    clean_unit = unit.strip()
    expected_unit = str(factor["activity_unit"]).strip()
    if clean_unit != expected_unit:
        raise CalculationValidationError(
            f"Incompatible unit '{clean_unit}'. Factor '{factor['label']}' requires '{expected_unit}'."
        )

    valid_from = validate_iso_date(str(factor["valid_from"]))
    valid_to = validate_iso_date(str(factor["valid_to"]))
    if not (valid_from <= parsed_date <= valid_to):
        raise CalculationValidationError(
            f"Activity date {parsed_date.isoformat()} falls outside factor validity period "
            f"({valid_from.isoformat()} to {valid_to.isoformat()})."
        )

    factor_val = float(factor["factor_value"])
    if not math.isfinite(factor_val) or factor_val <= 0:
        raise CalculationValidationError("Configured emission factor value is invalid.")

    # Retain internal precision without floating-point representation noise
    co2e_kg = round(qty * factor_val, 6)

    return CalculationResult(
        quantity=qty,
        unit=clean_unit,
        factor_id=str(factor["id"]),
        factor_value=factor_val,
        factor_unit=str(factor["factor_unit"]),
        co2e_kg=co2e_kg,
        activity_date=parsed_date.isoformat(),
    )


def compute_dedup_key(
    user_id: str,
    activity_type: str,
    sub_type: str,
    quantity: float,
    unit: str,
    activity_date: str,
    notes: str = "",
) -> str:
    """Deterministic fingerprint to prevent duplicate identical activity submissions."""
    canonical = "|".join(
        [
            user_id.strip(),
            activity_type.strip().lower(),
            sub_type.strip().lower(),
            f"{float(quantity):.6f}",
            unit.strip(),
            activity_date.strip(),
            " ".join(notes.strip().split()).lower(),
        ]
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def bucket_for_date(iso_date: str, granularity: str) -> str:
    """Consistent ISO date-boundary bucket keys for daily, weekly, and monthly summaries."""
    d = validate_iso_date(iso_date)
    if granularity == "daily":
        return d.isoformat()
    if granularity == "weekly":
        iso_year, iso_week, _ = d.isocalendar()
        return f"{iso_year}-W{iso_week:02d}"
    if granularity == "monthly":
        return f"{d.year:04d}-{d.month:02d}"
    raise CalculationValidationError("Granularity must be 'daily', 'weekly', or 'monthly'.")


def summarize_logs(rows: list[dict[str, Any]], granularity: str = "daily") -> dict[str, Any]:
    """Compute category totals and time-series buckets using unified date-boundary rules."""
    if granularity not in ("daily", "weekly", "monthly"):
        raise CalculationValidationError("Granularity must be 'daily', 'weekly', or 'monthly'.")

    total_co2e = 0.0
    by_category: dict[str, dict[str, Any]] = {}
    by_bucket: dict[str, float] = {}

    for row in rows:
        co2e = float(row["co2e_kg"])
        cat = str(row["activity_type"])
        total_co2e += co2e

        if cat not in by_category:
            by_category[cat] = {"activity_type": cat, "co2e_kg": 0.0, "count": 0}
        by_category[cat]["co2e_kg"] += co2e
        by_category[cat]["count"] += 1

        bucket = bucket_for_date(str(row["activity_date"]), granularity)
        by_bucket[bucket] = by_bucket.get(bucket, 0.0) + co2e

    category_breakdown = sorted(
        (
            {
                "activity_type": item["activity_type"],
                "co2e_kg": round(item["co2e_kg"], 3),
                "count": item["count"],
                "share_pct": round((item["co2e_kg"] / total_co2e) * 100.0, 1) if total_co2e > 0 else 0.0,
            }
            for item in by_category.values()
        ),
        key=lambda x: x["co2e_kg"],
        reverse=True,
    )

    series = [
        {"period": period, "co2e_kg": round(val, 3)}
        for period, val in sorted(by_bucket.items(), key=lambda x: x[0])
    ]

    return {
        "total_co2e_kg": round(total_co2e, 3),
        "entry_count": len(rows),
        "granularity": granularity,
        "category_breakdown": category_breakdown,
        "series": series,
    }
