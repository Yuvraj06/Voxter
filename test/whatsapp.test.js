import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { proto, WAMessageStubType } from 'baileys'
import { openDb } from '../src/core/db.js'
import { parseCommand } from '../src/features/chats/command.js'
import { createChats } from '../src/features/chats/index.js'
import { createMessages } from '../src/features/messages/index.js'
import { readContent } from '../src/features/whatsapp/content.js'
import { toGroups } from '../src/features/whatsapp/groups.js'
import { createListener } from '../src/features/whatsapp/listener.js'
import { reconnectDelay } from '../src/features/whatsapp/reconnect.js'

const CLASS = 'class@g.us'
const OTHER = 'family@g.us'
const RAHUL = '919876543210@s.whatsapp.net'

function setup() {
  const db = openDb(':memory:')
  const chats = createChats(db)
  const messages = createMessages(db)
  chats.saveGroups([{ id: CLASS, name: 'Class', community: 'College' }, { id: OTHER, name: 'Family', community: null }])
  chats.toggle(CLASS)
  const listener = createListener({ chats, messages, phoneIdFor: async (lid) => (lid === '55@lid' ? RAHUL : null) })
  return { chats, messages, listener }
}
const msg = (chat, id, text, extra = {}) => ({ key: { remoteJid: chat, id, participant: '1@lid', ...extra }, message: proto.Message.create({ conversation: text }), messageTimestamp: 1000, pushName: 'Asha' })

test('saves picked chats only, once, online or offline', async () => {
  const { messages, listener } = setup()
  listener.onUpsert({ type: 'notify', messages: [msg(CLASS, 'a', 'Class cancelled'), msg(OTHER, 'b', 'private')] })
  await listener.onUpsert({ type: 'append', messages: [msg(CLASS, 'a', 'Class cancelled'), msg(CLASS, 'c', 'Exam on Monday')] })
  assert.deepEqual(messages.recent().map((m) => m.text), ['Class cancelled', 'Exam on Monday'])
  assert.equal(messages.recent()[0].sender_name, 'Asha')
})

test('a person is matched by phone number, also behind a private id', async () => {
  const { chats, messages, listener } = setup()
  chats.addPerson('919876543210', 'Rahul')
  await listener.onUpsert({ messages: [
    msg(RAHUL, '1', 'direct'),
    msg('77@lid', '2', 'with alt', { remoteJidAlt: RAHUL }),
    msg('55@lid', '3', 'looked up'),
    msg('99@lid', '4', 'stranger'),
  ] })
  assert.deepEqual(messages.recent().map((m) => m.text), ['direct', 'with alt', 'looked up'])
})

test('edits and deletes reach the saved message', async () => {
  const { messages, listener } = setup()
  listener.onUpsert({ messages: [msg(CLASS, 'a', 'Test on Monday'), msg(CLASS, 'b', 'oops')] })
  await listener.onUpdate([
    { key: { remoteJid: CLASS, id: 'a' }, update: { message: { editedMessage: { message: { conversation: 'Test on Tuesday' } } }, messageTimestamp: 2000 } },
    { key: { remoteJid: CLASS, id: 'b' }, update: { message: null, messageStubType: WAMessageStubType.REVOKE } },
  ])
  const [a, b] = messages.recent()
  assert.equal(a.text, 'Test on Tuesday')
  assert.equal(a.edited_at, 2000)
  assert.equal(b.deleted, 1)
})

test('photos and PDFs of picked chats are downloaded, nothing else', async () => {
  const db = openDb(':memory:')
  const chats = createChats(db)
  const messages = createMessages(db)
  chats.saveGroups([{ id: CLASS, name: 'Class', community: null }, { id: OTHER, name: 'Family', community: null }])
  chats.toggle(CLASS)
  const asked = []
  const listener = createListener({ chats, messages, mediaDir: '/m', phoneIdFor: async () => null, download: async (raw, o) => {
    asked.push(`${o.id}.${o.ending}`)
    if (o.id === 'broken') throw new Error('gone')
    return `/m/${o.id}.${o.ending}`
  } })
  const file = (chat, id, message) => ({ ...msg(chat, id, ''), message: proto.Message.create(message) })
  await listener.onUpsert({ messages: [
    file(OTHER, 'private', { imageMessage: { mimetype: 'image/jpeg' } }),
    file(CLASS, 'broken', { imageMessage: { mimetype: 'image/jpeg' } }),
    file(CLASS, 'photo', { imageMessage: { mimetype: 'image/jpeg', fileLength: 1000 } }),
    file(CLASS, 'pdf', { documentMessage: { mimetype: 'application/pdf', fileName: '../../evil.sh' } }),
    file(CLASS, 'huge', { documentMessage: { mimetype: 'application/pdf', fileLength: 900_000_000 } }),
    file(CLASS, 'app', { documentMessage: { mimetype: 'application/x-sh', fileName: 'a.sh' } }),
  ] })
  await listener.idle()
  assert.deepEqual(asked, ['broken.jpg', 'photo.jpg', 'pdf.pdf'])
  assert.equal(messages.recent().find((m) => m.id === 'pdf').file_path, '/m/pdf.pdf')
})

