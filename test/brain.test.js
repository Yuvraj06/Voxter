process.env.TZ = 'Asia/Kolkata'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDb } from '../src/core/db.js'
import { createSettings } from '../src/core/settings.js'
import { dayKey, makeDue, toSeconds } from '../src/core/time.js'
import { createBrain } from '../src/features/brain/index.js'
import { createGemini } from '../src/features/brain/gemini.js'
import { answerRequest, RESULT, WANTED } from '../src/features/brain/request.js'
import { AiError, createOpenRouter, parseJson } from '../src/features/brain/openrouter.js'
import { createChats } from '../src/features/chats/index.js'
import { createMessages } from '../src/features/messages/index.js'
import { createTasks } from '../src/features/tasks/index.js'
import { createTelegram } from '../src/features/telegram/index.js'
import { createUpdates } from '../src/features/updates/index.js'

const now = new Date(2026, 11, 18, 14, 0)
const HOUR = 3600

function setup(ai, { dailyRequests = 50, backup = null, backupRequests = 20 } = {}) {
  const db = openDb(':memory:')
  const settings = createSettings(db)
  const chats = createChats(db)
  chats.saveGroups([{ id: 'c@g.us', name: 'CSE', community: null }])
  const messages = createMessages(db)
  const tasks = createTasks(db)
  const updates = createUpdates(db)
  const telegram = createTelegram({ db, settings, token: 't' })
  const calls = []
  const spy = {
    decide: async (...a) => { calls.push('decide'); return ai.decide ? ai.decide(...a) : {} },
    write: async (a) => { calls.push('write'); return ai.write(a) },
  }
  let changes = 0
  const brain = createBrain({ db, settings, messages, tasks, updates, telegram, ai: ai && spy, dailyRequests, backup, backupRequests, batchMinutes: 45, onChange: () => { changes += 1 } })
  let n = 0
  const receive = (text, { age = HOUR, ...extra } = {}) => {
    const id = extra.id ?? `id${++n}`
    messages.save({ chatId: 'c@g.us', id, senderName: 'Asha', fromMe: false, text, sentAt: toSeconds(now) - age, ...extra })
    db.prepare('update messages set saved_at = ? where id = ?').run(toSeconds(now) - age, id)
    return id
  }
  const sent = () => db.prepare('select text from outbox order by id').all().map((r) => r.text)
  return { db, settings, messages, tasks, updates, brain, calls, receive, sent, changes: () => changes }
}
const item = (extra) => ({ message: 'm1', type: 'assignment', change: 'new', known_task: null, title: 'Submit DBMS assignment', summary: 'On the portal.', date: '2026-12-21', time: null, question: null, ...extra })
const choice = (kind, p = 0.9) => ({ type: 'choice', choice: kind, probabilities: { [kind]: p } })

test('chat is dropped with one request, and nothing is sent', async () => {
  const t = setup({ decide: async () => ({ m1: choice('ignore') }) })
  t.receive('haha')
  assert.equal(await t.brain.tick(now), true)
  assert.deepEqual(t.calls, ['decide'])
  assert.deepEqual(t.sent(), [])
  assert.equal(t.messages.waiting(10).length, 0)
})

test('an assignment becomes a task and an alert', async () => {
  const t = setup({ decide: async () => ({ m1: choice('ignore'), m2: choice('assignment') }), write: async ({ text }) => {
    assert.match(text, /\[m1\] Friday 2026-12-18 13:00 \| chat: CSE \| from: Asha\nDBMS/)
    assert.doesNotMatch(text.split('NEW MESSAGES')[1], /lol/)
    return { items: [item({ time: '17:00' })] }
  } })
  t.receive('lol')
  t.receive('DBMS assignment due Monday 5pm')
  await t.brain.tick(now)
  const [task] = t.tasks.open()
  assert.equal(task.due_at, makeDue(2026, 12, 21, { hour: 17, minute: 0 }).dueAt)
  assert.match(t.sent()[0], /^Assignment: Submit DBMS assignment\nDue: Mon/)
  assert.equal(t.changes(), 1)
})

test('when in doubt the message is kept: unsure, refused, missing or long', async () => {
  let seen
  const t = setup({ decide: async () => ({ m1: choice('ignore', 0.4), m2: { type: 'refusal' }, m4: choice('ignore') }), write: async ({ text }) => { seen = text; return { items: [] } } })
  t.receive('unsure one'); t.receive('refused one'); t.receive('missing one'); t.receive(`long one ${'x'.repeat(600)}`)
  await t.brain.tick(now)
  for (const word of ['unsure', 'refused', 'missing', 'long one']) assert.match(seen, new RegExp(word))
})

