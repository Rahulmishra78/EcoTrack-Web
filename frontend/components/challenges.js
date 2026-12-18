import { escapeHtml, formatCategory } from './charts.js';
import { icon } from './icons.js';
import { emptyState, kpiCard, pageHeader } from './ui.js';

function statusBadge(status) {
  if (status === 'approved' || status === 'completed') return '<span class="badge badge-verified">Verified &amp; Approved</span>';
  if (status === 'rejected') return '<span class="badge badge-rejected">Rejected</span>';
  if (status === 'submitted' || status === 'pending') return '<span class="badge badge-pending">Pending Admin Review</span>';
  if (status === 'joined') return '<span class="badge badge-estimated">Joined</span>';
  return '<span class="badge badge-neutral">Not Joined</span>';
}

export function renderChallenges(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'Challenges & Rewards',
        subtitle: 'Join sustainability challenges, submit proof for administrator review, and earn server-issued reward points.',
      }) +
      emptyState({
        iconName: 'challenges',
        title: 'Sign in to join Challenges & Rewards',
        description: 'Participate in community challenges, upload verification proof, and track your append-only reward ledger.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Register</button>`,
      })
    );
  }

  const challenges = state.challenges || [];
  const rewards = state.rewards || { balance: 0, transactions: [] };
  const selectedChalId = state.selectedEvidenceChallengeId;
  const selectedChal = challenges.find((c) => c.id === selectedChalId);
  const completedCount = challenges.filter((c) => c.participation?.status === 'completed').length;
  const activeJoinedCount = challenges.filter((c) => c.participation && c.participation.status !== 'completed').length;

  return `
    ${pageHeader({
      title: 'Challenges & Rewards',
      subtitle: 'Complete sustainability challenges, submit proof for human review, and earn append-only gamification points (not certified carbon credits).',
      actionsHtml: `<button class="btn btn-secondary btn-sm" data-nav="community">${icon('community')} View Community Leaderboard</button>`,
    })}

    <div class="grid-3" style="margin-bottom:1.25rem;">
      ${kpiCard({
        label: 'Reward Balance',
        value: `${rewards.balance} pts`,
        iconName: 'points',
        badgeHtml: '<span class="badge badge-points">Server-Issued Points</span>',
      })}
      ${kpiCard({
        label: 'Verified Challenges',
        value: String(completedCount),
        iconName: 'verified',
        badgeHtml: '<span class="badge badge-verified">Admin Approved</span>',
      })}
      ${kpiCard({
        label: 'In Progress',
        value: String(activeJoinedCount),
        iconName: 'challenges',
        note: `${challenges.length} active challenges available`,
      })}
    </div>

    ${
      selectedChal
        ? `
      <div class="card" style="margin-bottom:1.25rem; border-left:4px solid var(--fresh);">
        <div class="card-header">
          <div>
            <h2 class="card-title">Submit Evidence: ${escapeHtml(selectedChal.title)}</h2>
            <p class="form-hint" style="margin:0.2rem 0 0;">Accepted rules: ${escapeHtml(selectedChal.rules)}</p>
          </div>
          <button class="btn btn-secondary btn-sm" id="btn-close-evidence">Cancel</button>
        </div>

        <form id="evidence-upload-form">
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="ev-file">Proof File (PNG, JPG, WEBP, PDF, or TXT · max 5 MB)</label>
              <input class="form-control" id="ev-file" type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,.txt" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="ev-note">Submission Note</label>
              <input class="form-control" id="ev-note" type="text" maxlength="500" required placeholder="Describe what your uploaded evidence shows" />
            </div>
          </div>

          <div id="ev-local-preview" style="margin-bottom:0.85rem;"></div>
          <div id="ev-upload-error"></div>

          <button type="submit" class="btn btn-primary" id="ev-submit-btn">${icon('verified')} Upload &amp; Submit for Review</button>
        </form>
      </div>
    `
        : ''
    }

    <div class="grid-2" style="margin-bottom:1.25rem;">
      ${
        challenges.length === 0
          ? emptyState({
              iconName: 'challenges',
              title: 'No active challenges right now',
              description: 'Administrators can publish new challenges from the Admin Review & Audit panel.',
            })
          : challenges
              .map((ch) => {
                const part = ch.participation;
                const latestEv = ch.my_evidence && ch.my_evidence[0];
                const canSubmit =
                  part &&
                  part.status !== 'completed' &&
                  (!latestEv || latestEv.review_status === 'rejected');

                return `
                  <div class="card">
                    <div class="card-header">
                      <div style="display:flex; gap:0.35rem; flex-wrap:wrap; align-items:center;">
                        <span class="badge badge-points">${icon('points')} +${ch.points} pts</span>
                        ${ch.is_demo ? '<span class="badge badge-demo">Demo</span>' : ''}
                        <span class="badge badge-neutral">${escapeHtml(formatCategory(ch.category))}</span>
                      </div>
                      ${statusBadge(latestEv ? latestEv.review_status : part?.status)}
                    </div>

                    <h3 style="margin:0.2rem 0 0.45rem;">${escapeHtml(ch.title)}</h3>
                    <p class="page-subtitle" style="margin-bottom:0.75rem;">${escapeHtml(ch.description)}</p>
                    <div style="font-size:0.84rem; color:var(--text-muted); margin-bottom:0.9rem; background:var(--surface-muted); padding:0.7rem 0.85rem; border-radius:var(--radius-sm);">
                      <strong>Evidence Rule:</strong> ${escapeHtml(ch.rules)}<br />
                      <strong>Window:</strong> ${escapeHtml(ch.start_at)} to ${escapeHtml(ch.end_at)}
                    </div>

                    ${
                      ch.my_evidence && ch.my_evidence.length > 0
                        ? `
                      <div style="border:1px solid var(--border); border-radius:var(--radius-sm); padding:0.75rem; margin-bottom:0.85rem; font-size:0.84rem;">
                        <strong>Your Evidence Submissions:</strong>
                        ${ch.my_evidence
                          .map(
                            (ev) => `
                          <div style="margin-top:0.45rem; padding-top:0.45rem; border-top:1px solid var(--border);">
                            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; flex-wrap:wrap;">
                              <span>
                                <button type="button" class="btn btn-secondary btn-sm" data-open-ev-file="${escapeHtml(ev.storage_path || '')}" style="padding:0.15rem 0.5rem; font-size:0.8rem;">
                                  ${escapeHtml(ev.file_name)}
                                </button>
                                (${Math.max(1, Math.round(ev.file_size / 1024))} KB)
                              </span>
                              ${statusBadge(ev.review_status)}
                            </div>
                            ${ev.review_note ? `<div class="form-hint" style="margin-top:0.2rem;">Reviewer note: ${escapeHtml(ev.review_note)}</div>` : ''}
                          </div>
                        `
                          )
                          .join('')}
                      </div>
                    `
                        : ''
                    }

                    <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                      ${
                        !part
                          ? `<button class="btn btn-primary btn-sm" data-join-challenge="${escapeHtml(ch.id)}">${icon('plus')} Join Challenge</button>`
                          : canSubmit
                            ? `<button class="btn btn-primary btn-sm" data-open-evidence="${escapeHtml(ch.id)}">Submit Evidence</button>`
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
        <h2 class="card-title">Append-Only Reward Points Ledger</h2>
        <span class="badge badge-points">Idempotent &amp; Audited</span>
      </div>
      ${
        rewards.transactions.length === 0
          ? emptyState({
              iconName: 'points',
              title: 'No reward transactions yet',
              description: 'Reward points are issued once per approved evidence submission by an authorized reviewer.',
            })
          : `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Points</th>
                <th>Reason</th>
                <th>Issued By</th>
                <th>Idempotency Key</th>
              </tr>
            </thead>
            <tbody>
              ${rewards.transactions
                .map(
                  (tx) => `
                <tr>
                  <td>${escapeHtml(tx.created_at)}</td>
                  <td><span class="badge badge-points">+${tx.points_delta} pts</span></td>
                  <td>${escapeHtml(tx.reason)}</td>
                  <td>${escapeHtml(tx.issued_by_name || 'System')}</td>
                  <td><code>${escapeHtml(tx.idempotency_key)}</code></td>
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

export function bindChallengesEvents(root, ctx) {
  const { dataClient, state, setState, loadChallenges, loadDashboard, navigate, refreshBootstrap, toast } = ctx;

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  root.querySelectorAll('[data-join-challenge]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await dataClient.joinChallenge(btn.dataset.joinChallenge);
        toast('Joined challenge! You can now upload completion evidence.');
        await loadChallenges();
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
      }
    });
  });

  root.querySelectorAll('[data-open-evidence]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setState({ selectedEvidenceChallengeId: btn.dataset.openEvidence });
    });
  });

  const closeBtn = root.querySelector('#btn-close-evidence');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => setState({ selectedEvidenceChallengeId: null }));
  }

  const fileInput = root.querySelector('#ev-file');
  const previewBox = root.querySelector('#ev-local-preview');
  if (fileInput && previewBox) {
    fileInput.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      if (!f) {
        previewBox.innerHTML = '';
        return;
      }
      if (f.type.startsWith('image/')) {
        const objUrl = URL.createObjectURL(f);
        previewBox.innerHTML = `
          <div style="padding:0.5rem; border:1px solid var(--border); border-radius:var(--radius-sm); display:inline-block;">
            <img src="${objUrl}" alt="Evidence preview" style="max-height:160px; max-width:100%; display:block; border-radius:6px;" />
            <span class="form-hint">${escapeHtml(f.name)} (${Math.round(f.size / 1024)} KB)</span>
          </div>
        `;
      } else {
        previewBox.innerHTML = `<div class="alert alert-info" style="margin-bottom:0;">Selected file: <strong>${escapeHtml(f.name)}</strong> (${Math.max(1, Math.round(f.size / 1024))} KB)</div>`;
      }
    });
  }

  root.querySelectorAll('[data-open-ev-file]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await dataClient.openEvidenceFile(btn.dataset.openEvFile);
      } catch (err) {
        toast(err.message, true);
      }
    });
  });

  const uploadForm = root.querySelector('#evidence-upload-form');
  if (uploadForm) {
    uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = root.querySelector('#ev-upload-error');
      const submitBtn = root.querySelector('#ev-submit-btn');
      const f = fileInput?.files?.[0];
      if (!f) {
        errBox.innerHTML = `<div class="alert alert-error">Please select a file to upload.</div>`;
        return;
      }
      errBox.innerHTML = '';
      submitBtn.disabled = true;
      const note = root.querySelector('#ev-note').value;

      try {
        await dataClient.submitEvidence(state.selectedEvidenceChallengeId, f, note);
        toast('Evidence submitted to Supabase Storage! Awaiting administrator review.');
        setState({ selectedEvidenceChallengeId: null });
        await Promise.all([loadChallenges(), loadDashboard(), refreshBootstrap()]);
      } catch (err) {
        errBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
        submitBtn.disabled = false;
      }
    });
  }
}
