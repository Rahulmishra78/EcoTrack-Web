import { localTodayIso } from '../services/apiClient.js';
import { escapeHtml, formatCategory } from './charts.js';
import { icon } from './icons.js';
import { emptyState, pageHeader } from './ui.js';

const CATEGORY_TILES = [
  { key: 'electricity', label: 'Electricity', hint: 'Grid kWh billing', icon: 'electricity' },
  { key: 'petrol', label: 'Petrol', hint: 'Litres or car km', icon: 'fuel' },
  { key: 'diesel', label: 'Diesel', hint: 'Litres or car km', icon: 'fuel' },
  { key: 'public_transport', label: 'Public Transport', hint: 'Bus or rail pax-km', icon: 'transit' },
];

export function renderCalculator(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'Carbon Tracker',
        subtitle: 'Calculate and save personal electricity and travel emissions using documented factors.',
      }) +
      emptyState({
        iconName: 'calculator',
        title: 'Sign in to use the Carbon Tracker',
        description: 'Preview deterministic CO₂e calculations and save verified factor snapshots to your personal footprint.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Register</button>`,
      })
    );
  }

  const factors = state.factors || [];
  const selectedCategory =
    state.calcForm?.category ||
    (factors.find((f) => f.id === state.calcForm?.factor_id)?.activity_type) ||
    'electricity';
  const categoryFactors = factors.filter((f) => f.activity_type === selectedCategory);
  const selectedFactor =
    categoryFactors.find((f) => f.id === state.calcForm?.factor_id) || categoryFactors[0] || factors[0];
  const todayIso = localTodayIso();
  const preview = state.calcPreview;
  const qtyRaw = state.calcForm?.quantity ?? '';
  const parsedQty = Number(qtyRaw);
  const hasInvalidQty = qtyRaw !== '' && (!Number.isFinite(parsedQty) || parsedQty <= 0);

  return `
    ${pageHeader({
      title: 'Carbon Tracker',
      subtitle: 'Formula: <code>CO₂e (kg) = activity quantity × compatible emission factor</code>. Preview and confirm before saving.',
      actionsHtml: `<button class="btn btn-secondary btn-sm" data-nav="history">${icon('footprint')} View My Footprint</button>`,
    })}

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">1. Choose Activity &amp; Input</h2>
          <span class="badge badge-estimated">Estimated CO₂e</span>
        </div>

        <div class="category-tiles" role="radiogroup" aria-label="Activity category">
          ${CATEGORY_TILES.map(
            (tile) => `
            <button type="button" class="cat-tile ${selectedCategory === tile.key ? 'active' : ''}" data-cat-tile="${tile.key}">
              <span class="cat-tile-icon">${icon(tile.icon)}</span>
              <div>
                <div style="font-weight:700; font-size:0.9rem; color:var(--forest);">${tile.label}</div>
                <div class="form-hint">${tile.hint}</div>
              </div>
            </button>
          `
          ).join('')}
        </div>

        <form id="calc-form" novalidate>
          <div class="form-group">
            <label class="form-label" for="calc-factor">Measurement Method &amp; Compatible Unit</label>
            <select class="form-control" id="calc-factor" required>
              ${categoryFactors
                .map(
                  (f) =>
                    `<option value="${escapeHtml(f.id)}" ${selectedFactor && f.id === selectedFactor.id ? 'selected' : ''}>
                      ${escapeHtml(f.label)} (${escapeHtml(f.activity_unit)})
                    </option>`
                )
                .join('')}
            </select>
            <span class="form-hint">Per-litre and per-km factors are strictly separated to prevent unit errors.</span>
          </div>

          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="calc-qty">Quantity (${escapeHtml(selectedFactor?.activity_unit || '')})</label>
              <input class="form-control" id="calc-qty" type="number" step="any"
                     value="${escapeHtml(qtyRaw)}" placeholder="e.g. 120" />
            </div>
            <div class="form-group">
              <label class="form-label" for="calc-date">Activity Date</label>
              <input class="form-control" id="calc-date" type="date"
                     value="${escapeHtml(state.calcForm?.activity_date || todayIso)}" />
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="calc-notes">Notes (Optional)</label>
            <input class="form-control" id="calc-notes" type="text" maxlength="300"
                   value="${escapeHtml(state.calcForm?.notes ?? '')}" placeholder="e.g. December utility bill or metro/bus commute" />
          </div>

          <div id="calc-error">${hasInvalidQty ? '<div class="alert alert-error">Quantity must be strictly greater than zero.</div>' : ''}</div>

          <div style="display:flex; gap:0.65rem; flex-wrap:wrap;">
            <button type="submit" class="btn btn-secondary" id="btn-preview-calc">${icon('calculator')} Step 1 · Preview Calculation</button>
            <button type="button" class="btn btn-primary" id="btn-save-activity" ${!preview || hasInvalidQty ? 'disabled' : ''}>
              ${icon('verified')} Step 2 · Save Calculation
            </button>
            ${
              preview
                ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-clear-preview">Reset Preview</button>`
                : ''
            }
          </div>
        </form>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">2. Factor Disclosure &amp; Breakdown</h2>
          <span class="badge badge-neutral">${escapeHtml(formatCategory(selectedCategory))}</span>
        </div>

        ${
          selectedFactor
            ? `
          <div class="factor-box" style="margin-top:0;">
            <strong>${escapeHtml(selectedFactor.label)}</strong>
            <div class="factor-meta-grid">
              <div><strong>Factor Value:</strong> ${selectedFactor.factor_value} ${escapeHtml(selectedFactor.factor_unit)}</div>
              <div><strong>Required Unit:</strong> ${escapeHtml(selectedFactor.activity_unit)}</div>
              <div><strong>Geography:</strong> ${escapeHtml(selectedFactor.geography)}</div>
              <div><strong>Validity Period:</strong> ${escapeHtml(selectedFactor.valid_from)} to ${escapeHtml(selectedFactor.valid_to)}</div>
              <div><strong>Version:</strong> ${escapeHtml(selectedFactor.version)}</div>
              <div><strong>Source:</strong> <a href="${escapeHtml(selectedFactor.source_url)}" target="_blank" rel="noopener">${escapeHtml(selectedFactor.source_name)}</a></div>
            </div>
          </div>
        `
            : ''
        }

        ${
          preview
            ? `
          <div class="alert alert-success" style="margin-top:1rem;">
            <div style="font-size:0.78rem; text-transform:uppercase; font-weight:700; letter-spacing:0.04em;">
              Calculation Breakdown (Confirm to Save)
            </div>
            <div style="font-size:1.85rem; font-weight:800; margin:0.3rem 0; font-family:'Manrope',sans-serif;">
              ${Number(preview.estimated_co2e_kg).toFixed(2)} kg CO₂e
            </div>
            <div class="factor-meta-grid" style="margin-top:0.5rem;">
              <div><strong>Activity:</strong> ${escapeHtml(preview.factor.label)}</div>
              <div><strong>Quantity &amp; Unit:</strong> ${preview.quantity} ${escapeHtml(preview.unit)}</div>
              <div><strong>Emission Factor:</strong> ${preview.factor.factor_value} ${escapeHtml(preview.factor.factor_unit)}</div>
              <div><strong>Source &amp; Version:</strong> ${escapeHtml(preview.factor.source_name)} (${escapeHtml(preview.factor.version)})</div>
              <div style="grid-column: 1 / -1;">
                <strong>Formula:</strong>
                <code>${preview.quantity} ${escapeHtml(preview.unit)} × ${preview.factor.factor_value} ${escapeHtml(preview.factor.factor_unit)} = ${Number(preview.estimated_co2e_kg).toFixed(2)} kg CO₂e</code>
              </div>
            </div>
          </div>
        `
            : `
          <div class="empty-state" style="margin-top:1rem; text-align:left; padding:1.15rem 1.25rem;">
            <div style="display:flex; align-items:center; gap:0.6rem; margin-bottom:0.65rem;">
              <span class="kpi-icon-wrap">${icon('calculator')}</span>
              <strong style="color:var(--forest);">Calculation Workflow Checklist</strong>
            </div>
            <ul style="margin:0; padding-left:1.2rem; font-size:0.86rem; color:var(--text-muted); display:flex; flex-direction:column; gap:0.35rem;">
              <li><strong>Category &amp; Method:</strong> ${escapeHtml(selectedFactor ? `${selectedFactor.label} (${selectedFactor.activity_unit})` : 'Select a method')}</li>
              <li><strong>Quantity:</strong> ${qtyRaw && !hasInvalidQty ? `${escapeHtml(qtyRaw)} ${escapeHtml(selectedFactor?.activity_unit || '')} entered` : 'Enter a positive number (&gt; 0)'}</li>
              <li><strong>Next:</strong> Click <strong>Step 1 · Preview Calculation</strong> to compute the formula and inspect before saving.</li>
            </ul>
          </div>
        `
        }
        <div id="calc-save-status" style="margin-top:0.75rem;"></div>
      </div>
    </div>
  `;
}

export function bindCalculatorEvents(root, ctx) {
  const { dataClient, state, setState, navigate, toast, loadDashboard, loadActivities } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const factorSel = root.querySelector('#calc-factor');
  const qtyInput = root.querySelector('#calc-qty');
  const dateInput = root.querySelector('#calc-date');
  const notesInput = root.querySelector('#calc-notes');
  const saveBtn = root.querySelector('#btn-save-activity');
  const errBox = root.querySelector('#calc-error');

  if (qtyInput) {
    qtyInput.addEventListener('input', () => {
      const val = qtyInput.value;
      const num = Number(val);
      const invalid = val === '' || !Number.isFinite(num) || num <= 0;
      if (state.calcPreview) {
        setState({
          calcForm: {
            ...(state.calcForm || {}),
            quantity: val,
            activity_date: dateInput ? dateInput.value : '',
            notes: notesInput ? notesInput.value : '',
          },
          calcPreview: null,
        });
        return;
      }
      if (saveBtn) saveBtn.disabled = true;
      if (errBox) {
        errBox.innerHTML =
          val !== '' && invalid
            ? '<div class="alert alert-error">Quantity must be strictly greater than zero.</div>'
            : '';
      }
    });
  }

  if (dateInput) {
    dateInput.addEventListener('change', () => {
      if (state.calcPreview) {
        setState({
          calcForm: {
            ...(state.calcForm || {}),
            quantity: qtyInput ? qtyInput.value : '',
            activity_date: dateInput.value,
            notes: notesInput ? notesInput.value : '',
          },
          calcPreview: null,
        });
      }
    });
  }

  root.querySelectorAll('[data-cat-tile]').forEach((tile) => {
    tile.addEventListener('click', () => {
      const cat = tile.dataset.catTile;
      const firstFactor = (state.factors || []).find((f) => f.activity_type === cat);
      setState({
        calcForm: {
          category: cat,
          factor_id: firstFactor ? firstFactor.id : '',
          quantity: qtyInput ? qtyInput.value : '',
          activity_date: dateInput ? dateInput.value : localTodayIso(),
          notes: notesInput ? notesInput.value : '',
        },
        calcPreview: null,
      });
    });
  });

  if (factorSel) {
    factorSel.addEventListener('change', () => {
      const factor = (state.factors || []).find((f) => f.id === factorSel.value);
      setState({
        calcForm: {
          category: factor ? factor.activity_type : 'electricity',
          factor_id: factorSel.value,
          quantity: qtyInput.value,
          activity_date: dateInput.value,
          notes: notesInput.value,
        },
        calcPreview: null,
      });
    });
  }

  const form = root.querySelector('#calc-form');
  const previewBtn = root.querySelector('#btn-preview-calc');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.innerHTML = '';
      const factor = (state.factors || []).find((f) => f.id === factorSel.value);
      const calcForm = {
        category: factor ? factor.activity_type : 'electricity',
        factor_id: factorSel.value,
        quantity: qtyInput.value,
        activity_date: dateInput.value,
        notes: notesInput.value,
      };
      if (previewBtn) {
        previewBtn.disabled = true;
        previewBtn.textContent = 'Calculating...';
      }
      try {
        const preview = await dataClient.previewActivity({
          factor_id: calcForm.factor_id,
          unit: factor ? factor.activity_unit : '',
          quantity: calcForm.quantity,
          activity_date: calcForm.activity_date,
        });
        setState({ calcForm, calcPreview: preview });
      } catch (err) {
        errBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
        if (previewBtn) {
          previewBtn.disabled = false;
          previewBtn.innerHTML = `${icon('calculator')} Step 1 · Preview Calculation`;
        }
      }
    });
  }

  const clearBtn = root.querySelector('#btn-clear-preview');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => setState({ calcPreview: null }));
  }

  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const statusBox = root.querySelector('#calc-save-status');
      const preview = state.calcPreview;
      if (!preview) return;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        await dataClient.createActivity({
          factor_id: preview.factor.id,
          unit: preview.unit,
          quantity: preview.quantity,
          activity_date: preview.activity_date,
          notes: notesInput.value,
          source_type: 'manual',
        });
        toast('Calculation saved to My Footprint.');
        await Promise.all([loadDashboard(), loadActivities()]);
        setState({
          calcPreview: null,
          calcForm: { ...state.calcForm, quantity: '', notes: '' },
        });
        const freshStatus = document.querySelector('#calc-save-status');
        if (freshStatus) {
          freshStatus.innerHTML = `<div class="alert alert-success">Saved! Your User Dashboard and My Footprint history have been updated.</div>`;
        }
      } catch (err) {
        statusBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
        saveBtn.disabled = false;
      }
    });
  }
}
