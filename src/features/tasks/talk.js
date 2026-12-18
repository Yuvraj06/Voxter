import { addDays, dueText, makeDue, parseWhen, toDate, toSeconds } from '../../core/time.js'

const HELP = `What you can send:
/tasks - everything still to do
/today - your morning brief, as it is now
/status - is everything working
/sync - read new WhatsApp messages now, without waiting for the next batch

To give a task a date, reply to its message with something like "25 dec" or "friday 5pm".`

const endOfDay = (date) => makeDue(date.getFullYear(), date.getMonth() + 1, date.getDate())

/** What the bot does with your taps and texts. `onChange` runs after a task changed. */
export function createTalk({ tasks, todayText, statusText, startSync, onChange }) {
  function answerDate(task, due) {
    const updated = tasks.setDue(task.id, due)
    onChange()
    return `Saved: ${updated.title}\nDue: ${dueText(updated)}`
  }

  return {
    async onButton(data) {
      const [action, id] = (data ?? '').split(':')
      const task = id && tasks.get(id)
      if (!task) return 'This task is gone.'
      if (action === 'keep') return 'Kept.'
      if (task.status === 'done' || task.status === 'dropped') return task.status === 'done' ? 'Already done.' : 'Already removed.'

      const now = new Date()
      if (action === 'done') tasks.finish(id)
      else if (action === 'drop') tasks.drop(id)
      else if (action === 'snooze') {
        if (task.status !== 'open') return 'Give it a date first.'
        tasks.snooze(id, toSeconds(now) + 3600)
        return 'I will remind you in 1 hour.'
      } else if (action === 'today') return answerDate(task, endOfDay(now))
      else if (action === 'tomorrow') return answerDate(task, endOfDay(addDays(now, 1)))
      else if (action === 'nodate') return answerDate(task, null)
      else return 'This button no longer works.'
      onChange()
      return action === 'done' ? 'Done.' : 'Removed.'
    },

    async onText(text, repliedTaskId) {
      const command = text.trim().toLowerCase().split(/[\s@]/)[0]
      if (command === '/tasks') {
        const list = tasks.active()
        return { text: list.length ? list.map((t) => `${t.title}\n  ${t.status === 'asking' ? 'Waiting for your answer' : dueText(t)}`).join('\n') : 'Nothing to do right now.' }
      }
      if (command === '/today') return { text: await todayText() }
      if (command === '/status') return { text: statusText() }
      if (command === '/sync') return { text: startSync() }
      if (command.startsWith('/')) return { text: HELP }

      const task = repliedTaskId ? tasks.get(repliedTaskId) : tasks.lastQuestion()
      if (!task) return { text: repliedTaskId ? 'That message has no task I can change.' : HELP }
      if (task.status === 'done' || task.status === 'dropped') return { text: 'That task is already closed.' }
      const due = parseWhen(text)
      if (!due) return { text: `I could not read that date for "${task.title}". Try "25 dec", "tomorrow" or "friday 5pm".`, taskId: task.id }
      if (toDate(due.dueAt) < new Date()) return { text: 'That time has already passed. Send a later one.', taskId: task.id }
      return { text: answerDate(task, due), taskId: task.id }
    },
  }
}
