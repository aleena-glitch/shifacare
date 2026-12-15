const router = require('express').Router();
const { db, verify, reset } = require('../db');
const fields = 'id,email,name,role,doctor_id';
router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== 'string' || typeof password !== 'string') return res.sendStatus(400);
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(email.trim());
  if (!user || !verify(password, user.password_hash))
    return res.status(401).json({ error: 'Invalid login' });
  req.session = { uid: user.id, expires: Date.now() + 8 * 3600000 };
  delete user.password_hash;
  res.json(user);
});
router.post('/logout', (req, res) => {
  req.session = null;
  res.sendStatus(204);
});
router.use((req, res, next) => {
  if (req.session.expires > Date.now())
    req.user = db.prepare('SELECT ' + fields + ' FROM users WHERE id=?').get(req.session.uid);
  if (!req.user) return res.status(401).json({ error: 'Sign in first' });
  next();
});
router.get('/events', require('./events').listen);
router.get('/me', (req, res) => res.json(req.user));
router.post('/reset', (req, res) => {
  if (req.user.role !== 'reception') return res.sendStatus(403);
  reset();
  require('./events').notify();
  res.json({ reset: true });
});
module.exports = router;
