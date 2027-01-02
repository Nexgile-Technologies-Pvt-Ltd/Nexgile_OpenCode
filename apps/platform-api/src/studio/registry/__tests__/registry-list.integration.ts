/**
 * LIB-1 (#2076) on PostgreSQL through platform-api: what stands in the list of agents, what each filter finds and offers, how an agent does in the
 * connected Runtimes, what nobody may see, the file for a spreadsheet, the switch, and how long 1,000 agents take.
 * Run by `bun run test:platform studio/registry` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_AGENTS_LIMITS, STUDIO_REGISTRY_ROUTES, STUDIO_REGISTRY_SORTS, StudioAgentList, StudioAgentPage, StudioRegistryList, type StudioRegistryQuery } from '@nexgile/platform-client'
import { agent, names, OUTSIDE, refOf, registryWorld, type RegistryWorld } from './registry-world.ts'

setDefaultTimeout(120_000)

const DAY_MS = 86_400_000
let r: RegistryWorld
beforeAll(async () => { r = await registryWorld('registry-list') }, 120_000)
beforeEach(() => r.empty())
afterAll(() => r?.w.close(), 60_000)

/** A body that each changing route takes, so that only the switch is in its way. */
const BODIES: Record<string, unknown> = {
  'studio.registry.note': { agents: [{ projectId: Bun.randomUUIDv7(), agent: 'x', revision: 0 }], folder: null }, 'studio.registry.makeFolder': { name: 'x' }, 'studio.registry.renameFolder': { name: 'x', before: 'y' },
  'studio.registry.addOutside': OUTSIDE, 'studio.registry.changeOutside': { ...OUTSIDE, revision: 1 }, 'studio.registry.readCard': { card: '{}' }, 'studio.registry.keepView': { name: 'x', filters: {} }, 'studio.registry.settings': { ownersNeeded: true },
  'studio.registry.makeField': { name: 'x', kind: 'text' }, 'studio.registry.changeField': { name: 'x', kind: 'text', revision: 1 }, 'studio.registry.setValues': { changes: [{ of: { projectId: Bun.randomUUIDv7(), agent: 'x' }, note: 'x', values: [], revision: 0 }] },
  'studio.registry.lookValuesFile': { fileName: 'x.csv', content: 'QQ==' }, 'studio.registry.takeValuesFile': { fileName: 'x.csv', content: 'QQ==', columns: ['x'], seen: 'x' },
}
const ago = (days: number): Date => new Date(r.w.clock.now - days * DAY_MS)

describe('what stands in the list', () => {
  test('nothing yet; then the agents of every project beside those of other platforms, with nothing noted', async () => {
    expect(await r.list()).toMatchObject({ items: [], total: 0, all: 0, next: null, named: { nobody: 0, unused: 0 }, waiting: 0, isCut: false, ownersNeeded: false, choices: { folders: [], inNoFolder: 0, inAnyFolder: 0, nobody: 0, tags: [] } })
    const id = await r.project('Refunds', [agent('booker', 'Books the refund', { mode: 'act', tools: ['read:get-invoice', 'action:book-refund'] }), agent('reader', 'Reads the letter', { model: 'small' })])
    expect((await r.call(r.editor, 'POST', '/outside', OUTSIDE)).status).toBe(201)
    const all = await r.list()
    expect(names(all)).toEqual(['Books the refund', 'Reads the letter', 'Travel desk'])
    expect(all.items[0]).toMatchObject({ kind: 'own', agent: { project: { id }, id: 'booker', does: 'acts' }, owner: null, folder: null, tags: [], revision: 0, state: 'draft', sign: null, use: null, lastUsedAt: null, isUnused: false })
    expect(all.items[2]).toMatchObject({ kind: 'outside', outside: { name: 'Travel desk', contractUntil: '2027-12-31' }, state: 'not_asked', revision: 1 })
    expect(all.choices).toMatchObject({ kinds: { own: 2, outside: 1 }, does: { acts: 2, looks: 0, answers: 1 }, nobody: 3, inNoFolder: 3, models: [{ model: 'main', count: 1 }, { model: 'small', count: 1 }] })
  })

  test('nothing of a deleted project, and its notes are there again when it comes back', async () => {
    const id = await r.project('Refunds', [agent('booker', 'Books')])
    const folder = await r.folder('Customer service')
    await r.note(['Books'], { folder, owner: { kind: 'role', name: 'it-lead' }, addTags: ['EU only'] })
    expect((await r.w.call(r.editor, 'DELETE', `/api/v1/orgs/${r.A}/studio/projects/${id}`)).status).toBeLessThan(300)
    expect(await r.list()).toMatchObject({ total: 0, all: 0, choices: { folders: [{ name: 'Customer service', count: 0 }], tags: [], owners: [] }, named: { nobody: 0 } })
    const back = await r.w.call(r.editor, 'POST', `/api/v1/orgs/${r.A}/studio/projects/${id}/bring-back`)
    expect(back.status, back.text).toBeLessThan(300)
    expect(await r.one('Books')).toMatchObject({ folder: { id: folder }, owner: { kind: 'role', name: 'it-lead' }, tags: ['EU only'] })
  })
})

