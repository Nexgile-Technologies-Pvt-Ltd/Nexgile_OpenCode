/**
 * DGN-4 through HTTP on PostgreSQL: which box of the map each feature lives on, on the small shop (small-shop.ts) with OPS-01's fake GitHub; that it
 * follows the code after a push; a person's word about it, that stays; what stands behind a box and a feature, as their own pages say it; and
 * what somebody sees who has a role on a part of the project.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DesignMap, DesignMapFromCode, FeaturesNumbers, MapAbout, MapFeaturePlaces, MapFeatures, SuggestionList, type MapFeature } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { Project } from '../../connections/__tests__/world.ts'
import { sharedTrees } from '../../design-docs/link-check.ts'
import { codeCheckEnv } from '../../rule-evidence/env.ts'
import { followEvidence } from '../../rule-evidence/pushes.ts'
import { mapWorld, type MapWorld } from './map-world.ts'
import { SMALL_SHOP } from './small-shop.ts'

setDefaultTimeout(60_000)

const CANCEL = `import pg from 'pg'
const db = new pg.Pool()

export async function cancelOrder(id: string, reason: string) {
  if (reason.trim() === '') throw new Error('why?')
  return db.query("update orders set status = 'canceled', reason = $2 where id = $1", [id, reason])
}

export async function reopenOrder(id: string) {
  return db.query("update orders set status = 'open', reason = null where id = $1", [id])
}
`
const PAY = `export const charge = (order: { id: string; total: number }) => fetch('https://api.stripe.com/v1/charges', { method: 'POST', body: JSON.stringify(order) })
export const refund = (order: { id: string }) => fetch('https://api.stripe.com/v1/refunds', { method: 'POST', body: JSON.stringify(order) })
`
const FILES = { ...SMALL_SHOP, 'services/ordering-api/src/cancel.ts': CANCEL, 'services/payment-service/src/refunds.ts': PAY, 'apps/back-office/app/cancel/page.tsx': 'export default () => null\n' }

let x: MapWorld
let P: MapWorld['P']
/** The shop that most tests read. */
let shop: { p: Project; map: DesignMap }

beforeAll(async () => {
  x = await mapWorld('dgn4', { shop: FILES, moving: FILES })
  P = x.P
  await x.fullDepth(true)
  shop = await aShop('shop')
}, 120_000)
afterAll(async () => void (await x?.stop()), 60_000)
beforeEach(async () => {
  x.gh.clearFaults()
  sharedTrees.clear()
  x.w.clock.now += 7_201_000
  await x.fullDepth(true)
})

// ── what the tests say ──────────────────────────────────────────────────────

const mapOf = async (p: Project, who: Person = P.viewer) => DesignMap.parse(await x.ok(who, 'GET', `/spec-projects/${p.id}/design-map`))
async function until(is: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await is()) return
    await Bun.sleep(50)
  }
  throw new Error('it did not come')
}
/** A project whose map was made from the code of this repository, and accepted. */
async function aShop(repository: string, o: { guest?: boolean } = {}): Promise<{ p: Project; map: DesignMap }> {
  const p = await x.project(o)
  await x.connect(p, repository)
  const made = DesignMapFromCode.parse(await x.ok(P.editor, 'POST', `/spec-projects/${p.id}/design-map/from-code`))
  const { items } = SuggestionList.parse(await x.ok(P.editor, 'GET', `/documents/${made.document!.id}/suggestions?status=pending&limit=500`))
  for (const s of items) await x.ok(P.editor, 'POST', `/suggestions/${s.id}/accept`)
  await until(async () => (await mapOf(p)).boxes.filter((b) => b.component !== null).length === made.suggested.length)
  return { p, map: await mapOf(p) }
}
const boxOf = (map: DesignMap, name: string): string => {
  const found = map.boxes.filter((b) => b.name === name)
  expect([name, found.length]).toEqual([name, 1])
  return found[0]!.id
}

