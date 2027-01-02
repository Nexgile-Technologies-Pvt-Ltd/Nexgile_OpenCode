import { afterEach, expect, test } from 'bun:test'
import type { FileUpload } from '@/host/types'
import { sayWorkUnderWay } from '@/lib/work-under-way'
import { mayRest } from '../page-rest'

const upload = (now: Partial<FileUpload>) => ({ state: () => ({ canAdd: true, room: null, uploads: [{ step: 'sending', isPaused: false, needsFile: false, problem: null, ...now } as FileUpload] }) })
const client = { isConnected: true, waitsForAnswer: false }
let end = (): void => undefined
afterEach(() => end())

test('a page that nobody touches may rest, but not without a connection, before an answer, or while a file is on its way', () => {
  expect(mayRest({ client })).toBe(true)
  expect(mayRest({ client: { ...client, isConnected: false } })).toBe(false)
  expect(mayRest({ client: { ...client, waitsForAnswer: true } })).toBe(false)
  for (const step of ['waits', 'hashing', 'sending', 'checking', 'importing'] as const) expect(mayRest({ client, uploads: upload({ step }) })).toBe(false)
  // nothing goes on with these before the person is back
  for (const now of [{ step: 'done' }, { isPaused: true }, { needsFile: true }, { problem: 'too_large' }] as Partial<FileUpload>[]) expect(mayRest({ client, uploads: upload(now) })).toBe(true)
})

test('an agent at work keeps the page connected, for as long as the app says so', () => {
  let works = true
  end = sayWorkUnderWay(() => works)
  expect(mayRest({ client })).toBe(false)
  works = false
  expect(mayRest({ client })).toBe(true)
  works = true
  const other = sayWorkUnderWay(() => true)
  // the app that was there before says nothing any more, and its end takes nothing from the one that is there now
  end()
  expect(mayRest({ client })).toBe(false)
  other()
  expect(mayRest({ client })).toBe(true)
})
