import { escapeHtml, formatCategory, renderCategoryDonutChart, renderTrendBarChart } from './charts.js';
import { icon } from './icons.js';
import { emptyState, kpiCard, pageHeader, skeletonDashboard } from './ui.js';

function isoWeekKey(isoDateStr) {
  const parts = String(isoDateStr).split('-').map(Number);
  if (parts.length !== 3) return String(isoDateStr).slice(0, 7);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function renderFootprint(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'My Footprint',
        subtitle: 'Detailed personal carbon breakdown across categories, sub-types, and time periods.',
      }) +
      emptyState({
        iconName: 'footprint',
        title: 'Sign in to view My Footprint',
        description: 'Inspect your personal category totals, sub-type intensity, and monthly emissions.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Switch Account</button>`,
      })
    );
  }

  if (state.loadingActivities && (!state.activities || state.activities.length === 0)) {
    return (
      pageHeader({
        title: 'My Footprint',
        subtitle: 'Calculating analytical breakdowns from your saved activity records...',
      }) + skeletonDashboard()
    );
  }

  if (state.activitiesError) {
    return (
      pageHeader({ title: 'My Footprint' }) +
      `<div class="alert alert-error" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
        <span>${escapeHtml(state.activitiesError)}</span>
        <button class="btn btn-secondary btn-sm" id="fp-retry-btn">Retry</button>
      </div>`
    );
  }

  const activities = state.activities || [];
  const gran = state.footprintGranularity || 'monthly';
  const totalCo2e = activities.reduce((acc, r) => acc + Number(r.co2e_kg || 0), 0);

  const catMap = {};
  const subTypeMap = {};
  const bucketMap = {};
  for (const r of activities) {
    const kg = Number(r.co2e_kg || 0);
    catMap[r.activity_type] = catMap[r.activity_type] || { activity_type: r.activity_type, co2e_kg: 0, count: 0 };
    catMap[r.activity_type].co2e_kg += kg;
    catMap[r.activity_type].count += 1;

    const sk = `${r.activity_type}|${r.sub_type}|${r.unit}`;
    subTypeMap[sk] = subTypeMap[sk] || {
      activity_type: r.activity_type,
      sub_type: r.sub_type,
      unit: r.unit,
      quantity: 0,
      co2e_kg: 0,
      count: 0,
    };
    subTypeMap[sk].quantity += Number(r.quantity || 0);
    subTypeMap[sk].co2e_kg += kg;
    subTypeMap[sk].count += 1;

    const key =
      gran === 'daily'
        ? String(r.activity_date)
        : gran === 'weekly'
          ? isoWeekKey(r.activity_date)
          : String(r.activity_date).slice(0, 7);
    bucketMap[key] = (bucketMap[key] || 0) + kg;
  }

  const breakdown = Object.values(catMap)
    .map((c) => ({ ...c, share_pct: totalCo2e > 0 ? Math.round((c.co2e_kg / totalCo2e) * 1000) / 10 : 0 }))
    .sort((a, b) => b.co2e_kg - a.co2e_kg);
  const subTypes = Object.values(subTypeMap).sort((a, b) => b.co2e_kg - a.co2e_kg);
  const series = Object.entries(bucketMap)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([period, co2e_kg]) => ({ period, co2e_kg }));

  return `
    ${pageHeader({
      title: 'My Footprint',
      subtitle: 'Detailed analytical view derived strictly from your saved SQLite activity records (estimated CO₂e).',
      actionsHtml: `
        <button class="btn btn-secondary btn-sm" data-nav="history">${icon('history')} Activity History</button>
        <button class="btn btn-secondary btn-sm" data-nav="reports">${icon('reports')} Reports &amp; Export</button>
        <button class="btn btn-primary btn-sm" data-nav="calculator">${icon('plus')} Log Activity</button>
      `,
    })}

    <div class="grid-3" style="margin-bottom:1.1rem;">
      ${kpiCard({
        label: 'All-Time Estimated CO₂e',
        value: `${totalCo2e.toFixed(2)} kg`,
        iconName: 'footprint',
        badgeHtml: '<span class="badge badge-estimated">Estimated CO₂e</span>',
      })}
      ${kpiCard({
        label: 'Saved Activity Records',
        value: String(activities.length),
        iconName: 'history',
        note: `${subTypes.length} active sub-type(s)`,
      })}
      ${kpiCard({
        label: 'Largest Source',
        value: breakdown[0] ? formatCategory(breakdown[0].activity_type) : 'None yet',
        iconName: 'recommendations',
        note: breakdown[0] ? `${breakdown[0].share_pct}% · ${breakdown[0].co2e_kg.toFixed(2)} kg` : 'Log an activity first',
      })}
    </div>

    ${
      activities.length === 0
        ? emptyState({
            iconName: 'footprint',
            title: 'No saved footprint analytics yet',
            description: 'Log your first electricity or transport activity in Carbon Tracker to generate category shares and monthly charts.',
            ctaHtml: `<button class="btn btn-primary" data-nav="calculator">${icon('plus')} Open Carbon Tracker</button>`,
          })
        : `
      <div class="grid-2" style="margin-bottom:1.1rem;">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Category Breakdown</h2>
              <span class="form-hint">Share of total estimated CO₂e by category</span>
            </div>
            <span class="badge badge-estimated">Estimated</span>
          </div>
          ${renderCategoryDonutChart(breakdown, totalCo2e)}
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Footprint by Period (${escapeHtml(gran)})</h2>
              <span class="form-hint">Grouped by activity date</span>
            </div>
            <select id="fp-granularity" class="form-control" style="width:auto;" aria-label="Footprint chart granularity">
              <option value="monthly" ${gran === 'monthly' ? 'selected' : ''}>Monthly</option>
              <option value="weekly" ${gran === 'weekly' ? 'selected' : ''}>Weekly</option>
              <option value="daily" ${gran === 'daily' ? 'selected' : ''}>Daily</option>
            </select>
          </div>
          ${renderTrendBarChart(series, { title: 'My Footprint Period Chart' })}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Consumption &amp; Emissions by Activity Sub-Type</h2>
            <span class="form-hint">Aggregated across all ${activities.length} saved record(s)</span>
          </div>
          <button class="btn btn-secondary btn-sm" data-nav="factors">${icon('factors')} Factor Library</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Activity Sub-Type</th>
                <th>Entries</th>
                <th>Total Quantity</th>
                <th>Total Estimated CO₂e</th>
                <th>Share</th>
              </tr>
            </thead>
            <tbody>
              ${subTypes
                .map((s) => {
                  const pct = totalCo2e > 0 ? ((s.co2e_kg / totalCo2e) * 100).toFixed(1) : '0.0';
                  return `
                  <tr>
                    <td><strong>${escapeHtml(formatCategory(s.activity_type))}</strong></td>
                    <td>${escapeHtml(s.sub_type.replace(/_/g, ' '))}</td>
                    <td>${s.count}</td>
                    <td>${s.quantity.toFixed(2)} ${escapeHtml(s.unit)}</td>
                    <td><strong>${s.co2e_kg.toFixed(2)} kg</strong></td>
                    <td>${pct}%</td>
                  </tr>
                `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `
    }
  `;
}

export function bindFootprintEvents(root, ctx) {
  const { setState, loadActivities, navigate } = ctx;
  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const retryBtn = root.querySelector('#fp-retry-btn');
  if (retryBtn) {
    retryBtn.addEventListener('click', () => loadActivities());
  }

  const granSel = root.querySelector('#fp-granularity');
  if (granSel) {
    granSel.addEventListener('change', () => {
      setState({ footprintGranularity: granSel.value });
    });
  }
}
