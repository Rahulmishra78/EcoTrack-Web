// Reusable SaaS UI components

import { escapeHtml } from './charts.js';
import { icon } from './icons.js';

export function pageHeader({ title, subtitle = '', actionsHtml = '' }) {
  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">${escapeHtml(title)}</h1>
        ${subtitle ? `<p class="page-subtitle">${subtitle}</p>` : ''}
      </div>
      ${actionsHtml ? `<div class="page-header-actions">${actionsHtml}</div>` : ''}
    </div>
  `;
}

export function kpiCard({ label, value, iconName = 'landing', badgeHtml = '', note = '', tone = 'default' }) {
  return `
    <div class="kpi-card kpi-tone-${escapeHtml(tone)}">
      <div class="kpi-top">
        <span class="kpi-label">${escapeHtml(label)}</span>
        <span class="kpi-icon-wrap">${icon(iconName)}</span>
      </div>
      <div class="kpi-value">${escapeHtml(value)}</div>
      <div class="kpi-footer">
        ${badgeHtml}
        ${note ? `<span class="kpi-note">${escapeHtml(note)}</span>` : ''}
      </div>
    </div>
  `;
}

export function skeletonDashboard() {
  return `
    <div class="grid-4" style="margin-bottom:1.25rem;">
      ${[1, 2, 3, 4].map(() => `<div class="kpi-card skeleton-card"><div class="skeleton-line w-60"></div><div class="skeleton-line w-40 lg"></div><div class="skeleton-line w-80"></div></div>`).join('')}
    </div>
    <div class="grid-2">
      <div class="card skeleton-card"><div class="skeleton-line w-40"></div><div class="skeleton-block"></div></div>
      <div class="card skeleton-card"><div class="skeleton-line w-40"></div><div class="skeleton-block"></div></div>
    </div>
  `;
}

export function emptyState({ iconName = 'landing', title, description, ctaHtml = '' }) {
  return `
    <div class="empty-state">
      <div class="empty-icon">${icon(iconName)}</div>
      <h3 class="empty-title">${escapeHtml(title)}</h3>
      <p class="empty-desc">${escapeHtml(description)}</p>
      ${ctaHtml ? `<div class="empty-cta">${ctaHtml}</div>` : ''}
    </div>
  `;
}
