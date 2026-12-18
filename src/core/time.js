// Times are Unix seconds in the local time zone set in config.js.

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const pad = (n) => String(n).padStart(2, '0')

export const toSeconds = (date) => Math.floor(date.getTime() / 1000)
export const toDate = (seconds) => new Date(seconds * 1000)
/** "2026-12-18" */
export const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
export const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
export const minutesOfDay = (date) => date.getHours() * 60 + date.getMinutes()
export const clockMinutes = (text) => { const [h, m] = text.split(':').map(Number); return h * 60 + m }

const timeText = (date) => date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })

/** "Today, 5:00 pm" or "Fri, 25 Dec". */
export function dueText(task, now = new Date()) {
  if (!task.due_at) return 'No date'
  const due = toDate(task.due_at)
  const names = { [dayKey(now)]: 'Today', [dayKey(addDays(now, 1))]: 'Tomorrow', [dayKey(addDays(now, -1))]: 'Yesterday' }
  const day = names[dayKey(due)] ?? due.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  return task.has_time ? `${day}, ${timeText(due)}` : day
}

/** Builds a due date. Without a time it is the end of that day. Undefined if the day does not exist. */
export function makeDue(year, month, day, time) {
  const date = new Date(year, month - 1, day, time?.hour ?? 23, time?.minute ?? 59)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined
  return { dueAt: toSeconds(date), hasTime: Boolean(time) }
}

export function parseClock(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text ?? '')
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined
  return { hour: Number(m[1]), minute: Number(m[2]) }
}

/** Understands what a person types as an answer: "tomorrow 5pm", "friday", "25 dec", "25/12 17:30". */
export function parseWhen(input, now = new Date()) {
  let text = ` ${input.toLowerCase().replace(/[,.]/g, ' ')} `
  let time
  const take = (pattern) => {
    const match = pattern.exec(text)
    if (match) text = text.replace(match[0], ' ')
    return match
  }

  const twelve = take(/\s(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s/)
  const full = !twelve && take(/\s(?:at\s+)?(\d{1,2}):(\d{2})\s/)
  if (twelve) {
    const hour = Number(twelve[1])
    if (hour < 1 || hour > 12 || Number(twelve[2] ?? 0) > 59) return undefined
    time = { hour: (hour % 12) + (twelve[3] === 'pm' ? 12 : 0), minute: Number(twelve[2] ?? 0) }
  } else if (full) {
    time = parseClock(`${full[1]}:${full[2]}`)
    if (!time) return undefined
  }

  const on = (date) => makeDue(date.getFullYear(), date.getMonth() + 1, date.getDate(), time)
  /** Without a year it means the next time that date comes around. */
  const dated = (day, month, year) => {
    if (year) return makeDue(year < 100 ? 2000 + year : year, month, day, time)
    const due = makeDue(now.getFullYear(), month, day, time)
    if (due && dayKey(toDate(due.dueAt)) < dayKey(now)) return makeDue(now.getFullYear() + 1, month, day, time)
    return due
  }
  const done = (due) => (/[a-z0-9]/.test(text.replace(/\b(on|by|at|the|due|next|this)\b/g, '')) ? undefined : due)

  if (take(/\s(day after tomorrow)\s/)) return done(on(addDays(now, 2)))
  if (take(/\s(tomorrow|tmrw|tmr|kal)\s/)) return done(on(addDays(now, 1)))
  if (take(/\s(today|aaj|tonight)\s/)) return done(on(now))

  const numeric = take(/\s(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?\s/)
  if (numeric) return done(dated(Number(numeric[1]), Number(numeric[2]), Number(numeric[3] ?? 0)))

  const monthName = `(${MONTHS.join('|')})[a-z]*`
  const dayFirst = take(new RegExp(`\\s(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthName}(?:\\s+(\\d{4}))?\\s`))
  if (dayFirst) return done(dated(Number(dayFirst[1]), MONTHS.indexOf(dayFirst[2]) + 1, Number(dayFirst[3] ?? 0)))
  const monthFirst = take(new RegExp(`\\s${monthName}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+(\\d{4}))?\\s`))
  if (monthFirst) return done(dated(Number(monthFirst[2]), MONTHS.indexOf(monthFirst[1]) + 1, Number(monthFirst[3] ?? 0)))

  const weekday = take(/\s(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|nesday|rsday|urday|s|r|rs)?\s/)
  if (weekday) {
    const target = WEEKDAYS.findIndex((d) => d.startsWith(weekday[1]))
    return done(on(addDays(now, (target - now.getDay() + 7) % 7 || 7)))
  }

  // Only a time: today, or tomorrow if that has passed.
  if (time) {
    const today = on(now)
    return done(today.dueAt > toSeconds(now) ? today : on(addDays(now, 1)))
  }
  return undefined
}
