/**
 * BLD-3 (#2202) on PostgreSQL through platform-api: what an agent is like stands in its package, and the list finds it by that. 100 filters made by
 * chance leave the same agents as a look into what the packages were made of; each filter for itself; and how long 2,000 agents take.
 * Run by `bun run test:platform studio/registry` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  STUDIO_AGENT_CAN, STUDIO_AGENT_STARTS, StudioRegistryView, type StudioAgentAnswer, type StudioAgentCan, type StudioAgentStart, type StudioFileInput, type StudioRegistryOwn,
} from '@nexgile/platform-client'
import { agent, names, OUTSIDE, registryWorld, type RegistryWorld } from './registry-world.ts'

setDefaultTimeout(120_000)

const DAY_MS = 86_400_000
let r: RegistryWorld
beforeAll(async () => { r = await registryWorld('registry-facts') }, 120_000)
beforeEach(() => r.empty())
afterAll(() => r?.w.close(), 60_000)

const file = (path: string, value: unknown): StudioFileInput => ({ path, content: JSON.stringify(value) })
const text = { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] }
const fields = { type: 'object', properties: { answer: { type: 'string' }, amount: { type: 'string', format: 'decimal' } } }
const letter = { type: 'object', properties: { letters: { type: 'array', items: { type: 'object', properties: { scan: { type: 'string', format: 'file' } } } } } }
const workflow = (id: string, triggers: string[], steps: unknown[]) => file(`workflows/${id}.yaml`, { id, title: id, triggers: triggers.map((kind, nth) => ({ id: `t${nth}`, kind })), steps })
const asks = (agent: string, kind = 'agent', more: object = {}) => ({ id: `ask-${agent}`, kind, agent, ...more })
/** All answers until every file was read. */
async function read(query: Record<string, string | readonly string[]> = {}) {
  let list = await r.list(query)
  while (list.waiting > 0) list = await r.list(query)
  return list
}
const facts = async (name: string) => ((await read({ search: name })).items[0] as StudioRegistryOwn).facts!
const dated = (project: string, version: number, day: string) => r.w.t.admin`update studio_versions set created_at = ${`${day}T12:00:00Z`}::timestamptz where org_id = ${r.A} and project_id = ${project} and version = ${version}`

