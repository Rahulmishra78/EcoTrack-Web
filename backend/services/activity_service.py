"""Activity logging, calculation preview, and personal dashboard summaries."""

from __future__ import annotations

import sqlite3
import uuid
from datetime import date, timedelta
from typing import Any

from backend.auth import utc_now_iso
from backend.domain.budget import (
    default_local_date_iso,
    evaluate_daily_budget,
    validate_daily_target_kg,
    validate_warning_threshold_pct,
)
from backend.domain.calculator import (
    CalculationValidationError,
    calculate_emission,
    compute_dedup_key,
    summarize_logs,
    validate_iso_date,
    validate_positive_quantity,
)
from backend.domain.rewards import record_audit_log


class DuplicateActivityError(ValueError):
    """Raised when an identical activity entry was already submitted."""


def list_factors(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT id, activity_type, sub_type, label, factor_value, factor_unit,
               activity_unit, geography, source_name, source_url, valid_from, valid_to, version
        FROM emission_factors
        WHERE active = 1
        ORDER BY activity_type, label
        """
    ).fetchall()
    return [dict(r) for r in rows]


def _find_factor(
    conn: sqlite3.Connection,
    *,
    factor_id: str | None = None,
    activity_type: str | None = None,
    sub_type: str | None = None,
    unit: str | None = None,
) -> dict[str, Any] | None:
    if factor_id:
        row = conn.execute(
            "SELECT * FROM emission_factors WHERE id = ? AND active = 1",
            (factor_id,),
        ).fetchone()
        return dict(row) if row else None
    if activity_type and sub_type and unit:
        row = conn.execute(
            """
            SELECT * FROM emission_factors
            WHERE activity_type = ? AND sub_type = ? AND activity_unit = ? AND active = 1
            """,
            (activity_type, sub_type, unit),
        ).fetchone()
        return dict(row) if row else None
    return None


def preview_activity(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    if "factor_value" in payload or "co2e_kg" in payload or "factor_value_snapshot" in payload:
        raise CalculationValidationError(
            "Emission factors and CO2e totals are computed server-side and cannot be supplied by the client."
        )
    factor = _find_factor(
        conn,
        factor_id=payload.get("factor_id"),
        activity_type=payload.get("activity_type"),
        sub_type=payload.get("sub_type"),
        unit=payload.get("unit"),
    )
    if factor is not None and payload.get("activity_type"):
        if str(payload["activity_type"]).strip() != factor["activity_type"]:
            raise CalculationValidationError(
                f"Activity type '{payload['activity_type']}' does not match selected factor '{factor['label']}'."
            )
    calc = calculate_emission(
        quantity=payload.get("quantity"),
        unit=str(payload.get("unit") or ""),
        activity_date=str(payload.get("activity_date") or ""),
        factor=factor,
    )
    assert factor is not None
    return {
        "quantity": calc.quantity,
        "unit": calc.unit,
        "activity_date": calc.activity_date,
        "estimated_co2e_kg": calc.co2e_kg,
        "estimated_co2e_display": round(calc.co2e_kg, 2),
        "factor": {
            "id": factor["id"],
            "activity_type": factor["activity_type"],
            "sub_type": factor["sub_type"],
            "label": factor["label"],
            "factor_value": factor["factor_value"],
            "factor_unit": factor["factor_unit"],
            "activity_unit": factor["activity_unit"],
            "geography": factor["geography"],
            "source_name": factor["source_name"],
            "source_url": factor["source_url"],
            "valid_from": factor["valid_from"],
            "valid_to": factor["valid_to"],
            "version": factor["version"],
        },
        "classification": "estimated_co2e",
    }


def create_activity(conn: sqlite3.Connection, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    preview = preview_activity(conn, payload)
    factor = preview["factor"]
    notes = str(payload.get("notes") or "").strip()[:300]
    source_type = str(payload.get("source_type") or "manual")
    if source_type not in ("manual", "bill_confirmed"):
        raise CalculationValidationError("Unsupported source_type.")

    dedup_key = compute_dedup_key(
        user_id=user_id,
        activity_type=factor["activity_type"],
        sub_type=factor["sub_type"],
        quantity=preview["quantity"],
        unit=preview["unit"],
        activity_date=preview["activity_date"],
        notes=notes,
    )
    log_id = str(uuid.uuid4())
    now = utc_now_iso()
    try:
        conn.execute(
            """
            INSERT INTO emission_logs (
                id, user_id, activity_type, sub_type, quantity, unit,
                factor_id, factor_value_snapshot, factor_unit_snapshot,
                factor_source_snapshot, factor_geography_snapshot, factor_version_snapshot,
                factor_valid_from_snapshot, factor_valid_to_snapshot,
                co2e_kg, activity_date, source_type, notes, dedup_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                log_id,
                user_id,
                factor["activity_type"],
                factor["sub_type"],
                preview["quantity"],
                preview["unit"],
                factor["id"],
                factor["factor_value"],
                factor["factor_unit"],
                factor["source_name"],
                factor["geography"],
                factor["version"],
                factor["valid_from"],
                factor["valid_to"],
                preview["estimated_co2e_kg"],
                preview["activity_date"],
                source_type,
                notes,
                dedup_key,
                now,
            ),
        )
    except sqlite3.IntegrityError as exc:
        raise DuplicateActivityError(
            "An identical activity record for this date, quantity, unit, and note already exists."
        ) from exc

    record_audit_log(
        conn,
        actor_id=user_id,
        action="emission_log.created",
        target_type="emission_log",
        target_id=log_id,
        metadata={
            "activity_type": factor["activity_type"],
            "co2e_kg": preview["estimated_co2e_kg"],
            "factor_id": factor["id"],
        },
    )
    conn.commit()
    row = conn.execute("SELECT * FROM emission_logs WHERE id = ?", (log_id,)).fetchone()
    return dict(row)


