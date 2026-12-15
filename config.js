const path = require('node:path');
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const today = process.env.CLINIC_TODAY || '2026-12-15';
const zone = 'Asia/Karachi';
if (!/^\d{4}-\d\d-\d\d$/.test(today) || new Date(today).toISOString().slice(0, 10) !== today)
  throw Error('Invalid clinic date');
module.exports = {
  today,
  zone,
  apiKey: process.env.OPENROUTER_API_KEY?.trim(),
  model: process.env.OPENROUTER_MODEL || 'openrouter/free',
  timeout: Math.min(15000, Math.max(100, Number(process.env.OPENROUTER_TIMEOUT_MS) || 6000)),
  now: () => today + 'T09:00',
  port: Number(process.env.PORT || 3000),
  file: process.env.DB_FILE || path.join(__dirname, 'clinic.sqlite'),
  secret: process.env.SESSION_SECRET,
  password: process.env.DEMO_PASSWORD,
  secure: process.env.NODE_ENV === 'production',
};
