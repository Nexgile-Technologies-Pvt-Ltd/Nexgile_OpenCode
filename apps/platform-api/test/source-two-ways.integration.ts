/**
 * #2547 on PostgreSQL: a requirement says one of two things that its source can mean ("03/04/2027" in a letter, "3 April 2027" in the requirement).
 * Covered: the source with both readings, for a file, what somebody said, and each other kind whose words a person wrote; a file that settles how it writes its days; the
 * same answer in the sources, the checks, `read_spec_document` and the brief of a work item; what `read_knowledge_file` says in front of a page; who may say which is meant, and who may not; the
 * other sources of the same file; two people at once, and one who changes it; a file that the reader may not open; a place that says the other
 * one; the switch; what the audit log holds; a source whose file is deleted or whose words are hidden. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { REQUIREMENT_SOURCE_KINDS, RequirementSource, SpecChecksResult } from '@nexgile/platform-client'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { chunkMarkdown } from '../src/knowledge/chunker.ts'
import { replaceChunks } from '../src/knowledge/ingest.ts'
import { clearQuotes } from '../src/knowledge/removal/remove.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { checkSourceTarget, insertSources } from '../src/specs/requirement-sources.ts'
import { twoWaysOfSources } from '../src/specs/source-two-ways.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { addKnowledgeFile, readByOnly } from './helpers/knowledge-file.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const PAGE = `# Requirements Document: Prices

## Introduction

The shop takes the prices of the company from a list.

## Requirements

### Requirement 1: New prices

**User Story:** As a buyer, I want the right price, so that I pay no more than I agreed

#### Acceptance Criteria

1. WHEN an order is placed after 3 April 2027 THEN THE shop SHALL take the new price list
2. IF an order is above 1,500 EUR THEN THE shop SHALL ask the head of purchasing
3. WHEN a person opens an order after 4 March 2027 THE shop SHALL show its price
`
const DAY = 'The new prices hold from 03/04/2027 for every company that buys from us.'
const AMOUNT = 'An order above 1.500 EUR goes to the head of purchasing first.'
const LETTER = `# Our new prices\n\n${DAY}\n\n## Large orders\n\n${AMOUNT}\n`

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let flags: FlagService
const flagRows = staticFlagSource()
let A = ''
let projectId = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const org = () => `/api/v1/orgs/${A}`

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  c = await twoOrgs(w, 'srctwo')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const k of ['editor', 'viewer'] as const) {
    P[k] = await w.signIn(`srctwo-${k}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  projectId = await inA(async (tx) => {
    const project = await createProject(tx, sctx, owner, { name: 'Prices', key: 'STW', description: '#2547', visibility: 'private' })
    await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
    await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
    return project.id
  })
  await ensureInternalAgentClient(w.t.db)
}, 120_000)

afterAll(async () => {
  await flags?.stop()
  // neither a value nor what it means is in a log line, the audit log or the activity
  const places = [JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A} and action like 'specs.source.%'`), JSON.stringify(await w.t.admin`select data from spec_activity where org_id = ${A}`), [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')]
  for (const place of places) for (const text of ['03/04/2027', '2027-04-03', '1500 EUR']) expect(place.includes(text)).toBe(false)
  await w?.close()
})

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, work, { userId: P.owner.userId })
const call = (person: Person, method: string, path: string, body?: unknown) => app.call(person, method, `${org()}${path}`, body)

let made = 0
async function aSpec(markdown = PAGE): Promise<{ id: string; documentId: string }> {
  const res = await call(P.owner, 'POST', `/spec-projects/${projectId}/specs`, { name: `Prices ${++made}`, type: 'feature' })
  expect(res.status).toBe(201)
  const documentId = (res.body.documents as Array<{ id: string; kind: string }>).find((d) => d.kind === 'requirements')!.id
  await setText(documentId, markdown)
  return { id: res.body.id as string, documentId }
}
async function setText(documentId: string, text: string): Promise<void> {
  await w.t.admin`update spec_documents set markdown = ${text}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(text).digest('hex')}, size_bytes = ${Buffer.byteLength(text)}, revision = revision + 1 where id = ${documentId}`
}
async function aFile(markdown = LETTER, name = `Letter ${++made}.md`): Promise<string> {
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: P.owner.userId, chunks: [], versions: [{ version: 1, sha256: new Bun.CryptoHasher('sha256').update(`${name}${++made}`).digest('hex') }] })
  await inA((tx) => replaceChunks(tx, { fileId: id, version: 1, projectId, chunks: chunkMarkdown(markdown) }))
  return id
}
/** Names a source for a criterion of `PAGE`; no live document is open here, which the route would read. */
async function name(documentId: string, criterion: string, target: Parameters<typeof checkSourceTarget>[3]): Promise<RequirementSource> {
  const anchor = sourceAnchorsOf(PAGE, 'requirements').find(({ id }) => id === criterion)!
  const [added] = await inA(async (tx) =>
    insertSources(tx, { userId: P.editor.userId, source: 'person' }, { id: documentId, projectId }, [{ anchor, checked: await checkSourceTarget(tx, { userId: P.owner.userId }, projectId, target), suggestionId: null }], new Date(w.clock.now)),
  )
  if (!added || 'problem' in added) throw new Error(added?.problem)
  return (await sources(documentId, P.owner)).find(({ id }) => id === added.id)!
}
const quote = (documentId: string, anchor: string, fileId: string, words: string) => name(documentId, anchor, { kind: 'knowledge', fileId, quote: words })
const sources = async (documentId: string, who = P.viewer): Promise<RequirementSource[]> => {
  const res = await call(who, 'GET', `/documents/${documentId}/sources`)
  expect(res.status).toBe(200)
  return (res.body.items as unknown[]).map((one) => RequirementSource.parse(one))
}
const means = (who: Person, documentId: string, sourceId: string, reading: Record<string, unknown>) => call(who, 'POST', `/documents/${documentId}/sources/${sourceId}/confirm`, { reading })
const found = async (path: string, who = P.viewer) => {
  const res = await call(who, 'GET', `${path}/checks`)
  expect(res.status).toBe(200)
  return SpecChecksResult.parse(res.body).findings.filter((f) => f.code === 'SPEC_SOURCE_TWO_WAYS')
}
async function tool(who: Person, toolName: string, args: Record<string, unknown>): Promise<{ structured: any; text: string }> {
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now) })
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
  try {
    const result = (await client.callTool({ name: toolName, arguments: args })) as { structuredContent?: unknown; content: Array<{ text?: string }> }
    return { structured: result.structuredContent, text: result.content.map((x) => x.text ?? '').join('\n') }
  } finally {
    await client.close()
  }
}
async function whileOff(fn: () => Promise<void>): Promise<void> {
  flagRows.rows.set('specs.two_ways', { enabled: false } as never)
  await flags.refresh()
  try {
    await fn()
  } finally {
    flagRows.rows.delete('specs.two_ways')
    await flags.refresh()
  }
}

