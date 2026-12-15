const chatForm = el('chatForm'),
  chatLog = el('chatLog');
const detail = (a) =>
  a.doctor + ' · ' + a.start.replace('T', ' ') + (a.for_child ? ' (for child)' : '');
let loadedFor,
  events,
  historyVersion = 0;
function subscribe() {
  if (events || !window.EventSource) return;
  events = new EventSource('/api/events');
  events.onmessage = async ({ data }) => {
    if (data === 'reset') {
      loadedFor = null;
      el('steps').replaceChildren();
      el('chatText').value = '';
      el('filterDoc').value = el('filterDate').value = '';
    }
    await refresh();
  };
}
function line(parent, text, style = '') {
  const node = document.createElement('p');
  node.className = style;
  node.textContent = text;
  parent.append(node);
}
async function listChanges() {
  const version = ++historyVersion;
  const logs = await api('change-history');
  if (version !== historyVersion) return;
  const container = el('changes');
  container.replaceChildren();
  if (!logs.length) line(container, 'No confirmed changes yet.', 'text-sm text-on-surface-variant');
  for (const entry of logs) {
    const row = document.createElement('div');
    row.className = 'py-3 border-b border-outline-variant';
    line(
      row,
      entry.patient +
        ' · ' +
        { create: 'Booked', reschedule: 'Rescheduled', cancel: 'Cancelled' }[entry.action],
      'font-bold',
    );
    if (entry.old) line(row, 'Before · ' + detail(entry.old));
    if (entry.new) line(row, 'After · ' + detail(entry.new) + ' · ' + entry.new.status);
    line(
      row,
      'By ' + entry.actorRole + ' · ' + entry.actor + ' · ' + entry.created_at + ' UTC',
      'text-sm text-on-surface-variant',
    );
    container.append(row);
  }
}
function steps(labels) {
  el('steps').replaceChildren(
    ...labels.map((value, i) => {
      const item = document.createElement('li');
      item.textContent = i + 1 + '. ' + value;
      return item;
    }),
  );
}
function action(parent, label, callback, primary = false) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'rounded px-4 py-2 mt-2 mr-2 disabled:opacity-50 ' +
    (primary ? 'bg-primary text-on-primary' : 'border border-outline-variant text-primary');
  btn.textContent = label;
  btn.onclick = async () => {
    const buttons = [...parent.querySelectorAll('button')];
    buttons.forEach((b) => (b.disabled = true));
    try {
      await callback();
    } catch (error) {
      el('chatStatus').textContent = error.message;
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  parent.append(btn);
}
function renderTurn({ message, result: r }, live = false) {
  const block = document.createElement('article');
  const options = r.nearestFreeSlots || r.alternatives || [];
  const variant = r.type === 'proposal' ? 'proposal' : options.length ? 'alternatives' : 'notice';
  block.dataset.variant = variant;
  block.className =
    'my-3 p-3 rounded-lg border bg-surface ' +
    (r.type === 'emergency'
      ? 'border-error'
      : variant === 'proposal'
        ? 'border-primary'
        : 'border-outline-variant');
  line(block, 'You · ' + message, 'text-sm text-on-surface-variant');
  const titles = {
    proposal: 'Review ' + r.action,
    conflict: 'Slot taken',
    closed_or_not_working: 'Outside the schedule',
    emergency: 'Emergency · Call 1122',
    refusal: 'Privacy check',
    info: 'Appointment information',
  };
  line(
    block,
    titles[r.type],
    r.type === 'emergency' ? 'text-error font-bold' : 'font-bold text-primary',
  );
  const instruction = document.createElement('div');
  block.append(instruction);
  line(instruction, r.status && r.status !== 'PENDING' ? r.status : r.message);
  if (r.old) line(block, 'Current · ' + detail(r.old));
  if (r.new) line(block, 'Proposed · ' + detail(r.new));
  if (r.action === 'cancel') line(block, 'Proposed · Cancel this appointment');
  for (const a of r.appointments || []) line(block, '#' + a.id + ' · ' + detail(a));
  line(block, r.sourceLabel, 'text-sm text-on-surface-variant');
  if (live) steps(r.steps);
  if (live && variant === 'proposal' && (!r.status || r.status === 'PENDING')) {
    const controls = document.createElement('div');
    block.append(controls);
    for (const confirm of [true, false]) {
      action(
        controls,
        confirm ? 'Confirm' : 'Cancel',
        async () => {
          await api('appointments/' + (confirm ? 'confirm' : 'discard'), {
            proposal_id: r.proposal_id,
          });
          instruction.replaceChildren();
          controls.replaceChildren();
          line(
            controls,
            confirm ? 'Change saved.' : 'Proposal discarded. No appointment changed.',
            'font-bold',
          );
          await refresh();
        },
        confirm,
      );
    }
  } else if (live && options.length) {
    for (const time of options)
      action(block, time.replace('T', ' '), () => analyze(time.replace('T', ' ')));
    action(block, 'Cancel', () => analyze('No, leave it'));
  } else if (!live && options.length) line(block, options.map((t) => t.replace('T', ' ')).join(' · '));
  chatLog.append(block);
  chatLog.scrollTop = chatLog.scrollHeight;
}
async function loadChat() {
  el('chatPanel').hidden = user.role !== 'patient';
  if (user.role !== 'patient' || loadedFor === user.id) return;
  loadedFor = user.id;
  chatLog.replaceChildren();
  const turns = await api('chat-history');
  turns.forEach((turn, i) => renderTurn(turn, i === turns.length - 1 && Date.now() - turn.at < 600000));
}
async function analyze(message) {
  if (!message || el('sendChat').disabled) return;
  el('sendChat').disabled = true;
  const old = window.currentAppointments?.filter((a) => a.status === 'BOOKED');
  const rescheduling = /move|reschedule|shift/i.test(message) && old?.length === 1;
  el('chatStatus').textContent = rescheduling
    ? 'Checking availability for ' + old[0].doctor + '…'
    : 'Checking your request…';
  steps([]);
  const buttons = [...chatLog.querySelectorAll('button:not(:disabled)')];
  buttons.forEach((b) => (b.disabled = true));
  try {
    const result = await api('analyze-event', { message });
    const progress = result.steps.find((s) => s.startsWith('Checking '));
    if (progress) {
      el('chatStatus').textContent = progress;
      steps(result.steps.slice(0, 2));
      await new Promise((resolve) => setTimeout(resolve, 650));
    }
    renderTurn({ message, result }, true);
    el('chatText').value = '';
    el('chatStatus').textContent = '';
  } catch (error) {
    buttons.forEach((b) => (b.disabled = false));
    el('chatStatus').textContent = error.message;
    throw error;
  } finally {
    el('sendChat').disabled = false;
  }
}
chatForm.onsubmit = (event) => {
  event.preventDefault();
  analyze(el('chatText').value.trim()).catch(() => {});
};
