import { defaultReconnectPolicy } from 'baileys'

const FIRST_WAIT = 5_000
const LONGEST_WAIT = 5 * 60_000

/** Milliseconds to wait, or false to stop. Stops when Baileys would, but retries far more slowly. */
export function reconnectDelay(context) {
  const suggested = defaultReconnectPolicy(context)
  if (suggested === false || suggested === 0) return suggested
  const wait = Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** Math.min(context.attempt - 1, 10))
  return Math.round(wait * (1 + Math.random() * 0.2))
}

export function stopReason(statusCode, isLoggedIn) {
  if (statusCode === 401) return 'WhatsApp logged this laptop out. Run "npm run link" to link it again.'
  if (statusCode === 403) return 'WhatsApp refused this account. Open WhatsApp on your phone and check for a warning. Only run "npm run link" once that is cleared.'
  if (statusCode === 440) return 'Another copy of Voxter is using this login. Run only one, then restart this one.'
  if (!isLoggedIn) return 'The QR code was not scanned in time. Run it again.'
  return `WhatsApp closed the connection for good (code ${statusCode ?? 'unknown'}).`
}
