/** Files of a case go to a system with a call, and files come back with an answer (CNX-5). The system is a made-up archive that keeps papers in folders. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { filePlaces } from '../../files/index.ts'
import type { Action, AgentPackage, DataSchema, Read } from '@nexgile/agent-spec/schema'
import { DEFAULT_CONTENT_POLICY, NOTHING_ASKED, type ContentPolicy, rulesForFiles } from '../../content-checks/index.ts'
import { type ActionRequest, type ActionResult, type CameAlong, type JsonObject, type PlacedFile, placeOfFile, type RunScope, type Stop, type ToolCall, type ToolConnector, type ToolOutcome } from '../../contracts/index.ts'
import { Files, StoredCameAlong, USUAL_FILE_RULES } from '../../files/index.ts'
import { FileLinks, MOST_OPENINGS, StoredCaseFiles, StoredFilesToSend } from '../../people/index.ts'
import { MOST_TO_LOOK_THROUGH } from '../../people/files-to-send.ts'
import { reasonQuestion } from '../../people/__tests__/world.ts'
import { giveFilesToRun, sha256, StoreError } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { refundsPackage } from './package.ts'
import { codeOf, type GatewayWorld, gatewayWorld } from './world.ts'

const words = { type: 'string', minLength: 1, maxLength: 200 } as const
const paper = { type: 'string', format: 'file' } as const
const papers = { type: 'array', items: paper, maxItems: 10 } as const
const PUT: DataSchema = { type: 'object', properties: { folder: words, paper, more: papers }, required: ['folder', 'paper'] } as unknown as DataSchema

/** Keeps papers under their folder. */
class MadeUpArchive implements ToolConnector {
  readonly kind = 'http'
  readonly kept = new Map<string, Array<{ name: string; type: string; digest: string }>>()
  readonly calls: ToolCall[] = []
  /** What it answers to a read: the output, with the places of its files, and those files. */
  answer: { output: JsonObject; files: CameAlong[] } = { output: {}, files: [] }
  /** What it says of a write beside its answer, and what of a write whose answer was lost. */
  says: (call: ToolCall) => Partial<Extract<ToolOutcome, { kind: 'done' }>> = () => ({})
  findWrite?: ToolConnector['findWrite']
  isAnswerLost = false
  /** While the bytes leave. */
  onRead: () => Promise<void> = async () => {}
  /** It gets an address in place of the bytes. */
  takesLinks = false
  linksTo: ToolConnector['linksTo'] = ({ input }) => (this.takesLinks ? filePlaces(PUT, input).map(({ id }) => String(id)) : [])
  opens: ToolConnector['opens'] = ({ input }) => filePlaces(PUT, input).map(({ id }) => String(id))

  async read(call: ToolCall): Promise<ToolOutcome> {
    this.calls.push(call)
    if (call.operation.path !== '/papers') return this.done({ count: this.kept.has(String(call.input.folder)) ? 1 : 0 })
    return { ...this.done(this.answer.output), files: this.answer.files }
  }

  async write(call: ToolCall): Promise<ToolOutcome> {
    this.calls.push(call)
    const all = []
    if (this.takesLinks) this.kept.set(String(call.input.folder), [])
    if (this.takesLinks) return { ...this.done({ number: [...call.files!.values()].map(({ link }) => `got ${link}`).join() }), notes: [`From ${[...call.files!.values()][0]!.link}`] }
    for (const file of call.files?.values() ?? []) {
      const hash = new Bun.CryptoHasher('sha256')
      for await (const bytes of file.read()) hash.update(bytes)
      await this.onRead()
      all.push({ name: file.name, type: file.mediaType, digest: hash.digest('hex') })
    }
    this.kept.set(String(call.input.folder), all)
    if (this.isAnswerLost) return { kind: 'not_known', code: 'connection_lost', message: 'The line broke.' }
    return { ...this.says(call), ...this.done(call.operation.path === '/scan' ? { copy: placeOfFile(0) } : { number: 'A-1' }), ...(call.operation.path === '/scan' && { files: [{ name: 'copy.txt', mediaType: 'text/plain', bytes: utf8('a copy') }] }) }
  }

  private done(output: JsonObject): Extract<ToolOutcome, { kind: 'done' }> {
    return { kind: 'done', output, at: '2027-01-04T09:00:00.000Z', version: null, more: false, notes: [] }
  }
}
/** The beginning of a picture. */
const PHOTO = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82])
/** A made-up number that passes the check digit. */
const CARD = '4111 1111 1111 1111'
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

