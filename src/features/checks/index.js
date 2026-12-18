// Tries every connection once and says what is missing. Uses 2 OpenRouter requests, and 1 of Gemini if it has a key.
import { execFileSync } from 'node:child_process'
import { config, loginDbPath, voxterDbPath } from '../../core/config.js'
import { openDb } from '../../core/db.js'
import { createSettings } from '../../core/settings.js'
import { createGemini } from '../brain/gemini.js'
import { createOpenRouter } from '../brain/openrouter.js'
import { sortMessages } from '../brain/sorter.js'
import { writeItems } from '../brain/writer.js'
import { createChats } from '../chats/index.js'
import { createTasks } from '../tasks/index.js'
import { callTelegram } from '../telegram/api.js'
import { OWNER } from '../telegram/index.js'
import { createVox, voxClient } from '../vox/index.js'
import { isLinked, STOPPED } from '../whatsapp/index.js'

const db = openDb(voxterDbPath)
const settings = createSettings(db)
const ai = createOpenRouter({ key: config.openRouterKey, sorterModel: config.sorterModel, writerModels: config.writerModels })
const vox = createVox({ client: voxClient({ url: config.supabaseUrl, key: config.supabaseKey, settings }), tasks: createTasks(db), listName: config.voxListName, alexaFolderName: config.alexaFolderName })
const now = new Date()
const example = (text) => ({ text, chat_name: 'Example class', sender_name: 'Teacher', from_me: 0, sent_at: Math.floor(now / 1000), media: null, file_text: null })
const samples = [example('Submit DBMS assignment 3 by tomorrow 5 pm on the portal.'), example('haha good one')]

let failed = 0
async function check(name, test) {
  try {
    console.log(`ok    ${name}: ${await test()}`)
  } catch (error) {
    failed += 1
    console.log(`FAIL  ${name}: ${error.message}`)
  }
}
const need = (value, message) => { if (!value) throw new Error(message) }

await check('WhatsApp', async () => {
  need(!settings.get(STOPPED) && await isLinked(loginDbPath), 'not linked. Run: npm run link')
  return 'linked'
})
await check('Chats', () => {
  const count = createChats(db).pickedCount()
  need(count, 'none picked. Run: npm run chats')
  return `${count} picked`
})
await check('Telegram', async () => {
  need(config.telegramToken, 'TELEGRAM_BOT_TOKEN is empty in .env')
  const bot = await callTelegram(config.telegramToken, 'getMe')
  need(settings.get(OWNER), 'not connected to you. Run: npm run telegram')
  return `@${bot.username}`
})
await check('AI sorting', async () => {
  need(config.openRouterKey, 'OPENROUTER_API_KEY is empty in .env')
  const kept = await sortMessages(ai, samples)
  need(kept.includes(samples[0]), 'it answered, but threw away a clear assignment')
  return `works, kept ${kept.length} of 2 test messages`
})
async function tryWriting(model) {
  const items = await writeItems(model, { messages: samples, earlier: [], tasks: [], images: [], now })
  need(items?.length === 1 && items[0].dueAt && items[0].hasTime, `unexpected answer: ${JSON.stringify(items?.map(({ title, type, question }) => ({ title, type, question })))}`)
  return `works, found "${items[0].title}"`
}
await check('AI writing', async () => {
  need(config.openRouterKey, 'OPENROUTER_API_KEY is empty in .env')
  return tryWriting(ai)
})
await check('Gemini backup', async () => (config.geminiKey
  ? tryWriting(createGemini({ key: config.geminiKey, model: config.geminiModel }))
  : 'not set up (optional: GEMINI_API_KEY in .env)'))
await check('Vox', async () => {
  need(await vox.userId(), 'not signed in. Run: npm run vox')
  const items = await vox.alexaItems()
  return items ? `signed in, "${config.alexaFolderName}" folder has ${items.length} open items` : `signed in, but there is no "${config.alexaFolderName}" folder yet`
})
await check('PDF tools', () => {
  for (const tool of ['pdftotext', 'pdftoppm']) {
    try { execFileSync(tool, ['-v'], { stdio: 'ignore' }) } catch { throw new Error(`${tool} is missing. Run: sudo apt install poppler-utils`) }
  }
  return 'installed'
})

console.log(failed ? `\n${failed} to fix.` : '\nEverything works.')
db.close()
process.exit(failed ? 1 : 0)