describe('filters', () => {
  /** Four agents that differ in everything that a filter looks at, and one of another platform. */
  async function mixed() {
    const [refunds, travel] = [
      await r.project('Refunds', [agent('booker', 'Books the refund', { mode: 'act', tools: ['read:get-invoice', 'action:book-refund'] }), agent('reader', 'Reads the letter', { model: 'small', description: 'Finds the number.' })]),
      await r.project('Travel', [agent('planner', 'Plans a trip', { tools: ['read:get-invoice'] }), agent('writer', 'Writes home')]),
    ]
    const folder = await r.folder('Customer service')
    await r.note(['Books the refund', 'Reads the letter'], { folder, owner: { kind: 'person', id: r.admin.userId }, addTags: ['EU only', 'finance'] })
    await r.note(['Plans a trip'], { owner: { kind: 'role', name: 'it-lead' }, addTags: ['finance'] })
    await r.call(r.editor, 'POST', '/outside', { ...OUTSIDE, tags: ['finance'], owner: { kind: 'role', name: 'it-lead' } })
    const release = await r.release(refunds, '1.0.0')
    const berlin = await r.runtime('Berlin', [{ id: 'finance', active: [release] }])
    return { refunds, travel, folder, berlin }
  }

  test('each filter leaves what it says, and so do all of them together', async () => {
    const { refunds, folder, berlin } = await mixed()
    const left = async (query: Record<string, string>) => names(await r.list(query))
    expect(await left({ folder })).toEqual(['Books the refund', 'Reads the letter'])
    expect(await left({ folder: 'none' })).toEqual(['Plans a trip', 'Travel desk', 'Writes home'])
    // a tag is the same however somebody types it
    for (const tag of ['EU only', 'eu ONLY', ' Eu Only ']) expect(await left({ tag })).toEqual(['Books the refund', 'Reads the letter'])
    expect(await left({ owner: `person:${r.admin.userId}` })).toEqual(['Books the refund', 'Reads the letter'])
    expect(await left({ owner: 'role:it-lead' })).toEqual(['Plans a trip', 'Travel desk'])
    expect(await left({ owner: 'nobody' })).toEqual(['Writes home'])
    expect(await left({ model: 'small' })).toEqual(['Reads the letter'])
    expect(await left({ tool: 'read:get-invoice' })).toEqual(['Books the refund', 'Plans a trip'])
    expect(await left({ tool: 'action:book-refund' })).toEqual(['Books the refund'])
    expect(await left({ kind: 'outside' })).toEqual(['Travel desk'])
    expect(await left({ does: 'acts' })).toEqual(['Books the refund', 'Travel desk'])
    expect(await left({ state: 'works' })).toEqual(['Books the refund', 'Reads the letter'])
    expect(await left({ state: 'draft' })).toEqual(['Plans a trip', 'Writes home'])
    expect(await left({ runtime: berlin })).toEqual(['Books the refund', 'Reads the letter'])
    expect(await left({ project: refunds, tool: 'read:get-invoice', tag: 'finance', folder, search: 'refund' })).toEqual(['Books the refund'])
    expect(await left({ project: refunds, kind: 'outside' })).toEqual([])
  })

  test('the words look at the name, the tools, the project, the folder, the tags and whoever answers', async () => {
    await mixed()
    const left = async (search: string) => names(await r.list({ search }))
    expect(await left('get invoice')).toEqual(['Books the refund', 'Plans a trip'])
    expect(await left('customer service')).toEqual(['Books the refund', 'Reads the letter'])
    expect(await left('eu ONLY number')).toEqual(['Reads the letter'])
    expect(await left('it-lead')).toEqual(['Plans a trip', 'Travel desk'])
    expect(await left('another platform')).toEqual(['Travel desk'])
    // what has the words in its name comes first
    expect(await left('refund')).toEqual(['Books the refund', 'Reads the letter'])
    const { displayName } = (await r.w.t.admin`select display_name as "displayName" from users where id = ${r.admin.userId}`)[0] as { displayName: string }
    expect(await left(displayName)).toEqual(['Books the refund', 'Reads the letter'])
  })

  test('each filter offers what it would leave beside the words and the other filters', async () => {
    const { refunds, travel, folder, berlin } = await mixed()
    const { choices } = await r.list({ tag: 'finance' })
    expect(choices).toMatchObject({
      folders: [{ id: folder, name: 'Customer service', count: 2 }], inNoFolder: 2, inAnyFolder: 2, nobody: 0,
      // the other tags as well: they stand beside each other, and one can be taken in place of the other
      tags: [{ tag: 'finance', count: 4 }, { tag: 'EU only', count: 2 }],
      models: [{ model: 'main', count: 2 }, { model: 'small', count: 1 }], tools: [{ kind: 'read', id: 'get-invoice', count: 2 }, { kind: 'action', id: 'book-refund', count: 1 }],
      runtimes: [{ id: berlin, name: 'Berlin', count: 2 }], projects: [{ id: refunds, title: 'Refunds', count: 2 }, { id: travel, title: 'Travel', count: 1 }],
      states: { works: 2, draft: 1, not_asked: 1 }, does: { acts: 2, looks: 1, answers: 1 }, kinds: { own: 3, outside: 1 },
    })
    expect(choices.owners).toEqual(expect.arrayContaining([{ owner: { kind: 'role', name: 'it-lead' }, count: 2 }, { owner: { kind: 'person', id: r.admin.userId, name: expect.any(String) }, count: 2 }]))
    // what is chosen now stays in its menu, also when the other filters leave nothing of it
    const nothing = await r.list({ model: 'small', kind: 'outside' })
    expect(nothing).toMatchObject({ total: 0, choices: { models: [{ model: 'small', count: 0 }], kinds: { own: 1, outside: 0 } } })
  })

  test('the address of the list before goes on working for the words and for what an agent may do', async () => {
    await mixed()
    expect(names(await r.list({ search: 'invoice', does: 'looks' }))).toEqual(['Plans a trip'])
  })

  test.each([
    ['a filter that nobody knows', 'folders=x'], ['a state that is none', 'state=fast'], ['a folder that is no id', 'folder=x'], ['an owner without a kind', 'owner=me'], ['an owner that is no person', 'owner=person:x'],
    ['an order that is none', 'sort=size'], ['a page before the first', 'after=-1'], ['a tool of 121 characters', `tool=${'x'.repeat(121)}`], ['a word with a control character', 'search=%00'],
  ])('400 for %s', async (_what, query) => {
    const answer = await r.call(r.viewer, 'GET', `?${query}`)
    expect([answer.status, answer.body.error.code]).toEqual([400, 'validation_failed'])
    expect(JSON.stringify(answer.body.error.details ?? answer.body.error.message)).toContain(query.split('=')[0]!)
  })
})