let made = 0
const page = (title: string, more = '', rules = 2) => `# ${title}\n\nWhat the shop does.${more === '' ? '' : `\n\n${more}`}\n\n## Requirements\n\n${Array.from({ length: rules }, (_, i) => `- REQ-SHP-00${i + 1}: Rule number ${i + 1}.`).join('\n')}\n`
/** A feature; `more`: what else its page says; `code`: lines at its first rule. */
async function feature(p: Project, title: string, o: { more?: string; code?: Array<[path: string, from: number, to?: number]>; parent?: string } = {}): Promise<string> {
  x.w.clock.now += 61_000
  const { id } = await x.document(p, { kind: 'feature', name: `f-${++made}`, title })
  await x.write(id, page(title, o.more))
  for (const [path, lineFrom, lineTo] of o.code ?? []) await x.source(id, 'REQ-SHP-001', { kind: 'code', path, lineFrom, lineTo: lineTo ?? lineFrom })
  if (o.parent) await x.ok(P.editor, 'PATCH', `/documents/${id}/position`, { parentId: o.parent })
  return id
}
const read = (p: Project, who: Person | null = P.viewer, headers: Record<string, string> = {}) => x.w.call(who, 'GET', `${x.org}/spec-projects/${p.id}/design-map/features`, undefined, headers)
async function features(p: Project, who: Person = P.viewer): Promise<MapFeatures & { by: Map<string, MapFeature> }> {
  const res = await read(p, who)
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  const all = MapFeatures.parse(res.body)
  return { ...all, by: new Map(all.items.map((f) => [f.id, f])) }
}
/** Where it lives, in words: `Ordering code 2`. */
async function lives(p: Project, id: string, who: Person = P.viewer): Promise<string[]> {
  const names = new Map((await mapOf(p)).boxes.map((b) => [b.id, b.name]))
  return (await features(p, who)).by.get(id)!.boxes.map((b) => `${names.get(b.box) ?? b.box} ${b.by.join('+')} ${b.files}`)
}
const askAbout = (p: Project, at: Record<string, string>, who: Person | null = P.viewer) => x.w.call(who, 'GET', `${x.org}/spec-projects/${p.id}/design-map/about?${new URLSearchParams(at)}`)
async function about(p: Project, at: { box: string } | { feature: string }, who: Person = P.viewer): Promise<MapAbout> {
  const res = await askAbout(p, at, who)
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return MapAbout.parse(res.body)
}
const say = (id: string, body: Record<string, unknown>, who: Person | null = P.editor, headers: Record<string, string> = {}) => x.w.call(who, 'PUT', `${x.org}/documents/${id}/map-places`, body, headers)
async function place(id: string, body: { add?: string[]; remove?: string[]; version: number }, who: Person = P.editor): Promise<MapFeaturePlaces> {
  const res = await say(id, body, who)
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return MapFeaturePlaces.parse(res.body)
}
async function flag(p: Project, documentId: string, words: string, o: { status?: string; kind?: string | null } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const status = o.status ?? 'open'
  await x.w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, created_by, created_at, updated_at, kind, resolved_at, resolved_by)
    values (${id}, ${x.A}, ${p.id}, ${documentId}, ${{ type: 'document' }}::jsonb, ${status}, ${P.viewer.userId}, now(), now(), ${o.kind === undefined ? 'contradicts' : o.kind}, ${status === 'open' ? null : new Date()}, ${status === 'open' ? null : P.editor.userId})`
  await x.w.t.admin`insert into spec_comments (id, org_id, thread_id, source, author_user_id, body, created_at) values (${Bun.randomUUIDv7()}, ${x.A}, ${id}, 'person', ${P.viewer.userId}, ${words}, now())`
  return id
}
const area = async (p: Project, documentIds: string[], role = 'viewer') => expect((await x.w.call(P.owner, 'PUT', `${x.org}/spec-projects/${p.id}/area-members/${P.stranger.userId}`, { role, documentIds })).status).toBe(200)
const design = async (p: Project, title: string, text: string, o: { scope?: string; feature?: string } = {}): Promise<string> => {
  const { id } = await x.document(p, { kind: 'system_design', name: `d-${++made}`, title, scope: o.scope ?? 'overview', ...(o.feature ? { featureId: o.feature } : {}) })
  await x.write(id, `---\ninclusion: manual\nkind: system-design\nscope: ${o.scope ?? 'overview'}\n---\n\n# ${title}\n\n${text}\n`)
  return id
}

