// Connects the bot to your own Telegram account, so it talks to nobody else.
import { randomBytes } from 'node:crypto'
import qrcode from 'qrcode-terminal'
import { config, voxterDbPath } from '../../core/config.js'
import { openDb } from '../../core/db.js'
import { createSettings } from '../../core/settings.js'
import { callTelegram } from './api.js'
import { OWNER } from './index.js'

if (!config.telegramToken) {
  console.error('TELEGRAM_BOT_TOKEN is empty in .env. Get a token from @BotFather first.')
  process.exit(1)
}
const db = openDb(voxterDbPath)
const settings = createSettings(db)

try {
  const bot = await callTelegram(config.telegramToken, 'getMe')
  // Only someone who sees this terminal knows the code.
  const code = randomBytes(12).toString('hex')
  const link = `https://t.me/${bot.username}?start=${code}`
  console.log(`Open this on your phone and press Start (valid for 10 minutes):\n\n${link}\n`)
  qrcode.generate(link, { small: true })

  const until = Date.now() + 10 * 60_000
  let offset = 0
  let owner
  while (!owner && Date.now() < until) {
    const updates = await callTelegram(config.telegramToken, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, { timeoutMs: 40_000 })
    for (const update of updates) {
      offset = update.update_id + 1
      const message = update.message
      if (message?.chat.type === 'private' && message.text === `/start ${code}`) owner = message.from.id
    }
  }
  if (!owner) throw new Error('Nobody pressed Start in time. Run it again.')
  settings.set(OWNER, owner)
  settings.set('telegram.offset', offset)
  await callTelegram(config.telegramToken, 'sendMessage', { chat_id: owner, text: 'Voxter is connected. Your alerts and reminders will come here.\n\nSend /help to see what you can ask.' })
  console.log('Connected. You should have a message on Telegram now.')
} catch (error) {
  console.error(error.code === 409 ? 'Voxter is already running and using this bot. Stop it first, then run this again.' : error.message)
  process.exitCode = 1
}
db.close()