describe('how an agent does in the Runtimes', () => {
  /** One project with an agent in two areas for work and one for tests. */
  async function working(more: Record<string, unknown> = {}) {
    const id = await r.project('Refunds', [agent('booker', 'Books', more), agent('reader', 'Reads')])
    const release = await r.release(id, '1.2.0')
    const berlin = await r.runtime('Berlin', [{ id: 'finance', active: [release] }, { id: 'finance-test', isTest: true, active: [release] }])
    return { id, release, berlin, package: release.package }
  }

  test('runs, failures and money of 30 days in areas for real work, and when it worked last', async () => {
    const { berlin, release, package: named } = await working()
    const vienna = await r.runtime('Vienna', [{ id: 'claims', active: [release] }])
    const last = ago(2)
    await r.heard(berlin, { package: named, agent: 'booker', knownSince: ago(200), lastUsedAt: last })
    await r.tell(berlin, [
      { package: named, agent: 'booker', runs: 10, failed: 1, costUsd: '0.100001', daysAgo: 2 }, { package: named, agent: 'booker', runs: 5, costUsd: '0.2', daysAgo: 29 },
      // too old, for tests, of another agent
      { package: named, agent: 'booker', runs: 1_000, costUsd: '99', daysAgo: 31 }, { area: 'finance-test', package: named, agent: 'booker', runs: 500, daysAgo: 1 }, { package: named, agent: 'reader', runs: 3, daysAgo: 1 },
    ])
    await r.tell(vienna, [{ area: 'claims', package: named, agent: 'booker', runs: 2, failed: 2, costUsd: '0.000009', daysAgo: 1 }])
    expect(await r.own('Books')).toMatchObject({ state: 'works', use: { runs: 17, failed: 3, costUsd: '0.30001' }, lastUsedAt: last.toISOString(), isUnused: false })
    expect(await r.own('Reads')).toMatchObject({ use: { runs: 3, failed: 0, costUsd: '0' }, lastUsedAt: null })
  })

  test('null, and not zero, where no Runtime tells anything', async () => {
    const { berlin, package: named } = await working()
    expect(await r.own('Books')).toMatchObject({ state: 'works', use: null, lastUsedAt: null })
    await r.heard(berlin, { package: named, agent: 'booker' })
    expect(await r.own('Books')).toMatchObject({ use: { runs: 0, failed: 0, costUsd: '0' } })
  })

  test('the harmless question: answered, not answered, not asked; a Runtime that says nothing shows its age', async () => {
    const { berlin, package: named } = await working()
    await r.heard(berlin, { package: named, agent: 'booker', answers: true })
    expect(await r.own('Books')).toMatchObject({ state: 'answers', sign: { answers: true, tookMs: 120, problem: null }, heardAt: null })
    expect(await r.own('Reads')).toMatchObject({ state: 'works', sign: null })
    await r.w.t.admin`update studio_runtime_agents set answers = false, problem = 'timeout' where runtime_id = ${berlin}`
    expect(await r.own('Books')).toMatchObject({ state: 'no_answer', sign: { answers: false, problem: 'timeout' } })
    const { choices } = await r.list()
    expect(choices.states).toMatchObject({ no_answer: 1, works: 2, answers: 0 })
    const heard = ago(3)
    await r.w.t.admin`update studio_runtimes set last_seen_at = ${heard} where id = ${berlin}`
    expect(await r.own('Books')).toMatchObject({ state: 'not_heard', heardAt: heard.toISOString(), sign: { answers: false } })
    expect(names(await r.list({ state: 'works' }))).toEqual(['Books', 'Reads'])
    expect(names(await r.list({ state: 'not_heard' }))).toEqual(['Books', 'Reads'])
  })

  test('of several places, the one that needs a person first says how it is', async () => {
    const { berlin, release, package: named } = await working()
    const vienna = await r.runtime('Vienna', [{ id: 'claims', active: [release] }])
    await r.heard(berlin, { package: named, agent: 'booker', answers: true })
    await r.heard(vienna, { area: 'claims', package: named, agent: 'booker', answers: false, problem: 'key_refused' })
    expect(await r.own('Books')).toMatchObject({ state: 'no_answer', sign: { problem: 'key_refused' } })
    await r.w.t.admin`update studio_runtimes set last_seen_at = ${ago(1)} where id = ${vienna}`
    expect(await r.own('Books')).toMatchObject({ state: 'not_heard' })
  })

  test('numbers belong to the project whose release is active there, and else to the one that released the package last', async () => {
    const [first, second] = [await r.project('First', [agent('helper', 'Helps in the first')]), await r.project('Second', [agent('helper', 'Helps in the second')])]
    const one = await r.release(first, '1.0.0', { package: 'shared' })
    await r.release(second, '2.0.0', { package: 'shared' })
    const berlin = await r.runtime('Berlin', [{ id: 'finance', active: [one] }, { id: 'claims', active: [] }])
    await r.tell(berlin, [{ package: 'shared', agent: 'helper', runs: 3 }, { area: 'claims', package: 'shared', agent: 'helper', runs: 40 }])
    expect((await r.own('Helps in the first')).use?.runs).toBe(3)
    expect((await r.own('Helps in the second')).use?.runs).toBe(40)
  })

  test('those that have done nothing for 90 days are named, and not those of which nobody can know it', async () => {
    const { berlin, package: named } = await working()
    await r.heard(berlin, { package: named, agent: 'booker', knownSince: ago(200), lastUsedAt: ago(91) })
    await r.heard(berlin, { package: named, agent: 'reader', knownSince: ago(20) })
    await r.project('Drafts', [agent('draft', 'A draft')])
    const all = await r.list()
    expect(all.named).toEqual({ nobody: 3, unused: 1, incomplete: 0 })
    expect(names(await r.list({ unused: 'yes' }))).toEqual(['Books'])
    await r.w.t.admin`update studio_runtime_agents set known_since = ${ago(95)} where agent = 'reader'`
    expect(names(await r.list({ unused: 'yes' }))).toEqual(['Books', 'Reads'])
    await r.w.t.admin`update studio_runtime_agents set last_used_at = ${ago(89)} where agent = 'booker'`
    expect(names(await r.list({ unused: 'yes' }))).toEqual(['Reads'])
  })

  test('each order puts the most, or the last, first, and what nobody knows at the end', async () => {
    const { berlin, package: named } = await working()
    await r.project('Drafts', [agent('draft', 'A draft')])
    await r.heard(berlin, { package: named, agent: 'booker', lastUsedAt: ago(5) })
    await r.heard(berlin, { package: named, agent: 'reader', lastUsedAt: ago(1) })
    await r.tell(berlin, [{ package: named, agent: 'booker', runs: 9, failed: 0, costUsd: '10.5' }, { package: named, agent: 'reader', runs: 2, failed: 1, costUsd: '9.75' }])
    await r.note(['Reads'], { owner: { kind: 'role', name: 'zeta' } })
    await r.note(['A draft'], { owner: { kind: 'role', name: 'Alpha' } })
    const orders = Object.fromEntries(await Promise.all(STUDIO_REGISTRY_SORTS.map(async (sort) => [sort, names(await r.list({ sort }))])))
    expect(orders).toEqual({
      name: ['A draft', 'Books', 'Reads'], used: ['Reads', 'Books', 'A draft'], runs: ['Books', 'Reads', 'A draft'], failed: ['Reads', 'Books', 'A draft'], cost: ['Books', 'Reads', 'A draft'],
      // nobody answers for the last one
      owner: ['A draft', 'Reads', 'Books'],
      // the newest first; two of one version stand by their names
      made: ['A draft', 'Books', 'Reads'], changed: ['A draft', 'Books', 'Reads'], version: ['Books', 'Reads', 'A draft'],
    })
  })

  test('the page of one agent: where it works, what uses it, its versions, its days', async () => {
    const id = await r.project('Refunds', [
      agent('booker', 'Books'), agent('boss', 'Leads', { mode: 'act', team: { helpers: [{ agent: 'booker' }], tools: [] } }),
      { path: 'workflows/refund.yaml', content: 'id: refund\ntitle: A refund\nsteps:\n  - id: each\n    kind: each\n    steps:\n      - id: book\n        kind: agent\n        agent: booker\n' },
      { path: 'workflows/other.yaml', content: 'id: other\ntitle: Speaks of the booker only\nsteps:\n  - id: lead\n    kind: agent\n    agent: boss\n' },
    ])
    await r.release(id, '1.0.0')
    await r.save(id, 1, { files: [agent('boss', 'Leads better', { mode: 'act', team: { helpers: [{ agent: 'booker' }], tools: [] } })] })
    await r.release(id, '1.1.0', { of: 2, state: 'taken_back' })
    await r.save(id, 2, { files: [agent('booker', 'Books better', { always_read: ['tone', 'tone', 7], skills: ['letters', 'tone', 'trains'] })] })
    const newest = await r.release(id, '2.0.0', { of: 3 })
    const berlin = await r.runtime('Berlin', [{ id: 'finance', active: [newest] }])
    await r.heard(berlin, { package: newest.package, agent: 'booker', answers: true, lastUsedAt: ago(0) })
    await r.tell(berlin, [{ package: newest.package, agent: 'booker', runs: 2, daysAgo: 1, costUsd: '0.5' }, { package: newest.package, agent: 'booker', runs: 4, failed: 1, costUsd: '0.25' }, { package: newest.package, agent: 'boss', runs: 7 }])
    await r.note(['Books better'], { owner: { kind: 'person', id: r.editor.userId } })
    const answer = await r.call(r.viewer, 'GET', `/agents/${id}/booker`)
    const page = StudioAgentPage.parse(answer.body)
    expect(page).toMatchObject({
      item: { agent: { title: 'Books better' }, state: 'answers', use: { runs: 6, failed: 1, costUsd: '0.75' }, owner: { id: r.editor.userId } },
      places: [{ runtime: { name: 'Berlin' }, area: 'finance', isTest: false, version: '2.0.0', isSilent: false, sign: { answers: true }, use: { runs: 6 } }],
      usedBy: [{ kind: 'workflow', id: 'refund', title: 'A refund' }, { kind: 'agent', id: 'boss', title: 'Leads better' }],
      versions: [
        { version: '2.0.0', isChanged: true, isTakenBack: false, projectVersion: 3 }, { version: '1.1.0', isChanged: false, isTakenBack: true }, { version: '1.0.0', isChanged: true },
      ],
      days: [{ runs: 2, failed: 0, costUsd: '0.5' }, { runs: 4, failed: 1, costUsd: '0.25' }], hasQuestion: false, notedBy: { id: r.editor.userId },
      knows: [{ name: 'tone', isAlways: true }, { name: 'letters', isAlways: false }, { name: 'trains', isAlways: false }],
    })
    expect(StudioAgentPage.parse((await r.call(r.viewer, 'GET', `/agents/${id}/boss`)).body).knows).toEqual([])
    for (const path of [`/agents/${id}/nobody`, `/agents/${Bun.randomUUIDv7()}/booker`, `/agents/${id}/${encodeURIComponent('../../x')}`]) expect((await r.call(r.viewer, 'GET', path)).status).toBe(404)
  })
})

