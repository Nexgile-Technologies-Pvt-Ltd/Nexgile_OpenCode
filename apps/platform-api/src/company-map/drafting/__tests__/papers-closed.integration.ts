/**
 * DRF-3 (#2448): who may not open a document does not see its sentence, its name or its page, whatever they ask the map for. They see that an entry is from a document that they may not open. The
 * test goes through every route of the map that gives something, so one that is added later is in it by itself.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type CompanyMapEntry, type CompanyMapList, ROUTES } from '@nexgile/platform-client'
import { readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { countingEntries } from '../../counting.ts'
import { type DraftWorld, draftWorld, MODEL } from './draft-world.ts'
import { addPaper, askedFor, honest, type SaidMeaning } from './papers-world.ts'

const NAME = 'Plan of the board 2027.md'
const CUSTOMER = 'A customer is a company in which Quentin holds shares.'
const HIDDEN = 'A raven is a partner whom Quentin wants to buy in secret.'
const OPEN = 'A pallet is what sixty boxes stand on.'
const said: SaidMeaning[] = [{ word: 'customer', quote: CUSTOMER }, { word: 'Raven', quote: HIDDEN, also: ['partner'] }, { word: 'Pallet', quote: OPEN }]
/** What only who may open the document knows: its words, its name, and the pages. */
const SECRET = /quentin|shares|in secret|board 2027|page 4\d/i

let w: DraftWorld
let closed: string
let run: string
beforeAll(async () => {
  w = await draftWorld({ isTwice: false })
  closed = await addPaper(w, { name: NAME, text: `# Words\n\n${CUSTOMER}\n\n${HIDDEN}\n`, page: 41 })
  await readByOnly(w.x.w.t.admin, { orgId: w.x.A, projectId: null, fileId: closed, people: [w.P.editor.userId, w.P.admin.userId] })
  const open = await addPaper(w, { name: 'warehouse.md', text: `${OPEN}\n` })
  w.model.reset((got) => (askedFor(got) === 'place' ? { text: JSON.stringify({ places: [{ sentence: 1, entry: 'thing/customer' }, { sentence: 2, entry: null }, { sentence: 3, entry: null }] }) } : honest(said)(got)))
  run = (await w.start({ papers: [{ kind: 'file', id: closed }, { kind: 'file', id: open }], model: MODEL })).id
  expect(await w.work(run)).toBe('done')
}, 180_000)
afterAll(async () => { await w?.close() }, 60_000)

const url = (path: string) => `/api/v1/orgs/${w.x.A}/company-map${path}`
const read = async <T>(who: Person, path: string): Promise<T> => { const { status, body, text } = await w.app.call(who, 'GET', url(path)); if (status !== 200) throw new Error(`${path}: ${status} ${text.slice(0, 300)}`); return body as T }
const entry = (who: Person, key: string) => read<CompanyMapEntry>(who, `/entries/${key}`)
const decide = async (who: Person, key: string, decision: object) => {
  const { status, text } = await w.app.call(who, 'POST', url(`/entries/${key}`), decision)
  expect([key, status, text.slice(0, 300)]).toEqual([key, 200, expect.any(String)])
}
/** Everything that somebody can ask the map for about these entries, and the answers. */
async function everything(ask: (path: string) => Promise<{ status: number; text: string }>, keys: readonly string[]): Promise<{ path: string; status: number; text: string }[]> {
  const paths = Object.values(ROUTES as Record<string, { method: string; path: string; response: unknown }>).flatMap(({ method, path }) => {
    if (method !== 'GET' || !path.startsWith('/api/v1/orgs/:orgId/company-map') || path.endsWith('/events')) return []
    const own = path.replace(':orgId', w.x.A).replace(':runId', run)
    return path.includes(':entryId') || path.includes('/matches/') ? keys.map((key) => own.replace(':kind', key.split('/')[0]!).replace(':entryId', key.split('/')[1]!)) : [own]
  })
  const now = new Date(w.env.now()).toISOString()
  const more = ['', '?state=all', '?state=all&search=quentin', '?state=all&search=raven', `?state=all&source=${encodeURIComponent(`document ${NAME}`)}`, ...keys.flatMap((key) => [`/versions/changes?entry=${key}`, `/versions/entry?entry=${key}&at=${now}`, `/uses?entries=${key}`, `/notes?entry=${key}`]), '/versions/changes', '/known-word?word=raven', `/draft-papers?search=${encodeURIComponent('board')}`].map(url)
  return Promise.all([...new Set([...paths, ...more])].map(async (path) => ({ path, ...await ask(path) })))
}
const KEYS = ['thing/customer', 'word/raven', 'word/pallet']

