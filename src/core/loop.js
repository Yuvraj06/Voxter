import { log } from './log.js'

const LONGEST_WAIT = 60_000

/**
 * Runs `work` now and then again `ms` after it finished. Never overlaps, and an error never ends it.
 * While it keeps failing it waits longer, and logs a problem only once.
 */
export function every(ms, name, work) {
  let timer
  let stopped = false
  let failures = 0
  let lastProblem = null
  let running = Promise.resolve()
  const round = async () => {
    try {
      await work()
      if (lastProblem) log(`${name} works again.`)
      failures = 0
      lastProblem = null
    } catch (error) {
      failures += 1
      if (error.message !== lastProblem) log(`${name} failed, will keep trying:`, error.message)
      lastProblem = error.message
    }
    if (!stopped) timer = setTimeout(next, failures ? Math.max(ms, Math.min(LONGEST_WAIT, ms * 2 ** Math.min(failures, 10))) : ms)
  }
  const next = () => { running = round() }
  next()
  return async () => {
    stopped = true
    clearTimeout(timer)
    await running
  }
}
