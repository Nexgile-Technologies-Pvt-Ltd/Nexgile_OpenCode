/**
 * ORG-1 on PostgreSQL through platform-api: the places that show something of a project of Studio without being its page. Each is asked by
 * somebody who sees the project, and by an Admin to whom it is shut: the start page, notifications and emails, what a new member sees first,
 * the app store, the numbers of a package, Git folders, Runtimes, shared texts, the two exports, and what stays of a project that is gone.
 * every-route.integration.ts has the routes of Studio itself. Run by `bun run test:platform studio/access` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { InvitationStarts, OrgHomeResponse, StudioProjectAccess, StudioRuntime, StudioRuntimeMade, StudioRuntimeNumbers, type StudioProjectRight } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, REAL_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { tablesPart } from '../../../privacy/export-tables.ts'
import type { ExportPartContext } from '../../../privacy/export-job.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { purgeDeletedProjects } from '../../projects/jobs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { HEAD, releasesWorld, type ReleasesWorld } from '../../releases/__tests__/releases-world.ts'

setDefaultTimeout(120_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
/** Admins: Bea has a right on the projects of these tests, Carl has none. */
let [bea, carl] = [] as Person[]
let org = ''

beforeAll(async () => {
  r = await releasesWorld('places')
  ;({ A } = r.m.c.members)
  org = r.m.c.orgA.id
  ;[bea, carl] = await Promise.all(['bea', 'carl'].map(async (name) => {
    const person = await r.m.w.signIn(`${name}-${Date.now().toString(36)}@a.test`)
    await addMember(r.m.w, org, person, 'admin')
    return person
  })) as [Person, Person]
  await r.haveKey()
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})
beforeEach(() => {
  r.m.w.clock.now += 61_000
})

