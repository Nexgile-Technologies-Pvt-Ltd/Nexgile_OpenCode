/**
 * MAP-3 through HTTP on PostgreSQL: what the map says of its boxes is what the pages of these things say: the list of differences, the links of
 * the documents, the items and their runs, the tests, and the release. How it is put on a part is unit tested in known.test.ts.
 *
 * The permission matrix of the route is in specs/__tests__/api.integration.ts, its tenant isolation in test/isolation-fixtures.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DESIGN_MAP_LIMITS, DesignMap, DifferenceList, DocumentLinkList, type DesignMapBox, type DesignMapState, type DifferenceState } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { connectionsWorld, CRITERIA, requirements, type ConnectionsWorld, type Item, type Project } from '../../connections/__tests__/world.ts'

setDefaultTimeout(60_000)

const REPO = 'octo-org/shop'
const DAY = 86_400_000
let x: ConnectionsWorld
let P: ConnectionsWorld['P']
let sql: ConnectionsWorld['w']['t']['admin']
let repository = ''
let workspace = ''

beforeAll(async () => {
  x = await connectionsWorld('dknown')
  P = x.P
  sql = x.w.t.admin
  repository = Bun.randomUUIDv7()
  workspace = Bun.randomUUIDv7()
  const now = new Date(x.w.clock.now)
  const installation = Bun.randomUUIDv7()
  await sql`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${x.A}, 'github', '42', 'octo-org', 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await sql`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${x.A}, ${installation}, 'github', '53100', ${REPO}, 'main', true, ${`https://github.test/${REPO}`}, ${`https://github.test/${REPO}.git`}, ${now})`
  await sql`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${workspace}, ${x.A}, 'known', ${P.owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
}, 120_000)
afterAll(async () => void (await x?.close()), 60_000)

// ── what the tests say ──────────────────────────────────────────────────────

const pathOf = (p: Project, query = '') => `${x.org}/spec-projects/${p.id}/design-map${query}`
async function mapOf(p: Project, query = '', who: Person = P.viewer): Promise<DesignMap> {
  const res = await x.w.call(who, 'GET', pathOf(p, query))
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return DesignMap.parse(res.body)
}
const box = (map: DesignMap, name: string): DesignMapBox => {
  const found = map.boxes.filter((b) => b.name === name)
  expect([name, found.length]).toEqual([name, 1])
  return found[0]!
}
const failure = (res: { status: number; body: any }) => [res.status, res.body?.error?.code]

const project = async (o: { guest?: boolean } = {}): Promise<Project> => {
  const p = await x.project(o)
  await sql`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, ${repository}, '.nexgile/specs', '.nexgile/steering', now(), now())`
  return p
}
const design = async (p: Project, title: string, scope: 'overview' | 'service' | 'module', text: string): Promise<string> => {
  const id = Bun.randomUUIDv7()
  await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, design_scope) values (${id}, ${x.A}, ${p.id}, 'system_design', ${title.toLowerCase().replaceAll(' ', '-')}, ${title}, '', ${'0'.repeat(64)}, 0, ${scope})`
  await x.write(id, `---\ninclusion: manual\nkind: system-design\nscope: ${scope}\n---\n\n# ${title}\n\n${text}\n`)
  return id
}
const block = (...lines: string[]) => ['```component', ...lines, '```'].join('\n')
/** What the last look at the code found of a document's links; null: nobody looked yet. */
const looked = (documentId: string, status: 'ok' | 'missing' | 'unchecked', at: Date | null = new Date(x.w.clock.now)) =>
  sql`update spec_document_links set status = ${status}, checked_at = ${at} where org_id = ${x.A} and document_id = ${documentId} and kind = 'code'`

/** A checkout with a clearing job in it, as two documents whose code was found, and an overview with a store. */
async function aShop(o: { guest?: boolean } = {}) {
  const p = await project(o)
  const overview = await design(p, 'Whole system', 'overview', `A shop.\n\n## Who uses it\n\n${block('name: Customer', 'kind: person', 'responsibility: Phone or laptop')}\n\n## Baskets and orders\n\n${block('name: BasketsAndOrders', 'title: Baskets and orders', 'kind: store', 'responsibility: PostgreSQL')}`)
  const checkout = await design(p, 'Checkout service', 'service', `Basket, prices and orders.\n\n[Its code](../../services/checkout/)\n\n${block('name: BasketMerge', 'title: Basket merge', 'responsibility: Joins two baskets at sign-in')}`)
  const clearing = await design(p, 'Clearing job', 'module', `Removes old baskets every night.\n\n[Its code](../../services/checkout/src/clearing.ts)\n\n${block('name: ClearingJob', 'kind: job', 'part_of: Checkout service')}`)
  const web = await design(p, 'Web shop', 'service', 'Pages of the shop.\n\n[Pages](../../apps/web/)')
  for (const id of [checkout, clearing, web]) await looked(id, 'ok')
  return { p, overview, checkout, clearing, web }
}