test('unclear things are asked, not guessed', async () => {
  const t = setup({ write: async () => ({ items: [
    item({ title: 'No date', date: null }),
    item({ title: 'Past', date: '2026-12-01' }),
    item({ title: 'Nonsense', date: '2026-02-31' }),
    item({ title: 'Bring charger', type: 'task', date: null }),
  ] }) })
  t.receive('something')
  await t.brain.tick(now)
  assert.deepEqual(t.tasks.open().map((x) => x.title), ['Bring charger'])
  assert.equal(t.tasks.active().filter((x) => x.status === 'asking').length, 3)
  assert.equal(t.sent().filter((x) => /Reply with a date/.test(x)).length, 3)
})

test('known tasks: repeats add nothing, moves change the date, cancelling only asks', async () => {
  let items
  const t = setup({ write: async () => ({ items }) })
  const task = t.tasks.add({ type: 'exam', title: 'Maths test', summary: '', dueAt: makeDue(2026, 12, 21).dueAt, hasTime: false })
  const say = async (next) => { items = [next]; t.receive('msg'); await t.brain.tick(now) }
  await say(item({ type: 'exam', title: 'Maths test', known_task: 't1', change: 'repeat' }))
  await say(item({ type: 'exam', title: 'maths TEST!', date: '2026-12-21' }))
  assert.equal(t.sent().length, 0)
  await say(item({ type: 'class_change', known_task: 't1', change: 'moved', date: '2026-12-23' }))
  assert.equal(t.tasks.get(task.id).due_at, makeDue(2026, 12, 23).dueAt)
  assert.match(t.sent()[0], /^New date: Maths test/)
  await say(item({ known_task: 't1', change: 'cancelled', date: null }))
  assert.equal(t.tasks.get(task.id).status, 'open')
  assert.match(t.sent()[1], /looks cancelled/)
  await say(item({ known_task: 't9', title: 'Made up id' }))
  assert.equal(t.tasks.open().length, 2)
})

test('things that were over before the laptop read them are left out', async () => {
  const t = setup({ write: async () => ({ items: [item({ date: '2026-12-16' })] }) })
  t.receive('lab record due Wednesday', { age: 4 * 24 * HOUR })
  await t.brain.tick(now)
  assert.equal(t.tasks.active().length, 0)
  assert.deepEqual(t.sent(), [])
})

test('broken answers from the model cannot do harm', async () => {
  const t = setup({ write: async () => ({ items: [null, 5, {}, item({ message: 'm7' }), item({ type: 'virus' }), item({ title: '' }), item({ title: 'Good one', date: 20261221, time: 'noon' })] }) })
  t.receive('x')
  await t.brain.tick(now)
  assert.deepEqual(t.tasks.active().map((x) => [x.title, x.status]), [['Good one', 'asking']])
})

test('class changes and notices are saved for their day', async () => {
  const t = setup({ write: async () => ({ items: [item({ type: 'class_change', title: 'OS class cancelled', date: '2026-12-19' }), item({ type: 'info', title: 'Library shut', date: null })] }) })
  t.receive('x')
  await t.brain.tick(now)
  assert.deepEqual(t.updates.forDay('2026-12-19').map((u) => u.title), ['OS class cancelled'])
  assert.equal(t.tasks.active().length, 0)
  assert.equal(t.sent().length, 2)
})

test('waits for a batch, but not with urgent news, and rests at night', async () => {
  const t = setup({ write: async () => ({ items: [] }) })
  t.receive('normal', { age: 10 * 60 })
  assert.equal(await t.brain.tick(now), false)
  const night = new Date(2026, 11, 19, 2, 0)
  assert.equal(await t.brain.tick(night), false)
  t.receive('Class cancelled today', { age: 90 })
  assert.equal(await t.brain.tick(now), true)
  assert.equal(t.messages.waiting(10).length, 0)
})

test('trouble at OpenRouter keeps messages and slows down', async () => {
  const t = setup({ decide: async () => { throw new AiError('busy', { retry: true }) }, write: async () => { throw new AiError('busy', { retry: true }) } })
  t.receive('Class cancelled')
  await t.brain.tick(now)
  assert.equal(t.messages.waiting(10).length, 1)
  assert.match(t.sent()[0], /Might be urgent/)
  const calls = t.calls.length
  await t.brain.tick(new Date(now.getTime() + 60_000))
  assert.equal(t.calls.length, calls)
  assert.equal(t.sent().length, 1)
  for (let i = 1; i < 8; i++) await t.brain.tick(new Date(now.getTime() + i * 3 * 3600_000 - 3600_000 * 0))
  assert.equal(t.messages.waiting(10)[0].attempts, 0)
})

