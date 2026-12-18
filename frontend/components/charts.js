// Reusable accessible SVG charts with units, labels, and tabular fallback

const CATEGORY_COLORS = {
  electricity: '#123D32',
  petrol: '#21865E',
  diesel: '#5A9E7E',
  public_transport: '#D9A441',
};

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatCategory(cat) {
  return String(cat || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function renderTrendBarChart(series, { unit = 'kg CO₂e', title = 'Emissions Trend' } = {}) {
  if (!series || series.length === 0) {
    return `<div class="empty-state">No time-series data for the selected filter.</div>`;
  }

  const width = Math.max(520, series.length * 60 + 80);
  const height = 228;
  const padLeft = 52;
  const padRight = 20;
  const padTop = 22;
  const padBottom = 42;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const maxVal = Math.max(...series.map((s) => Number(s.co2e_kg) || 0), 1);
  const barStep = chartW / series.length;
  const barW = Math.min(34, Math.max(16, barStep * 0.56));

  const yTicks = [0, 0.5, 1].map((t) => ({
    y: padTop + chartH * (1 - t),
    label: (maxVal * t).toFixed(1),
  }));

  const barsSvg = series
    .map((pt, idx) => {
      const val = Number(pt.co2e_kg) || 0;
      const h = (val / maxVal) * chartH;
      const x = padLeft + idx * barStep + (barStep - barW) / 2;
      const y = padTop + chartH - h;
      const shortLabel = pt.period.length > 7 ? pt.period.slice(5) : pt.period;
      return `
        <g>
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(h, 2).toFixed(1)}" rx="5" fill="#21865E">
            <title>${escapeHtml(pt.period)}: ${val.toFixed(2)} ${escapeHtml(unit)}</title>
          </rect>
          <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#123D32">${val.toFixed(1)}</text>
          <text x="${(x + barW / 2).toFixed(1)}" y="${height - 15}" text-anchor="middle" font-size="10" fill="#52665B">${escapeHtml(shortLabel)}</text>
        </g>
      `;
    })
    .join('');

  const gridSvg = yTicks
    .map(
      (tick) => `
      <line x1="${padLeft}" y1="${tick.y.toFixed(1)}" x2="${width - padRight}" y2="${tick.y.toFixed(1)}" stroke="#DCEBE4" stroke-dasharray="3,3" />
      <text x="${padLeft - 8}" y="${(tick.y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#52665B">${tick.label}</text>
    `
    )
    .join('');

  return `
    <div class="chart-container">
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="${escapeHtml(title)}">
        ${gridSvg}
        <line x1="${padLeft}" y1="${padTop + chartH}" x2="${width - padRight}" y2="${padTop + chartH}" stroke="#B7C9C0" />
        ${barsSvg}
      </svg>
    </div>
    <p class="chart-caption">Unit: ${escapeHtml(unit)} (estimated CO₂e per period bucket; hover bars for exact values).</p>
  `;
}

export function renderMonthlyLineChart(series, { unit = 'kg CO₂e', title = 'Emission Trend Line Chart' } = {}) {
  if (!series || series.length === 0) {
    return `<div class="empty-state">No emission records found in the selected date range.</div>`;
  }

  const width = Math.max(540, series.length * 76 + 90);
  const height = 236;
  const padLeft = 54;
  const padRight = 28;
  const padTop = 26;
  const padBottom = 42;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const maxVal = Math.max(...series.map((s) => Number(s.co2e_kg) || 0), 1);

  const points = series.map((pt, idx) => {
    const val = Number(pt.co2e_kg) || 0;
    const x =
      series.length === 1
        ? padLeft + chartW / 2
        : padLeft + (idx / (series.length - 1)) * chartW;
    const y = padTop + chartH - (val / maxVal) * chartH;
    return { x, y, val, period: pt.period };
  });

  const yTicks = [0, 0.5, 1].map((t) => ({
    y: padTop + chartH * (1 - t),
    label: (maxVal * t).toFixed(1),
  }));

  const gridSvg = yTicks
    .map(
      (tick) => `
      <line x1="${padLeft}" y1="${tick.y.toFixed(1)}" x2="${width - padRight}" y2="${tick.y.toFixed(1)}" stroke="#DCEBE4" stroke-dasharray="3,3" />
      <text x="${padLeft - 8}" y="${(tick.y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#52665B">${tick.label}</text>
    `
    )
    .join('');

  const polylinePts = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPts =
    points.length > 1
      ? `${points[0].x.toFixed(1)},${(padTop + chartH).toFixed(1)} ${polylinePts} ${points[points.length - 1].x.toFixed(1)},${(padTop + chartH).toFixed(1)}`
      : '';

  const dotsSvg = points
    .map((p) => {
      const shortLabel = p.period.length > 7 ? p.period.slice(5) : p.period;
      return `
        <g>
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5" fill="#21865E" stroke="#FFFFFF" stroke-width="2">
            <title>${escapeHtml(p.period)}: ${p.val.toFixed(2)} ${escapeHtml(unit)}</title>
          </circle>
          <text x="${p.x.toFixed(1)}" y="${(p.y - 10).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#123D32">${p.val.toFixed(1)}</text>
          <text x="${p.x.toFixed(1)}" y="${height - 15}" text-anchor="middle" font-size="10" fill="#52665B">${escapeHtml(shortLabel)}</text>
        </g>
      `;
    })
    .join('');

  return `
    <div class="chart-container">
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="${escapeHtml(title)}">
        ${gridSvg}
        <line x1="${padLeft}" y1="${padTop + chartH}" x2="${width - padRight}" y2="${padTop + chartH}" stroke="#B7C9C0" />
        ${areaPts ? `<polygon points="${areaPts}" fill="#E8F3EC" opacity="0.85" />` : ''}
        ${points.length > 1 ? `<polyline fill="none" stroke="#21865E" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${polylinePts}" />` : ''}
        ${dotsSvg}
      </svg>
    </div>
    <p class="chart-caption">Unit: ${escapeHtml(unit)} from actual saved records (hover points for exact values).</p>
  `;
}

export function renderCategoryBreakdown(breakdown) {
  if (!breakdown || breakdown.length === 0) {
    return `<div class="empty-state">No category emissions recorded in this period.</div>`;
  }

  return breakdown
    .map((item) => {
      const color = CATEGORY_COLORS[item.activity_type] || '#21865E';
      const pct = Math.min(100, Math.max(0, Number(item.share_pct) || 0));
      return `
        <div style="margin-bottom: 0.85rem;">
          <div style="display:flex; justify-content:space-between; font-size:0.86rem; margin-bottom:0.3rem; gap:0.5rem;">
            <span><strong>${escapeHtml(formatCategory(item.activity_type))}</strong> (${item.count} entries)</span>
            <span><strong>${Number(item.co2e_kg).toFixed(2)} kg CO₂e</strong> · ${pct}%</span>
          </div>
          <div style="width:100%; height:9px; background:#E8F3EC; border-radius:999px; overflow:hidden;">
            <div style="width:${pct}%; height:100%; background:${color}; border-radius:999px;"></div>
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderCategoryDonutChart(breakdown, totalCo2e = 0) {
  if (!breakdown || breakdown.length === 0) {
    return `<div class="empty-state">No category emissions recorded in this period.</div>`;
  }

  const size = 164;
  const cx = size / 2;
  const cy = size / 2;
  const r = 56;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  const segments = breakdown
    .map((item) => {
      const pct = Math.max(0, Number(item.share_pct) || 0) / 100;
      const dash = pct * circumference;
      const color = CATEGORY_COLORS[item.activity_type] || '#21865E';
      const seg = `
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent"
          stroke="${color}" stroke-width="22"
          stroke-dasharray="${dash.toFixed(2)} ${(circumference - dash).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 ${cx} ${cy})">
          <title>${escapeHtml(formatCategory(item.activity_type))}: ${Number(item.co2e_kg).toFixed(2)} kg CO₂e (${item.share_pct}%)</title>
        </circle>
      `;
      offset += dash;
      return seg;
    })
    .join('');

  return `
    <div class="donut-wrap">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Category share donut chart">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent" stroke="#E8F3EC" stroke-width="22" />
        ${segments}
        <text x="${cx}" y="${cy - 3}" text-anchor="middle" font-size="16" font-weight="800" fill="#123D32">${Number(totalCo2e).toFixed(1)}</text>
        <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="10" font-weight="600" fill="#52665B">kg CO₂e</text>
      </svg>
      <div class="donut-legend">
        ${renderCategoryBreakdown(breakdown)}
      </div>
    </div>
  `;
}
