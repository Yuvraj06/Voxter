import assert from 'node:assert/strict'
import { test } from 'node:test'
import { every } from '../src/core/loop.js'

test('an error never ends a loop, and it slows down while failing', async (t) => {
  t.mock.method(console, 'log', () => {})
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let runs = 0
  const end = every(1000, 'Test', async () => { runs += 1; if (runs < 3) throw new Error('no') })
  const pass = async (ms) => { await new Promise(setImmediate); t.mock.timers.tick(ms); await new Promise(setImmediate) }
  assert.equal(runs, 1)
  await pass(1000); assert.equal(runs, 1)
  await pass(1000); assert.equal(runs, 2)
  await pass(4000); assert.equal(runs, 3)
  await pass(1000); assert.equal(runs, 4)
  assert.equal(console.log.mock.callCount(), 2)
  await end()
  await pass(9000); assert.equal(runs, 4)
})