function archivePackage(change: { output?: unknown; scan?: unknown } = {}): AgentPackage {
  const pkg = refundsPackage()
  const { state, source, owner, valid } = pkg.reads['get-invoice'] as unknown as Record<string, unknown>
  const stands = { state, source, owner, valid }
  const usual = { type: 'object', properties: { title: words, whole: paper, pages: papers, entries: { type: 'array', items: { type: 'object', properties: { of: words, paper }, required: ['of', 'paper'] } }, note: words }, required: ['title'] }
  const reads = {
    'get-papers': { id: 'get-papers', title: 'Get the papers', connection: 'archive', call: { method: 'GET', path: '/papers' }, input: { type: 'object', properties: { folder: words }, required: ['folder'] }, output: change.output ?? usual, ...stands },
    'compare-paper': { id: 'compare-paper', title: 'Look for a paper', connection: 'archive', call: { method: 'POST', path: '/compare' }, input: PUT, output: { type: 'object', properties: { count: { type: 'integer' } }, required: ['count'] }, ...stands },
    'count-papers': { id: 'count-papers', title: 'Count the papers', connection: 'archive', call: { method: 'GET', path: '/count' }, input: { type: 'object', properties: { folder: words }, required: ['folder'] }, output: { type: 'object', properties: { count: { type: 'integer' } }, required: ['count'] }, ...stands },
  }
  const put = {
    id: 'put-paper', title: 'Put a paper into a folder', object: 'invoice', connection: 'archive', call: { method: 'POST', path: '/papers' }, input: PUT, output: { type: 'object', properties: { number: words }, required: ['number'] }, effect: 'final', undo: null,
    key: ['${input.folder}'], key_sent_as: 'none', check: { read: 'count-papers', expect: '${output.count} > 0', late: '4s' }, limit: { count_of: 'actions', max: 50, per: 'day', for: 'area' }, approval: { when: 'never', reason: 'A test.' }, ...stands,
  }
  const scan = { ...put, id: 'scan-paper', title: 'Scan a paper', call: { method: 'POST', path: '/scan' }, key: ['scan', '${input.folder}'], output: change.scan ?? { type: 'object', properties: { copy: paper }, required: ['copy'] } }
  Object.assign(pkg.reads, reads as unknown as Record<string, Read>)
  Object.assign(pkg.actions, { 'put-paper': put, 'scan-paper': scan } as unknown as Record<string, Action>)
  pkg.connections!.connections.archive = { kind: 'http', access: 'itself' }
  pkg.agents['refund-agent']!.tools.push('read:get-papers', 'read:compare-paper', 'read:count-papers', 'action:put-paper', 'action:scan-paper')
  return pkg
}

let w: GatewayWorld
let files: Files
let archive: MadeUpArchive
let scope: RunScope
let content: ContentPolicy
let links: FileLinks
let minutes: number | null = 5
let stopped = ''
/** A system to which nothing of the case may go any more, because of its class (GRD-3). */
let closed = ''
beforeAll(async () => {
  w = await gatewayWorld()
  await w.people.give('otto', 'operator')
  const { store } = w.people.t
  const { of } = w.parts.connectors
  w.parts.connectors = { of: async (area, name) => (name === 'archive' ? archive : of(area, name)) }
  files = new Files({ store, keys: w.keys, clock: w.people.clock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => { throw error } })
  w.parts.cameAlong = new StoredCameAlong({ store, files, clock: w.parts.clock, record: w.record })
  const filesToSend = new StoredFilesToSend({ store, keys: w.keys, texts: new StoredCaseFiles({ store, keys: w.keys }), rulesFor: async () => rulesForFiles(content) })
  w.parts.filesToSend = filesToSend
  links = new FileLinks({ store, keys: w.keys, clock: w.people.clock, record: w.record, stops: { covering: async ({ connection }) => (connection === stopped ? ({ stopId: 's' } as Stop) : null) }, files: filesToSend, whyNotTo: async (_area, _of, system) => (system === closed ? 'Not with this class.' : null), minutesOf: () => minutes, addressOf: (area, token, file) => `https://tools.example.com/links/${area}.${token}/${file}` })
  w.parts.fileLinks = links
}, 30_000)
afterAll(async () => {
  await files?.stop()
  await w?.drop()
})

const DAY_MS = 86_400_000
async function begin(change: Parameters<typeof archivePackage>[0] & { content?: ContentPolicy } = {}): Promise<void> {
  archive = new MadeUpArchive()
  content = change.content ?? DEFAULT_CONTENT_POLICY
  Object.assign(w, { package: archivePackage(change), content })
  w.broken.clear()
  await openConnections(w.people.t.store, 'finance', w.package)
  w.people.clock.forward(8 * DAY_MS)
  w.restart()
  scope = await w.newRun()
}

/** A file with which a run began. */
async function fileIn(of: RunScope, name: string, bytes: Uint8Array | string): Promise<string> {
  const by = { kind: 'person' as const, id: 'sam' }
  const all = typeof bytes === 'string' ? utf8(bytes) : bytes
  const begun = await files.begin({ areaId: 'finance', by, name, size: all.length })
  if (begun.kind === 'refused') throw new Error(begun.message)
  const { id } = begun.file
  await files.receive({ areaId: 'finance', id, by, from: 0, bytes: (async function* () { yield all })() })
  await files.whenLookedAt('finance', (await files.get('finance', id, by))!, 5_000)
  await w.people.t.store.inArea('finance', (tx) => giveFilesToRun(tx, [{ id, field: 'paper' }], { runId: of.runId, caseId: of.caseId }))
  return id
}
const put = (folder: string, input: JsonObject, change: Partial<ActionRequest> = {}): ActionRequest => ({ scope, requestKey: `work/${folder}`, tool: { kind: 'action', id: 'put-paper' }, input: { folder, ...input }, agentId: 'refund-agent', forPerson: null, observationIds: [], ...change })
const get = (id: string, input: JsonObject, requestKey = `work/${id}`): ActionRequest => ({ scope, requestKey, tool: { kind: 'read', id }, input, agentId: 'refund-agent', forPerson: null, observationIds: [] })
const act = (request: ActionRequest): Promise<ActionResult> => w.gateway.act(request)
const eventsOf = async (type: string) => (await w.events(scope.runId)).filter((event) => event.type === type) as unknown as Array<Record<string, unknown>>

