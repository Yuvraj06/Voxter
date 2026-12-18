import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { downloadMediaMessage, extractMessageContent } from 'baileys'

const MAX_BYTES = 20 * 1024 * 1024
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' }

/** The file ending for photos and PDFs of a sensible size. Undefined for everything else. */
export function wantedFile(message) {
  const c = extractMessageContent(message)
  const media = c?.imageMessage ?? c?.documentMessage
  if (!media || Number(media.fileLength ?? 0) > MAX_BYTES) return undefined
  return TYPES[media.mimetype?.split(';')[0].trim().toLowerCase()]
}

/** Downloads the photo or PDF of a message. The name is made here, never taken from the sender. */
export async function downloadFile(raw, { folder, chatId, id, ending }) {
  const limit = new Promise((_, reject) => setTimeout(() => reject(new Error('took too long')), 90_000).unref())
  const data = await Promise.race([downloadMediaMessage(raw, 'buffer', {}), limit])
  if (data.length > MAX_BYTES) throw new Error('too large')
  const path = join(folder, `${createHash('sha256').update(`${chatId}/${id}`).digest('hex').slice(0, 32)}.${ending}`)
  await writeFile(path, data, { mode: 0o600 })
  return path
}
