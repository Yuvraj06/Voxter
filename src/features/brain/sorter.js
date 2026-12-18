import { toDate } from '../../core/time.js'

const KINDS = {
  ignore: 'Chat, greetings, jokes, thanks, opinions, forwards, or anything that asks nothing of the student and tells them nothing they need.',
  assignment: 'Homework, a lab record, a project, a form or a fee with something to submit or finish.',
  exam: 'A test, quiz, viva, practical or exam: its date, syllabus, seating or result.',
  class_change: 'A class, lab or event that is cancelled, moved, added or changes room.',
  task: 'Someone asks the student to do something, or to be somewhere.',
  info: 'Other important information for students, like a notice, deadline, rule or useful link.',
}
const SURELY_IGNORE = 0.6
const LONG = 500

/**
 * Picks the messages worth a closer look, with one request for all of them.
 * When in doubt it keeps the message: the writer can still drop it.
 */
export async function sortMessages(ai, messages) {
  // The sorter reads only text. A photo without words must go to the writer.
  const readable = messages.filter((m) => m.text || m.file_text)
  if (!readable.length) return messages

  const state = { messages: {} }
  const questions = {}
  readable.forEach((m, i) => {
    const id = `m${i + 1}`
    state.messages[id] = {
      chat: m.chat_name,
      from: m.from_me ? 'the student' : m.sender_name ?? 'unknown',
      sent: toDate(m.sent_at).toLocaleString('en-IN'),
      text: m.text.slice(0, 1500),
      ...(m.media ? { attachment: m.file_name ?? m.media } : {}),
      ...(m.file_text ? { attachment_text: m.file_text.slice(0, 1500) } : {}),
    }
    questions[id] = { type: 'choice', instructions: `What is message ${id} to the student who reads this chat? It may be in English, Hindi or Hinglish.`, criteria: KINDS }
  })

  const answers = await ai.decide(state, questions)
  const dropped = new Set(readable.filter((m, i) => {
    if (m.text.length >= LONG) return false
    const answer = answers[`m${i + 1}`]
    if (answer?.type !== 'choice' || answer.choice !== 'ignore') return false
    return (answer.probabilities?.ignore ?? 1) >= SURELY_IGNORE
  }))
  return messages.filter((m) => !dropped.has(m))
}
