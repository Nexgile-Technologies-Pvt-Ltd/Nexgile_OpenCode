/** What holds in a unit, in words (ORG-3). */
import { describe, expect, test } from 'bun:test'
import { SUMMARIES } from '@nexgile/agent-connectors/catalogue'
import { PlatformApiError, type StudioUnitContent } from '@nexgile/platform-client'
import { CONTENT_PLACES, CONTENT_SHAPES, STRICTER_RULES } from '@nexgile/agent-spec/content'
import en from '@nexgile/shared/i18n/locales/en.json'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { appName, FIELDS, isSaidIn, kindsFor, nextContent, NOTHING, ruleProblem, rowOf, rulesFor, setOf } from '../rules-words'
import { EUROPE, FINANCE, NOTHING_HOLDS, rulesOf } from './made-up'

setupI18n()
const t = i18n.t.bind(i18n)
const words = en as Record<string, string>
const row = (field: (typeof FIELDS)[number], above: object, here: object) => {
  const said = rowOf(t, field, rulesOf({ above: { ...NOTHING_HOLDS, ...above }, here: { ...NOTHING_HOLDS, ...here } }), 'Example Corp')
  return { above: [said.above.text, said.above.names ?? said.above.lines ?? null], here: [said.here.text, said.here.names ?? said.here.lines ?? null], isSame: said.isSame }
}
/** One of the catalogue, and one that is not in it, which is called by its id. */
const [mail, shop] = [SUMMARIES[0]!, { id: 'made-up-shop', name: 'made-up-shop' }]

test('every word of the content checks has its text, and every system its name', () => {
  for (const [group, list] of [['Kind', CONTENT_SHAPES], ['Place', CONTENT_PLACES], ['Rule', STRICTER_RULES]] as const) {
    for (const one of list) expect(words[`studio.unit.content${group}.${one}`], one).toBeTruthy()
  }
  expect([appName(mail.id), appName('gone-from-the-list')]).toEqual([mail.name, 'gone-from-the-list'])
  expect(SUMMARIES.map(({ name }) => name.toLowerCase())).toEqual(SUMMARIES.map(({ name }) => name.toLowerCase()).toSorted((a, b) => (a < b ? -1 : 1)))
})

describe('a row', () => {
  test('nothing is said anywhere: everything goes, and the unit adds nothing', () => {
    for (const field of FIELDS) expect(row(field, {}, {}).isSame, field).toBe(true)
    expect([row('models', {}, {}).above[0], row('connections', {}, {}).above[0], row('monthUsd', {}, {}).above[0], row('approverOfUnit', {}, {}).above[0], row('content', {}, {}).above[0]])
      .toEqual(['All', 'All', 'No budget', 'Somebody else', 'As each Runtime is set'])
  })
  test('models: how many above, and how many of those here', () => {
    expect(row('models', { models: ['a', 'b', 'c'] }, { models: ['c', 'a'] })).toEqual({ above: ['3 allowed', 'a, b, and c'], here: ['2 of them', 'c and a'], isSame: false })
    expect(row('models', { models: ['a', 'b'] }, { models: ['b', 'a'] }).isSame).toBe(true)
    expect(row('models', {}, { models: [] }).here).toEqual(['None', null])
    expect(row('models', {}, { models: ['a', 'b', 'c', 'd', 'e', 'f'] }).here).toEqual(['6 allowed', 'a, b, c, d, and 2 more'])
  })
  test('ready connections: all but some, only some, and what is left when both are said', () => {
    expect(row('connections', { connections: { only: null, not: [mail.id] } }, { connections: { only: null, not: [mail.id, shop.id] } })).toMatchObject({ above: [`All but ${mail.name}`, null], here: [`All but ${mail.name} and ${shop.name}`, null], isSame: false })
    expect(row('connections', { connections: { only: [mail.id, shop.id], not: [] } }, { connections: { only: [mail.id, shop.id], not: [shop.id] } })).toEqual({ above: ['2 allowed', `${mail.name} and ${shop.name}`], here: ['1 of them', mail.name], isSame: false })
    expect(row('connections', {}, { connections: { only: [shop.id], not: [shop.id] } }).here).toEqual(['None', null])
    // what is not allowed anyway changes nothing
    expect(row('connections', { connections: { only: [mail.id], not: [] } }, { connections: { only: [mail.id], not: [shop.id] } }).isSame).toBe(true)
  })
  test('the budget says whose it is when it comes from above', () => {
    const [company, ofFinance] = [{ of: null, monthUsd: '20000' }, { of: { id: FINANCE, name: 'Finance' }, monthUsd: '4000.5' }]
    expect(row('monthUsd', { budget: company }, { budget: company })).toEqual({ above: ['20,000 USD', null], here: ['20,000 USD', 'for all of Example Corp together'], isSame: true })
    expect(row('monthUsd', { budget: company }, { budget: { of: { id: EUROPE, name: 'Europe' }, monthUsd: '4000' } })).toEqual({ above: ['20,000 USD', null], here: ['4,000 USD', null], isSame: false })
    expect(row('monthUsd', { budget: ofFinance }, { budget: ofFinance }).above).toEqual(['4,000.50 USD', 'for all of Finance together'])
  })
  test('who approves', () => {
    expect(row('approverOfUnit', {}, { approverOf: { id: EUROPE, name: 'Europe' } })).toEqual({ above: ['Somebody else', null], here: ['Somebody of Europe', null], isSame: false })
  })
  test('content: here stands only what comes on top', () => {
    const [cards, names] = [{ kind: 'card', place: 'to_model', rule: 'hide' }, { kind: 'name', place: 'to_system', rule: 'refuse' }]
    expect(row('content', { content: [cards] }, { content: [cards, names] })).toEqual({ above: ['1 more: stricter', ['Card numbers, what a model reads: Hidden']], here: ['1 more: stricter', ['Names of people, what goes out: Refused']], isSame: false })
    expect(row('content', { content: [cards] }, { content: [cards] }).isSame).toBe(true)
  })
})