describe('what stands in a package', () => {
  test('what begins an agent: the starts of each workflow with a step for it, also deep in one and through another workflow; a chat; another agent', async () => {
    await r.project('Refunds', [
      agent('deep', 'Works deep in a loop'), agent('called', 'Works in a workflow that is called'), agent('talks', 'Talks', { chat: { open_to: ['role:employee'] } }), agent('helps', 'Helps'),
      agent('asks', 'Asks', { team: { helpers: [{ agent: 'helps' }, { agent: 'far', package: 'others' }] } }), agent('open', 'Is open to others', { open_to: ['offers'] }), agent('idle', 'Does nothing'), agent('after', 'Works after a failure'),
      workflow('first', ['manual', 'schedule'], [{ id: 'c', kind: 'choose', branches: [{ id: 'b', steps: [{ id: 'e', kind: 'each', steps: [asks('deep')] }] }] }, { id: 'w', kind: 'workflow', workflow: 'second' }]),
      workflow('second', ['api'], [asks('called', 'improve'), { id: 'again', kind: 'workflow', workflow: 'third' }]),
      // it calls the first one again: a circle ends
      workflow('third', ['app'], [{ id: 'back', kind: 'workflow', workflow: 'first' }, { id: 'other', kind: 'workflow', package: 'others', workflow: 'second' }]),
      file('workflows/fourth.yaml', { id: 'fourth', triggers: [{ kind: 'event' }], steps: [], on_failure: { steps: [asks('after', 'plan')] } }),
    ])
    expect((await facts('Works deep')).starts).toEqual(['hand', 'schedule', 'event', 'program'])
    expect((await facts('Works in a workflow')).starts).toEqual(['hand', 'schedule', 'event', 'program'])
    expect((await facts('Talks')).starts).toEqual(['chat'])
    expect((await facts('Helps')).starts).toEqual(['agent'])
    expect((await facts('Asks')).starts).toEqual([])
    expect((await facts('Is open')).starts).toEqual(['agent'])
    expect((await facts('Works after')).starts).toEqual(['event'])
    expect((await facts('Does nothing')).starts).toEqual([])
  })

  test('what an agent can do: by its own file, by its tools, and by the steps in which it works', async () => {
    const readFile = (id: string, call: object) => file(`ontology/reads/${id}.yaml`, { id, title: id, call })
    await r.project('Refunds', [
      agent('a', 'Own file', { input: letter, memory: { about: 'customer' }, calculate: { seconds: 5 }, write_files: { kinds: ['docx'] } }),
      agent('b', 'By tools', { tools: ['read:folder', 'read:find', 'read:look', 'read:plain', 'read:nothing', 'action:keep'] }),
      agent('c', 'By a step'), agent('d', 'With a workbench of a step'), agent('e', 'Plain', { tools: ['read:plain', 'rule:limit'] }), agent('f', 'Own workbench', { workbench: { packages: [] } }), agent('g', 'Repairs', { workbench: { repositories: [{ connection: 'code', repository: 'acme/shop' }] } }), agent('h', 'Repairs in a step'),
      readFile('folder', { files_in: '/letters' }), readFile('find', { search: 'letters', limit: 3 }), readFile('look', { browse: '${input.address}' }), readFile('plain', { method: 'GET', path: '/invoices' }), file('ontology/actions/keep.yaml', { id: 'keep', call: { put: '${input.letter}' } }),
      workflow('one', ['manual'], [asks('c', 'computer', { browser: { sites: ['a.example.test'] }, files: true, commands: { seconds: 5 } }), asks('d', 'workbench'), asks('h', 'workbench', { workbench: { repositories: [{ connection: 'code', repository: '${input.repository}' }] } })]),
    ])
    expect((await facts('Own file')).can).toEqual(['files', 'write_files', 'code', 'memory'])
    expect((await facts('By tools')).can).toEqual(['files', 'search', 'write_files', 'browser'])
    expect((await facts('By a step')).can).toEqual(['files', 'write_files', 'browser', 'code', 'shell'])
    expect((await facts('With a workbench')).can).toEqual(['code', 'shell'])
    expect((await facts('Plain')).can).toEqual([])
    expect((await facts('Own workbench')).can).toEqual(['code', 'shell'])
    expect((await facts('Repairs')).can).toEqual(['code', 'shell', 'repositories'])
    expect((await facts('Repairs in a step')).can).toEqual(['code', 'shell', 'repositories'])
    // the page of the agent names a workflow with a workbench too
    const { project: { id } } = ((await r.one('With a workbench of a step')) as StudioRegistryOwn).agent
    expect((await r.call(r.viewer, 'GET', `/agents/${id}/d`)).body).toMatchObject({ usedBy: [{ kind: 'workflow', id: 'one' }], item: { facts: { can: ['code', 'shell'], starts: ['hand'] } } })
  })

  test('the shape of the answer and the language; a file with mistakes, or none that can be read, breaks nothing', async () => {
    await r.project('Refunds', [
      agent('a', 'Free words', { output: text }), agent('b', 'Several fields', { output: fields, write_files: { kinds: ['docx'] } }), agent('c', 'One of a few', { output: { type: 'object', properties: { says: { type: 'string', enum: ['yes', 'no'] } } } }), agent('d', 'No answer yet'),
      agent('e', 'Deutsch', { role: 'Du hilfst im Team der Buchhaltung.', instructions: 'Lies den Brief und sag, was der Kunde von uns will. Wenn du es nicht weißt, dann sag das.' }), agent('f', 'Short', { role: '-', instructions: '42' }),
      agent('g', 'Crooked', { team: 'all', open_to: 7, chat: false, output: [], input: { properties: { x: null } }, tools: [null, 'read:x'] }), { path: 'workflows/list.yaml', content: '[1, 2]' }, { path: 'ontology/reads/x.yaml', content: 'call: 7' },
    ])
    expect((await facts('Free words')).answer).toEqual(['text'])
    expect((await facts('Several fields')).answer).toEqual(['object', 'file'])
    expect((await facts('One of a few')).answer).toEqual(['object'])
    expect(await facts('No answer yet')).toMatchObject({ answer: [], language: 'en' })
    expect((await facts('Deutsch')).language).toBe('de')
    expect((await facts('Short')).language).toBeNull()
    expect(await facts('Crooked')).toMatchObject({ answer: [], can: [], starts: [] })
    const list = await read()
    expect(list.choices.languages).toEqual([{ language: 'en', count: 5 }, { language: 'de', count: 1 }, { language: 'none', count: 1 }])
    expect(names(await read({ language: 'none' }))).toEqual(['Short'])
  })

  test('when it came and when it changed: a change of another file is none, and a file that comes back has its first day', async () => {
    const id = await r.project('Refunds', [agent('old', 'Old'), agent('gone', 'Gone')])
    await dated(id, 1, '2026-01-10')
    await r.save(id, 1, { files: [agent('new', 'New'), agent('old', 'Old', { model: 'small' })], deleted: ['agents/gone.yaml'] })
    await dated(id, 2, '2026-06-30')
    await r.save(id, 2, { files: [agent('gone', 'Gone', { model: 'small' })] })
    await dated(id, 3, '2026-07-01')
    const dates = async (name: string) => { const { madeAt, changedAt } = await r.one(name); return [madeAt?.slice(0, 10), changedAt?.slice(0, 10)] }
    await read()
    expect(await dates('Old')).toEqual(['2026-01-10', '2026-06-30'])
    expect(await dates('New')).toEqual(['2026-06-30', '2026-06-30'])
    expect(await dates('Gone')).toEqual(['2026-01-10', '2026-07-01'])
    const left = async (query: Record<string, string>) => names(await r.list(query))
    // both days belong to it
    expect(await left({ made: '2026-01-10..2026-06-29' })).toEqual(['Gone', 'Old'])
    expect(await left({ made: '2026-06-30..' })).toEqual(['New'])
    expect(await left({ changed: '..2026-06-30' })).toEqual(['New', 'Old'])
    expect(await left({ changed: '2026-07-01..2026-07-01', made: '..2026-02-01' })).toEqual(['Gone'])
    // the days are those of whoever asks: at that moment it was one day later in Kiritimati, and nobody has another list for a zone that is none
    const [there] = [(await r.one('New')).madeAt!]
    expect(there).toStartWith('2026-06-30T12:')
    expect(await left({ made: '2026-07-01..', timeZone: 'Pacific/Kiritimati' })).toEqual(['New'])
    expect(await left({ made: '..2026-06-30', timeZone: 'Pacific/Kiritimati' })).toEqual(['Gone', 'Old'])
    expect((await r.call(r.owner, 'GET', '?made=2026-07-01..&timeZone=Nowhere')).status).toBe(400)
    expect(await left({ sort: 'changed' })).toEqual(['Gone', 'New', 'Old'])
    expect(await left({ sort: 'made' })).toEqual(['New', 'Gone', 'Old'])
  })
})

