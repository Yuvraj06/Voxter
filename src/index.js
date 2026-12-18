import { rm } from 'node:fs/promises'
import { config, loginDbPath, mediaDir, voxterDbPath } from './core/config.js'
import { openDb } from './core/db.js'
import { log } from './core/log.js'
import { every } from './core/loop.js'
import { createSettings } from './core/settings.js'
import { dayKey } from './core/time.js'
import { createBrain } from './features/brain/index.js'
import { createGemini } from './features/brain/gemini.js'
import { createOpenRouter } from './features/brain/openrouter.js'
import { answerRequest, WANTED } from './features/brain/request.js'
import { createBrief } from './features/brief/index.js'
import { createChats } from './features/chats/index.js'
import { createMessages } from './features/messages/index.js'
import { createReminders } from './features/reminders/index.js'
import { createTalk } from './features/tasks/talk.js'
import { createTasks } from './features/tasks/index.js'
import { createTelegram } from './features/telegram/index.js'
import { createWatch } from './features/telegram/watch.js'
import { createUpdates } from './features/updates/index.js'
import { createVox, voxClient } from './features/vox/index.js'
import { startWhatsApp } from './features/whatsapp/index.js'

const SECOND = 1000
const MINUTE = 60 * SECOND
const DAY = 24 * 3600
const KEEP_MESSAGES = 60 * DAY
const KEEP_FILES = 7 * DAY

const db = openDb(voxterDbPath)
const settings = createSettings(db)
const chats = createChats(db)
const messages = createMessages(db)
const tasks = createTasks(db)
const updates = createUpdates(db)
const telegram = createTelegram({ db, settings, token: config.telegramToken })
const vox = createVox({
  client: voxClient({ url: config.supabaseUrl, key: config.supabaseKey, settings }),
  tasks, listName: config.voxListName, alexaFolderName: config.alexaFolderName,
})
const brief = createBrief({ settings, tasks, updates, vox, site: config.voxSite })

let voxProblem = null
let syncing = null
/** One sync at a time. A change during a sync is picked up by the next one. */
function syncVox() {
  syncing ??= (async () => {
    try {
      const signedIn = await vox.sync()
      voxProblem = signedIn ? null : 'not signed in, run "npm run vox"'
      if (!signedIn && tasks.toPush().length && settings.firstTime(`vox-login:${dayKey(new Date())}`)) {
        telegram.queue({ text: 'I am not signed in to Vox, so new tasks wait here. On the laptop, run "npm run vox".' })
      }
    } catch (error) {
      if (voxProblem !== error.message) log('Vox sync failed, will try again:', error.message)
      voxProblem = error.message
    }
  })().finally(() => { syncing = null })
  return syncing
}
const deliver = () => telegram.flush().catch((error) => log('Telegram is not reachable, messages wait:', error.message))
const onChange = () => { syncVox(); deliver() }

const brain = (config.openRouterKey || config.geminiKey) && createBrain({
  db, settings, messages, tasks, updates, telegram, onChange,
  ai: config.openRouterKey ? createOpenRouter({ key: config.openRouterKey, sorterModel: config.sorterModel, writerModels: config.writerModels }) : null,
  backup: config.geminiKey ? createGemini({ key: config.geminiKey, model: config.geminiModel }) : null,
  dailyRequests: config.dailyRequests, backupRequests: config.geminiRequests, batchMinutes: config.batchMinutes,
})
const reminders = createReminders({ settings, tasks, updates, telegram, morning: config.morning })

const whatsapp = await startWhatsApp({
  loginDbPath, mediaDir, settings, chats, messages,
  onStopped: (reason) => {
    log(reason)
    // Once a day per reason, so restarts do not repeat it.
    if (settings.firstTime(`stopped:${dayKey(new Date())}:${reason}`)) telegram.queue({ text: `WhatsApp reading has stopped.\n\n${reason}\n\nReminders keep working.` })
  },
})
const statusText = () => [
  `WhatsApp: ${whatsapp.status.connected ? 'connected' : whatsapp.status.stopped ?? 'reconnecting'}`,
  `Chats picked: ${chats.pickedCount()}`,
  `Vox: ${voxProblem ?? 'connected'}`,
  brain ? brain.status() : 'AI: no key in .env',
  `Alexa brief: ${config.alexaBrief ? 'on' : 'off'}`,
].join('\n')
/** Answers at once and sends the result later, so buttons keep working while the AI reads. */
function startSync() {
  if (!brain) return 'There is no AI key in .env, so I cannot read messages.'
  const count = messages.countWaiting()
  if (!count) return 'No new messages to read.'
  brain.readNow()
    .catch((error) => `Sync failed: ${error.message}`)
    .then((text) => { telegram.queue({ text }); deliver() })
  return `Reading ${count} messages now. This can take a minute or two.`
}
const talk = createTalk({ tasks, todayText: () => brief.text(), statusText, startSync, onChange })
const watch = createWatch({ telegram, status: () => whatsapp.status })

if (!telegram.paired()) log('Telegram is not connected yet. Run "npm run telegram", then start again.')

const loops = [
  every(2 * SECOND, 'Reading Telegram', () => telegram.poll(talk)),
  every(15 * SECOND, 'Sending to Telegram', () => telegram.flush()),
  every(2 * MINUTE, 'Vox sync', syncVox),
  every(30 * SECOND, 'Reminders', () => reminders.tick()),
  every(MINUTE, 'Connection check', () => watch()),
  every(6 * 60 * MINUTE, 'Cleaning up', async () => {
    const now = Math.floor(Date.now() / 1000)
    for (const file of messages.forgetOld(now - KEEP_MESSAGES, now - KEEP_FILES)) await rm(file, { force: true })
    tasks.forgetOld(now - KEEP_MESSAGES)
    updates.forgetOld(now - KEEP_MESSAGES)
    telegram.forgetOld(now - KEEP_MESSAGES)
    settings.forgetOldMarks((now - KEEP_MESSAGES) * 1000)
  }),
]
if (brain) {
  settings.remove(WANTED)
  loops.push(every(20 * SECOND, 'Reading messages', () => brain.tick()))
  loops.push(every(SECOND, 'Manual sync', () => answerRequest(settings, brain)))
}
else log('There is no AI key in .env, so messages are only saved for now.')
if (config.alexaBrief) loops.push(every(10 * MINUTE, 'Alexa brief', () => brief.publish()))

let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  // A slow AI answer must not hold up a shutdown. Its messages are simply read again next time.
  setTimeout(() => process.exit(0), 15 * SECOND).unref()
  telegram.stop()
  await whatsapp.stop().catch((error) => log('WhatsApp did not close cleanly:', error.message))
  await Promise.all(loops.map((end) => end()))
  await syncing
  db.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
