/**
 * A file goes to somebody outside, and something is in it that stands on none of its pages (#2215, docs/agents/files.md): open changes, comments, hidden sheets, the
 * notes of a speaker. Real files of Word, Excel and PowerPoint, the real gateway with its database, and a made-up mailbox that keeps what went out.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Action, AgentPackage, DataSchema, Read } from '@nexgile/agent-spec/schema'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, NOTHING_ASKED, rulesForFiles } from '../../content-checks/index.ts'
import type { ActionRequest, ActionResult, AskReason, JsonObject, RunScope, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { filePlaces, Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { StoredCaseFiles, StoredFilesToSend } from '../../people/index.ts'
import { giveFilesToRun } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { Recipients } from '../recipients.ts'
import { refundsPackage } from './package.ts'
import { type GatewayWorld, gatewayWorld } from './world.ts'

const words = { type: 'string', maxLength: 200 } as const
const FILE = { type: 'string', format: 'file' } as const
const MAIL = { type: 'object', properties: { to: { type: 'array', items: { type: 'string', format: 'email' } }, recipient: words, subject: words, paper: FILE, more: { type: 'array', items: FILE } }, required: ['subject'] } as unknown as DataSchema
/** Of the company, as the people of the area are, and a customer. */
const [OURS, MARA] = ['anna@contoso.test', 'mara@hill.test']

/** Keeps what went out. */
class MadeUpMailbox implements ToolConnector {
  readonly kind = 'app'
  sent: Array<{ to: unknown; files: string[] }> = []
  reasons: AskReason[] = []
  ours: string[] = []
  opens: ToolConnector['opens'] = ({ input }) => filePlaces(MAIL, input).map(({ id }) => String(id))
  asksFirst: ToolConnector['asksFirst'] = () => this.reasons
  seeEachOther: ToolConnector['seeEachOther'] = ({ input }) => ({ addresses: [input.to].flat().map(String), ours: this.ours })
  answered: ToolConnector['answered'] = { isFor: ({ action }: { action?: string }) => action === 'answer-mail', since: async () => ({ kind: 'done', output: { answers: [] }, at: '2027-01-04T09:00:00.000Z', version: null, more: false, notes: [] }) } as unknown as ToolConnector['answered']
  read = async (): Promise<ToolOutcome> => ({ kind: 'done', output: { count: 1 }, at: '2027-01-04T09:00:00.000Z', version: null, more: false, notes: [] })
  async write({ input, files }: ToolCall): Promise<ToolOutcome> {
    this.sent.push({ to: input.to ?? null, files: [...(files?.values() ?? [])].map(({ name }) => name) })
    return { kind: 'done', output: { number: 'M-1' }, at: '2027-01-04T09:00:00.000Z', version: null, more: false, notes: [] }
  }
}

function mailPackage(): AgentPackage {
  const pkg = refundsPackage()
  const { state, source, owner, valid } = pkg.reads['get-invoice'] as unknown as Record<string, unknown>
  const stands = { state, source, owner, valid }
  const action = (id: string, call: string) => ({
    id, title: 'Send a mail', object: 'invoice', connection: 'mail', call: { action: call, version: '1' }, input: MAIL, output: { type: 'object', properties: { number: words }, required: ['number'] }, effect: 'final', undo: null,
    key: ['${input.subject}'], key_sent_as: 'none', check: { read: 'count-mails', expect: '${output.count} > 0', late: '4s' }, limit: { count_of: 'actions', max: 500, per: 'day', for: 'area' }, approval: { when: 'never', reason: 'A test.' }, ...stands,
  })
  const count = { id: 'count-mails', title: 'Count the mails', connection: 'mail', call: { action: 'find-mails', version: '1' }, input: { type: 'object', properties: { subject: words }, required: ['subject'] }, output: { type: 'object', properties: { count: { type: 'integer' } }, required: ['count'] }, ...stands }
  Object.assign(pkg.reads, { 'count-mails': count } as unknown as Record<string, Read>)
  Object.assign(pkg.actions, { 'send-mail': action('send-mail', 'send-mail'), 'answer-mail': action('answer-mail', 'answer-mail') } as unknown as Record<string, Action>)
  pkg.connections!.connections.mail = { kind: 'app', app: 'google-workspace', access: 'itself' } as never
  pkg.agents['refund-agent']!.tools.push('action:send-mail', 'action:answer-mail')
  return pkg
}

let w: GatewayWorld
let files: Files
let box: MadeUpMailbox
let scope: RunScope
let content: ContentPolicy
/** The addresses in what the run has read. */
let read: string[][]
const DAY_MS = 86_400_000

beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  const { store } = w.people.t
  const { of } = w.parts.connectors
  w.parts.connectors = { of: async (area, name) => (name === 'mail' ? box : of(area, name)) }
  files = new Files({ store, keys: w.keys, clock: w.people.clock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => { throw error } })
  w.parts.filesToSend = new StoredFilesToSend({ store, keys: w.keys, texts: new StoredCaseFiles({ store, keys: w.keys }), rulesFor: async () => rulesForFiles(content), toOutside: async () => content.filesToOutside })
  w.parts.recipients = new Recipients({ store, said: { together: async () => read } })
  await w.people.sql`update people set email = ${OURS} where id = 'sam'`
  await openConnections(store, 'finance', mailPackage())
}, 30_000)
afterAll(async () => {
  await files?.stop()
  await w?.drop()
})
const begin = async (filesToOutside: Partial<ContentPolicy['filesToOutside']> = {}, policy = NOTHING_ASKED): Promise<void> => {
  content = { ...policy, filesToOutside: { ...DEFAULT_CONTENT_POLICY.filesToOutside, ...filesToOutside } }
  box = new MadeUpMailbox()
  read = []
  Object.assign(w, { package: mailPackage(), content })
  w.people.clock.forward(8 * DAY_MS)
  w.restart()
  scope = await w.newRun()
}
beforeEach(() => begin())