describe('what is at work', () => {
  test('the version at work, the newest, an older one, exactly one; an agent in two projects; one that is only in a Runtime', async () => {
    const [one, two] = [await r.project('One', [agent('booker', 'Books')]), await r.project('Two', [agent('booker', 'Books too')])]
    const [old, next] = [await r.release(one, '1.8.0'), await r.release(one, '1.9.0')]
    const other = await r.release(two, '1.10.0')
    await r.runtime('Berlin', [{ id: 'finance', active: [old, other] }, { id: 'trial', isTest: true, active: [next] }])
    expect(await facts('Books')).toMatchObject({ versions: ['1.8.0'], newer: '1.9.0' })
    expect(await facts('Books too')).toMatchObject({ versions: ['1.10.0'], newer: null })
    const left = async (query: Record<string, string | readonly string[]>) => names(await r.list(query))
    expect(await left({ version: 'older' })).toEqual(['Books'])
    expect(await left({ version: 'newest' })).toEqual(['Books too'])
    expect(await left({ version: '1.8.0' })).toEqual(['Books'])
    expect(await left({ version: ['1.8.0', '1.10.0'] })).toEqual(['Books', 'Books too'])
    expect(await left({ version: '1.9.0' })).toEqual([])
    // 1.10 is after 1.9
    expect(await left({ sort: 'version' })).toEqual(['Books too', 'Books'])
    expect((await r.list({ version: 'older' })).choices).toMatchObject({ newest: 1, older: 1, versions: [{ version: '1.8.0', count: 1 }, { version: '1.10.0', count: 1 }] })
    // taken out of the project, and it works all the same
    await r.save(one, 1, { deleted: ['agents/booker.yaml'], files: [agent('fresh', 'Fresh')] })
    expect(await facts('Books')).toMatchObject({ versions: ['1.8.0'], newer: '1.9.0' })
    expect(names(await r.list({ version: 'older' }))).toEqual(['Books'])
    expect(await facts('Fresh')).toMatchObject({ versions: [], newer: null })
  })

  test('the last use, the cost of 30 days, and the doors that only a Runtime knows', async () => {
    const id = await r.project('Refunds', ['Today', 'Last week', 'Last month', 'Long ago', 'Never'].map((title, n) => agent(`a${n}`, title)))
    const release = await r.release(id, '1.0.0')
    const berlin = await r.runtime('Berlin', [{ id: 'finance', active: [release] }])
    const at = (days: number) => new Date(r.w.clock.now - days * DAY_MS)
    for (const [n, days] of [[0, 0], [1, 8], [2, 31], [3, 91]] as const) await r.heard(berlin, { package: release.package, agent: `a${n}`, lastUsedAt: at(days), knownSince: at(200), ...(n === 0 && { doors: ['public', 'channel'] }) })
    await r.heard(berlin, { package: release.package, agent: 'a4', knownSince: at(200) })
    await r.tell(berlin, [{ package: release.package, agent: 'a0', costUsd: '97.9' }, { package: release.package, agent: 'a1', costUsd: '12.4' }])
    const left = async (query: Record<string, string | readonly string[]>) => names(await r.list(query))
    expect(await left({ used: 'within_7' })).toEqual(['Today'])
    expect(await left({ used: 'within_30' })).toEqual(['Last week', 'Today'])
    expect(await left({ used: 'over_30' })).toEqual(['Last month', 'Long ago'])
    expect(await left({ used: 'over_90' })).toEqual(['Long ago'])
    expect(await left({ used: ['never', 'over_90'] })).toEqual(['Long ago', 'Never'])
    expect(await left({ cost: '12.4..97.9' })).toEqual(['Last week', 'Today'])
    expect(await left({ cost: '12.41..' })).toEqual(['Today'])
    expect(await left({ cost: '..0' })).toEqual(['Last month', 'Long ago', 'Never'])
    expect(await left({ can: 'public' })).toEqual(['Today'])
    expect(await left({ starts: ['channel', 'hand'] })).toEqual(['Today'])
    expect((await r.list()).choices).toMatchObject({ used: { within_7: 1, within_30: 2, over_30: 2, over_90: 1, never: 1 }, can: { public: 1 }, starts: { channel: 1 } })
  })

  test('an agent of another platform has no package: no filter about one leaves it, and the day on which it came does', async () => {
    await r.call(r.editor, 'POST', '/outside', OUTSIDE)
    const today = new Date(r.w.clock.now).toISOString().slice(0, 10)
    expect(names(await r.list({ made: `${today}..${today}` }))).toEqual(['Travel desk'])
    const aboutPackages: Array<Record<string, string | string[]>> = [{ starts: [...STUDIO_AGENT_STARTS] }, { can: [...STUDIO_AGENT_CAN] }, { language: 'none' }, { version: ['newest', 'older'] }, { cost: '..1000' }]
    for (const query of aboutPackages) expect([query, names(await r.list(query))]).toEqual([query, []])
  })
})

