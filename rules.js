// All inputs are clinic-local ISO strings. UTC arithmetic only advances calendar dates.
const dayMs = 86400000;
const minute = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const time = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
function validDate(s) {
  return (
    typeof s === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
function validStart(s) {
  return (
    typeof s === 'string' &&
    /^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(s) &&
    validDate(s.slice(0, 10))
  );
}
function validate(doctor, start, now, booked) {
  if (!validStart(start)) return 'Invalid start';
  const day = new Date(start.slice(0, 10)).getUTCDay();
  if (!day || day === 6 || !doctor.days.includes(String(day))) return 'Closed';
  const m = minute(start.slice(11));
  if (m < minute(doctor.opens) || m + 30 > minute(doctor.closes)) return 'Outside hours';
  if (m % 30) return 'Unaligned slot';
  if (start < now) return 'Past slot';
  if (booked.has(start)) return 'Slot taken';
  return null;
}
function makeRules(now, loadBooked) {
  function getAvailableSlots(doctor, date) {
    if (!validDate(date)) return [];
    const busy = loadBooked(doctor.id, date);
    const slots = [];
    for (let m = minute(doctor.opens); m + 30 <= minute(doctor.closes); m += 30) {
      const start = date + 'T' + time(m);
      if (!validate(doctor, start, now, busy)) slots.push(start);
    }
    return slots;
  }
  function nearestFreeSlots(doctor, datetime, n = 3) {
    if (!validStart(datetime) || !Number.isInteger(n) || n < 1 || n > 100) return [];
    const target = Date.parse(datetime + ':00Z');
    const first = Date.parse(now.slice(0, 10));
    const center = Math.max(first, Date.parse(datetime.slice(0, 10)));
    const distance = (s) => Math.abs(Date.parse(s + ':00Z') - target);
    const slots = [];
    if (!/[1-5]/.test(doctor.days) || minute(doctor.closes) - minute(doctor.opens) < 30) return [];
    for (let i = 0; ; i++) {
      for (const d of i ? [center - i * dayMs, center + i * dayMs] : [center]) {
        if (d >= first && d <= Date.parse('9999-12-31'))
          slots.push(...getAvailableSlots(doctor, new Date(d).toISOString().slice(0, 10)));
      }
      slots.sort((a, b) => distance(a) - distance(b) || a.localeCompare(b));
      if (slots.length >= n && distance(slots[n - 1]) <= i * dayMs + Math.max(0, first - target)) break;
      if (center + i * dayMs >= Date.parse('9999-12-31') && center - i * dayMs <= first) break;
    }
    return slots.slice(0, n);
  }
  return { getAvailableSlots, nearestFreeSlots };
}
module.exports = { validate, validDate, validStart, makeRules };
