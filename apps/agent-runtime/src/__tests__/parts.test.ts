import { expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Log } from '../log.ts'
import { startParts, type Part } from '../parts.ts'

const silent: Log = { info: () => {}, warn: () => {}, error: () => {} }
const parts = (err: unknown): { list: Part[]; stopped: string[] } => {
  const stopped: string[] = []
  const part = (name: string, start: () => Promise<void> = async () => {}): Part => ({ name, start, stop: async () => void stopped.push(name) })
  return { list: [part('releases'), part('engine', () => Promise.reject(err)), part('schedules')], stopped }
}

test('a database that takes no more connections ends the start with a sentence, and the parts before are stopped', async () => {
  const { list, stopped } = parts(Object.assign(new Error('sorry, too many clients already'), { code: '53300' }))
  await expect(startParts(list, silent, systemClock)).rejects.toMatchObject({ name: 'StoreError', code: 'busy', message: 'The database server takes no more connections (the start of the part "engine").' })
  expect(stopped).toEqual(['releases'])
})

test('a mistake that is not the database\'s comes out as it is', async () => {
  const err = new TypeError('x is not a function')
  await expect(startParts(parts(err).list, silent, systemClock)).rejects.toBe(err)
})
