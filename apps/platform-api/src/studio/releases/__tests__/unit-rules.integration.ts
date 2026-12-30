/**
 * ORG-3 on PostgreSQL through platform-api: what the rules of a unit do to the releases of its projects. A rule can want somebody of the unit to
 * approve, and can forbid a ready connection. Run by `bun run test:platform studio/releases` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput, StudioUnitRuleSet } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { HEAD, releasesWorld, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(120_000)

const NOTHING: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
/** Europe with Finance below it. The editor changes things there; Erik, a Studio approver, has a place in Finance. */
let [europe, finance] = ['', '']
let erik: Person
const base = () => `/api/v1/orgs/${r.m.c.orgA.id}/studio`
async function ok<T = { id: string }>(who: Person, method: string, path: string, body?: unknown): Promise<T> {
  const answer = await r.m.w.call(who, method, `${base()}${path}`, body)
  expect([answer.status < 300, answer.text.slice(0, 500)]).toEqual([true, expect.any(String)])
  return answer.body as T
}
const numbers = new Map<string, number>()
/** Writes what Europe is given, or what holds for everybody. */
async function rules(place: string, said: Partial<StudioUnitRuleSet>): Promise<void> {
  await ok(A.owner, 'PUT', `/units/${place}/rules`, { rules: { ...NOTHING, ...said }, was: numbers.get(place) ?? 0 })
  numbers.set(place, (numbers.get(place) ?? 0) + 1)
}
beforeAll(async () => {
  r = await releasesWorld('unit-rules')
  ;({ A } = r.m.c.members)
  erik = await r.m.w.signIn(`erik-${crypto.randomUUID().slice(0, 8)}@a.test`)
  await r.m.w.t.admin`insert into memberships (org_id, user_id, role, studio_approver) values (${r.m.c.orgA.id}, ${erik.userId}, 'editor', true)`
  europe = (await ok<{ unit: { id: string } }>(A.owner, 'POST', '/units', { name: 'Europe', parentId: null })).unit.id
  finance = (await ok<{ unit: { id: string } }>(A.owner, 'POST', '/units', { name: 'Finance', parentId: europe })).unit.id
  await ok(A.owner, 'POST', `/units/${europe}/people`, { kind: 'person', id: A.editor.userId, may: 'change' })
  await ok(A.owner, 'POST', `/units/${europe}/people`, { kind: 'person', id: A.viewer.userId, may: 'look' })
  await ok(A.owner, 'POST', `/units/${finance}/people`, { kind: 'person', id: erik.userId, may: 'release' })
  await r.haveKey()
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

let names = 0
const named = (more: StudioFileInput[] = []): StudioFileInput[] => [...REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: of-unit-${++names}`) } : file)), ...more]
/** A project that only misses the request, in this unit. */
async function readyIn(unitId: string | null, files = named()): Promise<string> {
  const id = await r.ready(files)
  const { unit } = await ok<{ unit?: { id: string } }>(A.owner, 'GET', `/projects/${id}`)
  if ((unit?.id ?? null) !== unitId) await ok(A.owner, 'PUT', `/projects/${id}/unit`, { unitId, was: unit?.id ?? null })
  return id
}
const approve = async (who: Person, id: string, release: string) => {
  const { report } = await r.get(id, release, A.owner)
  return r.refused(r.call(who, 'POST', id, `/releases/${release}/approve`, { words: 'I read every change and the tests.', report: report!.id }))
}

describe('somebody of the unit approves', () => {
  test('without the rule an Admin approves, with it only somebody who has a place in the unit', async () => {
    const id = await readyIn(finance)
    expect((await r.page(id)).approvers.map(({ person }) => person.id).sort()).toEqual([A.owner.userId, A.admin.userId, erik.userId].sort())
    expect((await r.page(id)).needs.find(({ code }) => code === 'second_person')).toMatchObject({ ok: true, people: 3 })
    const release = await r.ask(id)
    await rules(europe, { approverOfUnit: true })
    try {
      const page = await r.page(id)
      expect(page.approvers.map(({ person }) => person.id)).toEqual([erik.userId])
      expect(page.needs.find(({ code }) => code === 'second_person')).toEqual({ code: 'second_person', ok: true, message: '', people: 1, of: 'Europe' })
      expect(page.may.allow).toBe(false)
      expect((await r.get(id, release.id, A.admin)).mayNotReview).toBe('other_unit')
      for (const who of [A.admin, A.owner]) {
        expect(await approve(await r.fresh(who), id, release.id)).toMatchObject({ status: 403, code: 'forbidden', details: { reason: 'other_unit' }, message: expect.stringContaining('somebody of "Europe"') })
      }
      expect((await r.get(id, release.id, erik)).mayNotReview).toBeNull()
      // nobody gives an exception from the tests either who could not approve
      expect(await r.refused(r.call(await r.fresh(A.admin), 'POST', id, `/test-reports/${page.report!.id}/allow`, { rule: 'must_pass', words: 'It is fine.', until: new Date(r.m.w.clock.now + 86_400_000).toISOString().slice(0, 10) }))).toMatchObject({ status: expect.any(Number) })
      expect(await r.approve(id, release.id, await r.fresh(erik))).toMatchObject({ state: 'approved' })
      // the signature is for Owners and Admins, wherever they have a place
      expect(await r.sign(id, release.id, await r.fresh(A.owner))).toMatchObject({ state: 'published' })
    } finally {
      await rules(europe, {})
    }
  })

  test('nobody of the unit can: the request says so, and the same project outside the unit can be released', async () => {
    await rules(europe, { approverOfUnit: true })
    try {
      // Erik has the right in Finance alone, not in Europe itself
      const id = await readyIn(europe)
      const page = await r.page(id)
      expect(page.needs.find(({ code }) => code === 'second_person')).toMatchObject({ ok: false, people: 0, of: 'Europe', message: expect.stringContaining('a rule wants somebody of "Europe"') })
      const { version } = await r.files(id, A.editor)
      expect(await r.conflict(r.call(A.editor, 'POST', id, '/releases', { version, words: 'Please' }))).toMatchObject({ reason: 'not_ready' })
      // whoever was asked by name has to be of the unit too
      const there = await readyIn(finance)
      const asked = await r.files(there, A.editor)
      expect(await r.refused(r.call(A.editor, 'POST', there, '/releases', { version: asked.version, words: 'Please', to: A.admin.userId }))).toMatchObject({ status: 400, details: { reason: 'cannot_approve' } })
      const outside = await readyIn(null)
      expect((await r.page(outside)).needs.find(({ code }) => code === 'second_person')).toEqual({ code: 'second_person', ok: true, message: '', people: 3 })
    } finally {
      await rules(europe, {})
    }
  })

  test('the list of what waits for a person has it only for those who may approve it', async () => {
    const id = await readyIn(finance)
    const release = await r.ask(id)
    const waits = async (who: Person) => {
      const { status, body } = await r.m.w.call(who, 'GET', `/api/v1/orgs/${r.m.c.orgA.id}/home`)
      expect(status).toBe(200)
      return JSON.stringify(body.waiting).includes(release.id)
    }
    expect([await waits(A.admin), await waits(erik)]).toEqual([true, true])
    await rules(europe, { approverOfUnit: true })
    try {
      expect([await waits(A.admin), await waits(erik)]).toEqual([false, true])
    } finally {
      await rules(europe, {})
    }
  })

  test('approved before the rule came, it can be signed: it is about what that person saw', async () => {
    const id = await readyIn(finance)
    const release = await r.ask(id)
    await r.approve(id, release.id, await r.fresh(A.admin))
    await rules(europe, { approverOfUnit: true })
    try {
      expect(await r.sign(id, release.id, await r.fresh(A.owner))).toMatchObject({ state: 'published' })
    } finally {
      await rules(europe, {})
    }
  })
})

describe('ready connections that a rule does not allow', () => {
  const TASKS = '  tasks:\n    kind: app\n    app: todoist\n    title: The tasks of the team\n    access: itself\n'
  const withTodoist = (): StudioFileInput[] => named().map((file) => (file.path === 'connections.yaml' ? { ...file, content: `${file.content.trimEnd()}\n${TASKS}` } : file))
  const need = async (id: string, forTests = false) => (await r.page(id))[forTests ? 'needsForTests' : 'needs'].find(({ code }) => code === 'connections')

  test('it is named, and stops the request, the approval and the signature, also for tests', async () => {
    const id = await readyIn(finance, withTodoist())
    expect(await need(id)).toBeUndefined()
    await rules('company', { connections: { only: ['todoist'] } })
    expect(await need(id)).toEqual({ code: 'connections', ok: true, message: '', refused: [], total: 1 })
    const release = await r.ask(id)
    await rules(europe, { connections: { not: ['todoist'] } })
    try {
      const refused = { code: 'connections' as const, ok: false, message: expect.stringContaining('do not allow the ready connection Todoist'), refused: ['Todoist'], total: 1 }
      expect([await need(id), await need(id, true)]).toEqual([refused, refused])
      expect(await approve(await r.fresh(A.admin), id, release.id)).toMatchObject({ status: 409, details: { reason: 'not_ready' } })
      const { version } = await r.files(id, A.editor)
      expect(await r.conflict(r.call(await r.fresh(A.owner), 'POST', id, '/releases', { version, words: 'A try', forTests: true }))).toMatchObject({ reason: 'not_ready', needs: [expect.objectContaining({ code: 'connections' })] })
      await rules(europe, {})
      await r.approve(id, release.id, await r.fresh(A.admin))
      await rules(europe, { connections: { only: [] } })
      expect(await r.conflict(r.call(await r.fresh(A.owner), 'POST', id, `/releases/${release.id}/sign`, { keyId: (await r.key()).key!.id }))).toMatchObject({ reason: 'not_ready' })
      // a package without ready connections has nothing to do with it
      expect(await need(await readyIn(finance))).toBeUndefined()
    } finally {
      await rules(europe, {})
      await rules('company', {})
    }
  })
})

test('with the switch off nobody could change a rule, so none stops a release: they rest until it is on again', async () => {
  const id = await readyIn(finance, named().map((file) => (file.path === 'connections.yaml' ? { ...file, content: `${file.content.trimEnd()}\n  tasks:\n    kind: app\n    app: todoist\n    title: The tasks of the team\n    access: itself\n` } : file)))
  await rules(europe, { approverOfUnit: true, connections: { not: ['todoist'] } })
  const says = async () => {
    const { needs, approvers } = await r.page(id)
    const person = needs.find((one) => one.code === 'second_person')
    return [needs.find(({ code }) => code === 'connections')?.ok, person && 'of' in person ? person.of : undefined, approvers.length]
  }
  const admin = r.m.w.t.admin
  await admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.org', ${{ enabled: false }}::jsonb, now(), 'test')`
  try {
    expect(await says()).toEqual([false, 'Europe', 1])
    await r.m.w.deps.flags.refresh()
    expect(await says()).toEqual([undefined, undefined, 3])
    const release = await r.ask(id)
    expect((await r.get(id, release.id, A.admin)).mayNotReview).toBeNull()
    await r.approve(id, release.id, await r.fresh(A.admin))
    expect(await r.sign(id, release.id, await r.fresh(A.owner))).toMatchObject({ state: 'published' })
  } finally {
    await admin`delete from feature_flags where key = 'studio.gaps.org'`
    await r.m.w.deps.flags.refresh()
  }
  expect(await says()).toEqual([false, 'Europe', 1])
  await rules(europe, {})
})
