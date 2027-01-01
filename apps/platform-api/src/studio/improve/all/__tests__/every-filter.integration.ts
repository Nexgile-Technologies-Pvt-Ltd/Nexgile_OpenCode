/**
 * Each filter and search of the three lists of findings shows what it says (#2215): the findings, their agents, and what an auditor reads. 35 findings of every kind in five projects, one of them a
 * branch, are asked for with every filter alone and with each other one, and compared with what the rows of the whole list say. Run by `bun run test:platform studio/improve/all/__tests__/every-filter`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { StudioAuditedFinding, StudioAgentFinding } from '@nexgile/platform-client'
import type { Person } from '../../../../../test/helpers/two-orgs.ts'
import { promotionsWorld } from '../../../promotions/__tests__/promotions-world.ts'
import { DAY_MS, findingsWorld, type FindingsWorld } from '../../__tests__/findings-world.ts'

setDefaultTimeout(120_000)
const ALL = 'state=new,back,seen,working,repaired,dismissed'
const OPEN = ['new', 'back', 'seen', 'working']
const NAMES = ['The sum is wrong', 'Größe „M“ – 50 % zu groß', 'It is rude', "It says O'Brien_2", 'Straße fehlt', 'C:\\new is read as a line', 'No tool']

let w: FindingsWorld
/** The last one is a branch of the first. */
const projects: string[] = []
let units: string[][]
let owners: string[]
let second: string
let whole: StudioAgentFinding[]

interface Page<T> { rows: T[]; total: number; projects: Array<{ id: string; title: string }> }
async function pagesOf<T extends { id: string }>(path: string, query: string, who: Person = w.A.owner): Promise<Page<T>> {
  for (let [rows, after, total] = [[] as T[], '', null as number | null]; ; ) {
    const page = await w.j.ok(who, 'GET', `${path}?limit=7${query && `&${query}`}${after && `&after=${after}`}`)
    total ??= page.total as number
    rows.push(...(page.findings as T[]))
    if (!page.isMore) return { rows, total, projects: page.projects ?? [] }
    after = rows.at(-1)!.id
  }
}
const list = (query: string, who?: Person) => pagesOf<StudioAgentFinding>('/findings', query, who)

beforeAll(async () => {
  w = await findingsWorld('findingsfilter')
  const { A } = w
  const unit = async (name: string, parentId: string | null): Promise<string> => (await w.j.ok(A.owner, 'POST', '/units', { name, parentId }, 201)).unit.id
  const finance = await unit('Finance', null)
  const [refunds, sales] = [await unit('Refunds of customers', finance), await unit('Sales', null)]
  const notes = [{ kind: 'person', id: A.editor.userId }, { kind: 'role', name: 'Head of refunds' }, null, { kind: 'person', id: A.viewer.userId }]
  for (const [at, place] of [refunds, sales, null, finance].entries()) {
    const id = await w.j.project([{ path: 'agent-package.yaml', content: `format: nexgile.agents/v1\nname: refund\nversion: 0.1.0\ntitle: Refunds ${at}\ndescription: x.\nowner: role:refund-lead\n` },
      ...['refunds', 'letters'].map((agent) => ({ path: `agents/${agent}.yaml`, content: `id: ${agent}\ntitle: ${agent} ${at}\ndescription: A.\ninstructions: |\n  Say.\nmodel: main\nmode: read_only\n` }))])
    projects.push(id)
    if (notes[at]) await w.j.ok(A.owner, 'POST', '/registry/notes', { agents: [{ projectId: id, agent: 'refunds', revision: 0 }], owner: notes[at] })
    await w.j.m.w.t.admin`update studio_projects set title = ${`Refunds ${at}`}, unit_id = ${place} where id = ${id}`
  }
  projects.push(await promotionsWorld({ call: (who, method, path, body) => w.j.call(who!, method, path, body as object) }, A.editor).branch(projects[0]!, 'more-languages'))
  units = [[finance, refunds], [sales], [], [finance], [finance, refunds]]
  owners = [`person:${A.editor.userId}`, 'role:Head of refunds', 'nobody', `person:${A.viewer.userId}`, `person:${A.editor.userId}`]
  second = (await w.j.runtime('Second machine', { link: 14, areas: (w.runtime.areas as object[]).map((one) => ({ ...one })) as never })).id
  for (const id of projects) {
    w.project = id
    await w.look(NAMES.map((name, at) => w.group(name, [1 + at, 2], { agent: at === 6 ? null : at % 2 ? 'letters' : 'refunds' } as never, { kind: 'tone' })))
  }
  await w.j.m.w.t.admin`
    update studio_findings f set kind = (array['goal','tool','value','sources','outdated','tone','slow','dear','other'])[1 + n.n % 9], severity = (array['critical','high','medium','low'])[1 + n.n % 4],
      state = (array['new','seen','working','back','repaired','dismissed'])[1 + n.n % 6], repaired = case when n.n % 6 = 4 then '{"at":"2026-12-01T00:00:00.000Z","by":null,"version":null}'::jsonb end,
      dismissed = case when n.n % 6 = 5 then '{"at":"2026-12-01T00:00:00.000Z","by":null,"why":"x"}'::jsonb end, until = case n.n % 3 when 0 then ${new Date(w.j.m.w.clock.now - DAY_MS)}::date when 1 then ${new Date(w.j.m.w.clock.now)}::date end,
      given_to = case n.n % 5 when 0 then ${A.editor.userId}::uuid when 1 then ${A.viewer.userId}::uuid end, last_at = f.last_at - (n.n % 7) * interval '1 hour',
      runtime_id = case when n.n % 4 = 3 then ${second}::uuid else f.runtime_id end
    from (select id, row_number() over (order by project_id, id) - 1 as n from studio_findings) n where n.id = f.id`
  whole = (await list(ALL)).rows
}, 180_000)
afterAll(() => w?.close(), 60_000)

