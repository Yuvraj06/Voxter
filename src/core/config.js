import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', '..')
const envFile = join(root, '.env')
// Tests set VOXTER_DATA_DIR and must never pick up real keys.
if (!process.env.VOXTER_DATA_DIR && existsSync(envFile)) {
  chmodSync(envFile, 0o600)
  process.loadEnvFile(envFile)
}

const env = (name, fallback = '') => process.env[name]?.trim() || fallback

// Every "today" and "7:30" in the app means this time zone.
process.env.TZ = env('TIMEZONE', 'Asia/Kolkata')

function number(name, fallback) {
  const value = Number(env(name, String(fallback)))
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} in .env must be a number above 0.`)
  return value
}

function clock(name, fallback) {
  const value = env(name, fallback)
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error(`${name} in .env must look like 7:30.`)
  return value
}

/** Where the WhatsApp login, saved messages and files live. Only this user may open it. */
export const dataDir = process.env.VOXTER_DATA_DIR ?? join(root, 'data')
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
export const mediaDir = join(dataDir, 'media')
mkdirSync(mediaDir, { recursive: true, mode: 0o700 })

export const loginDbPath = join(dataDir, 'whatsapp-login.db')
export const voxterDbPath = join(dataDir, 'voxter.db')

export const config = {
  telegramToken: env('TELEGRAM_BOT_TOKEN'),
  openRouterKey: env('OPENROUTER_API_KEY'),
  sorterModel: env('SORTER_MODEL', 'nvidia/nemotron-3.5-decision-8b:free'),
  writerModels: env('WRITER_MODELS', 'nvidia/nemotron-3.5-super-vl:free,google/gemma-4-31b-it:free').split(',').map((m) => m.trim()).filter(Boolean),
  dailyRequests: number('OPENROUTER_DAILY_LIMIT', 50),
  // Optional. Steps in when OpenRouter has no requests left or does not answer.
  geminiKey: env('GEMINI_API_KEY'),
  geminiModel: env('GEMINI_MODEL', 'gemini-3.5-flash-lite'),
  geminiRequests: number('GEMINI_DAILY_LIMIT', 20),
  batchMinutes: number('BATCH_MINUTES', 45),
  morning: clock('MORNING_TIME', '7:30'),
  // Both are public: the Vox website ships them to every visitor. The login is what protects the data.
  supabaseUrl: env('SUPABASE_URL', 'https://suzmgshfjscxzngcqjdh.supabase.co'),
  supabaseKey: env('SUPABASE_KEY', 'sb_publishable_fyjXegNWaquUwHkbk_TvRw_f8mBKU3H'),
  voxSite: env('VOX_SITE', 'https://vox.yuvrajbakshi.com'),
  voxListName: env('VOX_LIST', 'WhatsApp Reminders'),
  alexaFolderName: env('ALEXA_FOLDER', 'Alexa'),
  // Off by default: the brief is a public link that anyone who has it can read.
  alexaBrief: env('ALEXA_BRIEF', 'off').toLowerCase() === 'on',
}
