import { escapeHtml, formatCategory } from './charts.js';
import { icon } from './icons.js';
import { emptyState, kpiCard, pageHeader } from './ui.js';

function challengeStateMeta(challenge) {
  const part = challenge.participation;
  const latestEv = challenge.my_evidence && challenge.my_evidence[0];
  if (part?.status === 'completed' || latestEv?.review_status === 'approved') {
    return {
      key: 'completed',
      label: 'Completed',
      badgeCls: 'badge-verified',
      pct: 100,
      fillColor: 'var(--fresh)',
      nextStep: 'Verified by administrator. Reward points issued.',
      actionType: 'none',
    };
  }
  if (part?.status === 'submitted' || latestEv?.review_status === 'pending') {
    return {
      key: 'pending',
      label: 'Pending Verification',
      badgeCls: 'badge-pending',
      pct: 65,
      fillColor: 'var(--amber)',
      nextStep: 'Evidence submitted. Waiting for an administrator to review and issue points.',
      actionType: 'view_challenges',
      actionLabel: 'View Submission',
    };
  }
  if (latestEv?.review_status === 'rejected') {
    return {
      key: 'active',
      label: 'Active (Resubmit Needed)',
      badgeCls: 'badge-rejected',
      pct: 35,
      fillColor: 'var(--amber)',
      nextStep: 'Previous evidence was rejected. Upload revised proof on Challenges & Rewards.',
      actionType: 'submit_evidence',
      actionLabel: 'Submit New Proof',
    };
  }
  if (part?.status === 'joined') {
    return {
      key: 'joined',
      label: 'Joined · Active',
      badgeCls: 'badge-estimated',
      pct: 30,
      fillColor: 'var(--fresh)',
      nextStep: 'Complete the challenge action and upload proof to earn reward points.',
      actionType: 'submit_evidence',
      actionLabel: 'Submit Evidence',
    };
  }
  return {
    key: 'not_joined',
    label: 'Not Joined',
    badgeCls: 'badge-neutral',
    pct: 0,
    fillColor: 'var(--sage)',
    nextStep: 'Join this challenge to start tracking verification progress.',
    actionType: 'join',
    actionLabel: 'Join Challenge',
  };
}

