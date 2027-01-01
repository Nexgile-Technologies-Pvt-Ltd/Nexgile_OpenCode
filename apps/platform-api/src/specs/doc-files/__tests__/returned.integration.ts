/**
 * SGN-3.3 on PostgreSQL: comments and tracked changes of a Word file that came back, through the API. The files are made
 * from the documents as a person makes them (`files.ts`), edited as in Word (`word-editor.ts`), and read by the maker in
 * its own process.
 *
 * - Reading writes nothing. What is added is written by the person who brings it, with the name the file gives as a text.
 * - The same file twice, a later copy of it, two calls at once, and the comments the file had from us: nothing twice.
 * - A deleted paragraph, a changed one, a much older version, another document, one that nobody may see: said first.
 * - Changes become suggestions, also whole paragraphs; what no suggestion holds becomes a comment, such as a change in what
 *   an open suggestion adds.
 * - Rights, refused files, a credential, limits, the kill switch, and no text or name in a log line or an audit entry.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import {
  commentMention,
  DOCX_CONTENT_TYPE,
  RETURNED_FILE_LIMITS,
  type AddedReturnedItem,
  type SpecCommentThread,
  type DocumentFilePart,
  type ReturnedFileAnswer,
  type ReturnedItem,
  type ReturnedItemInput,
  type SpecDocumentFile,
  type Suggestion,
} from '@nexgile/platform-client'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { checkout, sentFile } from '../../../doc-files/__tests__/returned-files.ts'
import { WordEditor } from '../../../doc-files/__tests__/word-editor.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { commentsEnv, createThread } from '../../comments.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { putShare } from '../../shares.ts'
import { MAKE_JOB } from '../files.ts'
import { documentFilesEnv, registerDocumentFileJobs } from '../routes.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let collab: CollabService
let queue: JobQueue
let A = ''
let sctx: SpecsContext
const registry = new JobRegistry()
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
/** The reviewer's name and words, which never reach a log line or an audit entry. */
const BOB = 'Bob Falconer'
const SAID = 'the falcon lands at noon'

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'rfi')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  queue = createJobQueue(w.t.db)
  registerDocumentFileJobs(registry, () => documentFilesEnv(w.deps))
}, 120_000)

afterAll(async () => {
  await collab?.close()
  expect((w?.lines ?? []).join('\n')).not.toMatch(/falcon/i)
  const entries = await w.t.admin`select details::text as details from audit_events where org_id = ${A}`
  expect(entries.length).toBeGreaterThan(3)
  expect(JSON.stringify(entries)).not.toMatch(/falcon/i)
  await w?.close()
}, 60_000)

let n = 0
/** A spec of its own project, with one document. */
async function newDocument(markdown: string, kind: 'design' | 'requirements' = 'design'): Promise<{ id: string; projectId: string; specId: string }> {
  const i = ++n
  // the limits of an hour and a minute are a test of their own
  w.clock.now += 3_600_000
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor(), { name: `Returned ${i}`, key: `RFI${i}`, description: 'SGN-3.3', visibility: 'private' })
      await putMember(tx, sctx, actor(), project.id, P.editor.userId, 'editor')
      const { spec, documents } = await createSpec(tx, sctx, actor(), project.id, { name: `Checkout ${i}`, type: 'feature', flow: 'requirements-first', markdown: { [kind]: markdown } })
      return { id: documents.find((d) => d.kind === kind)!.id, projectId: project.id, specId: spec.id }
    },
    { userId: P.owner.userId },
  )
}

async function edit(documentId: string, text: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, text, kind, 'api'))
  await until(documentId, (m) => m === text)
}
async function until(documentId: string, check: (markdown: string) => boolean): Promise<void> {
  const end = Date.now() + 5000
  while (!check(await markdownOf(documentId))) {
    if (Date.now() > end) throw new Error("the document's Markdown did not change")
    await new Promise((r) => setTimeout(r, 20))
  }
}
const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as { markdown: string }[])[0]!.markdown

const org = (orgId = A) => `/api/v1/orgs/${orgId}`

