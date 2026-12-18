import { createInterface } from 'node:readline'
import { config, voxterDbPath } from '../../core/config.js'
import { openDb } from '../../core/db.js'
import { createSettings } from '../../core/settings.js'
import { voxClient } from './index.js'

if (!process.stdin.isTTY) {
  console.error('Run this yourself in a terminal: it asks for your Vox password.')
  process.exit(1)
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const input = createInterface({ input: process.stdin, output: process.stdout })
    input.question(question, (answer) => { input.close(); if (hidden) console.log(); resolve(answer) })
    // Printed the question already; from here on typed letters stay off the screen.
    if (hidden) input._writeToOutput = () => {}
  })
}

const db = openDb(voxterDbPath)
const client = voxClient({ url: config.supabaseUrl, key: config.supabaseKey, settings: createSettings(db) })
const email = (await ask('Vox email: ')).trim()
const password = await ask('Vox password (not shown, not saved): ', { hidden: true })
const { error } = await client.auth.signInWithPassword({ email, password })
console.log(error ? `Could not sign in: ${error.message}` : 'Signed in to Vox.')
db.close()
process.exit(error ? 1 : 0)