const A_DAY = { kind: 'day', written: '03/04/2027', readings: ['3 April 2027', '4 March 2027'], values: ['2027-04-03', '2027-03-04'] } as const
const AN_AMOUNT = { kind: 'amount', written: '1.500', readings: ['1,500', '1.50'], values: ['1500 EUR', '1.5 EUR'] } as const

describe('a source whose words can be read in two ways', () => {
  test('of a file, of what somebody said, and one that has nothing of the kind', async () => {
    const { documentId } = await aSpec()
    const file = await aFile()
    expect((await quote(documentId, '1.1', file, DAY)).twoWays).toEqual({ values: [A_DAY] } as never)
    expect((await quote(documentId, '1.2', file, AMOUNT)).twoWays).toEqual({ values: [AN_AMOUNT] } as never)
    expect((await name(documentId, '1.3', { kind: 'statement', statement: 'Nobody sees a price before 04/03/2027, says the head of sales.' })).twoWays?.values[0]?.readings).toEqual(['4 March 2027', '3 April 2027'])
    expect((await name(documentId, '1.3', { kind: 'statement', statement: 'Everybody sees the price, says the head of sales.' })).twoWays).toBeUndefined()
    expect((await sources(documentId)).map((s) => s.twoWays?.values.length ?? 0)).toEqual([1, 1, 1, 0])
  })

  test('of each kind whose words somebody wrote, and of none that a program wrote or read', async () => {
    const all = REQUIREMENT_SOURCE_KINDS.map((kind) => ({ id: kind, documentId: crypto.randomUUID(), kind, quote: DAY, fileId: null, fileVersion: null }))
    const found = await inA((tx) => twoWaysOfSources(tx, P.owner.userId, projectId, all))
    expect([...found.keys()].sort()).toEqual(['attachment', 'comment', 'knowledge', 'statement', 'ticket', 'web'])
    for (const { values } of found.values()) expect(values).toMatchObject([A_DAY])
  })

  test('a file that says elsewhere how it writes its days and amounts settles them', async () => {
    const { documentId } = await aSpec()
    const file = await aFile(`${LETTER}\n## Until when\n\nThey end on 31/03/2028. Sending costs 12,50 EUR, and 1.234,00 EUR by air.\n`)
    expect((await quote(documentId, '1.1', file, DAY)).twoWays).toBeUndefined()
    expect((await quote(documentId, '1.2', file, AMOUNT)).twoWays).toBeUndefined()
    expect(await found(`/documents/${documentId}`)).toEqual([])
  })
})

