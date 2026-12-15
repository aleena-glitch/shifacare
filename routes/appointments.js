const router = require('express').Router();
const { randomUUID } = require('node:crypto');
const { db } = require('../db');
const config = require('../config');
const { makeRules, validate, validDate, validStart } = require('../rules');
function fail(status, message) {
  throw Object.assign(Error(message), { status });
}
const id = (x) => Number.isSafeInteger(x) && x > 0;
function doctorById(value) {
  const doc = id(value) && db.prepare('SELECT * FROM doctors WHERE id=?').get(value);
  if (!doc) fail(400, 'Unknown doctor');
  return doc;
}
function booked(doc, date) {
  return new Set(
    db
      .prepare(
        "SELECT start FROM appointments WHERE doctor_id=? AND start>=? AND start<? AND status='BOOKED'",
      )
      .pluck()
      .all(doc, date + 'T00:00', date + 'T24:00'),
  );
}
const slots = () => makeRules(config.now(), booked);
router.get('/doctors', (req, res) => {
  const { nearestFreeSlots } = slots();
  res.json(
    db
      .prepare('SELECT * FROM doctors')
      .all()
      .map((doc) => ({
        ...doc,
        today: config.today,
        clock: config.now().slice(11),
        zone: config.zone,
        next: nearestFreeSlots(doc, config.now(), 1)[0] || null,
      })),
  );
});
router.get('/slots', (req, res) => {
  const { date, datetime, n, doctor_id } = req.query;
  const doctor = doctorById(Number(doctor_id));
  if (!validDate(date) || (datetime !== undefined && !validStart(datetime)))
    fail(400, 'Invalid date or datetime');
  const count = Number(n ?? 3);
  if (!id(count) || count > 100) fail(400, 'Invalid count');
  const rules = slots();
  res.json({
    slots: rules.getAvailableSlots(doctor, date),
    nearest: datetime ? rules.nearestFreeSlots(doctor, datetime, count) : [],
  });
});
router.get('/patients', (req, res) => {
  if (req.user.role !== 'reception') fail(403, 'Reception only');
  res.json(db.prepare("SELECT id,name FROM users WHERE role='patient'").all());
});
router.get('/appointments', (req, res) => {
  const where = ['1=1'],
    args = [];
  function filter(condition, value) {
    where.push(condition);
    args.push(value);
  }
  if (req.user.role === 'patient') filter('a.patient_id=?', req.user.id);
  if (req.user.role === 'doctor') filter('a.doctor_id=?', req.user.doctor_id);
  const doctor = req.query.doctor_id ?? req.query.doctor;
  if (doctor !== undefined) filter('a.doctor_id=?', doctorById(Number(doctor)).id);
  if (req.query.date !== undefined) {
    if (!validDate(req.query.date)) fail(400, 'Invalid date');
    filter('substr(a.start,1,10)=?', req.query.date);
  }
  res.json(
    db
      .prepare(
        `SELECT a.*,u.name patient,d.name doctor FROM appointments a
    JOIN users u ON u.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id
    WHERE ${where.join(' AND ')} ORDER BY a.start,a.id`,
      )
      .all(...args),
  );
});
function check(user, p) {
  if (user.role !== 'reception' && (user.role !== 'patient' || user.id !== p.patient_id))
    fail(403, 'Forbidden');
  if (
    !id(p.patient_id) ||
    !db.prepare("SELECT 1 FROM users WHERE id=? AND role='patient'").get(p.patient_id)
  )
    fail(400, 'Unknown patient');
  let old = null;
  if (p.action !== 'create') {
    old = db.prepare('SELECT * FROM appointments WHERE id=?').get(p.appointment_id);
    if (!old || old.patient_id !== p.patient_id || old.status !== 'BOOKED' || old.version !== p.version)
      fail(409, 'Appointment has changed');
    if (old.start < config.now()) fail(409, 'Past appointment');
  }
  if (p.action !== 'cancel') {
    const doctor = doctorById(p.doctor_id);
    if (!validStart(p.start)) fail(400, 'Use YYYY-MM-DDTHH:mm');
    const reason = validate(doctor, p.start, config.now(), booked(doctor.id, p.start.slice(0, 10)));
    if (reason) fail(reason === 'Slot taken' ? 409 : 400, reason);
  }
  return old;
}
function propose(user, input) {
  const { action, appointment_id, doctor_id, start, patient_id } = input;
  if (!['create', 'reschedule', 'cancel'].includes(action)) fail(400, 'Invalid action');
  let old;
  if (action !== 'create') {
    old = id(appointment_id) && db.prepare('SELECT * FROM appointments WHERE id=?').get(appointment_id);
    if (!old) fail(404, 'Unknown appointment');
  }
  const p = {
    id: randomUUID(),
    actor_id: user.id,
    action,
    patient_id: old?.patient_id ?? (user.role === 'patient' ? user.id : patient_id),
    doctor_id: action === 'cancel' ? old.doctor_id : (doctor_id ?? old?.doctor_id),
    start: action === 'cancel' ? old.start : start,
    appointment_id: old?.id ?? null,
    version: old?.version ?? null,
    expires: Date.now() + 600000,
  };
  check(user, p);
  db.prepare(
    `INSERT INTO proposals(id,actor_id,action,patient_id,doctor_id,start,appointment_id,version,expires)
    VALUES(@id,@actor_id,@action,@patient_id,@doctor_id,@start,@appointment_id,@version,@expires)`,
  ).run(p);
  return p;
}
router.post('/appointments/propose', (req, res) =>
  res.status(201).json(db.transaction(propose).immediate(req.user, req.body || {})),
);
module.exports = { router, check, fail, propose, slots, booked };
