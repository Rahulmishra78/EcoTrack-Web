import { escapeHtml, formatCategory } from './charts.js';
import { icon } from './icons.js';
import { emptyState, pageHeader } from './ui.js';

export function renderFactors(ctx) {
  const { state } = ctx;
  const factors = state.factors || [];
  const q = (state.factorSearch || '').trim().toLowerCase();
  const catFilter = state.factorCategoryFilter || 'all';

  const filtered = factors.filter((f) => {
    if (catFilter !== 'all' && f.activity_type !== catFilter) return false;
    if (!q) return true;
    return `${f.activity_type} ${f.label} ${f.source_name} ${f.geography} ${f.version} ${f.activity_unit}`
      .toLowerCase()
      .includes(q);
  });

  return `
    ${pageHeader({
      title: 'Emission Factor Library',
      subtitle: 'Read-only directory of verified emission factors configured in the EcoTrack calculation engine. Unsupported categories are never guessed.',
      actionsHtml: `<button class="btn btn-primary btn-sm" data-nav="calculator">${icon('calculator')} Open Carbon Tracker</button>`,
    })}

    <div class="card" style="margin-bottom:1.25rem;">
      <div class="filter-grid-2">
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" for="fac-search">Search Factor, Source, or Version</label>
          <input class="form-control" id="fac-search" type="search" value="${escapeHtml(state.factorSearch || '')}" placeholder="e.g. CEA, India GHG Program, kWh..." />
        </div>
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" for="fac-cat">Activity Category</label>
          <select class="form-control" id="fac-cat">
            <option value="all" ${catFilter === 'all' ? 'selected' : ''}>All Categories (${factors.length})</option>
            <option value="electricity" ${catFilter === 'electricity' ? 'selected' : ''}>Electricity</option>
            <option value="petrol" ${catFilter === 'petrol' ? 'selected' : ''}>Petrol</option>
            <option value="diesel" ${catFilter === 'diesel' ? 'selected' : ''}>Diesel</option>
            <option value="public_transport" ${catFilter === 'public_transport' ? 'selected' : ''}>Public Transport</option>
          </select>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Configured Factors (${filtered.length})</h2>
        <span class="badge badge-verified">${icon('factors')} Database Source of Truth</span>
      </div>
      ${
        filtered.length === 0
          ? emptyState({
              iconName: 'factors',
              title: 'No factors match your search',
              description: 'Clear the search box or switch category to view all configured factors.',
            })
          : `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category &amp; Method</th>
                <th>Factor Value</th>
                <th>Required Unit</th>
                <th>Geography</th>
                <th>Validity Window</th>
                <th>Source &amp; Version</th>
              </tr>
            </thead>
            <tbody>
              ${filtered
                .map(
                  (f) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(formatCategory(f.activity_type))}</strong><br />
                    <span class="form-hint">${escapeHtml(f.label)}</span>
                  </td>
                  <td><strong>${f.factor_value}</strong><br /><span class="form-hint">${escapeHtml(f.factor_unit)}</span></td>
                  <td><code>${escapeHtml(f.activity_unit)}</code></td>
                  <td>${escapeHtml(f.geography)}</td>
                  <td>${escapeHtml(f.valid_from)}<br /><span class="form-hint">to ${escapeHtml(f.valid_to)}</span></td>
                  <td>
                    <a href="${escapeHtml(f.source_url)}" target="_blank" rel="noopener">${escapeHtml(f.source_name)}</a><br />
                    <span class="badge badge-neutral">${escapeHtml(f.version)}</span>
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
  `;
}

export function bindFactorsEvents(root, ctx) {
  const { setState, navigate } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const search = root.querySelector('#fac-search');
  if (search) {
    search.addEventListener('input', () => setState({ factorSearch: search.value }));
  }

  const cat = root.querySelector('#fac-cat');
  if (cat) {
    cat.addEventListener('change', () => setState({ factorCategoryFilter: cat.value }));
  }
}
