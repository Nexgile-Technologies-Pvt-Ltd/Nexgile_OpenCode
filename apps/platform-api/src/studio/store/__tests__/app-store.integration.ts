/**
 * #1775 on PostgreSQL through platform-api: the app store of an organisation. Who sees a version when, what keeps a project out, what a project
 * that was made from it has, and what stays when the entry goes. Every answer is parsed with its schema.
 * Run by `bun run test:platform studio/store` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { filesOfReady, INDUSTRY_READY_IDS, READY } from '@nexgile/agent-spec/app-store'
import {
  ORG_ROLES, STUDIO_STORE_LIMITS as L, StudioComparison, StudioPackage, StudioProject, StudioProjectOrigin, StudioSaveConflict, StudioSaved, StudioStoreEntry, StudioStoreList, StudioStoreRefusal, type STUDIO_STORE_ROUTES,
  type StudioFileInput, type StudioStorePutIn,
} from '@nexgile/platform-client'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import { forgetWriter, studioPersonalPart } from '../../privacy.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let other: Person
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'appstore')
  A = c.orgA.id
  B = c.orgB.id
  other = await w.signIn(uniqueEmail('appstore-second'))
  await addMember(w, A, other, 'editor')
}, 120_000)
beforeEach(async () => {
  w.clock.now += 61_000
  await w.t.admin`delete from studio_store_entries where org_id = ${A}`
})
afterAll(() => w?.close(), 60_000)

const studio = (orgId = A) => `/api/v1/orgs/${orgId}/studio`
const store = (rest = '', orgId = A) => `${studio(orgId)}/store${rest}`
const decoder = new TextDecoder()
/** The files of a ready project, with some lines of them changed. */
async function filesWith(change: Record<string, (text: string) => string> = {}): Promise<StudioFileInput[]> {
  const files = [...(await filesOfReady('leave-request'))].map(([path, bytes]) => ({ path, content: decoder.decode(bytes) }))
  for (const path of Object.keys(change)) if (!files.some((file) => file.path === path)) files.push({ path, content: '' })
  return files.map((file) => ({ ...file, content: (change[file.path] ?? ((text) => text))(file.content) }))
}
const NOTE: StudioFileInput = { path: 'documents/rules.md', content: '---\nid: rules\ntitle: Rules\n---\n\nNobody works on a holiday.\n' }
async function project(files: StudioFileInput[], who: Person = c.members.A.editor): Promise<string> {
  const made = await w.call(who, 'POST', `${studio()}/projects`, { title: 'Leave', files })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(made.body).id
}
const save = async (id: string, base: number, files: StudioFileInput[], who: Person = c.members.A.editor) =>
  StudioSaved.parse((await w.call(who, 'POST', `${studio()}/projects/${id}/versions`, { base, files })).body)
const textsOf = async (id: string, version: number): Promise<Map<string, string>> =>
  new Map(StudioPackage.parse((await w.call(c.members.A.viewer, 'GET', `${studio()}/projects/${id}/versions/${version}/package`)).body).files.map(({ path, content }) => [path, content]))

const ABOUT = { title: 'Leave of our people', description: 'Decides about a leave as we do it.', area: 'people' as const }
const putIn = (projectId: string, more: Partial<StudioStorePutIn> = {}, who: Person = c.members.A.editor) => w.call(who, 'POST', store(), { ...ABOUT, projectId, version: 1, ...more })
async function there(projectId: string, more: Partial<StudioStorePutIn> = {}, who?: Person): Promise<StudioStoreEntry> {
  const answer = await putIn(projectId, more, who)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([201, expect.any(String)])
  return StudioStoreEntry.parse(answer.body)
}
const decide = (entry: { id: string }, number: number, body: unknown = { decision: 'approve' }, who: Person = c.members.A.admin) => w.call(who, 'POST', store(`/${entry.id}/versions/${number}/decide`), body)
async function approved(files: StudioFileInput[], more: Partial<StudioStorePutIn> = {}): Promise<{ entry: StudioStoreEntry; projectId: string }> {
  const projectId = await project(files)
  const entry = await there(projectId, more)
  const answer = await decide(entry, entry.open!.number)
  expect(answer.status).toBe(200)
  return { entry: StudioStoreEntry.parse(answer.body), projectId }
}
const list = async (who: Person) => StudioStoreList.parse((await w.call(who, 'GET', store())).body).entries
const use = (from: unknown, who: Person = other, title = 'Our leave') => w.call(who, 'POST', store('/use'), { from, title })
const made = async (from: unknown, who?: Person, title?: string) => {
  const answer = await use(from, who, title)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(answer.body)
}
const originOf = async (id: string, who: Person = c.members.A.viewer) => StudioProjectOrigin.parse((await w.call(who, 'GET', `${studio()}/projects/${id}/store`)).body).origin
const reasonOf = (answer: { body: unknown }) => (answer.body as { error: { code: string; details?: { reason?: string; limit?: string } } }).error

