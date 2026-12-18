# EcoTrack (EN2-06) — Personal & Community Carbon Footprint Platform

A full-stack web application implementing the **EcoTrack** specification with a Python + SQLite backend, role-based access control, deterministic carbon calculation engine, normalized community leaderboard, evidence verification workflow, idempotent reward ledger, and server-side AI sustainability assistant.

## Running Locally

```powershell
python app.py
```

Open `http://127.0.0.1:8000` in your browser.

### Optional Gemini AI Integration
Copy `.env.example` to `.env` and set `GEMINI_API_KEY` (kept strictly server-side; never exposed to browser code). If `GEMINI_API_KEY` is omitted, the Sustainability Assistant runs in clearly labelled **Offline Analytical Mode** using only the authenticated user's already-calculated database totals.

## Demo Accounts (Seeded & Labelled)

- **Demo Citizen 1**: `citizen1@ecotrack.local` / `CitizenPass123!`
- **Demo Citizen 2**: `citizen2@ecotrack.local` / `CitizenPass123!`
- **Demo Admin Reviewer**: `admin@ecotrack.local` / `AdminPass123!`

## Documented Emission Factors

All calculations use `CO2e (kg) = activity quantity * emission factor` with full factor snapshots stored per record:

- **Electricity**: `0.727 kg CO2e/kWh` — Central Electricity Authority (CEA) CO2 Baseline Database v20.0 (FY 2023-24)
- **Petrol (Litres)**: `2.31 kg CO2e/litre` — India GHG Program / IPCC Mobile Combustion Guidelines
- **Petrol Car (Distance)**: `0.13 kg CO2e/km` — India GHG Program Road Transport Emission Factors
- **Diesel (Litres)**: `2.68 kg CO2e/litre` — India GHG Program / IPCC Mobile Combustion Guidelines
- **Diesel Car (Distance)**: `0.12 kg CO2e/km` — India GHG Program Road Transport Emission Factors
- **City Bus**: `0.015161 kg CO2e/passenger-km` — India GHG Program Road Transport Emission Factors (SRTU)
- **Indian Railways**: `0.00798 kg CO2e/passenger-km` — India GHG Program Rail Transport Emission Factors

## Running Automated Tests

```powershell
python -m unittest discover -s tests -v
```

## Deploying from a Private GitHub Repository (Render / Railway)

Because EcoTrack uses a Python backend and SQLite database, deploy the private repository to a Python host rather than static GitHub Pages:

1. Connect your private GitHub repository (`Rahulmishra78/ecotrack-en206`) to **Render** (uses `render.yaml`) or **Railway** (uses `Procfile`).
2. Start command: `python app.py` (automatically binds `0.0.0.0` and reads the platform `PORT` environment variable).
3. For persistent SQLite storage across redeploys, mount a persistent disk at `/opt/render/project/src/data` (or set `ECOTRACK_DB_PATH` and `ECOTRACK_UPLOAD_DIR` to your persistent volume path).
4. Optionally set `GEMINI_API_KEY` as a server-side environment secret.

