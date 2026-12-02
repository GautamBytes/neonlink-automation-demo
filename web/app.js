const $ = (selector) => document.querySelector(selector);
const esc = (text) =>
  String(text ?? '').replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ],
  );
const labels = {
  queued: 'Queued',
  processing: 'Processing',
  retry_wait: 'Retry scheduled',
  needs_review: 'Needs attention',
  awaiting_approval: 'Awaiting approval',
  completed: 'Completed',
  rejected: 'Rejected',
};
let rows = [],
  selected = null,
  current = null,
  view = 'runs',
  dirty = false,
  busy = false,
  refreshInFlight = false;
const date = (value) =>
  new Date(value).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

async function api(path, body) {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (response.status === 401) {
    $('#login').hidden = false;
    $('#desk').hidden = true;
  }
  if (!response.ok) throw new Error(result.error ?? 'The request failed.');
  return result;
}
function notice(message = '', error = false) {
  $('#notice').textContent = message;
  $('#notice').classList.toggle('error', error);
}
function renderList() {
  const focusedId = document.activeElement?.closest('.run-card')?.dataset.id;
  const query = $('#search').value.trim().toLowerCase(),
    filter = $('#filter').value;
  const visible = rows.filter(
    (row) =>
      (filter === 'all' || row.status === filter) &&
      `${row.input.name} ${row.input.email} ${row.key}`
        .toLowerCase()
        .includes(query),
  );
  $('#total-count').textContent = rows.length;
  for (const [id, status] of [
    ['waiting-count', 'awaiting_approval'],
    ['review-count', 'needs_review'],
    ['completed-count', 'completed'],
  ])
    $('#' + id).textContent = rows.filter((r) => r.status === status).length;
  const markup =
    visible
      .map(
        (row) =>
          `<button class="run-card ${row.id === selected ? 'selected' : ''}" data-id="${row.id}" aria-pressed="${row.id === selected}"><span class="run-head"><strong>${esc(row.input.name)}</strong><span class="badge ${row.status}">${labels[row.status]}</span></span><p>${esc(row.input.email)}</p><span class="run-foot"><span>${esc(row.key)}</span><span>${date(row.createdAt)}</span></span></button>`,
      )
      .join('') ||
    '<div class="panel small">No enquiries match this view. Clear your search or create a test enquiry.</div>';
  if ($('#run-list').innerHTML !== markup) $('#run-list').innerHTML = markup;
  for (const button of document.querySelectorAll('[data-id]'))
    button.onclick = () => {
      if (dirty && !confirm('Leave your unsaved draft edits?')) return;
      dirty = false;
      selected = button.dataset.id;
      current = null;
      refresh();
    };
  if (focusedId)
    [...document.querySelectorAll('[data-id]')]
      .find((button) => button.dataset.id === focusedId)
      ?.focus();
}
function renderDetail(row) {
  const editable =
    row.status === 'awaiting_approval' ||
    (row.status === 'needs_review' && row.stage === 'draft');
  const completed = row.status === 'completed';
  const rail = ['CRM', 'Draft', 'Approval', 'Delivery', 'Onboarding']
    .map((label, i) => {
      const done =
        completed ||
        (i === 0 && !!row.crmId) ||
        (i === 1 && !!row.draft) ||
        (i === 2 && !!row.approval) ||
        (i === 3 && !!row.messageId);
      const active =
        !done &&
        ((i === 0 && row.stage === 'crm') ||
          (i === 1 &&
            row.stage === 'draft' &&
            row.status !== 'awaiting_approval') ||
          (i === 2 && row.status === 'awaiting_approval') ||
          (i === 3 && row.stage === 'delivery') ||
          (i === 4 && row.stage === 'onboarding'));
      return `<span class="${done ? 'done' : active ? 'current' : ''}">${label}</span>`;
    })
    .join('');
  $('#detail').innerHTML =
    `<div class="detail-title"><div><h3>${esc(row.input.name)}</h3><p>${esc(row.key)}</p></div><span class="badge ${row.status}">${labels[row.status]}</span></div><div class="rail" aria-label="Workflow progress">${rail}</div><div class="request"><strong>Original enquiry</strong><p>${esc(row.input.notes)}</p></div>${row.lastError ? `<p class="review-error" role="status">${esc(row.lastError)}</p>` : ''}<div class="draft-label"><span>${row.draft ? 'Follow-up draft' : editable ? 'Write a reviewed draft' : 'Follow-up'}</span><span class="revision">Revision ${row.revision}</span></div>${editable ? `<div class="draft-editor"><label>Subject<input id="draft-subject" maxlength="150" value="${esc(row.draft?.subject ?? 'Your service enquiry')}"></label><label>Message<textarea id="draft-body" rows="9" maxlength="2500">${esc(row.draft?.body ?? '')}</textarea></label></div><div class="action-row"><button id="save-draft">Save edits</button>${row.status === 'awaiting_approval' ? '<button class="primary" id="approve">Approve for test inbox</button><button class="danger" id="reject">Reject draft</button>' : ''}</div><p class="small">Approval applies to this exact revision. Save edits before approving.</p>` : row.draft ? `<div class="request"><strong>${esc(row.draft.subject)}</strong><p class="preserve-lines">${esc(row.draft.body)}</p></div>` : '<p class="small">The draft appears after CRM intake succeeds.</p>'}${row.status === 'needs_review' ? '<div class="action-row"><button id="retry-run">Retry failed step</button></div>' : ''}<div class="stats"><span>Model tokens<strong>${row.inputTokens} in / ${row.outputTokens} out</strong></span><span>Configured estimate<strong>$${row.estimatedCostUsd.toFixed(6)} / $${row.budgetUsd.toFixed(3)}</strong></span><span>Current step attempts<strong>${row.attempts} / 3</strong></span></div><p class="small">Run history</p><ol class="timeline">${row.events.map((event) => `<li><time>${date(event.at)}</time><p>${esc(event.message)}</p>${event.kind === 'retry_scheduled' ? `<time>Next attempt ${date(event.details.retryAt)}</time>` : ''}</li>`).join('')}</ol>`;
  const action = async (path, body, success) => {
    if (busy) return;
    busy = true;
    document
      .querySelectorAll('#detail button')
      .forEach((button) => (button.disabled = true));
    try {
      await api(path, body);
      dirty = false;
      current = null;
      notice(success);
    } catch (error) {
      notice(error.message, true);
    } finally {
      busy = false;
      await refresh();
    }
  };
  if (editable) {
    for (const input of [$('#draft-subject'), $('#draft-body')])
      input.oninput = () => {
        dirty = true;
        if ($('#approve')) $('#approve').disabled = true;
      };
    $('#save-draft').onclick = () =>
      action(
        `/api/enquiries/${row.id}/draft`,
        {
          revision: row.revision,
          subject: $('#draft-subject').value,
          body: $('#draft-body').value,
        },
        'Draft saved. Review the new revision before approving.',
      );
    if ($('#approve'))
      $('#approve').onclick = () =>
        action(
          `/api/enquiries/${row.id}/decision`,
          { revision: row.revision, decision: 'approve' },
          'Approved. The next n8n run will deliver it to the test inbox.',
        );
    if ($('#reject'))
      $('#reject').onclick = () =>
        action(
          `/api/enquiries/${row.id}/decision`,
          { revision: row.revision, decision: 'reject' },
          'Rejected. No follow-up will be delivered.',
        );
  }
  if ($('#retry-run'))
    $('#retry-run').onclick = () =>
      action(
        `/api/enquiries/${row.id}/retry`,
        {},
        'The failed step is queued again.',
      );
}
async function refresh() {
  if ($('#desk').hidden || refreshInFlight || busy) return;
  refreshInFlight = true;
  try {
    rows = await api('/api/enquiries');
    renderList();
    if (selected && !dirty) {
      const row = await api(`/api/enquiries/${selected}`);
      if (!current || JSON.stringify(row) !== JSON.stringify(current)) {
        current = row;
        renderDetail(row);
      }
    }
    const data = await api('/api/inbox');
    $('#inbox-count').textContent = data.inbox.length;
    if (view === 'inbox')
      $('#inbox-list').innerHTML =
        data.inbox
          .map(
            (message) =>
              `<article class="message"><p class="eyebrow">Local delivery receipt · ${date(message.createdAt)}</p><h3>${esc(message.subject)}</h3><p class="small">To ${esc(message.to)} · Approved revision ${message.approvedRevision}</p><p>${esc(message.body)}</p><p class="small">Receipt ${esc(message.id)}</p></article>`,
          )
          .join('') ||
        '<div class="panel small">No messages delivered. Approve a draft to create a local receipt.</div>';
  } catch (error) {
    notice(error.message, true);
  } finally {
    refreshInFlight = false;
  }
}
async function enter() {
  const config = await api('/api/config');
  $('#runtime-message').textContent =
    config.modelName === 'deterministic-provider-fixture'
      ? 'Repeatable failure-demo mode · simulated model output · real n8n · local CRM and inbox'
      : `Actual model: ${config.modelName} · real n8n · local CRM and inbox`;
  $('#model-description').textContent =
    `Model mode: ${config.modelName}. Cost figures use configured estimates of $${config.rates.input} per million input tokens and $${config.rates.output} per million output tokens. They are not a provider invoice.`;
  $('#login').hidden = true;
  $('#desk').hidden = false;
  await refresh();
}
$('#login-form').onsubmit = async (event) => {
  event.preventDefault();
  try {
    await api('/api/login', { password: $('#password').value });
    $('#password').value = '';
    await enter();
  } catch (error) {
    $('#login-error').textContent = error.message;
  }
};
$('#logout').onclick = async () => {
  await api('/api/logout', {});
  $('#login').hidden = false;
  $('#desk').hidden = true;
};
$('#new-button').onclick = () => {
  $('#enquiry-key').value = `enquiry-${crypto.randomUUID().slice(0, 8)}`;
  $('#form-error').textContent = '';
  $('#new-dialog').showModal();
};
for (const id of ['close-dialog', 'cancel-dialog'])
  $('#' + id).onclick = () => $('#new-dialog').close();
