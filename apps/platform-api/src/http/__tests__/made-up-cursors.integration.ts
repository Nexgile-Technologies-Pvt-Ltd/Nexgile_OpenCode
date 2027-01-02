/**
 * What somebody makes of a cursor is refused or begins a page, and is never an error of the service (#2215): half of one, other digits, 36 dashes where an id stood, a
 * day that does not exist, a year after which the database knows none, a NUL in a name. It is asked of every list that has pages, with the requests of the isolation
 * suite and every switch on. Specs has the same in `every-list.integration.ts`, and that each list comes to its end stands in `test/lists-to-their-end.integration.ts`.
 * Needs TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { ISOLATION_FIXTURES, type IsolationFixture } from '../../../test/isolation-fixtures.ts'
import { coworkThreadsEnvOf } from '../../cowork/threads/env.ts'
import { configureCoworkThreads } from '../../cowork/threads/service.ts'
import { FLAGS } from '../../flags/registry.ts'
import { workspaceGrantResolver } from '../../modules/runners/access.ts'
import { fieldsOf, type FilledSpecs, fillSpecs, madeOf, routeOf } from '../../specs/__tests__/filled-lists.ts'

setDefaultTimeout(120_000)

const WAYS = ['offset', 'cursor', 'after', 'before']
const wayOf = (id: string) => WAYS.find((way) => way in fieldsOf(routeOf(id).query))
/** Each with its reason. */
const LEFT_OUT: Readonly<Record<string, string>> = {
  'audit.follow': 'it waits until something happens',
  'repositoryRights.closed': 'its fixture closes the workspaces of everybody here',
  'companySources.list': 'a source of this world has a key that does not open',
  'repositories.branches.list': 'the branches come from a Git host',
  'publications.list': 'the address of its fixture is no sealed one',
}
const LISTS = Object.entries(ROUTES as Record<string, AnyRouteDef>).flatMap(([id, { method }]) =>
  method === 'GET' && !/^(specs|runner)\./.test(id) && wayOf(id) !== undefined && !(id in LEFT_OUT) && (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]?.setup !== undefined ? [id] : [])

/** What has one page only is asked with what other lists say. */
const ID = '01a2273d-97a2-7000-9e62-918f72541c90'
const OF_OTHERS = [`["2027-01-02T05:04:32.292Z","a name","${ID}"]`, `["a name","${ID}"]`, `{"at":"2027-01-02T05:04:32.292Z","id":"${ID}"}`, `1798866272292000.${ID}`].map((text) => Buffer.from(text).toString('base64url'))

let filled: FilledSpecs
beforeAll(async () => {
  // what is there once, or is sealed for its own row
  filled = await fillSpecs('cursors', LISTS, { many: (table) => (/^(orgs|sessions|audit_.*|jobs|job_.*|legal.*|spec_search_chunks|workspace_repositories|data_connections|studio_findings)$/.test(table) ? 0 : 3), more: () => [] })
  const { w } = filled
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
  // the workspaces of this test are rows
  Object.assign(w.workspaces.grants.get('workspace')!, { resolve: workspaceGrantResolver.resolve })
  // whose repositories are those that a Git host tells of each person sees none here: nobody answers for it
  const rules = FLAGS.map(({ key }) => ({ key, rules: key === 'cloud.repository_rights' ? { enabled: false, percent: 0 } : { enabled: true, percent: 100 } }))
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) select one ->> 'key', one -> 'rules', now(), 'test' from jsonb_array_elements(${rules}::jsonb) one on conflict (key) do update set rules = excluded.rules`
  w.clock.now += 120_000
}, 600_000)
afterAll(async () => {
  configureCoworkThreads(null)
  await filled?.w.close()
}, 60_000)

test.each(LISTS)('%s', async (id) => {
  const way = wayOf(id)!
  const asked = { ...Object.fromEntries(Object.entries(filled.at.get(id)?.query ?? {}).filter(([name]) => name !== 'limit' && !WAYS.includes(name))), ...('limit' in fieldsOf(routeOf(id).query) && { limit: '1' }) }
  const { status, body } = await filled.ask(id, asked)
  expect(status).toBeLessThan(500)
  const next = body?.nextCursor ?? body?.next
  for (const cursor of new Set((next ? [String(next)] : OF_OTHERS).flatMap(madeOf))) {
    const answer = await filled.ask(id, { ...asked, [way]: cursor })
    expect({ text: Buffer.from(cursor, 'base64url').toString('utf8').slice(0, 200), cursor, answered: answer.status < 500 ? true : answer.status }).toEqual({ text: expect.any(String), cursor, answered: true })
  }
})