/** The same numbers each time, so that a failure can be looked at again. */
function chance(seed: number) {
  let state = seed
  const next = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
  const below = (most: number) => Math.floor(next() * most)
  return { below, one: <T>(all: readonly T[]) => all[below(all.length)]!, some: <T>(all: readonly T[], share = 0.4) => all.filter(() => next() < share), is: (share: number) => next() < share }
}

interface Made {
  name: string
  starts: Set<StudioAgentStart>
  can: Set<StudioAgentCan>
  answer: Set<StudioAgentAnswer>
  language: string
  model: string
  tools: string[]
  project: string
  made: string
  changed: string
  version: string | null
  older: boolean
  used: number | null
  cost: number | null
  tags: string[]
}

describe('by chance', () => {
  test('100 filters leave the same agents as a look into what the packages were made of', async () => {
    const { below, one, some, is } = chance(2_202)
    const TOOLS: Record<string, { call: object; can: StudioAgentCan | null }> = {
      find: { call: { search: 'letters', limit: 3 }, can: 'search' }, facts: { call: { facts: 'contracts' }, can: 'search' }, page: { call: { page: '${input.x}', limit: 3 }, can: 'search' }, folder: { call: { files_in: '/in' }, can: 'files' }, fetch: { call: { fetch: '${input.x}' }, can: 'files' },
      look: { call: { browse: '${input.x}' }, can: 'browser' }, plain: { call: { method: 'GET', path: '/x' }, can: null }, table: { call: { table: 't', columns: ['a'] }, can: null },
    }
    const WORDS = { en: 'Read the letter and tell us what the customer wants from you.', de: 'Lies den Brief und sag uns, was der Kunde von dir will.', fr: 'Lis la lettre et dis nous ce que le client veut dans son dossier.', none: '42' }
    const TRIGGERS: Record<string, StudioAgentStart> = { manual: 'hand', api: 'program', event: 'event', app: 'event', schedule: 'schedule' }
    const DAYS = ['2026-01-05', '2026-03-31', '2026-04-01', '2026-06-30', '2026-09-15']
    const VERSIONS = ['1.0.0', '1.2.0', '2.0.0']
    const all: Made[] = []
    const releases: Array<{ digest: string; package: string; version: string }> = []

    for (let p = 0; p < 12; p++) {
      const mine: Made[] = []
      const files = new Map<string, StudioFileInput>()
      for (let n = 0; n < 6; n++) {
        const tools = some(Object.keys(TOOLS), 0.25)
        const [chat, open, input, memory, calculate, writes, language, model] = [is(0.25), is(0.15), is(0.3), is(0.3), is(0.25), is(0.3), one(Object.keys(WORDS) as Array<keyof typeof WORDS>), one(['main', 'small', 'large'])]
        const output = one(['text', 'object', null] as const)
        const made: Made = {
          name: `Agent ${p}-${n}`, starts: new Set([...(chat ? ['chat' as const] : []), ...(open ? ['agent' as const] : [])]), language, model, tools: tools.map((id) => `read:${id}`), project: `Project ${p}`,
          can: new Set([...(input ? ['files' as const] : []), ...(memory ? ['memory' as const] : []), ...(calculate ? ['code' as const] : []), ...(writes ? ['write_files' as const] : []), ...tools.flatMap((id) => TOOLS[id]!.can ?? [])]),
          answer: new Set([...(output ? [output] : []), ...(writes ? ['file' as const] : [])]), made: '', changed: '', version: null, older: false, used: null, cost: null, tags: some(['EU only', 'Finance', 'Trial'], 0.3),
        }
        mine.push(made)
        const body = agent(`a${n}`, made.name, {
          model, tools: made.tools, role: '-', instructions: WORDS[language], ...(chat && { chat: { open_to: [] } }), ...(open && { open_to: ['x'] }), ...(input && { input: letter }), ...(memory && { memory: { about: 'x' } }), ...(calculate && { calculate: { seconds: 1 } }),
          ...(writes && { write_files: { kinds: ['md'] } }), ...(output && { output: output === 'text' ? text : fields }),
        })
        files.set(body.path, body)
      }
      for (const [id, { call }] of Object.entries(TOOLS)) files.set(`ontology/reads/${id}.yaml`, file(`ontology/reads/${id}.yaml`, { id, call }))
      // workflows that call others with a higher number only, so what begins them is plain to see
      const flows = Array.from({ length: 4 }, (_, n) => ({ n, triggers: some(Object.keys(TRIGGERS), 0.3), agents: some([0, 1, 2, 3, 4, 5], 0.3), calls: some([0, 1, 2, 3].filter((m) => m > n), 0.3) }))
      const begins = (n: number): StudioAgentStart[] => [...flows[n]!.triggers.map((kind) => TRIGGERS[kind]!), ...flows.filter(({ calls }) => calls.includes(n)).flatMap((above) => begins(above.n))]
      for (const { n, triggers, agents, calls } of flows) {
        for (const a of agents) for (const start of begins(n)) mine[a]!.starts.add(start)
        const steps = [...agents.map((a) => asks(`a${a}`)), ...calls.map((c) => ({ id: `c${c}`, kind: 'workflow', workflow: `w${c}` }))]
        const inside = one([steps, [{ id: 'e', kind: 'each', steps }], [{ id: 'p', kind: 'parallel', branches: [{ id: 'x', steps }] }]])
        const flow = workflow(`w${n}`, triggers, inside)
        files.set(flow.path, flow)
      }

      const parts = [...files.values()]
      const later = some([0, 1, 2, 3, 4, 5], 0.3)
      const [first, second] = [below(3), 3 + below(2)]
      const id = await r.project(`Project ${p}`, parts.filter(({ path }) => !later.some((n) => path === `agents/a${n}.yaml`)))
      await dated(id, 1, DAYS[first]!)
      await r.save(id, 1, { files: later.length > 0 ? later.map((n) => files.get(`agents/a${n}.yaml`)!) : [file('ontology/reads/more.yaml', { id: 'more', call: {} })] })
      await dated(id, 2, DAYS[second]!)
      mine.forEach((made, n) => { made.made = made.changed = later.includes(n) ? DAYS[second]! : DAYS[first]! })

      if (is(0.6)) {
        const [active, last] = [one(VERSIONS), is(0.4)]
        releases.push(await r.release(id, active, { of: 2 }))
        if (last) await r.release(id, '3.0.0', { of: 2 })
        for (const made of mine) { made.version = active; made.older = last }
      }
      all.push(...mine)
      const listed = await read({ search: `Project ${p}` })
      for (const tag of ['EU only', 'Finance', 'Trial']) {
        const those = mine.filter(({ tags }) => tags.includes(tag)).map(({ name }) => name)
        if (those.length > 0) await r.w.t.admin`
          insert into studio_registry_notes (org_id, project_id, agent, tags, changed_at) select ${r.A}, ${id}, x, array[${tag}], now() from jsonb_array_elements_text(${JSON.stringify(listed.items.filter((item) => item.kind === 'own' && those.includes(item.agent.title!)).map((item) => (item as StudioRegistryOwn).agent.id))}::text::jsonb) x
          on conflict (org_id, project_id, agent) do update set tags = studio_registry_notes.tags || excluded.tags`
      }
    }
    const berlin = await r.runtime('Berlin', [{ id: 'finance', active: releases }])
    const byProject = Map.groupBy(all, ({ project }) => project)
    const listed = await r.w.t.admin`select id::text as id, title from studio_projects where org_id = ${r.A}` as Array<{ id: string; title: string }>
    for (const { id, title } of listed) {
      const mine = byProject.get(title)!
      if (mine[0]!.version === null) continue
      for (const [n, made] of mine.entries()) {
        made.used = one([null, 1, 20, 45, 120])
        await r.heard(berlin, { package: `package-${id}`, agent: `a${n}`, knownSince: new Date(r.w.clock.now - 200 * DAY_MS), lastUsedAt: made.used === null ? null : new Date(r.w.clock.now - made.used * DAY_MS) })
        made.cost = one([0, 3.1, 12.4, 97.9])
        if (made.cost > 0) await r.tell(berlin, [{ package: `package-${id}`, agent: `a${n}`, costUsd: String(made.cost) }])
      }
    }

    const between = (value: string, [from, to]: [string, string]) => (from === '' || value >= from) && (to === '' || value <= to)
    const values = <T>(from: readonly T[]): T[] => { const found = some(from, 0.35).slice(0, 3); return found.length > 0 ? found : [one(from)] }
    type Asked = [name: string, said: string | string[], passes: (made: Made) => boolean]
    const FILTERS: Array<() => Asked> = [
      () => { const v = values(STUDIO_AGENT_STARTS); return ['starts', v, ({ starts }) => v.some((x) => starts.has(x))] },
      () => { const v = values(STUDIO_AGENT_CAN); return ['can', v, ({ can }) => v.some((x) => can.has(x))] },
      () => { const v = values(['text', 'object', 'file'] as const); return ['answer', v, ({ answer }) => v.some((x) => answer.has(x))] },
      () => { const v = values(['en', 'de', 'fr', 'none']); return ['language', v, ({ language }) => v.includes(language)] },
      () => { const v = values(['main', 'small', 'large']); return ['model', v, ({ model }) => v.includes(model)] },
      () => { const v = values(['read:find', 'read:plain', 'read:look']); return ['tool', v, ({ tools }) => v.some((x) => tools.includes(x))] },
      () => { const v = values(['EU only', 'Finance', 'Trial']); return ['tag', v, ({ tags }) => v.some((x) => tags.includes(x))] },
      () => { const v = values(['newest', 'older', ...VERSIONS]); return ['version', v, (made) => made.version !== null && v.some((x) => (x === 'newest' ? !made.older : x === 'older' ? made.older : x === made.version))] },
      () => { const v = one([['', '2026-03-31'], ['2026-04-01', ''], ['2026-03-31', '2026-06-30']] as Array<[string, string]>); return ['made', v.join('..'), ({ made }) => between(made, v)] },
      () => { const v = one([['', '2026-03-31'], ['2026-04-01', ''], ['2026-03-31', '2026-06-30']] as Array<[string, string]>); return ['changed', v.join('..'), ({ changed }) => between(changed, v)] },
      () => { const v = values(['within_7', 'within_30', 'over_30', 'over_90', 'never']); return ['used', v, ({ used }) => v.some((x) => (used === null ? x === 'never' : { within_7: used <= 7, within_30: used <= 30, over_30: used > 30, over_90: used > 90, never: false }[x]))] },
      () => { const v = one([['3.1', '12.4'], ['', '3.1'], ['12.5', '']] as Array<[string, string]>); return ['cost', v.join('..'), ({ cost }) => cost !== null && (v[0] === '' || cost >= Number(v[0])) && (v[1] === '' || cost <= Number(v[1]))] },
    ]
    const wrong: unknown[] = []
    let [none, whole] = [0, 0]
    for (let n = 0; n < 100; n++) {
      if (n % 40 === 39) r.w.clock.now += 1_000
      // the first ones each for itself, the others up to four together
      const asked = n < FILTERS.length ? [FILTERS[n]!()] : [...new Map(Array.from({ length: 2 + below(3) }, () => one(FILTERS)()).map((filter) => [filter[0], filter])).values()]
      const query = Object.fromEntries(asked.map(([name, said]) => [name, said]))
      const right = all.filter((made) => asked.every(([, , passes]) => passes(made))).map(({ name }) => name).toSorted()
      const { items, next, total } = await r.list(query)
      const found = names({ items } as never)
      if (next !== null) found.push(...names(await r.list({ ...query, after: next } as never)))
      if (total !== right.length || JSON.stringify(found.toSorted()) !== JSON.stringify(right)) wrong.push({ query, missing: right.filter((name) => !found.includes(name)), more: found.filter((name) => !right.includes(name)) })
      if (right.length === 0) none++
      if (right.length === all.length) whole++
    }
    expect(wrong).toEqual([])
    // filters that leave nothing, or everything, would say little
    expect(none + whole).toBeLessThan(45)
  })
})

