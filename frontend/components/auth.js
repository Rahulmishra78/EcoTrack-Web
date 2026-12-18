import { escapeHtml } from './charts.js';
import { icon } from './icons.js';
import { pageHeader } from './ui.js';

export function renderAuth(ctx) {
  const { state } = ctx;
  const communities = state.communities || [];
  const mode = state.authTab || 'login';

  return `
    ${pageHeader({
      title: state.user ? 'Switch Account or Sign In' : mode === 'login' ? 'Sign In to EcoTrack' : 'Create Citizen Account',
      subtitle: 'Authenticate securely to track personal emissions, join challenges, and participate in your community.',
      actionsHtml: state.user
        ? `<button class="btn btn-secondary btn-sm" data-nav="profile">${icon('profile')} Go to Profile &amp; Settings</button>`
        : '',
    })}

    ${
      state.user
        ? `
      <div class="alert alert-info" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
        <div>
          Currently signed in as <strong>${escapeHtml(state.user.display_name)}</strong>
          (<span class="badge ${state.user.role === 'admin' ? 'badge-verified' : 'badge-estimated'}">${escapeHtml(state.user.role.toUpperCase())}</span>).
        </div>
        <div style="display:flex; gap:0.5rem;">
          <button class="btn btn-secondary btn-sm" data-nav="dashboard">Open Dashboard</button>
          <button class="btn btn-danger btn-sm" id="auth-signout-btn">${icon('logout')} Sign Out</button>
        </div>
      </div>
    `
        : ''
    }

    <div class="grid-2">
      <div class="card">
        <div class="tabs">
          <button class="tab-btn ${mode === 'login' ? 'active' : ''}" data-auth-tab="login">${icon('auth')} Sign In</button>
          <button class="tab-btn ${mode === 'register' ? 'active' : ''}" data-auth-tab="register">${icon('profile')} Register Citizen</button>
        </div>

        ${
          mode === 'login'
            ? `
          <form id="login-form">
            <div class="form-group">
              <label class="form-label" for="login-email">Email Address</label>
              <input class="form-control" id="login-email" type="email" required placeholder="you@example.com" />
            </div>
            <div class="form-group">
              <label class="form-label" for="login-password">Password</label>
              <input class="form-control" id="login-password" type="password" required minlength="8" placeholder="Minimum 8 characters" />
            </div>
            <div id="auth-error"></div>
            <button type="submit" class="btn btn-primary" id="login-submit-btn" style="width:100%;">
              ${icon('auth')} Sign In
            </button>
          </form>
        `
            : `
          <form id="register-form">
            <div class="form-group">
              <label class="form-label" for="reg-name">Full / Display Name</label>
              <input class="form-control" id="reg-name" type="text" required minlength="2" maxlength="80" placeholder="e.g. Rohan Kulkarni" />
            </div>
            <div class="form-group">
              <label class="form-label" for="reg-email">Email Address</label>
              <input class="form-control" id="reg-email" type="email" required placeholder="you@example.com" />
            </div>
            <div class="form-group">
              <label class="form-label" for="reg-password">Password</label>
              <input class="form-control" id="reg-password" type="password" required minlength="8" placeholder="Minimum 8 characters" />
              <span class="form-hint">Self-registered accounts always start with the citizen role.</span>
            </div>
            <div class="form-group">
              <label class="form-label" for="reg-comm">Community Membership (Optional)</label>
              <select class="form-control" id="reg-comm">
                <option value="">Decide later</option>
                ${communities
                  .map(
                    (c) =>
                      `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} (${escapeHtml(c.locality)})</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div id="auth-error"></div>
            <button type="submit" class="btn btn-primary" id="reg-submit-btn" style="width:100%;">
              ${icon('profile')} Create Citizen Account
            </button>
          </form>
        `
        }
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Demo Accounts (Seeded for Testing)</h2>
          <span class="badge badge-demo">Demo Data</span>
        </div>
        <p class="page-subtitle" style="margin-bottom:1rem;">
          Switch between citizen and reviewer roles to test data isolation, evidence approval, and normalized leaderboards.
        </p>

        <div style="display:flex; flex-direction:column; gap:0.75rem;">
          <div style="padding:0.85rem; border:1px solid var(--border); border-radius:var(--radius-md);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap;">
              <div>
                <strong>Demo Citizen 1 · Aarav Sharma</strong>
                <div class="form-hint">citizen1@ecotrack.local · Indiranagar Green Block</div>
              </div>
              <button class="btn btn-secondary btn-sm" data-demo-login="citizen1">Sign In</button>
            </div>
          </div>

          <div style="padding:0.85rem; border:1px solid var(--border); border-radius:var(--radius-md);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap;">
              <div>
                <strong>Demo Citizen 2 · Meera Nair</strong>
                <div class="form-hint">citizen2@ecotrack.local · Koramangala Eco Collective</div>
              </div>
              <button class="btn btn-secondary btn-sm" data-demo-login="citizen2">Sign In</button>
            </div>
          </div>

          <div style="padding:0.85rem; border:1px solid var(--border); border-radius:var(--radius-md); background:var(--surface-muted);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap;">
              <div>
                <strong>Demo Admin Reviewer · Priya Menon</strong>
                <div class="form-hint">admin@ecotrack.local · Evidence Review &amp; Audit Panel</div>
              </div>
              <button class="btn btn-primary btn-sm" data-demo-login="admin">${icon('admin')} Sign In as Admin</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function bindAuthEvents(root, ctx) {
  const { dataClient, setState, navigate, toast, refreshBootstrap } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  root.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setState({ authTab: btn.dataset.authTab }));
  });

  const signoutBtn = root.querySelector('#auth-signout-btn');
  if (signoutBtn) {
    signoutBtn.addEventListener('click', async () => {
      await dataClient.logout();
      setState({ user: null, dashboard: null, activities: [], challenges: [], rewards: { balance: 0, transactions: [] } });
      toast('Signed out.');
    });
  }

  const loginForm = root.querySelector('#login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = root.querySelector('#auth-error');
      const btn = root.querySelector('#login-submit-btn');
      errBox.innerHTML = '';
      btn.disabled = true;
      btn.textContent = 'Signing in...';
      try {
        const res = await dataClient.login(
          root.querySelector('#login-email').value,
          root.querySelector('#login-password').value
        );
        setState({ user: res.user });
        await refreshBootstrap();
        toast(`Welcome, ${res.user.display_name}`);
        navigate(res.user.role === 'admin' ? 'admin' : 'dashboard');
      } catch (err) {
        errBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
        btn.disabled = false;
        btn.innerHTML = `${icon('auth')} Sign In`;
      }
    });
  }

  const regForm = root.querySelector('#register-form');
  if (regForm) {
    regForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = root.querySelector('#auth-error');
      const btn = root.querySelector('#reg-submit-btn');
      errBox.innerHTML = '';
      btn.disabled = true;
      btn.textContent = 'Creating account...';
      try {
        const res = await dataClient.register({
          display_name: root.querySelector('#reg-name').value,
          email: root.querySelector('#reg-email').value,
          password: root.querySelector('#reg-password').value,
          community_id: root.querySelector('#reg-comm').value || null,
        });
        setState({ user: res.user });
        await refreshBootstrap();
        toast('Account created! Welcome to EcoTrack.');
        navigate('dashboard');
      } catch (err) {
        errBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
        btn.disabled = false;
        btn.innerHTML = `${icon('profile')} Create Citizen Account`;
      }
    });
  }

  const demoCreds = {
    citizen1: ['citizen1@ecotrack.local', 'CitizenPass123!'],
    citizen2: ['citizen2@ecotrack.local', 'CitizenPass123!'],
    admin: ['admin@ecotrack.local', 'AdminPass123!'],
  };

  root.querySelectorAll('[data-demo-login]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [email, password] = demoCreds[btn.dataset.demoLogin];
      btn.disabled = true;
      try {
        const res = await dataClient.login(email, password);
        setState({ user: res.user });
        await refreshBootstrap();
        toast(`Signed in as ${res.user.display_name}`);
        navigate(res.user.role === 'admin' ? 'admin' : 'dashboard');
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
      }
    });
  });
}
