import { afterEach, beforeEach, expect, test } from 'bun:test'
import { keepWords, takeWords } from '../kept-words'
import { lastFilled } from '../last-filled'
import type { ChatState } from '../store'

const real = globalThis.sessionStorage
const put = (value: unknown) => Object.defineProperty(globalThis, 'sessionStorage', { value, configurable: true, writable: true })
let kept = new Map<string, string>()

beforeEach(() => {
  kept = new Map()
  lastFilled.clear()
  put({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) })
})
afterEach(() => put(real))

const box = (over: Partial<ChatState> = {}) => ({ draft: '', skill: null, references: [], files: [], ...over }) as unknown as ChatState
const file = (status: string) => ({ files: [{ status }] }) as unknown as Partial<ChatState>
const REFERENCE = { key: 'document:1', ref: { kind: 'document', documentId: '1' }, kind: 'document', label: 'Refunds' } as unknown as ChatState['references'][number]

test('the words, the items beside them and a summary being corrected come back once, each to its own project', () => {
  const first = { draft: 'What about refunds?', references: [REFERENCE], summaryDrafts: { chat: 'We agreed' } }
  expect(keepWords([['a', box(first)], ['b', box({ draft: 'Second' })], ['c', box()]], 'ana')).toBe(true)
  expect(takeWords('c', 'ana')).toEqual({})
  expect(takeWords('a', 'ana')).toEqual({ ...first, skill: null })
  expect(takeWords('a', 'ana')).toEqual({})
  expect(takeWords('b', 'ana')).toMatchObject({ draft: 'Second' })
  expect(kept.size).toBe(0)
})

test('what a button put into the box is still known as its request after the load, until the person wrote something else', () => {
  const ofButton = { request: 'Write the designs.', skillId: 'skill-1' }
  lastFilled.set('a', ofButton)
  lastFilled.set('b', ofButton)
  keepWords([['a', box({ draft: 'Write the designs.\n\nOnly of the shop' })], ['b', box({ draft: 'My own words' })]], 'ana')
  lastFilled.clear()
  expect(takeWords('a', 'ana')).toEqual({ draft: 'Write the designs.\n\nOnly of the shop', skill: null, references: [] })
  expect(takeWords('b', 'ana')).toMatchObject({ draft: 'My own words' })
  expect([...lastFilled]).toEqual([['a', ofButton]])
})

test('an empty box keeps nothing, also when only spaces stand in it', () => {
  expect(keepWords([['a', box()], ['b', box({ draft: ' \n ' })]], 'ana')).toBe(true)
  expect(kept.size).toBe(0)
})

test('what was sent since it was kept does not come back; what waits for another project does', () => {
  keepWords([['a', box({ draft: 'Sent later' })], ['b', box({ draft: 'For the other project' })]], 'ana')
  // the page is loaded again and only the first project is opened, its question is sent, and the page is loaded once more
  expect(takeWords('a', 'ana')).toMatchObject({ draft: 'Sent later' })
  expect(keepWords([['a', box()]], 'ana')).toBe(true)
  expect(takeWords('a', 'ana')).toEqual({})
  expect(takeWords('b', 'ana')).toMatchObject({ draft: 'For the other project' })
  // kept without a load after it: a check for a release does that
  keepWords([['a', box({ draft: 'Sent later' })]], 'ana')
  expect(keepWords([['a', box()]], 'ana')).toBe(true)
  expect(kept.size).toBe(0)
  // and nobody gets what another person wrote
  keepWords([['b', box({ draft: 'Of Ana' })]], 'ana')
  keepWords([['a', box({ draft: 'Of Ben' })]], 'ben')
  expect(takeWords('b', 'ben')).toEqual({})
  expect(takeWords('a', 'ben')).toMatchObject({ draft: 'Of Ben' })
})

test('somebody else who signs in in this tab gets nothing of it, and it is gone', () => {
  keepWords([['a', box({ draft: 'Private' })]], 'ana')
  expect(takeWords('a', 'ben')).toEqual({})
  expect(takeWords('a', 'ana')).toEqual({})
})

test('a file on its way would be lost; one that is there is not', () => {
  for (const status of ['waiting', 'hashing', 'uploading']) expect(keepWords([['a', box(file(status))]], 'ana'), status).toBe(false)
  for (const status of ['processing', 'ready', 'interrupted']) expect(keepWords([['a', box(file(status))]], 'ana'), status).toBe(true)
  // the words beside it are kept all the same
  expect(keepWords([['a', box({ draft: 'See the file', ...file('uploading') })]], 'ana')).toBe(false)
  expect(takeWords('a', 'ana')).toMatchObject({ draft: 'See the file' })
})

test('a browser that keeps nothing, and a store that something else wrote', () => {
  expect(keepWords([['a', box({ draft: 'x' })]], undefined)).toBe(false)
  kept.set('nexgile.specs.agentChat.kept', '{"stores"')
  expect(takeWords('a', 'ana')).toEqual({})
  put({ getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') } })
  expect(keepWords([['a', box({ draft: 'x' })]], 'ana')).toBe(false)
  expect(takeWords('a', 'ana')).toEqual({})
})
