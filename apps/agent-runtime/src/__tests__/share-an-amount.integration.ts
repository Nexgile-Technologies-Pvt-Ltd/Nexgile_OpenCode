/**
 * An invoice goes to three cost centres, and no cent is missing (docs/agents/share-an-amount.md), with a whole program and the files that the guide shows: a
 * workflow that splits it, one that makes a plan for instalments, and an agent that has the rule of the guide as a tool.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { type Heard, helpdeskIn, filesOfArea, HelpdeskWorld, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const GUIDE = readFileSync(resolve(import.meta.dir, '../../../../docs/agents/share-an-amount.md'), 'utf8').replaceAll('\r\n', '\n')
const EXAMPLES = [...GUIDE.matchAll(/```yaml\n([\s\S]*?)```/g)].map(([, text]) => text!)
const example = (begin: string): string => EXAMPLES.find((text) => text.startsWith(begin))!
const indented = (text: string) => text.trimEnd().split('\n').map((line) => `  ${line}`).join('\n')
const INSTALMENTS = `id: instalments
title: A plan for instalments
time_zone: Europe/Berlin
triggers: [{ id: by-hand, kind: manual }]
case: { key: "\${run.id}" }
deadline: 1d
input:
  type: object
  properties:
    total: { type: string, format: decimal, currency: EUR }
    first: { type: string, format: date }
  required: [total, first]
steps:
${indented(example('- id: plan'))}
  - id: over
    title: The plan is there
    kind: end
    result: planned
output: { instalments: "\${steps.plan.output.instalments}" }
`

const desk = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let talker: Talker
let otto: Awaited<ReturnType<typeof addPerson>>
let agent: (heard: Heard) => Says = () => 'Good morning.'
beforeAll(async () => {
  t = await createInstallation(desk.settings)
  program = await t.start({ fetch: desk.fetch })
  invoice('100.00', 'INV-100')
  desk.script = (heard) => agent(heard)
  const files = filesOfArea()
  const put = (path: string, text: string) => files.set(path, new TextEncoder().encode(text))
  put('workflows/split-an-invoice.yaml', example('id: split-an-invoice'))
  put('workflows/instalments.yaml', INSTALMENTS)
  put('ontology/rules/split-over-centres.yaml', example('id: split-over-centres'))
  put('policies/split-an-invoice.cedar', 'permit (principal == Workflow::"split-an-invoice", action == Action::"get-invoice", resource);\n')
  await helpdeskIn(program, { files, change: { 'agents/refunds.yaml': ['tools: [read:get-invoice,', 'tools: [rule:split-over-centres, read:get-invoice,'] } })
  talker = new Talker(() => program, await addPerson(program, 'Jonas', { finance: ['employee'] }))
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  const { id: sponsor } = await addPerson(program, 'Olga', { finance: ['builder'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await program.runtime.identities.put('finance', { kind: 'workflow', package: 'helpdesk', id: 'split-an-invoice', sponsor, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  expect(given.kind).not.toBe('refused')
})
afterAll(async () => {
  await t?.drop()
  await desk.stop()
})

/** An invoice has one case, so each test has its own. */
let count = 0
function invoice(amount: string, invoiceId = `INV-9${++count}`): string {
  desk.invoices.set(invoiceId, { invoiceId, customerId: 'C-1', amount, status: 'open' })
  return invoiceId
}
const runs = async (workflow: string, input: object) => {
  const { status, body } = await call(program, otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input })
  expect([status, body.error]).toEqual([201, undefined])
  const at = `${AREA}/runs/${body.runId}`
  await until('the run has ended or asks', async () => ['done', 'failed', 'waiting'].includes((await call(program, otto, 'GET', at)).body.state))
  const { state } = (await call(program, otto, 'GET', at)).body
  const events = (await call(program, otto, 'GET', `${at}/events`)).body.events.map(({ event }: any) => event)
  return { state, events, output: events.find(({ type }: any) => type === 'run.finished')?.output }
}
const centres = (...shares: string[]) => shares.map((share, index) => ({ centre: `KST-${index + 1}`, share }))
const split = async (amount: string, ...shares: string[]) => {
  const { state, output } = await runs('split-an-invoice', { invoiceId: invoice(amount), centres: centres(...shares) })
  return state === 'done' ? output.lines.map((line: any) => line.amount) : state
}

