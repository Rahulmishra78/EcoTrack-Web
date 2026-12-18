import { icon } from './icons.js';
import { escapeHtml } from './charts.js';

export function renderLanding(ctx) {
  const { state } = ctx;
  const user = state.user;
  const communityCount = (state.communities || []).length;

  return `
    <div class="hero-banner">
      <div class="grid-2" style="align-items:center; gap:2rem;">
        <div>
          <span class="badge badge-points">EN2-06 · Environmental Technology Platform</span>
          <h1>Measure lifestyle emissions with transparent math. Reward verified community action.</h1>
          <p>
            EcoTrack separates deterministic <strong>estimated CO₂e</strong> calculations (using documented
            Indian grid and transport factors) from human-reviewed <strong>verified activities</strong> and
            server-issued <strong>reward points</strong>.
          </p>
          <div class="hero-actions">
            ${
              user
                ? `<button class="btn btn-accent" data-nav="dashboard">${icon('dashboard')} Open User Dashboard</button>
                   <button class="btn btn-secondary" data-nav="calculator">${icon('calculator')} Log Activity</button>`
                : `<button class="btn btn-accent" data-nav="auth">${icon('auth')} Get Started / Try Demo</button>
                   <button class="btn btn-secondary" data-nav="community">${icon('community')} View Leaderboard</button>`
            }
          </div>
        </div>

        <div style="background:rgba(255,255,255,0.1); border:1px solid rgba(255,255,255,0.2); border-radius:14px; padding:1.15rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.85rem;">
            <strong style="font-size:0.95rem;">Documented Factor Snapshot</strong>
            <span class="badge badge-demo">Sample Reference</span>
          </div>
          <div style="display:flex; flex-direction:column; gap:0.65rem; font-size:0.88rem;">
            <div style="background:rgba(16,54,39,0.55); padding:0.7rem 0.85rem; border-radius:10px; display:flex; justify-content:space-between; gap:0.75rem;">
              <span>${icon('electricity')} India Grid Electricity</span>
              <strong>0.727 kg CO₂e / kWh</strong>
            </div>
            <div style="background:rgba(16,54,39,0.55); padding:0.7rem 0.85rem; border-radius:10px; display:flex; justify-content:space-between; gap:0.75rem;">
              <span>${icon('fuel')} Petrol Fuel Combustion</span>
              <strong>2.31 kg CO₂e / litre</strong>
            </div>
            <div style="background:rgba(16,54,39,0.55); padding:0.7rem 0.85rem; border-radius:10px; display:flex; justify-content:space-between; gap:0.75rem;">
              <span>${icon('transit')} Intracity Bus Commute</span>
              <strong>0.0152 kg CO₂e / pax-km</strong>
            </div>
          </div>
          <div style="margin-top:0.75rem; font-size:0.78rem; color:rgba(255,255,255,0.82);">
            Sources: CEA CO₂ Baseline Database v20.0 &amp; India GHG Program. ${communityCount} demo communities active.
          </div>
        </div>
      </div>
    </div>

    <div class="grid-3" style="margin-bottom:1.25rem;">
      <div class="card">
        <div class="kpi-top" style="margin-bottom:0.65rem;">
          <span class="badge badge-estimated">1 · Deterministic Math</span>
          <span class="kpi-icon-wrap">${icon('calculator')}</span>
        </div>
        <h3 style="margin:0 0 0.4rem;">Carbon Tracker</h3>
        <p class="page-subtitle">
          Enter electricity (kWh), petrol/diesel (litres or km), or public transit (passenger-km).
          Inspect the exact factor source, unit, geography, and validity period before saving.
        </p>
      </div>
      <div class="card">
        <div class="kpi-top" style="margin-bottom:0.65rem;">
          <span class="badge badge-verified">2 · Audited Verification</span>
          <span class="kpi-icon-wrap">${icon('verified')}</span>
        </div>
        <h3 style="margin:0 0 0.4rem;">Challenges &amp; Evidence</h3>
        <p class="page-subtitle">
          Join neighbourhood sustainability challenges, upload proof files securely, and earn append-only
          reward points only after authorized administrator review.
        </p>
      </div>
      <div class="card">
        <div class="kpi-top" style="margin-bottom:0.65rem;">
          <span class="badge badge-points">3 · Normalized Fairly</span>
          <span class="kpi-icon-wrap">${icon('community')}</span>
        </div>
        <h3 style="margin:0 0 0.4rem;">Community Leaderboard</h3>
        <p class="page-subtitle">
          Rankings normalize verified points and estimated footprint per member with full formula disclosure.
          Private activity logs are never exposed to other members.
        </p>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Platform Integrity &amp; Scope Commitments</h2>
        <span class="badge badge-neutral">${icon('shield')} Transparent Reporting</span>
      </div>
      <div class="grid-2">
        <ul style="margin:0; padding-left:1.2rem; color:var(--text-muted); font-size:0.91rem; display:flex; flex-direction:column; gap:0.45rem;">
          <li><strong>Estimated CO₂e:</strong> Calculated deterministically as <code>quantity × documented factor</code> with a stored factor snapshot on every record.</li>
          <li><strong>Verified Activity:</strong> Granted only after an administrator reviews uploaded evidence and logs a decision reason.</li>
          <li><strong>Reward Points:</strong> Gamification points issued server-side with idempotency keys — never presented as certified carbon credits.</li>
        </ul>
        <ul style="margin:0; padding-left:1.2rem; color:var(--text-muted); font-size:0.91rem; display:flex; flex-direction:column; gap:0.45rem;">
          <li><strong>No Unverified Impact Claims:</strong> Seeded demo accounts, readings, and communities are explicitly marked with <code>Demo</code> badges.</li>
          <li><strong>AI Separation:</strong> The Sustainability Assistant explains already-calculated totals and suggests habits — it never invents factors or modifies logs.</li>
          <li><strong>Manual &amp; Verified Inputs:</strong> No fabricated live utility scraping; user-confirmed inputs and documented factors remain the source of truth.</li>
        </ul>
      </div>
    </div>
  `;
}

export function bindLandingEvents(root, ctx) {
  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigate(btn.dataset.nav));
  });
}
