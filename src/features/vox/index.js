import { createClient } from '@supabase/supabase-js'
import { toDate, toSeconds } from '../../core/time.js'

const PAGE = 1000
const BUCKET = 'voxter-brief'

/** Supabase answers with an error instead of throwing one. */
async function must(query) {
  const { data, error } = await query
  if (error) throw new Error(`Vox: ${error.message}`)
  return data
}

/** The login is kept in Voxter's database. The password is never saved. */
export function voxClient({ url, key, settings }) {
  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'vox.session',
      storage: { getItem: settings.get, setItem: settings.set, removeItem: settings.remove },
    },
  })
}

export function createVox({ client, tasks, listName, alexaFolderName }) {
  const nodes = () => client.from('nodes')

  async function userId() {
    const { data, error } = await client.auth.getSession()
    if (error) throw new Error(`Vox login: ${error.message}`)
    return data.session?.user.id ?? null
  }

  async function topLevel(title) {
    const found = await must(nodes().select('id,title').is('parent_id', null).eq('kind', 'item').eq('deleted', false).order('created_at'))
    return found.find((n) => n.title.trim().toLowerCase() === title.toLowerCase()) ?? null
  }

  async function endPosition(parentId) {
    const query = nodes().select('position').eq('deleted', false).order('position', { ascending: false }).limit(1)
    const [last] = await must(parentId ? query.eq('parent_id', parentId) : query.is('parent_id', null))
    return (last?.position ?? 0) + 1
  }

  /** A checklist, not a folder: only a checklist shows tick boxes in Vox. */
  async function listId() {
    const existing = await topLevel(listName)
    if (existing) return existing.id
    const id = crypto.randomUUID()
    await must(nodes().insert({ id, kind: 'item', title: listName, view: 'checklist', position: await endPosition(null) }))
    return id
  }

  const dueIso = (task) => (task.due_at ? toDate(task.due_at).toISOString() : null)

  async function push(task, parentId) {
    if (task.vox === 'new') {
      const details = [['From', task.chat_name], ['Details', task.summary]].filter(([, value]) => value).map(([key, value]) => ({ key, value }))
      // Upsert: if the answer got lost last time, the row is already there.
      await must(nodes().upsert({
        id: task.id, parent_id: parentId, kind: 'item', title: task.title, status: 'todo', view: 'list',
        details, due_at: dueIso(task), position: await endPosition(parentId),
      }, { onConflict: 'id' }))
      return
    }
    const change = task.status === 'dropped' ? { deleted: true } : { due_at: dueIso(task), ...(task.status === 'done' ? { status: 'done' } : {}) }
    await must(nodes().update(change).eq('id', task.id))
    if (task.status !== 'open') await must(client.from('reminders').update({ done: true }).eq('node_id', task.id).eq('done', false))
  }

  async function pull() {
    const known = new Map(tasks.inVox().map((t) => [t.id, t]))
    const ids = [...known.keys()]
    for (let i = 0; i < ids.length; i += 100) {
      const part = ids.slice(i, i + 100)
      const rows = new Map((await must(nodes().select('id,title,status,due_at,deleted').in('id', part))).map((r) => [r.id, r]))
      for (const id of part) {
        const task = known.get(id)
        const row = rows.get(id)
        const dueAt = row?.due_at ? toSeconds(new Date(row.due_at)) : null
        const due = dueAt === null ? null : toDate(dueAt)
        tasks.takeFromVox(task, {
          title: row?.title || task.title,
          dueAt: row ? dueAt : task.due_at,
          // 23:59 is how a day without a time is saved.
          hasTime: due !== null && !(due.getHours() === 23 && due.getMinutes() === 59),
          status: !row || row.deleted ? 'dropped' : row.status === 'done' ? 'done' : 'open',
        })
      }
    }
  }

  return {
    userId,

    /** Sends new and changed tasks, then takes over what you ticked or edited in Vox. False when not signed in. */
    async sync() {
      if (!(await userId())) return false
      const waiting = tasks.toPush()
      const parentId = waiting.some((t) => t.vox === 'new') ? await listId() : null
      for (const task of waiting) {
        await push(task, parentId)
        tasks.markPushed(task)
      }
      await pull()
      return true
    },

    /** What is still to do in your Alexa folder, at any depth. Null when there is no such folder. */
    async alexaItems() {
      if (!(await userId())) return null
      const all = []
      for (;;) {
        const page = await must(nodes().select('id,parent_id,title,status,due_at,position').eq('kind', 'item').eq('deleted', false)
          .order('id').range(all.length, all.length + PAGE - 1))
        all.push(...page)
        if (page.length < PAGE) break
      }
      return openItems(all, alexaFolderName)
    },

    async publishBrief(path, feed) {
      const { error } = await client.storage.from(BUCKET).upload(path, JSON.stringify(feed), { upsert: true, contentType: 'application/json', cacheControl: '60' })
      if (error) throw new Error(`Brief: ${error.message}`)
    },
    briefLink: (path) => client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
  }
}

/** Tasks, and plain items with nothing inside, in the order Vox shows them. */
export function openItems(all, folderName) {
  const children = Map.groupBy([...all].sort((a, b) => a.position - b.position), (n) => n.parent_id)
  const folder = all.find((n) => n.title.trim().toLowerCase() === folderName.toLowerCase() && !n.parent_id)
    ?? all.find((n) => n.title.trim().toLowerCase() === folderName.toLowerCase())
  if (!folder) return null
  const found = []
  const seen = new Set([folder.id])
  const walk = (id) => {
    for (const n of children.get(id) ?? []) {
      if (seen.has(n.id) || n.status === 'done') continue
      seen.add(n.id)
      if (n.title.trim() && (n.status || !children.has(n.id))) found.push({ id: n.id, title: n.title.trim(), due_at: n.due_at ? toSeconds(new Date(n.due_at)) : null })
      walk(n.id)
    }
  }
  walk(folder.id)
  return found
}
