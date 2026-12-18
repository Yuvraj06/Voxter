import { WAMessageStubType } from 'baileys'
import { log } from '../../core/log.js'
import { readContent } from './content.js'
import { downloadFile, wantedFile } from './files.js'

const seconds = (value, fallback) => Number(value ?? 0) || fallback

/**
 * Saves messages from picked chats and drops the rest.
 * Dropped messages are only ever in memory: not saved, not logged.
 * `phoneIdFor` finds the phone number id behind a private WhatsApp id.
 */
export function createListener({ chats, messages, phoneIdFor, mediaDir, download = downloadFile }) {
  // Apart from the messages, so a slow download never holds up text.
  let downloads = Promise.resolve()
  function fetchFile(raw, chatId, id) {
    const ending = wantedFile(raw.message)
    if (!ending) return
    downloads = downloads
      .then(() => download(raw, { folder: mediaDir, chatId, id, ending }))
      .then((path) => messages.setFile(chatId, id, path))
      .catch((error) => log('Could not download a file:', error.message))
  }

  async function pickedChat(key) {
    const direct = chats.findPicked([key.remoteJid, key.remoteJidAlt])
    if (direct || !key.remoteJid?.endsWith('@lid') || key.remoteJidAlt) return direct
    return chats.findPicked([await phoneIdFor(key.remoteJid)])
  }

  async function added(raw) {
    const { key, message, messageTimestamp, pushName } = raw
    const chat = await pickedChat(key)
    const content = chat && key.id && readContent(message)
    if (!content) return
    const isNew = messages.save({
      chatId: chat.id,
      id: key.id,
      senderId: key.participantAlt ?? key.participant ?? key.remoteJid,
      senderName: pushName,
      fromMe: key.fromMe,
      sentAt: seconds(messageTimestamp, Math.floor(Date.now() / 1000)),
      ...content,
    })
    if (!isNew) return
    log(`Saved a message from "${chat.name}"`)
    fetchFile(raw, chat.id, key.id)
  }

  async function changed({ key, update }) {
    const edited = update.message?.editedMessage?.message
    const isDelete = update.messageStubType === WAMessageStubType.REVOKE
    if (!edited && !isDelete) return
    const chat = await pickedChat(key)
    if (!chat) return
    if (isDelete) return void messages.markDeleted(chat.id, key.id)
    const content = readContent(edited)
    if (content) messages.edit(chat.id, key.id, content.text, seconds(update.messageTimestamp, Math.floor(Date.now() / 1000)))
  }

  // One at a time, so an edit never overtakes its message. One bad message never stops the rest.
  let queue = Promise.resolve()
  const inOrder = (items, handle) => {
    for (const item of items) {
      queue = queue.then(() => handle(item)).catch((error) => log('Could not handle a message:', error.message))
    }
    return queue
  }

  return {
    // 'append' also matters: messages sent while the laptop was offline arrive that way.
    onUpsert: ({ messages: list }) => inOrder(list, added),
    onUpdate: (list) => inOrder(list, changed),
    idle: () => queue.then(() => downloads),
  }
}