def list_user_activities(
    conn: sqlite3.Connection,
    user_id: str,
    *,
    category: str | None = None,
    start_date: str | None = None,
    end_date: str | None = None,
) -> list[dict[str, Any]]:
    clauses = ["user_id = ?"]
    params: list[Any] = [user_id]
    if category and category != "all":
        clauses.append("activity_type = ?")
        params.append(category)
    if start_date:
        clauses.append("activity_date >= ?")
        params.append(start_date)
    if end_date:
        clauses.append("activity_date <= ?")
        params.append(end_date)

    where_sql = " AND ".join(clauses)
    rows = conn.execute(
        f"""
        SELECT id, user_id, activity_type, sub_type, quantity, unit,
               factor_id, factor_value_snapshot, factor_unit_snapshot,
               factor_source_snapshot, factor_geography_snapshot, factor_version_snapshot,
               factor_valid_from_snapshot, factor_valid_to_snapshot,
               co2e_kg, activity_date, source_type, notes, created_at
        FROM emission_logs
        WHERE {where_sql}
        ORDER BY activity_date DESC, created_at DESC
        """,
        tuple(params),
    ).fetchall()
    return [dict(r) for r in rows]


def delete_user_activity(conn: sqlite3.Connection, user_id: str, log_id: str) -> bool:
    existing = conn.execute(
        "SELECT id, user_id, activity_type, co2e_kg FROM emission_logs WHERE id = ?",
        (log_id,),
    ).fetchone()
    if existing is None:
        return False
    if existing["user_id"] != user_id:
        raise PermissionError("You can only delete your own emission records.")

    conn.execute("DELETE FROM emission_logs WHERE id = ? AND user_id = ?", (log_id, user_id))
    record_audit_log(
        conn,
        actor_id=user_id,
        action="emission_log.deleted",
        target_type="emission_log",
        target_id=log_id,
        metadata={"activity_type": existing["activity_type"], "co2e_kg": existing["co2e_kg"]},
    )
    conn.commit()
    return True


