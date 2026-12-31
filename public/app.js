const elements = {
  form: document.querySelector('#call-form'),
  to: document.querySelector('#to'),
  from: document.querySelector('#from'),
  businessName: document.querySelector('#businessName'),
  message: document.querySelector('#message'),
  messageCount: document.querySelector('#message-count'),
  submit: document.querySelector('#submit-call'),
  refresh: document.querySelector('#refresh-button'),
  callsBody: document.querySelector('#calls-body'),
  activityCount: document.querySelector('#activity-count'),
  failedCount: document.querySelector('#failed-count'),
  statTotal: document.querySelector('#stat-total'),
  statCompleted: document.querySelector('#stat-completed'),
  statActive: document.querySelector('#stat-active'),
  statRate: document.querySelector('#stat-rate'),
  modeBadge: document.querySelector('#mode-badge'),
  demoBanner: document.querySelector('#demo-banner'),
  sidebarMode: document.querySelector('#sidebar-mode'),
  fromHint: document.querySelector('#from-hint'),
  voiceWebhook: document.querySelector('#voice-webhook'),
  statusWebhook: document.querySelector('#status-webhook'),
  toast: document.querySelector('#toast'),
};

let config = {};
let toastTimer;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character]);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status}).`);
    error.data = data;
    throw error;
  }
  return data;
}

function showToast(message, type = '') {
  window.clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.className = `toast visible ${type}`;
  toastTimer = window.setTimeout(() => {
    elements.toast.className = 'toast';
  }, 4500);
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(date);
}

function formatDuration(value) {
  const seconds = Math.max(0, Number(value) || 0);
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

function statusBadge(status) {
  const value = String(status || 'queued');
  const labels = {
    completed: 'Completed',
    queued: 'Queued',
    initiated: 'Initiated',
    ringing: 'Ringing',
    answered: 'Answered',
    'in-progress': 'In progress',
    canceled: 'Canceled',
    busy: 'Busy',
    failed: 'Failed',
    'no-answer': 'No answer',
  };
  const group = value === 'completed'
    ? 'success'
    : ['queued', 'initiated', 'ringing', 'answered', 'in-progress'].includes(value)
      ? 'active'
      : ['failed', 'busy', 'canceled', 'no-answer'].includes(value)
        ? 'error'
        : 'neutral';
  return `<span class="status-badge status-${group}">${escapeHtml(labels[value] || value)}</span>`;
}

function renderStats(stats) {
  elements.statTotal.textContent = stats.total.toLocaleString();
  elements.statCompleted.textContent = stats.completed.toLocaleString();
  elements.statActive.textContent = stats.active.toLocaleString();
  elements.statRate.textContent = `${stats.completionRate}%`;
  elements.activityCount.textContent = `${stats.total} ${stats.total === 1 ? 'call' : 'calls'} recorded`;
  elements.failedCount.textContent = `${stats.failed} need${stats.failed === 1 ? 's' : ''} attention`;
}

function renderCalls(calls) {
  if (!calls.length) {
    elements.callsBody.innerHTML = '<tr><td colspan="5" class="empty-state">No calls yet. Place your first test call to see it here.</td></tr>';
    return;
  }

  elements.callsBody.innerHTML = calls.map((call) => {
    const script = String(call.message || '').length > 48
      ? `${String(call.message).slice(0, 48)}…`
      : call.message;
    const errorTitle = call.error ? ` title="${escapeHtml(call.error)}"` : '';
    return `<tr>
      <td><div class="recipient">${escapeHtml(call.to)}</div><div class="cell-sub">${call.demo ? 'Simulated call' : 'Twilio call'}</div></td>
      <td${errorTitle}><div class="recipient">${escapeHtml(call.businessName)}</div><div class="cell-sub">${escapeHtml(script)}</div></td>
      <td>${statusBadge(call.status)}</td>
      <td>${formatDuration(call.duration)}</td>
      <td>${escapeHtml(formatDate(call.createdAt))}</td>
    </tr>`;
  }).join('');
}

function renderConfig() {
  const isDemo = config.mode === 'demo';
  elements.modeBadge.className = `mode-pill ${isDemo ? 'demo' : 'live'}`;
  elements.modeBadge.innerHTML = `<span></span> ${isDemo ? 'Demo mode' : 'Twilio live'}`;
  elements.demoBanner.hidden = !isDemo;
  elements.sidebarMode.textContent = isDemo ? 'Demo mode · simulations only' : 'Twilio live mode';
  elements.fromHint.textContent = isDemo
    ? 'Demo sender is used when left blank'
    : 'Defaults to your Twilio number';
  if (!elements.from.value) elements.from.value = config.defaultFrom || '';

  const baseUrl = config.publicBaseUrl || window.location.origin;
  elements.voiceWebhook.textContent = `${baseUrl}${config.voiceWebhookPath}`;
  elements.statusWebhook.textContent = `${baseUrl}${config.statusWebhookPath}`;
}

async function loadDashboard() {
  const [configData, callData] = await Promise.all([
    api('/api/config'),
    api('/api/calls?limit=20'),
  ]);
  config = configData;
  renderConfig();
  renderStats(callData.stats);
  renderCalls(callData.calls);
}

elements.message.addEventListener('input', () => {
  elements.messageCount.textContent = `${elements.message.value.length} / 1000`;
});

elements.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  elements.submit.disabled = true;
  const originalContent = elements.submit.innerHTML;
  elements.submit.textContent = 'Submitting…';
  const payload = Object.fromEntries(new FormData(elements.form).entries());

  try {
    const result = await api('/api/calls', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    showToast(
      result.call.demo
        ? 'Demo call completed and added to the activity log.'
        : `Call submitted. Status: ${result.call.status}.`,
      'success',
    );
    elements.form.reset();
    elements.from.value = config.defaultFrom || '';
    elements.messageCount.textContent = '0 / 1000';
    await loadDashboard();
  } catch (error) {
    showToast(error.message, 'error');
    if (error.data?.call) await loadDashboard();
  } finally {
    elements.submit.disabled = false;
    elements.submit.innerHTML = originalContent;
  }
});

elements.refresh.addEventListener('click', async () => {
  elements.refresh.disabled = true;
  try {
    await loadDashboard();
    showToast('Dashboard refreshed.', 'success');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    elements.refresh.disabled = false;
  }
});

document.querySelectorAll('[data-copy-target]').forEach((button) => {
  button.addEventListener('click', async () => {
    const target = document.getElementById(button.dataset.copyTarget);
    try {
      await navigator.clipboard.writeText(target.textContent);
      showToast('Webhook URL copied.', 'success');
    } catch {
      showToast('Copy is unavailable in this browser. Select the URL instead.', 'error');
    }
  });
});

loadDashboard().catch((error) => {
  elements.callsBody.innerHTML = '<tr><td colspan="5" class="empty-state">Could not load the dashboard. Check that the server is running.</td></tr>';
  showToast(error.message, 'error');
});
