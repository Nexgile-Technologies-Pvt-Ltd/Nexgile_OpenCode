/** Every route of the other scanners (SCN-3): with the right, without it, from another organisation, with a wrong body, twice at once; and that no key is ever shown again. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FINDING_SOURCE_LIMITS, FINDING_SOURCE_ROUTES, type FindingSourceProject } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { repositoryNamed } from '../read.ts'
import { KEYS, SNYK_ORG, SONAR, sourcesWorld, type SourcesWorld } from './sources-world.ts'

setDefaultTimeout(60_000)

let s: SourcesWorld
let repository = ''
const P = () => s.f.ctx.members.A
const db = () => s.f.w.t.admin
const SONARQUBE = { kind: 'sonarqube', address: SONAR, key: KEYS.sonar }
const nobody = '01a2cafe-0000-7000-8000-000000000001'

beforeAll(async () => {
  s = await sourcesWorld('source-routes')
  await s.flag('cloud.start_outside', true)
})
afterAll(async () => {
  await s?.close()
})
beforeEach(async () => {
  await db()`delete from security_sources where org_id = ${s.f.org}`
  await db()`delete from jobs where kind like 'security.%'`
  s.server.clearFaults()
  s.server.forget()
  s.sonar.token(KEYS.sonar, { administer: true })
  for (const fake of [s.sonar, s.cloud, s.snyk]) (fake.projects as Map<string, unknown>).clear()
  await s.f.anew()
  s.f.after(601_000)
  repository = `https://github.com/${((await db()`select full_name from repositories where id = ${s.f.repository}`)[0] as { full_name: string }).full_name}`
})
const add = (body: unknown, who = P().admin) => s.ask(who, 'POST', '/sources', body)
const audits = async (action: string) =>
  [...(await db()`select details, actor_id as "actorId" from audit_events where org_id = ${s.f.org} and action = ${action} order by occurred_at, id`)] as Array<{ details: Record<string, unknown>; actorId: string | null }>
/** A repository with one entry in a project, read once. */
async function read(): Promise<{ sourceId: string; projectId: string }> {
  const p = s.sonar.project(`shop-${crypto.randomUUID().slice(0, 8)}`, { url: repository })
  for (let n = 0; n < 3; n++) s.sonar.issue(p.key, { file: `src/a${n}.ts`, line: 3 })
  const sourceId = await s.sonarSource()
  const { items } = (await s.ask(P().admin, 'GET', `/sources/${sourceId}/projects`)).body as { items: FindingSourceProject[] }
  return { sourceId, projectId: items[0]!.id }
}