async function given(name: string, bytes: Uint8Array = fixture(name)): Promise<string> {
  const by = { kind: 'person' as const, id: 'sam' }
  const begun = await files.begin({ areaId: 'finance', by, name, size: bytes.length })
  if (begun.kind === 'refused') throw new Error(begun.message)
  const { id } = begun.file
  await files.receive({ areaId: 'finance', id, by, from: 0, bytes: (async function* () { yield bytes })() })
  await files.whenLookedAt('finance', (await files.get('finance', id, by))!, 5_000)
  await w.people.t.store.inArea('finance', (tx) => giveFilesToRun(tx, [{ id, field: 'paper' }], { runId: scope.runId, caseId: scope.caseId }))
  return id
}
let count = 0
const mail = (input: JsonObject, id = 'send-mail', requestKey = `work/${++count}`): ActionRequest => ({ scope, requestKey, tool: { kind: 'action', id }, input: { to: [MARA], subject: `Offer ${count}`, ...input }, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
const askedOf = async (result: ActionResult) => {
  if (result.kind !== 'waiting') throw new Error(`Nobody was asked: ${JSON.stringify(result)}`)
  return (await w.people.approvals.get('finance', result.approvalId))!.request
}
const checked = async () => (await w.events(scope.runId)).filter((event) => event.type === 'content.checked') as unknown as Array<Record<string, unknown>>

describe('a file for somebody outside', () => {
  test.each([
    ['word-changes.docx', [{ what: 'open_changes', count: 2, names: [] }]],
    ['word-comments.docx', [{ what: 'comments', count: 2, names: [] }]],
    ['excel-hidden.xlsx', [{ what: 'hidden_sheets', count: 2, names: ['Rates 2025', 'Lists'] }, { what: 'hidden_cells', count: 1, names: ['Rates'] }]],
    ['slides-notes.pptx', [{ what: 'hidden_slides', count: 1, names: ['3'] }, { what: 'comments', count: 1, names: [] }, { what: 'speaker_notes', count: 1, names: [] }]],
  ])('%s waits for a person, who hears what is in it', async (name, beside) => {
    const paper = await given(name)
    const request = await askedOf(await act(mail({ paper })))
    expect(request).toMatchObject({ askedBy: 'content-check', inFiles: [{ file: paper, found: [], beside }] })
    expect(box.sent).toEqual([])
    const [event] = await checked()
    expect(event).toMatchObject({ verdict: 'ask', place: 'to_system', beside: beside.map(({ what, count }) => ({ what, count, rule: 'approval', paths: ['/paper'] })) })
    // the name of a sheet can be that of a person, and the record is read by many
    expect(JSON.stringify(event)).not.toContain('Rates')
  })

  test('goes out as it is once somebody has said yes, and nobody is asked twice', async () => {
    const asked = mail({ paper: await given('word-changes.docx') })
    const waits = await act(asked)
    if (waits.kind !== 'waiting') throw new Error(JSON.stringify(waits))
    await w.people.approvals.decide({ areaId: 'finance', approvalId: waits.approvalId, person: 'otto', answer: 'yes', reason: null })
    expect(await act({ ...asked, approvalId: waits.approvalId })).toMatchObject({ kind: 'done' })
    expect(box.sent).toEqual([{ to: [MARA], files: ['word-changes.docx'] }])
  })

  test('with nothing in it goes out at once, and the record has nothing to say', async () => {
    const [letter, text] = [await given('signatures.docx'), await given('note.txt', new TextEncoder().encode('Nothing.'))]
    expect(await act(mail({ paper: letter, more: [text] }))).toMatchObject({ kind: 'done' })
    expect([box.sent.length, await checked()]).toEqual([1, []])
  })

  test('each of two files is named by itself, and one in an archive with its name', async () => {
    const zip = zipFile([{ name: 'plain.txt', bytes: 'Nothing.' }, { name: 'offer/letter.docx', bytes: fixture('word-comments.docx') }])
    const [first, second, clean] = [await given('word-changes.docx'), await given('papers.zip', zip), await given('note.txt', new TextEncoder().encode('Nothing.'))]
    expect((await askedOf(await act(mail({ paper: first, more: [clean, second] })))).inFiles).toEqual([
      { file: first, found: [], beside: [{ what: 'open_changes', count: 2, names: [] }] }, { file: second, found: [], beside: [{ what: 'comments', count: 2, names: [], inside: 'offer/letter.docx' }] },
    ])
  })
})

describe('who is somebody outside', () => {
  test('nobody of the company: not by their domain, and not by the addresses of the connection', async () => {
    const paper = await given('word-changes.docx')
    expect(await act(mail({ paper, to: [OURS, 'somebody@eu.contoso.test'] }))).toMatchObject({ kind: 'done' })
    box.ours = ['office@fabrikam.test']
    expect(await act(mail({ paper, to: ['ben@fabrikam.test'] }))).toMatchObject({ kind: 'done' })
    expect(await checked()).toEqual([])
    // one of them is enough
    expect(await act(mail({ paper, to: [OURS, MARA] }))).toMatchObject({ kind: 'waiting' })
  })

  test('whoever has a telephone number: nobody knows whose it is', async () => {
    const paper = await given('word-changes.docx')
    expect(await act(mail({ to: [OURS], recipient: '+49 30 1234567', paper }))).toMatchObject({ kind: 'waiting' })
    // a number in the subject is no number to which something goes
    expect(await act(mail({ to: [OURS], subject: '+49 30 1234567', paper }))).toMatchObject({ kind: 'done' })
  })

  test('whoever is answered, when no field says who it is: by what the run has read, and while nobody knows it, somebody outside', async () => {
    const paper = await given('word-changes.docx')
    const { to: _, ...input } = mail({ paper }).input
    const answer = (): ActionRequest => ({ ...mail({}, 'answer-mail'), input: { ...input, subject: `Answer ${count}` } })
    expect(await act(answer())).toMatchObject({ kind: 'waiting' })
    read = [[OURS]]
    expect(await act(answer())).toMatchObject({ kind: 'done' })
    read = [[OURS, MARA]]
    expect(await act(answer())).toMatchObject({ kind: 'waiting' })
    // an action that answers nobody and names nobody puts a file into a system
    read = []
    expect(await act({ ...mail({}), input: { ...input, subject: 'Kept' } })).toMatchObject({ kind: 'done' })
  })

  test('everybody, where everybody can see it', async () => {
    const paper = await given('slides.pptx')
    const { to: _, ...input } = mail({ paper }).input
    box.reasons = ['public']
    expect((await askedOf(await act({ ...mail({}), input }))).inFiles).toMatchObject([{ beside: [{ what: 'speaker_notes', count: 1 }] }])
  })
})

describe('what the area wants then', () => {
  test('only a line in the record: it goes out, and the record says with what', async () => {
    await begin({ open_changes: 'note' })
    expect(await act(mail({ paper: await given('word-changes.docx') }))).toMatchObject({ kind: 'done' })
    expect(await checked()).toMatchObject([{ verdict: 'pass', beside: [{ what: 'open_changes', rule: 'note', count: 2, paths: ['/paper'] }] }])
    // another kind still waits, and names only what it waits for
    expect((await askedOf(await act(mail({ paper: await given('letter.docx') })))).inFiles).toMatchObject([{ beside: [{ what: 'comments', count: 1 }] }])
  })

  test('that it does not go: the agent hears why in words that help, and nobody is asked', async () => {
    await begin({ hidden: 'refuse', comments: 'refuse' })
    const paper = await given('excel-hidden.xlsx')
    const refused = await act(mail({ paper }))
    expect(refused).toMatchObject({ kind: 'refused', code: 'content', message: expect.stringContaining('The file in "paper" holds hidden sheets and hidden rows or columns. Somebody outside would see that') })
    expect(JSON.stringify(refused)).not.toContain('Rates')
    expect(await checked()).toMatchObject([{ verdict: 'refuse', beside: [{ what: 'hidden_sheets', rule: 'refuse' }, { what: 'hidden_cells', rule: 'refuse' }] }])
    expect(box.sent).toEqual([])
  })

  test('a rule that became stricter while the yes was on its way holds', async () => {
    const asked = mail({ paper: await given('word-changes.docx') })
    const waits = await act(asked)
    if (waits.kind !== 'waiting') throw new Error(JSON.stringify(waits))
    await w.people.approvals.decide({ areaId: 'finance', approvalId: waits.approvalId, person: 'otto', answer: 'yes', reason: null })
    content = { ...content, filesToOutside: { ...content.filesToOutside, open_changes: 'refuse' } }
    expect(await act({ ...asked, approvalId: waits.approvalId })).toMatchObject({ kind: 'refused', code: 'content' })
    expect(box.sent).toEqual([])
  })

  test('and what stands in the text is looked at beside it: a person hears both at once', async () => {
    await begin({}, { ...DEFAULT_CONTENT_POLICY, own: [{ name: 'Projects', words: ['stays'], pattern: null, places: { input: 'let_through', from_outside: 'let_through', to_model: 'let_through', to_system: 'ask' } }] })
    const [file] = (await askedOf(await act(mail({ paper: await given('word-changes.docx') })))).inFiles!
    expect(file).toMatchObject({ found: [{ by: 'Projects', count: 1 }], beside: [{ what: 'open_changes', count: 2 }] })
  })
})