describe('a file of the case goes to a system', () => {
  test('with its name, its kind and its very bytes, and the record says so before it leaves', async () => {
    await begin()
    // larger than one part in the object store
    const large = new Uint8Array(3_000_000).map((_, at) => 97 + (at % 25))
    const [one, two] = [await fileIn(scope, 'Invoice 4711.txt', large), await fileIn(scope, 'note.txt', 'Müller called.')]
    let sentBefore = -1
    archive.onRead = async () => void (sentBefore = (await eventsOf('file.sent')).length)
    expect(await act(put('march', { paper: one, more: [two, one] }))).toMatchObject({ kind: 'done', output: { number: 'A-1' } })
    expect(archive.kept.get('march')).toEqual([{ name: 'Invoice 4711.txt', type: 'text/plain', digest: sha256(large) }, { name: 'note.txt', type: 'text/plain', digest: sha256(utf8('Müller called.')) }])
    expect(sentBefore).toBe(2)
    expect(await eventsOf('file.sent')).toEqual([
      { type: 'file.sent', v: 1, requestKey: 'work/march', connection: 'archive', file: one, name: 'Invoice 4711.txt', mediaType: 'text/plain', size: 3_000_000, digest: sha256(large) },
      { type: 'file.sent', v: 1, requestKey: 'work/march', connection: 'archive', file: two, name: 'note.txt', mediaType: 'text/plain', size: 15, digest: sha256(utf8('Müller called.')) },
    ])
    // the numbers alone stand in the input
    expect(archive.calls[0]!.input).toEqual({ folder: 'march', paper: one, more: [two, one] })
    // the same request once more, as after a crash
    w.restart()
    expect(await act(put('march', { paper: one, more: [two, one] }))).toMatchObject({ kind: 'done' })
    expect(archive.calls.filter(({ operation }) => operation.path === '/papers')).toHaveLength(1)
    expect(await eventsOf('file.sent')).toHaveLength(2)
  })

  test('also one that a person gave with an answer', async () => {
    await begin()
    const { questionId } = await w.people.questions.ask(reasonQuestion(w.people, scope.runId))
    const added = await w.people.questions.addFile({ areaId: 'finance', questionId, person: 'sam', field: 'photo', name: 'letter.txt', type: 'image/png', bytes: utf8('We have moved.') })
    if (added.kind !== 'taken') throw new Error('not taken')
    expect(await act(put('answers', { paper: added.file.id }))).toMatchObject({ kind: 'done' })
    // by its content, whatever the browser said
    expect(archive.kept.get('answers')).toEqual([{ name: 'letter.txt', type: 'text/plain', digest: sha256(utf8('We have moved.')) }])
  })

  test('not one of another case, not one that is not there, and not one that was refused', async () => {
    await begin()
    const other = await fileIn(await w.newRun(), 'theirs.txt', 'theirs')
    const mine = await fileIn(scope, 'mine.txt', 'mine')
    for (const [folder, input, field] of [['a', { paper: other }, 'paper'], ['b', { paper: mine, more: [mine, other] }, 'more.2'], ['c', { paper: `file-${crypto.randomUUID()}` }, 'paper']] as const) {
      const refused = await act(put(folder, input as unknown as JsonObject))
      expect(refused).toMatchObject({ kind: 'refused', code: 'bad_input' })
      expect(refused).toHaveProperty('message', `The input does not fit. ${field}: This case has no such file. Name a file with its number, as it stands in the input of the case or in an answer.`)
    }
    expect(archive.calls).toEqual([])
    expect(await eventsOf('file.sent')).toEqual([])
  })

  test('a connector that opens none gets the number as a text, as before', async () => {
    await begin()
    archive.opens = undefined
    const other = await fileIn(await w.newRun(), 'theirs.txt', 'theirs')
    expect(await act(put('texts', { paper: other }))).toMatchObject({ kind: 'done' })
    expect(archive.calls[0]!.files).toBeUndefined()
    expect(await eventsOf('file.sent')).toEqual([])
  })

  test('nothing leaves while the record cannot be written', async () => {
    await begin()
    const id = await fileIn(scope, 'mine.txt', 'mine')
    const append = w.parts.record.append.bind(w.parts.record)
    const { record } = w.parts
    w.parts.record = new Proxy(record, { get: (target, name) => (name === 'append' ? (entry: Parameters<typeof append>[0]) => (entry.event.type === 'file.sent' ? Promise.reject(new Error('The record does not answer')) : append(entry)) : (Reflect.get(target, name, target) as unknown)) })
    w.restart()
    try {
      await act(put('unwritten', { paper: id })).catch(() => {})
      expect(archive.calls.filter(({ operation }) => operation.path === '/papers')).toEqual([])
    } finally {
      w.parts.record = record
    }
  })
})

