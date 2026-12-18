import { randomUUID } from 'node:crypto'

const same = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * Tasks found in messages. The id is also the id of the item in Vox.
 * status: asking (waits for your answer, not in Vox yet), open, done, dropped.
 * vox: new (not there yet), changed (Vox must hear about it), ok.
 * `revision` goes up with every change made here, so a change during a sync is not lost.
 */
export function createTasks(db) {
  db.exec(`create table if not exists tasks (
    id text primary key,
    type text not null,
    title text not null,
    summary text not null,
    chat_name text,
    due_at integer,
    has_time integer not null default 0,
    status text not null check (status in ('asking', 'open', 'done', 'dropped')),
    question text,
    snoozed_until integer,
    vox text not null default 'new' check (vox in ('new', 'changed', 'ok')),
    revision integer not null default 0,
    created_at integer not null default (unixepoch()),
    closed_at integer
  )`)

  const changed = `revision = revision + 1, vox = case vox when 'new' then 'new' else 'changed' end`
  const get = (id) => db.prepare('select * from tasks where id = ?').get(id) ?? null
  const close = (status) => (id) => db.prepare(`update tasks set status = ?, snoozed_until = null, closed_at = unixepoch(), ${changed}
    where id = ? and status in ('asking', 'open')`).run(status, id).changes > 0

  return {
    get,
    add({ type, title, summary, chatName, dueAt, hasTime, question }) {
      const id = randomUUID()
      db.prepare('insert into tasks (id, type, title, summary, chat_name, due_at, has_time, status, question) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, type, title, summary, chatName ?? null, dueAt ?? null, hasTime ? 1 : 0, question ? 'asking' : 'open', question ?? null)
      return get(id)
    },
    /** A task still to do with the same words and date, so a repeated message adds nothing. */
    findSame(title, dueAt) {
      return this.active().find((t) => same(t.title) === same(title) && (t.due_at ?? null) === (dueAt ?? null)) ?? null
    },
    /** Also answers the open question, if there was one. Null due means "no date". */
    setDue(id, due) {
      db.prepare(`update tasks set due_at = ?, has_time = ?, status = 'open', question = null, snoozed_until = null, ${changed}
        where id = ? and status in ('asking', 'open')`).run(due?.dueAt ?? null, due?.hasTime ? 1 : 0, id)
      return get(id)
    },
    ask(id, question) {
      db.prepare(`update tasks set question = ? where id = ? and status in ('asking', 'open')`).run(question, id)
      return get(id)
    },
    finish: close('done'),
    drop: close('dropped'),
    snooze(id, until) {
      return db.prepare(`update tasks set snoozed_until = ? where id = ? and status = 'open'`).run(until, id).changes > 0
    },

    active: () => db.prepare(`select * from tasks where status in ('asking', 'open') order by due_at is null, due_at, created_at`).all(),
    open: () => db.prepare(`select * from tasks where status = 'open' order by due_at is null, due_at, created_at`).all(),
    lastQuestion: () => db.prepare(`select * from tasks where question is not null and status in ('asking', 'open') order by created_at desc, rowid desc limit 1`).get() ?? null,

    // For the Vox sync.
    toPush: () => db.prepare(`select * from tasks where (vox = 'new' and status = 'open') or vox = 'changed'`).all(),
    inVox: () => db.prepare(`select * from tasks where vox = 'ok' and status = 'open'`).all(),
    markPushed(task) {
      db.prepare(`update tasks set vox = case when revision = ? then 'ok' else 'changed' end where id = ?`).run(task.revision, task.id)
    },
    /** Takes over what you changed in Vox. Skipped if something changed here in the meantime. */
    takeFromVox(task, { title, dueAt, hasTime, status }) {
      db.prepare(`update tasks set title = ?, due_at = ?, has_time = ?, status = ?, closed_at = case when ? = 'open' then null else unixepoch() end
        where id = ? and revision = ? and vox = 'ok'`).run(title, dueAt, hasTime ? 1 : 0, status, status, task.id, task.revision)
    },
    forgetOld: (before) => void db.prepare(`delete from tasks where status in ('done', 'dropped') and (vox = 'ok' or (vox = 'new')) and closed_at < ?`).run(before),
  }
}
