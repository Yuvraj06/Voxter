import { addDays, clockMinutes, dayKey, dueText, minutesOfDay, toDate, toSeconds } from '../../core/time.js'
import { reminderCard } from '../tasks/cards.js'

const TOO_LATE = 20 * 60
const MAX_BUTTONS = 8

/** The message for the morning: due today, due tomorrow, missed yesterday, and class changes. Null if there is nothing. */
export function morningMessage({ tasks, updates, now }) {
  const on = (day) => tasks.filter((t) => t.due_at && dayKey(toDate(t.due_at)) === dayKey(day))
  const line = (t) => `- ${t.title}${t.has_time ? ` (${dueText(t, now).split(', ').at(-1)})` : ''}`
  const today = on(now)
  const tomorrow = on(addDays(now, 1))
  const missed = on(addDays(now, -1))
  const parts = [
    today.length && `Due today:\n${today.map(line).join('\n')}`,
    tomorrow.length && `Due tomorrow:\n${tomorrow.map(line).join('\n')}`,
    missed.length && `Was due yesterday:\n${missed.map(line).join('\n')}`,
    updates.length && `Also today:\n${updates.map((u) => `- ${u.title}`).join('\n')}`,
  ].filter(Boolean)
  if (!parts.length) return null
  const buttons = [...today, ...tomorrow, ...missed].slice(0, MAX_BUTTONS).map((t) => [[`Done: ${t.title.slice(0, 40)}`, `done:${t.id}`]])
  return { text: `Good morning.\n\n${parts.join('\n\n')}`, buttons }
}

export function createReminders({ settings, tasks, updates, telegram, morning }) {
  return {
    tick(now = new Date()) {
      const seconds = toSeconds(now)
      const minute = minutesOfDay(now)
      // Also sent late, if the laptop was off at 7:30.
      if (minute >= clockMinutes(morning) && minute < Math.max(TOO_LATE, clockMinutes(morning) + 60) && settings.firstTime(`morning:${dayKey(now)}`)) {
        const message = morningMessage({ tasks: tasks.open(), updates: updates.forDay(dayKey(now)), now })
        if (message) telegram.queue(message)
      }
      for (const task of tasks.open()) {
        if (task.snoozed_until && task.snoozed_until <= seconds) {
          tasks.snooze(task.id, null)
          telegram.queue(reminderCard(task, 'Reminder'))
          continue
        }
        // One hour before, if there is a time. Not for a task that only just came in: you got its alert.
        const start = task.due_at - 3600
        if (task.has_time && seconds >= start && seconds < task.due_at && task.created_at < start && settings.firstTime(`hour:${task.id}:${task.due_at}`)) {
          telegram.queue(reminderCard(task, 'Coming up'))
        }
      }
    },
  }
}
