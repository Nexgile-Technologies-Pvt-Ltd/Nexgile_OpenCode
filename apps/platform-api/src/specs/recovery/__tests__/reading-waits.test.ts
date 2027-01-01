import { expect, test } from 'bun:test'
import { waitsUntil } from '../reading-store.ts'

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 1, minute))
const ended = (minute: number, error: string | null, state: 'waiting' | 'done' | 'failed' = 'waiting') => ({ state, error, endedAt: at(minute) })

test('what the reading of a run waits for: a minute for each try in a row that failed, five for a machine, else nothing', () => {
  expect(waitsUntil([], 0)).toBeNull()
  expect(waitsUntil([{ state: 'waiting', error: null, endedAt: null }, { state: 'running', error: null, endedAt: null }], 0)).toBeNull()
  expect(waitsUntil([ended(3, 'turn_failed')], 1)).toEqual({ until: at(4).getTime(), noMachine: false })
  expect(waitsUntil([ended(3, 'turn_failed')], 4)).toEqual({ until: at(7).getTime(), noMachine: false })
  for (const error of ['running_limit', 'runner_time_limit', 'plan_limit']) expect(waitsUntil([ended(3, error)], 0)).toEqual({ until: at(8).getTime(), noMachine: true })
  // only the last end counts, wherever it stands: a part that is over, or was read, holds nothing up
  expect(waitsUntil([ended(5, 'running_limit'), ended(3, 'turn_failed')], 2)).toEqual({ until: at(10).getTime(), noMachine: true })
  expect(waitsUntil([ended(3, 'turn_failed'), ended(5, 'timeout', 'failed')], 2)).toBeNull()
  expect(waitsUntil([ended(3, 'turn_failed'), ended(5, null, 'done')], 1)).toEqual({ until: at(4).getTime(), noMachine: false })
})
