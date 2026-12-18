// Links this laptop to WhatsApp with a QR code, loads the group list, then exits.
import { rmSync } from 'node:fs'
import { loginDbPath, mediaDir, voxterDbPath } from '../../core/config.js'
import { openDb } from '../../core/db.js'
import { createSettings } from '../../core/settings.js'
import { createChats } from '../chats/index.js'
import { createMessages } from '../messages/index.js'
import { isLinked, startWhatsApp, STOPPED } from './index.js'

/** WhatsApp sends its first data right after linking. Leaving at once would cut that off. */
const FIRST_SYNC = 45_000

const db = openDb(voxterDbPath)
const settings = createSettings(db)
const stoppedWith = Number(settings.get(STOPPED))

if (stoppedWith === 401) {
  // That login is dead. A new one needs a clean start. Saved messages and tasks are elsewhere and stay.
  for (const end of ['', '-wal', '-shm']) rmSync(loginDbPath + end, { force: true })
}
if (!stoppedWith && await isLinked(loginDbPath)) {
  console.log('WhatsApp is already linked. Nothing to do.')
  process.exit(0)
}
settings.remove(STOPPED)

let whatsapp
async function finish(code) {
  await whatsapp?.stop().catch(() => {})
  db.close()
  process.exit(code)
}

whatsapp = await startWhatsApp({
  loginDbPath, mediaDir, settings, chats: createChats(db), messages: createMessages(db), linking: true,
  onStopped: (reason) => { console.log(reason); setImmediate(() => finish(1)) },
  onReady: () => {
    console.log('Linked. Finishing the first sync, please wait...')
    setTimeout(() => {
      console.log('Done. Next: npm run chats')
      finish(0)
    }, FIRST_SYNC)
  },
})
process.on('SIGINT', () => finish(1))
