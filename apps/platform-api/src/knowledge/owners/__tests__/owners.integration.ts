/**
 * TRC-5 against PostgreSQL and the made-up Microsoft (`test/fakes/fake-graph.ts`): who keeps a knowledge file.
 *
 * - **Said**: by a person, by the source, by neither; who may say it, and whom they may name; the files without an owner.
 * - **From SharePoint**: a column with people, one with words, the team of the site for the rest; another owner there without
 *   the bytes being read; the account is a member only by an address that they confirmed.
 * - **Asked again**: who has no account here once a day; a right that is missing ends no run.
 * - Somebody who leaves keeps nothing; the kill switch; no name or address is in a log line or an audit row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL. Confluence's owners: `knowledge/__tests__/knowledge-confluence.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { KnowledgeFileDetail, KnowledgeFilePage, type KnowledgeFileOwner } from '@nexgile/platform-client'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { closeGraphWorld, connectionId, freshGraph, graph, graphDeps, library, librarySource, openGraphWorld, served, server } from '../../__tests__/graph-world.ts'
import { A, B, clearSources, converted, log, MANY, P, project, sync, w } from '../../__tests__/sync-world.ts'
import type { SourceReader } from '../../connectors/connector.ts'
import { lookUpOwners } from '../look-up.ts'
import { useOwnersSwitch } from '../switch.ts'

setDefaultTimeout(60_000)

const ROLE = 'Head of Billing'
const STRANGER = 'Sam Stranger'
let isOn = true

beforeAll(() => openGraphWorld('kown'), 120_000)
afterAll(async () => {
  const logs = [...log.lines, ...(w?.lines ?? [])].join('\n')
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A} and action like 'specs.knowledge.%owner_set'`)
  expect(logs).toContain('knowledge.owners_found')
  for (const text of [ROLE, STRANGER, 'stranger@fabrikam.test', 'Handbook Owners', P.viewer.email]) for (const place of [logs, audits]) expect(place.includes(text)).toBe(false)
  // an address of the source is stored nowhere
  const [stored] = await w.t.admin`select count(*)::int as n from knowledge_files f where org_id = ${A} and to_jsonb(f)::text like '%@%'`
  expect(stored).toEqual({ n: 0 })
  await closeGraphWorld()
}, 60_000)
beforeEach(async () => {
  isOn = true
  useOwnersSwitch(() => isOn)
  // the next minute of the limits on changes
  w.clock.now += 61_000
  await clearSources()
  await freshGraph()
})

const orgPath = (rest: string) => `/api/v1/orgs/${A}${rest}`
const say = (who: Person, fileId: string, owner: unknown) => w.call(who, 'PUT', orgPath(`/knowledge/${fileId}/owner`), { owner })
const ownerOf = async (fileId: string, who: Person = P.owner): Promise<KnowledgeFileOwner | undefined> => KnowledgeFileDetail.parse((await w.call(who, 'GET', orgPath(`/knowledge/${fileId}`))).body).file.owner
const nameOf = async (who: Person) => ((await w.t.admin`select display_name as name from users where id = ${who.userId}`) as [{ name: string }])[0].name
let n = 0
const file = (projectId: string | null = project, orgId = A) => addKnowledgeFile(w.t.admin, { orgId, projectId, name: `Prices ${++n}.md`, createdBy: P.owner.userId, chunks: [] })
const NOBODY = { userId: null, name: null, by: null, personName: null, at: null, sourceName: null }

const o = () => ({ deps: graphDeps(), options: MANY })
/** The source's next run, `hours` later. */
async function again(id: string, hours = 1) {
  await converted(id)
  w.clock.now += hours * 3_600_000
  server.forget()
  return (await sync(id, o())).run
}
/** Whom each file of the source has now: the member's address, or the words. */
async function owners(sourceId: string): Promise<Record<string, string | null>> {
  const rows = (await w.t.admin`
    select f.name, coalesce(u.primary_email::text, f.owner_label) as owner from knowledge_files f left join users u on u.id = f.owner_user_id
    where f.source_id = ${sourceId} and f.status <> 'deleted' order by f.name`) as Array<{ name: string; owner: string | null }>
  return Object.fromEntries(rows.map((r) => [r.name.replace('.md', ''), r.owner]))
}
const idOf = async (sourceId: string, name: string) => ((await w.t.admin`select id from knowledge_files where source_id = ${sourceId} and name = ${`${name}.md`} and status <> 'deleted'`) as [{ id: string }])[0].id
const column = (who: Person, body: unknown, id = connectionId) => w.call(who, 'PUT', orgPath(`/knowledge-connections/${id}/owner`), { column: body })
const askedTeam = () => server.seen.filter((s) => decodeURIComponent(s.path).endsWith('?$select=owner')).length
/** What was asked of the site's list of people. */
const askedPeople = () => server.seen.filter((s) => decodeURIComponent(s.path).includes('User Information List')).length

