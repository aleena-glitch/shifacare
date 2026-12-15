// README is the sole editable source for team and link values.
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
const section = source.split('## Submission details')[1].split('## Features and stack')[0];
const rows = section
  .split('\n')
  .filter((l) => l.startsWith('|'))
  .slice(2)
  .map((l) =>
    l
      .split('|')
      .slice(1, 3)
      .map((v) => v.trim()),
  );
if (rows.length !== 8 || rows.some(([k, v]) => !k || !v))
  throw Error('Check the submission table in README.md.');
const missing = rows.filter(([, v]) => v.includes('PENDING'));
const clean = (v) => v.replace(/[^a-zA-Z0-9 _-]/g, '').trim();
const dir = path.join(__dirname, 'handoff', clean(rows[0][1]) + ' - ' + clean(rows[1][1]));
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'SUBMISSION.md');
fs.writeFileSync(
  file,
  [
    '# ShifaCare Family Clinic',
    missing.length
      ? 'Draft — complete the README submission table and regenerate.'
      : 'Submission details',
    ...rows.map(([k, v]) => '**' + k + '**  \n' + v),
  ].join('\n\n') + '\n',
);
console.log(file);
if (missing.length) console.log('Incomplete fields:', missing.map(([k]) => k).join(', '));
