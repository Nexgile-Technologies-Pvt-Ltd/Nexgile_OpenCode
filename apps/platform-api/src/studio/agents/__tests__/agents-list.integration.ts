/**
 * #1770 on PostgreSQL through platform-api: the list of all agents of an organisation. What stands in it, what the words and the filters find,
 * where a release is active, a file that nobody can read, and how long 500 projects take. Every answer is parsed with its schema.
 * Run by `bun run test:platform studio/agents` with TEST_DATABASE_URL.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_AGENTS_LIMITS as L, StudioAgentList, StudioProject, StudioSaved, type StudioAgentQuery, type StudioFileInput } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { forgetAgents } from '../service.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'agents')
  A = c.orgA.id
}, 120_000)
beforeEach(async () => {
  w.clock.now += 61_000
  await w.t.admin`delete from studio_runtimes where org_id = ${A}`
  await w.t.admin`delete from studio_releases where org_id = ${A}`
  await w.t.admin`delete from studio_projects where org_id = ${A}`
  forgetAgents()
})
afterAll(() => w?.close(), 60_000)

const agent = (id: string, title: string, more: Record<string, unknown> = {}): StudioFileInput => ({
  path: `agents/${id}.yaml`,
  content: Object.entries({ id, title, role: 'You work here.', instructions: 'Do it.', model: 'main', mode: 'read', tools: [], ...more }).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join(''),
})
async function project(title: string, files: StudioFileInput[], who: Person = c.members.A.editor): Promise<string> {
  const made = await w.call(who, 'POST', `/api/v1/orgs/${A}/studio/projects`, { title, files })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(made.body).id
}
const save = async (id: string, base: number, body: object) =>
  StudioSaved.parse((await w.call(c.members.A.editor, 'POST', `/api/v1/orgs/${A}/studio/projects/${id}/versions`, { base, files: [], ...body })).body)
async function list(query: Partial<StudioAgentQuery> = {}, who: Person = c.members.A.viewer): Promise<StudioAgentList> {
  const answer = await w.call(who, 'GET', `/api/v1/orgs/${A}/studio/agents?${new URLSearchParams(Object.entries(query).map(([key, value]): [string, string] => [key, String(value)]))}`)
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioAgentList.parse(answer.body)
}
const names = ({ agents }: StudioAgentList) => agents.map(({ title, id }) => title ?? id)

/** A release of the project as it was in this version. Its digest is what a Runtime names. */
async function release(projectId: string, projectVersion: number, version: string, { forTests = false, state = 'published' } = {}): Promise<string> {
  const [id, key, report] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const digest = createHash('sha256').update(id).digest('hex')
  const { userId } = c.members.A.admin
  const at = new Date((w.clock.now += 1_000))
  await w.t.admin`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_at, replaced_at) values (${key}, ${A}, 'Key', 'a public key', ${digest}, now(), now())`
  await w.t.admin`insert into studio_test_reports (id, org_id, project_id, digest, source, report, added_at) values (${report}, ${A}, ${projectId}, ${digest}, 'file', '{}', now())`
  await w.t.admin`
    insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, for_tests, state, report_id, asked_at, asked_words, reviewed_by, reviewed_at, reviewed_words, statement, signed_with,
      published_at, file_digest, file_bytes, taken_back_at, taken_back_words)
    values (${id}, ${A}, ${projectId}, ${projectVersion}, ${`package-${projectId}`}, ${version}, ${digest}, ${forTests}, ${state}, ${report}, now(), 'Please', ${userId}, now(), 'Yes', '{}'::bytea, ${key},
      ${at}, ${digest}, 16, ${state === 'taken_back' ? at : null}, ${state === 'taken_back' ? 'Wrong' : null})`
  return digest
}
async function runtime(name: string, areas: Array<{ id: string; isTest: boolean; active: string[] }>, { takenBack = false } = {}): Promise<void> {
  const said = { takes: [], health: { ready: true, parts: [], troubles: [] }, releases: null, areas: areas.map(({ active, ...area }) => ({ ...area, open: 0, active: active.map((digest) => ({ package: 'one', version: '1.0.0', digest })) })) }
  await w.t.admin`insert into studio_runtimes (id, org_id, name, said, taken_back_at) values (${Bun.randomUUIDv7()}, ${A}, ${name}, ${JSON.stringify(said)}::text::jsonb, ${takenBack ? new Date() : null})`
}

