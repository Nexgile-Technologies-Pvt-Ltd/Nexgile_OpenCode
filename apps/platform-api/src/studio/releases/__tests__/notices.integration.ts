/** Who hears of a release, and who does not (#1580). Run by `bun run test:platform studio/releases/__tests__/notices`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioProject } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { HEAD, releasesWorld, textOf, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
/** A second Admin. */
let bea: Person
const names = new Map<string, string>()

beforeAll(async () => {
  r = await releasesWorld('notices')
  ;({ A } = r.m.c.members)
  bea = await r.m.w.signIn(`bea-${Date.now().toString(36)}@a.test`)
  await addMember(r.m.w, r.m.c.orgA.id, bea, 'admin')
  for (const [name, person] of Object.entries({ ...A, bea })) names.set(person.userId, name)
  await r.haveKey()
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})
beforeEach(async () => {
  await r.m.w.t.admin`delete from email_outbox`
  await r.m.w.t.admin`delete from notifications`
})

let packages = 0
const named = () => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: told-${++packages}`) } : file))
const touch = async (id: string, who: Person) => r.m.save(id, [{ path: HEAD, content: `${textOf((await r.files(id)).files, HEAD)}# ${Bun.randomUUIDv7()}\n` }], [], who)
const say = async (id: string, release: string, step: string, who: Person, body: object = {}) => r.call(who, 'POST', id, `/releases/${release}/${step}`, { ...(step !== 'withdraw' && { words: 'SECRET-WORDS' }), ...body })

interface Notice { type: string; user_id: string; org_id: string; actor_id: string | null; payload: Record<string, unknown> }
const notices = async () => (await r.m.w.t.admin`select type, user_id, org_id, actor_id, payload from notifications where type like 'studio.%' order by created_at, id`) as Notice[]
const emails = async () => (await r.m.w.t.admin`select template, user_id, data, digest from email_outbox where template like 'studio.%' order by created_at, id`) as Array<{ template: string; user_id: string; data: Record<string, unknown>; digest: boolean }>
const whoIs = (id: string) => names.get(id) ?? id
/** Who heard what since the last look, such as `admin: approved`. */
async function heard(): Promise<string[]> {
  const inApp = (await notices()).map(({ type, user_id: id, payload }) => `${whoIs(id)}: ${String(payload.what ?? type.split('.').at(-1))}`).sort()
  const byEmail = (await emails()).map(({ template, user_id: id, data }) => `${whoIs(id)}: ${String(data.what ?? template.split('.').at(-1))}`).sort()
  expect(byEmail).toEqual(inApp)
  await r.m.w.t.admin`delete from email_outbox`
  await r.m.w.t.admin`delete from notifications`
  return inApp
}