describe('a workflow', () => {
  test('gives each cost centre its part, and together they are the invoice', async () => {
    const { state, output } = await runs('split-an-invoice', { invoiceId: 'INV-100', centres: centres('1', '1', '1') })
    expect([state, output]).toEqual(['done', { lines: [{ centre: 'KST-1', share: '1', amount: '33.34' }, { centre: 'KST-2', share: '1', amount: '33.33' }, { centre: 'KST-3', share: '1', amount: '33.33' }] }])
    expect(await split('100.00', '50', '30', '20')).toEqual(['50.00', '30.00', '20.00'])
    expect(await split('100.00', '10', '20')).toEqual(['33.33', '66.67'])
    expect(await split('100.00', '0.5', '0', '0.25')).toEqual(['66.67', '0.00', '33.33'])
    // the credit note gives back what each has paid
    expect(await split('-100.00', '1', '1', '1')).toEqual(['-33.34', '-33.33', '-33.33'])
  })

  test('stops and says why when a part of the amount would go nowhere', async () => {
    for (const [shares, said] of [[['0', '0'], 'is 0 in every item, so nobody gets the amount'], [['-1', '2'], 'is below zero']] as const) {
      const { state, events } = await runs('split-an-invoice', { invoiceId: invoice('100.00'), centres: centres(...shares) })
      expect([shares, state]).not.toEqual([shares, 'done'])
      expect(JSON.stringify(events)).toContain(said)
    }
    // an empty list does not even begin
    expect((await call(program, otto, 'POST', `${AREA}/workflows/split-an-invoice/runs`, { input: { invoiceId: invoice('100.00'), centres: [] } })).status).toBe(400)
  })

  test('makes a plan for instalments, with a day for each', async () => {
    const { output } = await runs('instalments', { total: '1000.00', first: '2027-01-31' })
    const { instalments } = output as { instalments: { amount: string; due: string }[] }
    expect(instalments.slice(0, 5)).toEqual([{ amount: '83.34', due: '2027-01-31' }, { amount: '83.34', due: '2027-02-28' }, { amount: '83.34', due: '2027-03-31' }, { amount: '83.34', due: '2027-04-30' }, { amount: '83.33', due: '2027-05-31' }])
    expect([instalments.length, instalments.reduce((cents, { amount }) => cents + Math.round(Number(amount) * 100), 0)]).toEqual([12, 100_000])
  })
})

describe('an agent', () => {
  const asks = (amount: string, ...shares: string[]) => ({ tool: 'split-over-centres', input: { amount, centres: centres(...shares) } })

  test('has it as a tool, and answers with what the Runtime has calculated', async () => {
    agent = ({ answers }) =>
      answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-100' } } : answers.length === 1 ? asks('100.00', '1', '1', '1') : 'KST-1 pays EUR 33.34, KST-2 and KST-3 pay EUR 33.33 each.'
    expect(wordsOf(await talker.answer(await talker.begin('Who pays how much of INV-100? All three the same.')))).toContain('33.34')
    const given = desk.heard.at(-1)!.answers.at(-1)!
    expect([...given.matchAll(/"amount":\s*"([^"]+)"/g)].map(([, amount]) => amount)).toEqual(['33.34', '33.33', '33.33'])
  })

  test('hears what is wrong with its shares, and asks again', async () => {
    agent = ({ answers }) => (answers.length === 0 ? asks('100.00', '0', '0') : answers.length === 1 ? { tool: 'split-over-centres', input: { amount: '100.00', centres: [] } } : answers.length === 2 ? asks('100.00', '2', '1') : 'KST-1 pays EUR 66.67.')
    await talker.answer(await talker.begin('And two thirds to KST-1?'))
    const [zero, empty, good] = desk.heard.at(-1)!.answers
    expect(zero).toContain('is 0 in every item, so nobody gets the amount')
    expect(empty).toContain('centres')
    expect(good).toContain('66.67')
  })
})