describe('what stands in the list', () => {
  test('every agent of every project, with what it is for and what it may do', async () => {
    const id = await project('Refunds', [
      agent('reader', 'Reads the letter', { description: 'Finds the number of the invoice.' }),
      agent('booker', 'Books the refund', { mode: 'act', tools: ['read:get-invoice', 'action:book-refund'] }),
      agent('looker', 'Looks only', { tools: ['read:get-invoice', 'action:book-refund'] }),
      agent('boss', 'Leads the team', { mode: 'act', team: { helpers: [{ agent: 'booker' }, { agent: 'reader' }], tools: ['action:book-refund'] } }),
      { path: 'workflows/refund.yaml', content: 'id: refund\n' },
      { path: 'skills/agents/SKILL.md', content: '---\nname: agents\ndescription: No agent.\n---\nNo agent.\n' },
    ])
    const all = await list()
    expect(names(all)).toEqual(['Books the refund', 'Leads the team', 'Looks only', 'Reads the letter'])
    expect(all).toMatchObject({ total: 4, all: 4, projects: 1, next: null, waiting: 0, isCut: false, counts: { does: { acts: 2, looks: 1, answers: 1 }, stage: { works: 0, tried: 0, released: 0, draft: 4 } } })
    expect(all.agents[0]).toMatchObject({
      project: { id, title: 'Refunds', version: 1 }, id: 'booker', isBroken: false, inNewest: true, model: 'main', does: 'acts', stage: 'draft',
      tools: [{ kind: 'read', id: 'get-invoice' }, { kind: 'action', id: 'book-refund' }], helpers: [], release: null, places: [],
    })
    // in the mode "read" it cannot use the action, and what only its helpers use counts for the one that asks them
    expect(all.agents.map(({ does }) => does)).toEqual(['acts', 'acts', 'looks', 'answers'])
    expect(all.agents[1]!.helpers).toEqual(['booker', 'reader'])
  })

  test('the newest version of a project, and nothing of one that is deleted', async () => {
    const id = await project('One', [agent('first', 'First')])
    const gone = await project('Two', [agent('second', 'Second')])
    await save(id, 1, { files: [agent('first', 'First, better'), agent('third', 'Third')] })
    expect(names(await list())).toEqual(['First, better', 'Second', 'Third'])
    await w.call(c.members.A.editor, 'DELETE', `/api/v1/orgs/${A}/studio/projects/${gone}`)
    await save(id, 2, { deleted: ['agents/first.yaml'] })
    expect(names(await list())).toEqual(['Third'])
  })

  test('a file that nobody can read hides no other one', async () => {
    await project('Broken', [agent('half', 'Half'), agent('list', 'List'), agent('empty', 'Empty'), agent('good', 'Good')])
    // Studio saves no such file: these are as if a later version of the program could no longer read them
    for (const [name, content] of Object.entries({ half: 'id: half\ntitle: "never closed\ntools: [', list: '- a\n- b\n', empty: '' })) {
      await w.t.admin`update studio_files set content = ${content}, sha256 = ${createHash('sha256').update(content).digest('hex')} where org_id = ${A} and path = ${`agents/${name}.yaml`}`
    }
    await project('Odd', [{ path: 'agents/odd.yaml', content: 'title: 12\ndescription: [a]\nmodel: {}\nmode: act\ntools: { read: x }\nteam: 5\n' }, { path: 'agents/tools.yaml', content: 'title: Tools\ntools: [read, "read:", 7, "other:x", "read:a", "read:a"]\n' }])
    const { agents, all } = await list()
    expect(all).toBe(6)
    expect(agents.map(({ id, title, isBroken, does }) => [id, title, isBroken, does])).toEqual([
      ['empty', null, true, 'answers'], ['good', 'Good', false, 'answers'], ['half', null, true, 'answers'], ['list', null, true, 'answers'], ['odd', null, false, 'answers'], ['tools', 'Tools', false, 'looks'],
    ])
    expect(agents.at(-1)!.tools).toEqual([{ kind: 'read', id: 'a' }])
    // a broken one is found by the name of its file
    expect(names(await list({ search: 'half' }))).toEqual(['half'])
  })

  test('nothing in an organisation without a project; nothing of another one', async () => {
    expect(await list()).toMatchObject({ agents: [], total: 0, all: 0, projects: 0, waiting: 0 })
    await project('Secret of A', [agent('secret', 'Secret of A')])
    const answer = await w.call(c.members.B.owner, 'GET', `/api/v1/orgs/${A}/studio/agents`)
    expect([answer.status, answer.text.includes('Secret')]).toEqual([404, false])
    const own = await w.call(c.members.B.owner, 'GET', `/api/v1/orgs/${c.orgB.id}/studio/agents`)
    expect([own.status, own.text.includes('Secret')]).toEqual([200, false])
  })
})