const branch = () => projects[4]!
const nth = (row: StudioAgentFinding) => projects.indexOf(row.project.id)
const ownerOf = (row: StudioAgentFinding): string => (row.agent === 'refunds' ? owners[nth(row)]! : 'nobody')
/** Who it is given to, else the owner of the agent, else whoever made the project. */
const keeperOf = (row: StudioAgentFinding): string => row.givenTo?.id ?? (ownerOf(row).startsWith('person:') ? ownerOf(row).slice(7) : w.A.editor.userId)
const today = (): string => new Date(w.j.m.w.clock.now).toISOString().slice(0, 10)
const isLate = (row: StudioAgentFinding): boolean => row.until !== null && row.until < today()

type Asked = [query: string, fits: (row: StudioAgentFinding) => boolean]
const filters = (): Asked[] => [
  ...projects.map((id, at): Asked => [`projectId=${id}`, (row) => row.project.id === id || (at === 0 && row.project.id === branch())]),
  ...[w.runtime.id, second].map((id): Asked => [`runtimeId=${id}`, (row) => row.runtime.id === id]),
  ...['refunds', 'letters', 'x'].map((id): Asked => [`agent=${id}`, (row) => row.agent === id]),
  ...['new', 'repaired', 'dismissed', 'back,seen'].map((value): Asked => [`state=${value}`, (row) => value.split(',').includes(row.state)]),
  ...['critical', 'low', 'high,medium'].map((value): Asked => [`severity=${value}`, (row) => value.split(',').includes(row.severity)]),
  ...['goal', 'dear,tone'].map((value): Asked => [`kind=${value}`, (row) => value.split(',').includes(row.kind)]),
  ...[...new Set(units.flat())].map((id): Asked => [`unitId=${id}`, (row) => units[nth(row)]!.includes(id)]),
  ...[...new Set(owners)].map((id): Asked => [`owner=${encodeURIComponent(id)}`, (row) => ownerOf(row) === id]),
  ['late=yes', isLate], ['mine=yes', (row) => keeperOf(row) === w.A.owner.userId], ['needs=yes', () => false], ['proposal=yes', () => false],
  ...['sum', 'SUM IS', 'grösse', 'GROSSE', 'strasse', 'STRASSE', '50 %', '%', '_', "o'brien", 'o’brien_2', '"m" - 50', 'c:\\new', 'tool', '.*'].map((q): Asked => [`q=${encodeURIComponent(q)}`, (row) => lookedFor(row.name).includes(lookedFor(q))]),
]

