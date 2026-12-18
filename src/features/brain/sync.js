// Asks the running app to read everything waiting now, and prints what came of it. Made for testing.
import { voxterDbPath } from '../../core/config.js'
import { openDb } from '../../core/db.js'
import { createSettings } from '../../core/settings.js'
import { RESULT, takeRequest, WANTED } from './request.js'

const ANSWER_WITHIN = 10_000
const FINISH_WITHIN = 15 * 60_000

const db = openDb(voxterDbPath)
const settings = createSettings(db)
const pause = () => new Promise((resolve) => setTimeout(resolve, 500))

settings.remove(RESULT)
settings.set(WANTED, Date.now())
const start = Date.now()
let result = null
let picked = false
while (!result && Date.now() - start < (picked ? FINISH_WITHIN : ANSWER_WITHIN)) {
  await pause()
  if (!picked && !settings.get(WANTED)) {
    picked = true
    console.log('Reading now...')
  }
  result = settings.get(RESULT)
}
if (!picked && !result) {
  takeRequest(settings)
  console.log('Voxter is not running, or has no OPENROUTER_API_KEY. Start it with "npm start" or "npm run service", then try again.')
} else console.log(result ?? 'Still not done. Look at the log of the app.')
db.close()
process.exit(result ? 0 : 1)