describe('with 2,000 agents', () => {
  test('each filter answers in less than 500 ms (p95), with notes at each agent', async () => {
    const projects: string[] = []
    for (let p = 0; p < 100; p++) {
      projects.push(await r.project(`Project ${p}`, [
        ...Array.from({ length: 20 }, (_, n) => agent(`agent-${n}`, `Agent ${p}-${n}`, { model: `model-${n % 5}`, tools: [`read:tool-${n % 4}`], output: n % 2 ? text : fields, ...(n % 3 === 0 && { memory: { about: 'x' } }), description: 'Finds the number of the invoice. '.repeat(8) })),
        ...Array.from({ length: 4 }, (_, n) => file(`ontology/reads/tool-${n}.yaml`, { id: `tool-${n}`, call: n % 2 ? { search: 'letters' } : { method: 'GET', path: '/x' } })),
        ...Array.from({ length: 5 }, (_, n) => workflow(`flow-${n}`, [['manual', 'api', 'event', 'schedule', 'app'][n]!], Array.from({ length: 4 }, (__, m) => asks(`agent-${n * 4 + m}`)))),
      ]))
      r.w.clock.now += 2_000
    }
    const releases = []
    for (const id of projects.slice(0, 40)) releases.push(await r.release(id, '1.0.0'))
    await r.runtime('Berlin', [{ id: 'finance', active: releases }])
    for (const [name, kind, choices] of [['SAP module', 'choice', ['FI', 'HR', 'MM']], ['Data protection check', 'day', []], ['Cases a year', 'number', []]] as const) {
      expect((await r.call(r.admin, 'POST', '/fields', { name, kind, choices, isRequired: kind === 'day' })).status).toBe(201)
    }
    // ten notes of each agent
    await r.w.t.admin`
      insert into studio_registry_values (org_id, id, project_id, agent, name, name_key, vals, changed_at)
      select ${r.A}, gen_random_uuid(), p.id, 'agent-' || n, k.name, lower(k.name), array[case k.name when 'SAP module' then (array['FI', 'HR', 'MM'])[1 + n % 3] when 'Data protection check' then '2026-0' || (1 + n % 9) || '-15' when 'Cases a year' then (n * 100)::text else 'Some words about it ' || n end], now()
      from studio_projects p, generate_series(0, 19) n, unnest(array['SAP module', 'Data protection check', 'Cases a year', 'Asks before', 'Room', 'Contract', 'Budget', 'Team', 'System', 'Remark']) k(name) where p.org_id = ${r.A}`
    const first = await read()
    expect([first.all, first.named.incomplete]).toEqual([2_000, 0])
    const today = new Date(r.w.clock.now).toISOString().slice(0, 10)
    const queries: Array<Record<string, string | readonly string[]>> = [
      {}, { version: 'newest' }, { version: '1.0.0' }, { starts: ['hand', 'schedule'] }, { answer: 'text' }, { can: ['search', 'memory'] }, { made: `${today}..` }, { changed: `..${today}` }, { used: 'never' }, { cost: '..10' }, { language: 'en' },
      { note: 'SAP module:FI' }, { note: ['SAP module:FI', 'Data protection check:2026-03-01..2026-06-30'] }, { note: 'Remark:~words 7' }, { sort: 'note:Cases a year' }, { incomplete: 'yes' }, { starts: 'hand', answer: 'object', can: 'memory', note: 'SAP module:HR', columns: ['note:SAP module', 'starts'] },
    ]
    const times: number[] = []
    for (let round = 0; round < 4; round++) {
      r.w.clock.now += 61_000
      for (const query of queries) {
        const began = performance.now()
        await r.list(query)
        times.push(performance.now() - began)
      }
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.floor(times.length * 0.95)]!
    console.log(`2,000 agents with 20,000 notes: p95 ${p95.toFixed(0)} ms, the longest ${times.at(-1)!.toFixed(0)} ms`)
    expect(p95).toBeLessThan(500)
  }, 240_000)
})

