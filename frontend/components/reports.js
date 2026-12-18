import { escapeHtml, formatCategory, renderMonthlyLineChart } from './charts.js';
import { icon } from './icons.js';
import { emptyState, kpiCard, pageHeader } from './ui.js';

function csvCell(val) {
  const s = String(val ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export function renderReports(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'Reports & Insights',
        subtitle: 'Monthly and yearly carbon reports generated from your saved records with CSV and PDF/Print export.',
      }) +
      emptyState({
        iconName: 'reports',
        title: 'Sign in to generate Reports & Insights',
        description: 'Export your real activity history and monthly/yearly summaries to CSV or PDF.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Switch Account</button>`,
      })
    );
  }

  const activities = state.activities || [];
  const totalCo2e = activities.reduce((acc, r) => acc + Number(r.co2e_kg || 0), 0);

  const byMonth = {};
  const byYear = {};
  for (const r of activities) {
    const kg = Number(r.co2e_kg || 0);
    const m = String(r.activity_date).slice(0, 7);
    const y = String(r.activity_date).slice(0, 4);

    byMonth[m] = byMonth[m] || { period: m, entries: 0, co2e_kg: 0, electricity: 0, petrol: 0, diesel: 0, public_transport: 0 };
    byMonth[m].entries += 1;
    byMonth[m].co2e_kg += kg;
    if (byMonth[m][r.activity_type] !== undefined) byMonth[m][r.activity_type] += kg;

    byYear[y] = byYear[y] || { year: y, entries: 0, co2e_kg: 0 };
    byYear[y].entries += 1;
    byYear[y].co2e_kg += kg;
  }

  const monthlyRows = Object.values(byMonth).sort((a, b) => a.period.localeCompare(b.period));
  const yearlyRows = Object.values(byYear).sort((a, b) => b.year.localeCompare(a.year));
  const lineSeries = monthlyRows.map((m) => ({ period: m.period, co2e_kg: m.co2e_kg }));

  return `
    ${pageHeader({
      title: 'Reports & Insights',
      subtitle: 'Monthly and yearly aggregations computed from your persisted SQLite records.',
      actionsHtml: `
        <button class="btn btn-secondary no-print" id="btn-export-csv" ${activities.length === 0 ? 'disabled' : ''}>${icon('download')} Export CSV</button>
        <button class="btn btn-primary no-print" id="btn-export-pdf" ${activities.length === 0 ? 'disabled' : ''}>${icon('printer')} Print / Save PDF</button>
      `,
    })}

    <div class="grid-3" style="margin-bottom:1.25rem;">
      ${kpiCard({
        label: 'Reported Total',
        value: `${totalCo2e.toFixed(2)} kg`,
        iconName: 'reports',
        badgeHtml: '<span class="badge badge-estimated">Estimated CO₂e</span>',
      })}
      ${kpiCard({
        label: 'Months Covered',
        value: String(monthlyRows.length),
        iconName: 'clock',
        note: `${yearlyRows.length} calendar year(s)`,
      })}
      ${kpiCard({
        label: 'Exportable Records',
        value: String(activities.length),
        iconName: 'history',
        note: 'Includes factor snapshots',
      })}
    </div>

    <div class="card" style="margin-bottom:1.25rem;">
      <div class="card-header">
        <h2 class="card-title">Monthly Emissions Trajectory</h2>
        <span class="badge badge-estimated">Actual Saved Records</span>
      </div>
      ${renderMonthlyLineChart(lineSeries, { title: 'Monthly Report Trajectory' })}
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Monthly Category Comparison</h2>
        </div>
        ${
          monthlyRows.length === 0
            ? emptyState({ iconName: 'reports', title: 'No monthly data yet', description: 'Log an activity first to generate monthly tables.' })
            : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Entries</th>
                  <th>Electricity</th>
                  <th>Transport &amp; Fuel</th>
                  <th>Total CO₂e</th>
                </tr>
              </thead>
              <tbody>
                ${monthlyRows
                  .map(
                    (m) => `
                  <tr>
                    <td><strong>${escapeHtml(m.period)}</strong></td>
                    <td>${m.entries}</td>
                    <td>${m.electricity.toFixed(2)} kg</td>
                    <td>${(m.petrol + m.diesel + m.public_transport).toFixed(2)} kg</td>
                    <td><strong>${m.co2e_kg.toFixed(2)} kg</strong></td>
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
          <h2 class="card-title">Yearly Summary</h2>
        </div>
        ${
          yearlyRows.length === 0
            ? emptyState({ iconName: 'reports', title: 'No yearly data yet', description: 'Log an activity first to generate yearly totals.' })
            : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Year</th>
                  <th>Saved Records</th>
                  <th>Total Estimated CO₂e</th>
                </tr>
              </thead>
              <tbody>
                ${yearlyRows
                  .map(
                    (y) => `
                  <tr>
                    <td><strong>${escapeHtml(y.year)}</strong></td>
                    <td>${y.entries}</td>
                    <td><strong>${y.co2e_kg.toFixed(2)} kg</strong></td>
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
    </div>
  `;
}

export function bindReportsEvents(root, ctx) {
  const { state, navigate, toast } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const csvBtn = root.querySelector('#btn-export-csv');
  if (csvBtn) {
    csvBtn.addEventListener('click', () => {
      const rows = state.activities || [];
      if (rows.length === 0) return;
      const header = [
        'Record ID',
        'Activity Date',
        'Category',
        'Sub-Type',
        'Quantity',
        'Unit',
        'Factor Value',
        'Factor Unit',
        'Factor Version',
        'Factor Source',
        'Estimated CO2e (kg)',
        'Source Type',
        'Notes',
      ];
      const lines = [
        header.map(csvCell).join(','),
        ...rows.map((r) =>
          [
            r.id,
            r.activity_date,
            formatCategory(r.activity_type),
            r.sub_type,
            r.quantity,
            r.unit,
            r.factor_value_snapshot,
            r.factor_unit_snapshot,
            r.factor_version_snapshot,
            r.factor_source_snapshot,
            r.co2e_kg,
            r.source_type,
            r.notes || '',
          ]
            .map(csvCell)
            .join(',')
        ),
      ];
      const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ecotrack-report-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast('CSV report downloaded.');
    });
  }

  const pdfBtn = root.querySelector('#btn-export-pdf');
  if (pdfBtn) {
    pdfBtn.addEventListener('click', () => {
      window.print();
    });
  }
}
