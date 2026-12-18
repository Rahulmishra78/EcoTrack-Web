import { dataClient, localTodayIso } from './services/apiClient.js';
import { escapeHtml } from './components/charts.js';
import { icon } from './components/icons.js';
import { bindLandingEvents, renderLanding } from './components/landing.js';
import { bindAuthEvents, renderAuth } from './components/auth.js';
import { bindDashboardEvents, renderDashboard } from './components/dashboard.js';
import { bindCalculatorEvents, renderCalculator } from './components/calculator.js';
import { bindFootprintEvents, renderFootprint } from './components/footprint.js';
import { bindHistoryEvents, renderHistory } from './components/history.js';
import { bindReportsEvents, renderReports } from './components/reports.js';
import { bindRecommendationsEvents, renderRecommendations } from './components/recommendations.js';
import { bindProgressEvents, renderProgress } from './components/progress.js';
import { bindCommunityEvents, renderCommunity } from './components/community.js';
import { bindChallengesEvents, renderChallenges } from './components/challenges.js';
import { bindFactorsEvents, renderFactors } from './components/factors.js';
import { bindProfileEvents, renderProfile } from './components/profile.js';
import { bindAssistantEvents, renderAssistant } from './components/assistant.js';
import { bindAdminEvents, renderAdmin } from './components/admin.js';

const VALID_PAGES = new Set([
  'dashboard',
  'calculator',
  'footprint',
  'history',
  'progress',
  'reports',
  'recommendations',
  'challenges',
  'community',
  'assistant',
  'factors',
  'profile',
  'landing',
  'auth',
  'admin',
]);

const PAGE_LABELS = {
  dashboard: 'Dashboard',
  calculator: 'Carbon Tracker',
  footprint: 'My Footprint',
  history: 'Activity History',
  progress: 'My Progress',
  reports: 'Reports & Insights',
  recommendations: 'Sustainability Recommendations',
  challenges: 'Challenges & Rewards',
  community: 'Community & Leaderboard',
  assistant: 'Sustainability Assistant',
  factors: 'Emission Factor Library',
  profile: 'Profile & Settings',
  landing: 'Overview / Landing',
  auth: 'Switch Account / Sign In',
  admin: 'Admin Review & Audit',
};

const state = {
  page: 'dashboard',
  sidebarCollapsed: localStorage.getItem('ecotrack_sidebar_collapsed') === '1',
  mobileMenuOpen: false,
  user: null,
  factors: [],
  factorSearch: '',
  factorCategoryFilter: 'all',
  communities: [],
  leaderboardMethodology: null,
  geminiConfigured: false,
  authTab: 'login',
  dashboard: null,
  dashboardPeriod: '30d',
  dashboardStart: '',
  dashboardEnd: '',
  editingDailyTarget: false,
  savingDailyTarget: false,
  dailyTargetError: null,
  loadingDashboard: false,
  dashboardError: null,
  calcForm: null,
  calcPreview: null,
  activities: [],
  loadingActivities: false,
  activitiesError: null,
  historyFilters: { category: 'all', start_date: '', end_date: '', query: '' },
  historyPage: 1,
  footprintGranularity: 'monthly',
  inspectingActivityId: null,
  editingActivityId: null,
  confirmDeleteActivityId: null,
  challenges: [],
  rewards: { balance: 0, transactions: [] },
  selectedEvidenceChallengeId: null,
  assistantHistory: [],
  assistantLatest: null,
  adminTab: 'queue',
  adminQueueFilter: 'pending',
  adminQueue: [],
  adminChallenges: [],
  adminAuditLogs: [],
};

function toast(message, isError = false) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'toast-error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function setState(patch) {
  Object.assign(state, patch);
  render();
}

function pageFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  return VALID_PAGES.has(raw) ? raw : 'dashboard';
}

function navigate(page) {
  const target = VALID_PAGES.has(page) ? page : 'dashboard';
  state.mobileMenuOpen = false;
  if (window.location.hash !== `#${target}`) {
    window.location.hash = target;
  } else {
    state.page = target;
    onPageEnter(target);
    render();
  }
}

