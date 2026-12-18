process.env.TZ = 'Asia/Kolkata'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDb } from '../src/core/db.js'
import { createSettings } from '../src/core/settings.js'
import { addDays, dayKey, makeDue, toDate, toSeconds } from '../src/core/time.js'
import { createReminders } from '../src/features/reminders/index.js'
import { createTalk } from '../src/features/tasks/talk.js'
import { createTasks } from '../src/features/tasks/index.js'
import { createTelegram } from '../src/features/telegram/index.js'
import { createWatch } from '../src/features/telegram/watch.js'
import { createUpdates } from '../src/features/updates/index.js'

const ME = 42
function setup() {
  const db = openDb(':memory:')
  const settings = createSettings(db)
  settings.set('telegram.owner', ME)
  const sent = []
  let updates = []
  let fail = null
  const telegram = createTelegram({ db, settings, token: 't', call: async (_, method, body) => {
    if (method === 'getUpdates') { const u = updates; updates = []; return u }
    if (fail) throw fail
    sent.push({ method, ...body })
    return { message_id: sent.length }
  } })
  const tasks = createTasks(db)
  const talk = createTalk({ tasks, todayText: async () => 'brief', statusText: () => 'fine', startSync: () => 'reading', onChange() {} })
  return { db, settings, telegram, tasks, talk, sent, setFail: (e) => { fail = e }, setUpdates: (u) => { updates = u } }
}
const text = (from, message, extra) => ({ update_id: 1, message: { text: message, from: { id: from }, chat: { type: 'private' }, ...extra } })
const day = (n, time) => { const d = addDays(new Date(), n); return makeDue(d.getFullYear(), d.getMonth() + 1, d.getDate(), time) }
const exam = { type: 'exam', title: 'Maths', summary: 'Unit 1' }

test('messages wait while offline and go out once', async () => {
  const t = setup()
  t.telegram.queue({ text: 'a' }); t.telegram.queue({ text: 'b' })
  t.setFail(Object.assign(new Error('offline')))
  await assert.rejects(t.telegram.flush())
  t.setFail(null)
  await Promise.all([t.telegram.flush(), t.telegram.flush()])
  await t.telegram.flush()
  assert.deepEqual(t.sent.map((m) => m.text), ['a', 'b'])
  assert.equal(t.sent[0].parse_mode, undefined)
})

test('one message Telegram refuses does not block the rest', async () => {
  const t = setup()
  t.telegram.queue({ text: 'bad' })
  t.setFail(Object.assign(new Error('bad'), { code: 400 }))
  await t.telegram.flush()
  t.setFail(null)
  t.telegram.queue({ text: 'good' })
  await t.telegram.flush()
  assert.deepEqual(t.sent.map((m) => m.text), ['good'])
})

test('only the owner is heard', async () => {
  const t = setup()
  const task = t.tasks.add({ ...exam, ...day(2) })
  t.setUpdates([
    text(666, '/tasks'),
    { update_id: 2, callback_query: { id: 'q', from: { id: 666 }, data: `done:${task.id}` } },
    text(ME, '/tasks', { chat: { type: 'group' } }),
  ])
  await t.telegram.poll(t.talk)
  assert.equal(t.sent.length, 0)
  assert.equal(t.tasks.get(task.id).status, 'open')
})

test('a reply gives the right task its date', async () => {
  const t = setup()
  const first = t.tasks.add({ ...exam, title: 'First', question: 'When?' })
  t.tasks.add({ ...exam, title: 'Second', question: 'When?' })
  t.telegram.queue({ text: 'q', taskId: first.id })
  await t.telegram.flush()
  t.setUpdates([text(ME, 'tomorrow 5pm', { reply_to_message: { message_id: 1 } })])
  await t.telegram.poll(t.talk)
  assert.equal(t.tasks.get(first.id).due_at, day(1, { hour: 17, minute: 0 }).dueAt)
  assert.match(t.sent.at(-1).text, /^Saved: First\nDue: Tomorrow/)
  t.setUpdates([text(ME, 'tomorrow')])
  await t.telegram.poll(t.talk)
  assert.deepEqual(t.tasks.open().map((x) => x.title).sort(), ['First', 'Second'])
})

