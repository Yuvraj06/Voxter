/** Things to know rather than do: class changes and notices. Used by the morning message and the Alexa brief. */
export function createUpdates(db) {
  db.exec(`create table if not exists updates (
    id integer primary key,
    type text not null check (type in ('class_change', 'info')),
    title text not null,
    summary text not null,
    chat_name text,
    day text,
    created_at integer not null default (unixepoch())
  )`)
  return {
    add({ type, title, summary, chatName, day }) {
      db.prepare('insert into updates (type, title, summary, chat_name, day) values (?, ?, ?, ?, ?)').run(type, title, summary, chatName ?? null, day ?? null)
    },
    forDay: (day) => db.prepare('select * from updates where day = ? order by type, id').all(day),
    since: (seconds) => db.prepare('select * from updates where created_at >= ? order by type, id').all(seconds),
    forgetOld: (before) => void db.prepare('delete from updates where created_at < ?').run(before),
  }
}