test('who may open it reads each sentence, with its page and the way to it', async () => {
  const word = await entry(w.P.editor, 'word/raven')
  expect(word.origins).toMatchObject([{ kind: 'document', ref: NAME, place: 'page 41', quote: HIDDEN, access: 'open', file: closed }])
  expect([word.content.description, word.sources]).toEqual([HIDDEN, [`document ${NAME}`]])
  expect((await entry(w.P.editor, 'thing/customer')).origins.filter(({ kind }) => kind === 'document')).toMatchObject([{ quote: CUSTOMER }])
  expect((await read<CompanyMapList>(w.P.editor, '?state=all&search=quentin')).entries.map(({ id }) => id).sort()).toEqual(['customer', 'raven'])
})

describe('who writes and approves, and may not open it', () => {
  test('gets no word of it from any route, and is told that there is a document', async () => {
    for (const { path, status, text } of await everything((path) => w.app.call(w.P.owner, 'GET', path), KEYS)) expect([path, status < 500, SECRET.exec(text)?.[0] ?? null]).toEqual([path, true, null])
    const word = await entry(w.P.owner, 'word/raven')
    expect(word.origins).toEqual([{ kind: 'document', ref: '', place: null, quote: null, access: 'closed', file: null, readAt: null, foundBy: null }])
    expect([word.title, word.content.description, word.sources, word.more, word.may]).toEqual(['Raven', undefined, [], false, { write: true, approve: true }])
    // the draft stands there all the same, and names no document of it
    expect((await w.get(run, w.P.owner)).papers).toMatchObject([{ file: null, name: null, state: 'read', dated: null, quotes: [] }, { name: 'warehouse.md', quotes: [{ quote: OPEN }] }])
  }, 30_000)

  test('a search does not tell them that a word stands in it', async () => {
    expect((await read<CompanyMapList>(w.P.owner, '?state=all&search=quentin')).total).toBe(0)
    expect((await read<CompanyMapList>(w.P.owner, '?state=all&search=raven')).entries.map(({ id }) => id)).toEqual(['raven'])
    expect((await read<CompanyMapList>(w.P.owner, `?state=all&source=${encodeURIComponent(`document ${NAME}`)}`)).total).toBe(0)
  })

  test('what they write does not take away what they do not see', async () => {
    const before = await entry(w.P.owner, 'word/raven')
    await decide(w.P.owner, 'word/raven', { decision: 'change', revision: before.revision, content: { ...before.content, avoid: ['crow'] } })
    const after = await entry(w.P.editor, 'word/raven')
    expect([after.content.description, after.content.avoid, after.origins[0]!.quote]).toEqual([HIDDEN, ['crow'], HIDDEN])
  })
})

test('when it counts, neither who only reads nor a program gets a word of it, in the map of today and of before', async () => {
  for (const key of ['word/raven', 'word/pallet']) {
    const before = await entry(w.P.owner, key)
    await decide(w.P.owner, key, { decision: 'change', revision: before.revision, content: { ...before.content, owner: 'role:sales', valid: { from: '2026-01-01', until: null } } })
    const { digest, revision } = await entry(w.P.admin, key)
    await decide(w.P.admin, key, { decision: 'approve', seen: digest, revision })
  }
  for (const { path, status, text } of await everything((path) => w.app.call(w.P.viewer, 'GET', path), KEYS)) expect([path, status < 500, SECRET.exec(text)?.[0] ?? null]).toEqual([path, true, null])
  const seen = await entry(w.P.viewer, 'word/raven')
  expect([seen.state, seen.content.description, seen.origins.map(({ access }) => access)]).toEqual(['approved', undefined, ['closed']])
  expect((await entry(w.P.viewer, 'word/pallet')).content.description).toBe(OPEN)

  const at = new Date()
  for (const [kind, userId, role] of [['personal', w.P.viewer.userId, null], ['service', null, 'viewer']] as const) {
    const { token } = await w.x.w.t.db.withOrg(w.x.A, (tx) => insertToken(tx, { kind, userId, name: `t-${kind}`, scopes: ['company_map:read'] as never, serviceRole: role, createdBy: w.P.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) } as never))
    const answers = await everything((path) => w.app.call(null as never, 'GET', path, undefined, { authorization: `Bearer ${token}` }), KEYS)
    expect(answers.some(({ status }) => status === 200)).toBe(true)
    for (const { path, text } of answers) expect([kind, path, SECRET.exec(text)?.[0] ?? null]).toEqual([kind, path, null])
  }
  // what an agent gets: for its person, and for everybody who reads the answer
  const standing = { role: 'editor' } as never
  const own = (viewer: object) => w.x.w.t.db.withOrg(w.x.A, (tx) => countingEntries(tx, { standing, isPerson: false, ...viewer } as never, { now: Date.now(), keys: [{ kind: 'word', id: 'raven' }] }))
  expect(JSON.stringify(await own({ userId: w.P.editor.userId }))).toContain(HIDDEN)
  for (const viewer of [{ userId: w.P.viewer.userId }, { userId: null }, { userId: w.P.editor.userId, readers: [w.P.editor.userId, w.P.viewer.userId] }]) {
    const { entries } = await own(viewer)
    expect([entries.length, SECRET.exec(JSON.stringify(entries))?.[0] ?? null]).toEqual([1, null])
  }
}, 60_000)

