const { today } = require('./config');
const { validDate } = require('./rules');
const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const local = {
  itwar: 0,
  peer: 1,
  somwar: 1,
  mangal: 2,
  budh: 3,
  jumeraat: 4,
  jumerat: 4,
  jumma: 5,
  juma: 5,
  hafta: 6,
};
const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const pattern =
  /\b(?:\d{4}-\d{1,2}-\d{1,2}|(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})(?:,?\s+\d{4})?|day after tomorrow|today|aaj|aj|tomorrow|kal|parso[nm]?|yesterday|(?:next |this |aglay |agle )?(?:sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|itwar|peer|somwar|mangal|budh|jumeraat|jumerat|jumma|juma|hafta))\b/gi;
function dates(text) {
  return text.toLowerCase().match(pattern) || [];
}
function shift(date, n) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function resolveDate(input) {
  if (!input) return null;
  const token = dates(input).at(-1);
  if (!token) return null;
  if (/^\d{4}-/.test(token)) return validDate(token) ? token : null;
  if (/\d/.test(token)) {
    const [day, year] = token.match(/\d+/g);
    const month = months.findIndex((m) => token.includes(m)) + 1;
    const value = [
      year || today.slice(0, 4),
      String(month).padStart(2, '0'),
      day.padStart(2, '0'),
    ].join('-');
    return validDate(value) ? value : null;
  }
  if (/^(today|aaj|aj)$/.test(token)) return today;
  if (/^(kal|tomorrow)$/.test(token)) return shift(today, 1);
  if (/^(parso|day after)/.test(token)) return shift(today, 2);
  if (token === 'yesterday') return shift(today, -1);
  const day = token.split(' ').at(-1);
  const index = local[day] ?? days.indexOf(day.slice(0, 3));
  const offset = (index - new Date(today).getUTCDay() + 7) % 7;
  return shift(today, offset || (/^(next|agl)/.test(token) ? 7 : 0));
}
module.exports = { dates, resolveDate, shift };
