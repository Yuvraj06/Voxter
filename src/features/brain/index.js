import { readFile } from 'node:fs/promises'
import { inTransaction } from '../../core/db.js'
import { log } from '../../core/log.js'
import { dayKey, minutesOfDay, toDate } from '../../core/time.js'
import { pdfPicture, pdfText } from '../files/index.js'
import { cancelledCard, questionCard, taskCard, updateCard } from '../tasks/cards.js'
import { AiError } from './openrouter.js'
import { sortMessages } from './sorter.js'
import { writeItems } from './writer.js'

const MAX_MESSAGES = 40
const MAX_IMAGES = 4
const MAX_TEXT = 30_000
const MAX_ATTEMPTS = 3
const FILE_WAIT = 3 * 60
const URGENT_WAIT = 60
const NIGHT_START = 23 * 60
const NIGHT_END = 5 * 60 + 45
/** Words that should not wait for the next batch. */
const URGENT = /\b(cancell?ed|cancel|postponed?|preponed?|resched\w*|shifted|no class|no lecture|class off|class nahi|urgent\w*|asap|immediately|room change\w*|venue change\w*)\b/i

const isPdf = (m) => m.media === 'document' && m.file_path?.endsWith('.pdf')
const needsPicture = (m) => Boolean(m.file_path) && (m.media === 'photo' || (isPdf(m) && !m.file_text))
const isNight = (now) => minutesOfDay(now) >= NIGHT_START || minutesOfDay(now) < NIGHT_END

/**
 * Reads waiting messages in batches, and turns them into tasks, updates and alerts.
 * `ai` is OpenRouter, `backup` is Gemini. Either may be missing. Gemini is used when OpenRouter is out of requests or fails.
 */