/** The document's Word file, as a person downloads it. */
async function wordOf(documentId: string, include: DocumentFilePart[] = []): Promise<Uint8Array> {
  const asked = await w.call(P.owner, 'POST', `${org()}/documents/${documentId}/files`, { format: 'docx', include })
  expect(asked.status).toBe(202)
  await w.t.admin`update jobs set run_at = now() where kind = ${MAKE_JOB} and status = 'queued'`
  for (const job of await queue.claim('rfi-test', [MAKE_JOB], 100, 600)) {
    const ctx: JobContext = { jobId: job.id, kind: MAKE_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await registry.get(MAKE_JOB)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'rfi-test')
  }
  const [row] = (await w.t.admin`select object_id as "objectId" from spec_document_files where id = ${(asked.body as SpecDocumentFile).id}`) as { objectId: string }[]
  return new Uint8Array(await new Response(await w.deps.objects.read(A, row!.objectId)).arrayBuffer())
}
const editorOf = async (documentId: string, include: DocumentFilePart[] = []) => new WordEditor(await wordOf(documentId, include), { author: BOB, at: '2026-12-22T09:15:00Z' })

async function upload(who: Person | null, documentId: string, file: Uint8Array, orgId = A, type: string = DOCX_CONTENT_TYPE) {
  const res = await w.fetch(`${BASE}${org(orgId)}/documents/${documentId}/returned-file`, { method: 'POST', headers: { ...(who ? authHeaders(who, new URL(BASE).origin) : { origin: new URL(BASE).origin }), 'content-type': type }, body: file })
  return { status: res.status, body: (await res.json()) as ReturnedFileAnswer & { error?: { code: string; details?: { reason?: string } } } }
}
async function read(documentId: string, file: Uint8Array, who = P.editor): Promise<ReturnedFileAnswer> {
  const { status, body } = await upload(who, documentId, file)
  expect([status, body.error]).toEqual([200, undefined])
  return body
}
const asInput = ({ place: _p, now: _n, resolved: _r, ...item }: ReturnedItem): ReturnedItemInput => item
const add = (who: Person | null, documentId: string, items: readonly ReturnedItem[], orgId = A) => w.call(who, 'POST', `${org(orgId)}/documents/${documentId}/returned-items`, { items: items.map(asInput) })
async function added(documentId: string, items: readonly ReturnedItem[], who = P.editor): Promise<AddedReturnedItem[]> {
  const answer = await add(who, documentId, items)
  expect([answer.status, answer.body.error]).toEqual([200, undefined])
  return (answer.body as { items: AddedReturnedItem[] }).items
}
const threads = async (documentId: string) => ((await w.call(P.owner, 'GET', `${org()}/documents/${documentId}/comment-threads?status=all&limit=500`)).body as { items: SpecCommentThread[] }).items
const suggestions = async (documentId: string) => ((await w.call(P.owner, 'GET', `${org()}/documents/${documentId}/suggestions?status=all`)).body as { items: Suggestion[] }).items
const brief = (items: readonly ReturnedItem[]) => items.map((i) => [i.kind, i.text || i.words, i.place, i.as])