describe('what stands in a file leaves with it', () => {
  const holds = (then: 'refuse' | 'ask'): ContentPolicy => ({ ...DEFAULT_CONTENT_POLICY, own: [{ name: 'Projects', words: ['Falcon'], pattern: null, places: { input: 'let_through', from_outside: 'let_through', to_model: 'let_through', to_system: then } }] })

  test('a word that must not leave is found in it, for an action and for a read', async () => {
    await begin({ content: holds('refuse') })
    const [bad, good] = [await fileIn(scope, 'plan.txt', 'The plan of Falcon.'), await fileIn(scope, 'other.txt', 'The plan of nobody.')]
    expect(await act(put('bad', { paper: good, more: [bad] }))).toMatchObject({ kind: 'refused', code: 'content', message: 'The file in "more.1" holds something that must not leave.' })
    expect(await act(get('compare-paper', { folder: 'x', paper: bad }))).toMatchObject({ kind: 'refused', code: 'content' })
    expect(archive.calls).toEqual([])
    const [checked] = await eventsOf('content.checked')
    expect(checked).toMatchObject({ verdict: 'refuse', place: 'to_system', found: [{ count: 1, by: 'Projects', paths: ['/more.1/1'] }] })
    expect(JSON.stringify(checked)).not.toContain('Falcon')
    expect(await act(put('good', { paper: good }))).toMatchObject({ kind: 'done' })
    // the name goes with it too
    expect(await act(put('named', { paper: await fileIn(scope, 'Falcon.txt', 'Nothing.') }))).toMatchObject({ kind: 'refused', code: 'content' })
  })

  test('where a person decides, the action waits for one, and a read is refused', async () => {
    await begin({ content: holds('ask') })
    const id = await fileIn(scope, 'plan.txt', 'The plan of Falcon.')
    const waits = await act(put('asks', { paper: id }))
    expect(waits).toMatchObject({ kind: 'waiting' })
    expect(codeOf(await act(get('compare-paper', { folder: 'x', paper: id })))).toBe('refused content')
    expect(archive.calls).toEqual([])
  })

  test('one that nobody can read, or that is too long to be looked through, needs a person too', async () => {
    await begin({ content: holds('refuse') })
    const [picture, long] = [await fileIn(scope, 'photo.png', PHOTO), await fileIn(scope, 'long.txt', 'a line of it\n'.repeat(MOST_TO_LOOK_THROUGH / 12))]
    expect(await act(put('photo', { paper: picture }))).toMatchObject({ kind: 'waiting' })
    expect(await act(put('long', { paper: long }))).toMatchObject({ kind: 'waiting' })
    expect(codeOf(await act(get('compare-paper', { folder: 'x', paper: picture })))).toBe('refused content')
    expect((await eventsOf('content.checked')).map(({ verdict, gaps }) => [verdict, gaps])).toEqual([['ask', [{ kind: 'file', count: 1, paths: ['/paper'] }]], ['ask', [{ kind: 'file', count: 1, paths: ['/paper'] }]], ['ask', [{ kind: 'file', count: 1, paths: ['/paper'] }]]])
    expect(archive.calls).toEqual([])
    // where the rules hold nothing back, nobody is asked. Where they hide something, the record says that nobody could look
    await begin({ content: NOTHING_ASKED })
    const [free, also] = [await fileIn(scope, 'photo.png', PHOTO), await fileIn(scope, 'card.txt', `Paid with ${CARD}.`)]
    expect(await act(put('free', { paper: free, more: [also] }))).toMatchObject({ kind: 'done' })
    expect(await eventsOf('content.checked')).toEqual([])
    await begin()
    expect(await act(put('noted', { paper: await fileIn(scope, 'photo.png', PHOTO) }))).toMatchObject({ kind: 'done' })
    expect(await eventsOf('content.checked')).toMatchObject([{ verdict: 'pass', found: [], gaps: [{ kind: 'file', count: 1, paths: ['/paper'] }] }])
  })

  test('a long text is not even opened, and of large files one is read after the other', async () => {
    await begin()
    const opened: string[] = []
    let [now, most] = [0, 0]
    const texts = {
      read: async (_: unknown, id: string) => {
        opened.push(id)
        most = Math.max(most, ++now)
        await Bun.sleep(20)
        now--
        return { name: 'x', kind: 'text', parts: [{ place: '', text: id }], notes: [] } as const
      },
    }
    const toSend = new StoredFilesToSend({ store: w.people.t.store, keys: w.keys, texts, rulesFor: async () => rulesForFiles(content) })
    const long = await fileIn(scope, 'long.txt', 'a line of it\n'.repeat((3 * MOST_TO_LOOK_THROUGH) / 13 + 1))
    expect([await toSend.textsOf(scope, long), opened]).toEqual([null, []])
    const large = await Promise.all(['a.zip', 'b.zip', 'c.zip'].map((name) => fileIn(scope, name, new Uint8Array(8 * 1024 * 1024 + 1))))
    expect(await Promise.all(large.map((id) => toSend.textsOf(scope, id)))).toEqual(large.map((id) => [id]))
    expect(most).toBe(1)
    const small = await Promise.all(['a.txt', 'b.txt'].map((name) => fileIn(scope, name, name)))
    await Promise.all(small.map((id) => toSend.textsOf(scope, id)))
    expect(most).toBe(2)
    await expect(toSend.textsOf(scope, 'file-of-nobody')).resolves.toEqual(['file-of-nobody'])
  })

  test('where files are read whole: a file whose bytes are gone, or were changed in the object store, is one that nobody could look into', async () => {
    await begin()
    const { store } = w.people.t
    const texts = new StoredCaseFiles({ store, keys: w.keys, pictures: { isOn: () => true, pages: { read: async () => [] } } })
    const toSend = new StoredFilesToSend({ store, keys: w.keys, texts, rulesFor: async () => rulesForFiles(content) })
    // more than one part, so that the first one has gone to the reader when the second one is missing
    const words = 'a line of words\n'.repeat(80_000)
    for (const how of ['there', 'gone', 'changed', 'another'] as const) {
      const id = await fileIn(scope, 'note.txt', words)
      const [row] = (await w.people.sql`select parts::text as parts from files where id = ${id}`) as [{ parts: string }]
      const parts = JSON.parse(row.parts) as Array<[string, number]>
      expect(parts).toHaveLength(2)
      const last = `finance/files/${id}/${parts[1]![0]}`
      if (how === 'gone') await rename(join(w.people.t.folder, last), join(w.people.t.folder, `${last}-gone`))
      if (how === 'changed') await store.objects.put(last, new Uint8Array(100))
      // each part is right, and all of them are not the file
      if (how === 'another') await w.people.sql`update files set digest = ${'0'.repeat(64)} where id = ${id}`
      const found = await toSend.textsOf(scope, id)
      expect([how, found?.join('\n').includes('a line of words') ?? null]).toEqual([how, how === 'there' ? true : null])
    }
  })

  test('what a rule would hide in a text cannot be hidden in a file: a person decides, and a read is refused', async () => {
    await begin()
    const [bill, clean] = [await fileIn(scope, 'bill.txt', `Paid with ${CARD}.`), await fileIn(scope, 'clean.txt', 'Paid in cash.')]
    expect(await act(put('in cash', { paper: clean }))).toMatchObject({ kind: 'done' })
    archive.calls.length = 0
    const request = put('by card', { paper: clean, more: [bill] })
    const waits = await act(request)
    if (waits.kind !== 'waiting') throw new Error(`not waiting: ${JSON.stringify(waits)}`)
    const asked = (await w.people.approvals.get('finance', waits.approvalId!))!
    expect(asked.request).toMatchObject({ askedBy: 'content-check', people: { role: 'operator' }, inFiles: [{ file: bill, found: [{ kind: 'card', count: 1 }] }] })
    expect(archive.calls).toEqual([])
    expect(await eventsOf('file.sent')).toMatchObject([{ file: clean, requestKey: 'work/in cash' }])
    const read = await act(get('compare-paper', { folder: 'x', paper: bill }))
    expect(read).toMatchObject({ kind: 'refused', code: 'content', message: `The file ${bill} holds something that the rules of this area hide or ask about, and in a file nothing can be hidden. A person has to allow that this leaves, and nobody is asked for a read.` })
    expect(archive.calls).toEqual([])
    // the record says of which kind it was, that a person is asked, and never what stood there
    const checked = await eventsOf('content.checked')
    expect(checked[0]).toMatchObject({ verdict: 'ask', place: 'to_system', found: [{ kind: 'card', rule: 'ask', count: 1, paths: ['/more.1/1'] }] })
    expect(JSON.stringify([checked, asked, read])).not.toContain(CARD)
    // the yes of an operator is for this file and this folder, and the file goes with its very bytes
    await w.people.approvals.decide({ areaId: 'finance', approvalId: waits.approvalId!, person: 'otto', answer: 'yes', reason: null })
    expect(await act({ ...request, approvalId: waits.approvalId! })).toMatchObject({ kind: 'done' })
    expect(archive.kept.get('by card')).toMatchObject([{ name: 'clean.txt' }, { name: 'bill.txt', digest: sha256(utf8(`Paid with ${CARD}.`)) }])
    expect(await act({ ...put('twice', { paper: bill }), approvalId: waits.approvalId! })).toMatchObject({ kind: 'refused', code: 'approval_refused' })
  })

  test('the name of a file is looked at too, and an area can say that a kind goes out in files', async () => {
    await begin()
    expect(await act(put('by name', { paper: await fileIn(scope, `bill ${CARD}.txt`, 'Nothing.') }))).toMatchObject({ kind: 'waiting' })
    await begin({ content: { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, card: 'note' } } } })
    expect(await act(put('counted', { paper: await fileIn(scope, 'bill.txt', `Paid with ${CARD}.`) }))).toMatchObject({ kind: 'done' })
    expect(await eventsOf('content.checked')).toMatchObject([{ verdict: 'pass', found: [{ kind: 'card', rule: 'note' }] }])
  })
})

