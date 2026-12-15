const router = require('express').Router();
const { db } = require('../db');

router.get('/change-history', (req, res) => {
  const { role, id, doctor_id } = req.user;
  const logs = db
    .prepare(
      `
 SELECT l.id, l.created_at, l.action, l.appointment_id, l.before_json, l.after_json,
        u.name AS actor, u.role AS actorRole, patient.name AS patient
 FROM change_log l
 JOIN users u ON u.id=l.actor_id
 JOIN appointments a ON a.id=l.appointment_id
 JOIN users patient ON patient.id=a.patient_id
 WHERE @role='reception' OR (@role='patient' AND a.patient_id=@id)
 OR (@role='doctor' AND a.doctor_id=@doctor)
 ORDER BY l.id DESC`,
    )
    .all({ role, id, doctor: doctor_id });
  const doctors = new Map(
    db
      .prepare('SELECT id,name FROM doctors')
      .all()
      .map((d) => [d.id, d.name]),
  );
  function snapshot(json) {
    const a = JSON.parse(json);
    if (!a || (role === 'doctor' && a.doctor_id !== doctor_id)) return null;
    return { doctor: doctors.get(a.doctor_id), start: a.start, status: a.status };
  }
  res.json(
    logs.map(({ before_json, after_json, ...entry }) => ({
      ...entry,
      old: snapshot(before_json),
      new: snapshot(after_json),
    })),
  );
});

router.post('/appointments/discard', (req, res) => {
  const id = req.body?.proposal_id;
  if (typeof id !== 'string') return res.status(400).json({ error: 'Missing proposal ID' });
  const change = db
    .prepare("UPDATE proposals SET status='DISCARDED' WHERE id=? AND actor_id=? AND status='PENDING'")
    .run(id, req.user.id);
  if (!change.changes) return res.status(409).json({ error: 'Proposal unavailable' });
  res.json({ discarded: true });
});
module.exports = router;