test('messages the AI can never read are given up after 3 tries, with a note', async () => {
  const t = setup({ write: async () => { throw new AiError('shape', { retry: false }) } })
  t.receive('odd')
  for (let i = 0; i < 3; i++) await t.brain.tick(new Date(now.getTime() + i * 90 * 60_000))
  assert.equal(t.messages.waiting(10).length, 0)
  assert.match(t.sent()[0], /could not read 1 messages from CSE/)
})

test('keeps part of the daily requests for urgent messages', async () => {
  const t = setup({ write: async () => ({ items: [] }) }, { dailyRequests: 10 })
  const key = `ai.used.${new Date().toISOString().slice(0, 10)}`
  t.settings.set(key, 7)
  t.receive('normal')
  assert.equal(await t.brain.tick(now), false)
  t.receive('lecture postponed')
  assert.equal(await t.brain.tick(now), true)
  t.settings.set(key, 10)
  t.receive('exam cancelled')
  assert.equal(await t.brain.tick(now), false)
  assert.match(t.sent().at(-1), /Might be urgent/)
})

test('an edit while the AI is reading keeps the message waiting', async () => {
  const t = setup({ write: async () => { t.messages.edit('c@g.us', 'e', 'Test on Tuesday', 1); return { items: [] } } })
  t.receive('Test on Monday', { id: 'e' })
  await t.brain.tick(now)
  assert.equal(t.messages.waiting(10)[0].text, 'Test on Tuesday')
})

test('a photo waits for its file, then goes to the writer as an image', async () => {
  let images
  const t = setup({ write: async (a) => { images = a.images; return { items: [] } } })
  const id = t.receive('', { media: 'photo', age: 60 })
  t.receive('timetable is out, urgent', { age: 70 })
  await t.brain.tick(now)
  assert.deepEqual(t.messages.waiting(10).map((m) => m.id), [id])
  const { writeFileSync, mkdtempSync } = await import('node:fs')
  const path = `${mkdtempSync('/tmp/voxter-test-')}/a.jpg`
  writeFileSync(path, 'jpg')
  t.messages.setFile('c@g.us', id, path)
  await t.brain.tick(new Date(now.getTime() + HOUR * 1000))
  assert.deepEqual(images, [`data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}`])
})

test('a manual sync reads everything now, also at night', async () => {
  const t = setup({ write: async () => ({ items: [] }) })
  for (let i = 0; i < 45; i++) t.receive(`message ${i}`, { age: 5 })
  const night = new Date(2026, 11, 18, 23, 30)
  assert.equal(await t.brain.tick(now), true) // 40 waiting make a batch
  assert.equal(await t.brain.tick(now), false)
  assert.match(await t.brain.readNow(() => night), /^Read 5 messages, found 0 things\.\nAI requests today: 4 of 50\.$/)
  assert.match(await t.brain.readNow(() => night), /^No new messages/)
})

test('a manual sync says why it stopped', async () => {
  const busy = setup({ write: async () => { throw new AiError('busy', { retry: true }) } })
  busy.receive('a')
  assert.match(await busy.brain.readNow(() => now), /^Nothing was read\.\nProblem: busy\n1 still waiting\./)
  const spent = setup({ write: async () => ({ items: [] }) }, { dailyRequests: 1 })
  spent.receive('a')
  assert.match(await spent.brain.readNow(() => now), /used up/)
  assert.deepEqual(spent.calls, [])
  const photo = setup({ write: async () => ({ items: [] }) })
  photo.receive('', { media: 'photo', age: 5 })
  assert.match(await photo.brain.readNow(() => now), /1 still waiting for a photo/)
})

test('the timer and a manual sync never read the same message twice', async () => {
  const t = setup({ write: async () => { await new Promise((r) => setTimeout(r, 5)); return { items: [item()] } } })
  t.receive('DBMS due monday')
  await Promise.all([t.brain.tick(now), t.brain.readNow(() => now), t.brain.readNow(() => now)])
  assert.equal(t.calls.filter((c) => c === 'write').length, 1)
  assert.equal(t.tasks.open().length, 1)
})

test('"npm run sync" is answered once through the database', async () => {
  const t = setup({ write: async () => ({ items: [] }) })
  await answerRequest(t.settings, t.brain)
  assert.equal(t.settings.get(RESULT), null)
  t.settings.set(WANTED, 1)
  await answerRequest(t.settings, t.brain)
  assert.match(t.settings.get(RESULT), /No new messages/)
  assert.equal(t.settings.get(WANTED), null)
})

const gemini = (answer = async () => ({ items: [item()] })) => {
  const calls = []
  return { calls, write: async (a) => { calls.push(a.text); return answer(a) } }
}

