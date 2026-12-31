/**
 * The way from the models of a Runtime to a chat in Studio (MDL-4) on PostgreSQL through platform-api: which project it is, and that everything that this person
 * does not see is the same 404. Run by `bun run test:platform studio/tries/__tests__/try-place`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioProject, StudioRuntimeMade, StudioTryPlace, type StudioFileInput } from '@nexgile/platform-client'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'

setDefaultTimeout(120_000)
const FLAGS = ['studio.gaps.cht', 'studio.gaps.mdl']
/** What the page needs to which the low marks of a round of judging lead (EVA-4). */
const IMPROVES = 'studio.gaps.qua'
const packageFile = (name: string): StudioFileInput => ({ path: 'agent-package.yaml', content: `name: ${name}\nversion: 1.0.0\ntitle: Invoices\n` })

let s: AccessWorld
let [eddie, victor, grace] = [] as unknown as [Person, Person, Person]
let runtime = ''

async function flag(key: string, on: boolean): Promise<void> {
  await s.w.t.admin`delete from feature_flags where key = ${key}`
  await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
  await s.w.deps.flags.refresh()
}
async function newRuntime(orgId: string, who: Person, from: string): Promise<string> {
  const { pairing } = StudioRuntimeMade.parse((await s.w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/runtimes`, { name: `Plant ${from}` })).body)
  const made = new MadeUpRuntime(s.w, s.w.clock)
  expect((await made.pair(pairing.code, {}, from)).status).toBe(200)
  return made.id
}
const ask = (who: Person | null, query: Record<string, string>, method = 'GET') => s.w.call(who, method, `/api/v1/me/studio/try-place?${new URLSearchParams(query).toString()}`)
const find = async (who: Person, name: string, of = runtime) => {
  const answer = await ask(who, { runtime: of, package: name })
  return answer.status === 200 ? StudioTryPlace.parse(answer.body).projectId : answer.status
}
const project = async (title: string, name: string, orgId = s.A, who = eddie) => StudioProject.parse((await s.w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/projects`, { title, files: [packageFile(name)] })).body).id

beforeAll(async () => {
  s = await accessWorld('try-place')
  ;[eddie, victor, grace] = [s.c.members.A.editor, s.c.members.A.viewer, s.c.members.B.owner]
  for (const key of FLAGS) await flag(key, true)
  runtime = await newRuntime(s.A, s.c.members.A.admin, '10.8.0.1')
}, 180_000)
beforeEach(() => {
  s.w.clock.now += 61_000
})
afterAll(() => s?.close(), 60_000)

test('the project that has the package, for everybody who sees it, with the name of the organisation in addresses', async () => {
  const id = await project('Invoices', 'invoice-desk')
  await project('Something else', 'invoice-desk-2')
  for (const who of [s.c.members.A.owner, s.c.members.A.admin, eddie, victor]) {
    const answer = await ask(who, { runtime, package: 'invoice-desk' })
    expect([answer.status, answer.body]).toEqual([200, { orgSlug: s.c.orgA.slug, projectId: id }])
  }
  expect(await find(eddie, 'invoice')).toBe(404)
  // CTL-4: from an address that the organisation did not list; somebody else still hears that there is nothing
  await onlyFromOffice(s.w, s.A, 'on', [s.w])
  try {
    const from = async (ip: string, who: Person) => {
      const { status, body } = await s.w.call(who, 'GET', `/api/v1/me/studio/try-place?${new URLSearchParams({ runtime, package: 'invoice-desk' }).toString()}`, undefined, { 'x-test-ip': ip })
      return [status, body.error?.code ?? null]
    }
    expect([await from(HOME, eddie), await from(OFFICE, eddie), await from(HOME, grace)]).toEqual([[403, 'address_refused'], [200, null], [404, 'not_found']])
  } finally {
    await onlyFromOffice(s.w, s.A, null, [s.w])
  }
  await s.ok(eddie, 'DELETE', `/projects/${id}`)
  expect(await find(eddie, 'invoice-desk')).toBe(404)
})

