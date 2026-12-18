import { escapeHtml, formatCategory } from './charts.js';
import { icon } from './icons.js';
import { emptyState, pageHeader } from './ui.js';

const ACTION_GUIDE = {
  electricity: [
    'Set air-conditioner thermostats to 24–26°C and clean filters monthly to cut cooling draw.',
    'Switch off phantom standby loads (routers, chargers, TVs) overnight using switched power strips.',
    'Compare monthly kWh readings in Activity History to spot seasonal spikes before making reduction claims.',
  ],
  petrol: [
    'Consolidate short solo car errands into a single weekly trip to reduce cold-start fuel consumption.',
    'Shift recurring single-occupant commutes onto bus or suburban rail where routes exist.',
    'Join the Zero-Solo-Fuel Weekend challenge to earn verified community reward points.',
  ],
  diesel: [
    'Avoid prolonged engine idling in traffic or loading zones and maintain recommended tyre pressure.',
    'Evaluate rail or bus alternatives for medium-distance recurring passenger travel.',
  ],
  public_transport: [
    'Continue favoring intracity bus and suburban rail over private cars to keep per-passenger-km intensity low.',
    'Keep transit tickets or pass screenshots if you join Public Transit Commute Week for verified rewards.',
  ],
};

function targetStorageKey(userId) {
  return `ecotrack_target_${userId}`;
}

export function renderRecommendations(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'Sustainability Recommendations',
        subtitle: 'Data-driven reduction suggestions and personal monthly targets based on your actual logged activities.',
      }) +
      emptyState({
        iconName: 'recommendations',
        title: 'Sign in for personalized recommendations',
        description: 'Recommendations are derived directly from your highest recorded emission categories.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Switch Account</button>`,
      })
    );
  }

  const activities = state.activities || [];
  const totalCo2e = activities.reduce((acc, r) => acc + Number(r.co2e_kg || 0), 0);
  const byCat = {};
  for (const r of activities) {
    byCat[r.activity_type] = (byCat[r.activity_type] || 0) + Number(r.co2e_kg || 0);
  }
  const sortedCats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);

  let savedTarget = null;
  try {
    const raw = localStorage.getItem(targetStorageKey(state.user.id));
    if (raw) savedTarget = JSON.parse(raw);
  } catch {
    savedTarget = null;
  }

  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthTotal = activities
    .filter((r) => String(r.activity_date).startsWith(currentMonth))
    .reduce((acc, r) => acc + Number(r.co2e_kg || 0), 0);

  return `
    ${pageHeader({
      title: 'Sustainability Recommendations',
      subtitle: 'Practical actions ranked by your actual recorded emission categories, paired with optional personal monthly caps.',
      actionsHtml: `<button class="btn btn-secondary btn-sm" data-nav="assistant">${icon('assistant')} Ask AI Assistant</button>`,
    })}

    <div class="grid-2" style="margin-bottom:1.25rem;">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Personal Monthly Budget Target</h2>
          <span class="badge badge-neutral">Saved Locally</span>
        </div>
        <p class="page-subtitle" style="margin-bottom:0.85rem;">
          Set an optional personal monthly estimated CO₂e budget (${escapeHtml(currentMonth)}).
          This is a self-tracking goal stored in your browser and is not a certified carbon target.
        </p>
        <form id="rec-target-form">
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="rec-target-kg">Monthly Target (kg CO₂e)</label>
              <input class="form-control" id="rec-target-kg" type="number" min="1" step="any" required
                     value="${escapeHtml(savedTarget?.monthly_kg ?? '')}" placeholder="e.g. 180" />
            </div>
            <div class="form-group">
              <label class="form-label" for="rec-target-focus">Focus Category</label>
              <select class="form-control" id="rec-target-focus">
                <option value="electricity" ${savedTarget?.focus === 'electricity' ? 'selected' : ''}>Electricity</option>
                <option value="petrol" ${savedTarget?.focus === 'petrol' ? 'selected' : ''}>Petrol</option>
                <option value="diesel" ${savedTarget?.focus === 'diesel' ? 'selected' : ''}>Diesel</option>
                <option value="public_transport" ${savedTarget?.focus === 'public_transport' ? 'selected' : ''}>Public Transport</option>
              </select>
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-sm">Save Personal Target</button>
        </form>

        ${
          savedTarget?.monthly_kg
            ? `
          <div class="factor-box">
            <div style="display:flex; justify-content:space-between; font-size:0.88rem; margin-bottom:0.35rem;">
              <span>Current Month (${escapeHtml(currentMonth)})</span>
              <strong>${monthTotal.toFixed(2)} / ${Number(savedTarget.monthly_kg).toFixed(2)} kg CO₂e</strong>
            </div>
            <div style="width:100%; height:10px; background:#DCEBE4; border-radius:999px; overflow:hidden;">
              <div style="width:${Math.min(100, (monthTotal / Number(savedTarget.monthly_kg)) * 100).toFixed(1)}%; height:100%; background:${monthTotal > Number(savedTarget.monthly_kg) ? 'var(--amber)' : 'var(--fresh)'}; border-radius:999px;"></div>
            </div>
          </div>
        `
            : ''
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Your Highest Impact Categories</h2>
          <span class="badge badge-estimated">From Saved Logs</span>
        </div>
        ${
          sortedCats.length === 0
            ? emptyState({
                iconName: 'recommendations',
                title: 'No emissions logged yet',
                description: 'Log activities in Carbon Tracker to receive category-ranked recommendations.',
                ctaHtml: `<button class="btn btn-primary btn-sm" data-nav="calculator">${icon('plus')} Log Activity</button>`,
              })
            : sortedCats
                .map(([cat, kg]) => {
                  const pct = totalCo2e > 0 ? ((kg / totalCo2e) * 100).toFixed(1) : '0.0';
                  return `
                  <div style="padding:0.7rem 0; border-bottom:1px solid var(--border);">
                    <div style="display:flex; justify-content:space-between; margin-bottom:0.35rem;">
                      <strong>${escapeHtml(formatCategory(cat))}</strong>
                      <span><strong>${kg.toFixed(2)} kg</strong> (${pct}%)</span>
                    </div>
                    <ul style="margin:0; padding-left:1.15rem; font-size:0.86rem; color:var(--text-muted);">
                      ${(ACTION_GUIDE[cat] || []).map((tip) => `<li>${escapeHtml(tip)}</li>`).join('')}
                    </ul>
                  </div>
                `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

export function bindRecommendationsEvents(root, ctx) {
  const { state, navigate, toast, setState } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const form = root.querySelector('#rec-target-form');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const kg = Number(root.querySelector('#rec-target-kg').value);
      const focus = root.querySelector('#rec-target-focus').value;
      if (!Number.isFinite(kg) || kg <= 0) {
        toast('Monthly target must be positive.', true);
        return;
      }
      localStorage.setItem(
        targetStorageKey(state.user.id),
        JSON.stringify({ monthly_kg: kg, focus, updated_at: new Date().toISOString() })
      );
      toast('Personal monthly target saved.');
      setState({});
    });
  }
}
