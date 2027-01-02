/**
 * An offer goes to a customer by mail, and in the file of Word are changes that nobody has accepted (#2215). The program, its gateway and the connector are the real
 * ones, and the made-up Gmail keeps what went out: so what counts is what the customer has in the end, and what whoever is asked reads over HTTP and on a card.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionResult, JsonObject } from '@nexgile/agent-runtime/contracts'
import { giveFilesToRun } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { lookAtApproval } from '../inbox/cards/approval.ts'
import { CardWriter } from '../inbox/cards/values.ts'
import { AccountsWorld } from './accounts-world.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { officeKey } from './google-office.ts'
import { handIn } from './handed-in.ts'
import { openRun } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { scopeOf } from './recorded-run.ts'

const MIA = 'member@acme.test'
const MARA = 'mara@hill.test'
const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an offer. }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const MORE = {
  'ontology/reads/find-mails.yaml': `id: find-mails
title: Look for mails
object: invoice
connection: mails
call: { action: find-mails, version: "1", limit: 10 }
input: { type: object, properties: { words: { type: string } } }
output: { type: array, items: { type: object, properties: { subject: { type: string } } } }
${STANDS}`,
  'ontology/actions/send-offer.yaml': `id: send-offer
title: Send an offer
object: invoice
connection: mails
call: { action: send-mail, version: "2" }
input:
  type: object
  properties:
    to: { type: array, items: { type: string, format: email } }
    subject: { type: string }
    text: { type: string }
    files: { type: array, items: { type: string, format: file } }
  required: [to, subject, text, files]
effect: final
undo: null
key: ["\${input.subject}"]
key_sent_as: connection
check: { read: find-mails, expect: "true" }
limit: { count_of: actions, max: 50, per: day, for: area }
approval: { when: never, reason: An offer is looked at before. }
${STANDS}`,
  'workflows/offer.yaml': `id: offer
title: Send an offer
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 30d }
deadline: 5d
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties:
    number: { type: string }
    paper: { type: string, format: file }
  required: [number, paper]
steps:
  - id: send
    title: Send the offer
    kind: action
    action: send-offer
    with: { to: [${MARA}], subject: Your offer, text: Here it is., files: ["\${input.paper}"] }
    on_failure:
      steps:
        - { id: tell, title: Ask what happens now, kind: ask, to: role:finance-lead, question: The offer did not go out. What now?, form: [{ id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }], deadline: 48h, stand_in: role:finance-head }
      then: stop
`,
  'policies/mails.cedar': 'permit (principal == Workflow::"offer", action in [Action::"send-offer", Action::"find-mails"], resource);\n',
}

let world: AccountsWorld
let lena: TestCaller
let olivia: TestCaller
let key: Record<string, string> = {}

beforeAll(async () => {
  world = await AccountsWorld.open(
    (_, { url }) => `      mails: { kind: app, settings: { app: google-workspace, sign_in: { service_account: { acts_for: [${MIA}] } }, made_up: "${url}" }, secret: { env: GOOGLE_KEY }, test: true }`,
    async (apps) => (key = await officeKey(apps)),
  )
  lena = await addPerson(world.program, 'Lena', { finance: ['operator'] })
  olivia = await addPerson(world.program, 'Olivia', { finance: ['administrator'] })
}, 60_000)
afterAll(() => world?.drop())

/** A run with these files, which its workflow sends to somebody. */
async function offers(...names: string[]) {
  const { program } = world
  const { runtime } = program
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
  const releaseId = await installedRelease(program, { files, add: MORE, change: { 'connections.yaml': ['connections:\n', 'connections:\n  mails: { kind: app, app: google-workspace, title: The mailbox, access: itself }\n'] } })
  const runId = await openRun(program, { release: { id: releaseId, package: 'refund' } })
  await world.t.owner`update runs set workflow = 'offer' where id = ${runId}`
  const scope = await scopeOf(program, runId)
  await openConnections(runtime.store, 'finance', (await runtime.releases.load('finance', scope.releaseDigest))!)
  const given = await Promise.all(names.map(async (name) => (await handIn(program, name, fixture(name))).id))
  await runtime.store.inArea('finance', (tx) => giveFilesToRun(tx, given.map((id) => ({ id, field: 'paper' })), { runId, caseId: scope.caseId }), 'test')
  const subject = `Offer ${crypto.randomUUID()}`
  const send = (to: string, approvalId?: string): Promise<ActionResult> => {
    const input: JsonObject = { to: [to], subject, text: 'Here it is.', files: given }
    return runtime.gateway.act({ scope, requestKey: `send-${to}`, tool: { kind: 'action', id: 'send-offer' }, input, agentId: null, forPerson: null, observationIds: [], ...(approvalId !== undefined && { approvalId }) })
  }
  const arrived = (): string[] => JSON.stringify(world.apps.state('google')).split(subject).slice(1)
  return { runId, send, arrived, files: given }
}
const approval = (id: string) => `/api/v1/areas/finance/approvals/${id}`
const notesOf = async (id: string, language: 'en' | 'de'): Promise<string> => {
  const now = await lookAtApproval(world.program.runtime, { areaId: 'finance', channel: 'teams' as const, personId: lena.id, about: 'approval' as const, id, language, onlyName: false }, new CardWriter(language, 'Europe/Berlin', new Date()), { approvals: 'all', alsoForGood: true, questions: true, tellsWhatWaits: true }, false)
  if (now.kind !== 'open') throw new Error(now.kind)
  return now.card.notes.join('\n')
}