describe('the file for a spreadsheet', () => {
  test('one line for each agent that the filters leave, and no cell is a formula', async () => {
    await r.project('Refunds', [agent('booker', '=1+1', { description: 'Says "yes", and more\nin a second line.', tools: ['read:get-invoice'] }), agent('reader', 'Reads')])
    await r.call(r.editor, 'POST', '/outside', OUTSIDE)
    await r.note(['=1+1'], { addTags: ['EU only', 'finance'], owner: { kind: 'role', name: 'it-lead' } })
    const answer = await r.call(r.viewer, 'GET', '/csv')
    expect([answer.status, answer.text.charCodeAt(0), answer.text.split('\r\n').length]).toEqual([200, 0xfeff, 5])
    expect(answer.text).toContain(`\r\n'=1+1,booker,Of Studio,Refunds,"Says ""yes"", and more\nin a second line.",it-lead,,"EU only, finance",Only looks things up,main,read:get-invoice,Draft,`)
    expect(answer.text).toContain('\r\nTravel desk,,Of another platform,Another platform,Books trains.,Nobody,,,Can change something,,,Not asked,')
    expect(answer.text).toStartWith('\uFEFFAgent,File name,Kind,')
    const some = await r.call(r.viewer, 'GET', '/csv?owner=nobody&kind=own')
    expect(some.text.split('\r\n').slice(1)).toEqual([expect.stringContaining('Reads'), ''])
    expect((await r.audits('studio.registry.exported')).map(({ details }) => details)).toEqual([{ agents: 3 }, { agents: 1 }])
    // for a spreadsheet where people write 1,5
    const german = await r.call(r.viewer, 'GET', '/csv?owner=nobody&kind=own&separator=semicolon')
    expect(german.text).toBe(some.text.replaceAll(/[^,\r\n]*(?:,|\r\n)/g, (cell) => cell.replace(/,$/, ';')))
    expect((await r.call(r.viewer, 'GET', '/csv?separator=tab')).status).toBe(400)
  })

  test('when there are more agents than one answer looks at, the list and the name of the file say that it is not all', async () => {
    const id = await r.project('Refunds', [agent('booker', 'Books')])
    expect((await r.call(r.viewer, 'GET', '/csv')).headers.get('content-disposition')).not.toContain('not-all')
    await r.w.t.admin`insert into studio_files select (jsonb_populate_record(null::studio_files, to_jsonb(f) || jsonb_build_object('path', 'agents/other-' || n || '.yaml'))).*
      from studio_files f, generate_series(1, ${STUDIO_AGENTS_LIMITS.looked}) n where f.project_id = ${id} and f.path = 'agents/booker.yaml' and f.to_version is null`
    expect(await r.list()).toMatchObject({ isCut: true, all: STUDIO_AGENTS_LIMITS.looked })
    const file = await r.call(r.viewer, 'GET', '/csv')
    expect([file.status, file.text.split('\r\n').length]).toEqual([200, STUDIO_AGENTS_LIMITS.looked + 2])
    expect(file.headers.get('content-disposition')).toMatch(/''[a-z0-9-]+-agents-\d{4}-\d\d-\d\d-not-all\.csv$/)
  })
})

