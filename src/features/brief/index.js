import { randomBytes, randomUUID } from 'node:crypto'
import { dayKey, toSeconds } from '../../core/time.js'
import { briefText } from './text.js'

const PATH = 'brief.path'
const LAST = 'brief.last'
const DAY = 24 * 3600

/** Keeps the Alexa feed up to date. Alexa reads a file in Supabase, never this laptop. */
export function createBrief({ settings, tasks, updates, vox, site }) {
  /** The address is the only lock on the brief, so it is long and random. */
  function path() {
    if (!settings.get(PATH)) settings.set(PATH, `${randomBytes(24).toString('hex')}.json`)
    return settings.get(PATH)
  }

  async function text(now = new Date()) {
    // The brief is still useful without the Vox part.
    const alexaItems = await vox.alexaItems().catch(() => null)
    const news = new Map([...updates.forDay(dayKey(now)), ...updates.since(toSeconds(now) - DAY).filter((u) => !u.day || u.day >= dayKey(now))].map((u) => [u.id, u]))
    return briefText({ tasks: tasks.open(), alexaItems, updates: [...news.values()], now })
  }

  return {
    text,
    link: () => vox.briefLink(path()),
    /** Uploads only when the words changed. The date is part of them, so that is at least once a day. */
    async publish(now = new Date()) {
      const mainText = await text(now)
      if (settings.get(LAST) === mainText) return false
      await vox.publishBrief(path(), {
        uid: `urn:uuid:${randomUUID()}`,
        updateDate: now.toISOString().replace(/\.\d+Z$/, '.0Z'),
        titleText: 'Voxter morning brief',
        mainText,
        redirectionUrl: site,
      })
      settings.set(LAST, mainText)
      return true
    },
  }
}
