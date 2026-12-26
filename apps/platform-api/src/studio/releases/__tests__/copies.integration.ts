/**
 * A new project from a version of another one (#1684): what comes along, and that a copy is no way around the second person.
 * Run by `bun run test:platform studio/releases/__tests__/copies`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioProject } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { forgetWriter } from '../../privacy.ts'
import { closePackageReading } from '../../reading/index.ts'
import { HEAD, releasesWorld, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(120_000)

type Who = 'owner' | 'admin' | 'editor' | 'viewer' | 'second'
let r: ReleasesWorld
let A: Record<Who, Person>
beforeAll(async () => {
  r = await releasesWorld('copies')
  A = { ...r.m.c.members.A, second: await r.m.w.signIn(`second-${Date.now().toString(36)}@a.test`) }
  await addMember(r.m.w, r.m.c.orgA.id, A.second, 'admin')
  await r.haveKey()
}, 120_000)
beforeEach(() => {
  r.m.w.clock.now += 30_000
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

let names = 0
const named = () => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: copies-${++names}`) } : file))
const projects = () => `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects`
const ask = (who: Person, body: Record<string, unknown>, base = projects()) => r.m.w.call(who, 'POST', base, body)
async function copy(who: Person, projectId: string, version: number, more: Record<string, unknown> = {}) {
  const answer = await ask(who, { title: 'The copy', from: { projectId, version }, ...more })
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(answer.body)
}
const newest = async (id: string): Promise<number> => (await r.page(id)).version
const nameOf = (userId: string | undefined): string => Object.entries(A).find(([, one]) => one.userId === userId)?.[0] ?? String(userId)
const writers = async (id: string): Promise<string[]> => (await r.page(id)).editors.people.map(({ person }) => nameOf(person.id)).sort()

describe('a new project from a version of another one', () => {
  test('it has the files of that version as its version 1, and nothing of the first project changes', async () => {
    const id = await r.ready(named())
    const version = await newest(id)
    const made = await copy(A.editor, id, version, { description: 'For the shop in Graz.', message: 'Copied to try the other limit' })
    expect(made).toMatchObject({ title: 'The copy', description: 'For the shop in Graz.', version: 1 })
    expect(made.id).not.toBe(id)
    const texts = async (project: string) => Object.fromEntries([...(await r.files(project)).files].map(([path, content]) => [path, new TextDecoder().decode(content)]))
    expect(await texts(made.id)).toEqual(await texts(id))
    expect(await newest(id)).toBe(version)
    const [row] = (await r.m.w.t.admin`select details from audit_events where action = 'studio.project.created' and target_id = ${made.id}`) as Array<{ details: Record<string, unknown> }>
    expect(row!.details).toMatchObject({ copiedFrom: { projectId: id, version } })
  })

  test('an older version can be the beginning, too', async () => {
    const id = await r.ready(named())
    const before = await newest(id)
    await r.number(id, '7.0.0')
    const made = await copy(A.editor, id, before)
    expect(new TextDecoder().decode((await r.files(made.id)).files.get(HEAD))).not.toContain('7.0.0')
  })

  test('refused: files and a project together, a version nobody has, a project of somebody else, and a person who may only read', async () => {
    const id = await r.ready(named())
    const version = await newest(id)
    const both = await ask(A.editor, { title: 'Both', from: { projectId: id, version }, files: [{ path: 'a.md', content: 'x' }] })
    expect(both.status).toBe(400)
    expect(both.text).toContain('give the files or the project to begin with, not both')
    expect((await ask(A.editor, { title: 'No version', from: { projectId: id, version: version + 1 } })).status).toBe(404)
    expect((await ask(A.editor, { title: 'No project', from: { projectId: Bun.randomUUIDv7(), version: 1 } })).status).toBe(404)
    const B = r.m.c.members.B.owner
    expect((await ask(B, { title: 'Of another organisation', from: { projectId: id, version } }, `/api/v1/orgs/${r.m.c.orgB.id}/studio/projects`)).status).toBe(404)
    expect((await ask(A.viewer, { title: 'Only reads', from: { projectId: id, version } })).status).toBe(403)
  })
})

describe('a copy is no way around the second person', () => {
  test('whoever wrote the original and lets a colleague copy it cannot approve the release of the copy', async () => {
    const id = await r.ready(named())
    // the editor made the project; the admin gives it its number, and so wrote something of it
    await r.number(id, '2.0.0', A.admin)
    expect(await writers(id)).toContain('admin')
    const made = await copy(A.owner, id, await newest(id))
    expect(await writers(made.id)).toEqual([...new Set([...(await writers(id)), 'owner'])].sort())
  })

  test('what a second person has released already has no writers in the copy but the one who made it', async () => {
    const id = await r.ready(named())
    const { id: asked } = await r.ask(id)
    await r.approve(id, asked, A.admin)
    await r.sign(id, asked, A.owner)
    const made = await copy(A.second, id, await newest(id))
    expect(await writers(made.id)).toEqual(['second'])
  })

  test('a writer whose account is gone: the copy says that nobody knows who it was', async () => {
    const id = await r.ready(named())
    const gone = await r.m.w.signIn(`gone-${id}@a.test`)
    await addMember(r.m.w, r.m.c.orgA.id, gone, 'admin')
    await r.number(id, '3.0.0', gone)
    // their words are in the first copy, which somebody else made; then the account goes
    const first = await copy(A.owner, id, await newest(id))
    await r.m.w.t.admin`delete from memberships where user_id = ${gone.userId}`
    await forgetWriter(r.m.w.t.db, gone.userId)
    const second = await copy(A.second, first.id, 1)
    const { editors } = await r.page(second.id)
    expect(editors.unknown).toEqual([1])
    expect(editors.people.map(({ person }) => nameOf(person.id))).toContain('owner')
  })

  test('the approvals of the business map do not come along: each entry needs one in the copy', async () => {
    const id = await r.ready(named())
    expect(await r.missing(id)).toEqual([])
    const made = await copy(A.editor, id, await newest(id))
    // the report about the same files is the first project's too
    expect(await r.missing(made.id)).toEqual(['map', 'tests'])
  })
})