describe('who sees it', () => {
  test('nobody of another organisation, and none of its agents in any number', async () => {
    const id = await r.project('Secret of A', [agent('secret', 'Secret of A')])
    const other = r.c.members.B.owner
    for (const path of ['', '/csv', '/views', `/agents/${id}/secret`]) {
      const answer = await r.call(other, 'GET', path)
      expect([path, answer.status, answer.text.includes('Secret')]).toEqual([path, 404, false])
    }
    const own = await r.w.call(other, 'GET', `/api/v1/orgs/${r.c.orgB.id}/studio/registry`)
    expect(StudioRegistryList.parse(own.body)).toMatchObject({ total: 0, all: 0 })
  })

  test('with the switch off, no route is there and the list of before is as it was', async () => {
    const id = await r.project('Refunds', [agent('booker', 'Books')])
    const before = await r.w.call(r.viewer, 'GET', `/api/v1/orgs/${r.A}/studio/agents`)
    await r.flag(false)
    try {
      const ids: Record<string, string> = { orgId: r.A, projectId: id, agent: 'booker', folderId: id, outsideId: id, viewId: id, fieldId: id }
      for (const route of Object.values(STUDIO_REGISTRY_ROUTES)) {
        const answer = await r.w.call(r.owner, route.method, route.path.replace(/:(\w+)/g, (_, name: string) => ids[name]!) + (route.id === 'studio.registry.offerValues' ? '?note=x' : ''), BODIES[route.id])
        expect([route.id, answer.status, answer.body.error?.code]).toEqual([route.id, 403, 'feature_disabled'])
      }
      const after = await r.w.call(r.viewer, 'GET', `/api/v1/orgs/${r.A}/studio/agents`)
      expect(StudioAgentList.parse(after.body)).toEqual(StudioAgentList.parse(before.body))
    } finally {
      await r.flag(true)
    }
  })
})