test('somebody else, a project that is shut, a Runtime that was removed and a made-up one are the same 404, and say nothing of it', async () => {
  const id = await project('Salaries', 'salaries')
  const never = await ask(grace, { runtime: Bun.randomUUIDv7(), package: 'never-was-there' })
  expect([never.status, never.body.error.code]).toEqual([404, 'not_found'])
  const same = async (who: Person, name: string, of = runtime) => {
    const { status, body, text } = await ask(who, { runtime: of, package: name })
    expect([status, body.error.message, text.toLowerCase().includes('salaries'), text.includes(id)]).toEqual([404, never.body.error.message, false, false])
  }
  await same(grace, 'salaries')
  // the same package in the other organisation is found with a Runtime of that organisation alone
  const theirs = await project('Theirs', 'salaries', s.B, s.c.members.B.editor)
  const other = await newRuntime(s.B, s.c.members.B.admin, '10.8.0.2')
  expect(await find(grace, 'salaries', other)).toBe(theirs)
  await same(grace, 'salaries')
  await same(eddie, 'salaries', other)

  // whoever is let in still finds it, Owners do not
  await s.shut(id, [[victor, 'look']])
  expect(await find(victor, 'salaries')).toBe(id)
  await same(s.c.members.A.owner, 'salaries')
  // and whoever sees another one with this package comes to that one
  const open = await project('Salaries, a copy', 'salaries')
  expect(await find(s.c.members.A.owner, 'salaries')).toBe(open)
})

test('somebody of two organisations comes to the one that has the Runtime', async () => {
  const both = await s.member('both', 'viewer')
  await addMember(s.w, s.B, both, 'viewer')
  const [here, there] = [await project('Here', 'post-room'), await project('There', 'post-room', s.B, s.c.members.B.editor)]
  const other = await newRuntime(s.B, s.c.members.B.admin, '10.8.0.3')
  expect(StudioTryPlace.parse((await ask(both, { runtime, package: 'post-room' })).body)).toEqual({ orgSlug: s.c.orgA.slug, projectId: here })
  expect(StudioTryPlace.parse((await ask(both, { runtime: other, package: 'post-room' })).body)).toEqual({ orgSlug: s.c.orgB.slug, projectId: there })
  // an organisation that is being deleted, or that is not allowed to work now, is not there
  await s.w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'a test', suspended_by = 'test' where id = ${s.B}`
  expect(await find(both, 'post-room', other)).toBe(404)
  await s.w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${s.B}`
})

test('without a sign-in, with a wrong question, and while one of the parts is off', async () => {
  const id = await project('Post', 'letters')
  expect((await ask(null, { runtime, package: 'letters' })).status).toBe(401)
  for (const [query, field] of [
    [{}, 'runtime'], [{ runtime }, 'package'], [{ package: 'letters' }, 'runtime'], [{ runtime: 'one', package: 'letters' }, 'runtime'],
    [{ runtime, package: 'Letters' }, 'package'], [{ runtime, package: `letters"?|.*` }, 'package'], [{ runtime, package: 'a'.repeat(101) }, 'package'], [{ runtime, package: 'letters', area: 'finance' }, 'area'], [{ runtime, package: 'letters', for: 'delete' }, 'for'],
  ] as Array<[Record<string, string>, string]>) {
    const answer = await ask(eddie, query)
    expect([answer.status, JSON.stringify(answer.body.error)]).toEqual([400, expect.stringContaining(field)])
  }
  expect([404, 405]).toContain((await ask(eddie, { runtime, package: 'letters' }, 'POST')).status)
  for (const key of FLAGS) {
    await flag(key, false)
    expect([key, await find(eddie, 'letters')]).toEqual([key, 404])
    await flag(key, true)
  }
  expect(await find(eddie, 'letters')).toBe(id)
})

test('the way to the improvement of an agent (EVA-4) asks for its own part and for no other, and says as little to a stranger', async () => {
  const id = await project('Refunds', 'refund-desk')
  const improves = async (who: Person, name = 'refund-desk') => {
    const { status, body } = await ask(who, { runtime, package: name, for: 'improve' })
    return status === 200 ? StudioTryPlace.parse(body) : [status, body.error.code]
  }
  await flag(IMPROVES, false)
  expect(await improves(eddie)).toEqual([404, 'not_found'])
  await flag(IMPROVES, true)
  for (const key of FLAGS) await flag(key, false)
  for (const who of [eddie, victor]) expect(await improves(who)).toEqual({ orgSlug: s.c.orgA.slug, projectId: id })
  expect(await improves(grace)).toEqual([404, 'not_found'])
  expect(await improves(eddie, 'refund')).toEqual([404, 'not_found'])
  // the way to a conversation needs the other parts
  expect(await find(eddie, 'refund-desk')).toBe(404)
  await flag(IMPROVES, false)
  for (const key of FLAGS) await flag(key, true)
  expect(await improves(eddie)).toEqual([404, 'not_found'])
  expect(await find(eddie, 'refund-desk')).toBe(id)
})
