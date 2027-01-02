/**
 * REG-3 against PostgreSQL: what state a file is in, who said so, and where it shows.
 *
 * - Found: the header "DRAFT" is the evidence, a sentence proposes nothing, and nothing counts before a person's click.
 * - By hand: a new version changes nothing and the file says of which version it was said; "it is none" asks again only
 *   when the file says something else; "replaced by" is REG-2's.
 * - From a source: counts without a click, by the connection's map; a person's word goes before it; a new map holds at once.
 * - The search, the agents and a requirement's source say it; the approval counts the places that rest on such files.
 * - Rights and the kill switch. The job reads the files from before.
 * What SharePoint and Confluence say is in ../../__tests__/knowledge-{sharepoint,confluence}.integration.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OrgTx } from '@nexgile/db'
import { KnowledgeFile, type KnowledgeHit } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { createAgentKnowledgeSearch } from '../../agent-context.ts'
import { chunkMarkdown } from '../../chunker.ts'
import { replaceChunks } from '../../ingest.ts'
import { refuseForSecret } from '../../refuse.ts'
import { createPgKnowledgeRetriever } from '../../retrieve.ts'
import { readDays } from '../../validity/read.ts'
import { stateNote } from '../note.ts'
import { readState, runStates } from '../read.ts'
import { mapConnectionWords, storeSourceWords } from '../store.ts'
import { useStatesSwitch } from '../switch.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'member' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'kstate')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.member = await w.signIn(`kstate-member-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.member, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// changes are 60 a minute for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
  useStatesSwitch(() => true)
})

let made = 0
/** A project of its own for each test: `editor` may change its files, `viewer` read them, `member` and `outsider` nothing. */
async function project(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: `States ${++made}`, key: `KST${String.fromCharCode(64 + made)}`, description: 'REG-3', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, work, { userId: P.owner.userId })
/** The text a converter gave the file, written as the ingest job writes it. */
const write = (fileId: string, projectId: string | null, markdown: string, version = 1) =>
  inA(async (tx) => {
    await tx.named('test.version')`update knowledge_files set current_version = ${version} where id = ${fileId} and org_id = ${tx.orgId}`
    await replaceChunks(tx, { fileId, version, projectId, chunks: chunkMarkdown(markdown) })
  })
async function add(projectId: string | null, name: string, markdown: string): Promise<string> {
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: P.owner.userId, chunks: [], versions: [{ version: 1 }, { version: 2 }, { version: 3 }] })
  await write(id, projectId, markdown)
  return id
}
const file = async (who: Person, id: string) => KnowledgeFile.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/knowledge/${id}`)).body.file)
const stateOf = async (id: string) => (await file(P.viewer, id)).documentState
const set = async (who: Person, id: string, body: Record<string, unknown>) => {
  const res = await w.call(who, 'PUT', `/api/v1/orgs/${A}/knowledge/${id}/state`, body)
  return res.status === 200 ? KnowledgeFile.parse(res.body.file).documentState : `${res.status} ${res.body.error.code}`
}
const search = async (projectId: string, q: string): Promise<KnowledgeHit[]> => (await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/knowledge/search?q=${encodeURIComponent(q)}`)).body.hits
const NOTHING = { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null } as const