describe('where a feature lives', () => {
  test('its lines of code put it on their part, without a press; a feature without any stands nowhere', async () => {
    const { p } = shop
    const cancel = await feature(p, 'Cancel an order', { code: [['services/ordering-api/src/cancel.ts', 4, 7], ['services/ordering-api/src/index.ts', 1], ['services/payment-service/src/refunds.ts', 2], ['apps/back-office/app/cancel/page.tsx', 1]] })
    const nowhere = await feature(p, 'Loyalty points')
    expect(await lives(p, cancel)).toEqual(['Ordering code 2', 'Back office code 1', 'Payment code 1'])
    const all = await features(p)
    expect(all.part).toBeNull()
    expect(all.by.get(cancel)).toMatchObject({ title: 'Cancel an order', flags: 0, work: 'built', code: 4, said: null, lost: [], version: 0 })
    expect(all.by.get(nowhere)).toMatchObject({ boxes: [], code: 0, said: null, version: 0 })
  })

  test('a link in its page counts, to lines and to a part; so does its design', async () => {
    const { p, map } = shop
    const linked = await feature(p, 'Look for a product', { more: 'See [the reading](../../services/catalog-api/src/index.ts#L1-L2).' })
    expect(await lives(p, linked)).toEqual(['Catalog code 1'])
    const designed = await feature(p, 'Send a parcel')
    const component = map.boxes.find((b) => b.name === 'Shipping')!
    await design(p, 'How a parcel is sent', `The [parcel](../../services/shipping/src/index.ts) goes to the carrier.`, { scope: 'feature', feature: designed })
    expect((await lives(p, designed)).map((l) => l.split(' ')[0])).toEqual([component.name])
  })

  test('what an agent read for it counts until the page names a line of its own', async () => {
    const { p } = shop
    const id = await feature(p, 'Send a mail')
    const read = async (places: Array<Record<string, unknown>>) => {
      const run = Bun.randomUUIDv7()
      await x.w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind, ended_at) values (${run}, ${x.A}, ${p.id}, 'done', 10, 'check', now())`
      await x.w.t.admin`insert into recovery_features (id, org_id, project_id, run_id, position, code, name, places, document_id, created_at)
        values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, ${run}, 1, 'MAI', 'Send a mail', (${{ places }}::jsonb) -> 'places', ${id}, ${new Date((x.w.clock.now += 1_000))})`
    }
    expect(await lives(p, id)).toEqual([])
    const repositoryId = ((await x.w.t.admin`select id from spec_project_repositories where project_id = ${p.id}`) as Array<{ id: string }>)[0]!.id
    await read([{ repositoryId, repository: 'octo-org/shop', path: 'services/shipping', files: 3 }])
    expect(await lives(p, id)).toEqual(['Shipping code 3'])
    // the newest run counts; what it only read beside it is not where the feature lives
    await read([{ repositoryId, repository: 'octo-org/shop', path: 'services/mail-worker/src', files: 2 }, { repositoryId, repository: 'octo-org/shop', path: 'services/catalog-api', files: 9, alsoRead: true }])
    expect(await lives(p, id)).toEqual(['Mail worker code 2'])
    // of what a run read there are no lines yet: the folder is shown
    expect((await about(p, { feature: id })).code).toMatchObject({ count: 1, items: [{ path: 'services/mail-worker/src', lineFrom: null, features: [id] }] })
    await x.source(id, 'REQ-SHP-001', { kind: 'code', path: 'services/ordering-api/src/cancel.ts', lineFrom: 4, lineTo: 4 })
    expect(await lives(p, id)).toEqual(['Ordering code 1'])
  })

  test('the code moves in a push: the feature stands on the other part at once, and the page is not touched', async () => {
    const { p } = await aShop('moving')
    const id = await feature(p, 'Cancel an order', { code: [['services/ordering-api/src/cancel.ts', 4, 7]] })
    expect(await lives(p, id)).toEqual(['Ordering code 1'])
    const [connection] = (await x.w.t.admin`select id from spec_project_repositories where project_id = ${p.id}`) as Array<{ id: string }>
    await x.push('moving', { 'services/ordering-api/src/cancel.ts': null, 'services/payment-service/src/cancel.ts': `// moved\n${CANCEL}` })
    sharedTrees.clear()
    await followEvidence(codeCheckEnv(x.w.deps), x.A, { projectId: p.id, repositoryId: connection!.id, before: null })
    expect(await lives(p, id)).toEqual(['Payment code 1'])
    expect((await about(p, { feature: id })).code.items).toMatchObject([{ path: 'services/payment-service/src/cancel.ts', lineFrom: 5, lineTo: 8 }])
    // the file is gone for good: it names nothing any more
    await x.push('moving', { 'services/payment-service/src/cancel.ts': null })
    sharedTrees.clear()
    await followEvidence(codeCheckEnv(x.w.deps), x.A, { projectId: p.id, repositoryId: connection!.id, before: null })
    expect(await lives(p, id)).toEqual([])
  })

  test('a feature that was retired or removed is not on the map, and one that comes back is', async () => {
    const { p } = shop
    const id = await feature(p, 'Pay by telegram', { code: [['services/payment-service/src/refunds.ts', 1]] })
    expect((await features(p)).by.has(id)).toBe(true)
    await x.w.t.admin`update spec_documents set retired_at = now() where id = ${id}`
    expect((await features(p)).by.has(id)).toBe(false)
    expect((await askAbout(p, { feature: id })).status).toBe(404)
    expect((await about(p, { box: boxOf(shop.map, 'Payment') })).features).not.toContain(id)
    expect((await say(id, { add: [boxOf(shop.map, 'Catalog')], version: 0 })).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'not_feature' } } })
    await x.w.t.admin`update spec_documents set retired_at = null where id = ${id}`
    expect(await lives(p, id)).toEqual(['Payment code 1'])
  })
})

