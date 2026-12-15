const config = require('./config');
const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');
const db = new (require('better-sqlite3'))(config.file);
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS doctors (
  id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL,
  speciality TEXT NOT NULL, days TEXT NOT NULL, opens TEXT NOT NULL, closes TEXT NOT NULL,
  slot_minutes INTEGER NOT NULL DEFAULT 30 CHECK(slot_minutes=30)
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE NOT NULL,
  email TEXT UNIQUE COLLATE NOCASE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('patient','doctor','reception')),
  doctor_id INTEGER UNIQUE REFERENCES doctors(id),
  CHECK((role='doctor')=(doctor_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES users(id),
  doctor_id INTEGER NOT NULL REFERENCES doctors(id), start TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'BOOKED' CHECK(status IN ('BOOKED','CANCELLED')),
  for_child INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS booked_slot ON appointments(doctor_id,start) WHERE status='BOOKED';
CREATE TABLE IF NOT EXISTS change_log (
  id INTEGER PRIMARY KEY, actor_id INTEGER NOT NULL REFERENCES users(id),
  appointment_id INTEGER NOT NULL REFERENCES appointments(id), action TEXT NOT NULL,
  before_json TEXT, after_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS chats (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), message TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY, actor_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK(action IN ('create','reschedule','cancel')),
  patient_id INTEGER NOT NULL REFERENCES users(id), doctor_id INTEGER NOT NULL REFERENCES doctors(id),
  start TEXT NOT NULL, appointment_id INTEGER REFERENCES appointments(id),
  version INTEGER, expires INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING'
);
`);
function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
function verify(password, stored) {
  const [salt, digest] = stored.split(':');
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(digest, 'hex'));
}
// ISO weekday digits, Monday through Friday.
const roster = [
  [1, 'nadia', 'Dr. Nadia Rehman', 'General Physician', '12345', '10:00', '13:00'],
  [2, 'kashif', 'Dr. Kashif Mir', 'Dentist', '135', '15:00', '18:00'],
  [3, 'amna', 'Dr. Amna Farooq', 'Paediatrician (children)', '24', '11:00', '14:00'],
];
function seedBookings() {
  const add = db.prepare(
    'INSERT INTO appointments(patient_id,doctor_id,start,for_child) SELECT id,?,?,? FROM users WHERE username=?',
  );
  add.run(1, '2026-12-17T11:00', 0, 'bilal');
  add.run(2, '2026-12-16T16:00', 0, 'usama');
  add.run(3, '2026-12-17T11:00', 1, 'rabia');
}
db.transaction(() => {
  if (db.pragma('user_version', { simple: true })) return;
  if (!config.password) throw Error('Set DEMO_PASSWORD before first launch');
  const user = db.prepare(
    'INSERT INTO users(username,email,name,password_hash,role,doctor_id) VALUES (?,?,?,?,?,?)',
  );
  function account(login, name, role, doctor = null) {
    user.run(login, login + '@shifacare.example', name, hash(config.password), role, doctor);
  }
  account('reception', 'Reception', 'reception');
  account('bilal', 'Bilal Hassan', 'patient');
  account('usama', 'Usama Tariq', 'patient');
  account('rabia', 'Rabia Anwar', 'patient');
  account('hira', 'Hira Siddiqui', 'patient');
  for (const [id, login, name, speciality, days, opens, closes] of roster) {
    db.prepare('INSERT INTO doctors(id,name,speciality,days,opens,closes) VALUES(?,?,?,?,?,?)').run(
      id,
      name,
      speciality,
      days,
      opens,
      closes,
    );
    account(login, name, 'doctor', id);
  }
  seedBookings();
  db.pragma('user_version = 1');
}).immediate();
const reset = db.transaction(() => {
  db.exec(
    'DELETE FROM proposals; DELETE FROM chats; DELETE FROM change_log; DELETE FROM appointments;',
  );
  seedBookings();
}).immediate;
module.exports = { db, reset, verify };
