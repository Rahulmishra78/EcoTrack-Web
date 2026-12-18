import { escapeHtml, formatCategory } from './charts.js';
import { icon } from './icons.js';
import { emptyState, pageHeader } from './ui.js';

export function renderAdmin(ctx) {
  const { state } = ctx;
  if (!state.user || state.user.role !== 'admin') {
    return (
      pageHeader({ title: 'Admin Review & Audit' }) +
      `<div class="alert alert-error">
        <strong>Access Denied (403):</strong> Administrator privileges are required to view this panel.
      </div>`
    );
  }

  const tab = state.adminTab || 'queue';
  const statusFilter = state.adminQueueFilter || 'pending';
  const queue = state.adminQueue || [];
  const challenges = state.adminChallenges || [];
  const auditLogs = state.adminAuditLogs || [];

  return `
    ${pageHeader({
      title: 'Administrator Review & Audit Panel',
      subtitle: 'Review submitted evidence, issue idempotent server-side rewards, manage challenges/communities, and inspect immutable audit logs.',
      actionsHtml: `<span class="badge badge-verified" style="white-space:normal;">${icon('admin')} Admin: ${escapeHtml(state.user.display_name)}</span>`,
    })}

    <div class="tabs">
      <button class="tab-btn ${tab === 'queue' ? 'active' : ''}" data-admin-tab="queue">Evidence Review Queue</button>
      <button class="tab-btn ${tab === 'challenges' ? 'active' : ''}" data-admin-tab="challenges">Challenges &amp; Communities</button>
      <button class="tab-btn ${tab === 'audit' ? 'active' : ''}" data-admin-tab="audit">Audit Trail</button>
    </div>

    ${
      tab === 'queue'
        ? `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Evidence Submissions (${queue.length})</h2>
          <select id="admin-queue-filter" class="form-control" style="width:auto;" aria-label="Review queue filter">
            <option value="pending" ${statusFilter === 'pending' ? 'selected' : ''}>Pending Review</option>
            <option value="approved" ${statusFilter === 'approved' ? 'selected' : ''}>Approved</option>
            <option value="rejected" ${statusFilter === 'rejected' ? 'selected' : ''}>Rejected</option>
            <option value="all" ${statusFilter === 'all' ? 'selected' : ''}>All Submissions</option>
          </select>
        </div>

        ${
          queue.length === 0
            ? emptyState({
                iconName: 'admin',
                title: `No evidence in "${statusFilter}" status`,
                description: 'Switch the status filter above to inspect approved or rejected submissions.',
              })
            : queue
                .map(
                  (item) => `
                <div style="border:1px solid var(--border); border-radius:var(--radius-md); padding:1rem; margin-bottom:0.85rem;">
                  <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.5rem;">
                    <div>
                      <strong>${escapeHtml(item.challenge_title)}</strong>
                      <span class="badge badge-points" style="margin-left:0.35rem;">+${item.challenge_points} pts</span>
                    </div>
                    <span class="badge ${
                      item.review_status === 'approved'
                        ? 'badge-verified'
                        : item.review_status === 'rejected'
                          ? 'badge-rejected'
                          : 'badge-pending'
                    }">${escapeHtml(item.review_status.toUpperCase())}</span>
                  </div>

                  <div class="form-hint" style="margin-bottom:0.5rem;">
                    Citizen: <strong>${escapeHtml(item.citizen_name)}</strong>
                    ${item.community_name ? ` · Community: ${escapeHtml(item.community_name)}` : ''}
                    · Submitted: ${escapeHtml(item.submitted_at)}
                  </div>

                  <div style="font-size:0.88rem; margin-bottom:0.6rem;">
                    <strong>Rules:</strong> ${escapeHtml(item.challenge_rules)}<br />
                    <strong>Citizen Note:</strong> ${escapeHtml(item.note || '—')}<br />
                    <strong>Uploaded Proof:</strong>
                    <button type="button" class="btn btn-secondary btn-sm" data-open-ev-file="${escapeHtml(item.storage_path || '')}" style="padding:0.15rem 0.5rem; font-size:0.8rem;">
                      ${escapeHtml(item.file_name)}
                    </button>
                    (${Math.max(1, Math.round(item.file_size / 1024))} KB)
                  </div>

                  ${
                    item.review_status === 'pending'
                      ? `
                    <div style="background:var(--surface-muted); padding:0.75rem; border-radius:var(--radius-sm);">
                      <div class="form-group" style="margin-bottom:0.6rem;">
                        <label class="form-label" for="note-${escapeHtml(item.id)}">Decision Note (Required)</label>
                        <input class="form-control" id="note-${escapeHtml(item.id)}" type="text" placeholder="Explain approval or rejection reason..." />
                      </div>
                      <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                        <button class="btn btn-primary btn-sm" data-review-id="${escapeHtml(item.id)}" data-decision="approved">
                          Approve &amp; Issue +${item.challenge_points} pts
                        </button>
                        <button class="btn btn-danger btn-sm" data-review-id="${escapeHtml(item.id)}" data-decision="rejected">
                          Reject Submission
                        </button>
                      </div>
                    </div>
                  `
                      : `
                    <div class="form-hint">
                      Reviewed by <strong>${escapeHtml(item.reviewer_name || 'Admin')}</strong> at ${escapeHtml(item.reviewed_at || '')}:
                      "${escapeHtml(item.review_note || '')}"
                    </div>
                  `
                  }
                </div>
              `
                )
                .join('')
        }
      </div>
    `
        : ''
    }

    ${
      tab === 'challenges'
        ? `
      <div class="grid-2" style="margin-bottom:1.25rem;">
        <div class="card">
          <div class="card-header"><h2 class="card-title">Create New Challenge</h2></div>
          <form id="admin-create-challenge">
            <div class="form-group">
              <label class="form-label" for="ch-title">Challenge Title</label>
              <input class="form-control" id="ch-title" required minlength="4" placeholder="e.g. Solar Water Heater Audit" />
            </div>
            <div class="form-group">
              <label class="form-label" for="ch-desc">Description</label>
              <textarea class="form-control" id="ch-desc" rows="2" required minlength="8"></textarea>
            </div>
            <div class="form-group">
              <label class="form-label" for="ch-rules">Verification Rules</label>
              <textarea class="form-control" id="ch-rules" rows="2" required minlength="8" placeholder="What evidence must citizens upload?"></textarea>
            </div>
            <div class="form-grid">
              <div class="form-group">
                <label class="form-label" for="ch-cat">Category</label>
                <select class="form-control" id="ch-cat">
                  <option value="electricity">Electricity</option>
                  <option value="public_transport">Public Transport</option>
                  <option value="petrol">Petrol</option>
                  <option value="diesel">Diesel</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label" for="ch-pts">Reward Points</label>
                <input class="form-control" id="ch-pts" type="number" min="10" max="5000" value="100" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="ch-start">Start Date</label>
                <input class="form-control" id="ch-start" type="date" value="2026-12-01" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="ch-end">End Date</label>
                <input class="form-control" id="ch-end" type="date" value="2027-06-30" required />
              </div>
            </div>
            <button type="submit" class="btn btn-primary">Publish Challenge</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header"><h2 class="card-title">Create New Community</h2></div>
          <form id="admin-create-community">
            <div class="form-group">
              <label class="form-label" for="cm-name">Community Name</label>
              <input class="form-control" id="cm-name" required minlength="3" placeholder="e.g. Jayanagar Ward 44" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cm-loc">Locality / City</label>
              <input class="form-control" id="cm-loc" required minlength="3" placeholder="e.g. Bengaluru, Karnataka" />
            </div>
            <div class="form-group">
              <label class="form-label" for="cm-desc">Description</label>
              <textarea class="form-control" id="cm-desc" rows="3" required minlength="8"></textarea>
            </div>
            <button type="submit" class="btn btn-primary">Create Community</button>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2 class="card-title">Existing Challenges (${challenges.length})</h2></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Category</th>
                <th>Points</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${challenges
                .map(
                  (c) => `
                <tr>
                  <td><strong>${escapeHtml(c.title)}</strong></td>
                  <td>${escapeHtml(formatCategory(c.category))}</td>
                  <td>${c.points} pts</td>
                  <td>${c.active ? '<span class="badge badge-verified">Active</span>' : '<span class="badge badge-neutral">Paused</span>'}</td>
                  <td>
                    <button class="btn btn-secondary btn-sm" data-toggle-chal="${escapeHtml(c.id)}" data-next-active="${c.active ? 'false' : 'true'}">
                      ${c.active ? 'Pause' : 'Activate'}
                    </button>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `
        : ''
    }

    ${
      tab === 'audit'
        ? `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Immutable Audit Log (${auditLogs.length})</h2>
          <span class="badge badge-neutral">Append-Only</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
                <th>Metadata</th>
              </tr>
            </thead>
            <tbody>
              ${auditLogs
                .map(
                  (log) => `
                <tr>
                  <td>${escapeHtml(log.created_at)}</td>
                  <td>${escapeHtml(log.actor_name || log.actor_id)} <span class="form-hint">(${escapeHtml(log.actor_role || '')})</span></td>
                  <td><code>${escapeHtml(log.action)}</code></td>
                  <td>${escapeHtml(log.target_type)}<br /><span class="form-hint">${escapeHtml(log.target_id)}</span></td>
                  <td><code style="font-size:0.78rem;">${escapeHtml(JSON.stringify(log.metadata))}</code></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `
        : ''
    }
  `;
}

export function bindAdminEvents(root, ctx) {
  const { dataClient, state, setState, loadAdminData, refreshBootstrap, toast } = ctx;

  root.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setState({ adminTab: btn.dataset.adminTab }));
  });

  const filterSel = root.querySelector('#admin-queue-filter');
  if (filterSel) {
    filterSel.addEventListener('change', async () => {
      setState({ adminQueueFilter: filterSel.value });
      await loadAdminData(filterSel.value);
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

  root.querySelectorAll('[data-review-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const evId = btn.dataset.reviewId;
      const decision = btn.dataset.decision;
      const noteInput = root.querySelector(`#note-${evId}`);
      const reviewNote = noteInput ? noteInput.value.trim() : '';
      if (reviewNote.length < 4) {
        toast('Please enter a decision note (at least 4 characters).', true);
        return;
      }
      btn.disabled = true;
      try {
        const res = await dataClient.reviewEvidence(evId, { decision, review_note: reviewNote });
        toast(
          decision === 'approved'
            ? `Evidence approved! Issued +${res.reward_transaction?.points_delta || 0} reward points.`
            : 'Evidence rejected with reviewer note.'
        );
        await Promise.all([loadAdminData(state.adminQueueFilter), refreshBootstrap()]);
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
      }
    });
  });

  const createChalForm = root.querySelector('#admin-create-challenge');
  if (createChalForm) {
    createChalForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await dataClient.createChallenge({
          title: root.querySelector('#ch-title').value,
          description: root.querySelector('#ch-desc').value,
          rules: root.querySelector('#ch-rules').value,
          category: root.querySelector('#ch-cat').value,
          points: Number(root.querySelector('#ch-pts').value),
          start_at: root.querySelector('#ch-start').value,
          end_at: root.querySelector('#ch-end').value,
        });
        toast('New challenge published.');
        await loadAdminData(state.adminQueueFilter);
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  const createCommForm = root.querySelector('#admin-create-community');
  if (createCommForm) {
    createCommForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await dataClient.createCommunity({
          name: root.querySelector('#cm-name').value,
          locality: root.querySelector('#cm-loc').value,
          description: root.querySelector('#cm-desc').value,
        });
        toast('New community created.');
        await Promise.all([refreshBootstrap(), loadAdminData(state.adminQueueFilter)]);
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  root.querySelectorAll('[data-toggle-chal]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await dataClient.toggleChallenge(btn.dataset.toggleChal, btn.dataset.nextActive === 'true');
        toast('Challenge status updated.');
        await loadAdminData(state.adminQueueFilter);
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}