describe('who may do what', () => {
  type Call = { method: string; path: (entry: StudioStoreEntry, projectId: string) => string; body?: (entry: StudioStoreEntry, projectId: string) => unknown; ok: number; needs: 'view' | 'write' | 'approve'; withdrawn?: true; waiting?: true }
  const CALLS: Record<keyof typeof STUDIO_STORE_ROUTES, Call> = {
    'studio.store.list': { method: 'GET', path: () => '/store', ok: 200, needs: 'view' },
    'studio.store.putIn': { method: 'POST', path: () => '/store', body: (_, projectId) => ({ ...ABOUT, projectId, version: 1 }), ok: 201, needs: 'write' },
    'studio.store.use': { method: 'POST', path: () => '/store/use', body: ({ id }) => ({ from: { entryId: id, number: 1 }, title: 'Mine' }), ok: 201, needs: 'write' },
    'studio.store.delete': { method: 'DELETE', path: ({ id }) => `/store/${id}`, ok: 204, needs: 'approve', withdrawn: true },
    'studio.store.withdraw': { method: 'POST', path: ({ id }) => `/store/${id}/withdraw`, ok: 200, needs: 'approve' },
    'studio.store.bringBack': { method: 'POST', path: ({ id }) => `/store/${id}/bring-back`, ok: 200, needs: 'approve', withdrawn: true },
    'studio.store.compare': { method: 'GET', path: ({ id }) => `/store/${id}/compare?from=1&to=1`, ok: 200, needs: 'view' },
    'studio.store.package': { method: 'GET', path: ({ id }) => `/store/${id}/versions/1/package`, ok: 200, needs: 'view' },
    'studio.store.decide': { method: 'POST', path: ({ id }) => `/store/${id}/versions/1/decide`, body: () => ({ decision: 'approve' }), ok: 200, needs: 'approve', waiting: true },
    'studio.store.takeBack': { method: 'DELETE', path: ({ id }) => `/store/${id}/versions/1`, ok: 204, needs: 'write', waiting: true },
    'studio.store.origin': { method: 'GET', path: (_, projectId) => `/projects/${projectId}/store`, ok: 200, needs: 'view' },
    'studio.store.take': { method: 'POST', path: (_, projectId) => `/projects/${projectId}/store/take`, body: () => ({ base: 1, number: 2 }), ok: 409, needs: 'write' },
  }
  const MAY = { view: ORG_ROLES, write: ['owner', 'admin', 'editor'], approve: ['owner', 'admin'] } as Record<Call['needs'], readonly string[]>

  for (const [route, call] of Object.entries(CALLS) as Array<[string, Call]>) {
    test(`${route} is for ${MAY[call.needs].join(', ')}, and for nobody of another organisation`, async () => {
      const ready = async () => {
        const projectId = await project(await filesWith())
        const entry = await there(projectId)
        if (!call.waiting) await decide(entry, 1)
        if (call.withdrawn) await w.call(c.members.A.admin, 'POST', store(`/${entry.id}/withdraw`))
        return { entry, projectId }
      }
      const { entry, projectId } = await ready()
      const body = call.body?.(entry, projectId)
      for (const person of Object.values(c.members.B)) {
        expect((await w.call(person, call.method, `${studio()}${call.path(entry, projectId)}`, body)).status).toBe(404)
        // their own organisation, with the ids of the other one
        const mixed = await w.call(person, call.method, `${studio(B)}${call.path(entry, projectId)}`, body)
        if (route === 'studio.store.list') expect(mixed.body).toEqual({ entries: [], limit: L.entries })
        else expect([403, 404]).toContain(mixed.status)
      }
      for (const role of ORG_ROLES) {
        w.clock.now += 61_000
        const mine = await ready()
        const answer = await w.call(c.members.A[role], call.method, `${studio()}${call.path(mine.entry, mine.projectId)}`, call.body?.(mine.entry, mine.projectId))
        expect([role, answer.status, answer.text.slice(0, 200)]).toEqual([role, MAY[call.needs].includes(role) ? call.ok : 403, expect.any(String)])
      }
    })
  }
})

