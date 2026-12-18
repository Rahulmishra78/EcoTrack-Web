import { escapeHtml, formatCategory } from './charts.js';
import { icon } from './icons.js';
import { emptyState, pageHeader, skeletonDashboard } from './ui.js';

const PAGE_SIZE = 10;

export function renderHistory(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'Activity History',
        subtitle: 'Search, filter, inspect, edit, and delete your saved emission activities.',
      }) +
      emptyState({
        iconName: 'history',
        title: 'Sign in to view Activity History',
        description: 'Your saved emission logs and factor snapshots are strictly private to your account.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Switch Account</button>`,
      })
    );
  }

  if (state.loadingActivities && (!state.activities || state.activities.length === 0)) {
    return (
      pageHeader({
        title: 'Activity History',
        subtitle: 'Loading your saved emission ledger...',
      }) + skeletonDashboard()
    );
  }

  if (state.activitiesError) {
    return (
      pageHeader({ title: 'Activity History' }) +
      `<div class="alert alert-error" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
        <span>${escapeHtml(state.activitiesError)}</span>
        <button class="btn btn-secondary btn-sm" id="hist-retry-btn">Retry</button>
      </div>`
    );
  }

  const filters = state.historyFilters || { category: 'all', start_date: '', end_date: '', query: '' };
  const rawActivities = state.activities || [];
  const q = (filters.query || '').trim().toLowerCase();
  const activities = q
    ? rawActivities.filter((r) =>
        `${r.activity_type} ${r.sub_type} ${r.notes} ${r.factor_version_snapshot} ${r.factor_source_snapshot} ${r.activity_date}`
          .toLowerCase()
          .includes(q)
      )
    : rawActivities;

  const totalPages = Math.max(1, Math.ceil(activities.length / PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, state.historyPage || 1), totalPages);
  const startIdx = (currentPage - 1) * PAGE_SIZE;
  const pagedActivities = activities.slice(startIdx, startIdx + PAGE_SIZE);

  const inspected = rawActivities.find((a) => a.id === state.inspectingActivityId);
  const editing = rawActivities.find((a) => a.id === state.editingActivityId);
  const totalCo2e = activities.reduce((acc, r) => acc + Number(r.co2e_kg || 0), 0);

  return `
    ${pageHeader({
      title: 'Activity History',
      subtitle: 'Search, inspect factor snapshots, edit quantities/dates (preserving original factors), or delete records.',
      actionsHtml: `
        <button class="btn btn-secondary btn-sm" data-nav="reports">${icon('reports')} Export CSV / PDF</button>
        <button class="btn btn-primary btn-sm" data-nav="calculator">${icon('plus')} Log New Activity</button>
      `,
    })}

    <div class="card" style="margin-bottom:1.1rem;">
      <form id="history-filter-form" class="filter-grid-4">
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" for="hist-search">Search Notes / Source / Version</label>
          <input class="form-control" id="hist-search" type="search" value="${escapeHtml(filters.query || '')}" placeholder="e.g. CEA, bus, December..." />
        </div>
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" for="hist-cat">Category</label>
          <select class="form-control" id="hist-cat">
            <option value="all" ${filters.category === 'all' ? 'selected' : ''}>All Categories</option>
            <option value="electricity" ${filters.category === 'electricity' ? 'selected' : ''}>Electricity</option>
            <option value="petrol" ${filters.category === 'petrol' ? 'selected' : ''}>Petrol</option>
            <option value="diesel" ${filters.category === 'diesel' ? 'selected' : ''}>Diesel</option>
            <option value="public_transport" ${filters.category === 'public_transport' ? 'selected' : ''}>Public Transport</option>
          </select>
        </div>
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" for="hist-start">From Date</label>
          <input class="form-control" id="hist-start" type="date" value="${escapeHtml(filters.start_date)}" />
        </div>
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" for="hist-end">To Date</label>
          <input class="form-control" id="hist-end" type="date" value="${escapeHtml(filters.end_date)}" />
        </div>
        <div style="grid-column: 1 / -1; display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center;">
          <button type="submit" class="btn btn-primary btn-sm">${icon('search')} Apply Filters</button>
          <button type="button" class="btn btn-secondary btn-sm" id="hist-reset">Reset</button>
          <span class="form-hint" style="margin-left:auto;">Showing <strong>${activities.length}</strong> record(s) · Filtered total: <strong>${totalCo2e.toFixed(2)} kg CO₂e</strong></span>
        </div>
      </form>
    </div>

    ${
      inspected
        ? `
      <div class="card" style="margin-bottom:1.1rem; border-left:4px solid var(--fresh);">
        <div class="card-header">
          <h2 class="card-title">Calculation Snapshot Details</h2>
          <button class="btn btn-secondary btn-sm" id="close-inspect-btn">Close</button>
        </div>
        <div class="factor-meta-grid" style="margin-top:0;">
          <div><strong>Record ID:</strong> <code>${escapeHtml(inspected.id)}</code></div>
          <div><strong>Activity:</strong> ${escapeHtml(formatCategory(inspected.activity_type))} (${escapeHtml(inspected.sub_type.replace(/_/g, ' '))})</div>
          <div><strong>Quantity &amp; Unit:</strong> ${Number(inspected.quantity).toFixed(2)} ${escapeHtml(inspected.unit)}</div>
          <div><strong>Activity Date:</strong> ${escapeHtml(inspected.activity_date)}</div>
          <div><strong>Factor Snapshot:</strong> ${inspected.factor_value_snapshot} ${escapeHtml(inspected.factor_unit_snapshot)}</div>
          <div><strong>Factor Version:</strong> ${escapeHtml(inspected.factor_version_snapshot)}</div>
          <div><strong>Factor Geography:</strong> ${escapeHtml(inspected.factor_geography_snapshot)}</div>
          <div><strong>Factor Source:</strong> ${escapeHtml(inspected.factor_source_snapshot)}</div>
          <div><strong>Validity Window:</strong> ${escapeHtml(inspected.factor_valid_from_snapshot)} to ${escapeHtml(inspected.factor_valid_to_snapshot)}</div>
          <div><strong>Recorded At:</strong> ${escapeHtml(inspected.created_at)}</div>
          <div style="grid-column: 1 / -1;">
            <strong>Formula:</strong>
            <code>${Number(inspected.quantity)} ${escapeHtml(inspected.unit)} × ${inspected.factor_value_snapshot} ${escapeHtml(inspected.factor_unit_snapshot)} = ${Number(inspected.co2e_kg).toFixed(2)} kg CO₂e</code>
          </div>
        </div>
      </div>
    `
        : ''
    }

    ${
      editing
        ? `
      <div class="card" style="margin-bottom:1.1rem; border-left:4px solid var(--amber);">
        <div class="card-header">
          <div>
            <h2 class="card-title">Edit Activity Record</h2>
            <p class="form-hint" style="margin:0.2rem 0 0;">
              Original factor snapshot preserved: <strong>${editing.factor_value_snapshot} ${escapeHtml(editing.factor_unit_snapshot)}</strong> (${escapeHtml(editing.factor_version_snapshot)})
            </p>
          </div>
          <button class="btn btn-secondary btn-sm" id="close-edit-btn">Cancel</button>
        </div>
        <form id="edit-activity-form">
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="edit-qty">Quantity (${escapeHtml(editing.unit)})</label>
              <input class="form-control" id="edit-qty" type="number" step="any" min="0.01" required value="${escapeHtml(editing.quantity)}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="edit-date">Activity Date</label>
              <input class="form-control" id="edit-date" type="date" required value="${escapeHtml(editing.activity_date)}" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="edit-notes">Notes</label>
            <input class="form-control" id="edit-notes" type="text" maxlength="300" value="${escapeHtml(editing.notes || '')}" />
          </div>
          <div id="edit-error"></div>
          <button type="submit" class="btn btn-primary" id="save-edit-btn">${icon('verified')} Save Updated Record</button>
        </form>
      </div>
    `
        : ''
    }

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Saved Activity Ledger (${activities.length})</h2>
        <span class="badge badge-neutral">Private to You</span>
      </div>
      ${
        activities.length === 0
          ? emptyState({
              iconName: 'history',
              title: 'No matching activity records',
              description: 'Try clearing search or date filters, or log a new activity in Carbon Tracker.',
              ctaHtml: `
                <button class="btn btn-secondary btn-sm" id="empty-reset-btn">Reset Filters</button>
                <button class="btn btn-primary btn-sm" data-nav="calculator">${icon('plus')} Log Activity</button>
              `,
            })
          : `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Activity</th>
                <th>Quantity</th>
                <th>Emission Factor</th>
                <th>Estimated CO₂e</th>
                <th>Notes</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${pagedActivities
                .map(
                  (row) => `
                <tr>
                  <td>${escapeHtml(row.activity_date)}</td>
                  <td>
                    <strong>${escapeHtml(formatCategory(row.activity_type))}</strong><br />
                    <span class="form-hint">${escapeHtml(row.sub_type.replace(/_/g, ' '))}</span>
                  </td>
                  <td>${Number(row.quantity).toFixed(2)} ${escapeHtml(row.unit)}</td>
                  <td>
                    <strong>${row.factor_value_snapshot} ${escapeHtml(row.factor_unit_snapshot)}</strong><br />
                    <span class="form-hint">${escapeHtml(row.factor_source_snapshot)} (${escapeHtml(row.factor_version_snapshot)})</span>
                  </td>
                  <td><strong>${Number(row.co2e_kg).toFixed(2)} kg</strong></td>
                  <td>
                    ${row.source_type === 'demo_seed' ? '<span class="badge badge-demo">Demo Seed</span> ' : ''}
                    <span class="form-hint">${escapeHtml(row.notes || '—')}</span>
                  </td>
                  <td>
                    <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
                      <button class="btn btn-secondary btn-sm" data-inspect-log="${escapeHtml(row.id)}">Inspect</button>
                      <button class="btn btn-secondary btn-sm" data-edit-log="${escapeHtml(row.id)}">Edit</button>
                      ${
                        state.confirmDeleteActivityId === row.id
                          ? `<button class="btn btn-danger btn-sm" data-confirm-delete-log="${escapeHtml(row.id)}">Confirm Delete</button>
                             <button class="btn btn-secondary btn-sm" id="cancel-delete-log">Cancel</button>`
                          : `<button class="btn btn-danger btn-sm" data-ask-delete-log="${escapeHtml(row.id)}">Delete</button>`
                      }
                    </div>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
        ${
          totalPages > 1
            ? `
          <div class="pagination-bar">
            <span>Showing ${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, activities.length)} of ${activities.length} (Page ${currentPage} of ${totalPages})</span>
            <div style="display:flex; gap:0.45rem;">
              <button class="btn btn-secondary btn-sm" id="hist-prev-page" ${currentPage <= 1 ? 'disabled' : ''}>Previous</button>
              <button class="btn btn-secondary btn-sm" id="hist-next-page" ${currentPage >= totalPages ? 'disabled' : ''}>Next</button>
            </div>
          </div>
        `
            : ''
        }
      `
      }
    </div>
  `;
}

export function bindHistoryEvents(root, ctx) {
  const { dataClient, state, setState, loadActivities, loadDashboard, navigate, toast } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const retryBtn = root.querySelector('#hist-retry-btn');
  if (retryBtn) retryBtn.addEventListener('click', () => loadActivities());

  const form = root.querySelector('#history-filter-form');
  const searchInput = root.querySelector('#hist-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      state.historyFilters = { ...(state.historyFilters || {}), query: searchInput.value };
      state.historyPage = 1;
    });
  }

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const next = {
        query: searchInput ? searchInput.value : '',
        category: root.querySelector('#hist-cat').value,
        start_date: root.querySelector('#hist-start').value,
        end_date: root.querySelector('#hist-end').value,
      };
      setState({ historyFilters: next, historyPage: 1 });
      await loadActivities(next);
    });
  }

  const resetHandler = async () => {
    const next = { category: 'all', start_date: '', end_date: '', query: '' };
    setState({ historyFilters: next, historyPage: 1 });
    await loadActivities(next);
  };

  const resetBtn = root.querySelector('#hist-reset');
  if (resetBtn) resetBtn.addEventListener('click', resetHandler);
  const emptyResetBtn = root.querySelector('#empty-reset-btn');
  if (emptyResetBtn) emptyResetBtn.addEventListener('click', resetHandler);

  const prevBtn = root.querySelector('#hist-prev-page');
  if (prevBtn) prevBtn.addEventListener('click', () => setState({ historyPage: Math.max(1, (state.historyPage || 1) - 1) }));
  const nextBtn = root.querySelector('#hist-next-page');
  if (nextBtn) nextBtn.addEventListener('click', () => setState({ historyPage: (state.historyPage || 1) + 1 }));

  root.querySelectorAll('[data-inspect-log]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setState({ inspectingActivityId: btn.dataset.inspectLog, editingActivityId: null });
    });
  });

  const closeInspectBtn = root.querySelector('#close-inspect-btn');
  if (closeInspectBtn) {
    closeInspectBtn.addEventListener('click', () => setState({ inspectingActivityId: null }));
  }

  root.querySelectorAll('[data-edit-log]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setState({ editingActivityId: btn.dataset.editLog, inspectingActivityId: null });
    });
  });

  const closeEditBtn = root.querySelector('#close-edit-btn');
  if (closeEditBtn) {
    closeEditBtn.addEventListener('click', () => setState({ editingActivityId: null }));
  }

  const editForm = root.querySelector('#edit-activity-form');
  if (editForm) {
    editForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = root.querySelector('#edit-error');
      const saveBtn = root.querySelector('#save-edit-btn');
      errBox.innerHTML = '';
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        await dataClient.updateActivity(state.editingActivityId, {
          quantity: Number(root.querySelector('#edit-qty').value),
          activity_date: root.querySelector('#edit-date').value,
          notes: root.querySelector('#edit-notes').value,
        });
        toast('Record updated (original factor snapshot preserved).');
        setState({ editingActivityId: null });
        await Promise.all([loadActivities(), loadDashboard()]);
      } catch (err) {
        errBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
        saveBtn.disabled = false;
        saveBtn.innerHTML = `${icon('verified')} Save Updated Record`;
      }
    });
  }

  root.querySelectorAll('[data-ask-delete-log]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setState({ confirmDeleteActivityId: btn.dataset.askDeleteLog });
    });
  });

  const cancelDeleteBtn = root.querySelector('#cancel-delete-log');
  if (cancelDeleteBtn) {
    cancelDeleteBtn.addEventListener('click', () => setState({ confirmDeleteActivityId: null }));
  }

  root.querySelectorAll('[data-confirm-delete-log]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.confirmDeleteLog;
      btn.disabled = true;
      btn.textContent = 'Deleting...';
      try {
        await dataClient.deleteActivity(id);
        toast('Emission log deleted.');
        setState({ confirmDeleteActivityId: null, inspectingActivityId: null, editingActivityId: null });
        await Promise.all([loadActivities(), loadDashboard()]);
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
        btn.textContent = 'Confirm Delete';
      }
    });
  });
}