test('Gemini steps in when OpenRouter is used up, also for normal messages', async () => {
  const backup = gemini()
  const t = setup({ write: async () => ({ items: [] }) }, { dailyRequests: 10, backup, backupRequests: 1 })
  t.settings.set(`ai.used.${new Date().toISOString().slice(0, 10)}`, 8)
  t.receive('DBMS due monday')
  assert.equal(await t.brain.tick(now), true)
  assert.deepEqual([t.calls.length, backup.calls.length, t.tasks.open().length], [0, 1, 1])
  t.receive('another one')
  assert.equal(await t.brain.tick(now), false)
  assert.equal(backup.calls.length, 1)
})

test('Gemini steps in when OpenRouter fails, and reads only what was kept', async () => {
  const backup = gemini()
  const t = setup({ decide: async () => ({ m1: choice('ignore') }), write: async () => { throw new AiError('busy', { retry: true }) } }, { backup })
  t.receive('lol'); t.receive('DBMS due monday')
  assert.equal(await t.brain.tick(now), true)
  assert.equal(t.tasks.open().length, 1)
  assert.doesNotMatch(backup.calls[0], /lol/)
})

test('Gemini stays out of it while OpenRouter works', async () => {
  const backup = gemini()
  const t = setup({ write: async () => ({ items: [] }) }, { backup })
  t.receive('a')
  await t.brain.tick(now)
  assert.equal(backup.calls.length, 0)
  assert.match(t.brain.status(), /2 of 50, Gemini backup 0 of 20/)
})

test('both failing keeps the messages, and Gemini alone is enough', async () => {
  const down = gemini(async () => { throw new AiError('down', { retry: true }) })
  const t = setup({ write: async () => { throw new AiError('shape', { retry: false }) } }, { backup: down })
  t.receive('a')
  await t.brain.tick(now)
  assert.equal(t.messages.waiting(10)[0].attempts, 0)
  const alone = setup(null, { backup: gemini() })
  alone.receive('DBMS due monday')
  assert.equal(await alone.brain.tick(now), true)
  assert.equal(alone.tasks.open().length, 1)
})

test('the Gemini client: shape, thoughts, images and errors', async (t) => {
  const ai = createGemini({ key: 'secret', model: 'g' })
  let reply
  let sent
  t.mock.method(globalThis, 'fetch', async (url, o) => { sent = { url, headers: o.headers, body: JSON.parse(o.body) }; return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 }) })
  reply = { body: { candidates: [{ content: { parts: [{ text: '{"no":1}', thought: true }, { text: '{"items":' }, { text: '[]}' }] } }] } }
  assert.deepEqual(await ai.write({ system: 's', text: 't', images: ['data:image/jpeg;base64,aGk='], schema: { type: 'object' } }), { items: [] })
  assert.deepEqual(sent.body.contents[0].parts, [{ text: 't' }, { inlineData: { mimeType: 'image/jpeg', data: 'aGk=' } }])
  assert.doesNotMatch(sent.url, /secret/)
  const ask = () => ai.write({ system: '', text: '', images: [], schema: {} })
  for (const [status, message, retry] of [[429, 'quota', true], [400, 'API key not valid', true], [400, 'bad image', false], [503, 'busy', true]]) {
    reply = { status, body: { error: { message } } }
    await assert.rejects(ask(), (e) => e instanceof AiError && e.retry === retry)
  }
  reply = { body: { candidates: [] } }
  await assert.rejects(ask(), AiError)
})

test('the OpenRouter client: shapes, errors, and JSON in a code block', async (t) => {
  const ai = createOpenRouter({ key: 'secret', sorterModel: 's', writerModels: ['w1', 'w2'] })
  let reply
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, options) => { seen.push([url, JSON.parse(options.body)]); return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 }) })
  reply = { body: { answers: { m1: choice('task') } } }
  assert.equal((await ai.decide({}, {})).m1.choice, 'task')
  assert.equal(seen[0][0], 'https://openrouter.ai/api/v1/decisions')
  reply = { body: { choices: [{ message: { content: 'Sure:\n```json\n{"items":[]}\n```' } }] } }
  assert.deepEqual(await ai.write({ system: 's', text: 't', images: ['data:x'], schema: {} }), { items: [] })
  assert.deepEqual(seen[1][1].models, ['w1', 'w2'])
  for (const [status, retry] of [[429, true], [402, true], [401, true], [502, true], [400, false]]) {
    reply = { status, body: { error: { code: status, message: 'no' } } }
    await assert.rejects(ai.decide({}, {}), (e) => e.retry === retry && !e.message.includes('secret'))
  }
  assert.throws(() => parseJson('no json'), AiError)
  assert.throws(() => parseJson(null), AiError)
})