describe('a release that waits', () => {
  test('everybody hears of it who may approve exactly this one, in the app and by email, and nobody else', async () => {
    const id = await r.ready(named())
    await touch(id, A.admin)
    await r.addReport(id)
    expect(await heard()).toEqual([])
    const release = await r.ask(id, { words: 'The limit is lower. SECRET-WORDS' })
    const { title } = StudioProject.parse((await r.m.w.call(A.viewer, 'GET', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}`)).body)
    const about = { projectId: id, releaseId: release.id, name: title, version: '1.0.0', actorName: release.asked.by!.name }
    const rows = await notices()
    // the Admin wrote a part of it, the editor asked, and the viewer cannot approve
    expect(rows.map(({ user_id }) => whoIs(user_id)).sort()).toEqual(['bea', 'owner'])
    for (const row of rows) expect(row).toEqual({ type: 'studio.release.waits', user_id: row.user_id, org_id: r.m.c.orgA.id, actor_id: A.editor.userId, payload: about })
    // at once, each in an email of its own
    expect((await emails()).map(({ template, digest, data }) => [template, digest, data])).toEqual([1, 2].map(() => ['studio.release.waits', false, about]))
    // and the page of the inbox shows it
    const { items } = (await r.m.w.call(bea, 'GET', '/api/v1/me/notifications')).body as { items: Array<{ type: string; payload: unknown }> }
    expect(items).toMatchObject([{ type: 'studio.release.waits', payload: about }])
    expect(((await r.m.w.call(A.admin, 'GET', '/api/v1/me/notifications')).body as { items: unknown[] }).items).toEqual([])
  })

  test('an Admin who asks for what somebody else wrote does not hear of it themselves', async () => {
    const id = await r.ready(named())
    await r.ask(id, {}, A.admin)
    expect(await heard()).toEqual(['bea: waits', 'owner: waits'])
  })

  test('the same request again tells nobody, and a newer one in its place is another release', async () => {
    const id = await r.ready(named())
    const { version } = await r.files(id)
    const twice = await Promise.all([1, 2].map(() => r.call(A.editor, 'POST', id, '/releases', { version, words: 'Two clicks.' })))
    expect(twice.map(({ status }) => status).sort()).toEqual([201, 409])
    expect(await heard()).toEqual(['admin: waits', 'bea: waits', 'owner: waits'])
    await touch(id, A.editor)
    // not ready: the tests are about the files from before
    expect((await r.call(A.editor, 'POST', id, '/releases', { version: version + 1, words: 'Too early.' })).status).toBe(409)
    expect(await heard()).toEqual([])
    await r.addReport(id)
    const newer = await r.ask(id)
    expect((await notices()).every(({ payload }) => payload.releaseId === newer.id)).toBe(true)
    expect(await heard()).toEqual(['admin: waits', 'bea: waits', 'owner: waits'])
  })

  test('whoever is asked by name is the only one who hears of it, and has to be able to approve it', async () => {
    const id = await r.ready(named())
    await touch(id, A.admin)
    await r.addReport(id)
    const { version, approvers } = await r.page(id)
    // those who can say yes come first, and of the others the page knows why they cannot
    expect(approvers.map(({ person, role, versions }) => [whoIs(person.id), role, versions]).sort()).toEqual([['admin', 'admin', 1], ['bea', 'admin', 0], ['owner', 'owner', 0]])
    expect(whoIs(approvers.at(-1)!.person.id)).toBe('admin')
    const ask = (body: object) => r.call(A.editor, 'POST', id, '/releases', { version, words: 'Please look.', ...body })
    for (const to of [A.admin.userId, A.viewer.userId, Bun.randomUUIDv7()]) {
      expect(await r.refused(ask({ to }))).toMatchObject({ status: 400, code: 'validation_failed', details: { field: 'to', reason: 'cannot_approve' } })
    }
    expect(await heard()).toEqual([])
    const release = await ask({ to: bea.userId })
    expect(release.status).toBe(201)
    expect(await heard()).toEqual(['bea: waits'])
    // it is no order: everybody else who may approve it still can
    expect((await r.get(id, (release.body as { id: string }).id, A.owner)).mayNotReview).toBeNull()
  })

  test('one only for tests waits for nobody', async () => {
    const id = await r.ready(named())
    const { version } = await r.files(id)
    expect(await r.refused(r.call(A.admin, 'POST', id, '/releases', { version, words: 'Try it.', forTests: true, to: bea.userId }))).toMatchObject({ status: 400, details: { field: 'to' } })
    const { id: release } = await r.ask(id, { forTests: true }, A.admin)
    expect(await heard()).toEqual([])
    // whoever asked hears that somebody else signed it
    await r.sign(id, release, A.owner)
    expect(await heard()).toEqual(['admin: signed'])
  })

  test('a number with many letters, and a title with letters of a page', async () => {
    const id = await r.approved(named())
    const title = `<b>Refunds</b> & "more" ${'x'.repeat(170)}`
    expect((await r.m.w.call(A.editor, 'PATCH', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}`, { title })).status).toBe(200)
    const long = `1.0.0-${Array.from({ length: 6 }, () => 'b'.repeat(40)).join('.')}`
    await r.number(id, long)
    const release = await r.ask(id, { forTests: true }, A.owner)
    expect(release.version).toBe(long)
    await r.sign(id, release.id, A.admin)
    expect((await notices()).map(({ payload }) => [payload.name, payload.version])).toEqual([[title, long.slice(0, 60)]])
  })
})

