import { localTodayIso } from '../services/apiClient.js';
import { escapeHtml, formatCategory } from './charts.js';
import { icon } from './icons.js';

function statusMeta(budget) {
  if (!budget || !budget.target_configured) {
    return {
      cls: 'badge-neutral',
      barCls: 'tone-neutral',
      alertCls: 'alert-info',
      iconName: 'progress',
      label: 'Target Not Set',
    };
  }
  if (budget.status === 'within_target') {
    return {
      cls: 'badge-verified',
      barCls: 'tone-green',
      alertCls: 'alert-success',
      iconName: 'verified',
      label: 'GREEN · Within Target',
    };
  }
  if (budget.status === 'approaching_target') {
    return {
      cls: 'badge-pending',
      barCls: 'tone-yellow',
      alertCls: 'alert-warn',
      iconName: 'clock',
      label: 'YELLOW · Approaching Target',
    };
  }
  return {
    cls: 'badge-rejected',
    barCls: 'tone-red',
    alertCls: 'alert-error',
    iconName: 'bell',
    label: 'RED · Target Exceeded',
  };
}

export function renderDailyBudgetCard(ctx) {
  const { state } = ctx;
  const dash = state.dashboard;
  const budget = dash?.daily_budget;

  if (!budget) {
    return `
      <div class="card budget-card" style="margin-bottom:1.25rem;">
        <div class="card-header">
          <h2 class="card-title">Personal Carbon Emission Budget</h2>
          <span class="badge badge-neutral">Unavailable</span>
        </div>
        <div class="alert alert-warn" style="margin-bottom:0;">
          Daily budget metrics could not be loaded right now. Existing dashboard data remains active.
        </div>
      </div>
    `;
  }

  const meta = statusMeta(budget);
  const isEditing = Boolean(state.editingDailyTarget) || !budget.target_configured;
  const usagePct = budget.usage_pct !== null && budget.usage_pct !== undefined ? Number(budget.usage_pct) : 0;
  const barWidth = Math.min(100, Math.max(0, usagePct));
  const contributor = budget.largest_contributor;
  const currentTargetVal = budget.daily_target_kg ?? '';
  const currentThresholdVal = budget.warning_threshold_pct ?? 70;

  return `
    <section class="card budget-card" aria-label="Personal Carbon Emission Budget" style="margin-bottom:1.25rem;">
      <div class="card-header">
        <div>
          <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
            <h2 class="card-title">Personal Carbon Emission Budget</h2>
            <span class="badge badge-neutral">${icon('clock')} Today: ${escapeHtml(budget.local_date)}</span>
            <span class="badge ${meta.cls}">${icon(meta.iconName)} ${escapeHtml(meta.label)}</span>
          </div>
          <span class="form-hint">Tracks daily estimated greenhouse gas emissions (kg CO₂e) from today's saved records against your personal planning target.</span>
        </div>
        ${
          budget.target_configured
            ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-toggle-daily-target">
                ${state.editingDailyTarget ? 'Cancel' : 'Edit Target'}
              </button>`
            : ''
        }
      </div>

      <div class="budget-stats-grid">
        <div class="budget-stat-box">
          <span class="kpi-label">Daily Target</span>
          <strong class="budget-stat-val">${budget.target_configured ? `${Number(budget.daily_target_kg).toFixed(2)} kg CO₂e` : 'Not set'}</strong>
          <span class="form-hint">Personal planning target</span>
        </div>
        <div class="budget-stat-box">
          <span class="kpi-label">Today's Emissions</span>
          <strong class="budget-stat-val">${Number(budget.daily_emissions_kg).toFixed(2)} kg CO₂e</strong>
          <span class="form-hint">${budget.today_entry_count} saved activity(s) today</span>
        </div>
        <div class="budget-stat-box">
          <span class="kpi-label">${budget.excess_kg > 0 ? 'Exceeded By' : 'Remaining Budget'}</span>
          <strong class="budget-stat-val" style="${budget.excess_kg > 0 ? 'color:var(--danger);' : ''}">
            ${
              !budget.target_configured
                ? '—'
                : budget.excess_kg > 0
                  ? `+${Number(budget.excess_kg).toFixed(2)} kg CO₂e`
                  : `${Number(budget.remaining_budget_kg).toFixed(2)} kg CO₂e`
            }
          </strong>
          <span class="form-hint">${budget.excess_kg > 0 ? 'Over daily target' : 'Available today'}</span>
        </div>
        <div class="budget-stat-box">
          <span class="kpi-label">Target Used</span>
          <strong class="budget-stat-val">${budget.target_configured ? `${usagePct.toFixed(1)}%` : '—'}</strong>
          <span class="form-hint">Warn at ${Number(currentThresholdVal).toFixed(0)}% · Max 100%</span>
        </div>
      </div>

      ${
        budget.target_configured
          ? `
        <div class="budget-progress-wrap">
          <div class="budget-bar-track" role="progressbar" aria-valuenow="${Math.round(usagePct)}" aria-valuemin="0" aria-valuemax="100" aria-label="Daily emission budget used">
            <div class="budget-bar-fill ${meta.barCls}" style="width:${barWidth.toFixed(1)}%;"></div>
          </div>
          <div style="display:flex; justify-content:space-between; font-size:0.76rem; color:var(--text-muted); margin-top:0.25rem;">
            <span>0%</span>
            <span>Warning (${Number(currentThresholdVal).toFixed(0)}%)</span>
            <span>100% (${Number(budget.daily_target_kg).toFixed(2)} kg)</span>
          </div>
        </div>
      `
          : ''
      }

      <div class="alert ${meta.alertCls}" role="status" style="margin-top:0.85rem; margin-bottom:${contributor || isEditing ? '0.85rem' : '0'};">
        <div style="display:flex; align-items:flex-start; gap:0.5rem;">
          ${icon(meta.iconName)}
          <div>
            <strong>${escapeHtml(budget.warning_message)}</strong>
            ${
              budget.excess_kg > 0
                ? `<div style="margin-top:0.2rem;">Today's estimated emissions exceed your daily target by <strong>${Number(budget.excess_kg).toFixed(2)} kg CO₂e</strong>.</div>`
                : ''
            }
          </div>
        </div>
      </div>

      ${
        contributor
          ? `
        <div class="factor-box" style="margin-top:0; margin-bottom:${isEditing ? '0.9rem' : '0'};">
          <div style="display:flex; justify-content:space-between; gap:0.5rem; flex-wrap:wrap;">
            <strong>Largest contributor today: ${escapeHtml(formatCategory(contributor.activity_type))}</strong>
            <span><strong>${Number(contributor.co2e_kg).toFixed(2)} kg CO₂e</strong> (${contributor.share_pct}% of today's total)</span>
          </div>
          <div class="form-hint" style="margin-top:0.35rem;">
            <strong>Suggestion:</strong> ${escapeHtml(contributor.suggestion)}
          </div>
        </div>
      `
          : budget.target_configured
            ? `<p class="form-hint" style="margin:0;">No activities recorded for ${escapeHtml(budget.local_date)} yet (0.00 kg CO₂e). Log an activity in Carbon Tracker to update today's budget.</p>`
            : ''
      }

      ${
        isEditing
          ? `
        <form id="daily-target-form" style="margin-top:0.85rem; padding-top:0.9rem; border-top:1px solid var(--border);">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.65rem;">
            <strong>${budget.target_configured ? 'Update Personal Daily Target' : 'Configure Personal Daily Target'}</strong>
            <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary btn-sm" data-target-preset="5">5 kg/day preset</button>
              <button type="button" class="btn btn-secondary btn-sm" data-target-preset="8">8 kg/day preset</button>
              <button type="button" class="btn btn-secondary btn-sm" data-target-preset="12">12 kg/day preset</button>
            </div>
          </div>

          <div class="form-grid">
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="daily-target-input">Daily Emission Target (kg CO₂e)</label>
              <input class="form-control" id="daily-target-input" type="number" step="0.1" min="0.1" max="10000" required
                     value="${escapeHtml(currentTargetVal)}" placeholder="e.g. 5" />
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="daily-warn-input">Yellow Warning Threshold (%)</label>
              <input class="form-control" id="daily-warn-input" type="number" step="1" min="10" max="99" required
                     value="${escapeHtml(currentThresholdVal)}" />
            </div>
          </div>

          <p class="form-hint" style="margin:0.5rem 0 0.75rem;">
            Note: There is no single universally accepted daily personal emission limit. Your target is a personal planning goal and changing it does not modify historical records.
          </p>

          ${state.dailyTargetError ? `<div class="alert alert-error">${escapeHtml(state.dailyTargetError)}</div>` : ''}

          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            <button type="submit" class="btn btn-primary btn-sm" id="btn-save-daily-target" ${state.savingDailyTarget ? 'disabled' : ''}>
              ${state.savingDailyTarget ? 'Saving...' : 'Save Daily Target'}
            </button>
          </div>
        </form>
      `
          : ''
      }
    </section>
  `;
}

export function bindDailyBudgetEvents(root, ctx) {
  const { dataClient, state, setState, loadDashboard, toast } = ctx;

  const toggleBtn = root.querySelector('#btn-toggle-daily-target');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      setState({
        editingDailyTarget: !state.editingDailyTarget,
        dailyTargetError: null,
      });
    });
  }

  root.querySelectorAll('[data-target-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = root.querySelector('#daily-target-input');
      if (inp) inp.value = btn.dataset.targetPreset;
    });
  });

  const form = root.querySelector('#daily-target-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const targetVal = root.querySelector('#daily-target-input').value;
      const warnVal = root.querySelector('#daily-warn-input').value;
      setState({ savingDailyTarget: true, dailyTargetError: null });
      try {
        await dataClient.saveDailyBudget({
          daily_target_kg: Number(targetVal),
          warning_threshold_pct: Number(warnVal),
          local_date: localTodayIso(),
        });
        toast('Daily emission target updated.');
        state.editingDailyTarget = false;
        state.savingDailyTarget = false;
        await loadDashboard();
      } catch (err) {
        setState({
          savingDailyTarget: false,
          dailyTargetError: err.message,
        });
      }
    });
  }
}