describe('writing', () => {
  test('the set of the layer that the person writes, and an empty one before anybody wrote', () => {
    const rules = { ...NOTHING, models: ['a'] }
    const sets = [{ layer: 'given' as const, number: 3, rules, by: null, at: null }]
    expect(setOf(rulesOf({ sets }))).toMatchObject({ number: 3, rules })
    expect(setOf(rulesOf({ sets, writes: { layer: 'own', budgetOnly: false } }))).toEqual({ number: 0, rules: NOTHING })
  })
  test('content: nothing looser than above can be chosen', () => {
    const above = [{ kind: 'card', place: 'to_model', rule: 'hide' }]
    expect(rulesFor([], 'card', 'to_model')).toEqual([...STRICTER_RULES])
    const left = rulesFor(above, 'card', 'to_model')
    expect(left).toContain('hide')
    expect(left).not.toContain('note')
  })
  test('content: the next line is about something that is not there yet, and there is an end', () => {
    const all: StudioUnitContent[] = []
    for (let next = nextContent(all, []); next; next = nextContent(all, [])) all.push(next)
    expect(all).toHaveLength(CONTENT_SHAPES.length * CONTENT_PLACES.length)
    // the kinds of GRD-7 come with their group, and one that is written already can stay
    expect(kindsFor(true)).toEqual(CONTENT_SHAPES)
    expect(kindsFor(false)).toEqual(CONTENT_SHAPES.filter((kind) => !['link', 'date', 'time', 'age', 'device_number', 'town', 'country', 'region', 'organisation', 'job'].includes(kind)))
    expect(kindsFor(false, 'date').filter((kind) => !kindsFor(false).includes(kind))).toEqual(['date'])
    expect(new Set(all.map(({ kind, place }) => `${kind} ${place}`)).size).toBe(all.length)
  })
  test('looser than above: which names, or how much', () => {
    const said = (field: string, names: readonly string[]) => {
      const problem = ruleProblem(t, new PlatformApiError({ status: 400, code: 'validation_failed', message: 'x', details: { reason: 'looser', field, names } }))
      return t(problem.key, problem.values)
    }
    expect(said('rules.models', ['gpt-a', 'gpt-b'])).toStartWith('The rules above do not allow gpt-a and gpt-b.')
    expect(said('rules.connections', [mail.id])).toStartWith(`The rules above do not allow ${mail.name}.`)
    expect(said('rules.monthUsd', ['4000'])).toStartWith('The budget above is 4,000 USD a month')
    expect(said('rules.content', [])).toStartWith('The rules above are stricter')
    expect(ruleProblem(t, new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason: 'changed_meanwhile' } })).key).toBe('studio.unit.refused.meanwhile')
  })
})

describe('whether a set says what somebody wrote', () => {
  const limit = { per: 'hour', what: 'money', amount: '20', atEnd: 'slow', timeZone: null } as const
  test('in any order, and however the amount was typed', () => {
    const rules = { ...NOTHING, models: ['a', 'b'], monthUsd: '4000.5', limits: [limit, { ...limit, per: 'day' as const, timeZone: 'UTC' }] }
    expect(isSaidIn(rules, { models: ['b', 'a'] })).toBe(true)
    expect(isSaidIn(rules, { monthUsd: '4000.50' })).toBe(true)
    expect(isSaidIn(rules, { limits: [{ ...limit, per: 'day', timeZone: 'UTC' }, { ...limit, amount: '20.00' }] })).toBe(true)
  })
  test('anything else is somebody else’s', () => {
    const rules = { ...NOTHING, models: ['a', 'b'], monthUsd: '4000', limits: [limit] }
    expect(isSaidIn(rules, { models: ['a'] })).toBe(false)
    expect(isSaidIn(rules, { models: null })).toBe(false)
    expect(isSaidIn(rules, { monthUsd: '400' })).toBe(false)
    expect(isSaidIn(rules, { limits: [limit, { ...limit, per: 'day', timeZone: 'UTC' }] })).toBe(false)
    expect(isSaidIn(rules, { limits: [{ ...limit, atEnd: 'warn' }] })).toBe(false)
    expect(isSaidIn(rules, { monthUsd: '4000', limits: [] })).toBe(false)
  })
})
