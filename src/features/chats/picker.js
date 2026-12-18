import { createInterface } from 'node:readline/promises'
import { voxterDbPath } from '../../core/config.js'
import { openDb } from '../../core/db.js'
import { parseCommand } from './command.js'
import { createChats } from './index.js'

const db = openDb(voxterDbPath)
const chats = createChats(db)
const input = createInterface({ input: process.stdin, output: process.stdout })
input.on('close', () => { db.close(); process.exit(0) })

let search = ''
let message = ''
while (true) {
  // Numbers come from the full list, so they stay the same while you search.
  const all = chats.all()
  const shown = all
    .map((chat, i) => ({ ...chat, number: i + 1 }))
    .filter((chat) => `${chat.name} ${chat.community ?? ''}`.toLowerCase().includes(search))

  console.log()
  if (!all.length) console.log('No groups yet. Run "npm start" and link WhatsApp first.')
  for (const chat of shown) {
    const where = chat.kind === 'person' ? ' (person)' : chat.community ? ` (in ${chat.community})` : ''
    console.log(`${chat.picked ? '[x]' : '[ ]'} ${String(chat.number).padStart(3)}  ${chat.name}${where}`)
  }
  console.log(`\n${chats.pickedCount()} picked. Type numbers to pick or unpick (3 7 12), or a word to search.`)
  console.log('Add a person: +91 98765 43210 Rahul. Enter shows all. q quits.')
  if (message) console.log(message)
  message = ''

  const command = parseCommand(await input.question('> '), all.length)
  if (command.type === 'quit') break
  if (command.type === 'all') search = ''
  if (command.type === 'search') search = command.text
  if (command.type === 'error') message = command.message
  if (command.type === 'person') chats.addPerson(command.digits, command.name)
  if (command.type === 'toggle') for (const n of command.numbers) chats.toggle(all[n - 1].id)
}
input.close()
