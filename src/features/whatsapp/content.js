import { extractMessageContent } from 'baileys'

/** The useful part of a message, or undefined for reactions, stickers and system messages. */
export function readContent(message) {
  const c = extractMessageContent(message)
  if (!c) return undefined

  const text = c.conversation || c.extendedTextMessage?.text
  if (text) return { text }
  if (c.imageMessage) return { text: c.imageMessage.caption ?? '', media: 'photo' }
  if (c.videoMessage) return { text: c.videoMessage.caption ?? '', media: 'video' }
  if (c.audioMessage) return { text: '', media: 'voice' }
  if (c.documentMessage) {
    const { caption, fileName, title } = c.documentMessage
    return { text: caption ?? '', media: 'document', fileName: fileName || title || undefined }
  }

  const poll = c.pollCreationMessage ?? c.pollCreationMessageV2 ?? c.pollCreationMessageV3
  if (poll) return { text: `Poll: ${poll.name}\n${(poll.options ?? []).map((o) => `- ${o.optionName}`).join('\n')}` }

  const event = c.eventMessage
  if (event) {
    const start = Number(event.startTime ?? 0)
    const when = start ? `Starts: ${new Date(start * 1000).toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short' })}` : ''
    return { text: [`Event: ${event.name}`, when, event.description].filter(Boolean).join('\n') }
  }
  return undefined
}