type Place = { documentId: string; heading?: string; kind?: 'design' | 'requirement' } | { path: string }
let numbers = 0
async function difference(p: Project, places: readonly Place[], o: { state?: DifferenceState; responsible?: Person; item?: Item; beforeMerge?: boolean } = {}): Promise<number> {
  const id = Bun.randomUUIDv7()
  const number = ++numbers
  const state = o.state ?? 'open'
  const isDecided = state === 'code_wrong' || state === 'text_wrong' || state === 'not_a_difference'
  await sql`
    insert into drift_differences (id, org_id, project_id, number, question, state, before_merge, sides, since, asked_at, responsible_user_id, decided_by, decided_at, decide_reason, ended_at, ended_why, work_item_id, created_at, updated_at)
    values (${id}, ${x.A}, ${p.id}, ${number}, 'When does the secret job run?', ${state}, ${o.beforeMerge ?? false}, ${places.map((at) => ('path' in at ? 'code' : (at.kind ?? 'design')))}, now(), ${state === 'asked' ? new Date(x.w.clock.now) : null}, ${o.responsible?.userId ?? null},
      ${isDecided ? P.editor.userId : null}, ${isDecided ? new Date(x.w.clock.now) : null}, ${state === 'not_a_difference' ? 'Both are right' : null}, ${state === 'gone' ? new Date(x.w.clock.now) : null}, ${state === 'gone' ? 'agree' : null}, ${o.item?.id ?? null}, now(), now())`
  for (const [i, at] of places.entries()) {
    if ('path' in at)
      await sql`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, repository_id, commit_sha, path, line_from, line_to, says) values (${x.A}, ${p.id}, ${id}, ${i + 1}, 'code', ${repository}, ${'a'.repeat(40)}, ${at.path}, 1, 2, 'secret code')`
    else
      await sql`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, anchor_text, says) values (${x.A}, ${p.id}, ${id}, ${i + 1}, ${at.kind ?? 'design'}, ${at.documentId}, ${at.heading ? `#${at.heading.toLowerCase().replaceAll(' ', '-')}` : '#clearing'}, ${at.heading ?? 'Clearing'}, 'secret text')`
  }
  return number
}
const run = async (p: Project, item: Item, status: string, others: Item[] = []): Promise<string> => {
  const id = Bun.randomUUIDv7()
  const at = new Date(x.w.clock.now)
  await sql`
    insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, created_at, updated_at, finished_at)
    values (${id}, ${x.A}, ${p.id}, ${item.id}, ${workspace}, ${repository}, ${P.owner.userId}, 5, ${status}, ${at}, ${at}, ${['finished', 'failed', 'stopped', 'refused'].includes(status) ? at : null})`
  for (const [i, other] of others.entries()) await sql`insert into work_item_run_items (org_id, run_id, item_id, position) values (${x.A}, ${id}, ${other.id}, ${i + 1})`
  return id
}

// ── the state ───────────────────────────────────────────────────────────────

