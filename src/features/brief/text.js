import { addDays, dayKey, dueText, toDate } from '../../core/time.js'

const MAX = 4400

/** Makes text pleasant to hear: no links, no symbols. */
export const spoken = (text) => text
  .replace(/https?:\/\/\S+/g, '')
  .replace(/[*_~`#|<>\[\]{}]/g, ' ')
  .replace(/&/g, ' and ')
  .replace(/\p{Extended_Pictographic}/gu, '')
  .replace(/\s+/g, ' ')
  .trim()

const sentence = (text) => { const t = spoken(text); return !t || /[.!?]$/.test(t) ? t : `${t}.` }

/** The whole morning brief, as sentences. `alexaItems` is null when that folder is missing. */
export function briefText({ tasks, alexaItems, updates, now }) {
  const on = (list, day) => list.filter((t) => t.due_at && dayKey(toDate(t.due_at)) === dayKey(day))
  const name = (t) => `${spoken(t.title)}${t.has_time ? `, at ${dueText(t, now).split(', ').at(-1)}` : ''}`
  const list = (items) => items.map((t) => sentence(name(t))).join(' ')

  const today = on(tasks, now)
  const tomorrow = on(tasks, addDays(now, 1))
  const missed = on(tasks, addDays(now, -1))
  const parts = [`Good morning. It is ${now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}.`]
  if (today.length) parts.push(`Due today: ${list(today)}`)
  if (missed.length) parts.push(`Due yesterday and still open: ${list(missed)}`)
  if (tomorrow.length) parts.push(`Due tomorrow: ${list(tomorrow)}`)
  if (!today.length && !tomorrow.length) parts.push('Nothing from WhatsApp is due today or tomorrow.')
  if (alexaItems?.length) parts.push(`On your Alexa list: ${alexaItems.map((t) => sentence(t.title)).join(' ')}`)
  if (updates.length) parts.push(`News from WhatsApp. ${updates.map((u) => `${sentence(u.title)} ${sentence(u.summary)}`).join(' ')}`)

  // Cut at a sentence, so Alexa does not stop in the middle of a word.
  const text = parts.join(' ')
  if (text.length <= MAX) return text
  return `${text.slice(0, text.lastIndexOf('. ', MAX) + 1)} There is more in Telegram.`
}
