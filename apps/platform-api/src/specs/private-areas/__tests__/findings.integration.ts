/**
 * RVW-4 and KNW-3: a finding in somebody's private note, whose change is for a document of the project. Pia takes it, a colleague decides
 * over there, and her finding follows; the colleague is told nothing of the note. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { privateWorld, SECRET, type NoteFile, type PrivateWorld, type Who } from './world.ts'

setDefaultTimeout(60_000)

let p: PrivateWorld
let note: NoteFile
let page: NoteFile
let threadId = ''

const call = (who: Who, method: string, path: string, body?: unknown) => p.app.call(p.P[who], method, path, body)
const text = async (who: Who, of: NoteFile) => (await call(who, 'GET', p.org(`/documents/${of.documentId}`))).body.markdown as string
const threads = async () => (await call('pia', 'GET', p.org(`/documents/${note.documentId}/comment-threads?status=all`))).body.items as Array<{ status: string; suggestion: unknown; comments: Array<{ body: string; authorName: string }> }>

beforeAll(async () => {
  p = await privateWorld()
  note = await p.note(p.P.pia, await p.areaOf(p.P.pia), `idea-${SECRET}.md`, `# Idea ${SECRET}\n\nA shopper can ask for 60 days.\n`)
  page = await p.note(p.P.lead, p.project.id, 'refunds.md', '# Refunds\n\nA refund is made within 30 days.\n')
  const thread = await call('pia', 'POST', p.org(`/documents/${note.documentId}/comment-threads`), {
    anchor: { type: 'quote', quote: { exact: '60 days' } },
    body: `The ${SECRET} page says 30.`,
    kind: 'contradicts',
    offer: { change: 'replace', text: '30 days', label: 'Use 30 days' },
    other: { type: 'document', documentId: page.documentId, quote: '30 days', offer: { change: 'replace', text: '60 days', label: 'Use 60 days there' } },
  })
  expect([thread.status, thread.status === 201 ? null : thread.body]).toEqual([201, null])
  threadId = thread.body.id
}, 120_000)
afterAll(() => p?.close(), 60_000)

test('she takes the change for the shared page: a colleague accepts it there, and the finding in her note is settled; taken back, it is open again', async () => {
  const taken = await call('pia', 'POST', p.org(`/documents/${note.documentId}/comment-threads/take-offers`), { threadIds: [threadId], side: 'there' })
  expect(taken.body).toEqual({ items: [{ threadId, state: 'waits', reason: null, suggestionId: expect.any(String), documentId: page.documentId }] })
  const { suggestionId } = taken.body.items[0]
  // a colleague sees a suggestion of hers, and nothing of the note
  const seen = await call('eddie', 'GET', p.org(`/suggestions/${suggestionId}`))
  expect(seen.body).toMatchObject({ status: 'pending', afterText: '60 days', authorUserId: p.P.pia.userId, answersThreadId: null })
  const accepted = await call('eddie', 'POST', p.org(`/suggestions/${suggestionId}/accept`))
  expect(accepted.status).toBe(200)
  for (const answer of [seen, accepted, await call('eddie', 'GET', p.org(`/documents/${page.documentId}/suggestions?status=decided`)), await call('lead', 'GET', p.of(p.project.id, '/activity')), await call('owner', 'GET', p.of(p.project.id, '/activity')), await call('owner', 'GET', p.org(`/suggestions/${suggestionId}`))]) {
    expect(answer.status).toBe(200)
    for (const word of [SECRET, threadId, note.id, note.documentId]) expect(answer.text).not.toContain(word)
  }
  expect(await text('eddie', page)).toContain('within 60 days')
  expect(await threads()).toMatchObject([{ status: 'resolved', suggestion: { id: suggestionId, documentId: page.documentId, status: 'accepted' }, comments: [{}, { authorName: 'Eddie Editor', body: 'Resolved: the suggestion that answers this comment was accepted (a change of the other document).' }] }])

  // not hers to undo from anywhere else, and gone for whoever cannot open her note
  for (const who of ['eddie', 'owner', 'admin'] as const) {
    expect((await call(who, 'POST', p.org(`/documents/${note.documentId}/comment-threads/take-back`), { suggestionIds: [suggestionId] })).status).toBe(404)
    expect((await call(who, 'POST', p.org(`/documents/${note.documentId}/comment-threads/take-offers`), { threadIds: [threadId] })).status).toBe(404)
  }
  expect((await call('eddie', 'POST', p.org(`/documents/${page.documentId}/comment-threads/take-back`), { suggestionIds: [suggestionId] })).body.items).toEqual([{ suggestionId, state: 'refused', reason: 'gone' }])
  expect((await call('pia', 'POST', p.org(`/documents/${note.documentId}/comment-threads/take-back`), { suggestionIds: [suggestionId] })).body.items).toEqual([{ suggestionId, state: 'taken_back', reason: null }])
  expect(await threads()).toMatchObject([{ status: 'open', suggestion: null }])
  await p.until(async () => (await text('eddie', page)).includes('within 30 days'), 'the text of before')
})