describe('a place that says one of the two', () => {
  test('is found for everyone who may open the source, by the spec and by the document, until a person decides', async () => {
    const { id, documentId } = await aSpec()
    const file = await aFile(LETTER, 'Letter of the supplier.md')
    const day = await quote(documentId, '1.1', file, DAY)
    const again = await quote(documentId, '1.3', file, DAY)
    await quote(documentId, '1.2', file, AMOUNT)
    for (const path of [`/specs/${id}`, `/documents/${documentId}`]) {
      const all = await found(path)
      expect(all.map((f) => [f.line, f.severity, f.values?.says, f.values?.other, f.sourceId === day.id])).toEqual([[15, 'warning', '3 April 2027', '4 March 2027', true], [16, 'warning', '1,500', '1.50', false], [17, 'warning', '4 March 2027', '3 April 2027', false]])
      expect(all[0]).toMatchObject({ source: 'values', message: 'Letter of the supplier.md says 03/04/2027, which can be read in two ways: 3 April 2027, as it is here, or 4 March 2027.', readings: ['3 April 2027', '4 March 2027'] })
    }

    // a viewer may read it, and not decide; another organisation sees nothing of it
    expect((await means(P.viewer, documentId, day.id, { written: '03/04/2027', value: '2027-04-03' })).status).toBe(403)
    expect((await means(P.outsider, documentId, day.id, { written: '03/04/2027', value: '2027-04-03' })).status).toBe(404)
    for (const bad of [{ written: '03/04/2027', value: '2027-05-05' }, { written: '05/05/2027', value: '2027-04-03' }]) {
      const res = await means(P.editor, documentId, day.id, bad)
      expect([res.status, res.body.error.details?.reason]).toEqual([409, 'no_such_value'])
    }
    for (const bad of [{ written: '03/04/2027' }, { written: '', value: '2027-04-03' }]) expect((await means(P.editor, documentId, day.id, bad)).status).toBe(400)
    expect((await call(P.editor, 'POST', `/documents/${documentId}/sources/${day.id}/confirm`, { reading: { written: '03/04/2027', value: '2027-04-03' }, changedAt: new Date(w.clock.now).toISOString() })).status).toBe(400)

    const said = await means(P.editor, documentId, day.id, { written: '03/04/2027', value: '2027-04-03' })
    expect(said.status).toBe(200)
    expect(RequirementSource.parse(said.body).twoWays).toMatchObject({ values: [{ ...A_DAY, meant: '2027-04-03' }], said: { at: new Date(w.clock.now).toISOString() } })
    // "still right" says something else, and nobody said it
    expect(said.body.confirmed).toBeNull()

    // the same letter means the same where another place quotes it: that one says the wrong day now
    const now = await found(`/specs/${id}`)
    expect(now.map((f) => [f.line, f.severity, f.replacement ?? null, f.sourceId])).toEqual([[16, 'warning', null, expect.any(String)], [17, 'error', '3 April 2027', again.id]] as never)
    expect(now[1]!.message).toBe('03/04/2027 in Letter of the supplier.md means 3 April 2027, and here it is 4 March 2027.')
    expect(now[1]!.readings).toBeUndefined()

    // once the place says it, nothing is left of it
    await setText(documentId, PAGE.replace('after 4 March 2027', 'after 3 April 2027'))
    expect((await found(`/specs/${id}`)).map((f) => f.line)).toEqual([16])
  })

  test('a page that has the day as its letter writes it names the source beside its own finding, until somebody has said what the letter means', async () => {
    const { id, documentId } = await aSpec()
    await setText(documentId, PAGE.replace('after 3 April 2027', 'after 03/04/2027'))
    const source = await quote(documentId, '1.1', await aFile(), DAY)
    const own = async (path: string) => SpecChecksResult.parse((await call(P.viewer, 'GET', `${path}/checks`)).body).findings.filter((f) => f.code === 'SPEC_TWO_WAYS').map((f) => [f.line, f.copiedFrom ?? null])
    for (const path of [`/specs/${id}`, `/documents/${documentId}`]) expect(await own(path)).toEqual([[15, [source.id]]])
    expect((await means(P.editor, documentId, source.id, { written: '03/04/2027', value: '2027-04-03' })).status).toBe(200)
    expect(await own(`/specs/${id}`)).toEqual([[15, null]])
  })

  test('two people at once, the same answer twice, and somebody who changes it', async () => {
    const { documentId } = await aSpec()
    const source = await quote(documentId, '1.1', await aFile(), DAY)
    const both = await Promise.all([means(P.editor, documentId, source.id, { written: '03/04/2027', value: '2027-04-03' }), means(P.owner, documentId, source.id, { written: '03/04/2027', value: '2027-03-04' })])
    expect(both.map((res) => res.status).toSorted()).toEqual([200, 409])
    const refused = both.find((res) => res.status === 409)!
    expect(refused.body.error.details.reason).toBe('said_otherwise')
    const [now] = await sources(documentId)
    const meant = now!.twoWays!.values[0]!.meant!
    expect((await means(P.owner, documentId, source.id, { written: '03/04/2027', value: meant })).status).toBe(200)
    const other = meant === '2027-04-03' ? '2027-03-04' : '2027-04-03'
    const changed = await means(P.owner, documentId, source.id, { written: '03/04/2027', value: other, instead: meant })
    expect([changed.status, changed.body.twoWays.values[0].meant]).toEqual([200, other])
    // once for each time that it meant something new
    expect(await w.t.admin`select 1 from spec_activity where verb = 'specs.source.meant' and object_id = ${source.id}`).toHaveLength(2)
  })

  test('one answer for a file counts for its other days and amounts, until somebody says something else of one of them', async () => {
    const { id, documentId } = await aSpec()
    const [OTHER, LARGE] = ['The old prices end on 02/04/2027 for every shop.', 'An order above 2.750 EUR goes to the board.']
    const file = await aFile(`# Our new prices\n\n${DAY}\n\n${OTHER}\n\n## Large orders\n\n${AMOUNT}\n\n${LARGE}\n`, 'Letter with four values.md')
    const day = await quote(documentId, '1.1', file, DAY)
    const other = await quote(documentId, '1.3', file, OTHER)
    const amounts = await quote(documentId, '1.2', file, `${AMOUNT}\n\n${LARGE}`)
    const said = await name(documentId, '1.3', { kind: 'statement', statement: 'Nobody sees a price before 04/03/2027, says the head of sales.' })
    const now = async () => Object.fromEntries((await sources(documentId)).map((one) => [one.id, (one.twoWays?.values ?? []).map(({ written, meant, like }) => [written, meant ?? null, like ?? null])]))
    expect(await now()).toEqual({ [day.id]: [['03/04/2027', null, null]], [other.id]: [['02/04/2027', null, null]], [amounts.id]: [['1.500', null, null], ['2.750', null, null]], [said.id]: [['04/03/2027', null, null]] })

    w.clock.now += 60_000
    const at = new Date(w.clock.now).toISOString()
    expect((await means(P.editor, documentId, day.id, { written: '03/04/2027', value: '2027-03-04' })).status).toBe(200)
    // the letter's other day, with who said it of the first one; not its amounts, and not what somebody else wrote
    expect(await now()).toEqual({ [day.id]: [['03/04/2027', '2027-03-04', null]], [other.id]: [['02/04/2027', '2027-02-04', '03/04/2027']], [amounts.id]: [['1.500', null, null], ['2.750', null, null]], [said.id]: [['04/03/2027', null, null]] })
    expect((await sources(documentId)).find((one) => one.id === other.id)!.twoWays!.said).toMatchObject({ at, byName: expect.any(String) })
    // a place that took the other reading of it is wrong, and says why
    await setText(documentId, PAGE.replace('after 4 March 2027', 'after 2 April 2027'))
    expect((await found(`/documents/${documentId}`)).filter((f) => f.sourceId === other.id)).toMatchObject([{ severity: 'error', replacement: '4 February 2027', message: '02/04/2027 in Letter with four values.md means 4 February 2027, read in the same way as 03/04/2027, and here it is 2 April 2027.' }])

    // one of two amounts of the same passage
    expect((await means(P.editor, documentId, amounts.id, { written: '2.750', value: '2750 EUR' })).body.twoWays.values).toMatchObject([{ written: '1.500', meant: '1500 EUR', like: '2.750' }, { written: '2.750', meant: '2750 EUR' }])
    // a source that is named later has the answer too
    const later = await quote(documentId, '1.1', file, `${DAY}\n\n${OTHER}`)
    expect(later.twoWays!.values.map(({ meant, like }) => [meant, like ?? null])).toEqual([['2027-03-04', null], ['2027-02-04', '03/04/2027']])

    // who did not see the answer hears of it, who did can say something else of this day, and then nothing is known of a third
    const late = await means(P.owner, documentId, other.id, { written: '02/04/2027', value: '2027-04-02' })
    expect([late.status, late.body.error.details.reason]).toEqual([409, 'said_otherwise'])
    expect((await means(P.owner, documentId, other.id, { written: '02/04/2027', value: '2027-04-02', instead: '2027-02-04' })).status).toBe(200)
    expect((await now())[day.id]).toEqual([['03/04/2027', '2027-03-04', null]])
    expect((await now())[other.id]).toEqual([['02/04/2027', '2027-04-02', null]])
  })

  test('two answers that contradict each other settle nothing for the rest of the file', async () => {
    const { documentId } = await aSpec()
    const THIRD = 'A shop tells us by 05/06/2027 whether it goes on.'
    const OTHER = 'The old prices end on 02/04/2027 for every shop.'
    const file = await aFile(`# Our new prices\n\n${DAY}\n\n${OTHER}\n\n${THIRD}\n`)
    const [day, other, third] = [await quote(documentId, '1.1', file, DAY), await quote(documentId, '1.2', file, OTHER), await quote(documentId, '1.3', file, THIRD)]
    const ofThird = async () => (await sources(documentId)).find((one) => one.id === third.id)!.twoWays!
    expect((await means(P.editor, documentId, day.id, { written: '03/04/2027', value: '2027-04-03' })).status).toBe(200)
    expect((await ofThird()).values[0]).toMatchObject({ meant: '2027-06-05', like: '03/04/2027' })
    expect((await means(P.editor, documentId, other.id, { written: '02/04/2027', value: '2027-02-04', instead: '2027-04-02' })).status).toBe(200)
    expect((await ofThird()).values[0]!.meant).toBeUndefined()
    expect((await ofThird()).said).toBeUndefined()
    // another document that quotes the letter has people of its own who decide
    const elsewhere = await aSpec()
    expect((await quote(elsewhere.documentId, '1.1', file, DAY)).twoWays!.values[0]!.meant).toBeUndefined()
  })

  test('a file that the reader may not open says nothing of itself', async () => {
    const { id, documentId } = await aSpec()
    const file = await aFile(LETTER, 'Closed letter.md')
    const source = await quote(documentId, '1.1', file, DAY)
    await readByOnly(w.t.admin, { orgId: A, projectId, fileId: file, people: [P.owner.userId] })
    expect((await found(`/specs/${id}`, P.owner)).length).toBe(1)
    for (const who of [P.viewer, P.editor]) {
      expect(await found(`/specs/${id}`, who)).toEqual([])
      expect((await sources(documentId, who))[0]).toMatchObject({ readable: false, quote: null })
      expect((await sources(documentId, who))[0]!.twoWays).toBeUndefined()
    }
    expect((await means(P.editor, documentId, source.id, { written: '03/04/2027', value: '2027-04-03' })).status).toBe(403)
  })
})