describe('the state of a box', () => {
  test('is what the list of differences and the links of its document say, for each of 20 parts', async () => {
    const p = await project()
    /** What there is of each part: how its links were found, the differences of its document, and of its code. */
    const facts: Array<{ links: 'ok' | 'missing' | 'unchecked' | 'none' | 'old'; document: DifferenceState[]; code: DifferenceState[]; beforeMerge?: boolean }> = [
      { links: 'ok', document: [], code: [] },
      { links: 'ok', document: ['open'], code: [] },
      { links: 'ok', document: [], code: ['open'] },
      { links: 'ok', document: ['asked'], code: [] },
      { links: 'ok', document: ['open', 'asked'], code: ['open'] },
      { links: 'ok', document: ['code_wrong'], code: [] },
      { links: 'ok', document: ['text_wrong'], code: [] },
      { links: 'ok', document: ['text_wrong', 'open'], code: [] },
      { links: 'ok', document: ['not_a_difference'], code: [] },
      { links: 'ok', document: ['gone'], code: ['gone'] },
      { links: 'ok', document: ['open', 'code_wrong'], code: [], beforeMerge: true },
      { links: 'missing', document: [], code: [] },
      { links: 'missing', document: ['open'], code: [] },
      { links: 'missing', document: ['code_wrong'], code: [] },
      { links: 'unchecked', document: [], code: [] },
      { links: 'unchecked', document: ['asked'], code: [] },
      { links: 'unchecked', document: ['code_wrong'], code: [] },
      { links: 'none', document: [], code: [] },
      { links: 'none', document: ['open'], code: [] },
      { links: 'old', document: [], code: [] },
    ]
    const ids: string[] = []
    for (const [i, f] of facts.entries()) {
      const id = await design(p, `Part ${i + 1}`, 'service', `Does ${i + 1}.${f.links === 'none' ? '' : `\n\n[Its code](../../parts/p${i + 1}/)`}`)
      ids.push(id)
      if (f.links !== 'none') await looked(id, f.links === 'old' ? 'ok' : f.links, f.links === 'old' ? new Date(x.w.clock.now - 60 * DAY) : undefined)
      for (const state of f.document) await difference(p, [{ documentId: id }, { path: 'elsewhere/x.ts' }], { state, beforeMerge: f.beforeMerge })
      for (const state of f.code) await difference(p, [{ path: `parts/p${i + 1}/a.ts` }, { path: 'elsewhere/x.ts' }], { state, beforeMerge: f.beforeMerge })
    }
    const map = await mapOf(p)
    /** What a person finds who opens the pages of the part, one after the other. */
    const pages = async (i: number): Promise<{ state: DesignMapState; differences: number }> => {
      const list = async (state: string) => DifferenceList.parse(await x.ok(P.viewer, 'GET', `/spec-projects/${p.id}/differences?state=${state}&limit=100`)).items.filter((d) => d.places.some((at) => at.document?.id === ids[i] || at.code?.path.startsWith(`parts/p${i + 1}/`)))
      const waiting = await list('waiting')
      const decided = (await list('decided')).filter((d) => d.state !== 'not_a_difference')
      const links = DocumentLinkList.parse(await x.ok(P.viewer, 'GET', `/documents/${ids[i]}/links`)).items.filter((l) => l.kind === 'code')
      const missing = links.filter((l) => l.status === 'missing').length
      const isLooked = links.length > 0 && links.every((l) => l.status === 'ok' && Date.parse(l.checkedAt!) > x.w.clock.now - DESIGN_MAP_LIMITS.checkedDays * DAY)
      return { state: waiting.length + missing > 0 ? 'differs' : decided.length > 0 ? 'decided' : isLooked ? 'matches' : 'not_checked', differences: waiting.length + missing }
    }
    const said: unknown[] = []
    const found: unknown[] = []
    for (const [i] of facts.entries()) {
      const b = box(map, `Part ${i + 1}`)
      said.push([i + 1, b.state, b.differences])
      const { state, differences } = await pages(i)
      found.push([i + 1, state, differences])
    }
    expect(said).toEqual(found)
    // and all of them are there
    expect(new Set(map.boxes.map((b) => b.state))).toEqual(new Set<DesignMapState>(['matches', 'differs', 'decided', 'not_checked']))
    expect(box(map, 'Part 20')).toMatchObject({ state: 'not_checked', checkedAt: new Date(x.w.clock.now - 60 * DAY).toISOString() })
    expect(box(map, 'Part 15')).toMatchObject({ state: 'not_checked', checkedAt: null })
  })

  test('a difference in a piece is on the piece, its part and the system; decided, the box changes, and the bug that comes of it is the work on it', async () => {
    const s = await aShop()
    expect(Object.fromEntries((await mapOf(s.p)).boxes.map((b) => [b.name, b.state]))).toEqual({ Customer: 'not_checked', 'Baskets and orders': 'not_checked', 'Checkout service': 'matches', 'Basket merge': 'not_checked', 'Clearing job': 'matches', 'Web shop': 'matches' })
    const n = await difference(s.p, [{ documentId: s.clearing }, { path: 'services/checkout/src/clearing.ts' }], { responsible: P.editor })
    for (const level of ['', `?level=${s.checkout}`]) {
      const map = await mapOf(s.p, level, P.editor)
      expect([box(map, 'Clearing job'), box(map, 'Checkout service')].map((b) => [b.state, b.differences, b.missing])).toEqual([['differs', 1, 0], ['differs', 1, 0]])
      expect(map.differences).toEqual([{ number: n, state: 'waits', isMine: true, boxes: [s.clearing] }])
    }
    expect((await mapOf(s.p)).differences[0]!.isMine).toBe(false)
    expect(box(await mapOf(s.p), 'Web shop').state).toBe('matches')

    const decided = await x.ok(P.editor, 'POST', `/spec-projects/${s.p.id}/differences/${n}/decide`, { answer: 'code_wrong' })
    expect(decided.item).not.toBeNull()
    const after = await mapOf(s.p)
    expect([box(after, 'Clearing job'), box(after, 'Checkout service')].map((b) => [b.state, b.differences, b.decided])).toEqual([['decided', 0, 1], ['decided', 0, 1]])
    expect(after.differences).toEqual([{ number: n, state: 'decided', isMine: false, boxes: [s.clearing] }])
    // nobody works on the bug yet
    expect(box(after, 'Clearing job').work).toEqual([])
    await sql`update work_items set status = 'in_progress' where id = ${decided.item.id}`
    expect(box(await mapOf(s.p), 'Checkout service').work).toEqual([{ id: decided.item.id, key: decided.item.key, title: decided.item.title, status: 'in_progress', run: null }])

    const m = await difference(s.p, [{ documentId: s.web }, { path: 'apps/web/a.ts' }])
    await x.ok(P.editor, 'POST', `/spec-projects/${s.p.id}/differences/${m}/decide`, { answer: 'not_a_difference', reason: 'Both are right' })
    expect(box(await mapOf(s.p), 'Web shop')).toMatchObject({ state: 'matches', differences: 0, decided: 0 })
  })

  test('two people decide at the same moment: one answer, no error 500, and the map says what became of it', async () => {
    const s = await aShop()
    const n = await difference(s.p, [{ documentId: s.clearing }, { path: 'services/checkout/src/clearing.ts' }])
    const decide = (who: Person, body: unknown) => x.w.call(who, 'POST', `${x.org}/spec-projects/${s.p.id}/differences/${n}/decide`, body)
    const [a, b, ...maps] = await Promise.all([decide(P.editor, { answer: 'code_wrong' }), decide(P.owner, { answer: 'not_a_difference', reason: 'It is right' }), ...Array.from({ length: 4 }, () => x.w.call(P.viewer, 'GET', pathOf(s.p)))])
    expect([a!.status, b!.status].sort()).toEqual([200, 409])
    expect(maps.map((m) => m.status)).toEqual([200, 200, 200, 200])
    expect(box(await mapOf(s.p), 'Clearing job').state).toBe(a!.status === 200 ? 'decided' : 'matches')
  })

  test('while the differences are switched off, only the links speak', async () => {
    const s = await aShop()
    await difference(s.p, [{ documentId: s.clearing }, { path: 'services/checkout/src/clearing.ts' }])
    await x.flag('specs.drift_differences', false)
    try {
      const map = await mapOf(s.p)
      expect([box(map, 'Clearing job').state, map.differences, map.failed]).toEqual(['matches', [], []])
    } finally {
      await x.flag('specs.drift_differences', true)
    }
    expect(box(await mapOf(s.p), 'Clearing job').state).toBe('differs')
  })
})