const call = (who: Person, method: string, rest: string, body?: unknown) => r.m.w.call(who, method, `/api/v1/orgs/${org}${rest}`, body)
async function ok(who: Person, method: string, rest: string, body?: unknown): Promise<any> {
  const answer = await call(who, method, rest, body)
  if (answer.status >= 300) throw new Error(`${method} ${rest} answered ${answer.status} ${answer.text.slice(0, 500)}`)
  return answer.body
}
const access = (id: string, rest = '') => `/studio/projects/${id}/access${rest}`
const give = (id: string, who: Person, may: StudioProjectRight) => ok(A.editor, 'POST', access(id, '/people'), { kind: 'person', id: who.userId, may })
/** Only its maker, the editor, and Bea see it: she may do what \`may\` says. */
async function shut(id: string, may: StudioProjectRight = 'release'): Promise<void> {
  await ok(A.editor, 'PUT', access(id), { access: 'people', was: 'everyone' })
  await give(id, bea, may)
}
const takeAway = async (id: string, who: Person) => {
  const { entries } = StudioProjectAccess.parse(await ok(A.editor, 'GET', access(id)))
  await ok(A.editor, 'DELETE', access(id, `/people/${entries.find((entry) => entry.who.id === who.userId)!.id}`))
}
let packages = 0
const files = (name = `secret-${++packages}`) => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: ${name}`) } : file))
const titled = (id: string, title: string) => ok(A.editor, 'PATCH', `/studio/projects/${id}`, { title })

describe('a release that waits', () => {
  test('only who may approve it there hears of it and finds it on the start page; a right that is taken away takes the notice too', async () => {
    const { admin } = r.m.w.t
    const id = await r.ready(files())
    await titled(id, 'Zebra salaries')
    await shut(id)
    await admin`delete from email_outbox`
    await admin`delete from notifications`
    const release = await r.ask(id)
    const told = async (table: 'notifications' | 'email_outbox') => ((table === 'notifications' ? await admin`select user_id as id from notifications where type = 'studio.release.waits'` : await admin`select user_id as id from email_outbox where template = 'studio.release.waits'`) as Array<{ id: string }>).map((row) => row.id)
    expect([await told('notifications'), await told('email_outbox')]).toEqual([[bea.userId], [bea.userId]])
    const inbox = async (who: Person) => {
      const list = await r.m.w.call(who, 'GET', '/api/v1/me/notifications')
      return { shows: list.text.includes('Zebra'), unread: (await r.m.w.call(who, 'GET', '/api/v1/me/notifications/unread-count')).body }
    }
    const home = async (who: Person) => OrgHomeResponse.parse(await ok(who, 'GET', '/home'))
    const waits = async (who: Person) => (await home(who)).waiting.filter((one) => one.kind === 'release')
    expect(await waits(bea)).toMatchObject([{ kind: 'release', step: 'approve', studioProjectId: id, releaseId: release.id }])
    const before = await inbox(bea)
    expect(before.shows).toBe(true)
    for (const who of [carl, A.owner, A.viewer]) {
      expect(await waits(who)).toEqual([])
      expect(JSON.stringify(await home(who))).not.toContain('Zebra')
      expect((await inbox(who)).shows).toBe(false)
    }
    expect((await call(carl, 'POST', `/studio/projects/${id}/releases/${release.id}/approve`, { words: 'x', report: release.id })).status).toBe(404)
    // the right goes: the old notice and its link lead nowhere
    await takeAway(id, bea)
    expect(await waits(bea)).toEqual([])
    const after = await inbox(bea)
    expect(after.shows).toBe(false)
    expect(after.unread).not.toEqual(before.unread)
    expect((await call(bea, 'GET', `/studio/projects/${id}/releases/${release.id}`)).status).toBe(404)
  })

  test('somebody who may only look or change does not approve, and hears of nothing', async () => {
    const id = await r.ready(files())
    await shut(id, 'change')
    await r.m.w.t.admin`delete from notifications`
    // among those who see it nobody has the right: an Admin outside does not count
    const { version } = await r.files(id, A.editor)
    const alone = await r.refused(r.call(A.editor, 'POST', id, '/releases', { version, words: 'x' }))
    expect([alone.status, alone.message]).toEqual([409, expect.stringContaining('Only some people see this project. Give somebody else the right to approve its releases')])
    await give(id, A.owner, 'release')
    const release = await r.ask(id)
    expect(((await r.m.w.t.admin`select user_id as id from notifications where type = 'studio.release.waits'`) as Array<{ id: string }>).map((row) => row.id)).toEqual([A.owner.userId])
    const details = await r.get(id, release.id, bea)
    const refused = await r.refused(r.call(bea, 'POST', id, `/releases/${release.id}/approve`, { words: 'x', report: details.report!.id }))
    expect([refused.status, refused.details]).toEqual([403, { reason: 'project_right' }])
    expect(details.mayNotReview).toBe('role')
    expect((await r.get(id, release.id, A.owner)).mayNotReview).toBeNull()
  })
})

test('the number of a package that another project has released is said, and not which project that is', async () => {
  const name = `shared-name-${++packages}`
  const secret = await r.ready(files(name))
  await titled(secret, 'Zebra bonus')
  await shut(secret)
  await r.sign(secret, (await r.approve(secret, (await r.ask(secret)).id, bea)).id, bea)
  const open = await r.approved(files(name))
  const page = await r.page(open, carl)
  const need = page.needs.find(({ code }) => code === 'number')
  expect(need).toMatchObject({ ok: false, elsewhere: { version: '1.0.0', project: null, shut: true } })
  expect(JSON.stringify(page)).not.toContain('Zebra')
  // somebody who sees both hears the name
  expect((await r.page(open, bea)).needs.find(({ code }) => code === 'number')).toMatchObject({ elsewhere: { version: '1.0.0', project: 'Zebra bonus' } })
})

test('a Runtime tells operators everything that runs in it, and everybody else what they may see', async () => {
  const name = `runs-${++packages}`
  const id = await r.ready(files(name))
  await titled(id, 'Zebra runs')
  await shut(id)
  const release = await r.sign(id, (await r.approve(id, (await r.ask(id)).id, bea)).id, bea)
  const { runtime, pairing } = StudioRuntimeMade.parse(await ok(A.owner, 'POST', '/studio/runtimes', { name: 'Plant one' }))
  const program = new MadeUpRuntime(r.m.w, r.m.w.clock)
  expect((await program.pair(pairing.code)).status).toBe(200)
  program.areas = [{ ...REAL_AREA, active: [...REAL_AREA.active, { package: name, version: '1.0.0', digest: release.digest }] }]
  await program.news()
  expect((await program.numbers({ package: name, started: 5, done: 5, costUsd: '2.5' }, { package: 'refunds', started: 3, done: 3, costUsd: '1' })).status).toBeLessThan(300)
  const seen = async (who: Person) => {
    const shown = StudioRuntime.parse(await ok(who, 'GET', `/studio/runtimes/${runtime.id}`))
    const numbers = StudioRuntimeNumbers.parse(await ok(who, 'GET', `/studio/runtimes/${runtime.id}/numbers`))
    return { active: shown.areas[0]!.active.map((one) => one.package), packages: numbers.packages.map((one) => one.package).sort(), started: numbers.days.map((day) => day.started) }
  }
  // Carl looks after the Runtimes of the organisation, and the project is shut to him
  for (const who of [A.owner, carl, A.editor]) expect(await seen(who)).toEqual({ active: ['refunds', name], packages: ['refunds', name], started: [8] })
  // nor do the sums give it away
  expect(await seen(A.viewer)).toEqual({ active: ['refunds'], packages: ['refunds'], started: [3] })
  expect((await call(A.viewer, 'GET', '/studio/runtimes')).text).not.toContain(name)
})

test('the app store: only who manages a private project puts it in, after they said that everybody may see it, and it never names the project', async () => {
  const id = await r.m.project(files())
  await titled(id, 'Zebra template')
  await shut(id, 'change')
  const body = { projectId: id, version: 1, title: 'A template', description: 'For all.', area: 'it' }
  const refused = async (who: Person, more = {}) => {
    const answer = await call(who, 'POST', '/studio/store', { ...body, ...more })
    return [answer.status, answer.body.error?.details?.reason ?? answer.body.error?.code]
  }
  expect(await refused(carl)).toEqual([404, 'not_found'])
  expect(await refused(bea, { ofPrivate: true })).toEqual([403, 'project_right'])
  expect(await refused(A.editor)).toEqual([409, 'private_project'])
  const put = await ok(A.editor, 'POST', '/studio/store', { ...body, ofPrivate: true })
  const entry = (put.entry ?? put) as { id: string }
  await ok(carl, 'POST', `/studio/store/${entry.id}/versions/1/decide`, { decision: 'approve' })
  for (const who of [carl, A.viewer]) {
    const list = await call(who, 'GET', '/studio/store')
    expect(list.text).toContain('A template')
    for (const secret of [id, 'Zebra']) expect(list.text).not.toContain(secret)
  }
  expect(StudioProjectAccess.parse(await ok(A.editor, 'GET', access(id))).elsewhere).toEqual({ repository: null, store: true })
})

test('what a new member sees first: whoever invites chooses among the agents that they see, and the new member finds only what they see', async () => {
  const id = await r.m.project(files())
  await titled(id, 'Zebra start')
  const starts = async (who: Person) => InvitationStarts.parse(await ok(who, 'GET', '/invitations/starts'))
  expect(JSON.stringify(await starts(carl))).toContain('Zebra start')
  await shut(id, 'manage')
  expect(JSON.stringify(await starts(carl))).not.toContain('Zebra')
  expect(JSON.stringify(await starts(bea))).toContain('Zebra start')
})

test('a shared text and a skill say in how many projects they are, and name those that the person sees', async () => {
  const id = await r.m.project(files())
  await titled(id, 'Zebra text')
  const text = await ok(A.editor, 'POST', '/studio/texts', { title: 'How we write', description: 'When you write to a customer.', body: 'Be brief.' })
  const textId = (text.id ?? text.text.id) as string
  await ok(A.admin, 'POST', `/studio/skills/${textId}/versions/1/decide`, { decision: 'approve' })
  await ok(A.editor, 'POST', `/studio/projects/${id}/texts/take`, { textId, version: 1, base: 1 })
  await ok(A.editor, 'PATCH', `/studio/skills/${textId}`, { audience: 'projects', projects: [id] })
  await shut(id)
  for (const rest of ['texts', 'skills']) {
    for (const who of [carl, A.viewer]) expect((await call(who, 'GET', `/studio/${rest}/${textId}`)).text).not.toContain('Zebra')
    expect((await call(bea, 'GET', `/studio/${rest}/${textId}`)).text).toContain('Zebra')
  }
})

describe('exports', () => {
  test("the organisation's leaves out what is shut to the person who asked, with everything that hangs on it, and says how many projects that is", async () => {
    const id = await r.ready(files())
    await titled(id, 'Zebra export')
    await shut(id)
    const of = async (who: Person) => {
      const parts = new Map<string, string>()
      const notes: string[] = []
      const controller = new AbortController()
      await tablesPart({
        kind: 'org', orgId: org, userId: who.userId, db: r.m.w.t.db, signal: controller.signal, count: () => {}, note: (name: string, text: string) => notes.push(`${name}: ${text}`),
        archive: { addStream: async (name: string, body: ReadableStream<Uint8Array>) => { parts.set(name, await new Response(body).text()) } },
      } as unknown as ExportPartContext)
      return { all: [...parts.entries()].filter(([, text]) => text.includes(id) || text.includes('Zebra export')).map(([name]) => name), notes }
    }
    const [forBea, forCarl] = [await of(bea), await of(carl)]
    expect(forBea.all).toContain('tables/studio_projects.jsonl')
    expect(forBea.all).toContain('tables/studio_project_people.jsonl')
    expect(forBea.all.length).toBeGreaterThan(6)
    expect(forCarl.all).toEqual([])
    expect(forCarl.notes.filter((note) => note.includes('projects of Studio not included'))).toHaveLength(1)
  })

  test("a person's own keeps what they did in a project that is shut to them now, without its title", async () => {
    const id = await r.m.project(files())
    await titled(id, 'Zebra mine')
    await shut(id, 'change')
    await r.m.save(id, [{ path: 'agents/by-bea.yaml', content: 'id: by-bea\n' }], [], bea)
    const mine = async () => {
      const parts: Record<string, unknown> = {}
      await studioPersonalPart({ db: r.m.w.t.db, userId: bea.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count: () => {} } as unknown as ExportPartContext)
      return (parts['studio-versions.json'] as Array<{ projectId: string; project: string | null }>).filter((version) => version.projectId === id)
    }
    expect(await mine()).toMatchObject([{ project: 'Zebra mine' }])
    await takeAway(id, bea)
    expect(await mine()).toMatchObject([{ project: null }])
  })
})

test('a private project that is gone for good leaves no name behind: not in notices, and its releases stay hidden', async () => {
  const id = await r.ready(files())
  await titled(id, 'Zebra gone')
  await shut(id)
  const release = await r.sign(id, (await r.approve(id, (await r.ask(id)).id, bea)).id, bea)
  await ok(bea, 'POST', `/studio/projects/${id}/releases/${release.id}/take-back`, { words: 'Not needed.' }).catch(() => null)
  await ok(A.editor, 'DELETE', `/studio/projects/${id}`)
  r.m.w.clock.now += 40 * 86_400_000
  expect((await purgeDeletedProjects(r.m.w.t.db, r.m.w.clock.now)).failed).toEqual([])
  expect(await r.m.w.t.admin`select 1 from studio_projects where id = ${id}`).toHaveLength(0)
  expect(await r.m.w.t.admin`select 1 from studio_project_people where project_id = ${id}`).toHaveLength(0)
  expect(await r.m.w.t.admin`select 1 from notifications where payload->>'projectId' = ${id}`).toHaveLength(0)
  const left = await r.m.w.t.admin`select was_private, project_id from studio_releases where id = ${release.id}`
  if (left.length > 0) expect(left[0]).toEqual({ was_private: true, project_id: null })
  const seen = await r.m.w.t.db.withOrg(org, (tx) => tx.named('test')`select 1 from studio_releases where id = ${release.id}`, { userId: carl.userId })
  expect(seen).toHaveLength(0)
})
