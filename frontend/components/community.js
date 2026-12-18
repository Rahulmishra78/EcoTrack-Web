import { escapeHtml } from './charts.js';
import { icon } from './icons.js';
import { emptyState, kpiCard, pageHeader } from './ui.js';

export function renderCommunity(ctx) {
  const { state } = ctx;
  const communities = state.communities || [];
  const methodology = state.leaderboardMethodology;
  const user = state.user;
  const myCommunity = user ? communities.find((c) => c.id === user.community_id) : null;

  return `
    ${pageHeader({
      title: 'Community & Leaderboard',
      subtitle: 'Compare neighbourhood participation fairly using normalized per-member metrics. Individual activity records remain strictly private.',
      actionsHtml: user
        ? `<button class="btn btn-primary btn-sm" data-nav="challenges">${icon('challenges')} Earn Community Points</button>`
        : `<button class="btn btn-primary btn-sm" data-nav="auth">${icon('auth')} Sign In to Join</button>`,
    })}

    ${
      myCommunity
        ? `
      <div class="grid-3" style="margin-bottom:1.25rem;">
        ${kpiCard({
          label: 'Your Community Rank',
          value: `#${myCommunity.rank}`,
          iconName: 'community',
          badgeHtml: myCommunity.is_demo ? '<span class="badge badge-demo">Demo Community</span>' : '',
          note: myCommunity.name,
        })}
        ${kpiCard({
          label: 'Community Points / Member',
          value: `${Number(myCommunity.points_per_member).toFixed(2)} pts`,
          iconName: 'points',
          badgeHtml: '<span class="badge badge-points">Normalized Metric</span>',
        })}
        ${kpiCard({
          label: 'Avg Estimated CO₂e / Active',
          value: myCommunity.avg_estimated_co2e_per_active_member !== null
            ? `${Number(myCommunity.avg_estimated_co2e_per_active_member).toFixed(2)} kg`
            : 'No logs yet',
          iconName: 'footprint',
          badgeHtml: '<span class="badge badge-estimated">Estimated CO₂e</span>',
        })}
      </div>
    `
        : ''
    }

    ${
      methodology
        ? `
      <div class="alert alert-info">
        <strong>Disclosed Ranking Methodology — ${escapeHtml(methodology.title)}:</strong><br />
        <span>${escapeHtml(methodology.formula)}</span><br />
        <span style="font-size:0.84rem;">${escapeHtml(methodology.why_normalized)}</span>
      </div>
    `
        : ''
    }

    <div class="card" style="margin-bottom:1.25rem;">
      <div class="card-header">
        <h2 class="card-title">Your Community Membership</h2>
        ${
          myCommunity
            ? `<span class="badge badge-verified">Member: ${escapeHtml(myCommunity.name)}</span>`
            : `<span class="badge badge-neutral">Not joined</span>`
        }
      </div>
      ${
        user
          ? `
        <form id="join-comm-form" style="display:flex; flex-wrap:wrap; gap:0.75rem; align-items:flex-end;">
          <div class="form-group" style="flex:1; min-width:240px; margin-bottom:0;">
            <label class="form-label" for="comm-select">Select Community</label>
            <select class="form-control" id="comm-select">
              <option value="">Leave / No community</option>
              ${communities
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c.id)}" ${c.id === user.community_id ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.locality)})</option>`
                )
                .join('')}
            </select>
          </div>
          <button type="submit" class="btn btn-primary" id="comm-join-btn">Update Membership</button>
        </form>
      `
          : `
        <p class="page-subtitle">
          Sign in or register to join a community and contribute verified challenge points.
        </p>
      `
      }
    </div>

    <div class="card" style="margin-bottom:1.25rem;">
      <div class="card-header">
        <h2 class="card-title">Normalized Community Leaderboard</h2>
        <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
          <span class="badge badge-points">Points / Member (Rank)</span>
          <span class="badge badge-estimated">Estimated CO₂e / Active Member</span>
        </div>
      </div>

      ${
        communities.length === 0
          ? emptyState({
              iconName: 'community',
              title: 'No communities configured yet',
              description: 'Administrators can create communities from the Admin panel.',
            })
          : `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Rank</th>
                <th>Community</th>
                <th>Members</th>
                <th>Participation</th>
                <th>Verified Activities</th>
                <th>Points / Member</th>
                <th>Avg Estimated CO₂e / Active Member</th>
              </tr>
            </thead>
            <tbody>
              ${communities
                .map(
                  (c) => `
                <tr style="${user && c.id === user.community_id ? 'background:var(--lime-soft);' : ''}">
                  <td><strong>#${c.rank}</strong></td>
                  <td>
                    <strong>${escapeHtml(c.name)}</strong>
                    ${c.is_demo ? '<span class="badge badge-demo" style="margin-left:0.35rem;">Demo</span>' : ''}
                    <br /><span class="form-hint">${escapeHtml(c.locality)}</span>
                  </td>
                  <td>${c.member_count}</td>
                  <td>${c.participation_rate_pct}% (${c.active_logging_members} logging)</td>
                  <td><span class="badge badge-verified">${c.verified_activities_count} verified</span></td>
                  <td><strong>${Number(c.points_per_member).toFixed(2)} pts/member</strong><br /><span class="form-hint">${c.total_reward_points} total pts</span></td>
                  <td>
                    ${
                      c.avg_estimated_co2e_per_active_member !== null
                        ? `<strong>${Number(c.avg_estimated_co2e_per_active_member).toFixed(2)} kg</strong>`
                        : '<span class="form-hint">No logs yet</span>'
                    }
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

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Normalized Points per Member Comparison</h2>
        <span class="badge badge-points">Verified Rewards</span>
      </div>
      ${communities
        .map((c) => {
          const maxPts = Math.max(...communities.map((x) => Number(x.points_per_member) || 0), 1);
          const pct = Math.min(100, (Number(c.points_per_member) / maxPts) * 100);
          return `
            <div style="margin-bottom:0.85rem;">
              <div style="display:flex; justify-content:space-between; font-size:0.88rem; margin-bottom:0.25rem; gap:0.5rem;">
                <span><strong>#${c.rank} ${escapeHtml(c.name)}</strong></span>
                <span>${Number(c.points_per_member).toFixed(2)} pts/member</span>
              </div>
              <div style="width:100%; height:10px; background:#EDF2EA; border-radius:999px; overflow:hidden;">
                <div style="width:${pct.toFixed(1)}%; height:100%; background:var(--fresh); border-radius:999px;"></div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

export function bindCommunityEvents(root, ctx) {
  const { dataClient, setState, refreshBootstrap, navigate, toast } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  const form = root.querySelector('#join-comm-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const commId = root.querySelector('#comm-select').value || null;
      const btn = root.querySelector('#comm-join-btn');
      btn.disabled = true;
      try {
        const res = await dataClient.joinCommunity(commId);
        setState({ user: res.user });
        await refreshBootstrap();
        toast('Community membership updated.');
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
      }
    });
  }
}
