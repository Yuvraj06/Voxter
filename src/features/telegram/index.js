import { log } from '../../core/log.js'
import { callTelegram } from './api.js'

export const OWNER = 'telegram.owner'
const OFFSET = 'telegram.offset'
const LIMIT = 3900

const cut = (text) => (text.length > LIMIT ? `${text.slice(0, LIMIT)}...` : text)
const keyboard = (buttons) => (buttons?.length
  ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map(([text, data]) => ({ text, callback_data: data }))) } }
  : {})

/**
 * The bot. Messages wait in the database until Telegram has them, so nothing is lost while offline.
 * Text always goes out as plain text: it contains words written by other people.
 */
export function createTelegram({ db, settings, token, call = callTelegram }) {
  db.exec(`create table if not exists outbox (
    id integer primary key,
    text text not null,
    buttons text,
    task_id text,
    silent integer not null default 0,
    message_id integer,
    created_at integer not null default (unixepoch()),
    sent_at integer
  )`)
  const owner = () => Number(settings.get(OWNER)) || null
  const abort = new AbortController()
  let sending = null

  async function flush() {
    if (!token || !owner()) return
    const waiting = db.prepare('select * from outbox where sent_at is null order by id limit 20').all()
    for (const m of waiting) {
      let messageId = null
      try {
        const sent = await call(token, 'sendMessage', {
          chat_id: owner(),
          text: cut(m.text),
          disable_notification: Boolean(m.silent),
          link_preview_options: { is_disabled: true },
          ...keyboard(JSON.parse(m.buttons ?? 'null')),
        })
        messageId = sent.message_id
      } catch (error) {
        // 400 means this message can never be sent. Anything else is worth another try later.
        if (error.code !== 400) throw error
        log('Telegram refused a message, skipping it:', error.message)
      }
      db.prepare('update outbox set sent_at = unixepoch(), message_id = ? where id = ?').run(messageId, m.id)
    }
  }

  return {
    paired: () => Boolean(token && owner()),

    /** Puts a message in line. `taskId` links a reply to it back to that task. */
    queue({ text, buttons = null, taskId = null, silent = false }) {
      db.prepare('insert into outbox (text, buttons, task_id, silent) values (?, ?, ?, ?)').run(text, buttons && JSON.stringify(buttons), taskId, silent ? 1 : 0)
    },

    /** Sends what is waiting. Two callers share one run, so nothing goes out twice. */
    flush() {
      sending ??= flush().finally(() => { sending = null })
      return sending
    },

    taskForMessage(messageId) {
      return db.prepare('select task_id from outbox where message_id = ?').get(messageId)?.task_id ?? null
    },

    forgetOld(before) {
      db.prepare('delete from outbox where sent_at is not null and sent_at < ?').run(before)
    },

    /** Waits for taps and texts from you. Everyone else is ignored. */
    async poll({ onText, onButton }) {
      if (!token || !owner()) return
      const updates = await call(token, 'getUpdates', {
        offset: Number(settings.get(OFFSET) ?? 0),
        timeout: 50,
        allowed_updates: ['message', 'callback_query'],
      }, { timeoutMs: 65_000, signal: abort.signal }).catch((error) => {
        if (error.aborted) return []
        throw error
      })
      for (const update of updates) {
        // Moved on first: a broken update must not come back forever.
        settings.set(OFFSET, update.update_id + 1)
        try {
          const tap = update.callback_query
          if (tap?.from.id === owner()) {
            const answer = await onButton(tap.data)
            await call(token, 'answerCallbackQuery', { callback_query_id: tap.id, text: cut(answer ?? '').slice(0, 190) }).catch(() => {})
          }
          const message = update.message
          if (message?.text && message.from?.id === owner() && message.chat.type === 'private') {
            const taskId = message.reply_to_message ? this.taskForMessage(message.reply_to_message.message_id) : null
            const answer = await onText(message.text, taskId)
            if (answer) this.queue(answer)
          }
        } catch (error) {
          log('Could not handle a Telegram message:', error.message)
        }
      }
      if (updates.length) await this.flush()
    },

    stop: () => abort.abort(),
  }
}