describe('a list that somebody keeps', () => {
  test('holds several values, two days and columns, and one of before is as it was', async () => {
    const filters = { starts: ['chat', 'schedule'], made: '2026-06-01..2026-09-30', note: 'SAP module:FI', columns: ['starts', 'note:SAP module'], sort: 'note:SAP module' }
    const kept = await r.call(r.viewer, 'POST', '/views', { name: 'Before the audit', filters })
    expect(StudioRegistryView.parse(kept.body).filters).toEqual({ search: '', ...filters } as never)
    await r.w.t.admin`insert into studio_registry_views (id, org_id, user_id, name, name_key, query, created_at) values (${Bun.randomUUIDv7()}, ${r.A}, ${r.viewer.userId}, 'Old', 'old', '{"search":"x","state":"works","sort":"runs"}'::jsonb, now())`
    const { views } = (await r.call(r.viewer, 'GET', '/views')).body as { views: Array<{ name: string; filters: unknown }> }
    expect(views.map(({ name, filters }) => [name, filters])).toEqual([['Before the audit', { search: '', ...filters }], ['Old', { search: 'x', state: 'works', sort: 'runs' }]])
  })

  test.each([
    ['two days in the wrong order', 'made=2026-09-30..2026-06-01'], ['a day that is none', 'changed=2026-02-30..'], ['no day at all', 'made=..'], ['two amounts in the wrong order', 'cost=10..1'], ['an amount that is none', 'cost=a..b'], ['a start that is none', 'starts=wish'],
    ['a note without a value', 'note=SAP'], ['an order by no note', 'sort=note:'], ['a column that is none', 'columns=size'], ['a language in words', 'language=German'], ['31 values', Array.from({ length: 31 }, (_, n) => `tag=t${n}`).join('&')],
  ])('400 for %s', async (_what, query) => {
    const answer = await r.call(r.viewer, 'GET', `?${query}`)
    expect([answer.status, answer.body.error.code]).toEqual([400, 'validation_failed'])
    expect(JSON.stringify(answer.body.error.details ?? answer.body.error.message)).toContain(query.split('=')[0]!)
  })
})
