process.env.TZ = 'Asia/Kolkata'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dueText, makeDue, parseWhen, toDate } from '../src/core/time.js'

// Friday, 18 December 2026, 14:00
const now = new Date(2026, 11, 18, 14, 0)
const read = (text) => {
  const due = parseWhen(text, now)
  if (!due) return undefined
  const d = toDate(due.dueAt)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}${due.hasTime ? ` ${p(d.getHours())}:${p(d.getMinutes())}` : ''}`
}

test('reads the dates people type', () => {
  const cases = {
    'today': '2026-12-18', 'Tomorrow 5pm': '2026-12-19 17:00', 'kal': '2026-12-19', 'day after tomorrow': '2026-12-20',
    'friday': '2026-12-25', 'on monday at 9:30 am': '2026-12-21 09:30', 'weds': '2026-12-23', 'wed': '2026-12-23', 'thursday': '2026-12-24', 'tues': '2026-12-22',
    '25 dec': '2026-12-25', 'Dec 25, 5:30 pm': '2026-12-25 17:30', '25th December 2027': '2027-12-25', '3 jan': '2027-01-03',
    '25/12': '2026-12-25', '25/12/26 17:30': '2026-12-25 17:30', '31/02': undefined, '12 am tomorrow': '2026-12-19 00:00',
    '5pm': '2026-12-18 17:00', '9 am': '2026-12-19 09:00', '13pm': undefined, '25:00': undefined,
    'hello': undefined, 'ok tomorrow maybe': undefined, '': undefined, 'monkey': undefined, 'sunny': undefined,
  }
  for (const [text, expected] of Object.entries(cases)) assert.equal(read(text), expected, text)
})

test('shows due dates in words', () => {
  const show = (...args) => { const d = makeDue(...args); return dueText({ due_at: d.dueAt, has_time: d.hasTime }, now) }
  assert.equal(show(2026, 12, 18), 'Today')
  assert.match(show(2026, 12, 19, { hour: 17, minute: 0 }), /^Tomorrow, 5:00 pm$/i)
  assert.match(show(2026, 12, 25), /Fri/)
  assert.equal(dueText({ due_at: null }), 'No date')
  assert.equal(makeDue(2026, 2, 30), undefined)
})