// ── who may see what ────────────────────────────────────────────────────────

describe('who asks', () => {
  test('a guest: a difference in code that they may not open is a number on the box, without a word of it; no agent of the organisation is named', async () => {
    const s = await aShop({ guest: true })
    const n = await difference(s.p, [{ documentId: s.clearing }, { path: 'services/checkout/src/clearing.ts' }])
    // one that only the code is about
    const m = await difference(s.p, [{ path: 'apps/web/a.ts' }, { path: 'elsewhere/x.ts' }])
    for (const who of [P.guest, P.viewer]) {
      const map = await mapOf(s.p, '', who)
      expect(box(map, 'Clearing job')).toMatchObject({ state: 'differs', differences: 1 })
      expect(box(map, 'Web shop')).toMatchObject({ state: 'differs', differences: 1 })
      expect(map.differences).toEqual([{ number: m, state: 'waits', isMine: false, boxes: [s.web] }, { number: n, state: 'waits', isMine: false, boxes: [s.clearing] }])
      expect(JSON.stringify(map)).not.toContain('secret')
    }

    // somebody works on a box; what the agents of the organisation do is not a guest's
    const [own, agents] = [await x.item(s.p, 'By a person'), await x.item(s.p, 'By an agent')]
    await sql`update work_items set status = case when id = ${own.id} then 'in_progress' else 'ready' end where id = any(${[own.id, agents.id]}::uuid[])`
    for (const item of [own, agents]) await sql`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) values (${Bun.randomUUIDv7()}, ${x.A}, ${s.p.id}, ${item.id}, 'document', ${s.web})`
    await run(s.p, own, 'running')
    await run(s.p, agents, 'running')
    const work = async (who: Person) => box(await mapOf(s.p, '', who), 'Web shop').work.map((w) => [w.title, w.run])
    expect(await work(P.viewer)).toEqual([['By a person', 'running'], ['By an agent', 'running']])
    expect(await work(P.guest)).toEqual([['By a person', null]])
  })
  test('another organisation, and somebody without a right on the project: 404 or 403, and nothing says that it exists', async () => {
    const s = await aShop()
    await difference(s.p, [{ documentId: s.clearing }])
    for (const show of ['state', 'work', 'tests', 'changes']) {
      expect(failure(await x.w.call(P.outsider, 'GET', pathOf(s.p, `?show=${show}`)))).toEqual([404, 'not_found'])
      expect(failure(await x.w.call(P.stranger, 'GET', pathOf(s.p, `?show=${show}`)))).toEqual([404, 'not_found'])
      expect((await x.w.call(null, 'GET', pathOf(s.p, `?show=${show}`))).status).toBe(401)
    }
  })
  test('a token without the scope of the tests gets no tests, and hears that the map can not show them', async () => {
    const s = await aShop()
    const token = async (scopes: string[]) => (await x.ok(P.owner, 'POST', '/me/api-tokens', { name: crypto.randomUUID(), scopes, expiresInDays: 7 })).token as string
    const shows = async (scopes: string[]) => DesignMap.parse((await x.w.call(null, 'GET', pathOf(s.p, '?show=tests'), undefined, { authorization: `Bearer ${await token(scopes)}` })).body).shows
    expect(await shows(['specs:read'])).toEqual((await mapOf(s.p, '', P.owner)).shows)
  })
  test('wrong questions: 400 with one sentence', async () => {
    const s = await aShop()
    for (const query of ['?show=everything', '?show=', '?show=tests&show=work', `?level=${'x'.repeat(201)}`, '?tests=1']) {
      const res = await x.w.call(P.viewer, 'GET', pathOf(s.p, query))
      expect([query, ...failure(res)]).toEqual([query, 400, 'validation_failed'])
    }
    expect(failure(await x.w.call(P.viewer, 'GET', pathOf(s.p, '?level=name:nobody&show=changes')))).toEqual([404, 'not_found'])
  })
})