describe('a link in place of the bytes', () => {
  const linkOf = (call: ToolCall | undefined): string => [...(call?.files?.values() ?? [])][0]!.link!
  const tokenOf = (link: string): string => /finance\.([^/]+)/.exec(link)![1]!
  const made = async () => Number(((await w.people.sql`select count(*) as count from file_links`) as [{ count: string }])[0].count)
  const digestOf = async (token: string): Promise<string | null> => {
    const file = await links.open('finance', token)
    if (!file) return null
    const hash = new Bun.CryptoHasher('sha256')
    for await (const bytes of file.read()) hash.update(bytes)
    return hash.digest('hex')
  }

  test('goes with the call alone: neither the answer nor the record has it, and the record says until when it opens the file', async () => {
    await begin()
    archive.takesLinks = true
    const paper = await fileIn(scope, 'Letter of Ada.PDF', '%PDF-1.4 dear')
    const done = await act(put('linked', { paper }))
    const link = linkOf(archive.calls.findLast(({ files: given }) => given !== undefined))
    expect(link).toMatch(/^https:\/\/tools\.example\.com\/links\/finance\.[A-Za-z0-9_-]{43}\/file\.pdf$/)
    expect(done).toMatchObject({ kind: 'done', output: { number: 'got [link]' }, notes: ['From [link]'] })
    expect(await eventsOf('file.sent')).toMatchObject([{ file: paper, name: 'Letter of Ada.PDF', until: new Date(w.people.clock.now().getTime() + 5 * 60_000).toISOString() }])
    expect(JSON.stringify([done, await w.events(scope.runId)])).not.toContain(tokenOf(link))
    expect(await digestOf(tokenOf(link))).toBe(sha256(utf8('%PDF-1.4 dear')))
    expect(await eventsOf('file.fetched')).toEqual([{ type: 'file.fetched', v: 1, requestKey: 'work/linked', connection: 'archive', file: paper }])
  })

  test('is the same one when the same work is sent again, and another one for other work', async () => {
    await begin()
    const paper = await fileIn(scope, 'a.txt', 'a')
    const file = { id: paper, name: 'a.txt' }
    const call = { name: 'attempt-1', requestKey: 'r', connection: 'archive', account: 'archive' }
    const first = (await links.give(scope, file, call))!
    w.people.clock.forward(6 * 60_000)
    expect(await digestOf(first.token)).toBeNull()
    // a repeat after its time: the system knows the request again, and the link opens the file once more
    const again = (await links.give(scope, file, call))!
    expect([again.address, await digestOf(first.token)]).toEqual([first.address, sha256(utf8('a'))])
    const others = await Promise.all([links.give(scope, file, { ...call, name: 'attempt-2' }), links.give(scope, { id: 'file-other', name: 'b' }, call), links.give({ ...scope, runId: (await w.newRun()).runId }, file, call)])
    expect(new Set([first.token, ...others.map((one) => one!.token)]).size).toBe(4)
    expect(others[1]!.address).toEndWith('/file')
  })

  test('is not made before a person has said yes to what stands in the file', async () => {
    await begin()
    archive.takesLinks = true
    const before = await made()
    const request = put('linked by card', { paper: await fileIn(scope, 'bill.txt', `Paid with ${CARD}.`) })
    const waits = await act(request)
    if (waits.kind !== 'waiting') throw new Error(`not waiting: ${JSON.stringify(waits)}`)
    expect([archive.calls, await eventsOf('file.sent'), await made()]).toEqual([[], [], before])
    await w.people.approvals.decide({ areaId: 'finance', approvalId: waits.approvalId!, person: 'otto', answer: 'yes', reason: null })
    expect(await act({ ...request, approvalId: waits.approvalId! })).toMatchObject({ kind: 'done' })
    expect(await digestOf(tokenOf(linkOf(archive.calls.findLast(({ files: given }) => given !== undefined))))).toBe(sha256(utf8(`Paid with ${CARD}.`)))
  })

  test('an area that gives none: nothing leaves, and the reason is said', async () => {
    await begin()
    archive.takesLinks = true
    const paper = await fileIn(scope, 'a.txt', 'a')
    minutes = null
    try {
      expect(await act(put('no links', { paper }))).toMatchObject({ kind: 'failed', code: 'no_links', message: expect.stringContaining('files: { links: { minutes: 10 } }') })
      expect([archive.calls, await eventsOf('file.sent')]).toEqual([[], []])
    } finally {
      minutes = 5
    }
  })

  test('opens nothing after its time, too often, for a run that was ended, and while the connection is held', async () => {
    await begin()
    const give = async (name: string) => (await links.give(scope, { id: paper, name: 'a.txt' }, { name, requestKey: name, connection: 'archive', account: 'archive-2' }))!.token
    const paper = await fileIn(scope, 'a.txt', 'a')
    const late = await give('late')
    w.people.clock.forward(5 * 60_000 - 1)
    expect(await digestOf(late)).not.toBeNull()
    w.people.clock.forward(1)
    expect(await digestOf(late)).toBeNull()

    const often = await give('often')
    for (let times = 0; times < 3; times++) expect((await links.open('finance', often, { isLook: true }))?.size).toBe(1)
    for (let times = 0; times < MOST_OPENINGS; times++) expect(await digestOf(often)).not.toBeNull()
    expect([await digestOf(often), await links.open('finance', often, { isLook: true })]).toEqual([null, null])
    expect((await eventsOf('file.fetched')).filter(({ requestKey }) => requestKey === 'often')).toHaveLength(MOST_OPENINGS)

    const held = await give('held')
    for (stopped of ['archive', 'archive-2']) expect([stopped, await digestOf(held)]).toEqual([stopped, null])
    stopped = ''
    expect(await digestOf(held)).not.toBeNull()
    // the case has got a higher class since the call
    for (closed of ['archive', 'archive-2']) expect([closed, await digestOf(held)]).toEqual([closed, null])
    closed = ''
    expect(await digestOf(held)).not.toBeNull()

    minutes = null
    expect(await digestOf(held)).toBeNull()
    minutes = 5
    for (const wrong of ['', 'x', `${held}x`, held.slice(1), `${held.slice(1)}\u0000`]) expect([wrong, await links.open('finance', wrong)]).toEqual([wrong, null])
    expect(await links.open('sales', held)).toBeNull()

    await w.people.sql`update runs set state = 'canceled', ended_at = now() where id = ${scope.runId}`
    expect(await digestOf(held)).toBeNull()
  })

  test('is in no table, and those that are over for a day are gone', async () => {
    await begin()
    const paper = await fileIn(scope, 'a.txt', 'a')
    const { token } = (await links.give(scope, { id: paper, name: 'a.txt' }, { name: 'x', requestKey: 'x', connection: 'archive', account: 'archive' }))!
    const [row] = (await w.people.sql`select to_jsonb(f)::text as text from file_links f where file_id = ${paper}`) as [{ text: string }]
    expect(row.text).toContain(sha256(token))
    expect(row.text).not.toContain(token)
    w.people.clock.forward(DAY_MS + 5 * 60_000 + 1)
    await links.give(scope, { id: paper, name: 'a.txt' }, { name: 'y', requestKey: 'y', connection: 'archive', account: 'archive' })
    expect((await w.people.sql`select 1 from file_links where digest = ${sha256(token)}`).length).toBe(0)
  })
})

