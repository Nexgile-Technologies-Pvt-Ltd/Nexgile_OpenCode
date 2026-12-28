/**
 * ORG-4 with STU-11, against the fake GitHub: a commit that arrives while the project, or a file of it, is locked waits and is shown, and it
 * is taken as soon as somebody unlocks or the lock ends by itself. Nothing of it is lost, and nobody has to push again.
 *
 * Run by `bun run test:platform studio/locks` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioLocks, type StudioFileInput } from '@nexgile/platform-client'
import { gitWorld, type GitWorld } from '../../git/__tests__/git-world.ts'
import { SYNC_JOB } from '../../git/links.ts'

setDefaultTimeout(120_000)
const HOUR = 3_600_000
let g: GitWorld
beforeAll(async () => {
  g = await gitWorld('locked-git')
}, 180_000)
afterAll(() => g?.close(), 60_000)

const PAY = 'workflows/pay.yaml'
const CLERK = 'agents/clerk.yaml'
const pay = (limit: number): string => `id: pay\ntitle: Pay\nlimit: ${limit}\n`
const FILES: StudioFileInput[] = [{ path: PAY, content: pay(100) }, { path: CLERK, content: 'id: clerk\ntitle: Clerk\n' }]
const url = (id: string, rest = '') => `/api/v1/orgs/${g.A}/studio/projects/${id}/locks${rest}`
async function lock(id: string, body: Record<string, unknown> = {}): Promise<string> {
  const answer = await g.w.call(g.c.members.A.owner, 'POST', url(id), { reason: 'The audit of 2027', ...body })
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioLocks.parse(answer.body).open[0]!.id
}
const unlock = async (id: string, lockId: string) => expect((await g.w.call(g.c.members.A.owner, 'POST', url(id, `/${lockId}/unlock`))).status).toBe(200)
/** A project whose newest version is in the folder. */
async function connected(folder: string): Promise<string> {
  const id = await g.project(FILES, folder)
  expect((await g.connect(id, { folder })).status).toBe(200)
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 1, problem: null })
  return id
}

test('a commit that arrives while the project is locked waits, is shown, and is taken when somebody unlocks', async () => {
  const id = await connected('agents/audited')
  const lockId = await lock(id)
  const commit = await g.push({ [`agents/audited/${PAY}`]: pay(200) }, { message: 'A higher limit' })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'locked', commit, files: [], total: 0 })
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(100) })
  expect(await g.versions(id)).toHaveLength(1)
  // looking again changes nothing, and neither does another push: the newest one waits
  await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)
  const later = await g.push({ [`agents/audited/${CLERK}`]: 'id: clerk\ntitle: The new clerk\n' }, { message: 'Another title' })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'locked' })
  expect(await g.versions(id)).toHaveLength(1)

  await unlock(id, lockId)
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null })
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(200), [CLERK]: 'id: clerk\ntitle: The new clerk\n' })
  expect(g.head()).toBe(later)
})

test('a lock that ends by itself: the commit is taken after that, without anybody doing something', async () => {
  const id = await connected('agents/until')
  const until = new Date(g.w.clock.now + HOUR).toISOString()
  await lock(id, { until })
  await g.push({ [`agents/until/${PAY}`]: pay(300) })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'locked' })
  const [job] = (await g.w.t.admin`select run_at from jobs where kind = ${SYNC_JOB} and status = 'queued' and payload->>'projectId' = ${id} order by run_at desc limit 1`) as Array<{ run_at: Date }>
  expect(job!.run_at.getTime()).toBeGreaterThanOrEqual(Date.parse(until))
  g.w.clock.now += HOUR
  expect((await g.run(SYNC_JOB)).filter(Boolean)).toEqual([])
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null })
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(300) })
})

test('only a file is locked: a commit with another file is taken, one with this file waits and names it', async () => {
  const id = await connected('agents/part')
  const lockId = await lock(id, { path: PAY })
  await g.push({ [`agents/part/${CLERK}`]: 'id: clerk\ntitle: Free\n' })
  await g.work()
  expect(await g.connection(id)).toMatchObject({ state: 'in_step', problem: null })
  expect(await g.files(id)).toMatchObject({ [CLERK]: 'id: clerk\ntitle: Free\n' })
  await g.push({ [`agents/part/${CLERK}`]: 'id: clerk\ntitle: With the other\n', [`agents/part/${PAY}`]: pay(400) })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'locked', files: [{ path: PAY }], total: 1 })
  expect(await g.files(id)).toMatchObject({ [CLERK]: 'id: clerk\ntitle: Free\n', [PAY]: pay(100) })
  await unlock(id, lockId)
  await g.work()
  expect(await g.files(id)).toMatchObject({ [CLERK]: 'id: clerk\ntitle: With the other\n', [PAY]: pay(400) })
})

test('taking the state of the repository does not go around the lock', async () => {
  const id = await connected('agents/around')
  // both sides change the same line, so that a person has to decide
  await g.save(id, [{ path: PAY, content: pay(500) }])
  await g.push({ [`agents/around/${PAY}`]: pay(600) })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'both_changed' })
  const lockId = await lock(id)
  await g.decide(id, { take: 'git' })
  await g.work()
  expect((await g.connection(id)).problem).toMatchObject({ code: 'locked' })
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(500) })
  await unlock(id, lockId)
  await g.work()
  const { problem } = await g.connection(id)
  if (problem) await g.decide(id, { take: 'git' })
  await g.work()
  expect(await g.files(id)).toMatchObject({ [PAY]: pay(600) })
})