describe('who a person says', () => {
  test('a member who may read it, or a role in words; taken back; nobody else may be named, and not everybody may say it', async () => {
    const id = await file()
    expect(await ownerOf(id)).toEqual(NOBODY)
    for (const [who, status] of [[P.viewer, 403], [P.outsider, 404]] as const) expect((await say(who, id, { userId: P.editor.userId })).status).toBe(status)

    const res = await say(P.editor, id, { userId: P.viewer.userId })
    const me = await nameOf(P.editor)
    expect([res.status, res.body.file.owner]).toEqual([200, { userId: P.viewer.userId, name: await nameOf(P.viewer), by: 'person', personName: me, at: expect.any(String), sourceName: null }])
    // whoever has no role on the project cannot be asked there, whoever is no member nowhere
    const apart = await w.signIn(`kown-apart-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, apart, 'editor')
    for (const [who, words] of [[apart, 'may not open the file'], [P.outsider, 'is not a member of the organisation']] as const) {
      const refused = await say(P.editor, id, { userId: who.userId })
      expect([refused.status, refused.body.error.details]).toEqual([400, [{ path: 'body.owner.userId', message: words }]])
    }
    for (const bad of [{ label: '' }, { label: ' \n\t ' }, { label: 'x'.repeat(201) }, { userId: 'me' }, {}, { userId: P.viewer.userId, label: ROLE }, 'nobody', undefined]) expect([bad, (await say(P.editor, id, bad)).status]).toEqual([bad, 400])
    expect((await ownerOf(id))?.userId).toBe(P.viewer.userId)

    expect((await say(P.editor, id, { label: `  ${ROLE} \n Vienna ` })).body.file.owner).toMatchObject({ userId: null, name: `${ROLE}   Vienna`, by: 'person' })
    expect((await say(P.editor, id, { label: '価格チーム 💶' })).body.file.owner.name).toBe('価格チーム 💶')
    expect((await say(P.editor, id, null)).body.file.owner).toEqual(NOBODY)
    expect((await say(P.editor, id, null)).status).toBe(200)
    const audits = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.owner_set' and target_id = ${id} order by occurred_at, id`).map((a: { details: object }) => a.details)
    const row = { project_id: project, by_person: true, owner_user_id: null, has_label: true }
    expect(audits).toEqual([{ ...row, owner_user_id: P.viewer.userId, has_label: false }, row, row, { ...row, by_person: false, has_label: false }])
  })

  test('an agent that reads the file for somebody who may see it is told who keeps it; nothing of it while owners are off', async () => {
    const id = await file()
    const [{ name }] = (await w.t.admin`select name from knowledge_files where id = ${id}`) as [{ name: string }]
    const grant = await issueTestGrant({ db: w.t.db, userId: P.viewer.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client({ name: 'trc-5-test', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    const firstPage = async () => ((await client.callTool({ name: 'read_knowledge_file', arguments: { fileId: id } })) as { isError?: boolean; content: Array<{ text?: string }> }).content[0]!.text!
    try {
      expect(await firstPage()).not.toContain('is kept by')
      await say(P.editor, id, { label: `${ROLE}\nVienna` })
      expect(await firstPage()).toContain(`_${name} is kept by ${ROLE} Vienna, who can say what it means._\n\n`)
      await say(P.editor, id, { userId: P.editor.userId })
      expect(await firstPage()).toContain(`_${name} is kept by ${await nameOf(P.editor)}, who can say what it means._\n\n`)
      isOn = false
      expect(await firstPage()).not.toContain('is kept by')
      isOn = true
      await say(P.editor, id, null)
      expect(await firstPage()).not.toContain('is kept by')
    } finally {
      await client.close()
    }
  })

  test('a file of the whole organisation may be kept by any member; the same person said twice is written once', async () => {
    const id = await file(null)
    expect((await say(P.editor, id, { userId: P.admin.userId })).status).toBe(403)
    expect((await say(P.admin, id, { userId: P.viewer.userId })).status).toBe(200)
    const before = await ownerOf(id)
    expect((await say(P.owner, id, { userId: P.viewer.userId })).body.file.owner).toEqual(before)
  })

  test('a file that few people may open at its source is kept by one of them; the others hear nothing of its owner', async () => {
    const id = await file()
    await readByOnly(w.t.admin, { orgId: A, projectId: project, fileId: id, people: [P.editor.userId, P.viewer.userId] })
    const refused = await say(P.editor, id, { userId: P.admin.userId })
    expect([refused.status, refused.body.error.details]).toEqual([400, [{ path: 'body.owner.userId', message: 'may not open the file' }]])
    expect((await say(P.editor, id, { userId: P.viewer.userId })).body.file.owner.userId).toBe(P.viewer.userId)
    for (const who of [P.owner, P.admin]) expect([(await say(who, id, null)).status, (await w.call(who, 'GET', orgPath(`/knowledge/${id}`))).status]).toEqual([404, 404])
    expect((await ownerOf(id, P.viewer))?.userId).toBe(P.viewer.userId)
  })

  test('the list keeps only the files without an owner; the files of somebody who left are among them', async () => {
    const leaving = await w.signIn(`kown-leaving-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, leaving, 'editor')
    const [none, named, theirs] = [await file(null), await file(null), await file(null)]
    await say(P.admin, named, { label: ROLE })
    await say(P.admin, theirs, { userId: leaving.userId })
    const without = async () => KnowledgeFilePage.parse((await w.call(P.viewer, 'GET', orgPath('/knowledge?owner=none&limit=100'))).body).items.map((f) => f.id).sort()
    expect(await without()).toEqual([none])
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaving.userId}`
    expect(await without()).toEqual([none, theirs].sort())
    expect((await ownerOf(theirs))?.userId).toBeNull()
    expect((await w.call(P.viewer, 'GET', orgPath('/knowledge?owner=someone'))).status).toBe(400)
  })

  test('off: nothing is said of owners, and nobody can say one; on again, all of it is there', async () => {
    const id = await file()
    await say(P.editor, id, { label: ROLE })
    isOn = false
    expect(await ownerOf(id)).toBeUndefined()
    isOn = true
    expect((await ownerOf(id))?.name).toBe(ROLE)
  })
})

describe('who SharePoint names', () => {
  test('a column with people: members by their address, the others by name; the team of the site keeps the rest; a person here counts first', async () => {
    const viewer = graph.person('Vic at Work', P.viewer.email.toUpperCase())
    const other = graph.person(STRANGER, 'stranger@fabrikam.test')
    for (const name of ['Mine', 'Theirs', 'Said', 'Words', 'Nobody']) library.addFile(`${name}.md`, name)
    library.personField('Mine.md', 'Owner', viewer)
    library.personField('Theirs.md', 'Owner', other)
    library.personField('Said.md', 'Owner', other)
    const id = await librarySource()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 5 })
    // no column: the team
    expect(new Set(Object.values(await owners(id)))).toEqual(new Set(['Handbook Owners']))

    for (const [who, status] of [[P.editor, 403], [P.outsider, 404]] as const) expect((await column(who, 'Owner')).status).toBe(status)
    for (const bad of ['', 'x)$select=*', 'Two words', 'x'.repeat(65), 7]) expect([bad, (await column(P.admin, bad)).status]).toEqual([bad, 400])
    const set = await column(P.admin, 'Owner')
    expect([set.status, set.body.connection.ownerColumn]).toEqual([200, 'Owner'])
    // whom nobody asked about yet, nobody shows
    expect(await owners(id)).toEqual({ Mine: null, Nobody: null, Said: null, Theirs: null, Words: null })
    await say(P.editor, await idOf(id, 'Said'), { userId: P.editor.userId })
    expect(await again(id)).toMatchObject({ kind: 'full', state: 'done', listed: 5, changed: 0 })
    expect(await owners(id)).toEqual({ Mine: P.viewer.email, Nobody: 'Handbook Owners', Said: P.editor.email, Theirs: STRANGER, Words: 'Handbook Owners' })
    expect([served().length, askedPeople()]).toEqual([0, 2])
    expect(await ownerOf(await idOf(id, 'Mine'))).toEqual({ userId: P.viewer.userId, name: await nameOf(P.viewer), by: 'source', personName: null, at: null, sourceName: null })
    expect(await ownerOf(await idOf(id, 'Said'))).toMatchObject({ userId: P.editor.userId, by: 'person', sourceName: STRANGER })

    // another owner there: the file is not read again, and only the new one is asked about
    library.personField('Theirs.md', 'Owner', viewer)
    library.personField('Mine.md', 'Owner', null)
    expect(await again(id)).toMatchObject({ kind: 'changes', listed: 2, changed: 0 })
    expect(await owners(id)).toMatchObject({ Mine: 'Handbook Owners', Theirs: P.viewer.email })
    expect(served()).toHaveLength(0)
    // what the person said is taken back: the source's counts
    await say(P.editor, await idOf(id, 'Said'), null)
    expect((await owners(id)).Said).toBe(STRANGER)

    // no column any more: the team of each file at once after the next run, and the same twice lists nothing again
    expect((await column(P.admin, null)).body.connection.ownerColumn).toBeUndefined()
    expect(await again(id)).toMatchObject({ kind: 'full' })
    expect(new Set(Object.values(await owners(id)))).toEqual(new Set(['Handbook Owners']))
    await column(P.admin, null)
    expect(await again(id)).toMatchObject({ kind: 'changes', listed: 0 })
    const audits = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.connection_owner_set' and target_id = ${connectionId} order by occurred_at, id`).map((a: { details: object }) => a.details)
    expect(audits).toEqual([{ kind: 'sharepoint', column: true }, { kind: 'sharepoint', column: false }])
  })

  test('a column with words: a role or a team; an address in it is nobody’s name', async () => {
    library.addFile('Role.md', 'a')
    library.field('Role.md', 'Kept_x0020_by', `  ${ROLE}  `)
    library.addFile('Address.md', 'b')
    library.field('Address.md', 'Kept_x0020_by', 'stranger@fabrikam.test')
    library.addFile('Empty.md', 'c')
    library.field('Empty.md', 'Kept_x0020_by', '   ')
    expect((await column(P.admin, 'Kept_x0020_by')).status).toBe(200)
    const id = await librarySource()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 3, failed: 0 })
    expect(await owners(id)).toEqual({ Address: 'Handbook Owners', Empty: 'Handbook Owners', Role: ROLE })
    expect(askedPeople()).toBe(0)
    library.field('Role.md', 'Kept_x0020_by', null)
    await again(id)
    expect([(await owners(id)).Role, askedTeam()]).toEqual(['Handbook Owners', 1])
    // every file has somebody: the team is asked for again after a day only
    await again(id, 2)
    expect(askedTeam()).toBe(0)
    await again(id, 25)
    expect(askedTeam()).toBe(1)
  })

  test('without the right to read the list of people, or with one that breaks, the run is good and the files wait', async () => {
    library.addFile('Closed.md', 'a')
    library.personField('Closed.md', 'Owner', graph.person(STRANGER, 'stranger@fabrikam.test'))
    library.addFile('Rest.md', 'b')
    expect((await column(P.admin, 'Owner')).status).toBe(200)
    const id = await librarySource()
    const people = { path: /User(%20| )Information/ }
    server.fail({ ...people, times: Infinity }, { kind: 'status', status: 403 })
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 2, failed: 0 })
    expect(await owners(id)).toEqual({ Closed: null, Rest: 'Handbook Owners' })
    server.clearFaults()
    server.fail({ ...people, times: Infinity }, { kind: 'status', status: 500 })
    expect(await again(id)).toMatchObject({ state: 'done', failed: 0 })
    expect((await owners(id)).Closed).toBeNull()
    server.clearFaults()
    await again(id)
    expect((await owners(id)).Closed).toBe(STRANGER)
  })

  test('off: nothing is asked and nothing changes; on again, the next run asks', async () => {
    library.addFile('One.md', 'a')
    isOn = false
    const id = await librarySource()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 1 })
    expect([await owners(id), askedTeam()]).toEqual([{ One: null }, 0])
    isOn = true
    await again(id)
    expect(await owners(id)).toEqual({ One: 'Handbook Owners' })
  })

  test('the files that few people may open have owners too, and lose them with the column', async () => {
    library.addFile('Closed.md', 'a')
    library.addFile('Rest.md', 'b')
    expect((await column(P.admin, 'Owner')).status).toBe(200)
    isOn = false
    const id = await librarySource()
    await sync(id, o())
    await w.t.admin`update knowledge_files set access_state = 'unknown', owner_source_ref = case when name = 'Closed.md' then 'person:7' end where source_id = ${id}`
    isOn = true
    const reader = { person: async (ref: string) => (ref === '7' ? { name: STRANGER, address: null } : null), team: async () => 'Handbook Owners' } as unknown as SourceReader
    expect(await lookUpOwners({ db: w.t.db, signal: new AbortController().signal, now: () => new Date(w.clock.now), log: log.logger }, A, id, reader)).toEqual({ asked: 1, files: 2 })
    expect(await owners(id)).toEqual({ Closed: STRANGER, Rest: 'Handbook Owners' })
    expect((await column(P.admin, null)).status).toBe(200)
    expect(await owners(id)).toEqual({ Closed: null, Rest: null })
  })

  // the last one: its clock runs on for a month, and the sessions end
  test('somebody without an account here is asked about once a day, and is the member from the day they have one', async () => {
    const email = `kown-late-${Date.now().toString(36)}@a.test`
    library.addFile('Late.md', 'a')
    library.personField('Late.md', 'Owner', graph.person(STRANGER, email))
    expect((await column(P.admin, 'Owner')).status).toBe(200)
    const id = await librarySource()
    await sync(id, o())
    expect(await owners(id)).toEqual({ Late: STRANGER })
    // an address that nobody confirmed proves nothing; a member of another organisation is none of ours
    const late = await w.signIn(email)
    await addMember(w, B, late, 'editor')
    await again(id, 2)
    expect(askedPeople()).toBe(0)
    await again(id, 25)
    expect([await owners(id), askedPeople()]).toEqual([{ Late: STRANGER }, 1])
    await addMember(w, A, late, 'editor')
    await w.t.admin`update users set email_verified = false where id = ${late.userId}`
    await again(id, 25)
    expect(await owners(id)).toEqual({ Late: STRANGER })
    await w.t.admin`update users set email_verified = true where id = ${late.userId}`
    await again(id, 25)
    expect(await owners(id)).toEqual({ Late: email })
    // found: asked about again after a month only
    await again(id, 25)
    expect(askedPeople()).toBe(0)
    await again(id, 24 * 31)
    expect(askedPeople()).toBe(1)
  })
})