async function refreshBootstrap() {
  const [health, me, factorsRes, commRes] = await Promise.all([
    dataClient.getHealth(),
    dataClient.getMe(),
    dataClient.listFactors(),
    dataClient.listCommunities(),
  ]);
  state.geminiConfigured = Boolean(health.gemini_configured);
  state.user = me.user;
  state.factors = factorsRes.factors || [];
  state.communities = commRes.communities || [];
  state.leaderboardMethodology = commRes.methodology || null;
}

async function loadDashboard(
  period = state.dashboardPeriod || state.dashboard?.period || '30d',
  granularity = state.dashboard?.estimated_emissions?.granularity || 'monthly',
  startDate = state.dashboardStart || '',
  endDate = state.dashboardEnd || ''
) {
  if (!state.user) return;
  state.dashboardPeriod = period;
  state.dashboardStart = startDate;
  state.dashboardEnd = endDate;
  state.loadingDashboard = true;
  state.dashboardError = null;
  render();
  try {
    state.dashboard = await dataClient.getDashboard(period, granularity, startDate, endDate, localTodayIso());
  } catch (err) {
    state.dashboardError = err.message;
  } finally {
    state.loadingDashboard = false;
    render();
  }
}

async function loadActivities(filters = state.historyFilters) {
  if (!state.user) return;
  state.loadingActivities = true;
  state.activitiesError = null;
  render();
  try {
    const params = new URLSearchParams();
    if (filters.category && filters.category !== 'all') params.set('category', filters.category);
    if (filters.start_date) params.set('start_date', filters.start_date);
    if (filters.end_date) params.set('end_date', filters.end_date);
    const res = await dataClient.listActivities(params.toString());
    state.activities = res.activities || [];
  } catch (err) {
    state.activitiesError = err.message;
  } finally {
    state.loadingActivities = false;
    render();
  }
}

async function loadChallenges() {
  if (!state.user) return;
  const [chRes, rewRes] = await Promise.all([dataClient.listChallenges(), dataClient.getRewards()]);
  state.challenges = chRes.challenges || [];
  state.rewards = rewRes;
  render();
}

async function loadAssistantHistory() {
  if (!state.user) return;
  const res = await dataClient.getAssistantHistory();
  state.assistantHistory = res.history || [];
  state.geminiConfigured = Boolean(res.gemini_configured);
  render();
}

async function loadAdminData(queueFilter = state.adminQueueFilter || 'pending') {
  if (!state.user || state.user.role !== 'admin') return;
  const [qRes, chRes, audRes] = await Promise.all([
    dataClient.getAdminQueue(queueFilter),
    dataClient.getAdminChallenges(),
    dataClient.getAdminAuditLogs(),
  ]);
  state.adminQueue = qRes.queue || [];
  state.adminChallenges = chRes.challenges || [];
  state.adminAuditLogs = audRes.audit_logs || [];
  render();
}

async function loadCommunities() {
  const commRes = await dataClient.listCommunities();
  state.communities = commRes.communities || [];
  state.leaderboardMethodology = commRes.methodology || null;
  render();
}

function onPageEnter(page) {
  if (page === 'dashboard' && state.user) loadDashboard();
  if ((page === 'history' || page === 'footprint' || page === 'reports' || page === 'recommendations') && state.user) {
    loadActivities();
  }
  if (page === 'progress' && state.user) {
    loadActivities();
    loadChallenges();
  }
  if (page === 'community') loadCommunities();
  if (page === 'challenges' && state.user) loadChallenges();
  if (page === 'assistant' && state.user) loadAssistantHistory();
  if (page === 'admin' && state.user?.role === 'admin') loadAdminData();
}

const VIEWS = {
  dashboard: { render: renderDashboard, bind: bindDashboardEvents },
  calculator: { render: renderCalculator, bind: bindCalculatorEvents },
  footprint: { render: renderFootprint, bind: bindFootprintEvents },
  history: { render: renderHistory, bind: bindHistoryEvents },
  progress: { render: renderProgress, bind: bindProgressEvents },
  reports: { render: renderReports, bind: bindReportsEvents },
  recommendations: { render: renderRecommendations, bind: bindRecommendationsEvents },
  challenges: { render: renderChallenges, bind: bindChallengesEvents },
  community: { render: renderCommunity, bind: bindCommunityEvents },
  assistant: { render: renderAssistant, bind: bindAssistantEvents },
  factors: { render: renderFactors, bind: bindFactorsEvents },
  profile: { render: renderProfile, bind: bindProfileEvents },
  landing: { render: renderLanding, bind: bindLandingEvents },
  auth: { render: renderAuth, bind: bindAuthEvents },
  admin: { render: renderAdmin, bind: bindAdminEvents },
};