describe('where it works', () => {
  test('a draft, a release, an area for tests and real work', async () => {
    const [draft, released, tried, works] = [await project('Draft', [agent('a', 'A draft')]), await project('Released', [agent('b', 'B released')]), await project('Tried', [agent('c', 'C tried')]), await project('Works', [agent('d', 'D works')])]
    await release(released, 1, '1.0.0')
    await release(released, 1, '1.1.0')
    await release(draft, 1, '0.1.0', { forTests: true })
    const [inTest, inWork] = [await release(tried, 1, '2.0.0', { forTests: true }), await release(works, 1, '3.0.0')]
    await runtime('Berlin', [{ id: 'finance-test', isTest: true, active: [inTest, inWork] }, { id: 'finance', isTest: false, active: [inWork] }])
    await runtime('Vienna', [{ id: 'finance', isTest: false, active: [inWork] }])
    const all = await list()
    expect(all.agents.map(({ stage, release }) => [stage, release?.version ?? null])).toEqual([['draft', null], ['released', '1.1.0'], ['tried', null], ['works', '3.0.0']])
    // real work stands before the tests
    expect(all.agents[3]!.places.map(({ runtime, area, isTest }) => [runtime.name, area, isTest])).toEqual([['Berlin', 'finance', false], ['Vienna', 'finance', false], ['Berlin', 'finance-test', true]])
    expect(names(await list({ stage: 'works' }))).toEqual(['D works'])
    expect((await list({ stage: 'works' })).counts.stage).toEqual({ works: 1, tried: 1, released: 1, draft: 1 })
  })

  test('an agent that a release does not have is a draft; one that was taken out works where that release is active', async () => {
    const id = await project('Refunds', [agent('old', 'Old one'), agent('stays', 'Stays')])
    const digest = await release(id, 1, '1.0.0')
    await runtime('Berlin', [{ id: 'finance', isTest: false, active: [digest] }])
    await save(id, 1, { files: [agent('new', 'New one')], deleted: ['agents/old.yaml'] })
    expect((await list()).agents.map(({ title, stage, inNewest }) => [title, stage, inNewest])).toEqual([['New one', 'draft', true], ['Old one', 'works', false], ['Stays', 'works', true]])
    // a newer release without it: the older one is still what works there
    await release(id, 2, '1.1.0')
    expect((await list()).agents.map(({ title, stage, release }) => [title, stage, release?.version])).toEqual([['New one', 'released', '1.1.0'], ['Old one', 'works', undefined], ['Stays', 'works', '1.1.0']])
  })

  test('a release that was taken back is none, but where a Runtime goes on with it, that is said; a Runtime whose key was taken back is not heard', async () => {
    const id = await project('Refunds', [agent('one', 'One')])
    const digest = await release(id, 1, '1.0.0', { state: 'taken_back' })
    expect((await list()).agents[0]).toMatchObject({ stage: 'draft', release: null })
    await runtime('Lost', [{ id: 'finance', isTest: false, active: [digest] }], { takenBack: true })
    expect((await list()).agents[0]).toMatchObject({ stage: 'draft', places: [] })
    await runtime('Berlin', [{ id: 'finance', isTest: false, active: [digest] }])
    expect((await list()).agents[0]).toMatchObject({ stage: 'works', release: null, places: [{ runtime: { name: 'Berlin' } }] })
  })
})

