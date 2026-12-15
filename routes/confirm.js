const router = require('express').Router();
const { db } = require('../db');
const { check, fail } = require('./appointments');
const confirm = db.transaction((user, id) => {
  const p = db
    .prepare("SELECT * FROM proposals WHERE id=? AND actor_id=? AND status='PENDING'")
    .get(id, user.id);
  if (!p || p.expires <= Date.now()) fail(409, 'Proposal unavailable');
  const old = check(user, p);
  let key = p.appointment_id;
  if (p.action === 'create') {
    key = db
      .prepare('INSERT INTO appointments(patient_id,doctor_id,start) VALUES(?,?,?)')
      .run(p.patient_id, p.doctor_id, p.start).lastInsertRowid;
  } else if (p.action === 'reschedule') {
    db.prepare('UPDATE appointments SET doctor_id=?,start=?,version=version+1 WHERE id=?').run(
      p.doctor_id,
      p.start,
      key,
    );
  } else {
    db.prepare("UPDATE appointments SET status='CANCELLED',version=version+1 WHERE id=?").run(key);
  }
  const saved = db.prepare('SELECT * FROM appointments WHERE id=?').get(key);
  db.prepare(
    'INSERT INTO change_log(actor_id,appointment_id,action,before_json,after_json) VALUES(?,?,?,?,?)',
  ).run(user.id, key, p.action, old ? JSON.stringify(old) : null, JSON.stringify(saved));
  db.prepare("UPDATE proposals SET status='CONFIRMED' WHERE id=?").run(id);
  return { saved, previousDoctor: old?.doctor_id };
});
router.post('/appointments/confirm', (req, res) => {
  const body = req.body || {};
  if (Object.keys(body).length !== 1 || typeof body.proposal_id !== 'string')
    fail(400, 'Send only proposal_id');
  const { saved, previousDoctor } = confirm.immediate(req.user, body.proposal_id);
  res.json(saved);
  require('./events').notify(saved, previousDoctor);
});
module.exports = router;