describe('with 1,000 agents', () => {
  test('any filter answers in less than 300 ms (p95)', async () => {
    const projects: string[] = []
    for (let p = 0; p < 50; p++) {
      projects.push(await r.project(`Project ${p}`, Array.from({ length: 20 }, (_, n) => agent(`agent-${n}`, `Agent ${p}-${n} ${n % 2 ? 'reads' : 'books'}`, { model: `model-${n % 5}`, tools: [`read:tool-${n}`, `read:tool-${p}`], description: 'Finds the number of the invoice. '.repeat(8) }))))
      r.w.clock.now += 2_000
    }
    const folder = await r.folder('Customer service')
    const releases = []
    for (const id of projects.slice(0, 20)) releases.push(await r.release(id, '1.0.0'))
    const berlin = await r.runtime('Berlin', [{ id: 'finance', active: releases }])
    await r.w.t.admin`
      insert into studio_registry_notes (org_id, project_id, agent, folder_id, owner_id, tags, changed_at)
      select ${r.A}, p.id, 'agent-' || n, ${folder}, ${r.admin.userId}, array['tag ' || (n % 7), 'EU only'], now() from studio_projects p, generate_series(0, 14) n where p.org_id = ${r.A}`
    await r.w.t.admin`
      insert into studio_runtime_agent_numbers (org_id, runtime_id, day, area, package, agent, runs, failed, cost_usd, told_at)
      select ${r.A}, ${berlin}, ${new Date(r.w.clock.now).toISOString().slice(0, 10)}::date - d, 'finance', 'package-' || p.id, 'agent-' || n, 5, 1, 0.01, now()
      from studio_projects p, generate_series(0, 19) n, generate_series(0, 29) d where p.org_id = ${r.A}`
    let first = await r.list()
    while (first.waiting > 0) first = await r.list()
    expect([first.all, first.total, first.items.length, first.next]).toEqual([1_000, 1_000, 50, 50])
    const queries: Array<Partial<Record<keyof StudioRegistryQuery, string>>> = [
      {}, { search: 'books' }, { folder }, { tag: 'eu only' }, { owner: `person:${r.admin.userId}` }, { owner: 'nobody' }, { model: 'model-3' }, { tool: 'read:tool-7' }, { state: 'works' }, { does: 'looks' }, { runtime: berlin },
      { project: projects[0]! }, { sort: 'cost' }, { sort: 'owner', after: '950' }, { search: 'agent', folder, tag: 'EU only', model: 'model-1', sort: 'runs' },
    ]
    const times: number[] = []
    for (let round = 0; round < 6; round++) {
      r.w.clock.now += 61_000
      for (const query of queries) {
        const began = performance.now()
        const answer = await r.call(r.viewer, 'GET', `?${new URLSearchParams(query)}`)
        times.push(performance.now() - began)
        expect(answer.status).toBe(200)
      }
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.floor(times.length * 0.95)]!
    console.log(`1,000 agents, ${times.length} answers: median ${times[times.length >> 1]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, slowest ${times.at(-1)!.toFixed(0)} ms`)
    expect(p95).toBeLessThan(300)
    // every page once, without a gap and without the same one twice
    const seen = new Set<string>()
    for (let after: number | null = 0; after !== null; ) {
      const page: StudioRegistryList = await r.list({ after })
      for (const item of page.items) seen.add(JSON.stringify(refOf(item)))
      after = page.next
    }
    expect(seen.size).toBe(1_000)
  })
})
