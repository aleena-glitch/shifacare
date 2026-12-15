const express = require('express');
const session = require('cookie-session');
const config = require('./config');
if (!config.secret || config.secret.length < 32)
  throw Error('Set a random SESSION_SECRET (32+ characters)');
const app = express();
if (config.secure) app.set('trust proxy', 1);
app.use(
  '/api',
  (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (
      req.method === 'POST' &&
      req.headers.origin &&
      req.headers.origin !== req.protocol + '://' + req.get('host')
    )
      return res.sendStatus(403);
    next();
  },
  express.json({ limit: '16kb' }),
  session({
    name: 'clinic',
    keys: [config.secret],
    httpOnly: true,
    sameSite: 'strict',
    secure: config.secure,
    maxAge: 8 * 3600000,
  }),
  require('./routes/auth'),
  require('./routes/appointments').router,
  require('./routes/confirm'),
  require('./routes/history'),
  require('./analyzeRoute'),
);
app.get('/healthz', (req, res) =>
  res.json({ ok: require('./db').db.prepare('SELECT 1').pluck().get() === 1 }),
);
app.use(express.static(require('node:path').join(__dirname, 'public')));
app.use((err, req, res, next) => {
  if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'Slot taken' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res
    .status(status)
    .json({ error: status >= 500 ? 'Server error' : err.type ? 'Invalid request' : err.message });
});
if (require.main === module)
  app.listen(config.port, () => console.log('ShifaCare on port ' + config.port));
module.exports = app;
