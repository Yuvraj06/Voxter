import makeWASocket, { makeCacheableSignalKeyStore, useSqliteAuthState } from 'baileys'
import pino from 'pino'
import qrcode from 'qrcode-terminal'
import { log } from '../../core/log.js'
import { toGroups } from './groups.js'
import { createListener } from './listener.js'
import { reconnectDelay, stopReason } from './reconnect.js'

const DAY = 24 * 60 * 60 * 1000
/** Set when WhatsApp logged us out (401) or refused us (403). Stays until "npm run link", so a reboot never knocks again. */
export const STOPPED = 'whatsapp.stopped'

/**
 * Connects to WhatsApp and listens. Read only on purpose: the socket never leaves this file,
 * and nothing here sends messages, read receipts or an online status.
 *
 * Do not use Baileys' `shouldIgnoreJid` to skip chats. It answers every skipped message with
 * an error, which a normal WhatsApp Web does not do. The listener drops them instead.
 *
 * `linking` shows a QR code when there is no login yet. Without it, no login means onStopped.
 */
export async function startWhatsApp({ loginDbPath, mediaDir, settings, chats, messages, linking = false, onStopped, onReady }) {
  const status = { connected: false, since: Date.now() }
  const stopped = (reason) => {
    Object.assign(status, { connected: false, since: Date.now(), stopped: reason })
    onStopped(reason)
  }
  const idle = { status, stop: async () => {} }
  if (!linking && settings.get(STOPPED)) {
    stopped(stopReason(Number(settings.get(STOPPED)), true))
    return idle
  }

  const logger = pino({ level: 'error' })
  const { state, saveCreds, close } = await useSqliteAuthState({ dbPath: loginDbPath, driver: 'node:sqlite' })
  if (!linking && !state.creds.me?.id) {
    close()
    stopped('WhatsApp is not linked yet. Run "npm run link".')
    return idle
  }

  const sock = makeWASocket({
    logger,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
    markOnlineOnConnect: false,
    syncFullHistory: false,
    autoConnect: false,
    reconnect: (context) => {
      const delay = reconnectDelay(context)
      if (delay === false && context.initiatedBy !== 'local') {
        if ([401, 403].includes(context.statusCode)) settings.set(STOPPED, context.statusCode)
        stopped(stopReason(context.statusCode, context.isLoggedIn))
      } else if (delay) log(`WhatsApp connection lost. Trying again in ${Math.round(delay / 1000)} seconds.`)
      return delay
    },
  })

  const listener = createListener({
    chats,
    messages,
    mediaDir,
    phoneIdFor: (lid) => sock.signalRepository.lidMapping.getPNForLID(lid),
  })

  async function refreshGroups() {
    try {
      const groups = toGroups(Object.values(await sock.groupFetchAllParticipating()))
      chats.saveGroups(groups)
      chats.removeMissing(groups.map((g) => g.id))
      log(`Found ${groups.length} groups. ${chats.pickedCount()} chats picked.`)
    } catch (error) {
      log('Could not load the group list:', error.message)
    }
    onReady?.()
  }

  let groupsLoadedAt = 0
  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('messages.upsert', listener.onUpsert)
  sock.ev.on('messages.update', listener.onUpdate)
  sock.ev.on('connection.update', ({ connection, qr }) => {
    if (qr && linking) {
      console.log('\nOn your phone: WhatsApp > Settings > Linked devices > Link a device. Scan this:\n')
      qrcode.generate(qr, { small: true })
    }
    if (connection === 'close' && status.connected) Object.assign(status, { connected: false, since: Date.now() })
    if (connection === 'open') {
      Object.assign(status, { connected: true, since: Date.now() })
      log('Connected to WhatsApp. Reading only.')
      // At most once a day, so reconnects don't ask WhatsApp again and again.
      if (Date.now() - groupsLoadedAt > DAY) {
        groupsLoadedAt = Date.now()
        refreshGroups()
      }
    }
  })

  // Failures also reach the reconnect rule above, which decides what happens next.
  sock.connect().catch(() => {})

  return {
    status,
    async stop() {
      await sock.disconnect()
      await listener.idle()
      close()
    },
  }
}

/** True when this laptop already has a WhatsApp login. Opens nothing on the network. */
export async function isLinked(loginDbPath) {
  const { state, close } = await useSqliteAuthState({ dbPath: loginDbPath, driver: 'node:sqlite' })
  close()
  return Boolean(state.creds.me?.id)
}