describe('who may do what', () => {
  test('every route: each role, nobody signed in, and another organisation', async () => {
    const { sourceId, projectId } = await read()
    const group = (await s.ask(P().editor, 'GET', '/repair-groups')).body.items[0].key as string
    const started = await s.ask(P().editor, 'POST', '/batches', { key: group })
    expect(started.status).toBe(202)
    const requests = {
      'security.sources.list': ['GET', '/sources'],
      'security.sources.add': ['POST', '/sources', { ...SONARQUBE }],
      'security.sources.change': ['PUT', `/sources/${sourceId}`, { version: 1, takesNew: true }],
      'security.sources.read': ['POST', `/sources/${sourceId}/reading`],
      'security.sources.projects': ['GET', `/sources/${sourceId}/projects`],
      'security.sources.project': ['PUT', `/sources/${sourceId}/projects/${projectId}`, { isOn: true }],
      'security.batches.offer': ['GET', '/repair-groups'],
      'security.batches.list': ['GET', '/batches'],
      'security.batches.start': ['POST', '/batches', { key: group }],
      'security.batches.stop': ['POST', `/batches/${started.body.id}/stop`],
      'security.sources.remove': ['DELETE', `/sources/${sourceId}`],
    } satisfies Record<keyof typeof FINDING_SOURCE_ROUTES, [string, string, unknown?]>
    const manage = ['security.sources.add', 'security.sources.change', 'security.sources.project', 'security.sources.remove']
    const right: Record<string, number[]> = {
      // the same scanner is there; the group is under way, and once it was stopped nothing of it is left
      'security.sources.add': [409], 'security.sources.read': [202], 'security.batches.start': [202], 'security.sources.remove': [204, 404],
    }
    for (const [route, [method, path, body]] of Object.entries(requests)) {
      const may = manage.includes(route) ? ['admin', 'owner'] : method === 'GET' ? ['viewer', 'editor', 'admin', 'owner'] : ['editor', 'admin', 'owner']
      // whoever may not is asked first, so that nothing is gone when they ask
      const other = await s.ask(s.f.ctx.members.B.owner, method, path, body)
      expect([route, other.status, other.text.includes(sourceId)]).toEqual([route, 404, false])
      const theirs = await s.ask(s.f.ctx.members.B.owner, method, path, body, s.f.ctx.orgB.id)
      expect([route, theirs.status, theirs.text.includes(sourceId)]).toEqual([route, ({ 'security.sources.list': 200, 'security.batches.offer': 200, 'security.batches.list': 200, 'security.sources.add': 201, 'security.batches.start': 409 } as Record<string, number>)[route] ?? 404, false])
      expect([route, (await s.ask(null, method, path, body)).status]).toEqual([route, 401])
      for (const role of ['viewer', 'editor', 'admin', 'owner'] as const) {
        const { status, text } = await s.ask(P()[role], method, path, body)
        const wanted = may.includes(role) ? (right[route] ?? [200]) : [403]
        expect([route, role, wanted.includes(status) || `${status} ${text}`]).toEqual([route, role, true])
      }
    }
    // an attempt from outside changed nothing: only their own scanner is new, in their own organisation
    expect((await s.ask(s.f.ctx.members.B.owner, 'GET', '/sources', undefined, s.f.ctx.orgB.id)).body.items).toHaveLength(1)
    await db()`delete from security_sources where org_id = ${s.f.ctx.orgB.id}`
  })

  test('tokens: by their right; the keys of scanners are for people who are signed in', async () => {
    const { sourceId } = await read()
    const at = (path: string) => `/api/v1/orgs/${s.f.org}/security${path}`
    const [reads, writes, service, others] = await Promise.all([
      mintToken(s.f.w, s.f.org, P().editor, ['security:read']), mintToken(s.f.w, s.f.org, P().editor, ['security:read', 'security:write']),
      mintToken(s.f.w, s.f.org, P().owner, ['security:read', 'security:write'], { service: 'editor' }), mintToken(s.f.w, s.f.org, P().owner, ['specs:read']),
    ])
    expect((await callWith(s.app, reads, 'GET', at('/sources'))).status).toBe(200)
    const refused = await callWith(s.app, reads, 'POST', at(`/sources/${sourceId}/reading`))
    expect([refused.status, refused.text.includes('security:write')]).toEqual([403, true])
    const none = await callWith(s.app, others, 'GET', at('/repair-groups'))
    expect([none.status, none.text.includes('security:read')]).toEqual([403, true])
    expect((await callWith(s.app, writes, 'POST', at(`/sources/${sourceId}/reading`))).status).toBe(202)
    // agents work in the name of a person who is signed in, as for one finding
    const key = (await callWith(s.app, writes, 'GET', at('/repair-groups'))).body.items[0].key
    for (const token of [writes, service]) expect((await callWith(s.app, token, 'POST', at('/batches'), { key })).status).toBe(401)
    for (const token of [writes, service]) expect((await callWith(s.app, token, 'POST', at('/sources'), SONARQUBE)).status).toBeGreaterThanOrEqual(401)
    for (const token of [writes, service]) expect((await callWith(s.app, token, 'DELETE', at(`/sources/${sourceId}`))).status).toBeGreaterThanOrEqual(401)
    expect((await s.ask(P().admin, 'GET', '/sources')).body.items).toHaveLength(1)
  })

  test('with the switch off each route is refused, and there is no reading and no writing', async () => {
    const { sourceId } = await read()
    await s.flag('cloud.findings', false)
    try {
      for (const [method, path, body] of [['GET', '/sources'], ['POST', '/sources', SONARQUBE], ['GET', '/repair-groups'], ['GET', '/batches'], ['POST', `/sources/${sourceId}/reading`]] as const) {
        expect([path, (await s.ask(P().owner, method, path, body)).status]).toEqual([path, 403])
      }
      s.server.forget()
      s.f.after(3_700_000)
      await db()`insert into jobs (id, org_id, kind, payload, max_attempts, run_at) values (${Bun.randomUUIDv7()}, ${s.f.org}, 'security.source_read', ${{ sourceId }}::jsonb, 5, now())`
      expect(await s.jobs()).toEqual([])
      expect(s.server.seen).toEqual([])
    } finally {
      await s.flag('cloud.findings', true)
    }
  })
})

