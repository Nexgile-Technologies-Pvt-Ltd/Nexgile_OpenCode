/**
 * ORG-1 and LIB-1 on PostgreSQL through platform-api: the list of all agents leaves out the agents of a project that is shut to whoever asks,
 * with everything that is noted about them, and nobody notes something about an agent whose project they may only look at. Somebody who
 * answered for such agents and leaves is taken out of all of them, and hears nobody of an agent that they do not see.
 * Run by `bun run test:platform studio/access` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioProjectRight } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { registerStudioRegistryLeavers } from '../../registry/leavers.ts'
import { agent, names, refOf, registryWorld, type RegistryWorld } from '../../registry/__tests__/registry-world.ts'

setDefaultTimeout(120_000)

let r: RegistryWorld
let forget = () => {}
beforeAll(async () => {
  r = await registryWorld('agents-list')
  forget = registerStudioRegistryLeavers({ notifier: r.w.deps.notifier, enabled: () => true })
})
beforeEach(async () => {
  await r.empty()
  await r.w.t.admin`delete from notifications`
})
afterAll(async () => {
  forget()
  await r?.w.close()
})

const ask = (who: Person, method: string, id: string, rest = '', body?: unknown) => r.w.call(who, method, `/api/v1/orgs/${r.A}/studio/projects/${id}/access${rest}`, body)
/** Only its maker, the editor, and these see it from then on. */
async function shut(id: string, people: ReadonlyArray<readonly [Person, StudioProjectRight]> = []): Promise<void> {
  expect((await ask(r.editor, 'PUT', id, '', { access: 'people', was: 'everyone' })).status).toBe(200)
  for (const [{ userId }, may] of people) expect((await ask(r.editor, 'POST', id, '/people', { kind: 'person', id: userId, may })).status).toBe(200)
}

test('the agents of a project that is shut to somebody are in no line, number, choice, page or file, and nobody notes anything about them unseen', async () => {
  const [open, payroll] = [await r.project('Refunds', [agent('a', 'Clerk')]), await r.project('Payroll', [agent('b', 'Paymaster')])]
  const folder = await r.folder('Money')
  await r.note(['Clerk', 'Paymaster'], { folder, addTags: ['EU only'] })
  await r.note(['Paymaster'], { addTags: ['Salaries'], owner: { kind: 'role', name: 'Head of payroll' } })
  const paymaster = refOf(await r.one('Paymaster'))
  await shut(payroll, [[r.admin, 'look']])

  // the owner of the organisation is nobody in this project
  for (const who of [r.owner, r.viewer]) {
    const list = await r.list({}, who)
    expect([names(list), list.total, list.all, list.named.nobody]).toEqual([['Clerk'], 1, 1, 1])
    expect(list.choices).toMatchObject({ folders: [{ name: 'Money', count: 1 }], tags: [{ tag: 'EU only', count: 1 }], owners: [], projects: [{ id: open, count: 1 }], inAnyFolder: 1 })
    expect(await r.list({ search: 'Paymaster' }, who)).toMatchObject({ total: 0 })
    expect((await r.call(who, 'GET', '/csv')).text).not.toMatch(/Paymaster|Payroll|Salaries/)
    const [page, none] = [await r.call(who, 'GET', `/agents/${payroll}/b`), await r.call(who, 'GET', `/agents/${Bun.randomUUIDv7()}/b`)]
    expect([page.status, page.body.error.message]).toEqual([404, none.body.error.message])
  }
  const unseen = await r.call(r.owner, 'POST', '/notes', { agents: [paymaster], addTags: ['Mine'] })
  const never = await r.call(r.owner, 'POST', '/notes', { agents: [{ ...paymaster, projectId: Bun.randomUUIDv7() }], addTags: ['Mine'] })
  expect([unseen.status, unseen.body.error.message, unseen.body.error.details]).toEqual([404, never.body.error.message, never.body.error.details])

  // a tag that stands only there is not spelled as it is there: that would tell of it
  expect((await r.call(r.owner, 'POST', '/notes', { agents: [refOf((await r.list({ search: 'Clerk' })).items[0]!)], addTags: ['SALARIES'] })).status).toBe(200)
  expect((await r.list({}, r.owner)).items[0]!.tags).toEqual(['EU only', 'SALARIES'])
  await r.note(['Clerk'], { takeTags: ['SALARIES'] })

  // whoever may look sees it, and changes nothing, also not beside an agent that they may change
  const looks = await r.list({}, r.admin)
  expect(looks.items.map((item) => [names({ ...looks, items: [item] })[0], item.onlyLooks])).toEqual([['Clerk', false], ['Paymaster', true]])
  expect((await r.call(r.admin, 'GET', `/agents/${payroll}/b`)).body.item.onlyLooks).toBe(true)
  expect((await r.list({}, r.editor)).items.map(({ onlyLooks }) => onlyLooks)).toEqual([false, false])
  const clerk = refOf((await r.list({ search: 'Clerk' })).items[0]!)
  for (const agents of [[paymaster], [clerk, paymaster]]) {
    const refused = await r.call(r.admin, 'POST', '/notes', { agents, addTags: ['Mine'] })
    expect([refused.status, refused.body.error.details]).toEqual([403, { reason: 'project_right' }])
  }
  expect((await r.list({}, r.editor)).items.map(({ tags }) => tags)).toEqual([['EU only'], ['EU only', 'Salaries']])
  expect((await r.call(r.editor, 'POST', '/notes', { agents: [paymaster], addTags: ['Ours'] })).status).toBe(200)
})

