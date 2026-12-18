/** Small values that must survive a restart, and "already did this" marks. */
export function createSettings(db) {
  db.exec('create table if not exists settings (key text primary key, value text not null)')
  const read = db.prepare('select value from settings where key = ?')
  const write = db.prepare('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value')
  const settings = {
    get: (key) => read.get(key)?.value ?? null,
    set: (key, value) => void write.run(key, String(value)),
    remove: (key) => void db.prepare('delete from settings where key = ?').run(key),
    /** True the first time it is asked for this key, false ever after. */
    firstTime(key) {
      return db.prepare(`insert into settings (key, value) values (?, ?) on conflict do nothing`).run(`did:${key}`, Date.now()).changes > 0
    },
    forgetOldMarks(before) {
      db.prepare(`delete from settings where key like 'did:%' and cast(value as integer) < ?`).run(before)
    },
  }
  return settings
}