test('the offer waits, whoever decides reads what the customer could open, and after a yes it goes out as it is', async () => {
  const { runId, send, arrived, files } = await offers('word-changes.docx', 'excel-hidden.xlsx')
  const asked = await send(MARA)
  if (asked.kind !== 'waiting') throw new Error(JSON.stringify(asked))
  expect(arrived()).toEqual([])
  const { body } = await call(world.program, lena, 'GET', approval(asked.approvalId))
  expect(body).toMatchObject({
    askedBy: 'content-check', role: 'operator', you: { may: true },
    // agents read no workbooks in this area, so nobody knows its words. What goes along in it is known all the same
    inFiles: [
      { id: files[0], name: 'word-changes.docx', found: [], isUnread: false, beside: [{ what: 'open_changes', count: 2, names: [], inside: null }] },
      { id: files[1], name: 'excel-hidden.xlsx', found: [], isUnread: true, beside: [{ what: 'hidden_sheets', count: 2, names: ['Rates 2025', 'Lists'], inside: null }, { what: 'hidden_cells', count: 1, names: ['Rates'], inside: null }] },
    ],
  })
  expect(await notesOf(asked.approvalId, 'en')).toContain('The file "word-changes.docx" goes to somebody outside, and more is in it than its pages show: 2 changes that nobody has accepted. Whoever gets it can read that.')
  expect(await notesOf(asked.approvalId, 'de')).toContain('in ihr steht mehr, als ihre Seiten zeigen: 2 ausgeblendete Blätter („Rates 2025“ und „Lists“) und ausgeblendete Zeilen oder Spalten („Rates“). Wer sie bekommt, kann das lesen.')

  expect((await call(world.program, lena, 'POST', `${approval(asked.approvalId)}/decide`, { answer: 'yes' })).body).toMatchObject({ outcome: 'taken' })
  expect(await send(MARA, asked.approvalId)).toMatchObject({ kind: 'done' })
  expect(arrived().length).toBeGreaterThan(0)
  // what she has seen is kept with her yes
  const [{ saw }] = (await call(world.program, lena, 'GET', approval(asked.approvalId))).body.decisions
  expect(saw).toContain(`Goes to somebody outside with more in it than its pages show (2 × hidden_sheets`)
  const { events } = (await call(world.program, lena, 'GET', `/api/v1/areas/finance/runs/${runId}/events`)).body
  const checks = events.map(({ event }: { event: { type: string } }) => event).filter(({ type }: { type: string }) => type === 'content.checked')
  expect(checks).toMatchObject([
    { v: 3, verdict: 'ask', beside: [{ what: 'open_changes', rule: 'approval', count: 2 }] },
    { v: 3, verdict: 'ask', beside: [{ what: 'hidden_sheets', rule: 'approval', count: 2 }, { what: 'hidden_cells', rule: 'approval', count: 1 }] },
  ])
  // the name of a sheet can be that of a person. It stands only in what she saw, beside the values of the call
  expect(JSON.stringify(checks)).not.toContain('Rates')
}, 60_000)

test('to a colleague it goes at once, and a letter with nothing in it goes to the customer at once', async () => {
  const inside = await offers('word-changes.docx')
  expect(await inside.send('editor@acme.test')).toMatchObject({ kind: 'done' })
  const clean = await offers('signatures.docx')
  expect(await clean.send(MARA)).toMatchObject({ kind: 'done' })
  expect(clean.arrived().length).toBeGreaterThan(0)
}, 60_000)

test('the settings file of an area says what follows: only a line in the record, or nothing of it goes out', async () => {
  const begin = async (rules: string): Promise<void> => {
    await world.program.stop()
    world.program = await world.t.start({ fetch: (url, init) => fetch(url, init), env: { ...world.t.env, ...key } }, world.t.settings((text) => text.replace('    connections:\n', `    content: { filesToOutside: ${rules} }\n$&`)))
  }
  const held = async () => (await call(world.program, olivia, 'GET', '/api/v1/areas/finance')).body.content.filesToOutside
  expect(await held()).toEqual({ open_changes: 'approval', comments: 'approval', hidden: 'approval', speaker_notes: 'approval' })

  await begin('{ open_changes: note }')
  expect(await held()).toEqual({ open_changes: 'note', comments: 'approval', hidden: 'approval', speaker_notes: 'approval' })
  const noted = await offers('word-changes.docx')
  expect(await noted.send(MARA)).toMatchObject({ kind: 'done' })

  await begin('{ open_changes: refuse }')
  const kept = await offers('word-changes.docx')
  expect(await kept.send(MARA)).toMatchObject({ kind: 'refused', code: 'content', message: expect.stringContaining('holds changes that nobody has accepted. Somebody outside would see that') })
  expect(kept.arrived()).toEqual([])
}, 90_000)
