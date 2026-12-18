/** Turns what was typed in the chat picker into an action. */
export function parseCommand(text, count) {
  const input = text.trim()
  if (!input) return { type: 'all' }
  if (/^(q|quit|done)$/i.test(input)) return { type: 'quit' }

  const person = input.match(/^\+([\d\s()-]+?)\s+([^\d\s].*)$/)
  if (person) {
    const digits = person[1].replace(/\D/g, '')
    if (digits.length >= 8 && digits.length <= 15) return { type: 'person', digits, name: person[2].trim() }
  }
  if (input.startsWith('+')) return { type: 'error', message: 'Write it like: +91 98765 43210 Rahul' }

  if (/^[\d\s,]+$/.test(input)) {
    const numbers = [...new Set(input.split(/[\s,]+/).filter(Boolean).map(Number))]
    const wrong = numbers.find((n) => n < 1 || n > count)
    if (wrong !== undefined) return { type: 'error', message: `There is no chat number ${wrong}.` }
    return { type: 'toggle', numbers }
  }
  return { type: 'search', text: input.toLowerCase() }
}