export function renderProgress(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'My Progress',
        subtitle: 'Personal challenge participation, verification milestones, and reward history.',
      }) +
      emptyState({
        iconName: 'progress',
        title: 'Sign in to track My Progress',
        description: 'View your joined challenges, verified activity milestones, and earned reward points.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Switch Account</button>`,
      })
    );
  }

  const challenges = state.challenges || [];
  const rewards = state.rewards || { balance: 0, transactions: [] };
  const activities = state.activities || [];
  const completed = challenges.filter((c) => c.participation?.status === 'completed');
  const pendingCount = challenges.filter((c) => {
    const latest = c.my_evidence && c.my_evidence[0];
    return c.participation?.status === 'submitted' || latest?.review_status === 'pending';
  }).length;
  const activeJoined = challenges.filter((c) => c.participation && c.participation.status !== 'completed');
  const completionPct = challenges.length > 0 ? Math.round((completed.length / challenges.length) * 100) : 0;

  let savedTarget = null;
  try {
    const raw = localStorage.getItem(`ecotrack_target_${state.user.id}`);
    if (raw) savedTarget = JSON.parse(raw);
  } catch {
    savedTarget = null;
  }

  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthTotal = activities
    .filter((r) => String(r.activity_date).startsWith(currentMonth))
    .reduce((acc, r) => acc + Number(r.co2e_kg || 0), 0);

  const achievements = [
    {
      title: 'First Activity Logged',
      desc: activities.length > 0 ? `${activities.length} activity record(s) saved in SQLite.` : 'Save 1 activity in Carbon Tracker.',
      unlocked: activities.length > 0,
      icon: 'calculator',
    },
    {
      title: 'First Verified Challenge',
      desc: completed.length > 0 ? `${completed.length} challenge(s) approved by admin.` : 'Get 1 challenge submission approved.',
      unlocked: completed.length > 0,
      icon: 'verified',
    },
    {
      title: '100+ Reward Points',
      desc: rewards.balance >= 100 ? `Earned ${rewards.balance} server-issued points.` : `Earn ${Math.max(0, 100 - rewards.balance)} more verified points.`,
      unlocked: rewards.balance >= 100,
      icon: 'points',
    },
    {
      title: 'Community Member',
      desc: state.user.community_id ? 'Joined a neighbourhood community.' : 'Join a community in Community & Leaderboard.',
      unlocked: Boolean(state.user.community_id),
      icon: 'community',
    },
  ];

  return `
    ${pageHeader({
      title: 'My Progress',
      subtitle: 'Track challenge completion status, personal monthly targets, and verified reward milestones.',
      actionsHtml: `
        <button class="btn btn-secondary btn-sm" data-nav="recommendations">${icon('recommendations')} Monthly Target</button>
        <button class="btn btn-primary btn-sm" data-nav="challenges">${icon('challenges')} Open Challenges</button>
      `,
    })}

    <div class="grid-4" style="margin-bottom:1.15rem;">
      ${kpiCard({
        label: 'Reward Points',
        value: `${rewards.balance} pts`,
        iconName: 'points',
        badgeHtml: '<span class="badge badge-points">Verified Only</span>',
      })}
      ${kpiCard({
        label: 'Challenge Completion',
        value: `${completionPct}%`,
        iconName: 'progress',
        note: `${completed.length} of ${challenges.length} completed`,
      })}
      ${kpiCard({
        label: 'Active & Pending',
        value: String(activeJoined.length),
        iconName: 'challenges',
        badgeHtml: pendingCount > 0 ? `<span class="badge badge-pending">${pendingCount} pending</span>` : '<span class="badge badge-neutral">0 pending</span>',
      })}
      ${kpiCard({
        label: 'Logged Records',
        value: String(activities.length),
        iconName: 'history',
        note: 'Persisted in SQLite',
      })}
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Challenge Progress</h2>
            <span class="form-hint">Points are issued strictly after administrator evidence approval</span>
          </div>
          <span class="badge badge-verified">Human-Reviewed</span>
        </div>
        ${
          challenges.length === 0
            ? emptyState({
                iconName: 'progress',
                title: 'No active challenges available',
                description: 'Administrators can publish sustainability challenges from the Admin Review & Audit panel.',
              })
            : challenges
                .map((c) => {
                  const meta = challengeStateMeta(c);
                  return `
                  <div class="progress-card-item">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem; flex-wrap:wrap;">
                      <div>
                        <strong>${escapeHtml(c.title)}</strong>
                        <div class="form-hint">${escapeHtml(formatCategory(c.category))} · +${c.points} pts</div>
                      </div>
                      <span class="badge ${meta.badgeCls}">${escapeHtml(meta.label)}</span>
                    </div>

                    <div class="progress-track" role="progressbar" aria-valuenow="${meta.pct}" aria-valuemin="0" aria-valuemax="100">
                      <div class="progress-fill" style="width:${meta.pct}%; background:${meta.fillColor};"></div>
                    </div>

                    <div style="display:flex; justify-content:space-between; align-items:center; gap:0.75rem; flex-wrap:wrap; font-size:0.82rem;">
                      <span class="form-hint"><strong>Next step (${meta.pct}%):</strong> ${escapeHtml(meta.nextStep)}</span>
                      ${
                        meta.actionType === 'join'
                          ? `<button class="btn btn-primary btn-sm" data-prog-join="${escapeHtml(c.id)}">${icon('plus')} Join Challenge</button>`
                          : meta.actionType === 'submit_evidence'
                            ? `<button class="btn btn-primary btn-sm" data-prog-evidence="${escapeHtml(c.id)}">Submit Evidence</button>`
                            : meta.actionType === 'view_challenges'
                              ? `<button class="btn btn-secondary btn-sm" data-nav="challenges">View Submission</button>`
                              : ''
                      }
                    </div>
                  </div>
                `;
                })
                .join('')
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Achievements &amp; Personal Target</h2>
            <span class="form-hint">Milestones unlocked from actual saved records &amp; verified rewards</span>
          </div>
          <span class="badge badge-points">${achievements.filter((a) => a.unlocked).length} / ${achievements.length} Unlocked</span>
        </div>

        <div class="achievement-grid">
          ${achievements
            .map(
              (a) => `
            <div class="achievement-badge-card ${a.unlocked ? 'unlocked' : ''}">
              <span class="achievement-icon">${icon(a.icon)}</span>
              <div>
                <div style="font-weight:700; font-size:0.86rem; color:var(--forest);">${escapeHtml(a.title)}</div>
                <div class="form-hint">${escapeHtml(a.desc)}</div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>

        <div class="factor-box" style="margin-top:0; margin-bottom:1rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; flex-wrap:wrap;">
            <strong>Monthly Personal Target (${escapeHtml(currentMonth)})</strong>
            <button class="btn btn-secondary btn-sm" data-nav="recommendations">Edit Target</button>
          </div>
          ${
            savedTarget?.monthly_kg
              ? `
            <div style="font-size:0.86rem; margin-top:0.4rem;">
              <strong>${monthTotal.toFixed(2)} kg</strong> of <strong>${Number(savedTarget.monthly_kg).toFixed(2)} kg CO₂e</strong> monthly budget
              (${Math.round((monthTotal / Number(savedTarget.monthly_kg)) * 100)}%)
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${Math.min(100, (monthTotal / Number(savedTarget.monthly_kg)) * 100).toFixed(1)}%; background:${monthTotal > Number(savedTarget.monthly_kg) ? 'var(--amber)' : 'var(--fresh)'};"></div>
            </div>
          `
              : `<div class="form-hint" style="margin-top:0.3rem;">No monthly target set yet. Set an optional personal CO₂e budget on Sustainability Recommendations.</div>`
          }
        </div>

        <h3 style="font-size:0.95rem; margin:0 0 0.5rem; color:var(--forest);">Reward Achievements Ledger</h3>
        ${
          rewards.transactions.length === 0
            ? emptyState({
                iconName: 'points',
                title: 'No verified reward transactions yet',
                description: 'Join a challenge and upload completion proof so an administrator can verify and issue reward points.',
                ctaHtml: `<button class="btn btn-primary btn-sm" data-nav="challenges">${icon('challenges')} Browse Challenges</button>`,
              })
            : rewards.transactions
                .map(
                  (tx) => `
                <div class="settings-row">
                  <div>
                    <strong>${escapeHtml(tx.reason)}</strong>
                    <div class="form-hint">${escapeHtml(tx.created_at)} · Issued by ${escapeHtml(tx.issued_by_name || 'Admin')}</div>
                  </div>
                  <span class="badge badge-points">+${tx.points_delta} pts</span>
                </div>
              `
                )
                .join('')
        }
      </div>
    </div>
  `;
}

export function bindProgressEvents(root, ctx) {
  const { dataClient, setState, loadChallenges, navigate, toast } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  root.querySelectorAll('[data-prog-join]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Joining...';
      try {
        await dataClient.joinChallenge(btn.dataset.progJoin);
        toast('Challenge joined! Submit evidence when ready.');
        await loadChallenges();
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
        btn.innerHTML = `${icon('plus')} Join Challenge`;
      }
    });
  });

  root.querySelectorAll('[data-prog-evidence]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setState({ selectedEvidenceChallengeId: btn.dataset.progEvidence });
      navigate('challenges');
    });
  });
}
