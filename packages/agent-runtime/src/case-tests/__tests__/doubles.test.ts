import { afterAll, describe, expect, test } from 'bun:test'
import { processMeaningFinder } from '../../content-checks/index.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { CaseData, CaseShape } from '../build.ts'
import { doublesIn, formOf } from '../doubles.ts'
import { strictFinder } from '../finder.ts'
import type { MadeUpCase } from '../made-up-case.ts'
import { CaseReplacer } from '../replace.ts'

const meanings = processMeaningFinder()
afterAll(() => meanings.close())

interface Told {
  input: JsonObject
  /** By the id of the read. */
  systems?: Array<{ id: string; with?: JsonObject; gave: Json }>
  answers?: Array<{ step: string; answer: 'yes' | 'no'; reason?: string }>
  result?: string
  actions?: Array<{ action: string; with: JsonObject }>
  began?: { y: number; m: number; d: number }
}
async function made({ input, systems = [], answers = [], result = 'refunded', actions = [], began = { y: 2026, m: 11, d: 3 } }: Told, days: number | null = -364): Promise<MadeUpCase> {
  const shape: CaseShape = {
    workflow: 'refund', at: '2025-11-04T09:00:00.000Z', person: null, recorded: systems.map(({ id }) => ({ kind: 'read', id, after: '3s' })), answers: answers.map(({ step, answer }) => ({ step, by: 'clerk', answer, after: '2h' })), memory: [], kept: [], start: [],
    expect: { result, state: 'done', actions: actions.map(({ action }) => ({ action, times: 1 })), kept: [] },
  }
  const data: CaseData = { input, recorded: systems.map(({ with: asked, gave }) => ({ ...(asked && { with: asked }), gave })), answers: answers.map(({ reason }) => ({ ...(reason && { reason }) })), memory: [], kept: [], start: [], expect: { actions: actions.map(({ with: given }) => ({ with: given })), kept: [] } }
  const replacer = new CaseReplacer({ find: strictFinder({ own: [], readable: [] }, meanings), isInPackage: () => false, days, order: 'day_first', near: began })
  return { shape, data: (await replacer.replace(data)) as CaseData, state: replacer.state }
}
const double = async (first: Told, second: Told, days?: number | null) => doublesIn([{ form: formOf(await made(first, days)) }, { form: formOf(await made(second, days)) }])[1]!
const NONE = { of: null, otherwise: null }

const petra: Told = {
  input: { from: 'petra.klein@web-post.test', letter: 'Sehr geehrte Damen und Herren, die Lampe aus Bestellung 4471 vom 01.11.2026 kam zerbrochen an. Petra Klein, Lindenstraße 4, 24103 Kiel, Tel. 0431 5550417' },
  systems: [{ id: 'order', with: { order_id: 4471 }, gave: { order_id: 4471, customer: 'Petra Klein', amount: '35.00', created_at: '2026-11-01T09:41:07.123Z' } }],
  answers: [{ step: 'approve', answer: 'yes' }],
  actions: [{ action: 'refund', with: { order_id: 4471, amount: '35.00', message: 'Liebe Frau Klein, wir erstatten Ihnen den Betrag in den nächsten Tagen.' } }],
}
const uwe: Told = {
  input: { from: 'rautenberg.uwe@mailhaus.test', letter: 'Sehr geehrte Damen und Herren, die Lampe aus Bestellung 88120 vom 08.12.2026 kam zerbrochen an. Uwe Rautenberg, Ahornweg 17a, 99084 Erfurt, Tel. +49 361 7770123' },
  systems: [{ id: 'order', with: { order_id: 88120 }, gave: { order_id: 88120, customer: 'Uwe Rautenberg', amount: '35.00', created_at: '2026-12-08T17:02:55Z' } }],
  answers: [{ step: 'approve', answer: 'yes', reason: 'Wie immer.' }],
  actions: [{ action: 'refund', with: { order_id: 88120, amount: '35.00', message: 'Sehr geehrter Herr Rautenberg, das Geld ist auf dem Weg zu Ihnen, und die Lampe dürfen Sie behalten.' } }],
  began: { y: 2026, m: 12, d: 10 },
}

