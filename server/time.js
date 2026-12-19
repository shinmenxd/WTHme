// Timezone helpers. A user's day boundary follows their IANA timezone, not the
// server's local time. Existing data is preserved; new day keys use these helpers.

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const formatterCache = new Map();

export function isValidTimeZone(value) {
  if (typeof value !== 'string' || value.length < 2 || value.length > 64) return false;
  if (formatterCache.has(value)) return true;
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: value,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatter.format(new Date());
    formatterCache.set(value, formatter);
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(value) {
  return isValidTimeZone(value) ? value : null;
}

function formatterFor(timeZone) {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/** Calendar day (YYYY-MM-DD) of `date` in the given IANA timezone. */
export function dayKeyInTimeZone(date, timeZone) {
  const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const parts = formatterFor(tz).formatToParts(date);
  let year = '';
  let month = '';
  let day = '';
  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  return `${year}-${month}-${day}`;
}

/** Local calendar day, or timezone day when a timezone is given. */
export function dayKey(date = new Date(), timeZone = null) {
  if (timeZone) return dayKeyInTimeZone(date, timeZone);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Add a number of calendar days to a YYYY-MM-DD day key. */
export function shiftDayKey(day, amount) {
  const [year, month, date] = String(day).split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + amount));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(
    next.getUTCDate(),
  ).padStart(2, '0')}`;
}

/** Day of week for a day key: 0 = Sunday ... 6 = Saturday. */
export function weekdayOfDayKey(day) {
  const [year, month, date] = String(day).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay();
}

/** Monday of the week containing the given day key. */
export function weekStartKeyOfDay(day) {
  const daysSinceMonday = (weekdayOfDayKey(day) + 6) % 7;
  return shiftDayKey(day, -daysSinceMonday);
}

export function todayKey(timeZone, now = new Date()) {
  return dayKeyInTimeZone(now, timeZone || DEFAULT_TIMEZONE);
}

export function weekStartKey(now = new Date(), timeZone = null) {
  const key = timeZone ? dayKeyInTimeZone(now, timeZone) : dayKey(now);
  return weekStartKeyOfDay(key);
}