describe('before others see it', () => {
  test('a version that waits is there for who put it in and for owners and admins, and for nobody else', async () => {
    const entry = await there(await project(await filesWith()))
    expect(entry).toMatchObject({ newest: null, open: { number: 1, state: 'waiting', ...ABOUT, decided: null }, withdrawn: null, uses: 0 })
    for (const person of [c.members.A.editor, c.members.A.admin, c.members.A.owner]) expect((await list(person)).map(({ id }) => id)).toEqual([entry.id])
    for (const person of [other, c.members.A.viewer]) {
      expect(await list(person)).toEqual([])
      for (const rest of ['/versions/1/package', '/versions/9/package', '/compare?from=1&to=1']) {
        const [real, madeUp] = [await w.call(person, 'GET', store(`/${entry.id}${rest}`)), await w.call(person, 'GET', store(`/${Bun.randomUUIDv7()}${rest}`))]
        // nor is it said that something waits there
        expect([real.status, (real.body as { error: { message: string } }).error.message]).toEqual([404, (madeUp.body as { error: { message: string } }).error.message])
      }
    }
    expect((await use({ entryId: entry.id, number: 1 })).status).toBe(404)
    expect((await w.call(other, 'DELETE', store(`/${entry.id}/versions/1`))).status).toBe(404)
    // who put it in cannot begin with it either: it is not approved
    expect(reasonOf(await use({ entryId: entry.id, number: 1 }, c.members.A.editor)).details?.reason).toBe('waiting')

    expect(StudioStoreEntry.parse((await decide(entry, 1)).body)).toMatchObject({ newest: { number: 1, state: 'approved', decided: { by: { id: c.members.A.admin.userId }, reason: '' } }, open: null })
    for (const person of [other, c.members.A.viewer]) expect((await list(person))[0]).toMatchObject({ id: entry.id, open: null, newest: { title: ABOUT.title } })
    const files = (await w.call(c.members.A.viewer, 'GET', store(`/${entry.id}/versions/1/package`))).body as { files: Array<{ path: string; content: string }> }
    expect(files.files.map(({ path, content }) => [path, content]).sort()).toEqual((await filesWith()).map(({ path, content }) => [path, content]).sort())
  })

  test('a member whom an administrator lets approve sees it as they do, and approves it', async () => {
    const let_ = async (studioApprover: boolean) => expect((await w.call(c.members.A.admin, 'PATCH', `/api/v1/orgs/${c.orgA.id}/members/${c.members.A.viewer.userId}`, { studioApprover })).status).toBe(200)
    const entry = await there(await project(await filesWith()))
    await let_(true)
    try {
      expect((await list(c.members.A.viewer)).map(({ id }) => id)).toContain(entry.id)
      expect(StudioStoreEntry.parse((await decide(entry, 1, { decision: 'approve' }, c.members.A.viewer)).body)).toMatchObject({ newest: { state: 'approved', decided: { by: { id: c.members.A.viewer.userId } } } })
    } finally {
      await let_(false)
    }
    expect((await w.call(c.members.A.viewer, 'POST', store(`/${entry.id}/withdraw`))).status).toBe(403)
    expect((await w.call(c.members.A.admin, 'POST', store(`/${entry.id}/withdraw`))).status).toBe(200)
    expect((await w.call(c.members.A.admin, 'DELETE', store(`/${entry.id}`))).status).toBe(204)
  })

  test('a refusal needs a reason, which only who put it in and the approvers read; the next version takes its place', async () => {
    const projectId = await project(await filesWith())
    const entry = await there(projectId)
    expect((await decide(entry, 1, { decision: 'refuse' })).status).toBe(400)
    expect((await decide(entry, 1, { decision: 'refuse', reason: '  ' })).status).toBe(400)
    expect((await decide(entry, 1, { decision: 'refuse', reason: 'Say who decides.' })).status).toBe(200)
    expect((await list(c.members.A.editor))[0]!.open).toMatchObject({ state: 'refused', decided: { reason: 'Say who decides.' } })
    expect(await list(other)).toEqual([])
    // it is decided: approving it now is too late, and the same click again changes nothing
    expect(reasonOf(await decide(entry, 1)).details?.reason).toBe('decided')
    expect((await decide(entry, 1, { decision: 'refuse', reason: 'Again.' })).status).toBe(200)
    const again = await there(projectId, { entryId: entry.id, description: 'The manager decides.' })
    expect(again).toMatchObject({ id: entry.id, open: { number: 2, state: 'waiting' } })
    expect((await decide(entry, 1)).status).toBe(404)
  })

  test('a new version waits too: until it is approved, the others see the one before, with its title', async () => {
    const { entry, projectId } = await approved(await filesWith())
    await there(projectId, { entryId: entry.id, title: 'A title that nobody approved', note: 'Another title.' })
    expect((await list(other))[0]).toMatchObject({ newest: { number: 1, title: ABOUT.title }, open: null })
    expect((await list(c.members.A.admin))[0]!.open).toMatchObject({ number: 2, title: 'A title that nobody approved', note: 'Another title.' })
    // somebody else does not take the place of a version that waits
    const second = await putIn(projectId, { entryId: entry.id, title: 'Mine' }, other)
    expect([second.status, reasonOf(second).details?.reason]).toEqual([409, 'waiting'])
    // who put it in does, and takes it back
    expect((await there(projectId, { entryId: entry.id, title: 'Better' })).open!.number).toBe(3)
    expect((await w.call(c.members.A.editor, 'DELETE', store(`/${entry.id}/versions/3`))).status).toBe(204)
    expect((await list(c.members.A.admin))[0]).toMatchObject({ newest: { number: 1 }, open: null })
    // a version that is approved is not taken back
    expect(reasonOf(await w.call(c.members.A.editor, 'DELETE', store(`/${entry.id}/versions/1`))).details?.reason).toBe('decided')
  })

  test('a first version that is taken back leaves nothing, and no name for the audit log', async () => {
    const entry = await there(await project(await filesWith()))
    expect((await w.call(c.members.A.editor, 'DELETE', store(`/${entry.id}/versions/1`))).status).toBe(204)
    expect(await list(c.members.A.owner)).toEqual([])
    expect(await w.t.admin`select 1 from studio_store_entries where org_id = ${A}`).toHaveLength(0)
    // only who put it in and who decides knew of it, and everybody who reads the audit log would read its name there
    expect(await w.t.admin`select name from audit_names where id = ${entry.id}`).toHaveLength(0)
  })

  test('the same again is nothing new; another description is', async () => {
    const { entry, projectId } = await approved(await filesWith())
    const same = await putIn(projectId, { entryId: entry.id })
    expect([same.status, reasonOf(same).details?.reason]).toEqual([409, 'nothing_new'])
    expect((await putIn(projectId, { entryId: entry.id, description: 'Better words.' })).status).toBe(201)
  })
})

