import { toDate, toSeconds } from '../../core/time.js'

const TOO_LONG = 30 * 60 * 1000

/** Tells you once when WhatsApp has been away for half an hour, and once when it is back. */
export function createWatch({ telegram, status }) {
  let told = false
  return (now = Date.now()) => {
    const { connected, since, stopped } = status()
    if (connected && told) {
      told = false
      telegram.queue({ text: 'WhatsApp is connected again. Messages from the gap are being read.' })
    }
    // A full stop was already announced with its reason.
    if (!connected && !stopped && !told && now - since > TOO_LONG) {
      told = true
      telegram.queue({ text: `WhatsApp has been disconnected since ${toDate(toSeconds(new Date(since))).toLocaleTimeString('en-IN', { timeStyle: 'short' })}. I keep trying. You may miss messages until then.` })
    }
  }
}