export function createBrain({ db, settings, messages, tasks, updates, telegram, ai, dailyRequests, backup = null, backupRequests = 0, batchMinutes, onChange }) {
  const reserve = Math.min(10, Math.floor(dailyRequests / 5))
  // OpenRouter counts free requests per UTC day.
  const usageKey = () => `ai.used.${new Date().toISOString().slice(0, 10)}`
  const used = () => Number(settings.get(usageKey()) ?? 0)
  const counted = {
    decide: (...args) => { settings.set(usageKey(), used() + 1); return ai.decide(...args) },
    write: (...args) => { settings.set(usageKey(), used() + 1); return ai.write(...args) },
  }
  // Google counts per day in California.
  const backupKey = () => `gemini.used.${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })}`
  const backupUsed = () => Number(settings.get(backupKey()) ?? 0)
  const countedBackup = backup && { write: (...args) => { settings.set(backupKey(), backupUsed() + 1); return backup.write(...args) } }
  const mainLeft = (limit = dailyRequests) => Boolean(ai) && used() + 2 <= limit
  const backupLeft = () => Boolean(backup) && backupUsed() < backupRequests
  let failures = 0
  let pauseUntil = 0
  let lastProblem = null

  /** The next messages to read, small enough for one request. */
  async function nextBatch(nowSeconds) {
    const batch = []
    let images = 0
    let length = 0
    for (const m of messages.waiting(MAX_MESSAGES)) {
      const fileComing = (m.media === 'photo' || m.media === 'document') && !m.file_path && nowSeconds - m.saved_at < FILE_WAIT
      if (fileComing) continue
      if (isPdf(m) && m.file_text === null) {
        m.file_text = await pdfText(m.file_path)
        messages.setFileText(m.row, m.file_text)
      }
      const size = m.text.length + (m.file_text?.length ?? 0)
      if (batch.length && (images + needsPicture(m) > MAX_IMAGES || length + size > MAX_TEXT)) break
      images += needsPicture(m)
      length += size
      batch.push(m)
    }
    return batch
  }

  async function loadImages(list) {
    const images = []
    for (const m of list.filter(needsPicture)) {
      const data = isPdf(m) ? await pdfPicture(m.file_path) : await readFile(m.file_path).catch(() => undefined)
      const type = m.file_path.endsWith('.png') ? 'png' : 'jpeg'
      if (data) images.push({ message: m, url: `data:image/${type};base64,${data.toString('base64')}` })
    }
    return images
  }

  function apply(items, batch, now) {
    const silent = isNight(now)
    const tell = (card) => telegram.queue({ ...card, silent })
    inTransaction(db, () => {
      for (const item of items) {
        const chatName = item.message.chat_name
        const due = { dueAt: item.dueAt, hasTime: item.hasTime }
        if (item.task) {
          const current = tasks.get(item.task.id)
          if (!current || current.status === 'done' || current.status === 'dropped' || item.change === 'repeat') continue
          if (item.change === 'cancelled') tell(cancelledCard(current, item.summary))
          else if (item.question) tell(questionCard(tasks.ask(current.id, item.question)))
          else if (item.dueAt && (item.dueAt !== current.due_at || current.status === 'asking')) tell(taskCard(tasks.setDue(current.id, due), 'New date'))
          continue
        }
        if (item.type === 'class_change' || item.type === 'info') {
          const update = { type: item.type, title: item.title, summary: item.summary, chatName, day: item.dueAt ? dayKey(toDate(item.dueAt)) : null }
          updates.add(update)
          tell(updateCard(update))
          continue
        }
        if (tasks.findSame(item.title, item.dueAt)) continue
        const task = tasks.add({ ...item, chatName })
        tell(task.question ? questionCard(task) : taskCard(task))
      }
      messages.markProcessed(batch)
    })
  }

  async function write(model, list, now) {
    const chats = [...new Set(list.map((m) => m.chat_id))]
    const earlier = chats.flatMap((id) => messages.before(id, list.find((m) => m.chat_id === id).sent_at, 5))
    const items = await writeItems(model, { messages: list, earlier, tasks: tasks.active().slice(0, 40), images: await loadImages(list), now })
    if (!items) throw new AiError('The model did not answer in the right shape.', { retry: false })
    return items
  }

  /** `mainLimit` is how many OpenRouter requests may be used up today for this batch. */
  async function readBatch(batch, now, mainLimit) {
    // Voice notes, videos and files that never arrived have nothing to read.
    const readable = batch.filter((m) => m.text || m.file_text || m.file_name || needsPicture(m))
    if (!readable.length) return []
    if (!mainLeft(mainLimit)) return write(countedBackup, readable, now)

    let kept = readable
    try {
      try {
        kept = await sortMessages(counted, readable)
      } catch (error) {
        // If only the sorter is in trouble, the writer can still do the whole job.
        log('Sorting failed, reading everything instead:', error.message)
      }
      return kept.length ? await write(counted, kept, now) : []
    } catch (error) {
      if (!backupLeft()) throw error
      log('OpenRouter failed, using Gemini:', error.message)
      try {
        return await write(countedBackup, kept, now)
      } catch (second) {
        // Only when both say the messages are the problem, they count as unreadable.
        throw new AiError(`${error.message} Backup: ${second.message}`, { retry: Boolean(error.retry || second.retry) })
      }
    }
  }

  /** Sends an urgent looking message as it is, once, when the AI cannot read it now. */
  function passOn(urgent) {
    for (const m of urgent) {
      if (!settings.firstTime(`raw:${m.chat_id}:${m.id}`)) continue
      telegram.queue({ text: `Might be urgent (not read by the AI yet)\n\n${m.text.slice(0, 600)}\n\nFrom: ${m.chat_name}` })
    }
  }

  /** Reads one batch. Says how many messages and things, or null when there was nothing to read or it failed. */
  async function readOnce(now, urgent = [], mainLimit = dailyRequests) {
    const batch = await nextBatch(Math.floor(now.getTime() / 1000))
    if (!batch.length) return null
    try {
      const items = await readBatch(batch, now, mainLimit)
      apply(items, batch, now)
      failures = 0
      pauseUntil = 0
      lastProblem = null
      log(`Read ${batch.length} messages, found ${items.length} things.`)
      if (items.length) onChange()
      return { messages: batch.length, things: items.length }
    } catch (error) {
      lastProblem = error.message
      failures += 1
      pauseUntil = now.getTime() + Math.min(60, 5 * 2 ** (failures - 1)) * 60_000
      log('Could not read the messages:', error.message)
      passOn(urgent)
      if (error instanceof AiError && error.retry) return null
      messages.countAttempt(batch)
      const givenUp = batch.filter((m) => m.attempts + 1 >= MAX_ATTEMPTS)
      if (givenUp.length) {
        messages.markProcessed(givenUp)
        const names = [...new Set(givenUp.map((m) => m.chat_name))].join(', ')
        telegram.queue({ text: `I could not read ${givenUp.length} messages from ${names}. Please check them in WhatsApp.` })
      }
      return null
    }
  }

  async function tick(now) {
    const seconds = Math.floor(now.getTime() / 1000)
    const waiting = messages.waiting(MAX_MESSAGES)
    if (!waiting.length) return false
    const urgent = waiting.filter((m) => !m.from_me && URGENT.test(m.text) && seconds - m.saved_at >= URGENT_WAIT)
    const oldest = Math.min(...waiting.map((m) => m.saved_at))
    const due = !isNight(now) && (waiting.length >= MAX_MESSAGES || seconds - oldest >= batchMinutes * 60)
    if (!urgent.length && !due) return false

    const allowed = dailyRequests - (urgent.length ? 0 : reserve)
    const outOfRequests = !mainLeft(allowed) && !backupLeft()
    if (now.getTime() < pauseUntil || outOfRequests) {
      passOn(urgent)
      if (outOfRequests && settings.firstTime(`limit:${usageKey()}:${urgent.length > 0}`)) log('Free AI requests are used up for now. Messages wait for the next day (5:30 am in India).')
      return false
    }
    return Boolean(await readOnce(now, urgent, allowed))
  }

  const usageText = () => `AI requests today: ${[
    ai && `${used()} of ${dailyRequests}`,
    backup && `Gemini backup ${backupUsed()} of ${backupRequests}`,
  ].filter(Boolean).join(', ')}.`

  async function readNow(now) {
    const total = { messages: 0, things: 0 }
    let problem = null
    // Each round needs up to 2 requests. Stops at the daily limit, when nothing is left, or on the first failure.
    while (messages.waiting(1).length) {
      if (!mainLeft() && !backupLeft()) { problem = 'The AI requests for today are used up.'; break }
      const read = await readOnce(now())
      if (!read) { problem = lastProblem; break }
      total.messages += read.messages
      total.things += read.things
    }
    const left = messages.countWaiting()
    return [
      total.messages ? `Read ${total.messages} messages, found ${total.things} things.` : left ? 'Nothing was read.' : 'No new messages to read.',
      problem && `Problem: ${problem}`,
      left > 0 && `${left} still waiting${problem ? '' : ' for a photo or file to download. Try again in a minute'}.`,
      usageText(),
    ].filter(Boolean).join('\n')
  }

  // The timer and a manual sync must never read the same messages at once.
  let queue = Promise.resolve()
  const inTurn = (work) => {
    const run = queue.then(work)
    queue = run.catch(() => {})
    return run
  }

  return {
    status: () => `${usageText()}${lastProblem ? `\nLast AI problem: ${lastProblem}` : ''}`,
    /** Called often. Reads only when a batch is due. */
    tick: (now = new Date()) => inTurn(() => tick(now)),
    /** Reads everything waiting, whatever the time. Returns a line about the result. */
    readNow: (now = () => new Date()) => inTurn(() => readNow(now)),
  }
}
