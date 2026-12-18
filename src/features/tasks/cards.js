import { dueText } from '../../core/time.js'

const LABELS = { assignment: 'Assignment', exam: 'Exam', task: 'To do', class_change: 'Class change', info: 'Notice' }

const details = (task) => [task.summary, task.chat_name && `From: ${task.chat_name}`].filter(Boolean).join('\n')
const doneRow = (id) => [['Done', `done:${id}`], ['Remove', `drop:${id}`]]
const dateRows = (id) => [
  [['Today', `today:${id}`], ['Tomorrow', `tomorrow:${id}`]],
  [['No date', `nodate:${id}`], ['Remove', `drop:${id}`]],
]

/** A Telegram message about one task. `lead` says why it is sent. */
export function taskCard(task, lead = LABELS[task.type]) {
  return { text: `${lead}: ${task.title}\nDue: ${dueText(task)}\n\n${details(task)}`, buttons: [doneRow(task.id)], taskId: task.id }
}

export function questionCard(task) {
  return {
    text: `${LABELS[task.type]}: ${task.title}\n\n${details(task)}\n\n${task.question}\nReply with a date, like "25 dec" or "friday 5pm".`,
    buttons: dateRows(task.id),
    taskId: task.id,
  }
}

export function cancelledCard(task, summary) {
  return {
    text: `This looks cancelled: ${task.title}\n\n${summary}\n\nRemove it?`,
    buttons: [[['Remove', `drop:${task.id}`], ['Keep', `keep:${task.id}`]]],
    taskId: task.id,
  }
}

export function reminderCard(task, lead) {
  return {
    text: `${lead}: ${task.title}\nDue: ${dueText(task)}${task.summary ? `\n\n${task.summary}` : ''}`,
    buttons: [[['Done', `done:${task.id}`], ['In 1 hour', `snooze:${task.id}`]]],
    taskId: task.id,
  }
}

export function updateCard(update) {
  return { text: `${LABELS[update.type]}: ${update.title}\n\n${details({ summary: update.summary, chat_name: update.chatName })}` }
}
