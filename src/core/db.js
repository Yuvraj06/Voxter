import { DatabaseSync } from 'node:sqlite'

/** Opens a database. The service and the commands may have it open at the same time. */
export function openDb(path) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
  return db
}

/** Runs `work` so that all of its writes happen, or none. `work` must not be async. */
export function inTransaction(db, work) {
  db.exec('begin immediate')
  try {
    const result = work()
    db.exec('commit')
    return result
  } catch (error) {
    db.exec('rollback')
    throw error
  }
}
