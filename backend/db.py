"""SQLite database initialization, migrations, constraints, and demo seeding."""

from __future__ import annotations

import sqlite3
import uuid
from pathlib import Path

from backend.auth import hash_password, utc_now_iso

# Official, documented emission factors (no invented values; never ships illustrative 0.7 factor)
DOCUMENTED_FACTORS = [
    {
        "id": "fac-electricity-in-cea-v20",
        "activity_type": "electricity",
        "sub_type": "grid_electricity",
        "label": "Grid Electricity (All-India Weighted Average)",
        "factor_value": 0.727,
        "factor_unit": "kg CO2e/kWh",
        "activity_unit": "kWh",
        "geography": "India (All-India Grid)",
        "source_name": "Central Electricity Authority (CEA) CO2 Baseline Database v20.0 (FY 2023-24)",
        "source_url": "https://cea.nic.in/cdm-co2-baseline-database/",
        "valid_from": "2024-12-01",
        "valid_to": "2026-12-31",
        "version": "CEA-v20.0",
    },
    {
        "id": "fac-petrol-litre-igp",
        "activity_type": "petrol",
        "sub_type": "petrol_fuel",
        "label": "Petrol Fuel Combustion (Litres)",
        "factor_value": 2.31,
        "factor_unit": "kg CO2e/litre",
        "activity_unit": "litre",
        "geography": "India",
        "source_name": "India GHG Program / IPCC Mobile Combustion Guidelines (Motor Gasoline)",
        "source_url": "https://indiaghgp.org/",
        "valid_from": "2024-01-01",
        "valid_to": "2026-12-31",
        "version": "IGP-IPCC-2024",
    },
    {
        "id": "fac-petrol-km-igp",
        "activity_type": "petrol",
        "sub_type": "petrol_car_distance",
        "label": "Petrol Passenger Car (Distance)",
        "factor_value": 0.13,
        "factor_unit": "kg CO2e/km",
        "activity_unit": "km",
        "geography": "India",
        "source_name": "India GHG Program — India Specific Road Transport Emission Factors (Petrol Hatchback/Car)",
        "source_url": "https://indiaghgp.org/",
        "valid_from": "2024-01-01",
        "valid_to": "2026-12-31",
        "version": "IGP-Road-2015-v1",
    },
    {
        "id": "fac-diesel-litre-igp",
        "activity_type": "diesel",
        "sub_type": "diesel_fuel",
        "label": "Diesel Fuel Combustion (Litres)",
        "factor_value": 2.68,
        "factor_unit": "kg CO2e/litre",
        "activity_unit": "litre",
        "geography": "India",
        "source_name": "India GHG Program / IPCC Mobile Combustion Guidelines (Diesel)",
        "source_url": "https://indiaghgp.org/",
        "valid_from": "2024-01-01",
        "valid_to": "2026-12-31",
        "version": "IGP-IPCC-2024",
    },
    {
        "id": "fac-diesel-km-igp",
        "activity_type": "diesel",
        "sub_type": "diesel_car_distance",
        "label": "Diesel Passenger Car (Distance)",
        "factor_value": 0.12,
        "factor_unit": "kg CO2e/km",
        "activity_unit": "km",
        "geography": "India",
        "source_name": "India GHG Program — India Specific Road Transport Emission Factors (Diesel Car)",
        "source_url": "https://indiaghgp.org/",
        "valid_from": "2024-01-01",
        "valid_to": "2026-12-31",
        "version": "IGP-Road-2015-v1",
    },
    {
        "id": "fac-public-bus-igp",
        "activity_type": "public_transport",
        "sub_type": "city_bus",
        "label": "Public Transport — Intracity Diesel Bus",
        "factor_value": 0.015161,
        "factor_unit": "kg CO2e/passenger-km",
        "activity_unit": "passenger-km",
        "geography": "India",
        "source_name": "India GHG Program — India Specific Road Transport Emission Factors (SRTU Intracity Bus)",
        "source_url": "https://indiaghgp.org/",
        "valid_from": "2024-01-01",
        "valid_to": "2026-12-31",
        "version": "IGP-Road-2015-v1",
    },
    {
        "id": "fac-public-rail-igp",
        "activity_type": "public_transport",
        "sub_type": "rail_commute",
        "label": "Public Transport — Indian Railways (Suburban / Passenger Rail)",
        "factor_value": 0.00798,
        "factor_unit": "kg CO2e/passenger-km",
        "activity_unit": "passenger-km",
        "geography": "India",
        "source_name": "India GHG Program — India Specific Rail Transport Emission Factors",
        "source_url": "https://indiaghgp.org/",
        "valid_from": "2024-01-01",
        "valid_to": "2026-12-31",
        "version": "IGP-Rail-2015-v1",
    },
]

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS communities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    locality TEXT NOT NULL,
    description TEXT NOT NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('citizen', 'admin')) DEFAULT 'citizen',
    community_id TEXT REFERENCES communities(id) ON DELETE SET NULL,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS emission_factors (
    id TEXT PRIMARY KEY,
    activity_type TEXT NOT NULL CHECK (activity_type IN ('electricity', 'petrol', 'diesel', 'public_transport')),
    sub_type TEXT NOT NULL,
    label TEXT NOT NULL,
    factor_value REAL NOT NULL CHECK (factor_value > 0),
    factor_unit TEXT NOT NULL,
    activity_unit TEXT NOT NULL,
    geography TEXT NOT NULL,
    source_name TEXT NOT NULL,
    source_url TEXT NOT NULL,
    valid_from TEXT NOT NULL,
    valid_to TEXT NOT NULL,
    version TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (activity_type, sub_type, activity_unit, version)
);

