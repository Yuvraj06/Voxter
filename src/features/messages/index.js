/** Saved messages from picked chats. Times are Unix seconds. `processed_at` is empty until the brain has read it. */
export function createMessages(db) {
  db.exec(`create table if not exists messages (
    chat_id text not null,
    id text not null,
    sender_id text,
    sender_name text,
    from_me integer not null,
    text text not null,
    media text,
    file_name text,
    file_path text,
    file_text text,
    sent_at integer not null,
    saved_at integer not null default (unixepoch()),
    edited_at integer,
    deleted integer not null default 0,
    processed_at integer,
    attempts integer not null default 0,
    primary key (chat_id, id)
  );
  create index if not exists messages_sent on messages (sent_at);
  create index if not exists messages_waiting on messages (processed_at) where processed_at is null`)

  // The same message can arrive twice, for example after a reconnect. The first copy stays.
  const insert = db.prepare(`insert into messages (chat_id, id, sender_id, sender_name, from_me, text, media, file_name, sent_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing`)
  const withChat = 'select m.rowid as row, m.*, c.name as chat_name from messages m left join chats c on c.id = m.chat_id'

  return {
    /** True if it was new. */
    save(m) {
      return insert.run(m.chatId, m.id, m.senderId ?? null, m.senderName ?? null, m.fromMe ? 1 : 0,
        m.text, m.media ?? null, m.fileName ?? null, m.sentAt).changes > 0
    },
    /** An edited message is read again, since the edit may change a date. */
    edit(chatId, id, text, editedAt) {
      return db.prepare('update messages set text = ?, edited_at = ?, processed_at = null, attempts = 0 where chat_id = ? and id = ? and text <> ?')
        .run(text, editedAt, chatId, id, text).changes > 0
    },
    markDeleted(chatId, id) {
      return db.prepare('update messages set deleted = 1 where chat_id = ? and id = ?').run(chatId, id).changes > 0
    },
    setFile(chatId, id, path) {
      db.prepare('update messages set file_path = ? where chat_id = ? and id = ?').run(path, chatId, id)
    },
    setFileText(row, text) {
      db.prepare('update messages set file_text = ? where rowid = ?').run(text, row)
    },

    waiting(limit) {
      return db.prepare(`${withChat} where m.processed_at is null and m.deleted = 0 order by m.sent_at, m.rowid limit ?`).all(limit)
    },
    countWaiting: () => db.prepare('select count(*) as n from messages where processed_at is null and deleted = 0').get().n,
    /** The few messages before these in a chat, so "same time tomorrow" makes sense. */
    before(chatId, sentAt, limit) {
      return db.prepare(`${withChat} where m.chat_id = ? and m.processed_at is not null and m.deleted = 0 and m.sent_at <= ?
        order by m.sent_at desc, m.rowid desc limit ?`).all(chatId, sentAt, limit).reverse()
    },
    /** Only if the text is still what was read. An edit that came in meanwhile keeps it waiting. */
    markProcessed(list) {
      const mark = db.prepare('update messages set processed_at = unixepoch() where rowid = ? and text = ?')
      for (const m of list) mark.run(m.row, m.text)
    },
    countAttempt(list) {
      const count = db.prepare('update messages set attempts = attempts + 1 where rowid = ?')
      for (const m of list) count.run(m.row)
    },

    recent(limit = 20) {
      return db.prepare(`${withChat} order by m.sent_at desc, m.rowid desc limit ?`).all(limit).reverse()
    },
    /** Deletes old messages that were read. Returns the files that go with them or are old themselves. */
    forgetOld(messagesBefore, filesBefore) {
      const files = db.prepare('select file_path from messages where file_path is not null and processed_at is not null and sent_at < ?').all(filesBefore)
      db.prepare('update messages set file_path = null where processed_at is not null and sent_at < ?').run(filesBefore)
      db.prepare('delete from messages where (processed_at is not null or deleted = 1) and sent_at < ?').run(messagesBefore)
      return files.map((f) => f.file_path)
    },
  }
}