test('one broken message does not stop the next', async () => {
  const { messages, listener } = setup()
  await listener.onUpsert({ messages: [{ key: null }, msg(CLASS, 'ok', 'still here')] })
  assert.equal(messages.recent().length, 1)
})

test('reads the kinds of message that matter', () => {
  const read = (m) => readContent(proto.Message.create(m))
  assert.deepEqual(read({ extendedTextMessage: { text: 'hi' } }), { text: 'hi' })
  assert.deepEqual(read({ ephemeralMessage: { message: { imageMessage: { caption: 'timetable' } } } }), { text: 'timetable', media: 'photo' })
  assert.deepEqual(read({ documentWithCaptionMessage: { message: { documentMessage: { caption: 'due Friday', fileName: 'a1.pdf' } } } }), { text: 'due Friday', media: 'document', fileName: 'a1.pdf' })
  assert.equal(read({ pollCreationMessageV3: { name: 'Free?', options: [{ optionName: 'Yes' }] } }).text, 'Poll: Free?\n- Yes')
  assert.match(read({ eventMessage: { name: 'Viva', startTime: 1797385334 } }).text, /^Event: Viva\nStarts: .*2026/)
  assert.equal(read({ reactionMessage: { text: 'x' } }), undefined)
  assert.equal(readContent(null), undefined)
})

test('groups show their community, and the community shell is left out', () => {
  assert.deepEqual(toGroups([
    { id: 'p', subject: 'College', isCommunity: true },
    { id: 'n', subject: 'College', linkedParent: 'p', isCommunityAnnounce: true },
    { id: 'g', subject: 'CSE', linkedParent: 'p' },
    { id: 's', subject: 'Friends' },
  ]), [
    { id: 'n', name: 'College - Announcements', community: 'College' },
    { id: 'g', name: 'CSE', community: 'College' },
    { id: 's', name: 'Friends', community: null },
  ])
})

test('refreshing groups keeps picks', () => {
  const { chats } = setup()
  chats.saveGroups([{ id: CLASS, name: 'Class 2', community: null }])
  chats.removeMissing([])
  assert.deepEqual(chats.all().map((c) => [c.name, c.picked]), [['Class 2', 1]])
})

test('picker commands', () => {
  assert.deepEqual(parseCommand('3, 7 3', 10), { type: 'toggle', numbers: [3, 7] })
  assert.equal(parseCommand('11', 10).type, 'error')
  assert.equal(parseCommand('0', 10).type, 'error')
  assert.deepEqual(parseCommand('+91 98765 43210 Rahul K', 10), { type: 'person', digits: '919876543210', name: 'Rahul K' })
  assert.equal(parseCommand('+91 98765 43210', 10).type, 'error')
  assert.deepEqual(parseCommand('CSE', 10), { type: 'search', text: 'cse' })
})

test('reconnects slowly, and stops when logged out, blocked or replaced', () => {
  const at = (statusCode, attempt = 1) => reconnectDelay({ statusCode, attempt, initiatedBy: 'remote', isLoggedIn: true })
  for (const code of [401, 403, 411, 440]) assert.equal(at(code), false)
  assert.equal(at(515), 0)
  assert.ok(at(428) >= 5_000)
  assert.ok(at(428, 50) >= 300_000 && at(428, 50) <= 360_000)
})

test('nothing in the code can send, mark read or go online', () => {
  const root = join(import.meta.dirname, '..', 'src')
  for (const file of readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js'))) {
    const code = readFileSync(join(root, file), 'utf8')
    // Telegram has a sendMessage too. Only code that can touch WhatsApp counts.
    if (!/from 'baileys'|features\/whatsapp/.test(code) && !file.includes('whatsapp')) continue
    assert.doesNotMatch(code, /\b(sendMessage|relayMessage|readMessages|sendReceipts?|sendPresenceUpdate|chatModify|rejectCall)\b|shouldIgnoreJid\s*:/, file)
  }
})
