/**
 * A version of a project as one file (FLW-8) on PostgreSQL through platform-api: who gets it, what is in it, what is refused, and the same files in
 * another organisation. Run by `bun run test:platform studio/projects/__tests__/as-file`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { takeIn } from '@nexgile/agent-spec/as-file'
import { wordsOf } from '@nexgile/agent-spec/files'
import { ORG_ROLES, STUDIO_PROJECT_LIMITS as L, StudioFileSecrets, StudioPackage, StudioProject, StudioSaved, type StudioFileInput } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'

setDefaultTimeout(120_000)

const KEY = 'studio.gaps.flw'
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
async function open(isOpen: boolean): Promise<void> {
  await w.t.admin`delete from feature_flags where key = ${KEY}`
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${KEY}, ${{ enabled: isOpen, ...(isOpen && { percent: 100 }) }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
}
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'asfile')
  A = c.orgA.id
  B = c.orgB.id
  await open(true)
}, 120_000)
beforeEach(() => { w.clock.now += 61_000 })
afterAll(async () => {
  closePackageReading()
  await w?.close()
}, 60_000)

const FIXTURES = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1')
const fixture = (name: string): StudioFileInput[] =>
  readdirSync(join(FIXTURES, name), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => ({
    path: join(entry.parentPath, entry.name).slice(join(FIXTURES, name).length + 1), content: wordsOf(readFileSync(join(entry.parentPath, entry.name))),
  }))
const projects = (orgId = A) => `/api/v1/orgs/${orgId}/studio/projects`
async function project(files: StudioFileInput[], who: Person = c.members.A.editor, orgId = A, title = 'Refund a customer'): Promise<string> {
  const made = await w.call(who, 'POST', projects(orgId), { title, files })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(made.body).id
}
async function download(id: string, { version = 1, as = 'zip', who = c.members.A.viewer as Person | null, orgId = A } = {}) {
  const answer = await w.fetch(`${BASE}${projects(orgId)}/${id}/versions/${version}/download?as=${as}`, { headers: who ? { cookie: who.cookie } : {} })
  const bytes = new Uint8Array(await answer.arrayBuffer())
  return { status: answer.status, type: answer.headers.get('content-type'), name: /filename="([^"]*)"/.exec(answer.headers.get('content-disposition') ?? '')?.[1], bytes, error: answer.ok ? null : (JSON.parse(new TextDecoder().decode(bytes)).error as { code: string; message: string; details?: Record<string, unknown> }) }
}
const inside = (name: string, bytes: Uint8Array): StudioFileInput[] => {
  const taken = takeIn(name, bytes)
  if (!taken.ok || taken.kind !== 'package') throw new Error(JSON.stringify(taken))
  return [...taken.files].map(([path, content]) => ({ path, content: wordsOf(content) }))
}
const byPath = (files: readonly StudioFileInput[]) => files.map(({ path, content }) => [path, content]).sort(([a], [b]) => (a! < b! ? -1 : 1))
const rows = (id: string) => w.t.admin`select actor_id as who, details from audit_events where action = 'studio.version.downloaded' and target_id = ${id} order by occurred_at, id`

describe('out and in again', () => {
  test.each(['refund', 'notes', 'claims', 'everything'])('%s goes to another organisation as a file, and is the same there, byte for byte', async (name) => {
    const files = [...fixture(name), { path: 'skills/strange/SKILL.md', content: '\uFEFF---\r\nname: strange\r\ndescription: Prüfen 🧾\r\n---\r\n# Letters\r\n' }]
    const id = await project(files)
    for (const as of ['zip', 'tar.gz']) {
      const file = await download(id, { as })
      expect([file.status, file.type]).toEqual([200, as === 'zip' ? 'application/zip' : 'application/gzip'])
      expect(byPath(inside(file.name!, file.bytes))).toEqual(byPath(files))
      const there = await project(inside(file.name!, file.bytes), c.members.B.editor, B)
      const { files: kept } = StudioPackage.parse((await w.call(c.members.B.viewer, 'GET', `${projects(B)}/${there}/versions/1/package`)).body)
      expect(byPath(kept)).toEqual(byPath(files))
    }
  })

  test('its name says which package and which version, and the title of the project when the package does not say its name', async () => {
    const files = fixture('refund')
    const id = await project(files)
    expect((await download(id)).name).toMatch(/^refund-\d+\.\d+\.\d+-v1\.zip$/)
    expect((await download(id, { as: 'tar.gz' })).name).toMatch(/^refund-\d+\.\d+\.\d+-v1\.tar\.gz$/)
    const unnamed = await project([{ path: 'agents/a.yaml', content: 'id: a\n' }], c.members.A.editor, A, 'Prüfung / <b>der</b> "Rechnung"')
    const answer = await w.fetch(`${BASE}${projects()}/${unnamed}/versions/1/download?as=zip`, { headers: { cookie: c.members.A.viewer.cookie } })
    const header = answer.headers.get('content-disposition')!
    // no quote and no path can end the name early
    expect([header.match(/"/g)!.length, header.includes('v1.zip'), /[\r\n]/.test(header)]).toEqual([2, true, false])
  })

  test(`a package with ${L.files} files is out and in again in under 10 seconds`, async () => {
    const files = Array.from({ length: L.files }, (_, at): StudioFileInput => ({ path: `tests/t-${at}.yaml`, content: `id: t-${at}\ntitle: Case ${at}\n${`# ${'word '.repeat(60)}\n`.repeat(4)}` }))
    const id = await project(files)
    const start = performance.now()
    const file = await download(id)
    const taken = inside(file.name!, file.bytes)
    const answer = await w.call(c.members.A.editor, 'POST', projects(), { title: 'Again', files: taken })
    const took = performance.now() - start
    console.log(`[as-file] ${files.length} files out and in: ${Math.round(took)} ms`)
    expect([answer.status, byPath(taken)]).toEqual([201, byPath(files)])
    expect(took).toBeLessThan(10_000)
  })
})

describe('who gets it', () => {
  test('whoever may see the project, each time with a row in the record; nobody of another organisation, and nobody who is signed out', async () => {
    const id = await project(fixture('refund'))
    for (const role of ORG_ROLES) {
      expect([role, (await download(id, { who: c.members.A[role] })).status]).toEqual([role, 200])
      expect([role, (await download(id, { who: c.members.B[role] })).error?.code]).toEqual([role, 'not_found'])
      expect([role, (await download(id, { who: c.members.B[role], orgId: B })).error?.code]).toEqual([role, 'not_found'])
    }
    expect((await download(id, { who: null })).status).toBe(401)
    expect(await rows(id)).toEqual(ORG_ROLES.map((role) => ({ who: c.members.A[role].userId, details: { version: 1, as: 'zip', files: fixture('refund').length, sizeBytes: expect.any(Number) } })) as never)
  })

  test('a project of some people: only they do', async () => {
    const id = await project(fixture('smallest'))
    const out = await w.signIn(uniqueEmail('left-out'))
    await addMember(w, A, out, 'viewer')
    await w.t.admin`update studio_projects set access = 'people' where id = ${id}`
    expect((await download(id, { who: out })).error?.code).toBe('not_found')
    expect((await download(id, { who: c.members.A.editor })).status).toBe(200)
  })

  test('a version or a form that is not there, a deleted project, and the switch that is off', async () => {
    const id = await project(fixture('smallest'))
    expect((await download(id, { version: 2 })).error?.code).toBe('not_found')
    for (const as of ['rar', '', 'zip&more=1']) expect([as, (await download(id, { as })).error?.code]).toEqual([as, 'validation_failed'])
    await open(false)
    try {
      expect((await download(id)).error).toMatchObject({ code: 'feature_disabled', details: { flag: KEY } })
    } finally {
      await open(true)
    }
    await w.call(c.members.A.editor, 'DELETE', `${projects()}/${id}`)
    expect((await download(id)).error).toMatchObject({ code: 'not_found', details: { reason: 'project_deleted' } })
    expect(await rows(id)).toHaveLength(0)
  })
})

test('nothing with a key goes out: the file and the line are named, never the key, and nothing is in the record', async () => {
  const key = `sk-ant-${'api03-'}${'Ab1'.repeat(30)}`
  const note = { path: 'notes/how.yaml', content: `id: how\ntext: |\n  Use this one:\n  ${key}\nat: { workflow: refund, x: 1, y: 1 }\nby: Eddie Editor\non: 2026-12-28\n` }
  const id = await project([...fixture('refund'), note])
  const refused = await download(id)
  expect([refused.status, refused.error!.code, StudioFileSecrets.parse(refused.error!.details)]).toEqual([409, 'conflict', { reason: 'secret', files: [{ path: note.path, line: 4 }], total: 1 }])
  expect([refused.error!.message, JSON.stringify(refused.error).includes(key)]).toEqual(['Something in notes/how.yaml, line 4, looks like a key or a password. Take it out first: whoever gets the file could use it.', false])
  expect(await rows(id)).toHaveLength(0)
  // without it the next version goes out, and the first one still does not
  const saved = StudioSaved.parse((await w.call(c.members.A.editor, 'POST', `${projects()}/${id}/versions`, { base: 1, files: [], deleted: [note.path] })).body)
  expect([(await download(id, { version: saved.version.version })).status, (await download(id)).status]).toEqual([200, 409])
})

test('an empty project has no file to give', async () => {
  const id = await project([])
  expect((await download(id)).error).toMatchObject({ code: 'validation_failed', message: 'There are no files here.', details: { reason: 'cannot_pack' } })
})
