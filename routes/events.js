// Notify affected sessions only. Every data request still passes normal authorization.
const clients = new Set();
function listen(req, res) {
  res.set({
    'Content-Type': 'text/event-stream',
    'X-Accel-Buffering': 'no',
    'Cache-Control': 'no-cache',
  });
  res.write(': ready\n\n');
  const client = { user: req.user, res };
  clients.add(client);
  const timer = setInterval(() => {
    if (Date.now() >= req.session.expires) res.end();
    else res.write(': ping\n\n');
  }, 20000);
  res.once('close', () => {
    clearInterval(timer);
    clients.delete(client);
  });
}
function notify(saved, previousDoctor) {
  for (const { user, res } of clients) {
    if (
      !saved ||
      user.role === 'reception' ||
      user.id === saved.patient_id ||
      (user.role === 'doctor' && [previousDoctor, saved.doctor_id].includes(user.doctor_id))
    )
      res.write('data: ' + (saved ? 'changed' : 'reset') + '\n\n');
  }
}
module.exports = { listen, notify };