// ── the work ────────────────────────────────────────────────────────────────

describe('the work on a box', () => {
  test('is what is in progress, in review, or with an agent; not what waits, is done, or is of a deleted spec', async () => {
    const s = await aShop()
    const spec = await x.spec(s.p, 'Saved basket', { design: '# Design\n\nThe [clearing job](../../steering/design-clearing-job.md) keeps them longer.\n' })
    await x.write(spec.design, '# Design\n\nThe [clearing job](../../steering/design-clearing-job.md) keeps the baskets longer.\n')
    const items: Record<string, Item> = {}
    for (const status of ['backlog', 'ready', 'in_progress', 'in_review', 'done', 'canceled']) {
      items[status] = await x.item(s.p, `An item ${status}`, { specId: spec.id })
      await sql`update work_items set status = ${status} where id = ${items[status].id}`
    }
    const names = async (name: string) => box(await mapOf(s.p), name).work.map((w) => [w.title, w.run])
    expect(await names('Clearing job')).toEqual([['An item in_progress', null], ['An item in_review', null]])
    expect(await names('Checkout service')).toEqual(await names('Clearing job'))
    expect(await names('Web shop')).toEqual([])

    // a run of an item that is only ready, with another item of its story, and one that is over
    const id = await run(s.p, items.ready!, 'needs_you', [items.backlog!])
    await run(s.p, items.in_review!, 'finished')
    expect(await names('Clearing job')).toEqual([['An item backlog', 'needs_you'], ['An item ready', 'needs_you'], ['An item in_progress', null], ['An item in_review', null]])
    await sql`update work_item_runs set status = 'stopped', finished_at = now() where id = ${id}`
    expect(await names('Clearing job')).toHaveLength(2)

    await sql`update specs set deleted_at = now() where id = ${spec.id}`
    expect(await names('Clearing job')).toEqual([])
  })
  test('of a page that somebody put on the item: the box of its heading, else of the page', async () => {
    const s = await aShop()
    const [store, web] = [await x.item(s.p, 'A faster store'), await x.item(s.p, 'New colours')]
    await sql`update work_items set status = 'in_progress' where id = any(${[store.id, web.id]})`
    await x.ok(P.editor, 'POST', `/work-items/${store.key}/context`, { kind: 'document', documentId: s.overview, heading: 'baskets-and-orders' }).catch(async () => {
      await sql`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id, heading, heading_text) values (${Bun.randomUUIDv7()}, ${x.A}, ${s.p.id}, ${store.id}, 'document', ${s.overview}, 'baskets-and-orders', 'Baskets and orders')`
    })
    await sql`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) values (${Bun.randomUUIDv7()}, ${x.A}, ${s.p.id}, ${web.id}, 'document', ${s.web})`
    const map = await mapOf(s.p)
    expect(map.boxes.filter((b) => b.workCount > 0).map((b) => [b.name, b.work.map((w) => w.title)])).toEqual([['Baskets and orders', ['A faster store']], ['Web shop', ['New colours']]])
  })
})

