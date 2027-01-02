/**
 * On Monday Anna writes that the lamp came broken, and on Tuesday the workflow for open invoices reminds her to pay for it (#2215, docs/agents/letters-that-wait.md), in the whole program over HTTP:
 * whoever decides reads that her letter waits, and finds its run when they may see it. What counts is in `packages/agent-runtime/src/gateway/__tests__/letters-that-wait.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { askedFiles } from './asked-letters.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, LETTER_ACTION } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const LETTER = 'Hello,\n\nthe lamp that I have bought from you came broken. Please send me a new one.\n\nKind regards\nAnna Weber'
const PAY = 'Dear Anna Weber, your invoice is still open. Please pay within seven days.'

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
const who = {} as Record<'max' | 'bo' | 'lea', TestCaller>
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, files]'))
  program = await t.start({ fetch: world.fetch })
  const files = askedFiles()
  const put = (path: string, text: string) => files.set(path, new TextEncoder().encode(text))
  put('ontology/actions/remind.yaml', LETTER_ACTION.replace('id: write-to-customer', 'id: remind').replace('title: Write to the customer', 'title: Remind the customer').replace(/^approval: .*$/m, 'approval: { when: never, reason: It is only said. }')
    .replace('title: The letter, maxLength: 2000 }', 'title: The letter, maxLength: 2000 }\n    to: { type: string, title: To, maxLength: 200 }'))
  put('workflows/reminds.yaml', `id: reminds
title: Remind of an invoice
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 90d }
deadline: 20d
triggers:
  - { id: by-hand, kind: manual }
input:
  type: object
  properties: { number: { type: string, maxLength: 40 }, to: { type: string, maxLength: 200 }, text: { type: string, maxLength: 2000 } }
  required: [number, to, text]
steps:
  - { id: send, title: Send it, kind: action, action: remind, with: { invoiceId: "\${input.number}", to: "\${input.to}", text: "\${input.text}" }, on_failure: stop }
  - { id: written, title: Written, kind: end, result: written }
`)
  const cedar = 'policies/helpdesk.cedar'
  put(cedar, `${new TextDecoder().decode(files.get(cedar))}\npermit (principal == Workflow::"reminds", action == Action::"remind", resource);\n`)
  await helpdeskIn(program, { files })
  who.max = await addPerson(program, 'Max', { finance: ['operator'] })
  who.bo = await addPerson(program, 'Bo', { finance: ['approver', 'operator', 'finance-head', 'finance-lead'] })
  who.lea = await addPerson(program, 'Lea', { finance: ['auditor'] })
  const { identities, clock } = program.runtime
  const end = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'asked'], ['workflow', 'reminds'], ['agent', 'clerk']] as const) {
    const given = await identities.put('finance', { kind, package: 'helpdesk', id, sponsor: who.bo.id, until: end, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
    if (given.kind === 'refused') throw new Error(given.message)
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.script = () => JSON.stringify({ answer: 'Dear Anna Weber, a new lamp is on its way to you.' })
})

const get = async (path: string, by = who.bo) => (await call(program, by, 'GET', `${AREA}/${path}`)).body as any
let number = 0
async function start(workflow: string, input: object): Promise<string> {
  const { status, body } = await call(program, who.max, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { number: `L-${++number}`, ...input } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  return body.runId ?? body.run ?? body.id
}
const asked = async (run: string): Promise<string> => {
  let entry: any
  await until('somebody is asked', async () => (entry = (await get('inbox')).entries.find((one: any) => one.run === run)) !== undefined)
  return entry.id
}
const isOver = (run: string) => until('it is over', async () => (await get(`runs/${run}`, who.max)).state === 'done')
/** Her letter has a run, and its answer waits for a yes. */
async function writes(from: string) {
  const run = await start('asked', { letter: LETTER, from: `Anna Weber <${from}>` })
  return { run, id: await asked(run) }
}
const yes = async (id: string) => expect((await call(program, who.bo, 'POST', `${AREA}/approvals/${id}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken' })

test('whoever decides reads that her letter waits, in which workflow it lies and what this wants, and with the yes it goes out', async () => {
  const letter = await writes('anna@post.test')
  const run = await start('reminds', { to: 'anna@post.test', text: PAY })
  const id = await asked(run)
  const view = await get(`approvals/${id}`)
  expect(view).toMatchObject({
    askedBy: 'unanswered-check', alsoBy: [],
    letterWaits: { wants: [{ what: 'money', sentence: 'Dear Anna Weber, your invoice is still open.' }, { what: 'day', sentence: 'Please pay within seven days.' }], letters: [{ writtenAt: expect.any(String), stands: 'open', by: 'writer', run: { id: letter.run, workflowTitle: 'Answer a letter' } }], more: 0 },
  })
  // somebody who sees no values reads nothing of it
  const theirs = await get(`approvals/${id}`, who.lea)
  if (theirs.values !== 'shown') expect(theirs.letterWaits ?? null).toBeNull()
  await yes(id)
  await isOver(run)
})

test('her letter was answered: the reminder goes out, and nobody is asked', async () => {
  const letter = await writes('cara@post.test')
  await yes(letter.id)
  await isOver(letter.run)
  await isOver(await start('reminds', { to: 'cara@post.test', text: PAY }))
  // and so does one to somebody who has written nothing, and a message that wants nothing
  await writes('dora@post.test')
  await isOver(await start('reminds', { to: 'erik@post.test', text: PAY }))
  await isOver(await start('reminds', { to: 'dora@post.test', text: 'Dear Dora Winter, your parcel has left us today and is with you on Friday. You can see on the page of the carrier where it is. We wish you a good start into the new year.' }))
})

test('nobody reads out of a copy of the database who has written', async () => {
  await writes('fay@post.test')
  const rows = await t.owner`select * from letters_waiting where is_writer`
  expect(rows.length).toBeGreaterThan(0)
  expect(JSON.stringify(rows)).not.toMatch(/post\.test|weber/iu)
})
