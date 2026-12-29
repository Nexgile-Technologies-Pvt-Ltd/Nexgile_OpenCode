/**
 * QAL-2: a search of several words of which no text holds all, on PostgreSQL: what holds the most of them, and the answer says so. Only for who asks for it, only when nothing else is found, and never more than the person may see. In German and Japanese,
 * over several pages, in the tool of the agents and in several organisations. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { decodeSpecsSearchCursor, encodeSpecsSearchCursor, type SpecsSearchPage } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { MemoryRateLimitStore, scaledRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { createLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startSearchIndex } from '../index.ts'
import { indexThread } from '../indexer.ts'
import { searchTestHooks } from '../routes.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let collab: CollabService
let stopIndex: () => void
let A = ''
let owner: Person
let sctx: SpecsContext
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'part')
  A = c.orgA.id
  owner = c.members.A.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  app = w.app({ deps: { rateLimitStore: scaledRateLimitStore(new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }), 100) } })
  stopIndex = startSearchIndex({ db: w.t.db, logger: quiet })
  collab = await startCollab({ db: w.t.db, config: app.config.specsCollab, logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
}, 120_000)

afterAll(async () => {
  searchTestHooks.sleepSeconds = 0
  stopIndex?.()
  await collab?.close()
  await w?.close()
})

let n = 0
/** A project with one document, whose sections are `texts`, each of them a passage. */
async function withTexts(texts: Record<string, string>, options: { orgId?: string; by?: Person } = {}) {
  const [orgId, by] = [options.orgId ?? A, options.by ?? owner]
  const key = `Q${(++n).toString(36).toUpperCase()}${Date.now().toString(36).slice(-3).toUpperCase()}`.replace(/[^A-Z0-9]/g, 'X').slice(0, 6)
  const actor = { userId: by.userId, source: 'person' as const }
  const made = await w.t.db.withOrg(
    orgId,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Project ${key}`, key, description: '', visibility: 'private' })
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: 'Terms', type: 'feature', flow: 'requirements-first' })
      return { projectId: project.id, key, specId: spec.id, document: documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: by.userId },
  )
  await write(orgId, made, made.document, by, `# Requirements\n\n${Object.entries(texts).map(([heading, text]) => `## ${heading}\n\n${text}\n`).join('\n')}`, Object.values(texts).at(-1)!)
  return made
}

/** Writes a document, and waits until `last` of it is in the index. */
async function write(orgId: string, project: { projectId: string }, documentId: string, by: Person, markdown: string, last: string): Promise<void> {
  await applyServerChange(orgId, documentId, { kind: 'api', actorUserId: by.userId, ref: 'partly-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'partly-test'))
  for (let i = 0; ((await w.t.admin`select 1 from spec_search_chunks where project_id = ${project.projectId} and document_id = ${documentId} and strpos(text, ${last}) > 0 limit 1`) as unknown[]).length === 0; i++) {
    if (i > 400) throw new Error('the texts are not in the index')
    await new Promise((r) => setTimeout(r, 25))
  }
}

async function page(who: Person, q: string, extra: Record<string, string> = { partly: 'true' }, orgId = A): Promise<SpecsSearchPage> {
  const res = await app.call(who, 'GET', `/api/v1/orgs/${orgId}/specs-search?${new URLSearchParams({ q, ...extra })}`)
  if (res.status !== 200) throw new Error(`search "${q}" answered ${res.status} ${res.text}`)
  return res.body as SpecsSearchPage
}
/** The headings of what is found, and whether it is only a part of the words. */
const headings = ({ items }: SpecsSearchPage) => items.map((r) => (r.headingPath ?? '').split(' > ').at(-1)).toSorted()
const said = (answer: SpecsSearchPage) => [headings(answer), answer.partly ?? false]
const marked = ({ items }: SpecsSearchPage) => items.map((r) => r.snippet.marks.map(([a, b]) => r.snippet.text.slice(a, b)))

const TERMS = {
  Invoices: 'A contract ends when an invoice stays open for sixty days.',
  Reminders: 'The first reminder goes out after fourteen days.',
  Fees: 'A customer who pays late owes a fee of five euros. Nobody waives it.',
  Cancelling: 'The customer cancels the contract in the settings, and it ends with the month.',
}

describe('no text has all of the words', () => {
  test('those that have the most of them are found, their words marked, and the answer says so; only for who asks for it', async () => {
    const p = await withTexts(TERMS)
    const q = `contract ends because nobody pays project:${p.key}`
    // two of the four words that say something
    const found = await page(owner, q)
    expect(said(found)).toEqual([['Cancelling', 'Fees', 'Invoices'], true])
    expect(marked(found).map((words) => words.map((word) => word.toLowerCase()).toSorted()).toSorted()).toEqual([['contract', 'ends'], ['contract', 'ends'], ['nobody', 'pays']])
    for (const extra of [{}, { partly: 'false' }] as Array<Record<string, string>>) expect(await page(owner, q, extra)).toMatchObject({ items: [], nextCursor: null })
    expect((await page(owner, q, {})).partly).toBeUndefined()
    // three of them stand in one text: that one alone
    expect(said(await page(owner, `customer cancels contract reminder project:${p.key}`))).toEqual([['Cancelling'], true])
    // two words: either
    expect(said(await page(owner, `reminder zirconium project:${p.key}`))).toEqual([['Reminders'], true])
  })

  test('not when all of the words stand somewhere, also with the last one half typed', async () => {
    const p = await withTexts(TERMS)
    expect(said(await page(owner, `customer contract project:${p.key}`))).toEqual([['Cancelling'], false])
    expect(said(await page(owner, `customer contract sett project:${p.key}`))).toEqual([['Cancelling'], false])
  })

  test('one of four words is nothing, two are something', async () => {
    const p = await withTexts(TERMS)
    // one of four
    expect(said(await page(owner, `reminder zirconium hafnium rhenium project:${p.key}`))).toEqual([[], false])
    // two of four, and two of five
    expect(said(await page(owner, `first reminder hafnium rhenium project:${p.key}`))).toEqual([['Reminders'], true])
    expect(said(await page(owner, `first reminder hafnium rhenium osmium project:${p.key}`))).toEqual([['Reminders'], true])
    // the words that say nothing do not count, and one that is there twice counts once
    expect(said(await page(owner, `what of the reminder and hafnium project:${p.key}`))).toEqual([['Reminders'], true])
    expect(said(await page(owner, `reminder reminders hafnium rhenium osmium project:${p.key}`))).toEqual([[], false])
  })

  test('a phrase holds and an excluded word stays out; "or", one word, a key and words that say nothing are what they were', async () => {
    const p = await withTexts({ ...TERMS, Size: 'A basket holds 60 things.' })
    const find = async (words: string) => said(await page(owner, `${words} project:${p.key}`))
    expect(await find('"fee of five euros" zirconium')).toEqual([['Fees'], true])
    expect(await find('"five fee" contract ends')).toEqual([[], false])
    expect(await find('contract ends zirconium -month')).toEqual([['Invoices'], true])
    for (const words of ['zirconium or hafnium', 'zirconium', `${p.key}-9`, `${p.key} 60`, 'the of and', '"contract nobody"', '-contract']) expect([words, ...(await find(words))]).toEqual([words, [], false])
  })

  test('the skills that every project is given are none of it, however many of the words they have; whoever asks for skills gets them', async () => {
    const p = await withTexts(TERMS)
    const given = (await w.t.admin`select id from spec_documents where project_id = ${p.projectId} and skill_source is not null order by name limit 2`) as Array<{ id: string }>
    for (const { id } of given) await write(A, p, id, owner, '---\nname: Terms\ndescription: How terms are read.\n---\n\n## Skill\n\nSay when the contract ends and that somebody pays zirconium.\n', 'pays zirconium')
    const q = `contract ends because nobody pays zirconium project:${p.key}`
    expect(said(await page(owner, q))).toEqual([['Cancelling', 'Fees', 'Invoices'], true])
    // also over the pages: the own ones, and no page of skills after them
    const first = await page(owner, q, { partly: 'true', limit: '2' })
    expect((await page(owner, q, { partly: 'true', limit: '2', cursor: first.nextCursor! })).nextCursor).toBeNull()
    expect((await page(owner, `${q} kind:skill`)).items.map((r) => r.documentId).toSorted()).toEqual(given.map((d) => d.id).toSorted())
    // a comment on one is what somebody wrote
    const thread = await app.call(owner, 'POST', `/api/v1/orgs/${A}/documents/${given[0]!.id}/comment-threads`, { anchor: { type: 'document' }, body: 'Which contract is about hafnium?' })
    expect(thread.status).toBe(201)
    await w.t.db.withOrg(A, (tx) => indexThread(tx, (thread.body as { id: string }).id), { userId: owner.userId })
    expect((await page(owner, `contract hafnium zirconium rhenium project:${p.key}`)).items.map((r) => r.objectType)).toEqual(['comment'])
  })

  test('a long question is asked with its longest words', async () => {
    const p = await withTexts(TERMS)
    expect(said(await page(owner, `what will happen when one of our big customers never pays and then sends us some letter about waives project:${p.key}`))).toEqual([['Fees'], true])
  })

  test('the filters hold, and so does the kind of result', async () => {
    const p = await withTexts(TERMS)
    const words = 'contract ends because nobody pays'
    expect(said(await page(owner, `${words} project:${p.key} in:comments`))).toEqual([[], false])
    expect(said(await page(owner, `${words} project:${p.key} kind:design`))).toEqual([[], false])
    expect(said(await page(owner, `${words} project:${p.key} kind:requirements spec:terms`))).toEqual([['Cancelling', 'Fees', 'Invoices'], true])
    expect(said(await page(owner, words, { partly: 'true', projectId: p.projectId, type: 'document' }))).toEqual([['Cancelling', 'Fees', 'Invoices'], true])
    expect(said(await page(owner, words, { partly: 'true', projectId: p.projectId, type: 'work_item' }))).toEqual([[], false])
  })

  test('what has the name, and the search that a mistyped one was meant to be, go before it', async () => {
    const p = await withTexts(TERMS)
    await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind) values (${Bun.randomUUIDv7()}, ${A}, ${p.projectId}, 'Contract molybdenum', 'release')`
    const byName = await page(owner, `contract molybdenum project:${p.key}`)
    expect([byName.named?.map((t) => t.title), ...said(byName)]).toEqual([['Contract molybdenum'], [], false])
    const mistyped = await page(owner, `contract molybdenmu project:${p.key}`)
    expect([mistyped.instead, ...said(mistyped)]).toEqual([`contract molybdenum project:${p.key}`, [], false])
  })
})

describe('who finds it', () => {
  test('nobody finds a word of a project that they cannot see, not even that it is there', async () => {
    const p = await withTexts({ Secret: 'The praseodymium contract ends in secret.' })
    const q = 'praseodymium contract zirconium'
    expect(headings(await page(owner, `${q} project:${p.key}`))).toEqual(['Secret'])
    const editor = c.members.A.editor
    expect((await page(editor, `${q} project:${p.key}`)).items).toEqual([])
    expect((await page(editor, q)).items.filter((r) => r.projectId === p.projectId)).toEqual([])
    expect((await page(c.members.B.owner, q, { partly: 'true' }, c.orgB.id)).items).toEqual([])
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: owner.userId, source: 'person' }, p.projectId, editor.userId, 'viewer'), { userId: owner.userId })
    expect(headings(await page(editor, `${q} project:${p.key}`))).toEqual(['Secret'])
    // a program, which gets nothing by name
    const token = await mintToken(w, A, owner, ['specs:read'])
    const res = await callWith(app, token, 'GET', `/api/v1/orgs/${A}/specs-search?${new URLSearchParams({ q: `${q} project:${p.key}`, partly: 'true' })}`)
    expect(said(res.body as SpecsSearchPage)).toEqual([['Secret'], true])
  })
})

describe('pages', () => {
  test('each one goes on with the same number of words, says that it is a part, and none comes twice', async () => {
    const p = await withTexts({ ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`Basket ${i + 1}`, `The neodymium basket number ${i + 1} is emptied.`])), Last: 'A basket of wood.' })
    const q = `neodymium basket hafnium rhenium project:${p.key}`
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const answer: SpecsSearchPage = await page(owner, q, { partly: 'true', limit: '2', ...(cursor ? { cursor } : {}) })
      expect(answer.partly).toBe(true)
      seen.push(...headings(answer) as string[])
      cursor = answer.nextCursor
      if (cursor) expect(decodeSpecsSearchCursor(cursor)?.words).toBe(2)
    } while (cursor && seen.length < 20)
    expect(seen.toSorted()).toEqual([1, 2, 3, 4, 5].map((i) => `Basket ${i}`))
    // the cursor says it: the further page of a search of whole words never turns into one of some of them
    expect(said(await page(owner, `neodymium basket project:${p.key}`, { partly: 'true', limit: '2', cursor: encodeSpecsSearchCursor({ page: 2, offset: 5 }) }))).toEqual([[], false])
    // a cursor that somebody made up finds nothing that a search would not
    for (const words of [0, 1, 6, 200]) {
      const answer = await page(owner, q, { limit: '2', cursor: encodeSpecsSearchCursor({ page: 2, offset: 1, words }) })
      expect(headings(answer).every((h) => /^Basket|^Last$/.test(h!))).toBe(true)
    }
  })
})

test('what takes too long is left out, and the answer is that nothing has all of the words', async () => {
  const p = await withTexts(TERMS)
  const q = `contract ends because nobody pays project:${p.key}`
  // each question to PostgreSQL takes a second: there is time for one with a word less, not for the one after it
  searchTestHooks.sleepSeconds = 1
  const started = performance.now()
  const answer = await page(owner, q).finally(() => {
    searchTestHooks.sleepSeconds = 0
  })
  expect(said(answer)).toEqual([[], false])
  expect(performance.now() - started).toBeLessThan(4_500)
  expect(said(await page(owner, q))).toEqual([['Cancelling', 'Fees', 'Invoices'], true])
})

test('in German and Japanese, and in an organisation that writes both and English', async () => {
  const who = await w.signIn(`partly-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, who, 'admin')
  const p = await withTexts({
    Kündigung: 'Der Vertrag endet, wenn eine Rechnung nach der zweiten Mahnung sechzig Tage lang offen bleibt und der Kunde nicht antwortet.',
    Gebühren: 'Für jede Mahnung zahlt der Kunde eine Gebühr von fünf Euro, die auf der nächsten Rechnung steht und nicht erlassen wird.',
    請求書: '請求書は十年間保存する。保存期間は法律で決まっている。',
  }, { by: who })
  const find = async (words: string) => said(await page(who, `${words} project:${p.key}`))
  // "weil" and "die" say nothing in German; the other form of a word is the same word
  expect(await find('Verträge enden weil niemand die Zirkonium bezahlt')).toEqual([[], false])
  expect(await find('Verträge enden weil Zirkonium')).toEqual([['Kündigung'], true])
  expect(await find('Gebuehr Mahnungen Hafnium')).toEqual([['Gebühren'], true])
  expect(await find('請求書の廃棄方法')).toEqual([['請求書'], true])
  expect(await find('保存期間 請求書 督促状')).toEqual([['請求書'], true])
  // "hat" says nothing in German and something in English: without it, both of the other words are looked for first
  const english = await withTexts(TERMS)
  expect(said(await page(owner, `hat contract invoice project:${english.key}`))).toEqual([['Invoices'], true])
})