describe('a file that came back', () => {
  test('is a list first, and what is confirmed is in the document as the person who brought it, from its author', async () => {
    const doc = await newDocument(await checkout())
    const word = await editorOf(doc.id)
    word
      .comment('14 days', `We agreed on 30 days: ${SAID}.`, { answers: [{ text: 'That was for shops.', author: 'Ann', at: '2026-12-22T10:01:00Z' }] })
      .comment('the tax', `${commentMention(P.owner.userId, 'Olivia')}, of which country?`)
      .replace('three times', 'five times')
      .insert('on a Sunday', ' or a holiday')
      .remove(' The total never changes after the customer has confirmed it.')
      .addParagraphs('names the limit.', ['A shop can set *lower* limits.', '1. It says so.'])
      .removeParagraph('Do we need a paper invoice?')
    const file = word.save()
    const answer = await read(doc.id, file)
    expect(answer).toMatchObject({ madeFrom: 'this', hidden: 0, formatting: false })
    const [document] = answer.documents
    expect(document).toMatchObject({ documentId: doc.id, kind: 'design', title: expect.stringMatching(/^Checkout \d+: Design$/), revision: document!.currentRevision, changedBlocks: 0, muchOlder: false, untracked: 0, already: 0 })
    expect(brief(document!.items)).toEqual([
      ['comment', `We agreed on 30 days: ${SAID}.`, 'found', 'comment'],
      ['comment', `${commentMention(P.owner.userId, 'Olivia')}, of which country?`, 'found', 'comment'],
      ['delete', ' The total never changes after the customer has confirmed it.', 'found', 'suggestion'],
      ['insert', 'A shop can set *lower* limits.\n\n1. It says so.', 'found', 'suggestion'],
      ['insert', ' or a holiday', 'found', 'suggestion'],
      ['replace', 'five times', 'found', 'suggestion'],
      ['delete', 'Do we need a paper invoice? Who answers questions about a parcel that is late?', 'found', 'suggestion'],
    ])
    // nothing is written before a person confirms it
    expect([await threads(doc.id), await suggestions(doc.id)]).toEqual([[], []])

    const out = await added(doc.id, document!.items)
    expect(out.map((o) => o.outcome)).toEqual(document!.items.map(() => 'added'))
    const all = await threads(doc.id)
    const [tax, days] = ['the tax', '14 days'].map((words) => all.find((t) => t.anchor.type === 'range' && t.anchor.quote.exact === words))
    expect(days!.comments.map((c) => [c.body, c.authorUserId, c.source, c.sourceRef?.wordAuthor, c.sourceRef?.wordAt])).toEqual([
      [`We agreed on 30 days: ${SAID}.`, P.editor.userId, 'person', BOB, '2026-12-22T09:15:00.000Z'],
      ['That was for shops.', P.editor.userId, 'person', 'Ann', '2026-12-22T10:01:00.000Z'],
    ])
    // a mention in the file is a name
    expect(tax!.comments[0]).toMatchObject({ body: '@Olivia, of which country?', mentions: [] })
    const made = await suggestions(doc.id)
    expect(made.map((s) => [s.kind, s.beforeText, s.afterText, s.authorUserId, s.sourceRef.wordAuthor]).sort()).toEqual(
      [
        ['delete', ' The total never changes after the customer has confirmed it.', '', P.editor.userId, BOB],
        ['delete', 'Do we need a paper invoice? Who answers questions about a parcel that is late?', '', P.editor.userId, BOB],
        ['insert', '', ' or a holiday', P.editor.userId, BOB],
        ['insert', '', expect.stringContaining('It says so.'), P.editor.userId, BOB],
        ['replace', 'three times', 'five times', P.editor.userId, BOB],
      ].sort(),
    )
    // accepted, the text says what Bob's file says, and his stars and numbers are text
    const decided = await w.call(P.owner, 'POST', `${org()}/documents/${doc.id}/suggestions/decide`, { decision: 'accept' })
    expect((decided.body as { decided: unknown[] }).decided).toHaveLength(5)
    await until(doc.id, (m) => m.includes('five times'))
    const now = await markdownOf(doc.id)
    expect(now).toContain('names the limit.\n\nA shop can set \\*lower\\* limits.\n\n1\\. It says so.\n\n## Delivery')
    expect(now).toContain('shows the total with the tax.\n')
    expect(now).toContain('Orders placed on a Sunday or a holiday leave on Monday.')
    expect(now.trimEnd()).toEndWith('## Open questions')
  })

  test('adds nothing twice: the same file, a later copy, two calls at once, and what was deleted or decided since', async () => {
    const doc = await newDocument(await checkout())
    const sent = await wordOf(doc.id)
    const first = new WordEditor(sent, { author: BOB, at: '2026-12-22T09:15:00Z' }).comment('14 days', 'Thirty.').comment('1 EUR', 'Too small').comment('1 EUR', 'Too small', { nth: 2 }).replace('three times', 'five times')
    const file = first.save()
    const [before] = (await read(doc.id, file)).documents
    expect(before!.items).toHaveLength(4)
    const both = await Promise.all([added(doc.id, before!.items), added(doc.id, before!.items, P.owner)])
    for (const i of before!.items.keys()) expect(both.map((o) => o[i]!.outcome).sort()).toEqual(['added', 'already'])
    expect([(await threads(doc.id)).length, (await suggestions(doc.id)).length]).toEqual([3, 1])
    expect((await added(doc.id, before!.items)).map((o) => o.outcome)).toEqual(['already', 'already', 'already', 'already'])

    const again = (await read(doc.id, file)).documents[0]!
    expect([again.items, again.already]).toEqual([[], 4])

    // the thread is deleted, the suggestion decided, and the document goes on
    const thirty = (await threads(doc.id)).find((t) => t.comments[0]!.body === 'Thirty.')!
    expect((await w.call(P.editor, 'DELETE', `${org()}/comments/${thirty.comments[0]!.id}`)).status).toBeLessThan(300)
    const [suggestion] = await suggestions(doc.id)
    expect((await w.call(P.owner, 'POST', `${org()}/suggestions/${suggestion!.id}/reject`, {})).status).toBe(200)

    // Bob goes on in his copy
    const later = new WordEditor(file, { author: BOB, at: '2026-12-23T08:00:00Z' }).comment('the tax', 'Which?')
    const [copy] = (await read(doc.id, later.save())).documents
    expect([brief(copy!.items), copy!.already]).toEqual([[['comment', 'Which?', 'found', 'comment']], 4])
  })

  test('with our own comments and suggestions in it brings back only what is new: an answer goes to its thread', async () => {
    const doc = await newDocument(await checkout())
    const env = commentsEnv(w.deps)
    const thread = await createThread(env, { userId: P.owner.userId, source: 'person' }, A, doc.id, { anchor: { type: 'quote', quote: { exact: 'cards, PayPal' } }, body: 'Cards only, for now?' })
    w.clock.now += 90_000
    // with a kind (RVW-1), which the file says before the words: it is still known
    const resolved = await createThread(env, { userId: P.owner.userId, source: 'person' }, A, doc.id, { anchor: { type: 'document' }, body: 'Looks good', kind: 'missing' })
    expect((await w.call(P.owner, 'POST', `${org()}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: '30 seconds' } }, text: '10 seconds' })).status).toBe(201)
    const word = await editorOf(doc.id, ['comments', 'suggestions'])
    const untouched = (await read(doc.id, word.save())).documents[0]!
    expect([untouched.items, untouched.already]).toEqual([[], 3])

    // Bob answers in Word, which drops the seconds of our times
    const seconds = (xml: string) => xml.replace(/(w:date="[^"]*:\d\d):\d\d(?:\.\d+)?Z"/g, '$1:00Z"')
    word.answer('Cards only, for now?', 'PayPal is a must.', { at: '2026-12-23T09:00:00Z' }).rewrite('word/document.xml', seconds).rewrite('word/comments.xml', seconds)
    const answered = word.save()
    const [document] = (await read(doc.id, answered)).documents
    expect(document!.items).toEqual([expect.objectContaining({ kind: 'answer', text: 'PayPal is a must.', words: 'Cards only, for now?', threadId: thread.id, author: BOB, anchor: null })])
    expect(document!.already).toBe(3)
    expect(await added(doc.id, document!.items)).toEqual([{ key: document!.items[0]!.key, outcome: 'added', threadId: thread.id, suggestionId: null, failure: null }])
    const now = await threads(doc.id)
    expect(now.map((t) => t.comments.map((x) => x.body))).toEqual([['Cards only, for now?', 'PayPal is a must.'], ['Looks good']])
    expect(now[1]!.id).toBe(resolved.id)
    expect((await read(doc.id, answered)).documents[0]!.items).toEqual([])
    // an answer to a thread of another document is refused
    const other = await newDocument('# Other\n\nText.\n')
    expect(await added(other.id, document!.items)).toMatchObject([{ outcome: 'failed', failure: 'refused' }])
  })

  test('a flag with its answers comes through Word: it is known, an answer from there stands under it, and it can be decided as before (SOU-2)', async () => {
    const doc = await newDocument(await checkout())
    const ask = { question: 'Which one is right?', answers: [{ title: 'The page', pro: '', con: '', side: 'here' as const, change: 'keep' as const, text: '', settles: [] }, { title: 'The handbook', pro: '', con: '', side: 'here' as const, change: 'replace' as const, text: 'cards only', settles: [] }], recommended: 1 }
    const thread = await createThread(commentsEnv(w.deps), { userId: P.owner.userId, source: 'agent' }, A, doc.id, { anchor: { type: 'quote', quote: { exact: 'cards, PayPal' } }, body: 'The handbook allows cards only.', kind: 'contradicts', ask })
    const word = await editorOf(doc.id, ['comments'])
    const before = (await read(doc.id, word.save())).documents[0]!
    expect([before.items, before.already]).toEqual([[], 1])
    word.answer('The handbook allows cards only.', 'PayPal is a must.', { at: '2026-12-23T09:00:00Z' })
    expect(await added(doc.id, (await read(doc.id, word.save())).documents[0]!.items)).toMatchObject([{ outcome: 'added', threadId: thread.id }])
    // words beside it are others now, as when the text comes back changed
    await edit(doc.id, (await markdownOf(doc.id)).replace('cards, PayPal', 'today cards, PayPal'))
    const [now] = await threads(doc.id)
    expect(now).toMatchObject({ id: thread.id, status: 'open', kind: 'contradicts', orphanedAt: null, flag: { question: { text: ask.question, recommended: 1 } } })
    expect(now!.comments).toHaveLength(2)
  })

  test('a change in what a suggestion of ours adds is a comment while that is open, and a suggestion once it is accepted', async () => {
    const sent = async () => {
      const doc = await newDocument(await checkout())
      const made = await w.call(P.owner, 'POST', `${org()}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: '30 seconds' } }, text: '10 seconds by day, or 20 at night' })
      const file = (await editorOf(doc.id, ['suggestions'])).replace('10 seconds', '15 seconds').save()
      return { doc, file, decide: (how: 'accept' | 'reject') => w.call(P.owner, 'POST', `${org()}/suggestions/${(made.body as Suggestion).id}/${how}`, {}) }
    }
    const open = await sent()
    const [found] = (await read(open.doc.id, open.file)).documents
    expect(found!.items).toMatchObject([{ kind: 'replace', words: '10 seconds', text: '15 seconds', place: 'found', as: 'comment', anchor: null }])
    expect(found!.items[0]!.inSuggestion).toContain('10 seconds by day, or 20 at night')
    expect(await added(open.doc.id, found!.items)).toMatchObject([{ outcome: 'added', suggestionId: null }])
    const [thread] = await threads(open.doc.id)
    expect(thread!.comments[0]!.body).toMatch(/replace “10 seconds” with “15 seconds”\nIt is in the text that a suggestion adds: “.*10 seconds by day, or 20 at night/)
    expect(await suggestions(open.doc.id)).toHaveLength(1)

    const accepted = await sent()
    expect((await accepted.decide('accept')).status).toBe(200)
    const [after] = (await read(accepted.doc.id, accepted.file)).documents
    expect(after!.items).toMatchObject([{ words: '10 seconds', text: '15 seconds', place: 'found', as: 'suggestion' }])
    expect(after!.items[0]!.inSuggestion).toBeUndefined()
    await added(accepted.doc.id, after!.items)
    expect((await suggestions(accepted.doc.id)).filter((s) => s.status === 'pending').map((s) => [s.kind, s.beforeText, s.afterText])).toEqual([['replace', '10 seconds', '15 seconds']])

    const rejected = await sent()
    expect((await rejected.decide('reject')).status).toBe(200)
    expect((await read(rejected.doc.id, rejected.file)).documents[0]!.items).toMatchObject([{ words: '10 seconds', place: 'gone', as: 'comment', anchor: null }])
  })

  test('with new beginnings of paragraphs, rows, a picture and the words of two people at one place: nothing is lost, and the accepted text is what Word shows (#2498)', async () => {
    const doc = await newDocument(await checkout())
    const ANN = { author: 'Ann', at: '2026-12-22T10:01:00Z' }
    const word = await editorOf(doc.id)
    word
      // Ann corrects what Bob wrote, and writes on behind it
      .insert('PayPal and an invoice', ' or a transfer from Europe')
      .replace('from Europe', 'from the EU', ANN)
      .insert('on a Sunday', ' or a holiday')
      .insert(' or a holiday', ' in Spain', ANN)
      .insert('PayPal opens in a', ' ')
      .insert('was charged. ', 'We are sorry.')
      .splitBefore('The cart stays')
      .joinAfter('A parcel to an island')
      .removeRow('2,500 EUR')
      .removeRow('20 EUR')
      .picture('with the tax', 'The new bill')
      .picture('names the limit', '')
      // a paragraph may stand beside code, and the code may go
      .addParagraphs('LAST_HOUR', ['On Saturdays it is 12.'])
    const [document] = (await read(doc.id, word.save())).documents
    expect(document!.untracked).toBe(0)
    expect(document!.items.filter((i) => i.as === 'comment').map((i) => [i.kind, i.paragraph, i.place])).toEqual([
      ['insert', 'picture', 'found'],
      ['delete', null, 'found'],
      ['insert', 'picture', 'found'],
      ['delete', 'joined', 'found'],
      ['insert', 'split', 'found'],
    ])
    expect((await added(doc.id, document!.items)).map((o) => o.outcome)).toEqual(document!.items.map(() => 'added'))
    expect((await threads(doc.id)).map((t) => [t.anchor.type === 'range' && t.anchor.quote.exact.slice(0, 20), t.comments[0]!.body]).sort()).toEqual(
      [
        ['The payment page sho', 'Suggested in Word: add the picture “The new bill”, which is in the Word file'],
        ['PayPal', 'Suggested in Word: delete “PayPal | 1 EUR | 2,500 EUR | Everyone\nInvoice | 20 EUR | 500 EUR | Customers with three paid orders”'],
        ['An order above the l', 'Suggested in Word: add a picture, which is in the Word file'],
        ['Orders placed before', 'Suggested in Word: “Orders placed before 14:00 leave the same day. Orders placed…” goes on in the paragraph before it'],
        ['When the bank does n', 'Suggested in Word: begin a new paragraph before “The cart stays as it was, and the customer can try again.”'],
      ].sort(),
    )
    await w.call(P.owner, 'POST', `${org()}/documents/${doc.id}/suggestions/decide`, { decision: 'accept' })
    await until(doc.id, (m) => m.includes('from the EU'))
    const now = await markdownOf(doc.id)
    expect(now).toContain('We accept cards, PayPal and an invoice or a transfer from the EU for customers we know.')
    expect(now).toContain('Orders placed on a Sunday or a holiday in Spain leave on Monday.')
    expect(now).toContain('nothing was charged. We are sorry. The cart stays as it was')
    expect(now).toContain('const LAST_HOUR = 14\n```\n\nOn Saturdays it is 12.\n\n## Errors')
    // the same file again brings nothing
    expect((await read(doc.id, word.save())).documents[0]!.items).toEqual([])
  })

  test('tells how many paragraphs were changed or taken out without tracking, and counts no comment of the Markdown (#2498)', async () => {
    const doc = await newDocument(`<!-- Write what the team decided. -->\n\n${await checkout()}`)
    const untracked = async (edit: (word: WordEditor) => unknown) => {
      const word = await editorOf(doc.id)
      edit(word)
      return (await read(doc.id, word.save())).documents[0]!.untracked
    }
    expect(await untracked(() => undefined)).toBe(0)
    expect(await untracked((word) => word.typeOver('three times', 'five times').dropParagraph('A card is charged').dropParagraph('Do we need a paper invoice?'))).toBe(3)
    const old = await editorOf(doc.id)
    old.dropParagraph('A card is charged')
    await edit(doc.id, (await markdownOf(doc.id)).replace('three times', 'four times'))
    expect((await read(doc.id, old.save())).documents[0]!.untracked).toBe(1)
  })

  test('of an older version says so, and what is gone or changed is not lost', async () => {
    const markdown = await checkout()
    const doc = await newDocument(markdown)
    const word = await editorOf(doc.id)
    word.comment('A parcel to an island', 'Which islands?').replace('three times', 'five times').replace('30 seconds', '10 seconds').comment('1 EUR', 'Too small', { nth: 2 }).insert('the day the parcel', ' really').addParagraphs('A card is charged', ['A refund takes a week.'])
    await edit(
      doc.id,
      markdown
        .replace('> A parcel to an island takes two days more. The page says so before the customer pays.\n\n', '')
        .replace('refused three times, we ask', 'refused three times, we always ask')
        .replace('does not answer within 30 seconds, we tell', 'is slow, we tell'),
    )
    const [document] = (await read(doc.id, word.save())).documents
    expect(document).toMatchObject({ changedBlocks: 3, muchOlder: false })
    expect(document!.revision!).toBeLessThan(document!.currentRevision)
    const by = Object.fromEntries(document!.items.map((i) => [i.text, i]))
    expect(by['Which islands?']).toMatchObject({ place: 'gone', anchor: null, now: null, words: 'A parcel to an island' })
    expect(by['five times']).toMatchObject({ place: 'unsure', as: 'suggestion', now: expect.stringContaining('three times') })
    expect(by['10 seconds']).toMatchObject({ place: 'unsure', as: 'comment', now: expect.stringContaining('When the bank is slow') })
    expect(by['Too small']).toMatchObject({ place: 'found', anchor: { quote: { exact: '1 EUR' } } })
    // a new line of a list is no suggestion
    expect(by['A refund takes a week.']).toMatchObject({ place: 'found', as: 'comment', paragraph: 'after' })

    const out = await added(doc.id, document!.items)
    expect(out.map((o) => o.outcome)).toEqual(document!.items.map(() => 'added'))
    const all = await threads(doc.id)
    const about = (text: string) => all.find((t) => t.comments[0]!.body.includes(text))!
    expect(about('Which islands?')).toMatchObject({ anchor: { type: 'document' }, comments: [{ body: 'In Word this was on “A parcel to an island”:\nWhich islands?' }] })
    expect(about('10 seconds')).toMatchObject({ anchor: { type: 'range' }, comments: [{ body: 'Suggested in Word: replace “30 seconds” with “10 seconds”' }] })
    expect(about('A refund')).toMatchObject({ anchor: { type: 'range', quote: { exact: 'A card is charged when the order is placed.' } }, comments: [{ body: 'Suggested in Word: add “A refund takes a week.”' }] })
    expect((await suggestions(doc.id)).map((s) => [s.kind, s.beforeText, s.afterText])).toEqual(expect.arrayContaining([['replace', 'three times', 'five times'], ['insert', '', ' really']]))
  })

  test('of a much older version, of another document, or of nobody knows what, says so', async () => {
    const markdown = await checkout()
    const doc = await newDocument(markdown)
    const word = await editorOf(doc.id)
    const file = word.comment('the tax', 'Which?').save()
    await edit(doc.id, '# Checkout\n\nAll of it was written again.\n\nThe payment page shows the total with the tax. The total never changes after the customer has confirmed it.\n')
    expect((await read(doc.id, file)).documents[0]).toMatchObject({ muchOlder: true, items: [{ place: 'found' }] })

    const other = await newDocument('# Another\n\nText.\n')
    const wrong = await read(other.id, file)
    expect(wrong.madeFrom).toBe('other')
    expect(wrong.documents.map((d) => [d.documentId, d.items.length])).toEqual([[doc.id, 1]])

    const unknown = new WordEditor(await wordOf(doc.id)).comment('the tax', 'Which?').rewrite('word/document.xml', (xml) => xml.replace(/<w:bookmark(?:Start|End)[^>]*\/>/g, '')).rewrite('docProps/custom.xml', () => '<Properties/>')
    const found = await read(doc.id, unknown.save())
    expect(found).toMatchObject({ madeFrom: 'unknown', documents: [{ documentId: doc.id, revision: null, muchOlder: false, items: [{ place: 'found' }] }] })
  })

  test('of several documents gives each its own, and tells of those that are not theirs to comment on', async () => {
    const [one, two, hidden] = [await newDocument('# One\n\nThe same words.\n'), await newDocument('# Two\n\nThe same words.\n'), await newDocument('# Three\n\nThe same words.\n')]
    await w.t.admin`delete from spec_project_members where project_id = ${hidden.projectId} and user_id = ${P.editor.userId}`
    const [a, b, c] = await Promise.all([one, two, hidden].map(async (d) => ({ markdown: await markdownOf(d.id), id: d.id, revision: 1 })))
    const word = new WordEditor(await sentFile(a!, b!, c!), { author: BOB, at: '2026-12-22T09:15:00Z' })
    word.comment('same words', 'first').comment('same words', 'second', { nth: 2 }).comment('same words', 'third', { nth: 3 }).typeOver('Two', '2')
    const answer = await read(two.id, word.save())
    expect(answer.documents.map((d) => [d.documentId, d.items.map((i) => i.text), d.untracked])).toEqual([
      [two.id, ['second'], 1],
      [one.id, ['first'], 0],
    ])
    expect([answer.madeFrom, answer.hidden]).toEqual(['this', 1])
    expect(await added(one.id, answer.documents[1]!.items)).toMatchObject([{ outcome: 'added' }])
  })
})