describe('what keeps a project out', () => {
  const refusal = async (files: StudioFileInput[]) => {
    const answer = await putIn(await project(files))
    expect(answer.status).toBe(400)
    expect(await list(c.members.A.owner)).toEqual([])
    return { ...StudioStoreRefusal.parse(reasonOf(answer).details), text: answer.text }
  }

  test('an error in the package', async () => {
    const { reason, places, total } = await refusal(await filesWith({ 'workflows/leave.yaml': (text) => text.replace('agent: request-reader', 'agent: nobody') }))
    expect([reason, total >= 1]).toEqual(['mistakes', true])
    expect(places[0]).toMatchObject({ file: 'workflows/leave.yaml', what: 'mistake', line: expect.any(Number) })
  })

  test('a project without a file', async () => {
    expect((await refusal([])).reason).toBe('mistakes')
  })

  test('a person of the organisation and the address of a system, each with its line; an entry that somebody approved is no such place', async () => {
    const name = 'Rosalind Fairweather'
    await w.t.admin`update users set display_name = ${name} where id = ${other.userId}`
    const { reason, places } = await refusal([...(await filesWith()), { ...NOTE, content: `${NOTE.content}\nAsk ${name}.\nSee http://10.1.2.3/leave\n` }])
    expect(reason).toBe('private')
    expect(places.map(({ file, line, what, text }) => [file, line, what, text])).toEqual([['documents/rules.md', 8, 'person', name], ['documents/rules.md', 9, 'address', 'http://10.1.2.3/leave']])

    const rule = 'ontology/rules/leave.yaml'
    const approval = `approved:\n  by: person:${c.members.A.admin.email}\n  at: 2026-12-01T10:00:00Z\n  digest: sha256:${'0'.repeat(64)}\n`
    const entry = await there(await project(await filesWith({ [rule]: (text) => `${text.trimEnd()}\n${approval}` })))
    const { files } = (await w.call(c.members.A.admin, 'GET', store(`/${entry.id}/versions/1/package`))).body as { files: Array<{ path: string; content: string }> }
    expect(files.find(({ path }) => path === rule)!.content).toContain('state: approved')
    expect(files.find(({ path }) => path === rule)!.content).not.toContain('person:')
  })

  test('a secret, which the answer never repeats', async () => {
    const secret = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_')
    // the check of the package finds it first
    const { places, text } = await refusal([...(await filesWith()), { ...NOTE, content: `${NOTE.content}\nThe key is ${secret}\n` }])
    expect(places).toHaveLength(1)
    expect(places[0]).toMatchObject({ file: 'documents/rules.md', line: 8 })
    expect(text).not.toContain(secret)
  })

  test('a project or a version that is not there, or was deleted', async () => {
    const id = await project(await filesWith())
    expect((await putIn(Bun.randomUUIDv7())).status).toBe(404)
    expect((await putIn(id, { version: 9 })).status).toBe(404)
    await w.call(c.members.A.editor, 'DELETE', `${studio()}/projects/${id}`)
    expect((await putIn(id)).status).toBe(404)
  })

  test('no room: neither for one entry more nor for the files', async () => {
    const id = await project(await filesWith())
    await w.t.admin`insert into studio_store_entries (id, org_id) select gen_random_uuid(), ${A} from generate_series(1, ${L.entries}::int)`
    const full = await putIn(id)
    expect([full.status, reasonOf(full).details?.limit]).toEqual([422, 'studio_store_entries'])
    await w.t.admin`delete from studio_store_entries where org_id = ${A}`
    const large = Bun.randomUUIDv7()
    await w.t.admin`insert into studio_store_entries (id, org_id) values (${large}, ${A})`
    await w.t.admin`
      insert into studio_store_versions (org_id, entry_id, number, state, title, description, area, project_version, files, file_count, size_bytes, digest, summary, put_in_at, decided_at)
      select ${A}, ${large}, i, 'approved', 'x', 'x', 'people', 1, '[]', 1, 20971520, ${'0'.repeat(64)}, '{}', now(), now() from generate_series(1, 25) i`
    const heavy = await putIn(id)
    expect([heavy.status, reasonOf(heavy).details?.limit]).toEqual([422, 'studio_store_bytes'])
  })
})

