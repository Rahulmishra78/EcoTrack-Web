import { escapeHtml } from './charts.js';
import { icon } from './icons.js';
import { emptyState, pageHeader } from './ui.js';

export function renderProfile(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'Profile & Settings',
        subtitle: 'Manage your account identity, community preference, and privacy controls.',
      }) +
      emptyState({
        iconName: 'profile',
        title: 'Sign in to manage your profile',
        description: 'Your personal profile, community membership, and role settings require an active session.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Register</button>`,
      })
    );
  }

  const communities = state.communities || [];
  const userComm = communities.find((c) => c.id === state.user.community_id);

  return `
    ${pageHeader({
      title: 'Profile & Settings',
      subtitle: 'Update your display name, community membership, workspace layout, and inspect account security boundaries.',
      actionsHtml: `<button class="btn btn-danger" id="btn-profile-logout">${icon('logout')} Sign Out</button>`,
    })}

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Personal Profile</h2>
          <span class="badge ${state.user.role === 'admin' ? 'badge-verified' : 'badge-estimated'}">
            Role: ${escapeHtml(state.user.role.toUpperCase())}
          </span>
        </div>
        <form id="profile-settings-form">
          <div class="form-group">
            <label class="form-label" for="ps-email">Account Email</label>
            <input class="form-control" id="ps-email" type="email" value="${escapeHtml(state.user.email)}" disabled />
          </div>
          <div class="form-group">
            <label class="form-label" for="ps-name">Display Name</label>
            <input class="form-control" id="ps-name" type="text" required minlength="2" maxlength="80" value="${escapeHtml(state.user.display_name)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="ps-comm">Community Membership</label>
            <select class="form-control" id="ps-comm">
              <option value="">No community selected</option>
              ${communities
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c.id)}" ${c.id === state.user.community_id ? 'selected' : ''}>${escapeHtml(c.name)} — ${escapeHtml(c.locality)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div id="ps-msg"></div>
          <button type="submit" class="btn btn-primary" id="ps-save-btn">${icon('verified')} Save Changes</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Preferences &amp; Account Security</h2>
          ${state.user.is_demo ? '<span class="badge badge-demo">Demo Account</span>' : ''}
        </div>
        <div class="settings-list">
          <div class="settings-row">
            <div>
              <strong>Desktop Sidebar Mode</strong>
              <div class="form-hint">Switch between expanded navigation labels and compact 78px icon rail.</div>
            </div>
            <button class="btn btn-secondary btn-sm" id="ps-toggle-sidebar">
              ${state.sidebarCollapsed ? 'Expand Sidebar' : 'Use Compact Rail'}
            </button>
          </div>
          <div class="settings-row">
            <div>
              <strong>Active Community</strong>
              <div class="form-hint">${escapeHtml(userComm ? `${userComm.name} (${userComm.locality})` : 'Not joined to a community')}</div>
            </div>
            <button class="btn btn-secondary btn-sm" data-nav="community">View Leaderboard</button>
          </div>
          <div class="settings-row">
            <div>
              <strong>Role Access Control</strong>
              <div class="form-hint">Account roles are locked server-side and cannot be altered via client settings.</div>
            </div>
            <span class="badge badge-neutral">${icon('shield')} Protected</span>
          </div>
          <div class="settings-row">
            <div>
              <strong>Private Activity Isolation</strong>
              <div class="form-hint">Emission logs and uploaded proof files are strictly scoped to your account.</div>
            </div>
            <span class="badge badge-verified">Enforced</span>
          </div>
          <div class="settings-row">
            <div>
              <strong>Member Since</strong>
              <div class="form-hint">${escapeHtml(state.user.created_at)}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function bindProfileEvents(root, ctx) {
  const { dataClient, state, setState, navigate, toast, refreshBootstrap } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const toggleSidebarBtn = root.querySelector('#ps-toggle-sidebar');
  if (toggleSidebarBtn) {
    toggleSidebarBtn.addEventListener('click', () => {
      const next = !state.sidebarCollapsed;
      localStorage.setItem('ecotrack_sidebar_collapsed', next ? '1' : '0');
      setState({ sidebarCollapsed: next });
    });
  }

  const logoutBtn = root.querySelector('#btn-profile-logout');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await dataClient.logout();
      setState({ user: null, dashboard: null, activities: [], challenges: [], rewards: { balance: 0, transactions: [] } });
      toast('Signed out.');
      navigate('landing');
    });
  }

  const form = root.querySelector('#profile-settings-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msgBox = root.querySelector('#ps-msg');
      const btn = root.querySelector('#ps-save-btn');
      btn.disabled = true;
      try {
        const res = await dataClient.updateProfile({
          display_name: root.querySelector('#ps-name').value,
          community_id: root.querySelector('#ps-comm').value || null,
        });
        await refreshBootstrap();
        setState({ user: res.user });
        const freshMsg = document.querySelector('#ps-msg');
        if (freshMsg) freshMsg.innerHTML = `<div class="alert alert-success">Profile settings saved.</div>`;
        toast('Profile saved.');
      } catch (err) {
        msgBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
        btn.disabled = false;
      }
    });
  }
}