// ── the tests ───────────────────────────────────────────────────────────────

describe('the criteria of a box', () => {
  test('are proved where "Connections" says so, and only when the map shows them', async () => {
    const s = await aShop()
    const spec = await x.spec(s.p, 'Returns', { design: '# Design\n\nWords.\n' })
    await x.write(spec.design, '# Design\n\nThe [checkout](../../steering/design-checkout-service.md) takes it.\n')
    // 1.1 passed, 1.2 failed, 2.1 has a test that nobody ran
    const [a, b] = [await x.test(s.p, 'It is accepted', [`${spec.slug}:1.1`]), await x.test(s.p, 'It asks for the giver', [`${spec.slug}:1.2`])]
    await x.test(s.p, 'The money goes back', [`${spec.slug}:2.1`])
    await x.result(s.p, a.id, 'pass')
    await x.result(s.p, b.id, 'fail')
    const map = await mapOf(s.p, '?show=tests')
    expect([box(map, 'Checkout service').tests, box(map, 'Clearing job').tests, box(map, 'Web shop').tests]).toEqual([{ criteria: 3, proved: 1, failed: 1 }, null, null])
    const proofs = await Promise.all(['1.1', '1.2', '2.1'].map(async (id) => (await x.connections(s.p, `criterion:${spec.requirements}/${id}`)).nodes[0]))
    expect(proofs.map((n) => n && 'state' in n && n.state)).toEqual(['proved', 'failed', 'not_run'])
    expect((await mapOf(s.p)).boxes.every((each) => each.tests === null)).toBe(true)

    // other words since: it was proved, and is not any more
    await x.write(spec.requirements, requirements(['WHEN a buyer asks within 30 days THE SYSTEM SHALL accept the return.', CRITERIA.b]))
    expect((await x.connections(s.p, `criterion:${spec.requirements}/1.1`)).nodes[0]).toMatchObject({ state: 'was_proved' })
    expect(box(await mapOf(s.p, '?show=tests'), 'Checkout service').tests).toEqual({ criteria: 3, proved: 0, failed: 1 })
  })
  test('also of a spec whose requirements link the part, without its criteria that are "not now"', async () => {
    const s = await aShop()
    const spec = await x.spec(s.p, 'Pay later', { requirements: requirements() })
    await x.write(spec.requirements, `${requirements()}\n\nSee the [web shop](../../steering/design-web-shop.md).\n`)
    expect(box(await mapOf(s.p, '?show=tests'), 'Web shop').tests).toEqual({ criteria: 3, proved: 0, failed: 0 })
    await sql`insert into requirement_scope (id, org_id, project_id, document_id, anchor, anchor_text, importance) values (${Bun.randomUUIDv7()}, ${x.A}, ${s.p.id}, ${spec.requirements}, '2', 'Pay back', 'not_now')`
    expect(box(await mapOf(s.p, '?show=tests'), 'Web shop').tests).toEqual({ criteria: 2, proved: 0, failed: 0 })
  })
  test('also of a spec that changes a feature, at the boxes that the lasting design of the feature names', async () => {
    const s = await aShop()
    const spec = await x.spec(s.p, 'Keep the basket', { requirements: requirements() })
    const make = (body: object) => x.w.call(P.editor, 'POST', `/api/v1/orgs/${x.A}/spec-projects/${s.p.id}/documents`, body)
    const feature = (await make({ kind: 'feature', name: 'saved-basket', title: 'Saved basket' })).body.id as string
    const design = (await make({ kind: 'system_design', name: 'saved-basket-inside', title: 'Saved basket', scope: 'feature', featureId: feature })).body.id as string
    await sql`insert into spec_feature_links (org_id, project_id, spec_id, document_id, created_by, created_at) values (${x.A}, ${s.p.id}, ${spec.id}, ${feature}, ${P.editor.userId}, now())`
    expect(box(await mapOf(s.p, '?show=tests'), 'Web shop').tests).toBeNull()
    await x.write(design, '# Saved basket\n\nThe [web shop](design-web-shop.md) keeps it.\n')
    const map = await mapOf(s.p, '?show=tests')
    expect(map.features.map((f) => [f.feature, f.boxes])).toContainEqual(['Saved basket', [s.web]])
    expect(box(map, 'Web shop').tests).toEqual({ criteria: 3, proved: 0, failed: 0 })
  })
  test('while the module Tests is off the map has none, and does not offer them', async () => {
    const s = await aShop()
    await x.flag('specs.tests', false)
    try {
      const map = await mapOf(s.p, '?show=tests')
      expect([map.shows, map.boxes.every((b) => b.tests === null), map.failed]).toEqual([['state', 'work', 'changes'], true, []])
    } finally {
      await x.flag('specs.tests', true)
    }
  })
})

