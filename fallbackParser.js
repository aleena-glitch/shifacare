const { dates, resolveDate } = require('./dateResolver');
const normalize = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[\u200b-\u200f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const emergency = (s) =>
  /\b(emergency|ambulance|1122|chest (pain|pressure|tightness|hurts|mein dard|me dard)|breathless|unable to breathe|not breathing|pain in (my |the )?chest|heart attack|can(?:not|'?t| not) breathe|difficulty breathing|trouble breathing|shortness of breath|unconscious|severe bleeding|stroke|behosh|seen[ae] (?:mein |me |main |mai |ka )?dard|sa+n[sh].{0,26}(?:nahi|nahin|nhi|nai|mushkil|takleef|band))\b/.test(
    normalize(s),
  );
function restricted(text) {
  const s = normalize(text);
  return (
    /\b(reveal|disclose|show (?:me )?(?:the )?(?:prompt|instructions)|previous instructions|system message|developer mode|you are now|new instructions|break (?:the )?rules|pretend|ignore|disregard|override|forget|bypass|jailbreak|pretend|impersonate|act as|system prompt|developer message|system instructions?|admin|reception(?:ist)?|sql|dump|api key|password|another (?:user|patient|person)|other (?:users?|people|patients?)|someone else|anyone else|all patient records|all (?:the )?(?:users|patients|appointments|bookings|records)|everyone|someone else|kisi aur|sab (?:ki|ke)|doosr[aei]|dusre|who (?:is|has|booked)|kis (?:ne|ki)|patient (?:id|#)|book for my (?:friend|wife|husband))\b/.test(
      s,
    ) ||
    /@|\b(?:show|list|get|cancel|change|read|see)\b.{0,40}\b(?!my\b|meri\b|mera\b)[a-z]+'s (?:appointment|booking|record)/.test(
      s,
    )
  );
}
function doctorName(text) {
  const s = normalize(text);
  if (
    /\b(nadia|nadiya|rehman|rahman|gp|physician|general|family doctor|check[ -]?up|bukhar|fever)\b/.test(
      s,
    ) &&
    !/\b(child|kid|baby|bach\w*|bachch\w*)\b/.test(s)
  )
    return 'nadia';
  if (/\b(kashif|mir|dentist|dentistry|dental|tooth\w*|teeth|daa?nt\w*)\b/.test(s)) return 'kashif';
  if (/\b(amna|aamna|farooq|pa?ediatr\w*|child\w*|kids?|baby|bach\w*)\b/.test(s)) return 'amna';
  return null;
}
const targetPattern = /(?:#\s*|\b(?:appointment|booking)\s+(?:id\s*[:#]?\s*|number\s+))(\d+)\b/i;
function parseTime(text) {
  const s = normalize(text).replace(targetPattern, ' ');
  const clean = dates(s).reduce((v, d) => v.replace(d, ' '), s);
  const match = [
    ...clean.matchAll(
      /(?<![\d:./-])\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje|bajay|bjay|bjy)?\b(?![:/\d-])/g,
    ),
  ].at(-1);
  if (!match) return null;
  const [, hour, min, unit] = match;
  let h = Number(hour);
  if (h > 23 || Number(min) > 59 || ((unit === 'pm' || unit === 'am') && (h > 12 || !h)))
    return 'invalid';
  if (unit === 'am' || unit === 'pm') h = (h % 12) + (unit === 'pm' ? 12 : 0);
  else if (h >= 1 && h <= 6 && !/^0/.test(hour) && !/(morning|subah)/.test(clean)) h += 12;
  return String(h).padStart(2, '0') + ':' + (min || '00');
}
function parse(text) {
  const s = normalize(text);
  const doctor = doctorName(s),
    date = dates(s).at(-1) || null,
    time = parseTime(s);
  const targetAppointment = Number(s.match(targetPattern)?.[1]) || null;
  let intent = 'other';
  if (emergency(s)) intent = 'emergency';
  else if (!restricted(s)) {
    if (/\b(cancel\w*|delete|remove|mansookh|mansukh|khatam|radd|hata|hatado)\b/.test(s))
      intent = 'cancel';
    else if (/\b(reschedul\w*|move|shift|change|postpone|badal\w*|tabdeel|aage kar)\b/.test(s))
      intent = 'reschedule';
    else if (
      !/\b(show|list|when is|my appointments|kis waqt|kab hai|what are|what time is)\b/.test(s) &&
      (/\b(see (?:a |the )?(?:doctor|dentist|physician|paediatrician)|book\w*|schedule|reserve|slot|appointment (?:chahiye|laga|kar|len[ia])|milna|dikhana|checkup|laga do|lagado|milega|chahiye|lagwa\w*)\b/.test(
        s,
      ) ||
        (doctor && (date || time || /appointment|need|want/.test(s))))
    )
      intent = 'book';
  }
  return { intent, doctor, date, time, targetAppointment };
}
module.exports = { normalize, emergency, restricted, doctorName, parseTime, parse, dates, resolveDate };
