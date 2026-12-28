/** What the operators of Nexgile see and do with the trials of all organisations (HST-1), and that nobody else learns that there is such a page. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TrialForOperators, TrialsForOperators } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { OPERATOR, trialsWorld, type TrialsWorld } from './trials-world.ts'

let all: TrialsWorld
let operator: Person
beforeAll(async () => {
  all = await trialsWorld()
  operator = await all.w.signIn(OPERATOR)
}, 60_000)
afterAll(() => all?.close())
beforeEach(() => {
  all.w.clock.now += 61_000
  return all.clear()
})

const list = async (query = '', who = operator) => {
  const { status, body } = await all.w.call(who, 'GET', `/api/v1/me/trials${query}`)
  expect(status).toBe(200)
  return TrialsForOperators.parse(body)
}
const act = async (id: string, what: 'longer' | 'stop', body: unknown) => {
  const res = await all.w.call(operator, 'POST', `/api/v1/me/trials/${id}/${what}`, body)
  if (res.status === 200) expect(TrialForOperators.parse(res.body)).toEqual(res.body)
  return res
}
const DAY = 86_400_000

test('for everybody else there is nothing here, whatever their role', async () => {
  const { w, c } = all
  const { trial } = await all.ask()
  const asks = [['GET', '/api/v1/me/trials', undefined], ['POST', `/api/v1/me/trials/${trial!.id}/longer`, { days: 7, endsAt: trial!.endsAt, reason: 'For a test' }], ['POST', `/api/v1/me/trials/${trial!.id}/stop`, { reason: 'For a test' }]] as const
  for (const [method, path, body] of asks) {
    for (const who of [c.members.A.owner, c.members.A.viewer, c.members.B.owner]) expect((await w.call(who, method, path, body)).status).toBe(404)
    expect((await w.call(null, method, path, body)).status).toBe(401)
  }
  // an address that the account has not proved
  await w.t.admin`update users set email_verified = false where id = ${operator.userId}`
  expect((await w.call(operator, 'GET', '/api/v1/me/trials')).status).toBe(404)
  await w.t.admin`update users set email_verified = true where id = ${operator.userId}`
  // an operator has no part in the organisation
  expect((await w.call(operator, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/trial`)).status).toBe(404)
  expect((await list()).trials).toHaveLength(1)
  // the page of a trial says to its reader alone that there is more, and to a program never
  const { owner } = c.members.B
  const operates = async (who: Person) => (await w.call(who, 'GET', `/api/v1/orgs/${c.orgB.id}/studio/trial`)).body.may.operate
  expect(await operates(owner)).toBe(false)
  await addMember(w, c.orgB.id, operator, 'viewer')
  expect([await operates(operator), await operates(owner)]).toEqual([true, false])
  await w.t.admin`delete from memberships where org_id = ${c.orgB.id} and user_id = ${operator.userId}`
  const none = w.app({ config: { trials: { ...all.config, operators: [] } } })
  expect((await none.call(operator, 'GET', '/api/v1/me/trials')).status).toBe(404)
})

test('they see whose it is, until when, what it cost and what is wrong, and no name of a person', async () => {
  const { w, c } = all
  const mine = await all.ready()
  const { trial: theirs } = await all.ask(c.members.B.owner, c.orgB.id)
  await w.t.admin`update studio_trials set spent_usd = 1.5, awake_seconds = 7200, awake_since = null where id = ${mine}`
  const page = await list()
  expect([page.open, page.most, page.next]).toEqual([2, 20, null])
  expect(page.trials.map(({ id }) => id).sort()).toEqual([mine, theirs!.id].sort())
  const row = page.trials.find(({ id }) => id === mine)!
  // two hours of a machine at 0.03 dollars, and its models
  expect(row).toMatchObject({ organization: c.orgA.name, state: 'ready', costUsd: '1.56', limitUsd: '20', endedAt: null, problem: null })
  expect(Object.keys(row).sort()).toEqual(['costUsd', 'createdAt', 'endedAt', 'endsAt', 'id', 'limitUsd', 'organization', 'problem', 'since', 'state'])
  expect((await list(`?find=${encodeURIComponent(c.orgB.name.toUpperCase())}`)).trials.map(({ id }) => id)).toEqual([theirs!.id])
  expect((await list('?find=%25')).trials).toEqual([])
  expect((await list('?find=_')).trials).toEqual([])
})

describe('one goes on longer', () => {
  test('by days, with a reason that the organisation can read, and only from what the operator saw', async () => {
    const { w, c } = all
    const id = await all.ready()
    const endsAt = (await list()).trials[0]!.endsAt
    const longer = { days: 7, endsAt, reason: 'They want to show it to their board.' }
    for (const wrong of [{ ...longer, reason: ' ' }, { ...longer, days: 0 }, { ...longer, days: 1.5 }, { ...longer, days: 10_000 }, { days: 7, endsAt }, { ...longer, more: 1 }]) expect((await act(id, 'longer', wrong)).status).toBe(400)
    const [a, b] = await Promise.all([act(id, 'longer', longer), act(id, 'longer', longer)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    const now = (await list()).trials[0]!
    expect(new Date(now.endsAt).getTime() - new Date(endsAt).getTime()).toBe(7 * DAY)
    expect((await all.look()).trial!.endsAt).toBe(now.endsAt)
    const [entry] = await w.t.admin`select org_id, details from audit_events where action = 'admin.studio_trial_longer'`
    expect(entry).toMatchObject({ org_id: c.orgA.id, details: { days: 7, reason: longer.reason } })
    // and it does last until then
    await all.later(new Date(endsAt).getTime() + 1_000 - w.clock.now)
    await w.t.admin`update studio_trials set next_at = ${new Date(w.clock.now)} where id = ${id}`
    await all.run(id, 'sleeping')
  }, 60_000)

  test('not when it is over, and not one that is not there', async () => {
    const id = await all.ready()
    const { endsAt } = (await list()).trials[0]!
    await all.w.call(all.c.members.A.owner, 'POST', `/api/v1/orgs/${all.c.orgA.id}/studio/trial/end`, { trialId: id })
    expect((await act(id, 'longer', { days: 7, endsAt, reason: 'For a test' })).status).toBe(409)
    await all.run(id, 'ended')
    expect((await act(id, 'longer', { days: 7, endsAt, reason: 'For a test' })).status).toBe(409)
    expect((await act(crypto.randomUUID(), 'longer', { days: 7, endsAt, reason: 'For a test' })).status).toBe(404)
  }, 60_000)
})

test('one is ended, once, with a reason, and nothing of it stays', async () => {
  const { w, c } = all
  const id = await all.ready()
  expect((await act(id, 'stop', {})).status).toBe(400)
  const [a, b] = await Promise.all([act(id, 'stop', { reason: 'Mails to strangers.' }), act(id, 'stop', { reason: 'Mails to strangers.' })])
  expect([(a.body as TrialForOperators).state, (b.body as TrialForOperators).state]).toEqual(['ending', 'ending'])
  expect(await w.t.admin`select org_id, details->>'reason' as reason from audit_events where action = 'admin.studio_trial_stopped' and target_id = ${id}`.then((rows: unknown[]) => [...rows])).toEqual([{ org_id: c.orgA.id, reason: 'Mails to strangers.' }])
  await all.run(id, 'ended')
  expect(all.left()).toEqual([])
  const row = (await list()).trials[0]!
  expect([row.state, row.endedAt !== null]).toEqual(['ended', true])
}, 60_000)

test('1,000 trials come in pages, those that run first, each once, and a page takes less than a second', async () => {
  const { w, c } = all
  await w.t.admin`
    insert into studio_trials (id, org_id, label, state, state_at, place, limit_usd, created_at, ends_at, ended_at, ended_why, proof)
    select gen_random_uuid(), ${c.orgA.id}, 'l' || lpad(n::text, 19, '0'), 'ended', now(), 'Europe', 20, date_trunc('second', now()) - make_interval(mins => 1 + n / 3), now(), now(), 'over', '{}' from generate_series(1, 999) n`
  const { trial } = await all.ask(c.members.B.owner, c.orgB.id)
  const [seen, times] = [[] as string[], [] as number[]]
  let after: string | null = null
  do {
    const began = performance.now()
    const page: TrialsForOperators = await list(after ? `?after=${encodeURIComponent(after)}` : '')
    times.push(performance.now() - began)
    seen.push(...page.trials.map(({ id }) => id))
    after = page.next
  } while (after)
  console.log(`${times.length} pages, the slowest ${Math.round(Math.max(...times))} ms`)
  expect([seen.length, new Set(seen).size, seen[0]]).toEqual([1_000, 1_000, trial!.id])
  expect(Math.max(...times)).toBeLessThan(1_000)
  for (const wrong of ['x', Buffer.from('0 2026-12-28T00:00:00.000Z x').toString('base64url')]) expect((await w.call(operator, 'GET', `/api/v1/me/trials?after=${wrong}`)).status).toBe(400)
}, 60_000)