describe('a person says where it lives', () => {
  test('to a part and off a part: it stays after a push and when the map is written again', async () => {
    const { p, map } = shop
    const id = await feature(p, 'Say why', { code: [['services/ordering-api/src/cancel.ts', 5]] })
    const [ordering, storefront, catalog] = [boxOf(map, 'Ordering'), boxOf(map, 'Storefront'), boxOf(map, 'Catalog')]
    const first = await place(id, { add: [storefront], version: 0 })
    expect(first).toMatchObject({ id, version: 1, lost: [], said: { by: expect.any(String) } })
    expect(await lives(p, id)).toEqual(['Storefront person 0', 'Ordering code 1'])
    // moved in one step: off the part that only the code says
    const moved = await place(id, { add: [catalog], remove: [ordering, storefront], version: 1 })
    expect(moved.version).toBe(2)
    expect(await lives(p, id)).toEqual(['Catalog person 0'])
    // the code changes and is read again
    await x.push('shop', { 'services/ordering-api/src/cancel.ts': `// one more line\n${CANCEL}` })
    sharedTrees.clear()
    const [connection] = (await x.w.t.admin`select id from spec_project_repositories where project_id = ${p.id}`) as Array<{ id: string }>
    await followEvidence(codeCheckEnv(x.w.deps), x.A, { projectId: p.id, repositoryId: connection!.id, before: null })
    expect(await lives(p, id)).toEqual(['Catalog person 0'])
    // the map is made from the code again, and has nothing against it
    await x.ok(P.editor, 'POST', `/spec-projects/${p.id}/design-map/from-code`)
    expect(await lives(p, id)).toEqual(['Catalog person 0'])
    // back to where the code says: nobody said anything then
    const back = await place(id, { add: [ordering], remove: [catalog], version: 2 })
    expect(back).toMatchObject({ version: 3, said: null })
    expect(await lives(p, id)).toEqual(['Ordering code 1'])
    // it is in the project's activity, without a word of the page
    const activity = (await x.w.t.admin`select data from spec_activity where document_id = ${id} and verb = 'specs.feature.placed' order by id`) as Array<{ data: Record<string, unknown> }>
    expect(activity.map((a) => a.data)).toEqual([{ project_id: p.id, added: 1, removed: 0 }, { project_id: p.id, added: 1, removed: 2 }, { project_id: p.id, added: 1, removed: 1 }])
  })

  test('the part of the word is renamed: the feature stays on it; it is gone: its name is told', async () => {
    const p = await x.project()
    const ids = { shop: await design(p, 'The shop', 'All of it.'), orders: '' }
    ids.orders = await design(p, 'Orders', 'Takes orders.\n\n```component\nname: Orders\n```', { scope: 'service' })
    const id = await feature(p, 'Cancel an order')
    const map = await mapOf(p)
    await place(id, { add: [boxOf(map, 'Orders')], version: 0 })
    await x.write(ids.orders, '---\ninclusion: manual\nkind: system-design\nscope: service\n---\n\n# Order desk\n\nTakes orders.\n\n```component\nname: Orders\n```\n')
    expect((await features(p)).by.get(id)!.boxes).toHaveLength(1)
    await x.w.t.admin`update spec_documents set deleted_at = now() where id = ${ids.orders}`
    expect((await features(p)).by.get(id)).toMatchObject({ boxes: [], lost: ['Orders'], version: 1 })
    await x.w.t.admin`update spec_documents set deleted_at = null where id = ${ids.orders}`
    expect((await features(p)).by.get(id)).toMatchObject({ boxes: [{ by: ['person'] }], lost: [] })
  })

  test('a copy of the project keeps it, with the designs only', async () => {
    const p = await x.project()
    await design(p, 'The shop', 'All of it.')
    const orders = await design(p, 'Orders', 'Takes orders.\n\n```component\nname: Orders\n```', { scope: 'service' })
    const id = await feature(p, 'Cancel an order', { more: `See [the design](../design/orders.md) and [this](component:Orders).` })
    await place(id, { add: [boxOf(await mapOf(p), 'Orders')], version: 0 })
    expect(orders).toBeString()
    for (const [parts, boxes, version] of [[['design', 'features'], ['Orders'], 1], [['features'], [], 0]] as Array<[string[], string[], number]>) {
      x.w.clock.now += 3_601_000
      const { project } = await x.ok(P.owner, 'POST', `/spec-projects/${p.id}/copy`, { name: 'Copy', key: `CP${++made}`, visibility: 'private', parts })
      const names = new Map((await mapOf(project, P.owner)).boxes.map((b) => [b.id, b.name]))
      const { items } = await features(project, P.owner)
      expect(items).toHaveLength(1)
      expect([items[0]!.boxes.map((b) => names.get(b.box)), items[0]!.version, items[0]!.lost]).toEqual([boxes, version, []])
    }
  })

  test('two people at once: the second is asked to look again; the same request twice says it once', async () => {
    const { p, map } = shop
    const id = await feature(p, 'Two at once')
    const [storefront, catalog] = [boxOf(map, 'Storefront'), boxOf(map, 'Catalog')]
    const both = await Promise.all([say(id, { add: [storefront], version: 0 }), say(id, { add: [catalog], version: 0 }, P.owner)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const refused = both.find((r) => r.status === 409)!
    expect(refused.body).toMatchObject({ error: { code: 'conflict', details: { reason: 'changed_meanwhile' } } })
    const winner = both[0]!.status === 200 ? [storefront] : [catalog]
    expect((await features(p)).by.get(id)!.boxes.map((b) => b.box)).toEqual(winner)
    // a connection that broke after the server had it: the same again
    const again = await say(id, { add: winner, version: 0 })
    expect([again.status, again.body.version]).toEqual([200, 1])
    const [told] = (await x.w.t.admin`select count(*)::int as n from spec_activity where document_id = ${id} and verb = 'specs.feature.placed'`) as Array<{ n: number }>
    expect(told!.n).toBe(1)
    // an old version with something else is refused, whoever asks
    expect((await say(id, { add: [boxOf(map, 'Payment')], version: 0 })).status).toBe(409)
    expect((await say(id, { add: [boxOf(map, 'Payment')], version: 2 })).status).toBe(409)
  })

  test('what is no place: a box that the map has not, nothing, too much, a page that is no feature', async () => {
    const { p, map } = shop
    const id = await feature(p, 'No place')
    const other = await x.project()
    const theirs = await design(other, 'Other', 'All.\n\n```component\nname: OtherPart\n```')
    const storefront = boxOf(map, 'Storefront')
    for (const [body, status] of [
      [{ add: ['name:nothing'], version: 0 }, 404],
      [{ add: [storefront, 'name:nothing'], version: 0 }, 404],
      [{ remove: [`doc:${theirs}`], version: 0 }, 404],
      [{ version: 0 }, 400],
      [{ add: [], remove: [], version: 0 }, 400],
      [{ add: [storefront], remove: [storefront], version: 0 }, 400],
      [{ add: [storefront] }, 400],
      [{ add: [storefront], version: -1 }, 400],
      [{ add: [storefront], version: 1.5 }, 400],
      [{ add: [''], version: 0 }, 400],
      [{ add: ['x'.repeat(5_000)], version: 0 }, 400],
      [{ add: Array.from({ length: 101 }, (_, i) => `b${i}`), version: 0 }, 400],
      [{ add: storefront, version: 0 }, 400],
      [{ add: [storefront], version: 0, said_by: P.owner.userId }, 400],
      [[], 400],
    ] as Array<[Record<string, unknown>, number]>) {
      const res = await say(id, body)
      expect([JSON.stringify(body).slice(0, 80), res.status]).toEqual([JSON.stringify(body).slice(0, 80), status])
    }
    expect((await features(p)).by.get(id)).toMatchObject({ boxes: [], version: 0 })
    expect((await say(theirs, { add: ['name:otherpart'], version: 0 })).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'not_feature' } } })
    expect((await say(Bun.randomUUIDv7(), { add: [storefront], version: 0 })).status).toBe(404)
    expect((await say('x', { add: [storefront], version: 0 })).status).toBe(400)
  })

  test('twice the same box is one, and a name with hostile signs is only a name', async () => {
    const { p, map } = shop
    const id = await feature(p, '<img src=x onerror=alert(1)> مرحبا')
    const storefront = boxOf(map, 'Storefront')
    const said = await place(id, { add: [storefront, storefront], version: 0 })
    expect(said.boxes).toHaveLength(1)
    expect((await features(p)).by.get(id)!.title).toContain('<img src=x')
  })
})