describe('a file comes with an answer', () => {
  const pdf = utf8('%PDF-1.4\n%made up\n')
  const file = (name: string, bytes: Uint8Array | string = `the paper ${name}`): CameAlong => ({ name, mediaType: 'text/plain', bytes: typeof bytes === 'string' ? utf8(bytes) : bytes })

  test('wherever the package says that one stands, and nowhere else', async () => {
    await begin()
    archive.answer = { output: { title: 'March', whole: placeOfFile(0), pages: [placeOfFile(1), placeOfFile(2)], entries: [{ of: 'April', paper: placeOfFile(3) }], note: placeOfFile(4) }, files: ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'].map((name) => file(name)) }
    const done = await act(get('get-papers', { folder: 'march' }))
    expect(structuredClone(done)).toMatchObject({ kind: 'done', output: { title: 'March', whole: expect.stringMatching(/^file-/), pages: [expect.stringMatching(/^file-/), expect.stringMatching(/^file-/)], entries: [{ of: 'April', paper: expect.stringMatching(/^file-/) }], note: 'came-along:4' } })
    expect((await eventsOf('file.came')).map(({ field, name }) => [field, name])).toEqual([['get-papers.whole', 'a.txt'], ['get-papers.pages.1', 'b.txt'], ['get-papers.pages.2', 'c.txt'], ['get-papers.entries.1.paper', 'd.txt']])
    if (done.kind !== 'done') return
    // and from there it can go on to the next system
    const { whole } = done.output as { whole: string }
    expect(await act(put('copied', { paper: whole }))).toMatchObject({ kind: 'done' })
    expect(archive.kept.get('copied')).toEqual([{ name: 'a.txt', type: 'text/plain', digest: sha256(utf8('the paper a.txt')) }])
  })

  test('the same read gives it the same number while it is the same file', async () => {
    await begin()
    const ask = async (requestKey: string) => {
      const done = await act(get('get-papers', { folder: 'march' }, requestKey))
      return done.kind === 'done' ? (done.output as { whole: string }).whole : codeOf(done)
    }
    archive.answer = { output: { title: 'March', whole: placeOfFile(0) }, files: [file('a.txt')] }
    const first = await ask('one')
    expect(first).toStartWith('file-')
    expect(await ask('two')).toBe(first)
    expect(await eventsOf('file.came')).toHaveLength(1)
    archive.answer.files = [file('a.txt', 'another paper')]
    expect(await ask('three')).not.toBe(first)
  })

  test('one that nobody takes is missing where it may be missing, and else the read says why', async () => {
    await begin()
    const program = file('setup.exe', new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff]))
    archive.answer = { output: { title: 'March', whole: placeOfFile(0), pages: [placeOfFile(0), placeOfFile(1)], entries: [{ of: 'April', paper: placeOfFile(0) }, { of: 'May', paper: placeOfFile(1) }] }, files: [program, file('b.txt')] }
    const done = await act(get('get-papers', { folder: 'march' }))
    expect(structuredClone(done)).toMatchObject({ kind: 'done', output: { title: 'March', pages: [expect.stringMatching(/^file-/)], entries: [{ of: 'May' }] } })
    if (done.kind === 'done') {
      expect(done.output).not.toHaveProperty('whole')
      expect(done.notes).toEqual(['A file was left out. It holds a program, and none is taken here.'])
    }
    await begin({ output: { type: 'object', properties: { title: words, whole: paper }, required: ['title', 'whole'] } })
    archive.answer = { output: { title: 'March', whole: placeOfFile(0) }, files: [program] }
    expect(await act(get('get-papers', { folder: 'march' }))).toMatchObject({ kind: 'refused', code: 'file_not_kept', message: 'The answer is a file, and it cannot be taken here. A file was left out. It holds a program, and none is taken here.' })
    await begin({ output: { type: 'object', properties: { title: words, whole: { ...paper, nullable: true } }, required: ['title', 'whole'] } })
    archive.answer = { output: { title: 'March', whole: placeOfFile(0) }, files: [program] }
    expect(await act(get('get-papers', { folder: 'march' }))).toMatchObject({ kind: 'done', output: { title: 'March', whole: null } })
  })

  test('that something has happened is not lost with a file that came of it', async () => {
    await begin()
    const request = { ...put('scans', { paper: await fileIn(scope, 'paper.pdf', pdf) }), tool: { kind: 'action' as const, id: 'scan-paper' } }
    const done = await act(request)
    expect(structuredClone(done)).toMatchObject({ kind: 'done', output: { copy: expect.stringMatching(/^file-/) } })
    await begin()
    const { cameAlong } = w.parts
    w.parts.cameAlong = { keep: async (_scope, _from, all) => all.map(() => ({ why: 'Files are switched off in this area.' })) }
    w.restart()
    try {
      const without = await act({ ...put('no copies', { paper: await fileIn(scope, 'paper.pdf', pdf) }), tool: { kind: 'action' as const, id: 'scan-paper' } })
      expect(without).toMatchObject({ kind: 'done' })
      expect(JSON.stringify(without)).toContain('Files are switched off in this area.')
    } finally {
      w.parts.cameAlong = cameAlong
    }
  })
})