describe('who may, and what is refused', () => {
  test('members who may comment, also through a share; nobody else learns anything', async () => {
    const doc = await newDocument(await checkout())
    const file = (await editorOf(doc.id)).comment('the tax', 'Which?').replace('three times', 'five times').save()
    const { items } = (await read(doc.id, file)).documents[0]!
    expect((await upload(null, doc.id, file)).status).toBe(401)
    for (const who of [P.outsider, P.viewer]) expect((await upload(who, doc.id, file)).status).toBe(404)
    expect((await add(null, doc.id, items)).status).toBe(401)
    expect((await add(P.outsider, doc.id, items)).status).toBe(404)
    await w.t.admin`delete from spec_project_members where project_id = ${doc.projectId} and user_id = ${P.editor.userId}`
    expect((await upload(P.editor, doc.id, file)).status).toBe(404)
    // someone the document is shared with as a Viewer reads it only; as a Commenter they comment and may not suggest
    const share = (level: 'viewer' | 'commenter') => w.t.db.withOrg(A, (tx) => putShare(tx, sctx, actor(), doc.id, P.editor.userId, level))
    await share('viewer')
    expect((await upload(P.editor, doc.id, file)).status).toBe(403)
    expect((await add(P.editor, doc.id, items)).status).toBe(403)
    await share('commenter')
    const theirs = (await read(doc.id, file)).documents[0]!
    const maySuggest = theirs.items.some((i) => i.as === 'suggestion')
    const out = await added(doc.id, items)
    expect(out.map((o) => o.outcome)).toEqual(['added', 'added'])
    expect((await suggestions(doc.id)).length).toBe(maySuggest ? 1 : 0)
    expect([await threads(doc.id), await suggestions(doc.id)].flat()).toHaveLength(2)
  })

  test('a file that is no Word file, has macros, is damaged or says too much', async () => {
    const doc = await newDocument(await checkout())
    const refused = async (file: Uint8Array) => {
      const { status, body } = await upload(P.editor, doc.id, file)
      return [status, body.error?.code, body.error?.details?.reason]
    }
    const sent = await wordOf(doc.id)
    const word = () => new WordEditor(sent).comment('the tax', 'x')
    expect(await refused(new TextEncoder().encode('%PDF-1.7'))).toEqual([422, 'word_file_refused', 'not_word'])
    expect(await refused(word().part('word/vbaProject.bin', 'x').save())).toEqual([422, 'word_file_refused', 'macros'])
    expect(await refused(word().rewrite('word/document.xml', () => 'not XML').save())).toEqual([422, 'word_file_refused', 'unreadable'])
    // 260 MB of XML in a file of 260 kB
    expect(await refused(word().rewrite('word/document.xml', (xml) => xml + ' '.repeat(260 * 1024 * 1024)).save())).toEqual([422, 'word_file_refused', 'too_large'])
    const many = '<w:p><w:ins w:id="1" w:author="A"><w:r><w:t>new</w:t></w:r></w:ins><w:r><w:t>x</w:t></w:r></w:p>'.repeat(RETURNED_FILE_LIMITS.items + 1)
    expect(await refused(word().rewrite('word/document.xml', (xml) => xml.replace('</w:body>', `${many}</w:body>`)).save())).toEqual([422, 'word_file_refused', 'too_many'])
    expect((await upload(P.editor, doc.id, sent, A, 'text/plain')).status).toBe(415)
    expect((await add(P.editor, doc.id, [])).status).toBe(400)
  })

  test('an item with a credential fails alone, and a long comment is split', async () => {
    const doc = await newDocument(await checkout())
    const long = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' ')
    const file = (await editorOf(doc.id)).comment('the tax', `Use ${['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_')}`).comment('14 days', long).comment('1 EUR', `The test shop:\nPassword: ${['Kx7', 'tr9pQ2zLm'].join('-')}`).comment('2,500 EUR', 'Password: required').save()
    const { items } = (await read(doc.id, file)).documents[0]!
    const out = await added(doc.id, items)
    expect(out.map((o, i) => [items[i]!.words, o.outcome, o.failure])).toEqual([
      ['14 days', 'added', null],
      ['the tax', 'failed', 'secret'],
      ['1 EUR', 'failed', 'secret'],
      ['2,500 EUR', 'added', null],
    ])
    const all = await threads(doc.id)
    const parts = all.find((t) => t.comments.length > 1)!.comments
    expect(parts.length).toBe(4)
    expect(parts.every((c) => c.body.length <= 4000 && c.sourceRef?.wordAuthor === BOB)).toBe(true)
    expect(parts.map((c) => c.body).join(' ')).toBe(long)
  })

  test('the hourly limit, and the kill switch', async () => {
    const doc = await newDocument('# One\n\nWords.\n')
    const junk = new TextEncoder().encode('no')
    const statuses: number[] = []
    for (let i = 0; i < RETURNED_FILE_LIMITS.perHour + 1; i++) {
      w.clock.now += 1100
      statuses.push((await upload(P.owner, doc.id, junk)).status)
    }
    expect(statuses.at(-1)).toBe(429)
    expect(statuses.slice(0, -1).every((s) => s === 422)).toBe(true)

    const flag = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.returned_files', () => (on ? { enabled: true } : { enabled: true, denyOrgs: [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SGN-3.3 test: ${on ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    }
    const file = (await editorOf(doc.id)).comment('Words', 'x').save()
    const { items } = (await read(doc.id, file)).documents[0]!
    await flag(false)
    try {
      expect(await upload(P.editor, doc.id, file)).toMatchObject({ status: 403, body: { error: { code: 'feature_disabled' } } })
      expect((await add(P.editor, doc.id, items)).status).toBe(403)
    } finally {
      await flag(true)
    }
    expect((await upload(P.editor, doc.id, file)).status).toBe(200)
  })
})