test('a document whose label keeps it from a model stays away from an agent, also from the one of a person who may open it', async () => {
  const label = crypto.randomUUID()
  const sql = w.x.w.t.admin
  await sql`insert into knowledge_labels (id, org_id, name, origin, rule, added) values (${label}, ${w.x.A}, 'Strictly internal', 'own', 'search_only', true)`
  await sql`update knowledge_files set label_id = ${label} where id = ${closed}`
  const own = (isPerson: boolean) => w.x.w.t.db.withOrg(w.x.A, (tx) => countingEntries(tx, { standing: { role: 'editor' }, isPerson, userId: w.P.editor.userId } as never, { now: Date.now(), keys: [{ kind: 'word', id: 'raven' }] }))
  expect([SECRET.test(JSON.stringify(await own(true))), SECRET.test(JSON.stringify(await own(false)))]).toEqual([true, false])
  await sql`update knowledge_files set label_id = null where id = ${closed}`
})

test('another AI tool gets the sentence only for a person who may open the document, and only when its label lets a model read it (USE-8)', async () => {
  const sql = w.x.w.t.admin
  const at = new Date()
  const mcp = async (userId: string | null, name: string, args: object): Promise<string> => {
    const { token } = await w.x.w.t.db.withOrg(w.x.A, (tx) => insertToken(tx, { kind: userId ? 'personal' : 'service', userId, name: 'a tool', scopes: ['company_map:read'], serviceRole: userId ? null : 'viewer', createdBy: w.P.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))
    const res = await w.app.fetch(`${BASE}/mcp`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    return res.text()
  }
  const hears = async (userId: string | null) => {
    const [read, found, guessed] = [await mcp(userId, 'company_map_read', { entries: ['word/raven'] }), await mcp(userId, 'company_map_search', { query: 'raven' }), await mcp(userId, 'company_map_search', { query: 'quentin' })]
    expect([read.includes('word/raven'), found.includes('word/raven')]).toEqual([true, true])
    return [read, found, guessed].map((text) => SECRET.test(text))
  }
  expect(await hears(w.P.editor.userId)).toEqual([true, true, true])
  for (const userId of [w.P.viewer.userId, w.P.owner.userId, null]) expect([userId, await hears(userId)]).toEqual([userId, [false, false, false]])
  const label = crypto.randomUUID()
  await sql`insert into knowledge_labels (id, org_id, name, origin, rule, added) values (${label}, ${w.x.A}, 'Not for models', 'own', 'search_only', true)`
  await sql`update knowledge_files set label_id = ${label} where id = ${closed}`
  expect(await hears(w.P.editor.userId)).toEqual([false, false, false])
  await sql`update knowledge_files set label_id = null where id = ${closed}`
})

test('a document that was deleted for good is one that nobody may open', async () => {
  await w.x.w.t.admin`delete from knowledge_files where id = ${closed}`
  const word = await entry(w.P.editor, 'word/raven')
  expect([word.origins.map(({ access }) => access), SECRET.exec(JSON.stringify(word))?.[0] ?? null]).toEqual([['closed'], null])
})