// ── since the release ───────────────────────────────────────────────────────

describe('since the last release', () => {
  const freeze = (p: Project, name: string, scope: Record<string, unknown> = { type: 'project' }) => x.ok(P.owner, 'POST', `/spec-projects/${p.id}/releases`, { name, kind: 'release', freeze: true, scope })
  const since = async (p: Project) => {
    const map = await mapOf(p, '?show=changes')
    return { release: map.release?.name ?? null, boxes: Object.fromEntries(map.boxes.flatMap((b) => (b.since && (b.since.text || b.since.done > 0) ? [[b.name, [b.since.text, b.since.done]]] : []))) }
  }
  test('what is written since, and what was finished since; the newest release of the whole project counts', async () => {
    const s = await aShop()
    expect(await since(s.p)).toEqual({ release: null, boxes: {} })
    const spec = await x.spec(s.p, 'Saved basket', { design: '# Design\n\nWords.\n' })
    await x.write(spec.design, '# Design\n\nThe [clearing job](../../steering/design-clearing-job.md) keeps the baskets longer.\n')
    const [before, after] = [await x.item(s.p, 'Done before', { specId: spec.id }), await x.item(s.p, 'Done after', { specId: spec.id })]
    await sql`update work_items set status = 'done' where id = ${before.id}`
    await freeze(s.p, '1.4')
    expect(await since(s.p)).toEqual({ release: '1.4', boxes: {} })

    await sql`update work_items set status = 'done' where id = ${after.id}`
    const text = (document: string, more: string) => x.write(document, `---\ninclusion: manual\nkind: system-design\nscope: service\n---\n\n# Web shop\n\n${more}\n\n[Pages](../../apps/web/)\n`)
    await text(s.web, 'Pages of the shop, and of the depot.')
    await design(s.p, 'Letters', 'service', 'Sends letters.')
    expect(await since(s.p)).toEqual({ release: '1.4', boxes: { 'Checkout service': [null, 1], 'Clearing job': [null, 1], 'Web shop': ['changed', 0], Letters: ['new', 0] } })
    // the words are what they were: nothing changed
    await text(s.web, 'Pages of the shop.')
    expect((await since(s.p)).boxes['Web shop']).toBeUndefined()
    // a release of one spec says nothing of the rest
    x.w.clock.now += 61_000
    await freeze(s.p, 'Only the basket', { type: 'specs', specIds: [spec.id] })
    expect((await since(s.p)).release).toBe('1.4')
    x.w.clock.now += 61_000
    const { release: last } = await freeze(s.p, '1.5')
    expect(await since(s.p)).toEqual({ release: '1.5', boxes: {} })
    // one that is deleted is none
    await sql`update spec_releases set deleted_at = now(), delete_reason = 'A mistake' where id = ${last.id}`
    expect((await since(s.p)).release).toBe('1.4')
    expect((await mapOf(s.p)).release).toBeNull()
  })
})

// ── something cannot be read ────────────────────────────────────────────────

