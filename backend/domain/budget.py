"""Deterministic Personal Carbon Emission Budget and Smart Warning evaluation."""

from __future__ import annotations

import math
from datetime import date
from typing import Any

from backend.domain.calculator import CalculationValidationError, validate_iso_date

DEFAULT_WARNING_THRESHOLD_PCT = 70.0
EXCEEDED_THRESHOLD_PCT = 100.0

CATEGORY_SUGGESTIONS = {
    "electricity": (
        "Consider shifting high-draw appliances off peak or raising cooling setpoints; "
        "actual savings depend on household usage and grid mix."
    ),
    "petrol": (
        "Consider combining short errands or using shared public transit for remaining trips today; "
        "actual emissions depend on distance and vehicle efficiency."
    ),
    "diesel": (
        "Consider minimizing engine idling or opting for rail/bus alternatives where practical; "
        "actual emissions depend on trip distance and vehicle load."
    ),
    "public_transport": (
        "Shared bus and rail trips typically have lower per-passenger-km intensity than solo fuel travel; "
        "continue bundling trips where practical."
    ),
}

STATUS_MESSAGES = {
    "within_target": "Your estimated emissions are within your daily target.",
    "approaching_target": "You are approaching your daily emission target.",
    "target_exceeded": "Your daily emission target has been exceeded.",
}


def validate_daily_target_kg(value: Any) -> float:
    if isinstance(value, bool):
        raise CalculationValidationError("Daily emission target must be a positive number.")
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise CalculationValidationError("Daily emission target must be a valid number.") from exc
    if not math.isfinite(num) or num <= 0:
        raise CalculationValidationError("Daily emission target must be greater than 0 kg CO2e.")
    if num > 10_000:
        raise CalculationValidationError("Daily emission target cannot exceed 10,000 kg CO2e.")
    return round(num, 3)


def validate_warning_threshold_pct(value: Any) -> float:
    if value is None:
        return DEFAULT_WARNING_THRESHOLD_PCT
    if isinstance(value, bool):
        raise CalculationValidationError("Warning threshold must be a number between 10 and 99.")
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise CalculationValidationError("Warning threshold must be a valid number.") from exc
    if not math.isfinite(num) or num < 10 or num >= 100:
        raise CalculationValidationError("Warning threshold percentage must be between 10 and 99.")
    return round(num, 1)


def evaluate_daily_budget(
    today_logs: list[dict[str, Any]],
    *,
    local_date: str,
    target_row: dict[str, Any] | None,
) -> dict[str, Any]:
    """
    Evaluate today's saved emission logs against the user's personal daily target.
    Handles missing/zero targets safely without division errors.
    """
    clean_date = validate_iso_date(local_date).isoformat()

    # Group today's emissions by category (all logs are already in kg CO2e)
    daily_emissions_raw = 0.0
    by_cat: dict[str, float] = {}
    for row in today_logs:
        if str(row.get("activity_date")) != clean_date:
            continue
        kg = float(row.get("co2e_kg") or 0.0)
        if not math.isfinite(kg) or kg < 0:
            continue
        daily_emissions_raw += kg
        cat = str(row.get("activity_type") or "")
        if cat:
            by_cat[cat] = by_cat.get(cat, 0.0) + kg

    daily_emissions_kg = round(daily_emissions_raw, 3)

    largest_contributor = None
    if by_cat and daily_emissions_kg > 0:
        top_cat, top_kg = max(by_cat.items(), key=lambda x: x[1])
        largest_contributor = {
            "activity_type": top_cat,
            "co2e_kg": round(top_kg, 3),
            "share_pct": round((top_kg / daily_emissions_raw) * 100.0, 1),
            "suggestion": CATEGORY_SUGGESTIONS.get(
                top_cat,
                "Review today's activity entries in Activity History to spot major drivers.",
            ),
        }

    target_configured = (
        target_row is not None
        and float(target_row.get("daily_target_kg") or 0.0) > 0
    )

    if not target_configured:
        return {
            "local_date": clean_date,
            "target_configured": False,
            "daily_target_kg": None,
            "warning_threshold_pct": DEFAULT_WARNING_THRESHOLD_PCT,
            "daily_emissions_kg": daily_emissions_kg,
            "today_entry_count": sum(1 for r in today_logs if str(r.get("activity_date")) == clean_date),
            "remaining_budget_kg": None,
            "excess_kg": 0.0,
            "usage_pct": None,
            "status": "unconfigured",
            "status_color": "neutral",
            "status_label": "Target Not Set",
            "warning_message": "Set a personal daily emission target to monitor your daily budget and smart alerts.",
            "largest_contributor": largest_contributor,
            "updated_at": None,
        }

    assert target_row is not None
    target_kg = float(target_row["daily_target_kg"])
    warn_pct = float(target_row.get("warning_threshold_pct") or DEFAULT_WARNING_THRESHOLD_PCT)
    if warn_pct < 10 or warn_pct >= 100:
        warn_pct = DEFAULT_WARNING_THRESHOLD_PCT

    usage_pct = round((daily_emissions_raw / target_kg) * 100.0, 2)
    remaining_kg = round(target_kg - daily_emissions_raw, 3)
    excess_kg = round(max(0.0, daily_emissions_raw - target_kg), 3)

    if usage_pct < warn_pct:
        status = "within_target"
        status_color = "green"
        status_label = "Within Target"
    elif usage_pct <= EXCEEDED_THRESHOLD_PCT:
        status = "approaching_target"
        status_color = "yellow"
        status_label = "Approaching Target"
    else:
        status = "target_exceeded"
        status_color = "red"
        status_label = "Target Exceeded"

    return {
        "local_date": clean_date,
        "target_configured": True,
        "daily_target_kg": round(target_kg, 3),
        "warning_threshold_pct": warn_pct,
        "daily_emissions_kg": daily_emissions_kg,
        "today_entry_count": sum(1 for r in today_logs if str(r.get("activity_date")) == clean_date),
        "remaining_budget_kg": remaining_kg,
        "excess_kg": excess_kg,
        "usage_pct": usage_pct,
        "status": status,
        "status_color": status_color,
        "status_label": status_label,
        "warning_message": STATUS_MESSAGES[status],
        "largest_contributor": largest_contributor,
        "updated_at": target_row.get("updated_at"),
    }


def default_local_date_iso() -> str:
    return date.today().isoformat()