$('#enquiry-form').onsubmit = async (event) => {
  event.preventDefault();
  $('#create-button').disabled = true;
  try {
    const result = await api(
      '/api/enquiries',
      Object.fromEntries(new FormData(event.target)),
    );
    selected = result.enquiry.id;
    current = null;
    dirty = false;
    $('#new-dialog').close();
    notice(
      result.replayed
        ? 'Opened the existing enquiry. No duplicate was created.'
        : 'Enquiry saved. n8n will process it shortly.',
    );
    await refresh();
  } catch (error) {
    $('#form-error').textContent = error.message;
  } finally {
    $('#create-button').disabled = false;
  }
};
for (const button of document.querySelectorAll('[data-view]'))
  button.onclick = () => {
    view = button.dataset.view;
    for (const name of ['runs', 'inbox', 'guide'])
      $('#' + name + '-view').hidden = name !== view;
    document
      .querySelectorAll('[data-view]')
      .forEach((item) =>
        item.classList.toggle('active', item.dataset.view === view),
      );
    $('#page-title').textContent = {
      runs: 'Your review desk',
      inbox: 'The test inbox',
      guide: 'How this works',
    }[view];
    refresh();
  };
$('#search').oninput = renderList;
$('#filter').onchange = renderList;
enter().catch(() => {});
setInterval(refresh, 1500);