describe('something cannot be read', () => {
  const without = async <T>(table: string, use: () => Promise<T>): Promise<T> => {
    await sql.unsafe(`alter table ${table} rename to ${table}_away`)
    try {
      return await use()
    } finally {
      await sql.unsafe(`alter table ${table}_away rename to ${table}`)
    }
  }
  test('each on its own: the map is there, says what is missing, and claims nothing that it does not know', async () => {
    const s = await aShop()
    await looked(s.web, 'missing')
    const item = await x.item(s.p, 'New colours')
    await sql`update work_items set status = 'in_progress' where id = ${item.id}`
    await sql`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) values (${Bun.randomUUIDv7()}, ${x.A}, ${s.p.id}, ${item.id}, 'document', ${s.web})`
    const spec = await x.spec(s.p, 'Returns', { design: '# Design\n\nWords.\n' })
    await x.write(spec.design, '# Design\n\nThe [checkout](../../steering/design-checkout-service.md) takes it.\n')
    expect(box(await mapOf(s.p, '?show=tests'), 'Checkout service').tests).toMatchObject({ criteria: 3 })
    const whole = await mapOf(s.p)
    const names = (map: DesignMap) => map.boxes.map((b) => b.name)

    const noDifferences = await without('drift_difference_places', () => mapOf(s.p))
    expect([noDifferences.failed, names(noDifferences)]).toEqual([['differences'], names(whole)])
    expect(['Clearing job', 'Checkout service', 'Web shop'].map((n) => box(noDifferences, n).state)).toEqual(['unknown', 'unknown', 'differs'])
    expect(box(noDifferences, 'Web shop').work).toHaveLength(1)

    const noWork = await without('work_item_run_items', () => mapOf(s.p))
    expect([noWork.failed, noWork.boxes.flatMap((b) => b.work)]).toEqual([['work'], []])
    expect(noWork.boxes.map((b) => b.state)).toEqual(whole.boxes.map((b) => b.state))

    const noTests = await without('requirement_scope', () => mapOf(s.p, '?show=tests'))
    expect([noTests.failed, noTests.boxes.map((b) => b.state)]).toEqual([['tests'], whole.boxes.map((b) => b.state)])
    const noChanges = await without('spec_releases', () => mapOf(s.p, '?show=changes'))
    expect([noChanges.failed, noChanges.release]).toEqual([['changes'], null])
    expect(x.w.lines.filter((l) => l.includes('specs.design_map.fact_failed'))).toHaveLength(4)
    expect(x.w.lines.some((l) => l.includes('fact_failed') && l.includes('New colours'))).toBe(false)
    expect(await mapOf(s.p)).toEqual(whole)
  })
})

// ── a large project ─────────────────────────────────────────────────────────

test('60 parts with 300 differences and 2,000 items: each of the four under 500 ms', async () => {
  const p = await project()
  const ids: string[] = []
  for (let i = 0; i < 60; i++) {
    ids.push(await design(p, `Part ${i}`, 'service', `Does ${i}.\n\n[Its code](../../parts/p${i}/)\n\n${Array.from({ length: 5 }, (_, k) => block(`name: Piece${i}x${k}`, `responsibility: Does the step ${k}`)).join('\n\n')}`))
  }
  for (let i = 0; i < 300; i++) await difference(p, [{ documentId: ids[i % 60]! }, { path: `parts/p${(i * 7) % 60}/f${i}.ts` }], { state: i % 3 === 0 ? 'code_wrong' : 'open' })
  await sql`insert into work_items (id, org_id, project_id, number, title, status) select gen_random_uuid(), ${x.A}, ${p.id}, 10000 + i, 'Item ' || i, case when i % 10 = 0 then 'in_progress' when i % 3 = 0 then 'done' else 'backlog' end from generate_series(1, 2000) i`
  await sql`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) select gen_random_uuid(), org_id, project_id, id, 'document', (${ids}::uuid[])[1 + number % 60] from work_items where project_id = ${p.id} and status in ('in_progress', 'done')`
  await x.ok(P.owner, 'POST', `/spec-projects/${p.id}/releases`, { name: 'All', kind: 'release', freeze: true, scope: { type: 'project' } })
  for (const show of ['state', 'work', 'tests', 'changes']) {
    const times: number[] = []
    let map: DesignMap | null = null
    for (let i = 0; i < 10; i++) {
      const start = performance.now()
      const res = await x.w.call(P.viewer, 'GET', pathOf(p, `?show=${show}`))
      times.push(performance.now() - start)
      map = DesignMap.parse(res.body)
    }
    times.sort((a, b) => a - b)
    console.log(`${show}: median ${Math.round(times[5]!)} ms, slowest ${Math.round(times[9]!)} ms`)
    expect(times[8]!).toBeLessThan(500)
    expect([map!.boxes.length, map!.differences.length, map!.failed]).toEqual([360, 300, []])
  }
})