test('the findings: every filter alone, without those that are over, and with each other one', async () => {
  expect(whole).toHaveLength(35)
  const wrong: string[] = []
  const look = async (query: string, fits: (row: StudioAgentFinding) => boolean) => {
    const [{ rows, total }, want] = [await list(query), whole.filter(fits)]
    if (rows.map(({ id }) => id).join() !== want.map(({ id }) => id).join()) wrong.push(`${query}: ${rows.length} came, and ${want.length} fit${rows.length === want.length ? ', in another order' : ''}`)
    if (total !== want.length) wrong.push(`${query}: it says ${total}, and ${want.length} fit`)
  }
  const isOpen = (row: StudioAgentFinding): boolean => OPEN.includes(row.state)
  await look('', isOpen)
  const asked = filters()
  for (const [query, fits] of asked) {
    await look(query.startsWith('state=') ? query : `${query}&${ALL}`, fits)
    if (!query.startsWith('state=')) await look(query, (row) => fits(row) && isOpen(row))
  }
  // each tenth pair of two different filters
  const pairs = asked.flatMap(([a, f], at) => asked.slice(at + 1).filter(([b]) => a.split('=')[0] !== b.split('=')[0]).map(([b, g]): Asked => [`${a}&${b}`, (row) => f(row) && g(row)])).filter((_, at) => at % 10 === 0)
  for (const [query, fits] of pairs) await look(query.includes('state=') ? query : `${query}&${ALL}`, fits)
  expect(wrong).toEqual([])
  for (const who of [w.A.editor, w.A.viewer]) {
    const all = (await list(ALL, who)).rows
    expect((await list(`mine=yes&${ALL}`, who)).rows.map(({ id }) => id)).toEqual(all.filter((row) => keeperOf(row) === who.userId).map(({ id }) => id))
  }
})

test('the agents: the numbers of each line are those of the list with the same filters', async () => {
  interface Line { project: { id: string; title: string }; agent: string | null; open: Record<string, number>; late: number; mine: number }
  const wrong: string[] = []
  let lines = 0
  for (const query of ['', ...projects.slice(0, 4).map((id) => `projectId=${id}`), ...units[0]!.map((id) => `unitId=${id}`), ...[...new Set(owners)].map((id) => `owner=${encodeURIComponent(id)}`), 'severity=critical', 'severity=high,low', 'kind=tone', 'severity=low&kind=goal']) {
    const { agents } = (await w.j.ok(w.A.owner, 'GET', `/findings/agents?${query}`)) as { agents: Line[] }
    const { rows } = await list(query)
    for (const line of agents) {
      const those = rows.filter((row) => (row.project.id === branch() ? projects[0] : row.project.id) === line.project.id && row.agent === line.agent)
      const [said, are] = [[Object.values(line.open).reduce((a, b) => a + b, 0), line.late, line.mine], [those.length, those.filter(isLate).length, those.filter((row) => keeperOf(row) === w.A.owner.userId).length]]
      if (said.join() !== are.join()) wrong.push(`${query}: ${line.project.title} ${line.agent} says ${said.join(', ')}, and the list has ${are.join(', ')}`)
      lines += those.length > 0 ? 1 : 0
    }
  }
  expect(wrong).toEqual([])
  expect(lines).toBeGreaterThan(30)
})

test('what an auditor reads: the same findings, and those of a branch with their project', async () => {
  const audit = (query: string) => pagesOf<StudioAuditedFinding>('/findings/audit', query)
  const all = await audit('')
  expect(all.rows.map(({ id }) => id)).toEqual(whole.map(({ id }) => id))
  // a project is offered once, also when findings of it and of its branch are there
  expect(all.projects.map(({ id, title }) => [id, title])).toEqual(projects.slice(0, 4).map((id, at) => [id, `Refunds ${at}`]))
  const wrong: string[] = []
  const has = (values: string, value: string): boolean => values.split(',').includes(value)
  const ids = projects.slice(0, 4)
  for (const projectId of [null, ...ids]) for (const state of [null, 'new', 'repaired', 'back,seen']) for (const severity of [null, 'critical', 'high,low']) {
    const query = Object.entries({ projectId, state, severity }).flatMap(([name, value]) => (value === null ? [] : [`${name}=${value}`])).join('&')
    const want = whole.filter((row) => (projectId === null || row.project.id === projectId || (projectId === projects[0] && row.project.id === branch())) && (state === null || has(state, row.state)) && (severity === null || has(severity, row.severity)))
    const got = await audit(query)
    if (got.rows.map(({ id }) => id).join() !== want.map(({ id }) => id).join() || got.total !== want.length) wrong.push(`${query}: ${got.rows.length} came, it says ${got.total}, and ${want.length} fit`)
  }
  expect(wrong).toEqual([])
})

const fileOf = async (query: string) => {
  const { status, text, headers } = await w.j.call(w.A.owner, 'GET', `/findings/audit/csv?${query}`)
  expect(status).toBe(200)
  return { ids: text.split('\r\n').slice(1, -1).map((line) => line.split(',')[0]!), name: headers.get('content-disposition')! }
}

test('the file of the auditor has what the list has, with each filter', async () => {
  for (const query of ['', 'state=new', 'state=back,seen&severity=high,low', `projectId=${projects[0]}`, `projectId=${projects[1]}&severity=critical`, 'state=dismissed&severity=critical&projectId=' + projects[2]]) {
    const { ids, name } = await fileOf(query)
    expect([query, ids]).toEqual([query, (await pagesOf<StudioAuditedFinding>('/findings/audit', query)).rows.map(({ id }) => id)])
    expect(name).not.toContain('first')
  }
})