describe('what became of it', () => {
  const asked = async (): Promise<{ id: string; release: string }> => {
    const id = await r.ready(named())
    const { id: release } = await r.ask(id)
    await heard()
    return { id, release }
  }

  test('whoever asked hears each step. Whoever approved or signed it hears that somebody else took it back', async () => {
    const { id, release } = await asked()
    await r.approve(id, release, A.admin, { words: 'Fine. SECRET-WORDS' })
    const [row] = await notices()
    expect(row).toMatchObject({ type: 'studio.release.decided', user_id: A.editor.userId, actor_id: A.admin.userId, payload: { projectId: id, releaseId: release, version: '1.0.0', what: 'approved' } })
    // the email waits a little for the signature, so that both are one
    expect((await emails()).map(({ digest }) => digest)).toEqual([true])
    expect(await heard()).toEqual(['editor: approved'])
    await r.sign(id, release, A.owner)
    expect(await heard()).toEqual(['editor: signed'])
    expect((await say(id, release, 'take-back', bea)).status).toBe(200)
    const all = JSON.stringify([await notices(), await emails()])
    expect(all).not.toContain('SECRET-WORDS')
    expect(await heard()).toEqual(['admin: taken_back', 'editor: taken_back', 'owner: taken_back'])
  })

  test('nobody hears of what they did themselves', async () => {
    const id = await r.ready(named())
    const { id: release } = await r.ask(id, {}, A.admin)
    await heard()
    // the editor wrote it, so an Admin who only asked may approve and sign it too
    await r.approve(id, release, A.admin)
    await r.sign(id, release, A.admin)
    expect((await say(id, release, 'take-back', A.admin)).status).toBe(200)
    expect(await heard()).toEqual([])
  })

  test('a no: whoever asked, and whoever had approved it', async () => {
    const first = await asked()
    expect((await say(first.id, first.release, 'refuse', A.owner)).status).toBe(200)
    expect(await heard()).toEqual(['editor: refused'])
    const second = await asked()
    await r.approve(second.id, second.release, bea)
    await heard()
    expect((await say(second.id, second.release, 'refuse', A.owner)).status).toBe(200)
    expect(await heard()).toEqual(['bea: refused', 'editor: refused'])
  })

  test('a step that is refused, a second one and a request that is withdrawn tell nobody', async () => {
    const { id, release } = await asked()
    const report = (await r.get(id, release)).report!.id
    expect((await say(id, release, 'approve', A.editor, { report })).status).toBe(403)
    expect((await say(id, release, 'refuse', A.viewer)).status).toBe(403)
    expect((await say(id, release, 'approve', A.owner, { report: Bun.randomUUIDv7() })).status).toBe(409)
    expect(await heard()).toEqual([])
    const both = await Promise.all([A.owner, A.admin].map((who) => say(id, release, 'approve', who, { report })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(await heard()).toEqual(['editor: approved'])
    expect((await say(id, release, 'withdraw', A.editor)).status).toBe(200)
    expect((await say(id, release, 'withdraw', A.editor)).status).toBe(200)
    expect(await heard()).toEqual([])
  })
})

describe('who is not there', () => {
  test('somebody who has left hears nothing, and the step works', async () => {
    const cem = await r.m.w.signIn(`cem-${Date.now().toString(36)}@a.test`)
    await addMember(r.m.w, r.m.c.orgA.id, cem, 'editor')
    const id = await r.ready(named())
    const { id: release } = await r.ask(id, {}, cem)
    await heard()
    expect((await r.m.w.call(A.owner, 'DELETE', `/api/v1/orgs/${r.m.c.orgA.id}/members/${cem.userId}`)).status).toBe(204)
    await r.m.w.t.admin`delete from email_outbox`
    await r.m.w.t.admin`delete from notifications`
    await r.approve(id, release)
    expect(await heard()).toEqual([])
  })

  test('nobody of another organisation, and nobody in a personal space', async () => {
    const id = await r.ready(named())
    await r.ask(id)
    expect((await notices()).every(({ org_id, user_id }) => org_id === r.m.c.orgA.id && names.has(user_id))).toBe(true)
    await heard()
    const ada = await r.m.w.signIn(`ada-${Date.now().toString(36)}@alone.test`)
    const base = `/api/v1/orgs/${(await r.m.w.call(ada, 'POST', '/api/v1/me/personal-space')).body.org.id as string}/studio`
    const own = StudioProject.parse((await r.m.w.call(ada, 'POST', `${base}/projects`, { title: 'Mine', files: REFUND })).body).id
    const key = (await r.m.w.call(ada, 'POST', `${base}/signing/key`, { heldBy: 'studio', name: 'Ada', instead: null })).body.key
    const release = (await r.m.w.call(ada, 'POST', `${base}/projects/${own}/releases`, { version: 1, words: 'Alone.', forTests: true })).body
    expect((await r.m.w.call(ada, 'POST', `${base}/projects/${own}/releases/${release.id}/sign`, { keyId: key.id })).status).toBe(200)
    expect(await heard()).toEqual([])
  })

  test('somebody who switched it off, in the app or by email', async () => {
    const set = (who: Person, channel: 'in_app' | 'email', enabled: boolean) =>
      r.m.w.call(who, 'PUT', '/api/v1/me/notification-preferences', { items: [{ type: 'studio.release.waits', channel, enabled, orgId: null }] })
    expect((await set(A.owner, 'email', false)).status).toBe(200)
    expect((await set(bea, 'in_app', false)).status).toBe(200)
    const id = await r.ready(named())
    await r.ask(id)
    expect((await notices()).map(({ user_id }) => whoIs(user_id)).sort()).toEqual(['admin', 'owner'])
    expect((await emails()).map(({ user_id }) => whoIs(user_id)).sort()).toEqual(['admin', 'bea'])
    for (const [who, channel] of [[A.owner, 'email'], [bea, 'in_app']] as const) expect((await set(who, channel, true)).status).toBe(200)
  })
})
