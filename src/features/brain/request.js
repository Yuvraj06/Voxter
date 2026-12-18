/** How "npm run sync" talks to the running app: through two values in the shared database. */
export const WANTED = 'sync.wanted'
export const RESULT = 'sync.result'

/** True if a sync was asked for. Clears the request, so it runs once. */
export function takeRequest(settings) {
  if (!settings.get(WANTED)) return false
  settings.remove(WANTED)
  return true
}

export async function answerRequest(settings, brain) {
  if (!takeRequest(settings)) return
  settings.set(RESULT, await brain.readNow())
}
