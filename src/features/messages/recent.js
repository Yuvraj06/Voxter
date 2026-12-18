import { voxterDbPath } from '../../core/config.js'
import { openDb } from '../../core/db.js'
import { createChats } from '../chats/index.js'
import { createMessages } from './index.js'

const db = openDb(voxterDbPath)
createChats(db)
const recent = createMessages(db).recent(20)
if (!recent.length) console.log('No messages saved yet.')
for (const m of recent) {
  const time = new Date(m.sent_at * 1000).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
  const marks = [m.media && `[${m.media}${m.file_name ? `: ${m.file_name}` : ''}]`, m.edited_at && '(edited)', m.deleted && '(deleted)']
  console.log(`\n${time} | ${m.chat_name} | ${m.from_me ? 'You' : m.sender_name ?? 'Unknown'}`)
  console.log([m.text, ...marks].filter(Boolean).join(' '))
}
db.close()
