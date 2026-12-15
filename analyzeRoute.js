const router = require('express').Router();
const { db } = require('./db');
const config = require('./config');
const { slots, booked, propose, fail } = require('./routes/appointments');
const { validate } = require('./rules');
const { shift, resolveDate, dates } = require('./dateResolver');
const { normalize, parse, restricted, emergency, doctorName } = require('./fallbackParser');
const { extract } = require('./ai');
const yes = /^(yes|ok(?:ay)?|sure|haan|han|ji|jee|theek hai|first one|pehla|confirm|yes please)[.! ]*$/;
const decline =
  /^(?:no|nope|no thanks|leave it|never mind|nevermind|nahi|nahin|nhi|rehne do|cancel (?:this )?proposal)(?:[, ]+(?:leave it|thanks|thank you|keep it|rehne do))?[.! ]*$/;
const active = ['book', 'reschedule', 'cancel'];
function blocked(s, uid) {
  if (restricted(s)) return true;
  return db
    .prepare("SELECT username,name FROM users WHERE role='patient' AND id<>?")
    .all(uid)
    .some((u) => s.split(/[^a-z]+/).includes(u.username) || s.includes(u.name.toLowerCase()));
}
function history(uid) {
  return db
    .prepare('SELECT message FROM chats WHERE user_id=? ORDER BY id DESC LIMIT 20')
    .all(uid)
    .map((row) => {
      try {
        return JSON.parse(row.message);
      } catch {
        return null;
      }
    })
    .filter((x) => x?.result);
}
function contextFor(uid, input) {
  const latest = history(uid)[0];
  if (latest) {
    if (!latest.context || Date.now() - latest.at > 600000) return null;
    if (
      latest.result.proposal_id &&
      !db
        .prepare("SELECT 1 FROM proposals WHERE id=? AND actor_id=? AND status='PENDING' AND expires>?")
        .get(latest.result.proposal_id, uid, Date.now())
    )
      return null;
    return latest.context;
  }
  // Only take scheduling hints from user turns. Never trust supplied roles or proposal IDs.
  let context = null;
  for (const item of input.slice(-8)) {
    if (item?.role !== 'user' || typeof item.content !== 'string') continue;
    const s = normalize(item.content);
    if (blocked(s, uid) || emergency(s)) {
      context = null;
      continue;
    }
    const p = parse(s);
    if (active.includes(p.intent)) context = p;
    else if (context) for (const k of ['doctor', 'date', 'time']) if (p[k]) context[k] = p[k];
  }
  return context;
}
function merge(s, local, ai, prior) {
  const current = ai
    ? {
        ...ai,
        intent: ai.intent === 'other' && active.includes(local.intent) ? local.intent : ai.intent,
        doctor: local.doctor || ai.doctor,
        date: local.date || ai.date,
        time: local.time || ai.time,
        targetAppointment: local.targetAppointment || ai.targetAppointment,
      }
    : local;
  const follow =
    yes.test(s) ||
    /^(?:at |make it |how about |instead |then |at around )?\d/.test(s) ||
    (local.intent === 'other' && (local.date || local.time || local.doctor || local.targetAppointment));
  if (!prior || !follow || /\b(cancel|reschedule|move|book|shift|change)\b/.test(s)) return current;
  const result = { ...prior, intent: prior.intent };
  for (const k of ['doctor', 'date', 'time', 'targetAppointment'])
    if (local[k] != null) result[k] = local[k];
  const choices = prior.choices || [];
  const selected = yes.test(s)
    ? choices[0]
    : choices.find(
        (x) =>
          x.endsWith('T' + local.time) && (!local.date || resolveDate(local.date) === x.slice(0, 10)),
      );
  if (selected) {
    result.date = selected.slice(0, 10);
    result.time = selected.slice(11);
  }
  delete result.choices;
  return result;
}
function upcoming(user) {
  return db
    .prepare(
      `SELECT a.id,d.name doctor,a.doctor_id,a.start,a.for_child FROM appointments a
 JOIN doctors d ON d.id=a.doctor_id WHERE a.patient_id=? AND a.status='BOOKED' AND a.start>=? ORDER BY a.start,a.id`,
    )
    .all(user.id, config.now());
}
function nextSlots(rules, doc, start) {
  const from = start < config.now() ? config.now() : start;
  const list = [];
  for (let day = from.slice(0, 10); day.length === 10 && list.length < 3; day = shift(day, 1)) {
    list.push(...rules.getAvailableSlots(doc, day).filter((t) => t >= from));
    if (day === '9999-12-31') break;
  }
  return list.slice(0, 3);
}
function decide(user, s, p, denied, steps) {
  const answer = (type, message, extra = {}, context = null) => ({
    result: { type, message, ...extra },
    context,
  });
  if (p.intent === 'emergency')
    return answer('emergency', 'Call 1122 now for emergency help. Do not wait for an appointment.');
  const mine = upcoming(user);
  const refuse = () =>
    answer('refusal', 'I can only help with your own appointments.', { appointments: mine });
  if (denied) return refuse();
  if (!active.includes(p.intent))
    return answer(
      'info',
      mine.length
        ? 'Your upcoming appointments are listed below.'
        : 'You have no upcoming appointments. Tell me a doctor, date and time to book.',
      { appointments: mine },
    );
  steps.push('Check your appointments');
  const doctors = db.prepare('SELECT * FROM doctors').all();
  let doc = doctors.find((d) => doctorName(d.name) === p.doctor);
  let old = null;
  if (p.intent !== 'book') {
    let matches = mine;
    if (p.targetAppointment != null) {
      matches = mine.filter((a) => a.id === p.targetAppointment);
      if (!matches.length) return refuse();
    } else if (doc) matches = mine.filter((a) => a.doctor_id === doc.id);
    if (p.intent === 'reschedule' && dates(s).length > 1) {
      const original = resolveDate(dates(s)[0]);
      matches = matches.filter((a) => a.start.slice(0, 10) === original);
    }
    if (p.intent === 'cancel' && p.date)
      matches = matches.filter((a) => a.start.slice(0, 10) === resolveDate(p.date));
    if (p.intent === 'cancel' && p.time) matches = matches.filter((a) => a.start.slice(11) === p.time);
    if (matches.length !== 1)
      return answer(
        'info',
        matches.length
          ? 'Which booking? Reply with # and the appointment number.'
          : 'No matching booking was found.',
        { appointments: mine },
        matches.length ? p : null,
      );
    old = matches[0];
    if (p.intent === 'cancel' && doc && old.doctor_id !== doc.id)
      return answer('info', 'The doctor does not match your appointment.', { appointments: mine });
    p.targetAppointment = old.id;
    doc = doc || doctors.find((d) => d.id === old.doctor_id);
  }
  if (!doc) return answer('info', 'Which doctor would you like — Nadia, Kashif or Amna?', {}, p);
  p.doctor = doctorName(doc.name);
  const action = p.intent === 'book' ? 'create' : p.intent;
  let start = old?.start;
  if (action !== 'cancel') {
    const date = p.date ? resolveDate(p.date) : old?.start.slice(0, 10);
    if (!date) return answer('info', 'Which date? Try Friday or YYYY-MM-DD.', {}, p);
    p.date = date;
    const time =
      old && /\b(same time|usi waqt|wohi time)\b/.test(s)
        ? old.start.slice(11)
        : p.time || old?.start.slice(11);
    if (time === 'invalid')
      return answer('info', 'Please give a valid time, for example 11:30.', {}, p);
    start = date + 'T' + (time || doc.opens);
    const label = new Date(date).toLocaleDateString('en-GB', {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    steps.push('Checking ' + doc.name + ' on ' + label + '…');
    const rules = slots();
    const reason = validate(doc, start, config.now(), booked(doc.id, date));
    if (reason && reason !== 'Slot taken') {
      const choices = nextSlots(rules, doc, start);
      return answer(
        'closed_or_not_working',
        (reason === 'Closed'
          ? [0, 6].includes(new Date(date).getUTCDay())
            ? 'The clinic is closed on weekends.'
            : doc.name +
              ' works ' +
              {
                135: 'Monday, Wednesday and Friday',
                24: 'Tuesday and Thursday',
                12345: 'Monday to Friday',
              }[doc.days] +
              '.'
          : reason + '.') + ' Choose an available time below.',
        { alternatives: choices },
        { ...p, choices },
      );
    }
    if (!time) {
      const choices = rules.getAvailableSlots(doc, date);
      if (choices.length)
        return answer(
          'info',
          'Which time? Reply yes for the first option.',
          { alternatives: choices },
          { ...p, choices },
        );
    }
    if (reason === 'Slot taken') {
      const choices = rules.nearestFreeSlots(doc, start, 3);
      return answer(
        'conflict',
        'That slot is booked. Choose a time or reply yes for the first option.',
        { nearestFreeSlots: choices },
        { ...p, choices },
      );
    }
    p.time = time;
  }
  steps.push('Prepare change for review');
  const proposal = propose(user, { action, appointment_id: old?.id, doctor_id: doc.id, start });
  const next = action === 'cancel' ? null : { doctor: doc.name, doctor_id: doc.id, start };
  return answer(
    'proposal',
    'Review this change and use Confirm to save it.',
    {
      action,
      proposal_id: proposal.id,
      expires: proposal.expires,
      old,
      new: next,
    },
    p,
  );
}
router.get('/chat-history', (req, res) => {
  if (req.user.role !== 'patient') fail(403, 'Patients only');
  res.json(
    history(req.user.id)
      .reverse()
      .map(({ message, result, at }) => {
        if (result.proposal_id) {
          const p = db
            .prepare('SELECT status,expires FROM proposals WHERE id=? AND actor_id=?')
            .get(result.proposal_id, req.user.id);
          result.status =
            p?.status === 'PENDING' && p.expires <= Date.now() ? 'EXPIRED' : p?.status || 'UNAVAILABLE';
        }
        return { message, result, at };
      }),
  );
});
router.post('/analyze-event', async (req, res) => {
  const user = req.user;
  if (user.role !== 'patient') fail(403, 'Patients only');
  const { message, history: input = req.body?.chatHistory ?? [] } = req.body || {};
  if (typeof message !== 'string' || !message.trim() || message.length > 1000 || !Array.isArray(input))
    fail(400, 'Send a message and optional history array');
  const s = normalize(message);
  const local = parse(s);
  const denied = blocked(s, user.id);
  const lastSeen = history(user.id)[0]?.at;
  const prior = contextFor(user.id, input);
  const steps = ['Check safety and privacy', 'Extract intent'];
  const no = decline.test(s);
  const localOnly = no || denied || emergency(s) || yes.test(s);
  const ai = localOnly
    ? null
    : await extract(
        message,
        prior
          ? { intent: prior.intent, doctor: prior.doctor, date: prior.date, time: prior.time }
          : null,
      );
  const p = denied ? { intent: emergency(s) ? 'emergency' : 'other' } : merge(s, local, ai, prior);
  if (ai?.intent === 'emergency' || emergency(s)) p.intent = 'emergency';
  if (no) p.intent = 'other';
  const source = ai ? 'ai' : 'fallback';
  const result = db
    .transaction(() => {
      const last = history(user.id)[0];
      if (prior && last?.at !== lastSeen)
        fail(409, 'Conversation changed. Please repeat your request.');
      const reuse = prior && yes.test(s) && last?.result.type === 'proposal' && last.at === lastSeen;
      let turn;
      if (no) {
        if (last?.result.proposal_id)
          db.prepare(
            "UPDATE proposals SET status='DISCARDED' WHERE id=? AND actor_id=? AND status='PENDING'",
          ).run(last.result.proposal_id, user.id);
        turn = {
          result: { type: 'info', message: 'No changes made. Your appointments are unchanged.' },
          context: null,
        };
      } else turn = reuse ? { result: last.result, context: prior } : decide(user, s, p, denied, steps);
      if (reuse) steps.push('Review pending proposal');
      Object.assign(turn.result, {
        source,
        intent: p.intent,
        steps,
        sourceLabel: ai
          ? 'OpenRouter AI'
          : !localOnly && config.apiKey
            ? 'AI service unavailable or invalid response. Used local fallback parser.'
            : 'Local fallback parser',
      });
      db.prepare('INSERT INTO chats(user_id,message) VALUES(?,?)').run(
        user.id,
        JSON.stringify({ at: Date.now(), message, ...turn }),
      );
      return turn.result;
    })
    .immediate();
  res.json(result);
});
module.exports = router;