describe('a project made from it', () => {
  test('has all files with their tests, its own name, and knows where it comes from', async () => {
    const { entry } = await approved(await filesWith())
    const mine = await made({ entryId: entry.id, number: 1 }, other, 'Leave in Lyon')
    expect(mine).toMatchObject({ title: 'Leave in Lyon', version: 1, createdBy: { id: other.userId } })
    const [texts, first] = [await textsOf(mine.id, 1), await filesWith()]
    expect([...texts.keys()].sort()).toEqual(first.map(({ path }) => path).sort())
    expect(first.filter(({ path, content }) => texts.get(path) !== content).map(({ path }) => path)).toEqual(['agent-package.yaml'])
    expect(texts.get('agent-package.yaml')).toContain('name: leave-in-lyon\n')
    expect(texts.get('agent-package.yaml')).toContain('title: Leave in Lyon\n')
    expect(await originOf(mine.id)).toEqual({ entryId: entry.id, number: 1, title: ABOUT.title, newer: null })
    expect((await list(other))[0]!.uses).toBe(1)
    // the words are of who wrote them, so this person cannot approve the release of the new project
    expect((await w.t.admin`select to_jsonb(written_by) as by from studio_versions where project_id = ${mine.id}`)[0]).toEqual({ by: [c.members.A.editor.userId] })
  })

  test('gets no note of the people who built it', async () => {
    const note = { path: 'notes/who-pays.yaml', content: 'id: who-pays\ntext: plum-7731 asks who pays\nat: { workflow: leave, x: 10, y: 10 }\nby: Olivia Owner\non: 2026-12-28\n' }
    const { entry } = await approved([...(await filesWith()), note])
    const mine = await made({ entryId: entry.id, number: 1 }, other, 'Leave without notes')
    expect([...(await textsOf(mine.id, 1)).keys()].filter((path) => path.startsWith('notes/'))).toEqual([])
    expect(await w.t.admin`select number from studio_store_versions where files::text like '%plum-7731%'`).toHaveLength(0)
  })

  test('is made of a ready project of Nexgile too, each of them', async () => {
    for (const { id, title } of READY) {
      const mine = await made({ ready: id }, other, title)
      expect(await originOf(mine.id)).toEqual({ ready: id })
      expect((await textsOf(mine.id, 1)).size).toBe((await filesOfReady(id)).size)
    }
    expect((await use({ ready: 'nothing-of-this-name' })).status).toBe(404)
    expect((await use({ ready: 'toString' })).status).toBe(404)
  })

  test('is made of a ready project for one industry only where the library is on', async () => {
    const key = 'studio.gaps.lib'
    const one = INDUSTRY_READY_IDS[0]!
    await w.t.admin`delete from feature_flags where key = ${key}`
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: false }}::jsonb, now(), 'test')`
    try {
      await w.deps.flags.refresh()
      const said = (answer: { status: number; body: unknown }) => [answer.status, (answer.body as { error: { code: string; message: string } }).error.message]
      // The same words as for one that does not exist
      expect(said(await use({ ready: one }))).toEqual(said(await use({ ready: 'nothing-of-this-name' })))
      expect((await use({ ready: one })).status).toBe(404)
      expect((await use({ ready: 'leave-request' }, other)).status).toBe(201)
    } finally {
      await w.t.admin`delete from feature_flags where key = ${key}`
      await w.deps.flags.refresh()
    }
    expect((await use({ ready: one }, other)).status).toBe(201)
  })

  test('stays as it is when the entry is withdrawn, brought back and deleted', async () => {
    const { entry } = await approved(await filesWith())
    const mine = await made({ entryId: entry.id, number: 1 })
    const before = await textsOf(mine.id, 1)
    expect((await w.call(c.members.A.admin, 'POST', store(`/${entry.id}/withdraw`))).status).toBe(200)
    expect(await list(other)).toEqual([])
    expect((await list(c.members.A.owner))[0]).toMatchObject({ id: entry.id, withdrawn: { by: { id: c.members.A.admin.userId } } })
    expect((await w.call(other, 'GET', store(`/${entry.id}/versions/1/package`))).status).toBe(404)
    for (const person of [other, c.members.A.admin]) expect([404, 409]).toContain((await use({ entryId: entry.id, number: 1 }, person)).status)
    expect((await putIn((await approved(await filesWith())).projectId, { entryId: entry.id }, c.members.A.admin)).status).toBe(409)
    expect([await textsOf(mine.id, 1), await originOf(mine.id)]).toEqual([before, { entryId: entry.id, number: 1, title: ABOUT.title, newer: null }])

    expect((await w.call(c.members.A.admin, 'POST', store(`/${entry.id}/bring-back`))).status).toBe(200)
    expect((await list(other)).map(({ id }) => id)).toContain(entry.id)
    // only what is out of the store is deleted
    expect(reasonOf(await w.call(c.members.A.admin, 'DELETE', store(`/${entry.id}`))).details?.reason).toBe('in_store')
    await w.call(c.members.A.admin, 'POST', store(`/${entry.id}/withdraw`))
    expect((await w.call(c.members.A.admin, 'DELETE', store(`/${entry.id}`))).status).toBe(204)
    expect([await textsOf(mine.id, 1), await originOf(mine.id)]).toEqual([before, null])
  })

  test('does not change when the project that it comes from changes or is deleted for good', async () => {
    const { entry, projectId } = await approved(await filesWith())
    await save(projectId, 1, [NOTE])
    await w.t.admin`delete from studio_projects where id = ${projectId}`
    expect((await list(other))[0]).toMatchObject({ id: entry.id, projectId: null })
    const mine = await made({ entryId: entry.id, number: 1 })
    expect((await textsOf(mine.id, 1)).has(NOTE.path)).toBeFalse()
  })

  test('a copy of it knows its origin as well', async () => {
    const { entry } = await approved(await filesWith())
    const mine = await made({ entryId: entry.id, number: 1 })
    const copy = StudioProject.parse((await w.call(other, 'POST', `${studio()}/projects`, { title: 'Copy', from: { projectId: mine.id, version: 1 } })).body)
    expect(await originOf(copy.id)).toMatchObject({ entryId: entry.id, number: 1 })
  })
})

describe('a newer version', () => {
  const RULE = 'ontology/rules/leave.yaml'
  /** An entry with version 2: another role of the agent, and a document. */
  async function newer() {
    const { entry, projectId } = await approved(await filesWith())
    const mine = await made({ entryId: entry.id, number: 1 })
    const agent = (await filesWith()).find(({ path }) => path === 'agents/request-reader.yaml')!
    const role = /^role: .*$/m.exec(agent.content)![0]
    await save(projectId, 1, [{ ...agent, content: agent.content.replace(role, 'role: You read what people write about their holidays.').replace(/^title: .*$/m, 'title: Reads about holidays') }, NOTE], c.members.A.owner)
    const next = await there(projectId, { version: 2, entryId: entry.id, note: 'Reads better.' })
    return { entry, projectId, mine, agent, role, next }
  }
  const take = (id: string, body: unknown, who: Person = other) => w.call(who, 'POST', `${studio()}/projects/${id}/store/take`, body)

  test('is told once it is approved, with what is new and what is different', async () => {
    const { entry, mine } = await newer()
    expect(await originOf(mine.id)).toMatchObject({ number: 1, newer: null })
    // nobody compares with what they cannot see
    expect((await w.call(other, 'GET', store(`/${entry.id}/compare?from=1&to=2`))).status).toBe(404)
    await decide(entry, 2)
    expect(await originOf(mine.id)).toMatchObject({ number: 1, newer: { number: 2, note: 'Reads better.', comparable: true } })
    const compared = StudioComparison.parse((await w.call(other, 'GET', store(`/${entry.id}/compare?from=1&to=2`))).body)
    expect(compared.changes.map(({ file }) => file).sort()).toEqual(['agents/request-reader.yaml', 'agents/request-reader.yaml', 'documents/rules.md'])
    const back = StudioComparison.parse((await w.call(other, 'GET', store(`/${entry.id}/compare?from=2&to=1`))).body)
    expect(back.changes).toHaveLength(3)
  })

  test('is taken into the project: what is new comes, and what the project changed stays', async () => {
    const { entry, mine } = await newer()
    const rule = (await textsOf(mine.id, 1)).get(RULE)!
    await save(mine.id, 1, [{ path: RULE, content: `# as we do it\n${rule}` }], other)
    expect((await take(mine.id, { base: 2, number: 2 })).status).toBe(404)
    await decide(entry, 2)
    const old = await take(mine.id, { base: 1, number: 2 })
    expect([old.status, reasonOf(old).details?.reason]).toEqual([409, 'newer_version'])
    const answer = await take(mine.id, { base: 2, number: 2, message: 'From the store' })
    expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    expect(StudioSaved.parse(answer.body)).toMatchObject({ saved: true, version: { version: 3, message: 'From the store' } })
    const texts = await textsOf(mine.id, 3)
    expect(texts.get('agents/request-reader.yaml')).toContain('about their holidays')
    expect([texts.get(NOTE.path), texts.get(RULE)?.startsWith('# as we do it\n')]).toEqual([NOTE.content, true])
    expect(texts.get('agent-package.yaml')).toContain('title: Our leave\n')
    expect(await originOf(mine.id)).toMatchObject({ number: 2, newer: null })
    // the owner wrote what is new
    expect((await w.t.admin`select to_jsonb(written_by) as by from studio_versions where project_id = ${mine.id} and version = 3`)[0].by.sort()).toEqual([c.members.A.editor.userId, c.members.A.owner.userId].sort())
    expect(reasonOf(await take(mine.id, { base: 3, number: 2 })).details?.reason).toBe('has_it')
  })

  test('changes a place that the project changed too: a person hears it, and may keep the own words there and nowhere else', async () => {
    const { entry, mine, agent, role } = await newer()
    await decide(entry, 2)
    const calls = /^max_model_calls: \d+$/m.exec(agent.content)![0]
    await save(mine.id, 1, [{ ...agent, content: agent.content.replace(role, 'role: Our own words.').replace(calls, 'max_model_calls: 1') }], other)
    const asked = await take(mine.id, { base: 2, number: 2 })
    expect(asked.status).toBe(409)
    expect(StudioSaveConflict.parse(reasonOf(asked).details).conflicts).toMatchObject([{ file: 'agents/request-reader.yaml', what: 'value' }])
    expect((await take(mine.id, { base: 2, number: 2, conflicts: 'ours' })).status).toBe(200)
    const texts = await textsOf(mine.id, 3)
    // the newer version has another title in the same file (#1814)
    expect(['role: Our own words.', 'max_model_calls: 1\n', 'title: Reads about holidays\n'].filter((words) => !texts.get('agents/request-reader.yaml')!.includes(words))).toEqual([])
    expect(texts.has(NOTE.path)).toBeTrue()
  })

  test('of which the old one is no longer kept: the project hears of it, and nobody can tell what is new', async () => {
    const { entry, mine } = await newer()
    await decide(entry, 2)
    await w.t.admin`delete from studio_store_versions where entry_id = ${entry.id} and number = 1`
    expect(await originOf(mine.id)).toMatchObject({ number: 1, newer: { number: 2, comparable: false } })
    expect(reasonOf(await take(mine.id, { base: 1, number: 2 })).details?.reason).toBe('not_kept')
  })

  test('a project that comes from nowhere has nothing to take', async () => {
    const id = await project(await filesWith())
    expect(await originOf(id)).toBeNull()
    expect(reasonOf(await take(id, { base: 1, number: 1 })).details?.reason).toBe('no_origin')
  })

  test(`of ${L.versions + 2} approved versions the newest ${L.versions} are kept`, async () => {
    const { entry, projectId } = await approved(await filesWith())
    await w.t.admin`
      insert into studio_store_versions (org_id, entry_id, number, state, title, description, area, project_version, files, file_count, size_bytes, digest, summary, put_in_at, decided_at)
      select org_id, entry_id, number + i, state, title, description, area, project_version, files, file_count, size_bytes, digest, summary, put_in_at, decided_at from studio_store_versions, generate_series(1, ${L.versions}::int) i where entry_id = ${entry.id}`
    await w.t.admin`update studio_store_entries set last_number = ${L.versions + 1} where id = ${entry.id}`
    const next = await there(projectId, { entryId: entry.id, description: 'The newest.' })
    expect(next.open!.number).toBe(L.versions + 2)
    await decide(entry, L.versions + 2)
    const [kept] = await w.t.admin`select count(*)::int as n, min(number) as first from studio_store_versions where entry_id = ${entry.id}`
    expect(kept).toEqual({ n: L.versions, first: 3 })
  })
})

