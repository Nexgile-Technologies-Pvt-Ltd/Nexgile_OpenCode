import { afterAll, beforeAll, expect, test } from 'bun:test'
import { changeWords, variantCode, withItsCode as inStudio } from '../../studio/ontology/change-words'
import type { MapEntry } from '../../studio/ontology/map-entry'
import { askFor, matchCode, numberCode, openCode, problemCode, thingCode, withItsCode } from '../entry-code'
import { ruleCode } from '../rule-code'

const entry = (kind: MapEntry['kind'], over: Partial<MapEntry> = {}) => ({ kind, id: 'x', approved: null, proposals: [], problems: [], open: [], ...over }) as unknown as MapEntry
const read = (one: MapEntry) => withItsCode(async () => one)({ kind: one.kind, id: one.id })
const codes = { openCode, numberCode, thingCode, matchCode, ruleCode, changeWords, problemCode, variantCode }
/** What these tests asked for. Other files in the same process may have asked for some of it before, and code that came once stays. */
const asked = new Set<string>()
const real = Object.entries(codes).map(([name, code]) => ({ name, code, ask: code.ask as () => Promise<never> }))
beforeAll(() => { for (const { name, code, ask } of real) code.ask = () => { asked.add(name); return ask() } })
afterAll(() => { for (const { code, ask } of real) code.ask = ask })
/** Code that was asked for and is there. So each step says what came only now. */
const there = () => Object.entries(codes).filter(([name, code]) => asked.has(name) && code.now !== null).map(([name]) => name)

test('an entry comes with the code that it needs, and with no other', async () => {
  await read(entry('word'))
  expect(there()).toEqual(['openCode'])
  await read(entry('number'))
  expect(there()).toEqual(['openCode', 'numberCode'])
  await read(entry('thing'))
  await read(entry('match'))
  await read(entry('rule'))
  expect(there()).toEqual(['openCode', 'numberCode', 'thingCode', 'matchCode', 'ruleCode'])
  await read(entry('word', { problems: [{ code: 'x', message: 'x' }] as never }))
  expect(there()).toEqual(['openCode', 'numberCode', 'thingCode', 'matchCode', 'ruleCode', 'problemCode'])
  await read(entry('word', { proposals: [{ changes: [] }] as never }))
  expect(there()).toEqual(['openCode', 'numberCode', 'thingCode', 'matchCode', 'ruleCode', 'changeWords', 'problemCode'])
  await inStudio(async () => entry('variant' as MapEntry['kind']))({ kind: 'variant' as MapEntry['kind'], id: 'a/b' })
  expect(there()).toContain('variantCode')
})

test('an entry whose code does not arrive is not shown without it', async () => {
  const lost = new Error('the code did not come')
  const { ask } = matchCode
  matchCode.ask = () => Promise.reject(lost)
  try {
    await expect(read(entry('match'))).rejects.toBe(lost)
    await expect(askFor('match')).rejects.toBe(lost)
    await read(entry('word'))
  } finally { matchCode.ask = ask }
})
