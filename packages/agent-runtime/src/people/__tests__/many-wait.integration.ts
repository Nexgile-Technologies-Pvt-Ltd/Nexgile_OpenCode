/** Thousands of approvals wait and dozens of people can answer each of them (END-4, #2214): after somebody got a role, only what is missing is looked for and told. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { whoHasNotHeard } from '../../store/index.ts'
import { lookAtRoles } from '../changed-roles.ts'
import { peopleWorld, refundRequest, type PeopleWorld } from './world.ts'

const [WAIT, PEOPLE] = [5_000, 40]
let w: PeopleWorld
let ids: string[]
beforeAll(async () => {
  w = await peopleWorld()
  await w.sql`insert into people (id, issuer, subject, name, email, created_at) select 'p-' || n, 'https://id.example.com', 'p-' || n, 'Person ' || n, 'p-' || n || '@acme.test', now() from generate_series(1, ${PEOPLE}::int) n`
  await w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) select 'finance', 'p-' || n, 'finance-lead', 'hand', 'test', now() from generate_series(1, ${PEOPLE}::int) n`
  const { approvalId } = await w.approvals.ask(refundRequest(w, await w.newRun(), {}))
  // the same again and again, with everybody who has heard of it
  await w.sql`insert into approvals select (jsonb_populate_record(null::approvals, to_jsonb(a) || jsonb_build_object('id', 'many-' || n, 'request_key', 'many-' || n, 'digest', 'many-' || n))).*
    from approvals a, generate_series(1, ${WAIT - 1}::int) n where a.id = ${approvalId}`
  await w.sql`insert into notices select (jsonb_populate_record(null::notices, to_jsonb(o) || jsonb_build_object('id', o.id || '-' || n, 'about_id', 'many-' || n))).*
    from notices o, generate_series(1, ${WAIT - 1}::int) n where o.about_id = ${approvalId}`
  await w.sql`analyze`
  ids = ((await w.sql`select id from approvals where state = 'open'`) as Array<{ id: string }>).map(({ id }) => id)
}, 60_000)
afterAll(() => w?.drop())

const notices = async (): Promise<Record<string, number>> =>
  Object.fromEntries(((await w.sql`select kind || ' ' || (person_id = 'nils') as what, count(*)::int as n from notices group by 1`) as Array<{ what: string; n: number }>).map(({ what, n }) => [what, n]))
const look = (): Promise<unknown> => w.t.store.inArea('finance', (tx) => lookAtRoles({}, tx, undefined, w.clock.now()))

test('whoever comes hears of all of them once, and nobody else hears anything again', async () => {
  const before = await notices()
  expect(Object.keys(before)).toEqual(['asked false'])
  expect(before['asked false']!).toBeGreaterThan(WAIT * PEOPLE)
  await look()
  expect(await notices()).toEqual(before)
  await w.give('nils', 'finance-lead')
  await look()
  await look()
  expect(await notices()).toEqual({ ...before, 'asked true': WAIT })
}, 60_000)

test('the database gives only what is missing, also when one of them has heard it in another way', async () => {
  const [one, other] = [ids[0]!, ids[1]!]
  const missing = (people: string[], kinds: Parameters<typeof whoHasNotHeard>[2]) => w.t.store.inArea('finance', (tx) => whoHasNotHeard(tx, [{ ids, people }, { ids: [], people: ['ada'] }], kinds))
  expect(await missing(['ada', 'p-1'], ['asked', 'remind'])).toEqual([])
  await w.sql`update notices set kind = 'stand_in' where about_id = ${one} and person_id = 'p-1'`
  await w.sql`delete from notices where about_id = ${other} and person_id = 'ada'`
  expect(await missing(['ada', 'p-1'], ['asked', 'stand_in', 'remind'])).toEqual([{ id: other, person: 'ada' }])
  expect(new Set((await missing(['ada', 'p-1'], ['asked'])).map(({ id, person }) => `${id} ${person}`))).toEqual(new Set([`${other} ada`, `${one} p-1`]))
  await look()
  expect(await missing(['ada', 'p-1'], ['asked', 'stand_in', 'remind'])).toEqual([])
}, 60_000)
