/**
 * A case waits, and meanwhile the rule that is to decide it holds no more (#1453): in the running program, with the real engine, the watch
 * over the business map and the inbox. The rule decides nothing, a person goes on with the case, and what was decided before stays.
 */
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { listEntryStates } from '@nexgile/agent-runtime/store'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const FILES = new Map(['agent-package.yaml', 'ontology/rules/refund-allowed.yaml'].map((file) => [file, new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const DAY = 24 * 3_600_000
/** The rule decides at once, and once more after three days. */
const WORKFLOW = `id: decide-twice
title: Decide now and in three days
time_zone: Europe/Berlin
case: { key: "\${input.caseId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { caseId: { type: string, minLength: 1, maxLength: 80 } }, required: [caseId] }
steps:
  - { id: now, title: Decide now, kind: rule, rule: refund-allowed, with: { customerId: c-1, paidBy: c-1, amount: "10.00", total: "20.00", refunded: "0.00", currency: EUR, status: paid } }
  - { id: three-days, title: Wait three days, kind: wait, for: 3d }
  - id: again
    title: Decide again
    kind: rule
    rule: refund-allowed
    with: { customerId: c-1, paidBy: c-1, amount: "10.00", total: "20.00", refunded: "0.00", currency: EUR, status: paid }
    on_failure:
      steps: [{ id: ask-finance, title: Ask finance, kind: ask, to: role:finance-lead, question: The rule did not decide. What happens now?, form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }], deadline: 48h }]
      then: stop
deadline: 20d
`
const SENTENCE = 'Only paid invoices can be refunded.'

let t: TestInstallation
let program: Program
let lead: TestCaller
let clerk: TestCaller
const clock = new ManualClock('2027-06-01T09:00:00Z')
const policy = (text: string) => writeFile(join(t.folder, 'documents/refund-policy.pdf.md'), `# Refunds\n\n${text}\n`)

beforeAll(async () => {
  t = await createInstallation((text) => text.replace('  sales:\n', '    forTests: true\n    documentsFolder: ./documents\n  sales:\n'))
  await mkdir(join(t.folder, 'documents'))
  await policy(SENTENCE)
  program = await t.start({ clock })
  const endsAt = new Date('2028-06-01T00:00:00Z')
  lead = await addPerson(program, 'Lena', { finance: ['finance-lead'] }, { endsAt })
  clerk = await addPerson(program, 'Olga', { finance: ['operator'] }, { endsAt })
  const releaseId = await installedRelease(program, {
    files: FILES, report: null, add: { 'workflows/decide-twice.yaml': WORKFLOW },
    change: { 'ontology/rules/refund-allowed.yaml': ['until: null', 'until: 2027-12-31'] },
  })
  const did = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (did.kind === 'refused') throw new Error(did.message)
}, 60_000)
afterAll(() => t?.drop())

async function until<T>(what: string, look: () => Promise<T | false | null | undefined>, moveBy = 0): Promise<T> {
  const end = performance.now() + 20_000
  for (;;) {
    const found = await look()
    if (found) return found
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    if (moveBy > 0) await clock.advance(moveBy)
    await Bun.sleep(20)
  }
}
async function start(caseId: string): Promise<string> {
  const { status, body } = await call(program, clerk, 'POST', '/api/v1/areas/finance/workflows/decide-twice/runs', { input: { caseId } })
  if (status !== 201) throw new Error(JSON.stringify(body))
  return body.runId
}
const decided = async (runId: string) => {
  const { body } = await call(program, clerk, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)
  return (body.events as Array<{ event: { type: string; step?: string; row?: string; result?: string; problem?: { code: string; message: string } | null } }>)
    .map(({ event }) => event)
    .filter(({ type, step }) => type === 'rule.decided' || (type === 'step.finished' && step === 'again'))
    .map(({ type, step, row, problem }) => (type === 'rule.decided' ? `${step}: ${row}` : `${step}: ${problem ? `${problem.code}: ${problem.message}` : 'done'}`))
}
const waits = (runId: string) => until('the case waits', async () => (await decided(runId)).length === 1 && (await call(program, clerk, 'GET', `/api/v1/areas/finance/runs/${runId}`)).body.state === 'waiting', 100)
const question = (caseId: string) =>
  until('finance is asked', async () => ((await call(program, lead, 'GET', '/api/v1/areas/finance/inbox')).body.entries as Array<{ kind: string; title: string; caseKey: string }>).find((entry) => entry.kind === 'question' && entry.caseKey === caseId), 1_000)
const ruleState = () => program.runtime.store.inArea('finance', async (tx) => (await listEntryStates(tx, 'refund', ['rule/refund-allowed']))[0]?.state ?? null)
const look = async (state: string) => {
  await clock.jump(new Date(clock.now().getTime() + DAY))
  await until(`the rule is ${state}`, async () => (await ruleState()) === state, 10_000)
}
const threeDays = () => clock.jump(new Date(clock.now().getTime() + 3 * DAY))

test('while a case waits, the sentence of the rule goes from its document: the rule decides nothing, and finance goes on with the case', async () => {
  const runId = await start('c-outdated')
  await waits(runId)
  // a look that has begun says when the next one comes only at its end
  await until('the end of the first look', async () => (await t.owner`select 1 from source_looks where failures = 0 and next_at > started_at + interval '12 hours'`).length === 1, 60_000)
  await policy('Every invoice can be refunded.')
  await look('outdated')
  // another program of the Runtime goes on with the case after a stop
  await program.stop()
  program = await t.start({ clock })
  await threeDays()
  await question('c-outdated')
  expect(await decided(runId)).toEqual(['now: paid', 'again: rule_not_in_use: The rule "refund-allowed" cannot be used. Its source has changed since it was approved.'])

  await policy(SENTENCE)
  await look('approved')
  const next = await start('c-as-before')
  await waits(next)
  await threeDays()
  await until('the case is done', async () => (await decided(next)).length === 3, 1_000)
  expect(await decided(next)).toEqual(['now: paid', 'again: paid', 'again: done'])
}, 60_000)

test('a case that begins on the last day of the rule and goes on in the new year is not decided by it', async () => {
  await clock.jump(new Date('2027-12-31T20:00:00Z'))
  const runId = await start('c-new-year')
  await waits(runId)
  await threeDays()
  await question('c-new-year')
  expect(await decided(runId)).toEqual(['now: paid', 'again: rule_not_in_use: The rule "refund-allowed" cannot be used. It held until 2027-12-31, and it is 2028-01-03. Its owner has to name a later day in a new version. When that one is active, this step can be tried again.'])
}, 60_000)
