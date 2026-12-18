process.env.TZ = 'Asia/Kolkata'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, beforeEach, test } from 'node:test'
import { openDb } from '../src/core/db.js'
import { createSettings } from '../src/core/settings.js'
import { makeDue } from '../src/core/time.js'
import { briefText, spoken } from '../src/features/brief/text.js'
import { createBrief } from '../src/features/brief/index.js'
import { createTasks } from '../src/features/tasks/index.js'
import { createUpdates } from '../src/features/updates/index.js'
import { createVox, openItems, voxClient } from '../src/features/vox/index.js'

// A tiny Supabase: login, the two tables with the filters Voxter uses, and file upload.
let server, url, rows, files, broken
const jwt = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: 'me', exp: 4e9 })).toString('base64url')}.x`
before(async () => {
  server = createServer(async (req, res) => {
    const { pathname, searchParams: q } = new URL(req.url, 'http://x')
    let raw = ''
    for await (const part of req) raw += part
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (broken) return reply(500, { message: 'down' })
    if (pathname === '/auth/v1/token') return reply(200, { access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4e9, user: { id: 'me', aud: 'authenticated' } })
    if (pathname.startsWith('/storage/v1/object/')) { files[pathname] = raw; return reply(200, { Key: 'k', Id: 'i' }) }
    const table = rows[pathname.split('/').at(-1)]
    const match = (row) => [...q].every(([key, value]) => {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(key)) return true
      const [op, ...rest] = value.split('.')
      const wanted = rest.join('.')
      if (op === 'eq') return String(row[key]) === wanted
      if (op === 'is') return (row[key] ?? null) === null
      if (op === 'in') return wanted.slice(1, -1).split(',').includes(row[key])
      throw new Error(`no filter ${value}`)
    })
    if (req.method === 'GET') {
      const found = table.filter(match).slice(Number(q.get('offset') ?? 0), Number(q.get('offset') ?? 0) + Number(q.get('limit') ?? 1000))
      if (q.get('order')?.startsWith('position.desc')) found.sort((a, b) => b.position - a.position)
      return reply(200, found)
    }
    const body = JSON.parse(raw)
    if (req.method === 'PATCH') { for (const r of table.filter(match)) Object.assign(r, body); return reply(200, []) }
    for (const row of [body].flat()) {
      const old = table.find((r) => r.id === row.id)
      if (old) Object.assign(old, row)
      else table.push({ deleted: false, parent_id: null, status: null, due_at: null, created_at: '2026', ...row })
    }
    reply(201, [])
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())
beforeEach(() => { rows = { nodes: [], reminders: [] }; files = {}; broken = false })

async function setup({ signIn = true } = {}) {
  const db = openDb(':memory:')
  const settings = createSettings(db)
  const tasks = createTasks(db)
  const client = voxClient({ url, key: 'k', settings })
  if (signIn) assert.equal((await client.auth.signInWithPassword({ email: 'a@b.c', password: 'p' })).error, null)
  return { db, settings, tasks, vox: createVox({ client, tasks, listName: 'WhatsApp Reminders', alexaFolderName: 'Alexa' }) }
}
const add = (tasks, title, extra) => tasks.add({ type: 'task', title, summary: 'do it', chatName: 'CSE', ...extra })
const inVox = (id) => rows.nodes.find((n) => n.id === id)

test('new tasks land in one checklist, questions stay here until answered', async () => {
  const { tasks, vox } = await setup()
  const a = add(tasks, 'A', makeDue(2026, 12, 21))
  const q = add(tasks, 'Q', { question: 'When?' })
  await vox.sync()
  const list = rows.nodes.find((n) => n.title === 'WhatsApp Reminders')
  assert.equal(list.view, 'checklist')
  assert.equal(inVox(a.id).parent_id, list.id)
  assert.equal(inVox(a.id).due_at, '2026-12-21T18:29:00.000Z')
  assert.equal(inVox(a.id).status, 'todo')
  assert.equal(inVox(q.id), undefined)
  tasks.setDue(q.id, null)
  await vox.sync()
  assert.equal(inVox(q.id).parent_id, list.id)
  assert.ok(inVox(q.id).position > inVox(a.id).position)
  assert.equal(rows.nodes.filter((n) => n.title === 'WhatsApp Reminders').length, 1)
})

test('done and removed here reach Vox, with their Vox reminders', async () => {
  const { tasks, vox } = await setup()
  const [a, b] = [add(tasks, 'A'), add(tasks, 'B')]
  await vox.sync()
  rows.reminders.push({ id: 'r', node_id: a.id, done: false })
  tasks.finish(a.id); tasks.drop(b.id)
  await vox.sync()
  assert.equal(inVox(a.id).status, 'done')
  assert.equal(inVox(b.id).deleted, true)
  assert.equal(rows.reminders[0].done, true)
  assert.equal(tasks.toPush().length, 0)
})

test('ticked, edited and deleted in Vox is taken over', async () => {
  const { tasks, vox } = await setup()
  const [a, b, c] = [add(tasks, 'A'), add(tasks, 'B'), add(tasks, 'C')]
  await vox.sync()
  inVox(a.id).status = 'done'
  Object.assign(inVox(b.id), { title: 'B2', due_at: '2026-12-21T11:30:00+00:00' })
  inVox(c.id).deleted = true
  await vox.sync()
  assert.equal(tasks.get(a.id).status, 'done')
  assert.deepEqual([tasks.get(b.id).title, tasks.get(b.id).due_at, tasks.get(b.id).has_time], ['B2', makeDue(2026, 12, 21, { hour: 17, minute: 0 }).dueAt, 1])
  assert.equal(tasks.get(c.id).status, 'dropped')
})

test('nothing is lost when Vox is down or not signed in', async () => {
  const { tasks, vox } = await setup()
  const a = add(tasks, 'A')
  broken = true
  await assert.rejects(vox.sync())
  broken = false
  await vox.sync()
  assert.ok(inVox(a.id))
  const other = await setup({ signIn: false })
  add(other.tasks, 'X')
  assert.equal(await other.vox.sync(), false)
  assert.equal(other.tasks.toPush().length, 1)
})

test('a change made during a sync goes up in the next one', async () => {
  const { tasks } = await setup()
  const a = add(tasks, 'A')
  const [pushing] = tasks.toPush()
  tasks.finish(a.id)
  tasks.markPushed(pushing)
  assert.deepEqual(tasks.toPush().map((t) => [t.vox, t.status]), [['changed', 'done']])
})

test('the Alexa folder: open things at any depth', () => {
  const n = (id, parent_id, extra) => ({ id, parent_id, title: id, status: null, due_at: null, position: 1, ...extra })
  const all = [n('Alexa', null), n('milk', 'Alexa', { position: 2 }), n('work', 'Alexa'), n('call', 'work', { status: 'todo' }), n('old', 'work', { status: 'done' }), n('under old', 'old'), n('other', null)]
  assert.deepEqual(openItems(all, 'alexa').map((x) => x.title), ['call', 'milk'])
  assert.equal(openItems(all, 'nothing'), null)
})

test('the brief is pleasant to hear and short enough for Alexa', () => {
  const now = new Date(2026, 11, 18, 6, 0)
  const due = (d, time) => { const x = makeDue(2026, 12, d, time); return { due_at: x.dueAt, has_time: x.hasTime } }
  const text = briefText({
    now,
    tasks: [{ title: 'Submit lab *record*', ...due(18, { hour: 17, minute: 0 }) }, { title: 'Maths test', ...due(19) }],
    alexaItems: [{ title: 'Buy milk' }],
    updates: [{ title: 'OS class cancelled', summary: 'See https://x.y/z for more' }],
  })
  assert.match(text, /^Good morning\. It is Friday,? 18 December\. Due today: Submit lab record, at 5:00 pm\. Due tomorrow: Maths test\. On your Alexa list: Buy milk\. News from WhatsApp\. OS class cancelled\. See for more\.$/i)
  const long = briefText({ now, tasks: [], alexaItems: null, updates: Array.from({ length: 200 }, (_, i) => ({ title: `News ${i}`, summary: 'Words and more words here.' })) })
  assert.ok(long.length < 4500)
  assert.match(long, /\. There is more in Telegram\.$/)
  assert.equal(spoken('a & b <c>'), 'a and b c')
})

test('the brief is uploaded in the shape Alexa wants, only when it changed', async () => {
  const { db, settings, tasks, vox } = await setup()
  const brief = createBrief({ settings, tasks, updates: createUpdates(db), vox, site: 'https://vox.example' })
  assert.equal(await brief.publish(), true)
  assert.equal(await brief.publish(), false)
  const [[path, raw]] = Object.entries(files)
  assert.match(path, /voxter-brief\/[0-9a-f]{48}\.json$/)
  assert.match(brief.link(), /\/object\/public\/voxter-brief\/[0-9a-f]{48}\.json$/)
  const feed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1))
  assert.deepEqual(Object.keys(feed), ['uid', 'updateDate', 'titleText', 'mainText', 'redirectionUrl'])
  assert.match(feed.updateDate, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.0Z$/)
})