test('of 210 projects a filter offers 200, and the chosen one is among them', async () => {
  const { t: { admin } } = w.j.m.w
  const id = `('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))`
  await admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    for (const [table, more] of [['studio_projects', `'id', ${id}, 'title', 'Zone ' || lpad(n::text, 3, '0')`], ['studio_findings', `'id', gen_random_uuid(), 'group_id', gen_random_uuid(), 'project_id', ${id}`]] as const) {
      const of = table === 'studio_projects' ? projects[0]! : whole.find((row) => nth(row) === 0 && row.agent === 'refunds')!.id
      await tx.unsafe(`insert into ${table} select (jsonb_populate_record(null::${table}, to_jsonb(r) || jsonb_build_object(${more}))).* from ${table} r cross join generate_series(1, 205) n where r.id = '${of}'`)
    }
  })
  const last = '00000000-0000-4000-8000-000000000205'
  for (const path of ['/findings/agents', '/findings/audit']) {
    const offered = async (query: string): Promise<string[]> => (await w.j.ok(w.A.owner, 'GET', `${path}${query}`)).projects.map(({ title }: { title: string }) => title)
    const all = await offered('')
    expect([path, all.length, all.includes('Zone 205')]).toEqual([path, 200, false])
    const chosen = await offered(`?projectId=${last}`)
    expect([path, chosen.length, chosen[0], new Set(chosen).size]).toEqual([path, 200, 'Zone 205', 200])
    expect((await offered(`?projectId=${projects[1]}`)).filter((title) => title === 'Refunds 1')).toHaveLength(1)
  }
  await admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`
    await tx`delete from studio_findings where project_id::text like '00000000-0000-4000-8000-%'`
    await tx`delete from studio_projects where id::text like '00000000-0000-4000-8000-%'`
  })
})

test('with more findings than anybody reads, each number and each page is still right, and the file says how many it has', async () => {
  const { t: { admin }, deps } = w.j.m.w
  await admin`insert into studio_findings select (jsonb_populate_record(null::studio_findings, to_jsonb(f) || jsonb_build_object('id', left(f.id::text, 24) || lpad(to_hex(n), 12, '0'), 'group_id', gen_random_uuid()))).* from studio_findings f, generate_series(1, 1500) n`
  // a sentence is bound to the id of its row: for a copy, to the id of the first one
  const keys = deps.keys as { decryptForOrg: typeof deps.keys.decryptForOrg }
  const [decrypt, first] = [keys.decryptForOrg.bind(keys), new Map(whole.map(({ id }) => [id.slice(0, 24), id]))]
  keys.decryptForOrg = (tx, of, value) => decrypt(tx, { ...of, id: first.get(of.id.slice(0, 24)) ?? of.id }, value)
  const page = async (query: string) => (await w.j.ok(w.A.owner, 'GET', `/findings?${query}`)) as { findings: StudioAgentFinding[]; total: number; states: Record<string, number>; isMore: boolean }
  const many = (fits: (row: StudioAgentFinding) => boolean): number => whole.filter(fits).length * 1_501
  for (const [query, fits] of filters().filter(([query]) => !/^(state|q)=/.test(query))) {
    const { total, states } = await page(`${query}&limit=1`)
    expect([query, total, states]).toEqual([query, many((row) => fits(row) && OPEN.includes(row.state)), Object.fromEntries(['new', 'back', 'seen', 'working', 'repaired', 'dismissed'].map((state) => [state, many((row) => fits(row) && row.state === state)]))])
  }
  for (const state of ['new', 'seen', 'repaired', 'dismissed,back']) {
    const { findings, total, isMore } = await page(`state=${state}&severity=low&limit=50`)
    const count = many((row) => state.split(',').includes(row.state) && row.severity === 'low')
    expect([state, total, findings.length, isMore, findings.every((row) => state.split(',').includes(row.state) && row.severity === 'low')]).toEqual([state, count, Math.min(count, 50), count > 50, true])
  }
  // also a word is looked for in the last of them
  expect((await page(`q=sum&${ALL}&limit=1`)).total).toBe(many((row) => row.name.includes('sum')))
  const [{ ids, name }, { total }] = [await fileOf(''), await w.j.ok(w.A.owner, 'GET', '/findings/audit?limit=1') as { total: number }]
  expect([ids.length, total]).toEqual([50_000, 35 * 1_501])
  expect(name).toContain(`-first-50000-of-${total}.csv`)
  expect((await fileOf('state=new')).name).not.toContain('first')
})