describe('where a file of the case is now', () => {
  const IBAN = 'DE89370400440532013000'
  const placed = (file: string, more: Partial<PlacedFile> = {}): PlacedFile => ({ file, folder: 'Claims/2026', name: 'note (2).txt', there: '01ABC', address: 'https://files.example.com/01ABC', isNew: true, ...more })
  const event = { type: 'file.placed', v: 1, connection: 'archive', kind: 'http', folder: 'Claims/2026', table: null, record: null, name: 'note (2).txt', there: '01ABC', address: 'https://files.example.com/01ABC', isNew: true }

  test('stands in the record once, by the word of the system, and so does that it is gone again', async () => {
    await begin()
    const paper = await fileIn(scope, 'note.txt', 'Hello.')
    archive.says = () => ({ placed: placed(paper) })
    const request = put('placed once', { paper })
    expect(await act(request)).toMatchObject({ kind: 'done' })
    w.restart()
    expect(await act(request)).toMatchObject({ kind: 'done' })
    expect(await eventsOf('file.placed')).toEqual([{ ...event, requestKey: 'work/placed once', file: paper }])
    archive.says = () => ({ takenAway: '01ABC' })
    expect(await act(put('taken away', { paper }))).toMatchObject({ kind: 'done' })
    expect(await eventsOf('file.taken_away')).toEqual([{ type: 'file.taken_away', v: 1, requestKey: 'work/taken away', connection: 'archive', kind: 'http', there: '01ABC' }])
    // a system that says nothing about it leaves nothing there
    archive.says = () => ({})
    await act(put('says nothing', { paper }))
    expect(await eventsOf('file.placed')).toHaveLength(1)
  })
  test('also when the answer was lost and a look has found it', async () => {
    await begin()
    const paper = await fileIn(scope, 'note.txt', 'Hello.')
    archive.isAnswerLost = true
    archive.findWrite = async () => ({ kind: 'found', times: 1, output: { number: 'A-1' }, notes: [], placed: placed(paper, { folder: undefined, table: 'incident', record: 'INC0012', isNew: false }) })
    expect(await act(put('lost', { paper }))).toMatchObject({ kind: 'done' })
    expect(await eventsOf('file.placed')).toEqual([{ ...event, requestKey: 'work/lost', file: paper, folder: null, table: 'incident', record: 'INC0012', isNew: false }])
  })
  test('what the area hides is hidden in it, and an address with that in it leads nowhere', async () => {
    await begin()
    const paper = await fileIn(scope, 'note.txt', 'Hello.')
    archive.says = () => ({ placed: placed(paper, { folder: `Claims/${IBAN}`, there: `Claims/${IBAN}/note.txt`, address: `https://files.example.com/Claims/${IBAN}` }) })
    expect(await act(put('hidden', { paper }))).toMatchObject({ kind: 'done' })
    const [told] = await eventsOf('file.placed')
    expect(told).toMatchObject({ address: null, name: 'note (2).txt' })
    expect(JSON.stringify(told)).not.toContain(IBAN)
    expect(told!.folder).toMatch(/^Claims\/.+/)
    // the same sign in both, so that whoever takes the file away names the same one
    archive.says = () => ({ takenAway: `Claims/${IBAN}/note.txt` })
    await act(put('hidden, gone', { paper }))
    expect((await eventsOf('file.taken_away'))[0]!.there).toBe(told!.there)
  })
  test('the database is away for a moment after the system has answered: nothing is lost, and nothing is sent twice', async () => {
    await begin()
    const paper = await fileIn(scope, 'note.txt', 'Hello.')
    archive.says = () => ({ placed: placed(paper) })
    const { record } = w.parts
    const append = record.append.bind(record)
    let refused = 0
    w.parts.record = new Proxy(record, { get: (target, name) => (name === 'append' ? (entry: Parameters<typeof append>[0]) => (entry.event.type === 'file.placed' && refused++ < 2 ? Promise.reject(new StoreError('unreachable', 'gone')) : append(entry)) : (Reflect.get(target, name) as unknown)) })
    w.restart()
    try {
      expect(await act(put('away', { paper }))).toMatchObject({ kind: 'done' })
    } finally {
      w.parts.record = record
    }
    expect([refused, (await eventsOf('file.placed')).length]).toEqual([3, 1])
    expect(archive.calls.filter(({ operation }) => operation.path === '/papers')).toHaveLength(1)
  })
})