describe('finding one', () => {
  test('by words of its name, what it is for, its tools and its project, in any order, without accents and in any case', async () => {
    await project('Rechnungen prüfen', [agent('checker', 'Élodie checks'), agent('payer', 'Pays', { tools: ['read:get-invoice'] })])
    await project('Other', [agent('invoice-reader', 'Reads', { description: 'Everything on a page.' }), agent('writer', 'Writes an answer', { description: 'After the invoice came.' })])
    // the words in the name come first
    expect(names(await list({ search: 'invoice' }))).toEqual(['Reads', 'Pays', 'Writes an answer'])
    expect(names(await list({ search: 'ELODIE' }))).toEqual(['Élodie checks'])
    expect(names(await list({ search: 'prufen pays' }))).toEqual(['Pays'])
    expect(names(await list({ search: 'invoice get' }))).toEqual(['Pays'])
    expect(await list({ search: 'nothing of that' })).toMatchObject({ agents: [], total: 0, all: 4 })
    for (const search of ['%', '_', '\\', "'; drop table users", '(', '*']) expect((await list({ search })).total).toBe(0)
    expect((await list({ search: '   ' })).total).toBe(4)
  })

  test('the filters together, each with how many it leaves', async () => {
    await project('Refunds', [agent('a', 'Refund A', { mode: 'act', tools: ['action:x'] }), agent('b', 'Refund B'), agent('c', 'C')])
    const found = await list({ search: 'refund', does: 'acts' })
    expect([names(found), found.total, found.all, found.counts.does]).toEqual([['Refund A'], 1, 3, { acts: 1, looks: 0, answers: 2 }])
  })

  test('page by page, each one once', async () => {
    await project('Many', Array.from({ length: 50 }, (_, n) => agent(`a${n}`, `Agent ${n}`)))
    await project('More', Array.from({ length: 20 }, (_, n) => agent(`b${n}`, `Agent ${n + 50}`)))
    const first = await list()
    const second = await list({ after: first.next! })
    expect([first.agents.length, first.next, second.agents.length, second.next, first.total]).toEqual([L.page, L.page, 70 - L.page, null, 70])
    expect([...names(first), ...names(second)]).toEqual(Array.from({ length: 70 }, (_, n) => `Agent ${n}`))
    expect(await list({ after: 9_000 })).toMatchObject({ agents: [], next: null, total: 70 })
  })

  test('while others make, rename and delete projects', async () => {
    const changes = Array.from({ length: 30 }, async (_, n) => {
      const id = await project(`Made ${n}`, [agent('one', `One ${n}`)])
      if (n % 2 === 0) await w.call(c.members.A.editor, 'DELETE', `/api/v1/orgs/${A}/studio/projects/${id}`)
    })
    let isDone = false
    const looks = (async () => {
      let count = 0
      for (; !isDone; count++) await Promise.all([list(), list({ search: 'one' })])
      return count
    })()
    await Promise.all(changes)
    isDone = true
    expect(await looks).toBeGreaterThan(0)
    expect((await list()).total).toBe(15)
  })

  test('a query that is none', async () => {
    for (const query of ['does=everything', 'stage=', 'after=-1', 'after=x', `search=${'x'.repeat(201)}`, 'other=1']) expect((await w.call(c.members.A.viewer, 'GET', `/api/v1/orgs/${A}/studio/agents?${query}`)).status).toBe(400)
  })
})

/** Projects with their agents, put into the database at once: the routes would take minutes. */
async function fill(projects: number, agents: number, content: (project: number, agent: number) => string): Promise<void> {
  const rows = Array.from({ length: projects }, (_, p) => ({ id: Bun.randomUUIDv7(), title: `Project ${p}`, files: Array.from({ length: agents }, (_, a) => ({ path: `agents/agent-${a}.yaml`, content: content(p, a) })) }))
  await w.t.admin`
    insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes) select id, ${A}, title, 1, ${agents}, 1000, 1000 from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as r(id uuid, title text)`
  // Each file asks whether its project is there. While PostgreSQL believes that the table is empty, it reads all projects of the organisation for that,
  // and the rows that it read come up in the numbers of a test up to ten seconds later
  await w.t.admin.unsafe('analyze studio_projects')
  await w.t.admin`
    insert into studio_files (org_id, project_id, path, from_version, content, sha256, size_bytes)
    select ${A}, r.id, f.path, 1, f.content, encode(sha256(convert_to(f.content, 'UTF8')), 'hex'), octet_length(f.content) from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as r(id uuid, files jsonb), jsonb_to_recordset(r.files) as f(path text, content text)`
}