test('two approvers at the same moment, and two versions put in at the same moment: one of each', async () => {
  const projectId = await project(await filesWith())
  const entry = await there(projectId)
  const both = await Promise.all([decide(entry, 1), decide(entry, 1, { decision: 'refuse', reason: 'No.' }, c.members.A.owner)])
  expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
  const answers = await Promise.all(['One', 'Two', 'Three'].map((title) => putIn(projectId, { entryId: entry.id, title })))
  expect(answers.map(({ status }) => status)).toEqual([201, 201, 201])
  const [row] = await w.t.admin`select count(*)::int as n from studio_store_versions where entry_id = ${entry.id} and state = 'waiting'`
  expect(row).toEqual({ n: 1 })
})

test('each step writes its audit row, without a word of the package or of a reason', async () => {
  const { entry, projectId } = await approved(await filesWith())
  const mine = await made({ entryId: entry.id, number: 1 })
  await there(projectId, { entryId: entry.id, title: 'A secret title' })
  await decide(entry, 2, { decision: 'refuse', reason: 'A secret reason' })
  await w.call(c.members.A.editor, 'DELETE', store(`/${entry.id}/versions/2`))
  await w.call(c.members.A.admin, 'POST', store(`/${entry.id}/withdraw`))
  await w.call(c.members.A.admin, 'POST', store(`/${entry.id}/bring-back`))
  await w.call(c.members.A.admin, 'POST', store(`/${entry.id}/withdraw`))
  await w.call(c.members.A.admin, 'DELETE', store(`/${entry.id}`))
  const steps = ['put_in', 'decided', 'used', 'taken_back', 'withdrawn', 'brought_back', 'deleted']
  const rows = Object.fromEntries(await Promise.all(steps.map(async (step) => [step, (await auditRows(w.t.admin, A, `studio.store.${step}`)).filter((row) => row.target_id === entry.id)] as const)))
  expect(Object.fromEntries(Object.entries(rows).map(([step, { length }]) => [step, length]))).toEqual({ put_in: 2, decided: 2, used: 1, taken_back: 1, withdrawn: 2, brought_back: 1, deleted: 1 })
  expect(rows.used![0]!.details).toEqual({ number: 1, projectId: mine.id })
  expect(JSON.stringify(rows)).not.toContain('secret')
})

