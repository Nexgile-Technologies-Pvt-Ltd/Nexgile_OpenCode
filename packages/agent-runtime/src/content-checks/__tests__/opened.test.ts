/** What a step `protect` has opened (STP-1), among the hidden values: who gets it back, what the rules of the area say about it, and that it stays a sign when a system says it again. */
import { describe, expect, test } from 'bun:test'
import { type ContentKind, type Json, KINDS_FOR_AGENTS, KINDS_FOR_WORK } from '../../contracts/index.ts'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../index.ts'
import { markOf } from '../opened.ts'

const CASE = { areaId: 'finance', caseId: 'case-1' }
const IBAN = 'DE89370400440532013000'

async function opened(policy: unknown = {}) {
  const content = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => parseContentPolicy(policy) })
  const signs = await content.keepOpened!({ ...CASE, values: [{ value: 5200.5, kind: 'opened' }, { value: IBAN, kind: 'opened' }, { value: 'Vera Vogel', kind: 'readable' }, { value: true, kind: 'opened' }, { value: 12, kind: 'opened' }] })
  const [pay, iban, name, yes, days] = signs as [string, string, string, string, string]
  const reveal = async (value: Json, kinds?: readonly ContentKind[], of = CASE) => (await content.reveal({ ...of, value, ...(kinds && { kinds }) })).value as Json
  return { content, signs, pay, iban, name, yes, days, reveal }
}

test('each value has a sign of its own, the same one when it is opened again, and none says what is in it', async () => {
  const { content, signs } = await opened()
  expect(new Set(signs).size).toBe(5)
  expect(signs.map((sign) => sign.replace(/\d+ [a-z]{5}/, ''))).toEqual(['[opened ]', '[opened ]', '[readable ]', '[opened ]', '[opened ]'])
  expect(await content.keepOpened!({ ...CASE, values: [{ value: IBAN, kind: 'opened' }, { value: 5200.5, kind: 'opened' }] })).toEqual([signs[1]!, signs[0]!])
  // 5200.5 as a text is another value than the number
  expect((await content.keepOpened!({ ...CASE, values: [{ value: '5200.5', kind: 'opened' }] }))[0]).not.toBe(signs[0]!)
})

describe('who gets the value back', () => {
  test('the work itself, as the number or the yes that it was, and in a text as its words', async () => {
    const { reveal, pay, iban, yes, name } = await opened()
    expect(await reveal({ pay, yes, list: [iban], text: `Pay ${pay} to ${iban}, ${name}.` }, KINDS_FOR_WORK)).toEqual({ pay: 5200.5, yes: true, list: [IBAN], text: `Pay 5200.5 to ${IBAN}, Vera Vogel.` })
  })

  test('an agent only what the package lets it read, and whoever says nothing gets none of it', async () => {
    const { reveal, pay, name } = await opened()
    expect(await reveal({ pay, name }, KINDS_FOR_AGENTS)).toEqual({ pay, name: 'Vera Vogel' })
    expect(await reveal({ pay, name })).toEqual({ pay, name })
  })

  test('no other case, also when somebody writes the sign there', async () => {
    const { reveal, pay, name } = await opened()
    for (const of of [{ ...CASE, caseId: 'case-2' }, { ...CASE, areaId: 'sales' }]) expect(await reveal({ pay, name }, KINDS_FOR_WORK, of)).toEqual({ pay, name })
  })
})

describe('the rules of the area', () => {
  const places = (rule: string) => ({ places: { to_system: { iban: rule } } })
  const out = async (policy: unknown, more: object = {}) => {
    const world = await opened(policy)
    return { ...world, answer: await world.content.check({ ...CASE, place: 'to_system', value: { to: world.iban, amount: world.pay }, ...more }) }
  }

  test('decide about what is behind the sign when it leaves, and what is kept has the sign all the same', async () => {
    const refused = await out(places('refuse'))
    expect(refused.answer).toMatchObject({ verdict: 'refuse', value: { to: refused.iban, amount: refused.pay } })
    expect(refused.answer.found).toMatchObject([{ kind: 'iban', count: 1, paths: ['/to'] }])
    expect(JSON.stringify(refused.answer)).not.toContain(IBAN)
    const asks = await out(places('ask'))
    expect([asks.answer.verdict, JSON.stringify(asks.answer).includes(IBAN)]).toEqual(['ask', false])
    expect((await out(places('note'))).answer).toMatchObject({ verdict: 'pass', found: [{ kind: 'iban', count: 1 }] })
  })

  test('look at a sign that is not from here as at any other text', async () => {
    const { content } = await opened(places('refuse'))
    const answer = await content.check({ ...CASE, caseId: 'case-2', place: 'to_system', value: { to: '[opened 2 kfzqt]' } })
    expect([answer.verdict, answer.found]).toEqual(['pass', []])
  })
})

describe('a system that says again what it was given', () => {
  const said = async (value: Json, sent: (world: Awaited<ReturnType<typeof opened>>) => Json) => {
    const world = await opened()
    return { ...world, value: (await world.content.check({ ...CASE, place: 'from_outside', value, sent: sent(world) })).value as Json }
  }

  test('gets the sign there again, as a number, in a text and as the name of a field', async () => {
    const { value, pay, name } = await said({ booked: 5200.5, text: 'Paid 5200.5 to Vera Vogel.', 'Vera Vogel': 'ok' }, ({ pay, name }) => ({ pay, name }))
    expect(value).toEqual({ booked: pay, text: `Paid ${pay} to ${name}.`, [name]: 'ok' })
  })

  test('but not where the same digits are a part of something else, nor for a short one, which stands in half of all answers', async () => {
    const value = { a: 5200.51, b: '15200.5', c: '2026-5200.5', d: 'Vera Vogelsang', n: 12, m: 'in 12 days' }
    expect((await said(value, ({ pay, name, days }) => [pay, name, days])).value).toEqual(value)
  })

  test('and not what it was never given: a word that everybody writes is no secret by that', async () => {
    const value = { country: 'Germany', booked: 5200.5 }
    expect((await said(value, ({ iban }) => ({ iban }))).value).toEqual(value)
  })
})

test('what of it stands in a text that somebody writes is found by its value, a short one only when it was given', async () => {
  const { content, pay, iban, days } = await opened()
  const known = async (value: Json, sent?: Json) => await content.knownIn({ ...CASE, value, ...(sent !== undefined && { sent }) })
  expect(await known(`Is ${IBAN} right?`)).toEqual([iban])
  expect(await known('It takes 12 days, and 5200.5 in all')).toEqual([])
  expect((await known('It takes 12 days, and 5200.5 in all', [days, pay])).sort()).toEqual([pay, days].sort())
})

test('a file that is written with opened values has a mark, and agents read it only when they may read all of them', async () => {
  const { pay, name } = await opened()
  expect(markOf({ a: 'nothing', b: '[bank account 1 kfzqt]' })).toBeUndefined()
  expect([markOf([`for ${name}`]), markOf({ a: [name], b: `x ${pay}` }), markOf(pay)]).toEqual([{ agents: true }, { agents: false }, { agents: false }])
})