def update_user_activity(
    conn: sqlite3.Connection,
    user_id: str,
    log_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """
    Edit quantity, activity_date, or notes on an existing emission record while
    strictly preserving the original emission factor snapshot.
    """
    if "factor_value" in payload or "co2e_kg" in payload or "factor_value_snapshot" in payload:
        raise CalculationValidationError(
            "Emission factors and CO2e totals cannot be modified directly by the client."
        )
    existing = conn.execute("SELECT * FROM emission_logs WHERE id = ?", (log_id,)).fetchone()
    if existing is None:
        raise LookupError("Emission record not found.")
    if existing["user_id"] != user_id:
        raise PermissionError("You can only edit your own emission records.")

    qty = (
        validate_positive_quantity(payload["quantity"])
        if "quantity" in payload
        else float(existing["quantity"])
    )
    act_date = (
        validate_iso_date(str(payload["activity_date"])).isoformat()
        if "activity_date" in payload
        else str(existing["activity_date"])
    )
    notes = (
        str(payload["notes"]).strip()[:300]
        if "notes" in payload
        else str(existing["notes"])
    )

    # Preserve original factor snapshot stored at creation time
    factor_val = float(existing["factor_value_snapshot"])
    new_co2e = round(qty * factor_val, 6)
    new_dedup = compute_dedup_key(
        user_id=user_id,
        activity_type=existing["activity_type"],
        sub_type=existing["sub_type"],
        quantity=qty,
        unit=existing["unit"],
        activity_date=act_date,
        notes=notes,
    )

    try:
        conn.execute(
            """
            UPDATE emission_logs
            SET quantity = ?, activity_date = ?, notes = ?, co2e_kg = ?, dedup_key = ?
            WHERE id = ? AND user_id = ?
            """,
            (qty, act_date, notes, new_co2e, new_dedup, log_id, user_id),
        )
    except sqlite3.IntegrityError as exc:
        raise DuplicateActivityError(
            "An identical activity record for this date, quantity, unit, and note already exists."
        ) from exc

    record_audit_log(
        conn,
        actor_id=user_id,
        action="emission_log.updated",
        target_type="emission_log",
        target_id=log_id,
        metadata={
            "previous_quantity": existing["quantity"],
            "new_quantity": qty,
            "previous_co2e_kg": existing["co2e_kg"],
            "new_co2e_kg": new_co2e,
            "preserved_factor_version": existing["factor_version_snapshot"],
        },
    )
    conn.commit()
    row = conn.execute("SELECT * FROM emission_logs WHERE id = ?", (log_id,)).fetchone()
    return dict(row)


def _period_bounds(
    period: str,
    start_date: str | None = None,
    end_date: str | None = None,
) -> tuple[str | None, str | None]:
    today = date.today()
    if period == "7d":
        return (today - timedelta(days=6)).isoformat(), None
    if period == "30d":
        return (today - timedelta(days=29)).isoformat(), None
    if period == "90d":
        return (today - timedelta(days=89)).isoformat(), None
    if period == "this_month":
        return today.replace(day=1).isoformat(), today.isoformat()
    if period == "this_year":
        return today.replace(month=1, day=1).isoformat(), today.isoformat()
    if period == "custom":
        s_iso = validate_iso_date(start_date).isoformat() if start_date else None
        e_iso = validate_iso_date(end_date).isoformat() if end_date else None
        if s_iso and e_iso and s_iso > e_iso:
            raise CalculationValidationError("Custom start date cannot be after end date.")
        return s_iso, e_iso
    if period == "all":
        return None, None
    raise CalculationValidationError(
        "Period must be one of: 7d, 30d, 90d, this_month, this_year, custom, all."
    )


def _previous_period_comparison(
    conn: sqlite3.Connection,
    user_id: str,
    period: str,
    start_iso: str | None,
    end_iso: str | None,
    current_total: float,
    category: str | None = None,
) -> dict[str, Any] | None:
    """Compute equal-length prior-window comparison ONLY when prior records exist."""
    if period == "all" or not start_iso:
        return None
    s_date = date.fromisoformat(start_iso)
    e_date = date.fromisoformat(end_iso) if end_iso else date.today()
    span_days = (e_date - s_date).days + 1
    if span_days <= 0:
        return None
    prev_end = s_date - timedelta(days=1)
    prev_start = prev_end - timedelta(days=span_days - 1)
    prior_rows = list_user_activities(
        conn,
        user_id,
        category=category,
        start_date=prev_start.isoformat(),
        end_date=prev_end.isoformat(),
    )
    if not prior_rows:
        return None
    prev_total = round(sum(float(r["co2e_kg"]) for r in prior_rows), 3)
    delta_kg = round(current_total - prev_total, 3)
    delta_pct = round((delta_kg / prev_total) * 100.0, 1) if prev_total > 0 else None
    return {
        "previous_start": prev_start.isoformat(),
        "previous_end": prev_end.isoformat(),
        "previous_total_co2e_kg": prev_total,
        "previous_entry_count": len(prior_rows),
        "delta_kg": delta_kg,
        "delta_pct": delta_pct,
    }


def get_daily_budget(
    conn: sqlite3.Connection,
    user_id: str,
    *,
    local_date: str | None = None,
) -> dict[str, Any]:
    clean_date = (
        validate_iso_date(local_date).isoformat()
        if local_date
        else default_local_date_iso()
    )
    today_rows = list_user_activities(
        conn,
        user_id,
        start_date=clean_date,
        end_date=clean_date,
    )
    target_row = conn.execute(
        "SELECT user_id, daily_target_kg, warning_threshold_pct, updated_at FROM daily_emission_targets WHERE user_id = ?",
        (user_id,),
    ).fetchone()
    return evaluate_daily_budget(
        today_rows,
        local_date=clean_date,
        target_row=dict(target_row) if target_row else None,
    )


def upsert_daily_target(
    conn: sqlite3.Connection,
    user_id: str,
    payload: dict[str, Any],
    *,
    local_date: str | None = None,
) -> dict[str, Any]:
    # Reject client-supplied calculated emissions or tampering fields
    if "daily_emissions_kg" in payload or "usage_pct" in payload or "status" in payload:
        raise CalculationValidationError(
            "Daily emission totals and warning statuses are computed server-side."
        )
    target_kg = validate_daily_target_kg(payload.get("daily_target_kg"))
    warn_pct = validate_warning_threshold_pct(payload.get("warning_threshold_pct"))
    now = utc_now_iso()

    conn.execute(
        """
        INSERT INTO daily_emission_targets (user_id, daily_target_kg, warning_threshold_pct, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
            daily_target_kg = excluded.daily_target_kg,
            warning_threshold_pct = excluded.warning_threshold_pct,
            updated_at = excluded.updated_at
        """,
        (user_id, target_kg, warn_pct, now),
    )
    record_audit_log(
        conn,
        actor_id=user_id,
        action="daily_target.updated",
        target_type="daily_emission_target",
        target_id=user_id,
        metadata={"daily_target_kg": target_kg, "warning_threshold_pct": warn_pct},
    )
    conn.commit()
    return get_daily_budget(conn, user_id, local_date=local_date)


def get_dashboard_summary(
    conn: sqlite3.Connection,
    user_id: str,
    *,
    period: str = "30d",
    granularity: str = "daily",
    category: str | None = None,
    start_date: str | None = None,
    end_date: str | None = None,
    local_date: str | None = None,
) -> dict[str, Any]:
    start_iso, end_iso = _period_bounds(period, start_date=start_date, end_date=end_date)
    rows = list_user_activities(
        conn,
        user_id,
        category=category,
        start_date=start_iso,
        end_date=end_iso,
    )
    summary = summarize_logs(rows, granularity=granularity)

    # Explicit category totals map for all 4 core categories
    cat_totals = {"electricity": 0.0, "petrol": 0.0, "diesel": 0.0, "public_transport": 0.0}
    for r in rows:
        cat = str(r["activity_type"])
        if cat in cat_totals:
            cat_totals[cat] = round(cat_totals[cat] + float(r["co2e_kg"]), 3)

    previous_period = _previous_period_comparison(
        conn,
        user_id,
        period,
        start_iso,
        end_iso,
        float(summary["total_co2e_kg"]),
        category=category,
    )

    verified_count = conn.execute(
        "SELECT COUNT(*) FROM evidence WHERE user_id = ? AND review_status = 'approved'",
        (user_id,),
    ).fetchone()[0]
    pending_count = conn.execute(
        "SELECT COUNT(*) FROM evidence WHERE user_id = ? AND review_status = 'pending'",
        (user_id,),
    ).fetchone()[0]
    points_balance = conn.execute(
        "SELECT COALESCE(SUM(points_delta), 0) FROM reward_transactions WHERE user_id = ?",
        (user_id,),
    ).fetchone()[0]

    daily_budget = get_daily_budget(conn, user_id, local_date=local_date)

    return {
        "period": period,
        "period_start": start_iso,
        "period_end": end_iso,
        "previous_period": previous_period,
        "daily_budget": daily_budget,
        "category_totals": cat_totals,
        "estimated_emissions": summary,
        "verified_activities_count": int(verified_count),
        "pending_evidence_count": int(pending_count),
        "reward_points_balance": int(points_balance),
        "recent_logs": rows[:8],
    }
