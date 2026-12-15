const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
async function setup() {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const password = await input.question('Demo password (visible while typing): ');
  input.close();
  if (!password) throw Error('Password required');
  const env = fs
    .readFileSync('.env.example', 'utf8')
    .replace('CLINIC_TODAY=', 'CLINIC_TODAY=' + require('./config').today)
    .replace('SESSION_SECRET=', () => 'SESSION_SECRET=' + randomBytes(48).toString('hex'))
    .replace('DEMO_PASSWORD=', () => 'DEMO_PASSWORD=' + JSON.stringify(password));
  fs.writeFileSync('.env', env, { flag: 'wx', mode: 0o600 });
}
setup();
