/** Which chats Voxter knows about, and which ones you picked. */
export function createChats(db) {
  db.exec(`create table if not exists chats (
    id text primary key,
    name text not null,
    kind text not null check (kind in ('group', 'person')),
    community text,
    picked integer not null default 0
  )`)

  const save = db.prepare(`insert into chats (id, name, kind, community) values (?, ?, 'group', ?)
    on conflict (id) do update set name = excluded.name, community = excluded.community`)
  const pickedById = db.prepare('select id, name from chats where id = ? and picked = 1')

  return {
    /** Adds or renames groups. Picks stay as they are. */
    saveGroups(groups) {
      for (const group of groups) save.run(group.id, group.name, group.community)
    },

    /** Forgets unpicked groups you are no longer in. */
    removeMissing(currentIds) {
      const current = new Set(currentIds)
      const known = db.prepare(`select id from chats where kind = 'group' and picked = 0`).all()
      for (const { id } of known) if (!current.has(id)) db.prepare('delete from chats where id = ?').run(id)
    },

    addPerson(phoneDigits, name) {
      db.prepare(`insert into chats (id, name, kind, picked) values (?, ?, 'person', 1)
        on conflict (id) do update set name = excluded.name, picked = 1`).run(`${phoneDigits}@s.whatsapp.net`, name)
    },

    toggle(id) {
      db.prepare('update chats set picked = 1 - picked where id = ?').run(id)
    },

    all() {
      return db.prepare(`select * from chats order by kind, coalesce(community, name) collate nocase, community is null desc, name collate nocase`).all()
    },

    /** The first of these ids that you picked, or undefined. Read fresh, so new picks work without a restart. */
    findPicked(ids) {
      for (const id of ids) {
        const chat = id && pickedById.get(id)
        if (chat) return chat
      }
      return undefined
    },

    pickedCount() {
      return db.prepare('select count(*) as n from chats where picked = 1').get().n
    },
  }
}