CREATE TABLE IF NOT EXISTS emission_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    activity_type TEXT NOT NULL,
    sub_type TEXT NOT NULL,
    quantity REAL NOT NULL CHECK (quantity > 0),
    unit TEXT NOT NULL,
    factor_id TEXT NOT NULL REFERENCES emission_factors(id),
    factor_value_snapshot REAL NOT NULL CHECK (factor_value_snapshot > 0),
    factor_unit_snapshot TEXT NOT NULL,
    factor_source_snapshot TEXT NOT NULL,
    factor_geography_snapshot TEXT NOT NULL,
    factor_version_snapshot TEXT NOT NULL,
    factor_valid_from_snapshot TEXT NOT NULL,
    factor_valid_to_snapshot TEXT NOT NULL,
    co2e_kg REAL NOT NULL CHECK (co2e_kg >= 0),
    activity_date TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'demo_seed', 'bill_confirmed')) DEFAULT 'manual',
    notes TEXT NOT NULL DEFAULT '',
    dedup_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, dedup_key)
);

CREATE TABLE IF NOT EXISTS challenges (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    rules TEXT NOT NULL,
    category TEXT NOT NULL,
    points INTEGER NOT NULL CHECK (points > 0),
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('joined', 'submitted', 'completed')) DEFAULT 'joined',
    joined_at TEXT NOT NULL,
    completed_at TEXT,
    UNIQUE (user_id, challenge_id)
);