describe('when somebody asks for their data, or leaves', () => {
  test("a person's own export says what they put in and what they decided, with their words", async () => {
    const entry = await there(await project(await filesWith()), { note: 'The first one.' })
    await decide(entry, 1, { decision: 'refuse', reason: 'Say who decides.' })
    const mine = async (person: Person): Promise<unknown> => {
      const parts: Record<string, unknown> = {}
      await studioPersonalPart({ db: w.t.db, userId: person.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count: () => {} } as unknown as ExportPartContext)
      return parts['studio-store.json']
    }
    const row = { orgId: A, entryId: entry.id, number: 1, title: ABOUT.title, at: new Date(w.clock.now).toISOString() }
    expect(await mine(c.members.A.editor)).toEqual([{ ...row, step: 'put_in', words: 'The first one.' }])
    expect(await mine(c.members.A.admin)).toEqual([{ ...row, step: 'refused', words: 'Say who decides.' }])
    expect(await mine(other)).toEqual([])
  })

  test("the pages of the organisation's export hold every row once, and the files as they are", async () => {
    const first = await approved(await filesWith())
    await approved(await filesWith())
    await there(first.projectId, { entryId: first.entry.id, title: 'Another' })
    await made({ entryId: first.entry.id, number: 1 })
    for (const table of ['studio_store_entries', 'studio_store_versions', 'studio_project_origins']) {
      const file = STUDIO_TABLE_FILES[table]!
      const seen: Array<Record<string, unknown>> = []
      for (let after: Record<string, unknown> | null = null; ;) {
        const page = await w.t.db.withOrg(A, (tx) => file.page(tx, after, 1), { userId: c.members.A.owner.userId })
        if (page.length === 0) break
        expect(Object.keys(page[0]!).sort()).toEqual([...file.columns].sort())
        seen.push(...page)
        after = page.at(-1)!
      }
      const [{ n }] = await w.t.admin`select count(*)::int as n from ${w.t.admin(table)} where org_id = ${A}`
      expect([table, seen.length, new Set(seen.map((row) => JSON.stringify(row))).size]).toEqual([table, n, n])
    }
  })

  test('the account of who put it in and wrote it goes: the version stays, and nobody is named', async () => {
    const guest = await w.signIn(uniqueEmail('leaver-store'))
    await addMember(w, A, guest, 'admin')
    const entry = await there(await project(await filesWith(), guest), {}, guest)
    await decide(entry, 1, undefined, guest)
    await forgetWriter(w.t.db, guest.userId)
    await w.t.admin`delete from users where id = ${guest.userId}`
    expect((await list(other))[0]!.newest).toMatchObject({ number: 1, putInBy: null, decided: { by: null } })
    const mine = await made({ entryId: entry.id, number: 1 })
    expect((await w.t.admin`select to_jsonb(written_by) as by from studio_versions where project_id = ${mine.id}`)[0]).toEqual({ by: [null] })
  })
})
