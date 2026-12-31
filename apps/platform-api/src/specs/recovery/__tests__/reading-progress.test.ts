import { expect, test } from 'bun:test'
import { readingJson } from '../service.ts'
import type { ReadingRow } from '../reading-store.ts'

const row = (kind: ReadingRow['kind'], state: ReadingRow['state']) => ({ kind, state })

test('how far the reading before the tree is: its parts, then the tree, then how much of the tree is compared', () => {
  expect(readingJson([])).toEqual({ step: 'parts', parts: 0, read: 0 })
  expect(readingJson([row('code', 'done'), row('documents', 'running')])).toEqual({ step: 'parts', parts: 2, read: 1 })
  // a part that nobody could read is over too
  expect(readingJson([row('code', 'failed'), row('documents', 'done'), row('tree', 'running')])).toEqual({ step: 'tree', parts: 2, read: 2 })
  expect(readingJson([row('documents', 'done'), row('tree', 'done'), row('repair', 'running')])).toEqual({ step: 'tree', parts: 1, read: 1 })
  // WLK-1: with forty features this takes minutes
  const compared = [row('documents', 'done'), row('tree', 'done'), row('compare', 'done'), row('compare', 'failed'), row('compare', 'running'), row('compare', 'waiting')]
  expect(readingJson(compared)).toEqual({ step: 'tree', parts: 1, read: 1, compared: { done: 2, of: 4 } })
})