describe('a coding agent', () => {
  test('is told in the document and in the brief to ask, and not any more once it is settled', async () => {
    const { id, documentId } = await aSpec()
    const source = await quote(documentId, '1.1', await aFile(LETTER, 'Mail of the supplier.md'), DAY)
    const { structured, text } = await tool(P.viewer, 'read_spec_document', { document: documentId })
    expect(structured.twoWays).toEqual({ total: 1, values: [{ line: 15, written: '3 April 2027', readings: ['3 April 2027', '4 March 2027'], source: 'Mail of the supplier.md' }] })
    expect(text).toContain('- line 15: 3 April 2027 is from Mail of the supplier.md, which can mean 3 April 2027, or 4 March 2027')

    const item = await call(P.editor, 'POST', `/spec-projects/${projectId}/work-items`, { title: 'New prices', type: 'feature', specId: id, requirementIds: ['1.1'] })
    expect([item.status, item.body?.error ?? null]).toEqual([201, null])
    const brief = async () => (await call(P.viewer, 'GET', `/work-items/${item.body.key}?include=brief`)).body.brief as string
    expect(await brief()).toContain('## Ask before you build')
    expect(await brief()).toContain('- 3 April 2027 is from Mail of the supplier.md, which can mean 3 April 2027, or 4 March 2027')
    expect((await tool(P.viewer, 'get_work_item', { item: item.body.key })).text).toContain('## Ask before you build')

    expect((await means(P.editor, documentId, source.id, { written: '03/04/2027', value: '2027-04-03' })).status).toBe(200)
    expect(await brief()).not.toContain('Ask before you build')
    expect((await tool(P.viewer, 'read_spec_document', { document: documentId })).structured.twoWays).toBeUndefined()
  })

  test('reads in front of a page of a file which of its days and amounts can be two, unless the file settles them', async () => {
    const read = async (fileId: string, more: Record<string, unknown> = {}) => (await tool(P.viewer, 'read_knowledge_file', { fileId, ...more })).text
    const found = (...values: string[]) => `_Can be read in two ways, and nothing in this file says which is meant: ${values.join(', ')}. Never choose one: where you write it, write both and ask a person._`
    const [day, amount] = ['03/04/2027 (3 April 2027 or 4 March 2027)', '1.500 (1,500 or 1.50)']
    const letter = await aFile()
    expect(await read(letter)).toContain(found(day, amount))
    expect(await read(letter, { section: 'Large orders' })).toContain(found(amount))
    await whileOff(async () => expect(await read(letter)).not.toContain('Can be read in two ways'))
    // the rest of the file says it, also for a part that does not
    const settled = await aFile(`${LETTER}\n## Until when\n\nThe prices hold until 31/03/2028, and the post costs 12,50 EUR.\n`)
    for (const more of [{}, { section: 'Large orders' }]) expect(await read(settled, more)).not.toContain('Can be read in two ways')
    expect(await read(await aFile('# Neue Preise\n\nDie neuen Preise gelten ab 03/04/2027 für jeden Betrieb, der bei uns bestellt.\n'))).not.toContain('Can be read in two ways')
  })

  test('cannot say itself which one is meant', async () => {
    const { documentId } = await aSpec()
    const source = await quote(documentId, '1.1', await aFile(), DAY)
    const issued = await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now) })
    const res = await app.fetch(`${BASE}${org()}/documents/${documentId}/sources/${source.id}/confirm`, { method: 'POST', headers: { Authorization: `Bearer ${issued.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reading: { written: '03/04/2027', value: '2027-04-03' } }) })
    expect([401, 403]).toContain(res.status)
    expect((await sources(documentId))[0]!.twoWays!.values[0]!.meant).toBeUndefined()
  })
})

test('the switch takes it away everywhere, and what was said is there again after it', async () => {
  const { id, documentId } = await aSpec()
  const file = await aFile()
  const source = await quote(documentId, '1.1', file, DAY)
  await quote(documentId, '1.2', file, AMOUNT)
  expect((await means(P.editor, documentId, source.id, { written: '03/04/2027', value: '2027-04-03' })).status).toBe(200)
  await whileOff(async () => {
    expect((await sources(documentId)).map((s) => s.twoWays)).toEqual([undefined, undefined])
    expect(await found(`/specs/${id}`)).toEqual([])
    const res = await means(P.editor, documentId, source.id, { written: '03/04/2027', value: '2027-03-04', instead: '2027-04-03' })
    expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
  })
  expect((await found(`/specs/${id}`)).map((f) => f.line)).toEqual([16])
  expect((await sources(documentId))[0]!.twoWays!.values[0]!.meant).toBe('2027-04-03')
})

test('what was said goes with the words of a file that had to go', async () => {
  const { documentId } = await aSpec()
  const file = await aFile()
  const source = await quote(documentId, '1.1', file, DAY)
  expect((await means(P.editor, documentId, source.id, { written: '03/04/2027', value: '2027-04-03' })).status).toBe(200)
  await inA((tx) => clearQuotes(tx, file, new Date(w.clock.now)))
  expect(await w.t.admin`select read_as as "readAs", quote from requirement_sources where id = ${source.id}`).toEqual([{ readAs: null, quote: null }] as never)
})
