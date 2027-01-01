import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Store } from '../src/store.ts'

const store = () => {
  const s = new Store()
  s.add({ toolId: 'saw', personId: 'ada', from: '2026-05-04', until: '2026-05-06' })
  return s
}

test('a tool is not free on the first and on the last day of somebody else, and is on the day after', () => {
  const s = store()
  assert.deepEqual([s.isFree('saw', '2026-05-01', '2026-05-04'), s.isFree('saw', '2026-05-06', '2026-05-08'), s.isFree('saw', '2026-05-07', '2026-05-08'), s.isFree('saw', '2026-05-01', '2026-05-03')], [false, false, true, true])
  assert.equal(s.isFree('drill', '2026-05-04', '2026-05-06'), true)
})