describe('the same case with other names', () => {
  test('another person, order, address and phone, on another day and at another time, with other words of the agent', async () => {
    expect(await double(petra, uwe)).toEqual({ of: 0, otherwise: null })
    // also where the dates could not move
    expect(await double(petra, uwe, null)).toEqual({ of: 0, otherwise: null })
  })
  test('no accents, blanks and capitals make another case of it', async () => {
    expect(await double(petra, { ...petra, input: { letter: String(petra.input.letter).replace('die Lampe', 'die  LAMPE').replace('Lindenstraße', 'Lindenstrasse'), from: petra.input.from! } })).toEqual({ of: 0, otherwise: null })
  })

  const change = (from: string, to: string): Told => JSON.parse(JSON.stringify(uwe).replaceAll(from, to)) as Told
  test.each<[string, Told]>([
    ['another amount', change('35.00', '480.00')],
    ['another thing', change('Lampe', 'Vase')],
    ['the order is three days older', change('08.12.2026', '05.12.2026')],
    ['the system knows another person for this order', { ...uwe, systems: [{ ...uwe.systems![0]!, gave: { order_id: 88120, customer: 'Olga Haferkamp', amount: '35.00', created_at: '2026-12-08T17:02:55Z' } }] }],
    ['somebody of the family has bought it', { ...uwe, systems: [{ ...uwe.systems![0]!, gave: { order_id: 88120, customer: 'Olga Rautenberg', amount: '35.00', created_at: '2026-12-08T17:02:55Z' } }] }],
    ['the system knows another order', { ...uwe, systems: [{ ...uwe.systems![0]!, gave: { order_id: 88121, customer: 'Uwe Rautenberg', amount: '35.00', created_at: '2026-12-08T17:02:55Z' } }] }],
    ['a person said no', { ...uwe, answers: [{ step: 'approve', answer: 'no' }] }],
  ])('%s is another case', async (_, other) => {
    expect(await double(petra, other)).toEqual(NONE)
  })

  test('the same came in and it ended in another way: both stay, and the second one says so', async () => {
    expect(await double(petra, { ...uwe, result: 'refused', actions: [] })).toEqual({ of: null, otherwise: 0 })
    expect(await double(petra, { ...uwe, actions: [{ action: 'refund', with: { order_id: 88120, amount: '30.00', message: 'Weniger.' } }] })).toEqual({ of: null, otherwise: 0 })
  })
  test('an agent that asked one system more has worked on the same case', async () => {
    expect(await double(petra, { ...uwe, systems: [...uwe.systems!, { id: 'customer', with: { email: 'rautenberg.uwe@mailhaus.test' }, gave: { since: 2019 } }] })).toEqual({ of: 0, otherwise: null })
  })
})

test('of many that are the same, the one about which a person has said something stays, and each other one names it', async () => {
  const form = formOf(await made(petra))
  const other = formOf(await made({ ...petra, result: 'refused' }))
  const out = doublesIn([{ form }, null, { form }, { form: other }, { form, isBetter: true }, { form: other }])
  expect(out).toEqual([{ of: 4, otherwise: null }, NONE, { of: 4, otherwise: null }, { of: null, otherwise: 4 }, NONE, { of: 3, otherwise: null }])
})

test('five hundred with the same content are one', async () => {
  const forms = Array.from({ length: 500 }, () => null as unknown as { form: ReturnType<typeof formOf> })
  const one = formOf(await made(petra))
  const out = doublesIn(forms.map(() => ({ form: one })))
  expect(out.filter(({ of }) => of === null)).toHaveLength(1)
  expect(out.filter(({ of }) => of === 0)).toHaveLength(499)
})