describe('found in the file', () => {
  test('the page header "DRAFT" is the evidence, and a proposal only until a person confirms it', async () => {
    const at = await project()
    const id = await add(at, 'pricing.docx', 'Page header: DRAFT\n\n# Pricing\n\nThe lynxprice is 40 euros.')
    expect(await stateOf(id)).toEqual({ ...NOTHING, found: { state: 'draft', words: 'DRAFT', place: 'header' } })
    expect((await search(at, 'lynxprice'))[0]!.documentState).toEqual({ state: 'draft', likely: true })
    const said = await set(P.editor, id, { state: 'draft' })
    expect(said).toMatchObject({ state: 'draft', by: 'person', version: 1, personName: expect.any(String), found: null })
    expect((await search(at, 'lynxprice'))[0]!.documentState).toEqual({ state: 'draft', likely: false })
    // back to the proposal
    expect(await set(P.editor, id, { state: null })).toEqual({ ...NOTHING, found: { state: 'draft', words: 'DRAFT', place: 'header' } })
  })

  test('"This is not a draft" in a sentence proposes nothing, nor does a file that says nothing', async () => {
    const at = await project()
    expect(await stateOf(await add(at, 'terms.docx', '# Terms\n\nThis is not a draft. The badgerterm is ten days.'))).toEqual(NOTHING)
    expect((await search(at, 'badgerterm'))[0]!.documentState).toBeUndefined()
  })

  test('the name says it too, and another name takes it back', async () => {
    const at = await project()
    const id = await add(at, 'Rates.docx', '# Rates\n\nTen.')
    const rename = async (name: string) => expect((await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/knowledge/${id}`, { name })).status).toBe(200)
    await rename('Rates (draft).docx')
    expect((await stateOf(id)).found).toEqual({ state: 'draft', words: 'draft', place: 'name' })
    await rename('Rates 2026.docx')
    expect(await stateOf(id)).toEqual(NOTHING)
  })

  test('nothing is kept of a text that is refused', async () => {
    const at = await project()
    const id = await add(at, 'keys.md', 'Page header: DRAFT\n\n# Keys\n\nNone.')
    await inA((tx) => refuseForSecret(tx, undefined, { fileId: id, version: 1 }, { rule: 'aws-access-key', line: 3 }, 'test'))
    const [left] = await w.t.admin`select state_found, state_found_words from knowledge_files where id = ${id}`
    expect(left).toEqual({ state_found: null, state_found_words: null })
  })

  test('the job reads the files from before, each once', async () => {
    const at = await project()
    const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: at, name: 'old.docx', createdBy: P.owner.userId, chunks: [{ path: [], text: 'Status: Entwurf' }] })
    expect(await stateOf(id)).toEqual(NOTHING)
    const run = () => runStates({ db: w.t.db, signal: new AbortController().signal, log: w.deps.logger })
    expect(await run()).toBeGreaterThanOrEqual(1)
    expect((await stateOf(id)).found).toEqual({ state: 'draft', words: 'Status: Entwurf', place: 'first_page' })
    expect(await run()).toBe(0)
  })

  test('a file that gets another name while the job reads it says what its new name says', async () => {
    const at = await project()
    const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: at, name: 'Draft prices.docx', createdBy: P.owner.userId, chunks: [{ path: [], text: 'The price is 40 euros.' }] })
    const valid = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: at, name: 'Prices valid until 31 December 2027.docx', createdBy: P.owner.userId, chunks: [{ path: [], text: 'The price is 40 euros.' }] })
    const rename = (fileId: string, name: string) => w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/knowledge/${fileId}`, { name })
    /** Just before the statement `name`, `other` begins; it has 300 ms to come first. */
    const beside = (name: string, other: () => Promise<unknown>) => {
      let begun: Promise<unknown> | undefined
      const named = (tx: OrgTx) => (statement: string) => async (words: TemplateStringsArray, ...values: unknown[]) => {
        if (statement === name && !begun) await Promise.race([(begun = other()), Bun.sleep(300)])
        return tx.named(statement)(words, ...values)
      }
      return {
        read: (read: (tx: OrgTx) => Promise<void>) => inA((tx) => read(new Proxy(tx, { get: (on, key) => (key === 'named' ? named(on) : Reflect.get(on, key)) }))),
        over: () => begun!,
      }
    }
    const state = beside('knowledge.states.read', () => rename(id, 'Prices.docx'))
    await state.read((tx) => readState(tx, id))
    expect(await state.over()).toMatchObject({ status: 200 })
    expect(await file(P.viewer, id)).toMatchObject({ name: 'Prices.docx', documentState: { found: null } })
    const days = beside('knowledge.validity.read', () => rename(valid, 'Prices valid until 30 June 2028.docx'))
    await days.read((tx) => readDays(tx, valid))
    expect(await days.over()).toMatchObject({ status: 200 })
    expect((await w.t.admin`select valid_found_to::text as "to" from knowledge_files where id = ${valid}`)[0]).toEqual({ to: '2028-06-30' })
  })
})

describe('said by a person', () => {
  test('a new version does not change it, and the file says of which version it was said', async () => {
    const at = await project()
    const id = await add(at, 'policy.docx', '# Policy\n\nOne.')
    await write(id, at, '# Policy\n\nTwo.', 2)
    expect(await set(P.editor, id, { state: 'draft' })).toMatchObject({ state: 'draft', by: 'person', version: 2 })
    await write(id, at, 'Page header: FINAL\n\n# Policy\n\nThree.', 3)
    expect(await stateOf(id)).toMatchObject({ state: 'draft', by: 'person', version: 2 })
    // said again of the version that is there now
    expect(await set(P.editor, id, { state: 'draft' })).toMatchObject({ state: 'draft', version: 3 })
  })

  test('"it is no draft" stays with the next version that says the same, and asks again when it says something else', async () => {
    const at = await project()
    const id = await add(at, 'plan.docx', 'Page header: DRAFT\n\n# Plan\n\nOne.')
    expect(await set(P.editor, id, { state: 'unknown' })).toMatchObject({ state: 'unknown', by: 'person', version: 1, found: null })
    expect((await search(at, 'plan'))[0]?.documentState).toBeUndefined()
    await write(id, at, 'Page header: DRAFT 2\n\n# Plan\n\nTwo.', 2)
    expect(await stateOf(id)).toMatchObject({ state: 'unknown', by: 'person', found: null })
    await write(id, at, '# Plan\n\nThis document has been superseded by Plan 2027.', 3)
    expect(await stateOf(id)).toMatchObject({ state: 'unknown', by: null, found: { state: 'replaced', place: 'first_page' } })
  })

  test('replaced by another file: it links to it, and any other state makes it count again', async () => {
    const at = await project()
    const [old, now] = [await add(at, 'guide 1.docx', '# Guide\n\nThe otterguide says one.'), await add(at, 'guide 2.docx', '# Guide\n\nThe otterguide says two.')]
    expect(await set(P.editor, old, { state: 'replaced', replacedBy: now })).toMatchObject({ state: 'replaced', by: 'person', found: null })
    expect((await file(P.viewer, old)).replacedBy).toEqual({ id: now, name: 'guide 2.docx' })
    expect((await search(at, 'otterguide')).map((h) => [h.fileId, h.documentState])).toEqual([[now, undefined], [old, { state: 'replaced', likely: false }]])
    expect(await set(P.editor, old, { state: 'valid' })).toMatchObject({ state: 'valid', by: 'person' })
    expect((await file(P.viewer, old)).replacedBy).toBeNull()
    // without another file
    expect(await set(P.editor, old, { state: 'replaced' })).toMatchObject({ state: 'replaced', by: 'person' })
    expect((await file(P.viewer, old)).replacedBy).toBeNull()
  })

  test('only a person who may change the file; the outsider and another project’s person find nothing', async () => {
    const at = await project()
    const id = await add(at, 'rights.docx', '# Rights\n\nOne.')
    expect(await set(P.viewer, id, { state: 'draft' })).toBe('403 forbidden')
    expect(await set(P.member, id, { state: 'draft' })).toBe('404 not_found')
    expect((await w.call(P.outsider, 'PUT', `/api/v1/orgs/${A}/knowledge/${id}/state`, { state: 'draft' })).status).toBe(404)
    expect(await set(P.editor, id, { state: 'draft', replacedBy: id })).toBe('400 validation_failed')
    const elsewhere = await add(await project(), 'elsewhere.docx', '# Elsewhere\n\nOne.')
    expect(await set(P.editor, id, { state: 'replaced', replacedBy: elsewhere })).toStartWith('409')
    expect(await stateOf(id)).toEqual(NOTHING)
    const rows = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.state_set' and target_id = ${id}`
    expect(rows).toHaveLength(0)
  })

  test('each change is in the audit log with its state and version, and none of the file’s words', async () => {
    const at = await project()
    const id = await add(at, 'audited.docx', 'Page header: DRAFT\n\n# Audited\n\nOne.')
    await set(P.editor, id, { state: 'draft' })
    await set(P.editor, id, { state: 'draft' })
    await set(P.editor, id, { state: null })
    const rows = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.state_set' and target_id = ${id} order by occurred_at, id`) as Array<{ details: unknown }>
    expect(rows.map((r) => r.details)).toEqual([{ project_id: at, state: 'draft', version: 1 }, { project_id: at, state: null, version: 1 }])
  })
})

describe('said by the source', () => {
  /** A file of a source that reads through a connection. */
  async function fromSource(words: string[]) {
    const at = await project()
    const [connection, source] = [crypto.randomUUID(), crypto.randomUUID()]
    await w.t.admin`insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted) values (${connection}, ${A}, 'sharepoint', ${`Sites ${made}`}, '{}'::jsonb, ''::bytea)`
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name, connection_id, readers_rule) values (${source}, ${A}, ${at}, 'sharepoint', 'Library', ${connection}, 'everyone')`
    const id = await add(at, 'sourced.docx', '# Sourced\n\nThe heronrate is 12.')
    await w.t.admin`update knowledge_files set source_id = ${source}, external_id = ${id} where id = ${id}`
    await inA((tx) => storeSourceWords(tx, id, words))
    return { at, id, connection }
  }

  test('its word counts without a click; a person’s goes before it, and taking that back brings it again', async () => {
    const { at, id } = await fromSource(['Pending'])
    expect(await stateOf(id)).toEqual({ ...NOTHING, state: 'draft', by: 'source', word: 'Pending' })
    expect((await search(at, 'heronrate'))[0]!.documentState).toEqual({ state: 'draft', likely: false })
    expect(await set(P.editor, id, { state: 'valid' })).toMatchObject({ state: 'valid', by: 'person' })
    await inA((tx) => storeSourceWords(tx, id, ['Rejected']))
    expect(await stateOf(id)).toMatchObject({ state: 'valid', by: 'person' })
    expect(await set(P.editor, id, { state: null })).toEqual({ ...NOTHING, state: 'draft', by: 'source', word: 'Rejected' })
    // the source has no word for it any more, and then does not say
    expect(await inA((tx) => storeSourceWords(tx, id, []))).toBe(true)
    expect(await stateOf(id)).toEqual(NOTHING)
    await inA((tx) => storeSourceWords(tx, id, ['Approved']))
    expect(await inA((tx) => storeSourceWords(tx, id, undefined))).toBe(false)
    expect(await stateOf(id)).toMatchObject({ state: 'valid', by: 'source', word: 'Approved' })
  })

  test('what an Admin says a word means holds for the files that are here, and for the next ones', async () => {
    const { id, connection } = await fromSource(['Im Umlauf', 'finance'])
    expect(await stateOf(id)).toEqual(NOTHING)
    const url = `/api/v1/orgs/${A}/knowledge-connections/${connection}/states`
    expect((await w.call(P.owner, 'GET', url)).body).toEqual({ words: [{ word: 'finance', files: 1, meaning: 'none', mapped: false }, { word: 'Im Umlauf', files: 1, meaning: 'none', mapped: false }] })
    const saved = await w.call(P.owner, 'PUT', url, { words: [{ word: 'im umlauf', meaning: 'draft' }] })
    expect(saved.status).toBe(200)
    expect(saved.body.words).toContainEqual({ word: 'Im Umlauf', files: 1, meaning: 'draft', mapped: true })
    expect(await stateOf(id)).toMatchObject({ state: 'draft', by: 'source', word: 'Im Umlauf' })
    expect((await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.connection_states_mapped' and target_id = ${connection}`).map((r: { details: unknown }) => r.details)).toEqual([{ kind: 'sharepoint', words: 1, files: 1 }])
    // the same again is no change, and back to what the words mean by themselves
    expect(await inA((tx) => mapConnectionWords(tx, connection, { words: [{ word: 'im umlauf', meaning: 'draft' }] }))).toMatchObject({ changed: false })
    // a word that no file has yet is shown as it was written
    const early = await w.call(P.owner, 'PUT', url, { words: [{ word: 'Beim  Betriebsrat', meaning: 'draft' }] })
    expect(early.body.words).toContainEqual({ word: 'Beim Betriebsrat', files: 0, meaning: 'draft', mapped: true })
    // two Admins at once (#1148): the second one, who saw no word mapped, is told which one is
    const late = await w.call(P.owner, 'PUT', url, { words: [{ word: 'finance', meaning: 'none' }], expected: { words: [] } })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: { words: [{ word: 'Beim Betriebsrat', meaning: 'draft' }] } } } } })
    expect((await w.call(P.owner, 'GET', url)).body.words).toContainEqual({ word: 'finance', files: 1, meaning: 'none', mapped: false })
    const both = await w.call(P.owner, 'PUT', url, { words: [{ word: 'finance', meaning: 'none' }, { word: 'Beim Betriebsrat', meaning: 'draft' }], expected: late.body.error.details.current })
    expect([both.status, both.body.words.filter((x: { mapped: boolean }) => x.mapped)]).toEqual([200, [{ word: 'finance', files: 1, meaning: 'none', mapped: true }, { word: 'Beim Betriebsrat', files: 0, meaning: 'draft', mapped: true }]])
    // the same words in another order are the same
    expect((await w.call(P.owner, 'PUT', url, { words: [], expected: { words: [{ word: 'Beim Betriebsrat', meaning: 'draft' }, { word: 'finance', meaning: 'none' }] } })).status).toBe(200)
    expect(await stateOf(id)).toEqual(NOTHING)
    // Owners and Admins only
    for (const who of [P.editor, P.viewer]) expect((await w.call(who, 'GET', url)).status).toBe(403)
    expect((await w.call(P.outsider, 'GET', url)).status).toBe(404)
    expect((await w.call(P.editor, 'PUT', url, { words: [] })).status).toBe(403)
  })
})