test('the numbers of a package stay with the project that released it last, also for somebody who does not see that project', async () => {
  const [open, payroll] = [await r.project('Refunds', [agent('a', 'Clerk')]), await r.project('Payroll', [agent('a', 'Clerk')])]
  const [first, second] = [await r.release(open, '1.0.0', { package: 'both' }), await r.release(payroll, '1.1.0', { package: 'both' })]
  const runtime = await r.runtime('At home', [{ id: 'work', active: [] }])
  await r.tell(runtime, [{ area: 'work', package: 'both', agent: 'a', runs: 7 }])
  expect([first.package, second.package]).toEqual(['both', 'both'])
  await shut(payroll)
  expect((await r.list({}, r.editor)).items.map(({ use }) => use?.runs ?? null).toSorted()).toEqual([7, null])
  expect((await r.list({}, r.viewer)).items.map(({ use }) => use)).toEqual([null])
})

test('somebody who answered for agents leaves: nobody answers for any of them, and each hears of those that they see', async () => {
  const [, payroll] = [await r.project('Refunds', [agent('a', 'Clerk')]), await r.project('Payroll', [agent('b', 'Paymaster'), agent('c', 'Checker')])]
  const leaver = await r.w.signIn(uniqueEmail('leaver'))
  await addMember(r.w, r.A, leaver, 'editor')
  await r.note(['Clerk', 'Paymaster', 'Checker'], { owner: { kind: 'person', id: leaver.userId } })
  await shut(payroll, [[r.admin, 'look']])
  expect((await r.w.call(r.owner, 'DELETE', `/api/v1/orgs/${r.A}/members/${leaver.userId}`)).status).toBe(204)

  expect((await r.list({}, r.editor)).items.map(({ owner }) => owner)).toEqual([null, null, null])
  const told = (await r.w.t.admin`select user_id::text as who, (payload->>'count')::int as count from notifications where type = 'studio.agents.nobody'`) as Array<{ who: string; count: number }>
  // the editor manages the project of two of them, the admin sees it, and to the owner it is shut
  expect(Object.fromEntries(told.map(({ who, count }) => [who, count]))).toEqual({ [r.owner.userId]: 1, [r.admin.userId]: 3, [r.editor.userId]: 2 })
  expect((await r.audits('studio.registry.owner_left')).at(-1)).toMatchObject({ details: { agents: 3 } })
})