CREATE TABLE IF NOT EXISTS evidence (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    challenge_id TEXT NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL CHECK (file_size > 0),
    storage_path TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    review_status TEXT NOT NULL CHECK (review_status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
    submitted_at TEXT NOT NULL,
    reviewed_by TEXT REFERENCES profiles(id),
    reviewed_at TEXT,
    review_note TEXT
);

CREATE TABLE IF NOT EXISTS reward_transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    points_delta INTEGER NOT NULL,
    reason TEXT NOT NULL,
    evidence_id TEXT REFERENCES evidence(id),
    challenge_id TEXT REFERENCES challenges(id),
    created_by TEXT NOT NULL REFERENCES profiles(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL REFERENCES profiles(id),
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    metadata_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_recommendations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    prompt TEXT NOT NULL,
    response_text TEXT NOT NULL,
    provider TEXT NOT NULL,
    data_snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_emission_targets (
    user_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    daily_target_kg REAL NOT NULL CHECK (daily_target_kg > 0 AND daily_target_kg <= 10000),
    warning_threshold_pct REAL NOT NULL DEFAULT 70.0 CHECK (warning_threshold_pct >= 10 AND warning_threshold_pct < 100),
    updated_at TEXT NOT NULL
);

-- Indexes for user/date, community, challenge/status, and review queue queries
CREATE INDEX IF NOT EXISTS idx_profiles_community ON profiles(community_id);
CREATE INDEX IF NOT EXISTS idx_emission_logs_user_date ON emission_logs(user_id, activity_date DESC);
CREATE INDEX IF NOT EXISTS idx_user_challenges_user ON user_challenges(user_id, challenge_id);
CREATE INDEX IF NOT EXISTS idx_evidence_status ON evidence(review_status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_evidence_user_challenge ON evidence(user_id, challenge_id);
CREATE INDEX IF NOT EXISTS idx_rewards_user ON reward_transactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

-- Append-only enforcement on reward_transactions and audit_logs
CREATE TRIGGER IF NOT EXISTS trg_reward_transactions_no_update
BEFORE UPDATE ON reward_transactions
BEGIN
    SELECT RAISE(ABORT, 'reward_transactions is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_reward_transactions_no_delete
BEFORE DELETE ON reward_transactions
BEGIN
    SELECT RAISE(ABORT, 'reward_transactions is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
    SELECT RAISE(ABORT, 'audit_logs is append-only');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
    SELECT RAISE(ABORT, 'audit_logs is append-only');
END;
"""


def get_connection(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


def init_db(db_path: Path, seed_demo: bool = True) -> None:
    conn = get_connection(db_path)
    try:
        conn.executescript(SCHEMA_SQL)
        for fac in DOCUMENTED_FACTORS:
            conn.execute(
                """
                INSERT INTO emission_factors (
                    id, activity_type, sub_type, label, factor_value, factor_unit,
                    activity_unit, geography, source_name, source_url, valid_from, valid_to, version, active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                ON CONFLICT(id) DO UPDATE SET
                    factor_value = excluded.factor_value,
                    source_name = excluded.source_name,
                    valid_from = excluded.valid_from,
                    valid_to = excluded.valid_to,
                    active = 1
                """,
                (
                    fac["id"],
                    fac["activity_type"],
                    fac["sub_type"],
                    fac["label"],
                    fac["factor_value"],
                    fac["factor_unit"],
                    fac["activity_unit"],
                    fac["geography"],
                    fac["source_name"],
                    fac["source_url"],
                    fac["valid_from"],
                    fac["valid_to"],
                    fac["version"],
                ),
            )
        if seed_demo:
            _seed_demo_data(conn)
        conn.commit()
    finally:
        conn.close()


def _seed_demo_data(conn: sqlite3.Connection) -> None:
    existing = conn.execute("SELECT COUNT(*) FROM profiles").fetchone()[0]
    if existing > 0:
        return

    now = utc_now_iso()

    communities = [
        (
            "comm-indiranagar",
            "Indiranagar Green Block [Demo]",
            "Bengaluru, Karnataka",
            "Demo neighbourhood community tracking household electricity and daily commuter mode shifts.",
            1,
            now,
        ),
        (
            "comm-koramangala",
            "Koramangala Eco Collective [Demo]",
            "Bengaluru, Karnataka",
            "Demo residential sustainability group piloting public transit and energy efficiency challenges.",
            1,
            now,
        ),
        (
            "comm-adyar",
            "Adyar Coastal Ward [Demo]",
            "Chennai, Tamil Nadu",
            "Demo ward community comparing normalized per-member emissions and verified challenge participation.",
            1,
            now,
        ),
    ]
    conn.executemany(
        """
        INSERT INTO communities (id, name, locality, description, is_demo, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        communities,
    )

    users = [
        (
            "user-demo-citizen-1",
            "citizen1@ecotrack.local",
            hash_password("CitizenPass123!"),
            "Aarav Sharma (Demo Citizen)",
            "citizen",
            "comm-indiranagar",
            1,
            now,
        ),
        (
            "user-demo-citizen-2",
            "citizen2@ecotrack.local",
            hash_password("CitizenPass123!"),
            "Meera Nair (Demo Citizen)",
            "citizen",
            "comm-koramangala",
            1,
            now,
        ),
        (
            "user-demo-admin",
            "admin@ecotrack.local",
            hash_password("AdminPass123!"),
            "Priya Menon (Demo Admin Reviewer)",
            "admin",
            "comm-indiranagar",
            1,
            now,
        ),
    ]
    conn.executemany(
        """
        INSERT INTO profiles (id, email, password_hash, display_name, role, community_id, is_demo, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        users,
    )

    challenges = [
        (
            "chal-transit-week",
            "Public Transit Commute Week [Demo]",
            "Replace at least 3 solo car commutes this week with city bus or suburban rail.",
            "Upload a transit ticket, smartcard trip history screenshot, or pass receipt showing travel dates.",
            "public_transport",
            120,
            "2026-11-01",
            "2027-03-31",
            1,
            1,
            now,
        ),
        (
            "chal-ac-setpoint",
            "24°C Cooling & Standby Audit [Demo]",
            "Reduce household peak electricity draw by auditing standby appliances and setting AC to 24°C+.",
            "Upload a photo of your thermostat/AC setpoint or electricity meter comparison note.",
            "electricity",
            90,
            "2026-11-01",
            "2027-03-31",
            1,
            1,
            now,
        ),
        (
            "chal-carpool-cycle",
            "Zero-Solo-Fuel Weekend [Demo]",
            "Complete weekend errands via walking, cycling, or shared public transport instead of petrol/diesel car.",
            "Upload a brief activity log screenshot or transit receipt from the weekend.",
            "petrol",
            75,
            "2026-11-01",
            "2027-03-31",
            1,
            1,
            now,
        ),
    ]
    conn.executemany(
        """
        INSERT INTO challenges (id, title, description, rules, category, points, start_at, end_at, active, is_demo, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        challenges,
    )

    # Seed realistic demo emission logs using the real documented factors (never synthetic 0.7!)
    # Imported lazily here to avoid circular import at module load
    from backend.domain.calculator import calculate_emission, compute_dedup_key

    demo_entries = [
        ("user-demo-citizen-1", "electricity", "grid_electricity", 142.0, "kWh", "2026-12-03", "Demo seeded household billing period"),
        ("user-demo-citizen-1", "petrol", "petrol_car_distance", 34.0, "km", "2026-12-07", "Demo seeded city commute"),
        ("user-demo-citizen-1", "public_transport", "city_bus", 48.0, "passenger-km", "2026-12-11", "Demo seeded bus commute"),
        ("user-demo-citizen-1", "electricity", "grid_electricity", 68.0, "kWh", "2026-12-14", "Demo seeded mid-month reading"),
        ("user-demo-citizen-2", "electricity", "grid_electricity", 110.0, "kWh", "2026-12-04", "Demo seeded apartment meter"),
        ("user-demo-citizen-2", "public_transport", "rail_commute", 90.0, "passenger-km", "2026-12-09", "Demo seeded suburban rail"),
        ("user-demo-citizen-2", "diesel", "diesel_car_distance", 22.0, "km", "2026-12-13", "Demo seeded weekend trip"),
    ]

    for uid, act_type, sub_type, qty, unit, act_date, note in demo_entries:
        row = conn.execute(
            "SELECT * FROM emission_factors WHERE activity_type = ? AND sub_type = ? AND activity_unit = ? AND active = 1",
            (act_type, sub_type, unit),
        ).fetchone()
        factor = dict(row)
        calc = calculate_emission(qty, unit, act_date, factor)
        dedup = compute_dedup_key(uid, act_type, sub_type, qty, unit, act_date, note)
        conn.execute(
            """
            INSERT INTO emission_logs (
                id, user_id, activity_type, sub_type, quantity, unit,
                factor_id, factor_value_snapshot, factor_unit_snapshot,
                factor_source_snapshot, factor_geography_snapshot, factor_version_snapshot,
                factor_valid_from_snapshot, factor_valid_to_snapshot,
                co2e_kg, activity_date, source_type, notes, dedup_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo_seed', ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                uid,
                act_type,
                sub_type,
                calc.quantity,
                calc.unit,
                factor["id"],
                factor["factor_value"],
                factor["factor_unit"],
                factor["source_name"],
                factor["geography"],
                factor["version"],
                factor["valid_from"],
                factor["valid_to"],
                calc.co2e_kg,
                act_date,
                note,
                dedup,
                now,
            ),
        )

    # Seed one completed & approved challenge for citizen-2 so community leaderboard & rewards have real initial state
    conn.execute(
        """
        INSERT INTO user_challenges (id, user_id, challenge_id, status, joined_at, completed_at)
        VALUES (?, 'user-demo-citizen-2', 'chal-transit-week', 'completed', ?, ?)
        """,
        ("uc-demo-1", now, now),
    )
    conn.execute(
        """
        INSERT INTO evidence (
            id, user_id, challenge_id, file_name, mime_type, file_size,
            storage_path, note, review_status, submitted_at, reviewed_by, reviewed_at, review_note
        ) VALUES (?, 'user-demo-citizen-2', 'chal-transit-week', 'demo-transit-receipt.txt', 'text/plain', 128,
                  'demo-seeded', 'Demo seeded transit pass verification', 'approved', ?, 'user-demo-admin', ?,
                  'Demo verified transit pass dates match challenge window.')
        """,
        ("ev-demo-1", now, now),
    )
    conn.execute(
        """
        INSERT INTO reward_transactions (
            id, user_id, points_delta, reason, evidence_id, challenge_id, created_by, idempotency_key, created_at
        ) VALUES (?, 'user-demo-citizen-2', 120, 'Approved challenge: Public Transit Commute Week [Demo]',
                  'ev-demo-1', 'chal-transit-week', 'user-demo-admin', 'reward:evidence:ev-demo-1', ?)
        """,
        ("rew-demo-1", now),
    )
    conn.execute(
        """
        INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata_json, created_at)
        VALUES (?, 'user-demo-admin', 'evidence.approved', 'evidence', 'ev-demo-1',
                '{"challenge_id":"chal-transit-week","points_awarded":120,"note":"Demo seed approval"}', ?)
        """,
        ("aud-demo-1", now),
    )