describe('a scanner is added', () => {
  test('its key is kept encrypted, and is in no answer, no audit row and no error', async () => {
    const { sourceId } = await read()
    const list = await s.ask(P().admin, 'GET', '/sources')
    expect(list.body.items[0]).toMatchObject({ id: sourceId, kind: 'sonarqube', name: 'SonarQube', address: SONAR, hasKey: true, takesNew: true, writesBack: false, mayWriteBack: true, problem: null, projects: { on: 1, all: 1, unplaced: 0, troubled: 0 }, open: 3, version: 1 })
    expect(list.text).not.toContain(KEYS.sonar)
    const [row] = await db()`select encode(credential, 'escape') as c, settings::text as s from security_sources where id = ${sourceId}`
    expect(`${row.c}${row.s}`).not.toContain(KEYS.sonar)
    expect((await audits('security.source_added')).at(-1)).toEqual({ actorId: P().admin.userId, details: { kind: 'sonarqube', calledAs: 'SonarQube', writesBack: false } })
    const rows = (await db()`select string_agg(details::text, ' ') as all from audit_events where org_id = ${s.f.org}`)[0].all as string
    expect(rows).not.toContain(KEYS.sonar)
  })

  test('nothing is kept when it does not answer as it should, and the field is named', async () => {
    const cases: Array<[string, unknown, number, string, (() => void)?]> = [
      ['a wrong key', { ...SONARQUBE, key: 'not-this-one' }, 400, 'body.key'],
      ['no https', { ...SONARQUBE, address: 'http://sonar.fabrikam.test' }, 400, 'body.address'],
      ['a name and a password in it', { ...SONARQUBE, address: 'https://a:b@sonar.fabrikam.test' }, 400, 'body.address'],
      ['no address', { ...SONARQUBE, address: 'sonar' }, 400, 'body.address'],
      ['an address inside', { ...SONARQUBE, address: 'https://sonar.inside.test' }, 400, 'body.address'],
      ['the cloud without an account', { kind: 'sonarqube', key: KEYS.cloud }, 400, 'body.account'],
      ['an account that is not there', { kind: 'snyk', account: crypto.randomUUID(), key: KEYS.snyk }, 400, 'body.'],
      ['a wrong key of Snyk', { kind: 'snyk', account: SNYK_ORG, key: 'x' }, 400, 'body.key'],
      ['it is away', SONARQUBE, 409, '"reason":"away"', () => s.server.fail({ path: 'api/', times: 9 }, { kind: 'status', status: 503 })],
      ['another answer', SONARQUBE, 400, 'body.address', () => s.server.fail({ path: 'api/', times: 9 }, { kind: 'status', status: 404 })],
    ]
    for (const [what, body, status, names, before] of cases) {
      before?.()
      s.f.after(31_000)
      const answer = await add(body)
      s.server.clearFaults()
      expect([what, answer.status, answer.text.includes(names) || answer.text]).toEqual([what, status, true])
      for (const key of Object.values(KEYS)) expect(answer.text).not.toContain(key)
    }
    expect((await s.ask(P().admin, 'GET', '/sources')).body.items).toEqual([])
    expect(await db()`select 1 from jobs where kind like 'security.source%'`).toHaveLength(0)
  })

  test('wrong bodies: 400 with the name of the field', async () => {
    const { sourceId, projectId } = await read()
    const wrong: Array<[string, string, unknown, string]> = [
      ['POST', '/sources', undefined, 'body'], ['POST', '/sources', {}, 'kind'], ['POST', '/sources', { kind: 'other' }, 'kind'], ['POST', '/sources', { kind: 'sonarqube', address: SONAR }, 'key'],
      ['POST', '/sources', { ...SONARQUBE, more: 1 }, 'more'], ['POST', '/sources', { ...SONARQUBE, key: 'k'.repeat(4_097) }, 'key'], ['POST', '/sources', { ...SONARQUBE, takesNew: 'yes' }, 'takesNew'],
      ['POST', '/sources', { kind: 'snyk', account: 'fabrikam', key: 'k' }, 'account'], ['POST', '/sources', { kind: 'snyk', address: 'https://snyk.example.test', account: SNYK_ORG, key: 'k' }, 'address'],
      ['POST', '/sources', { kind: 'pipeline' }, 'result'], ['POST', '/sources', { kind: 'pipeline', result: 'x', writesBack: true }, 'writesBack'], ['POST', '/sources', { kind: 'github', key: 'k' }, 'key'],
      ['PUT', `/sources/${sourceId}`, {}, 'version'], ['PUT', `/sources/${sourceId}`, { version: 0 }, 'version'], ['PUT', `/sources/${sourceId}`, { version: 1, result: 'x' }, 'result'], ['PUT', '/sources/x', { version: 1 }, 'sourceId'],
      ['PUT', `/sources/${sourceId}/projects/${projectId}`, {}, 'isOn'], ['PUT', `/sources/${sourceId}/projects/${projectId}`, { isOn: true, repositoryId: 'x' }, 'repositoryId'],
      ['PUT', `/sources/${sourceId}/projects/${projectId}`, { isOn: true, repositoryId: nobody }, 'repositoryId'], ['GET', `/sources/${sourceId}/projects?limit=101`, undefined, 'limit'],
      ['GET', `/sources/${sourceId}/projects?cursor=nonsense`, undefined, 'cursor'], ['GET', `/sources/${sourceId}/projects?only=all`, undefined, 'only'], ['GET', '/repair-groups?from=worst', undefined, 'from'],
      ['GET', '/repair-groups?most=0', undefined, 'most'], ['POST', '/batches', {}, 'key'], ['POST', '/batches', { key: 'packages', most: 101 }, 'most'], ['POST', '/batches', { key: 'packages', from: 'all' }, 'from'],
      ['POST', '/batches', { key: 'packages', note: ' ' }, 'note'], ['POST', '/batches/x/stop', undefined, 'batchId'],
    ]
    s.server.forget()
    for (const [method, path, body, names] of wrong) {
      const { status, text } = await s.ask(P().owner, method, path, body)
      expect([method, path, JSON.stringify(body)?.slice(0, 80), status, text.includes(names) || text]).toEqual([method, path, JSON.stringify(body)?.slice(0, 80), 400, true])
    }
    expect(s.server.seen).toEqual([])
  })

  test('twice at the same moment: one scanner; and no more than ten', async () => {
    const both = await Promise.all([add(SONARQUBE), add(SONARQUBE, P().owner)])
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409])
    expect(both.find(({ status }) => status === 409)!.text).toContain('"reason":"is_there"')
    // another place of the same scanner has a name of its own
    const second = await add({ ...SONARQUBE, address: `${SONAR}/second` })
    if (second.status === 201) expect(second.body.name).toBe('SonarQube (2)')
    for (let n = (await s.ask(P().admin, 'GET', '/sources')).body.items.length; n < FINDING_SOURCE_LIMITS.sources; n++) expect([n, (await add({ kind: 'pipeline', result: `results-${n}` })).status]).toEqual([n, 201])
    const more = await add({ kind: 'pipeline', result: 'one-more' })
    expect([more.status, more.text.includes('limit_reached')]).toEqual([422, true])
  })

  test('GitHub without the right to read its alerts says what somebody has to do there', async () => {
    const answer = await add({ kind: 'github' })
    expect([answer.status, answer.text.includes('"reason":"no_right"'), answer.text.includes('Code scanning alerts')]).toEqual([409, true, true])
    const none = await add({ kind: 'gitlab' })
    expect([none.status, none.text.includes('"reason":"no_repository"')]).toEqual([409, true])
  })
})