describe('what agents are told', () => {
  test('the search and the file say it, and so do the passages of a job', async () => {
    const at = await project()
    const id = await add(at, 'fees.docx', 'Page header: DRAFT\n\n# Fees\n\nThe ibexfee is 9 euros.')
    const grant = await issueTestGrant({ db: w.t.db, userId: P.viewer.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client({ name: 'reg-3-test', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    try {
      const ask = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as unknown as { structuredContent: Record<string, any>; content: Array<{ text: string }> }
      const found = await ask('search_knowledge', { project: at, query: 'ibexfee' })
      expect(found.structuredContent.hits[0].documentState).toEqual({ state: 'draft', likely: true })
      expect(found.content[0]!.text).toContain('[This file looks like a draft; nobody has confirmed that.]')
      await set(P.editor, id, { state: 'draft' })
      const read = await ask('read_knowledge_file', { fileId: id })
      expect(read.structuredContent.documentState).toEqual({ state: 'draft', likely: false })
      expect(read.content[0]!.text).toStartWith('[trust: working]\n\n[This file is a draft.]')
      await set(P.editor, id, { state: 'valid' })
      expect((await ask('read_knowledge_file', { fileId: id })).content[0]!.text).not.toContain('[This file')
    } finally {
      await client.close()
    }
    await set(P.editor, id, { state: 'draft' })
    const snippets = createAgentKnowledgeSearch({ retriever: createPgKnowledgeRetriever(), enabled: () => true })
    const job = await inA((tx) => snippets(tx, { projectId: at, viewerId: P.editor.userId, specName: 'ibexfee', title: '', intro: '' }))
    expect(job.snippets[0]).toMatchObject({ source: 'fees.docx', state: { state: 'draft', likely: false } })
  })

  test('the note under a suggestion names the files by their state', async () => {
    const at = await project()
    const [draft, likely, fine] = [await add(at, 'b draft.docx', '# B\n\nOne.'), await add(at, 'a.docx', 'Page header: DRAFT\n\n# A\n\nOne.'), await add(at, 'c.docx', '# C\n\nOne.')]
    await set(P.editor, draft, { state: 'draft' })
    await set(P.editor, fine, { state: 'valid' })
    expect(await inA((tx) => stateNote(tx, [draft, likely, fine], 'rests'))).toBe('Rests on a draft: b draft.docx.\nRests on a file that looks like a draft: a.docx.')
    expect(await inA((tx) => stateNote(tx, [fine], 'rests'))).toBeNull()
  })
})

describe('the kill switch', () => {
  test('nothing is read, shown or set, and what was said shows again with it', async () => {
    const at = await project()
    const id = await add(at, 'switched.docx', 'Page header: DRAFT\n\n# Switched\n\nThe voleword is here.')
    await set(P.editor, id, { state: 'draft' })
    useStatesSwitch(() => false)
    expect(await stateOf(id)).toEqual(NOTHING)
    expect((await search(at, 'voleword'))[0]!.documentState).toBeUndefined()
    await inA((tx) => readState(tx, id))
    const [row] = await w.t.admin`select state_found, state_read, state_set from knowledge_files where id = ${id}`
    expect(row).toEqual({ state_found: null, state_read: 0, state_set: 'draft' })
    useStatesSwitch(() => true)
    expect(await stateOf(id)).toMatchObject({ state: 'draft', by: 'person' })
  })
})