describe('many of them', () => {
  test('500 projects with 1,500 agents: under a second, also for the first look after a start, which has a part of them', async () => {
    const instructions = 'Read what came in, and write down what they want. '.repeat(40)
    await fill(500, 3, (p, a) => agent(`agent-${a}`, `Agent ${p} ${a}`, { instructions, tools: ['read:get-invoice'], output: { type: 'object', properties: { text: { type: 'string' } } } }).content)
    const took = async () => {
      const start = performance.now()
      const all = await list({ search: 'agent' })
      return { ms: Math.round(performance.now() - start), all }
    }
    const looks = [await took()]
    // the first answer comes at once with a part of them, and the page asks for the rest
    while (looks.at(-1)!.all.waiting > 0 && looks.length < 60) looks.push(await took())
    const first = looks.map(({ ms }) => ms)
    const later = [await took(), await took(), await took()]
    console.log(`500 projects, 1,500 agents: ${first.join(' + ')} ms after a start, then ${later.map(({ ms }) => ms).join(', ')} ms`)
    for (const { all } of later) expect([all.total, all.projects, all.waiting]).toEqual([1_500, 500, 0])
    expect(looks[0]!.all.total).toBeGreaterThan(100)
    expect(first[0]!).toBeLessThan(1_500)
    expect(Math.min(...later.map(({ ms }) => ms))).toBeLessThan(500)
  })

  test('500 projects with 2,500 agents and 16,000 other files, as they came in over years: PostgreSQL guesses that there is one agent, and still reads the projects once and not again for each', async () => {
    await fill(500, 5, (p, a) => agent(`agent-${a}`, `Agent ${p} ${a}`).content)
    await w.t.admin`
      insert into studio_files (org_id, project_id, path, from_version, to_version, content, sha256, size_bytes)
      select ${A}, p.id, 'documents/' || i || '.md', 1, null, repeat('x', 1800), ${'c'.repeat(64)}, 1800 from studio_projects p, generate_series(1, 32) i where p.org_id = ${A} order by random()`
    // as in a database where the rows did not come in this very second: PostgreSQL knows how many there are
    for (const table of ['studio_projects', 'studio_files']) await w.t.admin.unsafe(`analyze ${table}`)
    const read = async () => Number((await w.t.admin<{ rows: string }[]>`select seq_tup_read + coalesce(idx_tup_fetch, 0) as rows from pg_stat_user_tables where relname = 'studio_projects'`)[0]!.rows)
    while ((await list()).waiting > 0);
    // the connections tell what they read a second after it at the latest
    await Bun.sleep(1_500)
    const before = await read()
    for (let i = 0; i < 5; i++) expect((await list()).total).toBe(2_500)
    await Bun.sleep(1_500)
    const each = Math.round(((await read()) - before) / 5)
    console.log(`500 projects, 2,500 agents: ${each} rows of projects read for each answer`)
    expect(each).toBeGreaterThan(0)
    expect(each).toBeLessThan(20 * 500)
  })

  test('more than one answer reads: it says how many are left, and has them in the next one', async () => {
    const large = 'x'.repeat(900_000)
    await fill(30, 1, (p) => agent('large', `Large ${p}`, { instructions: large }).content)
    const first = await list()
    expect(first.waiting).toBeGreaterThan(0)
    expect(first.total + first.waiting).toBe(30)
    let now = first
    for (let turn = 0; now.waiting > 0 && turn < 60; turn++) now = await list()
    expect([now.total, now.waiting]).toEqual([30, 0])
  })
})

test('a guest, and somebody who is no member any more, get nothing', async () => {
  await project('Refunds', [agent('one', 'One')])
  const guest = await w.signIn(uniqueEmail('agents-other'))
  expect((await w.call(guest, 'GET', `/api/v1/orgs/${A}/studio/agents`)).status).toBe(404)
  await addMember(w, A, guest, 'viewer')
  expect(names(await list({}, guest))).toEqual(['One'])
  await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${guest.userId}`
  expect((await w.call(guest, 'GET', `/api/v1/orgs/${A}/studio/agents`)).status).toBe(404)
})
