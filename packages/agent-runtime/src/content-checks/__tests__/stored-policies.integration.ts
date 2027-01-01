/** Which package's rules hold for a text (SAF-1): by the run, the release or the case that it belongs to, with real runs in a PostgreSQL of this machine. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { PackageContentRulesSchema } from '@nexgile/agent-spec/schema'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, parseContentPolicy, StoredPolicies } from '../index.ts'
import { moveRun } from '../../store/index.ts'
import { type StartsWorld as World, StartsWorld, type TestArea, workflow } from '../../triggers/__tests__/world.ts'

const EMAIL = 'content_rules: { data: [{ kinds: [email], places: [input], then: refuse }] }\n'
const PHONE = 'content_rules: { data: [{ kinds: [phone], places: [input], then: hide }] }\n'

let world: World
let area: TestArea
let ofArea: ContentPolicy
const asked = { database: 0, releases: 0 }
let policies: StoredPolicies
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world.drop())
beforeEach(async () => {
  area = await world.area()
  ofArea = DEFAULT_CONTENT_POLICY
  Object.assign(asked, { database: 0, releases: 0 })
  const { store } = world.t
  policies = new StoredPolicies({
    store: { inArea: (...args: Parameters<typeof store.inArea>) => (asked.database++, store.inArea(...args)) } as typeof store,
    ofArea: () => ofArea,
    load: (...args) => (asked.releases++, area.releases.load(...args)),
  })
})

const rulesFor = async (of: Parameters<StoredPolicies['of']>[1]) => {
  const { email, phone } = (await policies.of(area.id, of)).places.input
  return [email, phone]
}
const begin = async (order: string) => {
  const runId = await area.started({ order }, { idempotencyKey: `request ${order}` })
  const { scope } = area.program.given.at(-1)!
  return { runId, caseId: scope.caseId, release: scope.releaseDigest }
}
const end = (runId: string) => area.inArea((tx) => moveRun(tx, runId, { from: ['queued', 'running'], to: 'canceled', at: area.clock.now(), error: { code: 'canceled', message: 'For a test' } }))

test('a run keeps the rules of the release that it began with, and its case has those of the runs that are open', async () => {
  await area.activate(workflow({ key: '${input.order}' }), { head: EMAIL })
  const old = await begin('A-1')
  await area.activate(workflow({ key: '${input.order}' }), { head: PHONE })
  const next = await begin('A-2')
  expect(await rulesFor({ caseId: old.caseId, about: { run: old.runId } })).toEqual(['refuse', 'let_through'])
  expect(await rulesFor({ caseId: next.caseId, about: { run: next.runId } })).toEqual(['let_through', 'hide'])
  // who names no run is asked for the case
  expect([await rulesFor({ caseId: old.caseId }), await rulesFor({ caseId: next.caseId })]).toEqual([['refuse', 'let_through'], ['let_through', 'hide']])
  // the release that is named wins over the one of the case: a repeat with a new one is held to the new one
  expect(await rulesFor({ caseId: old.caseId, release: next.release })).toEqual(['let_through', 'hide'])
  // over or not, a run is held to its own
  await end(old.runId)
  expect(await rulesFor({ caseId: old.caseId, about: { run: old.runId } })).toEqual(['refuse', 'let_through'])
  expect(await rulesFor({ caseId: old.caseId })).toEqual(['refuse', 'let_through'])
})

test('two packages at work on one case: what either of them asks for holds', async () => {
  await area.activate(workflow({ key: '${run.id}' }), { head: EMAIL })
  const first = await begin('A-1')
  await area.activate(workflow({ key: '${run.id}' }), { head: PHONE })
  const second = await begin('A-2')
  // as a workflow that another one has started works on the case of that one
  await world.sql`update runs set case_id = ${first.caseId} where area_id = ${area.id} and id = ${second.runId}`
  expect(await rulesFor({ caseId: first.caseId })).toEqual(['refuse', 'hide'])
  await end(first.runId)
  expect(await rulesFor({ caseId: first.caseId })).toEqual(['let_through', 'hide'])
})

test('a text without a run and without a case has the rules of the area, and so has one of a release that nobody can read', async () => {
  ofArea = parseContentPolicy({ places: { input: { email: 'note' } } })
  expect(await policies.of(area.id, {})).toBe(ofArea)
  expect(asked).toEqual({ database: 0, releases: 0 })
  for (const of of [{ caseId: 'search' }, { caseId: 'sign-of-life:a:b', release: 'f'.repeat(64) }, { caseId: 'x', about: { run: crypto.randomUUID() } }]) expect(await policies.of(area.id, of)).toBe(ofArea)
})

test('what never changes is asked once: 1,000 texts of a run cost one look into the database and one at the release, and a change of the area counts at once', async () => {
  await area.activate(undefined, { head: EMAIL })
  const { runId, caseId } = await begin('A-1')
  const of = { caseId, about: { run: runId } }
  const first = await policies.of(area.id, of)
  for (let i = 0; i < 1_000; i++) expect(await policies.of(area.id, of)).toBe(first)
  expect(asked).toEqual({ database: 1, releases: 1 })
  ofArea = parseContentPolicy({ places: { input: { phone: 'refuse' } } })
  expect(await rulesFor(of)).toEqual(['refuse', 'refuse'])
  ofArea = DEFAULT_CONTENT_POLICY
  expect(await rulesFor(of)).toEqual(['refuse', 'let_through'])
  expect(asked).toEqual({ database: 1, releases: 1 })
})

test('while the database is away nobody hears that a text may go on, and nothing wrong is remembered', async () => {
  await area.activate(undefined, { head: EMAIL })
  const { runId, caseId } = await begin('A-1')
  const { store } = world.t
  let isAway = true
  const load = area.releases.load.bind(area.releases)
  const away = new StoredPolicies({
    store: { inArea: (...args: Parameters<typeof store.inArea>) => (isAway ? Promise.reject(new Error('The database is away')) : store.inArea(...args)) } as typeof store,
    ofArea: () => ofArea, load: (...args) => (isAway ? Promise.reject(new Error('The files are away')) : load(...args)),
  })
  for (const of of [{ caseId, about: { run: runId } }, { caseId }, { caseId, release: 'a'.repeat(64) }]) await expect(away.of(area.id, of)).rejects.toThrow('away')
  isAway = false
  expect((await away.of(area.id, { caseId, about: { run: runId } })).places.input.email).toBe('refuse')
})

test('a draft that is not installed is known by its digest, only in its area', async () => {
  const digest = 'd'.repeat(64)
  await policies.knows(area.id, digest, { manifest: { content_rules: PackageContentRulesSchema.parse({ data: [{ kinds: ['email'], then: 'ask' }] }) } as never })
  expect(await rulesFor({ caseId: 'new', release: digest })).toEqual(['ask', 'let_through'])
  expect((await policies.of('elsewhere', { release: digest })).places.input.email).toBe('let_through')
  expect(asked).toEqual({ database: 0, releases: 1 })
})

test('fast enough for a Runtime with 50 areas and a package with every rule: far less than a millisecond for a text', async () => {
  await area.activate(undefined, { head: `content_rules: { data: [{ kinds: [email, phone, iban, card, name, address], places: [to_model], then: hide }], own: [${Array.from({ length: 50 }, (_, at) => `{ name: "rule ${at}", words: [${Array.from({ length: 100 }, (_, n) => `word${at}x${n}`).join(', ')}], then: note }`).join(', ')}] }\n` })
  const runs = await Promise.all(Array.from({ length: 5 }, (_, at) => begin(`A-${at}`)))
  const layers = Array.from({ length: 50 }, () => parseContentPolicy({ places: { to_model: { email: 'note' } } }))
  const many = new StoredPolicies({ store: world.t.store, ofArea: (id) => layers[Number(id.split('#')[1] ?? 0)]!, load: (_area, digest) => area.releases.load(area.id, digest) })
  for (const { runId, caseId } of runs) await many.of(area.id, { caseId, about: { run: runId } })
  const took: number[] = []
  for (let round = 0; round < 10_000; round++) {
    const { release, caseId } = runs[round % 5]!
    const began = performance.now()
    await many.of(`${area.id}#${round % 50}`, { caseId, release })
    took.push(performance.now() - began)
  }
  took.sort((a, b) => a - b)
  expect(took[5_000]!).toBeLessThan(0.5)
  expect(took[9_500]!).toBeLessThan(1)
  if (process.env.SAYS_TIMES) console.log(`median ${took[5_000]!.toFixed(4)} ms, p95 ${took[9_500]!.toFixed(4)} ms, most ${took.at(-1)!.toFixed(2)} ms`)
})

test('kinds that an area asks for by name hold only with the part that finds them, whoever asks: the area or a package (GRD-7)', async () => {
  await area.activate(workflow({ key: '${input.order}' }), { head: 'content_rules: { data: [{ kinds: [date, email], places: [to_model], then: hide }], hidden_as: { date: moved } }\n' })
  const { caseId, release } = await begin('A-1')
  ofArea = parseContentPolicy({ places: { to_model: { link: 'hide', phone: 'hide' } } })
  let hasPart = false
  const now = new StoredPolicies({ store: world.t.store, ofArea: () => ofArea, load: (...args) => area.releases.load(...args), holdsChosen: () => hasPart })
  const holds = async () => {
    const { places: { to_model: { date, email, link, phone } }, hiddenAs } = await now.of(area.id, { caseId, release })
    return [date, email, link, phone, hiddenAs.date]
  }
  expect(await holds()).toEqual(['let_through', 'hide', 'let_through', 'hide', 'whole'])
  hasPart = true
  expect(await holds()).toEqual(['hide', 'hide', 'hide', 'hide', 'moved'])
  hasPart = false
  expect(await holds()).toEqual(['let_through', 'hide', 'let_through', 'hide', 'whole'])
})
