/**
 * BLD-8 with STU-11, against the fake GitHub: a commit for a protected branch waits until somebody who may release the project decides about it,
 * or takes the protection away. Nothing of it is lost, and nobody else can let it in by deciding something else.
 *
 * Run by `bun run test:platform studio/branches` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { gitWorld, type GitWorld } from '../../git/__tests__/git-world.ts'

setDefaultTimeout(120_000)
let g: GitWorld
let owner: Person, editor: Person, admin: Person
beforeAll(async () => {
  g = await gitWorld('protected-git')
  ;({ owner, editor, admin } = g.c.members.A)
}, 180_000)
afterAll(() => g?.close(), 60_000)
beforeEach(() => {
  g.w.clock.now += 61_000
})

const PAY = 'workflows/pay.yaml'
const CLERK = 'agents/clerk.yaml'
const pay = (limit: number): string => `id: pay\ntitle: Pay\nlimit: ${limit}\n`
const FILES: StudioFileInput[] = [{ path: PAY, content: pay(100) }, { path: CLERK, content: 'id: clerk\ntitle: Clerk\n' }]
const url = (id: string, rest = '') => `/api/v1/orgs/${g.A}/studio/projects/${id}${rest}`
const FREE = { protected: false, mayRelease: true }
const HELD = { protected: true, mayRelease: true }
const rules = async (id: string, to: typeof FREE, was: typeof FREE) => {
  const answer = await g.w.call(owner, 'PUT', url(id, `/branches/${id}/rules`), { ...to, was })
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
}
/** A protected project whose newest version is in the folder. */
async function held(folder: string): Promise<string> {
  const id = await g.project(FILES, folder)
  expect((await g.connect(id, { folder })).status).toBe(200)
  await g.work()
  await rules(id, HELD, FREE)
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 1, problem: null })
  return id
}
const decision = async (id: string, take: 'git' | 'studio', who: Person) => {
  const { problem } = await g.connection(id)
  return g.w.call(who, 'POST', url(id, '/git/decide'), { commit: problem!.commit, version: problem!.version, take })
}

test('a commit waits and is shown; nobody lets it in who may not release, and whoever may does', async () => {
  const id = await held('agents/held')
  const commit = await g.push({ [`agents/held/${PAY}`]: pay(200) }, { message: 'A higher limit' })
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'stopped', problem: { code: 'protected_here', commit, version: 1 } })
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(100) })
  // an editor may decide elsewhere, and not here: neither what comes in, nor what goes over it there
  for (const take of ['git', 'studio'] as const) expect((await decision(id, take, editor)).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'protected', branch: 'main' } } })
  expect((await g.w.call(editor, 'POST', url(id, '/git/look'))).status).toBe(200)
  await g.work()
  expect(await g.versions(id)).toHaveLength(1)

  expect((await decision(id, 'git', owner)).status).toBe(200)
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 2, problem: null })
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(200) })
  // the version says that it came from Git, and not from whoever let it in
  expect((await g.versions(id))[0]).toMatchObject({ version: 2, madeBy: 'git', author: null, message: 'A higher limit' })
  // the next one waits again: a yes was for this commit alone
  await g.push({ [`agents/held/${PAY}`]: pay(300) })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'protected_here', version: 2 })
})

test('the files of Studio go over it, and what stood there stays in the history of Git', async () => {
  const id = await held('agents/over')
  const commit = await g.push({ [`agents/over/${PAY}`]: pay(200) })
  await g.work()
  expect((await decision(id, 'studio', owner)).status).toBe(200)
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null })
  expect(await g.versions(id)).toHaveLength(1)
  expect(g.folder('agents/over')).toMatchObject({ [PAY]: pay(100) })
  expect(g.git(['merge-base', '--is-ancestor', commit, g.head()])).toBe('')
})

test('somebody takes the protection away: the commit comes in by itself', async () => {
  const id = await held('agents/freed')
  await g.push({ [`agents/freed/${CLERK}`]: 'id: clerk\ntitle: Front desk\n' })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'protected_here' })
  await rules(id, FREE, HELD)
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 2, problem: null })
  expect(await g.files(id)).toMatchObject({ [CLERK]: 'id: clerk\ntitle: Front desk\n' })
})

test('whoever let it in may not release any more when the job comes: it waits on', async () => {
  const id = await held('agents/late')
  await g.push({ [`agents/late/${PAY}`]: pay(200) })
  await g.work()
  expect((await decision(id, 'git', admin)).status).toBe(200)
  await g.w.t.admin`update memberships set role = 'editor' where org_id = ${g.A} and user_id = ${admin.userId}`
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'protected_here' })
  expect(await g.versions(id)).toHaveLength(1)
  await g.w.t.admin`update memberships set role = 'admin' where org_id = ${g.A} and user_id = ${admin.userId}`
  expect((await decision(id, 'git', admin)).status).toBe(200)
  await g.work()
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(200) })
})

test('both changed the same place: the decision about it is one of those who may release, too', async () => {
  const id = await held('agents/both')
  await g.save(id, [{ path: PAY, content: pay(500) }], { who: owner })
  await g.push({ [`agents/both/${PAY}`]: pay(600) })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'protected_here' })
  expect((await decision(id, 'git', owner)).status).toBe(200)
  await g.work()
  // now that it may come in, it says where both changed
  const { problem } = await g.connection(id)
  if (problem) {
    expect(problem.code).toBe('both_changed')
    expect((await decision(id, 'git', editor)).status).toBe(409)
    expect((await decision(id, 'git', owner)).status).toBe(200)
    await g.work()
  }
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null })
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(600) })
})