describe('a scanner is changed', () => {
  test('two people at the same moment: the second one is told, and nothing is lost', async () => {
    const { sourceId } = await read()
    const before = (await audits('security.source_changed')).length
    const both = await Promise.all([s.ask(P().admin, 'PUT', `/sources/${sourceId}`, { version: 1, writesBack: true }), s.ask(P().owner, 'PUT', `/sources/${sourceId}`, { version: 1, isPaused: true })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.text).toContain('"reason":"changed"')
    expect((await s.ask(P().admin, 'GET', '/sources')).body.items[0].version).toBe(2)
    expect((await audits('security.source_changed')).length).toBe(before + 1)
  })

  test('a new key is tried first; the old one stays when it is refused', async () => {
    const { sourceId } = await read()
    const refused = await s.ask(P().admin, 'PUT', `/sources/${sourceId}`, { version: 1, key: 'not-this-one' })
    expect([refused.status, refused.text.includes('body.key'), refused.text.includes('not-this-one')]).toEqual([400, true, false])
    s.f.after(3_700_000)
    expect((await s.ask(P().admin, 'POST', `/sources/${sourceId}/reading`)).status).toBe(202)
    // it is said to be read from the press on, not only once a copy of the platform has begun
    expect((await s.ask(P().viewer, 'GET', '/sources')).body.items[0]).toMatchObject({ isReading: true })
    expect(await s.jobs()).toEqual([])
    expect((await s.ask(P().admin, 'GET', '/sources')).body.items[0]).toMatchObject({ problem: null, version: 1, isReading: false })
  })

  test('paused: nothing is read, not by hand either, until somebody lets it go on', async () => {
    const { sourceId } = await read()
    // its next reading stands in the line already
    s.f.after(3_700_000)
    expect((await s.ask(P().editor, 'POST', `/sources/${sourceId}/reading`)).status).toBe(202)
    expect((await s.ask(P().admin, 'PUT', `/sources/${sourceId}`, { version: 1, isPaused: true })).body).toMatchObject({ isPaused: true })
    expect((await s.ask(P().editor, 'POST', `/sources/${sourceId}/reading`)).status).toBe(409)
    s.server.forget()
    s.f.after(3 * 3_600_000)
    expect(await s.jobs()).toEqual([])
    expect(s.server.seen).toEqual([])
    expect((await s.ask(P().admin, 'PUT', `/sources/${sourceId}`, { version: 2, isPaused: false })).status).toBe(200)
    expect(await s.jobs()).toEqual([])
    expect(s.server.seen.length).toBeGreaterThan(0)
  })

  test('taken away: its key is gone, what it found stays, and nobody says that it is repaired', async () => {
    const { sourceId } = await read()
    expect((await s.ask(P().admin, 'DELETE', `/sources/${sourceId}`)).status).toBe(204)
    expect((await s.ask(P().admin, 'DELETE', `/sources/${sourceId}`)).status).toBe(404)
    expect(await db()`select 1 from security_source_projects where org_id = ${s.f.org}`).toHaveLength(0)
    expect((await s.ask(P().viewer, 'GET', `/findings?state=open&repositoryId=${s.f.repository}`)).body.items.map(({ state }: { state: string }) => state)).toEqual(['new', 'new', 'new'])
    expect((await audits('security.source_removed')).at(-1)?.details).toEqual({ kind: 'sonarqube', calledAs: 'SonarQube' })
  })

  test('a project belongs to another repository, is not read, or is searched for in a long list', async () => {
    const other = (await db()`select id, full_name from repositories where org_id = ${s.f.org} and id <> ${s.f.repository} and removed_at is null limit 1`)[0] as { id: string; full_name: string }
    const { sourceId, projectId } = await read()
    const set = (body: unknown) => s.ask(P().admin, 'PUT', `/sources/${sourceId}/projects/${projectId}`, body)
    const moved = await set({ isOn: true, repositoryId: other.id })
    expect([moved.status, moved.body.repository?.fullName]).toEqual([200, other.full_name])
    expect(await s.jobs()).toEqual([])
    const found = async (id: string) => ((await s.ask(P().admin, 'GET', `/findings?repositoryId=${id}&state=all&limit=100`)).body.items as Array<{ state: string }>).map(({ state }) => state)
    expect([await found(s.f.repository), await found(other.id)]).toEqual([['repaired', 'repaired', 'repaired'], ['new', 'new', 'new']])
    // it stays where a person put it, although its address says something else
    s.f.after(3_700_000)
    expect((await s.ask(P().admin, 'POST', `/sources/${sourceId}/reading`)).status).toBe(202)
    expect(await s.jobs()).toEqual([])
    const shown = await s.ask(P().viewer, 'GET', `/sources/${sourceId}/projects?query=${encodeURIComponent(other.full_name.toUpperCase())}`)
    expect(shown.body).toMatchObject({ total: 1, items: [{ id: projectId, isOn: true, repository: { id: other.id } }] })
    s.f.after(1_000)
    expect((await set({ isOn: false })).body).toMatchObject({ isOn: false })
    expect((await audits('security.source_project_changed')).map(({ details }) => details)).toEqual([{ projectId, repositoryId: other.id, isOn: true }, { projectId, repositoryId: other.id, isOn: false }])
  })

  test('1,000 projects are shown page by page, and those without a repository by themselves', async () => {
    for (let n = 0; n < 1_000; n++) s.sonar.project(`p-${n}`, n % 100 === 0 ? { name: `Ünï <b>${n}</b> 🙂` } : { url: repository, name: `Project ${n}` })
    const sourceId = await s.sonarSource()
    const pages: FindingSourceProject[] = []
    let cursor: string | null = null
    do {
      const { body } = await s.ask(P().admin, 'GET', `/sources/${sourceId}/projects?limit=100${cursor ? `&cursor=${cursor}` : ''}`)
      pages.push(...body.items)
      cursor = body.nextCursor
    } while (cursor)
    expect([pages.length, new Set(pages.map(({ id }) => id)).size]).toEqual([1_000, 1_000])
    const unplaced = (await s.ask(P().admin, 'GET', `/sources/${sourceId}/projects?only=unplaced`)).body
    expect([unplaced.total, unplaced.items[0].name]).toEqual([10, 'Ünï <b>0</b> 🙂'])
    // whoever cannot give them a repository does not see them
    expect((await s.ask(P().viewer, 'GET', `/sources/${sourceId}/projects?only=unplaced`)).body.total).toBe(0)
  })

  test('a name whose small letters the database and JavaScript write in two ways is there once, and so is what stands beside it', async () => {
    const names = ['İNSAN', 'ISIK', 'IZGARA', 'ΟΔΟΣ', 'ΟΔΟΣ 2', 'ΟΔΟΤ', 'ÄRZTE', 'Zoo']
    for (const [n, name] of names.entries()) s.sonar.project(`p-${n}`, { url: repository, name })
    const sourceId = await s.sonarSource()
    const shown: string[] = []
    for (let cursor: string | null = ''; cursor !== null && shown.length <= 2 * names.length; ) {
      const { body }: { body: { items: FindingSourceProject[]; nextCursor: string | null } } = await s.ask(P().admin, 'GET', `/sources/${sourceId}/projects?limit=1${cursor && `&cursor=${cursor}`}`)
      shown.push(...body.items.map(({ name }) => name))
      cursor = body.nextCursor
    }
    expect(shown.sort()).toEqual([...names].sort())
  })
})

test('a person who may not open the repository at the Git host sees neither its projects nor its entries nor its groups', async () => {
  const { sourceId, projectId } = await read()
  await db()`insert into org_git_settings (org_id, agent_reads_person_access) values (${s.f.org}, true) on conflict (org_id) do update set agent_reads_person_access = true`
  try {
    expect((await s.ask(P().editor, 'GET', '/sources')).body.items[0]).toMatchObject({ projects: { on: 0, all: 0 }, open: 0 })
    expect((await s.ask(P().editor, 'GET', `/sources/${sourceId}/projects`)).body).toMatchObject({ items: [], total: 0 })
    expect((await s.ask(P().admin, 'PUT', `/sources/${sourceId}/projects/${projectId}`, { isOn: false })).status).toBe(404)
    expect((await s.ask(P().editor, 'GET', '/repair-groups')).body.items).toEqual([])
  } finally {
    await db()`update org_git_settings set agent_reads_person_access = false where org_id = ${s.f.org}`
  }
})

test('the repository of a project is only the one that its name can mean: two of one name are placed by hand', async () => {
  const [one, other, gitlab] = [await s.f.newRepository('Umbrella/Parasol'), await s.f.newRepository('second/parasol'), await s.f.newRepository('umbrella/rain', { provider: 'gitlab' })]
  const named = (...words: string[]) => s.f.w.t.db.withOrg(s.f.org, (tx) => repositoryNamed(tx, words), { name: 'test.named' })
  expect([await named('umbrella/parasol'), await named('https://github.com/Umbrella/Parasol.git'), await named('git@github.com:second/parasol.git')]).toEqual([one, one, other])
  // the name alone may be either of them; the next word may say it
  expect([await named('parasol'), await named('parasol', 'second/parasol'), await named('rain'), await named('umbrel')]).toEqual([null, other, gitlab, null])
  // the same name at two hosts
  const twin = await s.f.newRepository('umbrella/rain')
  expect([await named('umbrella/rain'), await named('rain')]).toEqual([null, null])
  await db()`update repositories set removed_at = now() where id = ${twin}`
  expect(await named('umbrella/rain')).toBe(gitlab)
})