test('/sync starts a sync, also when written to the bot by name', async () => {
  const t = setup()
  assert.equal((await t.talk.onText('/sync')).text, 'reading')
  assert.equal((await t.talk.onText('/sync@voxter_bot')).text, 'reading')
})

test('buttons', async () => {
  const t = setup()
  const id = t.tasks.add({ ...exam, question: 'When?' }).id
  await t.talk.onButton(`tomorrow:${id}`)
  assert.equal(t.tasks.get(id).due_at, day(1).dueAt)
  assert.match(await t.talk.onButton(`snooze:${id}`), /1 hour/)
  assert.equal(await t.talk.onButton(`done:${id}`), 'Done.')
  assert.equal(await t.talk.onButton(`drop:${id}`), 'Already done.')
  assert.equal(await t.talk.onButton('done:unknown'), 'This task is gone.')
  assert.equal(await t.talk.onButton(undefined), 'This task is gone.')
})

test('a past or unreadable date is not taken', async () => {
  const t = setup()
  t.tasks.add({ ...exam, question: 'When?' })
  assert.match((await t.talk.onText('1/1/2020')).text, /already passed/)
  assert.match((await t.talk.onText('whenever')).text, /could not read/)
  assert.equal(t.tasks.open().length, 0)
})

test('morning message: the day before and the day itself, once, also when late', () => {
  const t = setup()
  const updates = createUpdates(t.db)
  const now = new Date(2026, 11, 18, 7, 29)
  const on = (d, time) => makeDue(2026, 12, d, time)
  t.tasks.add({ ...exam, title: 'Today task', ...on(18, { hour: 17, minute: 0 }) })
  t.tasks.add({ ...exam, title: 'Tomorrow task', ...on(19) })
  t.tasks.add({ ...exam, title: 'Later task', ...on(25) })
  t.tasks.add({ ...exam, title: 'Asked task', question: '?' })
  updates.add({ type: 'class_change', title: 'OS cancelled', summary: '', day: '2026-12-18' })
  const reminders = createReminders({ settings: t.settings, tasks: t.tasks, updates, telegram: t.telegram, morning: '7:30' })
  const queued = () => t.db.prepare('select text from outbox').all().map((r) => r.text)
  reminders.tick(now)
  assert.equal(queued().length, 0)
  reminders.tick(new Date(2026, 11, 18, 11, 0))
  reminders.tick(new Date(2026, 11, 18, 11, 1))
  assert.equal(queued().length, 1)
  assert.match(queued()[0], /Due today:\n- Today task \(5:00 pm\)\n\nDue tomorrow:\n- Tomorrow task\n\nAlso today:\n- OS cancelled/i)
  assert.doesNotMatch(queued()[0], /Later|Asked/)
  reminders.tick(new Date(2026, 11, 19, 7, 30))
  assert.match(queued()[1], /Due today:\n- Tomorrow task\n\nWas due yesterday:\n- Today task/)
})

test('one hour before, and snoozed', () => {
  const t = setup()
  const reminders = createReminders({ settings: t.settings, tasks: t.tasks, updates: createUpdates(t.db), telegram: t.telegram, morning: '7:30' })
  const now = new Date()
  const { id } = t.tasks.add({ ...exam, dueAt: toSeconds(now) + 5 * 3600, hasTime: true })
  t.settings.firstTime(`morning:${dayKey(now)}`)
  const at = (hours) => { const d = new Date(now.getTime() + hours * 3600_000); t.settings.firstTime(`morning:${dayKey(d)}`); reminders.tick(d) }
  const count = () => t.db.prepare('select count(*) n from outbox').get().n
  at(3.9); assert.equal(count(), 0)
  at(4.1); at(4.2); assert.equal(count(), 1)
  t.tasks.snooze(id, toSeconds(now) + 4.5 * 3600)
  at(4.4); assert.equal(count(), 1)
  at(4.6); at(4.7); assert.equal(count(), 2)
})

test('tells once when WhatsApp is away, and once when it is back', () => {
  const t = setup()
  const status = { connected: false, since: 0 }
  const watch = createWatch({ telegram: t.telegram, status: () => status })
  watch(10 * 60_000); watch(31 * 60_000); watch(60 * 60_000)
  status.connected = true
  watch(61 * 60_000); watch(62 * 60_000)
  assert.equal(t.db.prepare('select count(*) n from outbox').get().n, 2)
})
