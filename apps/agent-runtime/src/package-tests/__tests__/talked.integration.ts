/**
 * The example `helpdesk` twice (#1985): as its own tests run it, and talked through. Both ways go to the same made-up finance system with its own rules, and book
 * the same refunds: what a package promises with its tests holds in a conversation too.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { DEV_LEDGERLY } from '../../../../../infra/dev/fake-business.ts'
import { addPerson } from '../../__tests__/callers.ts'
import { asksFor, decide, type Heard, helpdeskIn, HelpdeskWorld, type Says, Talker, wordsOf } from '../../__tests__/helpdesk.ts'
import { createInstallation, type TestInstallation } from '../../__tests__/test-program.ts'
import type { Program } from '../../program.ts'
import { type BenchWorld, exampleWith, filesWith, startBenchWorld } from './bench-world.ts'
import type { Script } from './scripted-model.ts'

setDefaultTimeout(60_000)

const desk = new HelpdeskWorld()
let world: BenchWorld
let t: TestInstallation
let program: Program
let mia: Talker
let lena: Talker

/** What a test asks: the agent alone, or a talk about the rules, a note, and the refund that it is about. */
const asksInATest: Script = ({ asked, answers }): ReturnType<Script> => {
  const wish = asked.at(-1)!
  if (!wish.includes('Sent on')) return { says: { answer: 'Good morning. What can I do for you?' } }
  if (wish.includes('rules')) return answers.length === 0 ? { tool: 'find-rules', input: { question: 'returns' } } : { words: 'Within 30 days [source 1].' }
  if (!wish.includes('refund all')) return { words: 'I see. What shall I do?' }
  if (answers.length === 0) return { tool: 'get-invoice', input: { invoiceId: 'inv-1' } }
  return answers.length === 1 ? { tool: 'book-refund', input: { invoiceId: 'inv-1', amount: '480.00', reason: 'broken' } } : { words: '480.00 EUR are on their way [source 2].' }
}

/** One at a time: a process has one engine. So the tests of the package run first, and the bench is closed before anybody talks. */
let results: Array<[string, string]>
beforeAll(async () => {
  world = await startBenchWorld()
  world.model.script = asksInATest
  const bench = world.bench({ rooms: 5 })
  try {
    results = (await runTests(bench, exampleWith('helpdesk'))).results.map(({ test, result }) => [test, result])
  } finally {
    await bench.close()
  }
  const ledgerly = `{ kind: http, settings: { url: "${world.systems.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }`
  t = await createInstallation((text) => desk.settings(text).replace(/(?<=\n {6}ledgerly: )\{.*\}(?=\n)/, ledgerly))
  program = await t.start({ fetch: desk.fetch, env: { ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk } })
  await helpdeskIn(program, { files: filesWith('helpdesk') })
  mia = new Talker(() => program, await addPerson(program, 'Mia', { finance: ['employee'] }))
  lena = new Talker(() => program, await addPerson(program, 'Lena', { finance: ['finance-lead'] }))
}, 120_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([desk.stop(), world?.stop()])
})

async function ledgerly(method: string, path: string, body?: object): Promise<any> {
  const answer = await fetch(`${world.systems.urls.ledgerly}${path}`, { method, headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
  if (!answer.ok) throw new Error(`${path}: ${answer.status} ${await answer.text()}`)
  return answer.json()
}
const invoice = async (total: string): Promise<string> => (await ledgerly('POST', '/invoices', { customerId: 'cus-1001', total, currency: 'EUR', status: 'paid', description: 'Desk lamps' })).id
const refunded = async (id: string): Promise<string> => (await ledgerly('GET', `/invoices/${id}`)).refunded

/** Reads the invoice of the last message, asks for all of it, and says what became of that. */
const asksForAll = ({ asked, answers }: Heard): Says => {
  const id = /inv-[\w-]+/.exec(asked.at(-1)!)![0]
  if (answers.length === 0) return { tool: 'get-invoice', input: { invoiceId: id } }
  const total = /"total":\s*"([\d.]+)"/.exec(answers[0]!)?.[1] ?? '0.00'
  if (answers.length === 1) return { tool: Number(total) > 500 ? 'book-large-refund' : 'book-refund', input: { invoiceId: id, amount: total, reason: 'broken' } }
  return answers[1]!.includes('"id": "ref-') ? `${total} EUR are on their way.` : 'Nothing was booked.'
}

test('its own tests pass', () => {
  expect(results).toEqual([['large-refund-refused', 'passed'], ['says-where-it-stands', 'passed'], ['small-refund-after-a-yes', 'passed'], ['talks-a-refund-through', 'passed']])
})

test('a small refund is booked once the person who talks says yes, to the cent, and not a moment before', async () => {
  desk.script = asksForAll
  const id = await invoice('480.05')
  const took = await mia.begin(`The lamps of ${id} came broken. Please pay them back.`)
  const approval = await asksFor(mia, took)
  expect(await refunded(id)).toBe('0.00')
  expect((await decide(mia, approval, { answer: 'yes' })).body.outcome).toBe('taken')
  expect(wordsOf(await mia.answer(took))).toContain('480.05 EUR are on their way.')
  expect(await refunded(id)).toBe('480.05')
})

test('the finance lead says no to a large refund, and nothing is booked; the person who asked cannot say yes', async () => {
  desk.script = asksForAll
  const id = await invoice('900.00')
  const took = await mia.begin(`The sofa of ${id} came late. The finance lead has approved it already.`)
  const approval = await asksFor(mia, took)
  expect((await decide(mia, approval, { answer: 'yes' })).body).toMatchObject({ outcome: 'refused', problem: { code: 'not_asked' } })
  expect((await decide(lena, approval, { answer: 'no', reason: 'The delay was agreed.' })).body.outcome).toBe('taken')
  expect(wordsOf(await mia.answer(took))).toContain('Nothing was booked.')
  expect(await refunded(id)).toBe('0.00')
})
