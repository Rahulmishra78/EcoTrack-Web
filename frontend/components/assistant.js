import { escapeHtml } from './charts.js';
import { icon } from './icons.js';
import { emptyState, pageHeader } from './ui.js';

export function renderAssistant(ctx) {
  const { state } = ctx;
  if (!state.user) {
    return (
      pageHeader({
        title: 'Sustainability Assistant',
        subtitle: 'Explains your already-calculated database emissions and recommends practical reduction actions.',
      }) +
      emptyState({
        iconName: 'assistant',
        title: 'Sign in to use the Sustainability Assistant',
        description: 'Recommendations are scoped strictly to your own calculated emission records.',
        ctaHtml: `<button class="btn btn-primary" data-nav="auth">${icon('auth')} Sign In / Register</button>`,
      })
    );
  }

  const hist = state.assistantHistory || [];
  const latest = state.assistantLatest;
  const geminiConfigured = state.geminiConfigured;

  return `
    ${pageHeader({
      title: 'Sustainability Assistant',
      subtitle: 'Explains your already-calculated database emissions and recommends practical reduction actions.',
      actionsHtml: `<span class="badge ${geminiConfigured ? 'badge-verified' : 'badge-neutral'}">
        ${geminiConfigured ? 'Server Gemini API Active' : 'Offline Analytical Mode (No GEMINI_API_KEY)'}
      </span>`,
    })}

    <div class="alert alert-info">
      <strong>Integrity boundary:</strong> The assistant receives only your authorized calculated totals.
      It cannot invent emission factors, calculate authoritative CO₂e, modify activity records, or approve rewards.
    </div>

    <div class="card" style="margin-bottom:1.25rem;">
      <div class="card-header">
        <h2 class="card-title">Ask About Your Calculated Footprint</h2>
      </div>
      <div style="display:flex; gap:0.5rem; flex-wrap:wrap; margin-bottom:0.85rem;">
        <button type="button" class="btn btn-secondary btn-sm" data-quick-prompt="Explain my largest emission category and suggest practical ways to reduce it.">
          Explain largest category
        </button>
        <button type="button" class="btn btn-secondary btn-sm" data-quick-prompt="Compare my last 30 days against my all-time totals and summarize my verified activities.">
          30-day &amp; verification summary
        </button>
        <button type="button" class="btn btn-secondary btn-sm" data-quick-prompt="Which EcoTrack challenges best match my current emissions profile?">
          Challenge suggestions
        </button>
      </div>

      <form id="assistant-form">
        <div class="form-group">
          <label class="form-label" for="assistant-prompt">Your Question</label>
          <textarea class="form-control" id="assistant-prompt" rows="2" maxlength="600" required
                    placeholder="Ask for an explanation of your recorded emissions or practical reduction ideas..."></textarea>
        </div>
        <div id="assistant-error"></div>
        <button type="submit" class="btn btn-primary" id="assistant-submit">${icon('assistant')} Generate Explanation</button>
      </form>

      ${
        latest
          ? `
        <div style="margin-top:1.15rem;">
          ${
            latest.fallback_notice
              ? `<div class="alert alert-warn" style="margin-bottom:0.65rem;">${escapeHtml(latest.fallback_notice)}</div>`
              : ''
          }
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem; gap:0.5rem; flex-wrap:wrap;">
            <strong>Latest Response</strong>
            <span class="badge badge-neutral">Provider: ${escapeHtml(latest.provider)}</span>
          </div>
          <div class="assistant-response">${escapeHtml(latest.response_text)}</div>
        </div>
      `
          : ''
      }
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Recommendation History (${hist.length})</h2>
      </div>
      ${
        hist.length === 0
          ? emptyState({
              iconName: 'assistant',
              title: 'No assistant recommendations yet',
              description: 'Choose a quick prompt or ask a question above to generate your first summary.',
            })
          : hist
              .map(
                (item) => `
              <div style="padding:0.85rem 0; border-bottom:1px solid var(--border);">
                <div style="display:flex; justify-content:space-between; gap:0.5rem; flex-wrap:wrap; margin-bottom:0.35rem;">
                  <strong>Q: ${escapeHtml(item.prompt)}</strong>
                  <span class="form-hint">${escapeHtml(item.provider)} · ${escapeHtml(item.created_at)}</span>
                </div>
                <div class="assistant-response">${escapeHtml(item.response_text)}</div>
              </div>
            `
              )
              .join('')
      }
    </div>
  `;
}

export function bindAssistantEvents(root, ctx) {
  const { dataClient, setState, loadAssistantHistory, navigate, toast } = ctx;
  const promptInput = root.querySelector('#assistant-prompt');

  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  root.querySelectorAll('[data-quick-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (promptInput) promptInput.value = btn.dataset.quickPrompt;
    });
  });

  const form = root.querySelector('#assistant-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = root.querySelector('#assistant-error');
      const submitBtn = root.querySelector('#assistant-submit');
      errBox.innerHTML = '';
      submitBtn.disabled = true;
      submitBtn.textContent = 'Analyzing recorded data...';
      try {
        const result = await dataClient.askAssistant(promptInput.value);
        setState({ assistantLatest: result });
        await loadAssistantHistory();
        toast('Explanation generated.');
      } catch (err) {
        errBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      } finally {
        const btn = document.querySelector('#assistant-submit');
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = `${icon('assistant')} Generate Explanation`;
        }
      }
    });
  }
}