describe('what stands behind it', () => {
  test('the flags, the work, the tests and the lines are those of the pages, for one feature with what is below it and for a part', async () => {
    const { p, map } = shop
    const parent = await feature(p, 'Refunds')
    const child = await feature(p, 'Refund to the card', { parent, code: [['services/payment-service/src/refunds.ts', 2]] })
    const wrong = await flag(p, child, 'The money goes back to **another** card.')
    const missing = await flag(p, parent, 'Nothing says who may do it.', { kind: 'missing' })
    await flag(p, child, 'This was settled.', { status: 'resolved' })
    await flag(p, child, 'Only a word.', { kind: null })
    const spec = await x.spec(p, 'Pay back faster', { features: [child] })
    const open = await x.item(p, 'Pay back within a day', { status: 'in_progress' })
    const done = await x.item(p, 'Read the bank')
    await x.w.t.admin`update work_items set spec_id = ${spec.id} where id = any(${`{${open.id},${done.id}}`}::uuid[])`
    await x.w.t.admin`update work_items set status = 'done' where id = ${done.id}`
    const checked = await x.test(p, 'A refund arrives', [`${spec.slug}:1.1`])
    await x.result(p, checked.id, 'fail')

    const all = await features(p)
    const numbers = FeaturesNumbers.parse(await x.ok(P.viewer, 'GET', `/spec-projects/${p.id}/features/numbers`))
    for (const n of numbers.items) expect(all.by.get(n.id)).toMatchObject({ title: n.title, parentId: n.parentId, flags: n.flags, work: n.work, hasTests: n.hasTests, code: n.code.count })
    expect(all.items).toHaveLength(numbers.items.length)
    expect([all.by.get(child)!.flags, all.by.get(parent)!.flags, all.by.get(child)!.work]).toEqual([1, 1, 'doing'])

    const one = await about(p, { feature: child })
    expect(one).toMatchObject({ features: [child], flags: { count: 1, items: [{ threadId: wrong, documentId: child, kind: 'contradicts', words: 'The money goes back to another card.' }] }, work: { count: 1, items: [{ id: open.id, key: open.key, status: 'in_progress', run: null }] } })
    expect(one.code).toMatchObject({ count: 1, files: 1, items: [{ repository: 'octo-org/shop', path: 'services/payment-service/src/refunds.ts', lineFrom: 2, lineTo: 2, features: [child] }] })
    expect(one.code.items[0]!.url).toMatch(/\/octo-org\/shop\/blob\/[0-9a-f]{40}\/services\/payment-service\/src\/refunds\.ts#L2$/)
    // what is below counts with it
    const both = await about(p, { feature: parent })
    expect(both.features.sort()).toEqual([child, parent].sort())
    expect(both.flags.items.map((f) => f.threadId).sort()).toEqual([wrong, missing].sort())
    // the part has what lives on it, and the flag of the feature above stands on no part
    const part = await about(p, { box: boxOf(map, 'Payment') })
    expect(part.features).toContain(child)
    expect(part.features).not.toContain(parent)
    expect(part.flags.items.map((f) => f.threadId)).toEqual([wrong])
    expect(part.work.items.map((w) => w.id)).toEqual([open.id])
    expect(part.code.items.every((c) => c.path.startsWith('services/payment-service/'))).toBe(true)
    expect(one.tests).toMatchObject({ count: 1, items: [{ id: checked.id, title: 'A refund arrives', result: 'fail' }] })
    expect(all.by.get(child)!.hasTests).toBe(true)
  })

  test('the way of a request, from the design of the feature', async () => {
    const { p, map } = shop
    const id = await feature(p, 'Place an order')
    expect((await about(p, { feature: id })).way).toEqual([])
    await design(p, 'How an order is placed', 'The way:\n\n1. Storefront sends the basket to Ordering.\n2. Ordering asks Catalog for the stock.\n3. Somebody waits.\n4. Ordering tells RabbitMQ.', { scope: 'feature', feature: id })
    const names = new Map(map.boxes.map((b) => [b.id, b.name]))
    const { way, designs } = await about(p, { feature: id })
    expect(way.map((s) => s.boxes.map((b) => names.get(b)))).toEqual([['Storefront', 'Ordering'], ['Ordering', 'Catalog'], [], ['Ordering', 'RabbitMQ']])
    expect(way[0]!.words).toBe('Storefront sends the basket to Ordering.')
    expect(designs.map((d) => d.title)).toContain('How an order is placed')
    // a part has no way of its own
    expect((await about(p, { box: boxOf(map, 'Ordering') })).way).toEqual([])
  })

  test('a question that is none: no box and no feature, both, one that is not there, one of another project', async () => {
    const { p, map } = shop
    const id = await feature(p, 'Asked about')
    const other = await x.project()
    const theirs = await feature(other, 'Theirs')
    for (const [at, status] of [[{}, 400], [{ box: boxOf(map, 'Ordering'), feature: id }, 400], [{ box: 'name:nothing' }, 404], [{ box: 'part:1' }, 404], [{ feature: theirs }, 404], [{ feature: Bun.randomUUIDv7() }, 404], [{ feature: 'x' }, 400], [{ box: '' }, 400], [{ box: "' or 1=1 --" }, 404]] as Array<[Record<string, string>, number]>)
      expect([at, (await askAbout(p, at)).status]).toEqual([at, status])
  })
})

describe('who', () => {
  test('may look, and may say it', async () => {
    const { p, map } = await aShop('moving', { guest: true })
    const id = await feature(p, 'Who may', { code: [['services/ordering-api/src/index.ts', 1]] })
    const storefront = boxOf(map, 'Storefront')
    for (const [who, get, put] of [[P.viewer, 200, 403], [P.commenter, 200, 403], [P.guest, 200, 403], [P.stranger, 404, 404], [P.outsider, 404, 404], [null, 401, 401]] as Array<[Person | null, number, number]>) {
      expect([(await read(p, who)).status, (await askAbout(p, { feature: id }, who)).status, (await say(id, { add: [storefront], version: 0 }, who)).status]).toEqual([get, get, put])
    }
    expect((await features(p)).by.get(id)!.version).toBe(0)
    for (const [i, who] of [P.editor, P.owner].entries()) expect((await say(id, i === 0 ? { add: [storefront], version: 0 } : { remove: [storefront], version: 1 }, who)).status).toBe(200)
    // a token reads, and says nothing: a robot does not decide where a feature lives
    const made = await x.w.call(await x.w.signIn(P.editor.email), 'POST', `${x.org}/me/api-tokens`, { name: 'Robot', scopes: ['org:read', 'specs:read', 'specs:write'], expiresInDays: 30 })
    expect(made.status).toBe(201)
    const headers = { authorization: `Bearer ${made.body.token}` }
    const at = `${x.org}/spec-projects/${p.id}`
    for (const path of ['/design-map/features', `/design-map/about?feature=${id}`, '/features/numbers']) {
      const res = await x.w.call(null, 'GET', `${at}${path}`, undefined, headers)
      expect([path, res.status, res.body.error ?? null]).toEqual([path, 200, null])
    }
    expect([401, 403]).toContain((await say(id, { add: [storefront], version: 2 }, null, headers)).status)
    expect((await features(p)).by.get(id)!.version).toBe(2)
  })

  test('with the switch off there is nothing, and the map is as before', async () => {
    const { p, map } = shop
    const id = await feature(p, 'Off')
    await x.fullDepth(false)
    for (const res of [await read(p), await askAbout(p, { feature: id }), await say(id, { add: [boxOf(map, 'Storefront')], version: 0 })]) expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    expect((await mapOf(p)).boxes.length).toBe(map.boxes.length)
  })

  test('a project without a map, and one without features', async () => {
    const p = await x.project()
    expect(await features(p)).toMatchObject({ items: [], part: null })
    const id = await feature(p, 'First')
    expect((await features(p)).by.get(id)).toMatchObject({ boxes: [], version: 0 })
    expect((await say(id, { add: ['name:nothing'], version: 0 })).status).toBe(404)
    // before the first design a feature may be asked about, and no part
    expect(await about(p, { feature: id })).toMatchObject({ features: [id], code: { count: 0 }, designs: [], way: [] })
  })
})

describe('somebody with a part of the project', () => {
  test('sees their features and the parts of these by name; of the rest there is a box and no word, in any answer', async () => {
    const { p, map } = await aShop('moving')
    const mine = await feature(p, 'Send a parcel', { code: [['services/shipping/src/index.ts', 1]] })
    const other = await feature(p, 'Secret discounts', { code: [['services/catalog-api/src/index.ts', 1]] })
    await flag(p, mine, 'The label is wrong.')
    await flag(p, other, 'Nobody may know this.')
    await area(p, [mine])
    const all = await features(p, P.stranger)
    expect(all.items.map((f) => f.id)).toEqual([mine])
    const { part } = all
    expect(part!.boxes.length).toBe(map.boxes.filter((b) => b.level === 'part' || b.parent === null).length)
    expect(part!.boxes.filter((b) => b.name !== null)).toMatchObject([{ name: 'Shipping', kind: 'service' }])
    expect(part!.boxes.every((b) => /^part:\d+$/.test(b.id))).toBe(true)
    const own = part!.boxes.find((b) => b.name === 'Shipping')!.id
    expect(all.items[0]!.boxes).toEqual([{ box: own, by: ['design'], files: 0 }])
    // that it is built is told, and not where
    expect(all.items[0]).toMatchObject({ work: 'built', code: 0 })
    // an arrow has no word where one of its ends is not theirs
    expect(part!.arrows.length).toBeGreaterThan(0)
    expect(part!.arrows.every((a) => a.word === null)).toBe(true)

    const behind = await about(p, { box: own }, P.stranger)
    expect(behind).toMatchObject({ features: [mine], flags: { count: 1 }, code: { count: 0, files: 0, items: [] }, designs: [], way: [] })
    const grey = part!.boxes.find((b) => b.name === null)!.id
    expect(await about(p, { box: grey }, P.stranger)).toMatchObject({ features: [], flags: { count: 0, items: [] }, work: { count: 0 }, code: { count: 0 }, designs: [] })
    // nothing of the others is in any answer: no name, no id, no file, no word
    const answers = [(await read(p, P.stranger)).text, (await askAbout(p, { box: own }, P.stranger)).text, (await askAbout(p, { box: grey }, P.stranger)).text, (await askAbout(p, { feature: mine }, P.stranger)).text]
    const text = answers.join('\n')
    expect(text.length).toBeGreaterThan(500)
    for (const word of ['Secret discounts', other, 'Nobody may know', 'services/', 'Catalog', 'Storefront', 'Ordering', 'PostgreSQL', 'octo-org', 'shipments', 'order placed', ...map.boxes.flatMap((b) => (b.name === 'Shipping' ? [] : [b.id]))]) expect([word, text.includes(word)]).toEqual([word, false])
    // what is not theirs is not there, and the ids of the map are none of theirs
    expect((await askAbout(p, { feature: other }, P.stranger)).status).toBe(404)
    expect((await askAbout(p, { box: map.boxes[0]!.id }, P.stranger)).status).toBe(404)
    expect((await x.w.call(P.stranger, 'GET', `${x.org}/spec-projects/${p.id}/design-map`)).status).toBe(404)
    // to say where a feature lives needs the map
    await area(p, [mine], 'editor')
    expect((await say(mine, { add: [boxOf(map, 'Catalog')], version: 0 }, P.stranger)).status).toBe(404)
    // two features of theirs on two parts: the word between the two is theirs too
    const third = await feature(p, 'Follow a parcel', { code: [['services/ordering-api/src/index.ts', 1]] })
    await area(p, [mine, third])
    expect((await features(p, P.stranger)).part!.boxes.flatMap((b) => b.name ?? []).sort()).toEqual(['Ordering', 'Shipping'])
  })
})

describe('a large project', () => {
  test('40 parts and 500 features: the map and its features under 300 ms each', async () => {
    const p = await x.project()
    await design(p, 'System', 'All of it.')
    for (let i = 0; i < 40; i++) {
      const id = Bun.randomUUIDv7()
      await x.w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, design_scope) values (${id}, ${x.A}, ${p.id}, 'system_design', ${`part-${i}`}, ${`Part ${i}`}, '', ${'0'.repeat(64)}, 0, 'service')`
      await x.write(id, `---\ninclusion: manual\nkind: system-design\nscope: service\n---\n\n# Part ${i}\n\nDoes the work number ${i}, in [its folder](../../services/part-${i}/index.ts).\n\n\`\`\`component\nname: Part${i}\ndepends_on: [${[1, 2, 7].map((d) => `Part${(i + d) % 40}`).join(', ')}]\n\`\`\`\n`)
    }
    await x.w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, position, revision, facts_revision, is_written, criterion_ids)
      select gen_random_uuid(), ${x.A}, ${p.id}, 'feature', 'feature-' || g, 'Feature ' || g, ${page('Many')}, ${'0'.repeat(64)}, 900, 'a' || lpad(g::text, 5, '0') || 'b', 1, 1, true, '{}' from generate_series(1, 500) g`
    await x.w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
      select gen_random_uuid(), org_id, project_id, id, 'REQ-SHP-00' || g, 'A place', 'code', repeat('b', 64), 'agent', now(), now() from spec_documents, generate_series(1, 10) g where project_id = ${p.id} and kind = 'feature'`
    await x.w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      select s.id, s.org_id, s.project_id, 'octo-org/shop', 'services/part-' || ((substr(d.name, 9)::int * 7 + substr(s.anchor, 11)::int) % 40) || '/' || s.id || '.ts', 1, 2, repeat('a', 40), 'x', 'checked', now()
      from requirement_sources s join spec_documents d on d.id = s.document_id where s.project_id = ${p.id}`
    const map = await mapOf(p)
    const all = await features(p)
    expect([map.boxes.filter((b) => b.level === 'part').length, all.items.length]).toEqual([40, 500])
    const timed = async (go: () => Promise<{ status: number }>) => {
      const times: number[] = []
      for (let i = 0; i < 20; i++) {
        const at = performance.now()
        expect((await go()).status).toBe(200)
        times.push(performance.now() - at)
      }
      return times.sort((a, b) => a - b)
    }
    // first as it is right after an import, when PostgreSQL knows no numbers about the project: a plan for a handful of rows took a second here
    for (const known of [false, true]) {
      if (known) await x.w.t.admin`analyze spec_documents, requirement_sources, requirement_source_code`
      for (const [what, go] of [['the features', () => read(p)], ['about a part', () => askAbout(p, { box: map.boxes.find((b) => b.level === 'part')!.id })], ['about a feature', () => askAbout(p, { feature: all.items[0]!.id })]] as Array<[string, () => Promise<{ status: number }>]>) {
        const times = await timed(go)
        console.log(`[DGN-4] ${what}, 40 parts and 500 features${known ? '' : ', just imported'}: median ${Math.round(times[10]!)} ms, p95 ${Math.round(times[18]!)} ms, slowest ${Math.round(times[19]!)} ms`)
        // the quickest quarter: beside other suites the rest measures the machine
        expect(times[5]!).toBeLessThan(300)
        // but no look may compare each place with every other: that took nine seconds, for as long as PostgreSQL knew no better
        expect(times.at(-1)!).toBeLessThan(3000)
      }
    }
  })
})
