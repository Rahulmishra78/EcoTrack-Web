import { escapeHtml, formatCategory, renderCategoryDonutChart, renderMonthlyLineChart } from './charts.js';
import { bindDailyBudgetEvents, renderDailyBudgetCard } from './dailyBudget.js';
import { icon } from './icons.js';
import { emptyState, kpiCard, pageHeader, skeletonDashboard } from './ui.js';

function greetingForHour() {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

function largestCategoryInsight(breakdown) {
  if (!breakdown || breakdown.length === 0) {
    return {
      title: 'Start logging activities to unlock personal insights',
      body: 'Once you save an electricity reading or commute record, EcoTrack identifies your highest emission category from your actual database records.',
      actionLabel: 'Open Carbon Tracker',
      actionNav: 'calculator',
    };
  }
  const top = breakdown[0];
  const label = formatCategory(top.activity_type);
  const tips = {
    electricity:
      'Set AC thermostats to 24–26°C, clean filters regularly, and audit always-on standby appliances.',
    petrol:
      'Combine short errands into single trips and swap solo car commutes for bus or suburban rail where available.',
    diesel:
      'Reduce idling, maintain tyre pressure, and shift intercity or daily commutes to shared rail or bus routes.',
    public_transport:
      'Your highest share comes from shared public transit—prioritizing bus/rail over solo fuel travel keeps per-km intensity low.',
  };
  return {
    title: `Largest category: ${label} (${Number(top.co2e_kg).toFixed(2)} kg CO₂e · ${top.share_pct}%)`,
    body: tips[top.activity_type] || 'Review your Activity History to spot high-intensity entries.',
    actionLabel: 'View Recommendations',
    actionNav: 'recommendations',
  };
}

export function renderDashboard(ctx) {
  const { state } = ctx;
  const dash = state.dashboard;

  if (!state.user) {
    return (
      pageHeader({
        title: 'Carbon Footprint Dashboard',
        subtitle: 'Sign in to view your estimated CO₂e totals, category breakdown, and verified reward points.',
      }) +
      emptyState({
        iconName: 'dashboard',
        title: 'Sign in to open your Dashboard',
        description: 'View deterministic emissions by period, monthly trends, verified challenge counts, and personalized insights.',
        ctaHtml: `
          <button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Switch Account</button>
          <button class="btn btn-secondary" data-nav="landing">${icon('landing')} Overview &amp; How It Works</button>
        `,
      })
    );
  }

  if (state.loadingDashboard) {
    return (
      pageHeader({
        title: 'Carbon Footprint Dashboard',
        subtitle: 'Loading your saved emission records and reward status...',
      }) + skeletonDashboard()
    );
  }

  if (state.dashboardError) {
    return (
      pageHeader({ title: 'Carbon Footprint Dashboard' }) +
      `<div class="alert alert-error" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
        <span>${escapeHtml(state.dashboardError)}</span>
        <button class="btn btn-secondary btn-sm" id="dash-retry-btn">Retry</button>
      </div>`
    );
  }

  if (!dash) {
    return emptyState({
      iconName: 'dashboard',
      title: 'Dashboard data unavailable',
      description: 'Try refreshing or logging your first activity.',
    });
  }

  const est = dash.estimated_emissions;
  const period = state.dashboardPeriod || dash.period || '30d';
  const granularity = est.granularity || 'monthly';
  const catTotals = dash.category_totals || { electricity: 0, petrol: 0, diesel: 0, public_transport: 0 };
  const prev = dash.previous_period;
  const insight = largestCategoryInsight(est.category_breakdown);

  const periodLabels = {
    '7d': 'Last 7 Days',
    '30d': 'Last 30 Days',
    this_month: 'This Month',
    this_year: 'This Year',
    custom: state.dashboardStart && state.dashboardEnd ? `${state.dashboardStart} to ${state.dashboardEnd}` : 'Custom Range',
    all: 'All Recorded History',
  };

  let comparisonHtml = `<span class="badge badge-neutral">No prior-period baseline records available yet</span>`;
  if (prev) {
    const sign = prev.delta_kg > 0 ? '+' : '';
    const pctText = prev.delta_pct !== null ? ` (${sign}${prev.delta_pct}%)` : '';
    const badgeCls = prev.delta_kg <= 0 ? 'badge-verified' : 'badge-points';
    const trendWord = prev.delta_kg <= 0 ? 'lower' : 'higher';
    comparisonHtml = `
      <span class="badge ${badgeCls}">
        ${sign}${Number(prev.delta_kg).toFixed(2)} kg${pctText} ${trendWord} than ${escapeHtml(prev.previous_start)} to ${escapeHtml(prev.previous_end)}
      </span>
    `;
  }

  return `
    <!-- A. Header -->
    <div class="page-header">
      <div>
        <h1 class="page-title">${greetingForHour()}, ${escapeHtml(state.user.display_name)}</h1>
        <p class="page-subtitle" style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <span class="badge ${state.user.role === 'admin' ? 'badge-verified' : 'badge-estimated'}">
            ${escapeHtml(state.user.role.toUpperCase())}
          </span>
          <span>Live metrics computed strictly from your saved database records.</span>
        </p>
      </div>
      <div class="page-header-actions">
        <button class="icon-btn" id="dash-notif-btn" title="${dash.pending_evidence_count} pending submission(s)" aria-label="Notifications">
          ${icon('bell')}
          ${dash.pending_evidence_count > 0 ? '<span class="notif-dot"></span>' : ''}
        </button>
        <button class="btn btn-secondary btn-sm" data-nav="profile">${icon('profile')} Profile</button>
        <button class="btn btn-primary" data-nav="calculator">${icon('plus')} Log Activity</button>
      </div>
    </div>

    <!-- B. Main Carbon Footprint Card -->
    <div class="footprint-hero-card">
      <div>
        <div class="kpi-label">Total Estimated Carbon Footprint · ${escapeHtml(periodLabels[period] || period)}</div>
        <div class="footprint-hero-value">${Number(est.total_co2e_kg).toFixed(2)} kg CO₂e</div>
        <div style="display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center; margin-top:0.25rem;">
          <span class="badge badge-estimated">Estimated CO₂e (Not Verified Credits)</span>
          ${comparisonHtml}
        </div>
      </div>
      <div style="display:flex; gap:0.65rem; flex-wrap:wrap; align-items:center;">
        <button class="btn btn-secondary" data-nav="history">${icon('history')} Activity History</button>
        <button class="btn btn-primary" data-nav="footprint">${icon('footprint')} Detailed Footprint ${icon('arrowRight')}</button>
      </div>
    </div>

    ${renderDailyBudgetCard(ctx)}

    <!-- C. KPI Cards -->
    <div class="grid-4" style="margin-bottom:1.25rem;">
      ${kpiCard({
        label: 'Logged Activities',
        value: String(est.entry_count),
        iconName: 'calculator',
        note: periodLabels[period] || period,
      })}
      ${kpiCard({
        label: 'Verified Activities',
        value: String(dash.verified_activities_count),
        iconName: 'verified',
        badgeHtml: '<span class="badge badge-verified">Admin Approved</span>',
      })}
      ${kpiCard({
        label: 'Pending Approvals',
        value: String(dash.pending_evidence_count),
        iconName: 'clock',
        badgeHtml: dash.pending_evidence_count > 0 ? '<span class="badge badge-pending">In Review</span>' : '<span class="badge badge-neutral">None</span>',
      })}
      ${kpiCard({
        label: 'Reward Points',
        value: `${dash.reward_points_balance} pts`,
        iconName: 'points',
        badgeHtml: '<span class="badge badge-points">Server-Issued</span>',
      })}
    </div>

    <!-- D. Emission Breakdown -->
    <div class="card" style="margin-bottom:1.25rem;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Emission Breakdown by Category</h2>
          <span class="form-hint">Electricity, Petrol, Diesel, and Public Transport totals in selected period</span>
        </div>
        <span class="badge badge-estimated">Estimated CO₂e</span>
      </div>

      <div class="grid-4" style="margin-bottom:1.15rem;">
        ${kpiCard({
          label: 'Electricity',
          value: `${Number(catTotals.electricity || 0).toFixed(2)} kg`,
          iconName: 'electricity',
        })}
        ${kpiCard({
          label: 'Petrol',
          value: `${Number(catTotals.petrol || 0).toFixed(2)} kg`,
          iconName: 'fuel',
        })}
        ${kpiCard({
          label: 'Diesel',
          value: `${Number(catTotals.diesel || 0).toFixed(2)} kg`,
          iconName: 'fuel',
        })}
        ${kpiCard({
          label: 'Public Transport',
          value: `${Number(catTotals.public_transport || 0).toFixed(2)} kg`,
          iconName: 'transit',
        })}
      </div>

      ${renderCategoryDonutChart(est.category_breakdown, est.total_co2e_kg)}
    </div>

    <!-- E. Monthly Emission Trend -->
    <div class="card" style="margin-bottom:1.25rem;">
      <div class="card-header">
        <div>
          <h2 class="card-title">Emission Trend (${escapeHtml(granularity)})</h2>
          <span class="form-hint">Calculated exclusively from actual saved records</span>
        </div>
        <div style="display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center;">
          <select id="dash-period" class="form-control" style="width:auto;" aria-label="Date range filter">
            <option value="7d" ${period === '7d' ? 'selected' : ''}>Last 7 Days</option>
            <option value="30d" ${period === '30d' ? 'selected' : ''}>Last 30 Days</option>
            <option value="this_month" ${period === 'this_month' ? 'selected' : ''}>This Month</option>
            <option value="this_year" ${period === 'this_year' ? 'selected' : ''}>This Year</option>
            <option value="custom" ${period === 'custom' ? 'selected' : ''}>Custom Date Range</option>
            <option value="all" ${period === 'all' ? 'selected' : ''}>All Recorded</option>
          </select>
          <select id="dash-granularity" class="form-control" style="width:auto;" aria-label="Trend grouping">
            <option value="monthly" ${granularity === 'monthly' ? 'selected' : ''}>Monthly</option>
            <option value="weekly" ${granularity === 'weekly' ? 'selected' : ''}>Weekly</option>
            <option value="daily" ${granularity === 'daily' ? 'selected' : ''}>Daily</option>
          </select>
        </div>
      </div>

      ${
        period === 'custom'
          ? `
        <form id="dash-custom-form" class="filter-grid-4" style="grid-template-columns: repeat(3, minmax(0, 1fr)); margin-bottom:1rem;">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="dash-start">Start Date</label>
            <input class="form-control" id="dash-start" type="date" value="${escapeHtml(state.dashboardStart || '')}" required />
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="dash-end">End Date</label>
            <input class="form-control" id="dash-end" type="date" value="${escapeHtml(state.dashboardEnd || '')}" required />
          </div>
          <div>
            <button type="submit" class="btn btn-primary">Apply Custom Range</button>
          </div>
        </form>
      `
          : ''
      }

      ${renderMonthlyLineChart(est.series, { title: 'Emission Trend Line Chart' })}
    </div>

    <!-- F. Recent Activities & G. Sustainability Insights -->
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Recent Activities</h2>
          <button class="btn btn-secondary btn-sm" data-nav="history">View All History</button>
        </div>
        ${
          dash.recent_logs.length === 0
            ? emptyState({
                iconName: 'calculator',
                title: 'No activities in this period',
                description: 'Use Carbon Tracker to calculate and save an activity.',
                ctaHtml: `<button class="btn btn-primary btn-sm" data-nav="calculator">${icon('plus')} Log Activity</button>`,
              })
            : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Activity</th>
                  <th>Date</th>
                  <th>Quantity</th>
                  <th>Emissions</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${dash.recent_logs
                  .map(
                    (row) => `
                  <tr>
                    <td><strong>${escapeHtml(formatCategory(row.activity_type))}</strong></td>
                    <td>${escapeHtml(row.activity_date)}</td>
                    <td>${Number(row.quantity).toFixed(2)} ${escapeHtml(row.unit)}</td>
                    <td><strong>${Number(row.co2e_kg).toFixed(2)} kg</strong></td>
                    <td>${row.source_type === 'demo_seed' ? '<span class="badge badge-demo">Demo Seed</span>' : '<span class="badge badge-estimated">Recorded</span>'}</td>
                    <td>
                      <button class="btn btn-secondary btn-sm" data-view-activity="${escapeHtml(row.id)}">View details</button>
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Sustainability Insights</h2>
          <span class="badge badge-verified">${icon('recommendations')} Data-Driven</span>
        </div>
        <div class="factor-box" style="margin-top:0;">
          <strong>${escapeHtml(insight.title)}</strong>
          <p class="page-subtitle" style="margin-top:0.45rem;">${escapeHtml(insight.body)}</p>
        </div>
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:1rem;">
          <button class="btn btn-primary btn-sm" data-nav="${insight.actionNav}">${escapeHtml(insight.actionLabel)}</button>
          <button class="btn btn-secondary btn-sm" data-nav="assistant">${icon('assistant')} Ask AI Assistant</button>
        </div>
      </div>
    </div>
  `;
}

export function bindDashboardEvents(root, ctx) {
  const { loadDashboard, state, setState, navigate, toast } = ctx;
  bindDailyBudgetEvents(root, ctx);
  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const retryBtn = root.querySelector('#dash-retry-btn');
  if (retryBtn) {
    retryBtn.addEventListener('click', () => loadDashboard());
  }

  const notifBtn = root.querySelector('#dash-notif-btn');
  if (notifBtn) {
    notifBtn.addEventListener('click', () => {
      navigate(state.user?.role === 'admin' ? 'admin' : 'challenges');
    });
  }

  root.querySelectorAll('[data-view-activity]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setState({ inspectingActivityId: btn.dataset.viewActivity });
      navigate('history');
    });
  });

  const periodSel = root.querySelector('#dash-period');
  const granSel = root.querySelector('#dash-granularity');
  if (periodSel) {
    periodSel.addEventListener('change', () => {
      const nextPeriod = periodSel.value;
      const gran = granSel ? granSel.value : 'monthly';
      if (nextPeriod === 'custom') {
        const today = new Date().toISOString().slice(0, 10);
        const start = state.dashboardStart || today.slice(0, 8) + '01';
        const end = state.dashboardEnd || today;
        setState({ dashboardPeriod: 'custom', dashboardStart: start, dashboardEnd: end });
        loadDashboard('custom', gran, start, end);
      } else {
        loadDashboard(nextPeriod, gran);
      }
    });
  }

  if (granSel) {
    granSel.addEventListener('change', () => {
      loadDashboard(
        periodSel ? periodSel.value : (state.dashboardPeriod || '30d'),
        granSel.value,
        state.dashboardStart,
        state.dashboardEnd
      );
    });
  }

  const customForm = root.querySelector('#dash-custom-form');
  if (customForm) {
    customForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const s = root.querySelector('#dash-start').value;
      const en = root.querySelector('#dash-end').value;
      if (s && en && s > en) {
        toast('Start date cannot be after end date.', true);
        return;
      }
      loadDashboard('custom', granSel ? granSel.value : 'monthly', s, en);
    });
  }
}