function navButton(page, label, iconName) {
  const active = state.page === page ? 'active' : '';
  return `
    <button class="nav-item ${active}" data-nav="${page}" data-tooltip="${escapeHtml(label)}" title="${escapeHtml(label)}">
      ${icon(iconName)}
      <span class="nav-label">${label}</span>
    </button>
  `;
}

function bottomNavButton(page, label, iconName) {
  const active = state.page === page ? 'active' : '';
  return `
    <button class="bottom-nav-btn ${active}" data-nav="${page}">
      ${icon(iconName)}
      <span>${label}</span>
    </button>
  `;
}

function render() {
  const root = document.getElementById('app-root');
  if (!root) return;

  const ctx = {
    dataClient,
    state,
    setState,
    navigate,
    toast,
    refreshBootstrap,
    loadDashboard,
    loadActivities,
    loadChallenges,
    loadAssistantHistory,
    loadAdminData,
  };

  const view = VIEWS[state.page] || VIEWS.dashboard;
  const user = state.user;
  const initials = user ? user.display_name.slice(0, 1).toUpperCase() : 'E';

  root.innerHTML = `
    <div class="app-shell">
      <div class="sidebar-backdrop ${state.mobileMenuOpen ? 'open' : ''}" id="sidebar-backdrop"></div>
      <aside class="sidebar ${state.sidebarCollapsed ? 'collapsed' : ''} ${state.mobileMenuOpen ? 'open' : ''}" aria-label="Primary navigation">
        <div class="sidebar-brand">
          <div class="brand-mark" data-nav="dashboard">
            <span class="brand-badge">${icon('footprint')}</span>
            <span class="brand-title">EcoTrack</span>
          </div>
          <button class="sidebar-collapse-btn" id="sidebar-collapse-btn" aria-label="Toggle sidebar width" title="${state.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}">
            ${icon(state.sidebarCollapsed ? 'chevronRight' : 'chevronLeft')}
          </button>
        </div>

        <nav class="sidebar-nav">
          <div class="nav-section-label">Personal</div>
          ${navButton('dashboard', 'Dashboard', 'dashboard')}
          ${navButton('calculator', 'Carbon Tracker', 'calculator')}
          ${navButton('history', 'Activity History', 'history')}
          ${navButton('footprint', 'My Footprint', 'footprint')}
          ${navButton('progress', 'My Progress', 'progress')}

          <div class="nav-section-label">Analytics</div>
          ${navButton('reports', 'Reports &amp; Insights', 'reports')}
          ${navButton('recommendations', 'Sustainability Recommendations', 'recommendations')}

          <div class="nav-section-label">Community</div>
          ${navButton('challenges', 'Challenges &amp; Rewards', 'challenges')}
          ${navButton('community', 'Community &amp; Leaderboard', 'community')}

          <div class="nav-section-label">Intelligence</div>
          ${navButton('assistant', 'Sustainability Assistant', 'assistant')}
          ${navButton('factors', 'Emission Factor Library', 'factors')}

          <div class="nav-section-label">Account</div>
          ${navButton('profile', 'Profile &amp; Settings', 'profile')}
          ${navButton('landing', 'Overview / Landing', 'landing')}
          ${navButton('auth', user ? 'Switch Account' : 'Sign In / Register', 'auth')}
          ${user?.role === 'admin' ? navButton('admin', 'Admin Review &amp; Audit', 'admin') : ''}
        </nav>

        <div class="sidebar-footer">
          ${
            user
              ? `
            <div class="user-pill">
              <span class="user-avatar">${escapeHtml(initials)}</span>
              <div class="user-pill-meta">
                <span class="user-pill-name">${escapeHtml(user.display_name)}</span>
                <span class="user-pill-role">${escapeHtml(user.role)} ${user.is_demo ? '· Demo' : ''}</span>
              </div>
            </div>
            <button class="btn btn-secondary btn-sm" style="width:100%;" id="sidebar-signout" title="Sign Out">
              ${icon('logout')}
              <span class="nav-label">Sign Out</span>
            </button>
          `
              : `
            <button class="btn btn-accent btn-sm" style="width:100%;" data-nav="auth" title="Sign In">
              ${icon('auth')}
              <span class="nav-label">Sign In / Demo</span>
            </button>
          `
          }
        </div>
      </aside>

      <div class="main-column">
        <header class="desktop-topbar">
          <div class="topbar-breadcrumb">
            <span>EcoTrack</span>
            <span>/</span>
            <strong>${escapeHtml(PAGE_LABELS[state.page] || 'Dashboard')}</strong>
          </div>
          <div class="topbar-actions">
            ${
              user
                ? `
              <span class="badge ${user.role === 'admin' ? 'badge-verified' : 'badge-estimated'}">${escapeHtml(user.role.toUpperCase())}</span>
              <button class="btn btn-primary btn-sm" data-nav="calculator">${icon('plus')} Log Activity</button>
              <button class="btn btn-secondary btn-sm" data-nav="profile">${icon('profile')} Profile</button>
            `
                : `
              <button class="btn btn-primary btn-sm" data-nav="auth">${icon('auth')} Sign In / Register</button>
            `
            }
          </div>
        </header>

        <header class="mobile-topbar">
          <div class="brand-mark" data-nav="dashboard">
            <span class="brand-badge">${icon('footprint')}</span>
            <span>EcoTrack</span>
          </div>
          <button class="menu-toggle" id="mobile-menu-btn" aria-label="Toggle navigation menu">
            ${icon('menu')}
            <span>Menu</span>
          </button>
        </header>

        <main class="page-container" id="page-main">
          ${view.render(ctx)}
        </main>
      </div>

      <nav class="mobile-bottom-nav" aria-label="Mobile navigation">
        ${bottomNavButton('dashboard', 'Dashboard', 'dashboard')}
        ${bottomNavButton('calculator', 'Tracker', 'calculator')}
        ${bottomNavButton('history', 'History', 'history')}
        ${bottomNavButton('footprint', 'Footprint', 'footprint')}
        <button class="bottom-nav-btn ${!['dashboard', 'calculator', 'footprint', 'history'].includes(state.page) ? 'active' : ''}" id="mobile-more-btn">
          ${icon('menu')}
          <span>More</span>
        </button>
      </nav>
    </div>
  `;

  root.querySelectorAll('.sidebar [data-nav], .mobile-topbar [data-nav], .desktop-topbar [data-nav], .mobile-bottom-nav [data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.nav));
  });

  const collapseBtn = root.querySelector('#sidebar-collapse-btn');
  if (collapseBtn) {
    collapseBtn.addEventListener('click', () => {
      const next = !state.sidebarCollapsed;
      localStorage.setItem('ecotrack_sidebar_collapsed', next ? '1' : '0');
      setState({ sidebarCollapsed: next });
    });
  }

  const menuBtn = root.querySelector('#mobile-menu-btn');
  if (menuBtn) {
    menuBtn.addEventListener('click', () => setState({ mobileMenuOpen: !state.mobileMenuOpen }));
  }

  const moreBtn = root.querySelector('#mobile-more-btn');
  if (moreBtn) {
    moreBtn.addEventListener('click', () => setState({ mobileMenuOpen: !state.mobileMenuOpen }));
  }

  const backdrop = root.querySelector('#sidebar-backdrop');
  if (backdrop) {
    backdrop.addEventListener('click', () => setState({ mobileMenuOpen: false }));
  }

  const sidebarSignout = root.querySelector('#sidebar-signout');
  if (sidebarSignout) {
    sidebarSignout.addEventListener('click', async () => {
      await dataClient.logout();
      setState({ user: null, dashboard: null, activities: [], challenges: [], rewards: { balance: 0, transactions: [] } });
      toast('Signed out.');
      navigate('landing');
    });
  }

  const mainEl = root.querySelector('#page-main');
  if (mainEl && view.bind) {
    view.bind(mainEl, ctx);
  }
}

async function boot() {
  try {
    await refreshBootstrap();
  } catch (err) {
    toast(`Initialization warning: ${err.message}`, true);
  }
  state.page = pageFromHash();
  window.addEventListener('hashchange', () => {
    const next = pageFromHash();
    state.page = next;
    state.mobileMenuOpen = false;
    onPageEnter(next);
    render();
  });
  onPageEnter(state.page);
  render();
}

boot();
