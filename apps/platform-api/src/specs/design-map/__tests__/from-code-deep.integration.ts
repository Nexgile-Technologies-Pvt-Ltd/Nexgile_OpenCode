/**
 * DGN-1 through HTTP on PostgreSQL: "Update from the code" with `specs.full_depth`, on the small shop (small-shop.ts), with OPS-01's fake GitHub:
 * names as people say them, words on the arrows, one map over three repositories, a map that is there already, what may be missing, and that
 * nothing of the settings files leaves them. Without the switch the answers are those of design-map.integration.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DesignMap, DesignMapFromCode, SuggestionList } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { Project } from '../../connections/__tests__/world.ts'
import { sharedTrees } from '../../design-docs/link-check.ts'
import { mapWorld, type MapWorld } from './map-world.ts'
import { SHOP_SECRETS, SMALL_SHOP, SMALL_SHOP_ARROWS, SMALL_SHOP_PARTS } from './small-shop.ts'

setDefaultTimeout(60_000)

const folder = (prefix: string) => Object.fromEntries(Object.entries(SMALL_SHOP).filter(([p]) => p.startsWith(prefix)).map(([p, t]) => [p.slice(prefix.length), t]))
const compose = (name: string, environment: Record<string, string>) => `services:\n  ${name}: { build: ., environment: ${JSON.stringify(environment)} }\n`

let x: MapWorld
let P: MapWorld['P']

beforeAll(async () => {
  x = await mapWorld('dgn1', {
    shop: SMALL_SHOP,
    web: { ...folder('apps/storefront/'), 'compose.yaml': compose('storefront', { CATALOG_URL: 'http://catalog-api:4001', ORDERS_URL: 'http://ordering-api:4002' }) },
    catalog: { ...folder('services/catalog-api/'), 'compose.yaml': compose('catalog-api', {}) },
    ordering: { ...folder('services/ordering-api/'), 'compose.yaml': compose('ordering-api', { CATALOG_URL: 'http://catalog-api:4001' }) },
    growing: { 'README.md': 'x' },
  })
  P = x.P
}, 120_000)
afterAll(async () => void (await x?.stop()), 60_000)
beforeEach(async () => {
  x.gh.clearFaults()
  sharedTrees.clear()
  x.w.clock.now += 7_201_000
  await x.fullDepth(true)
})

const mapOf = async (p: Project, who: Person = P.viewer) => DesignMap.parse(await x.ok(who, 'GET', `/spec-projects/${p.id}/design-map`))
const update = async (p: Project, who: Person = P.editor) => DesignMapFromCode.parse(await x.ok(who, 'POST', `/spec-projects/${p.id}/design-map/from-code`))
const pending = async (documentId: string) => SuggestionList.parse(await x.ok(P.editor, 'GET', `/documents/${documentId}/suggestions?status=pending&limit=500`)).items
const decide = (id: string, action: 'accept' | 'reject') => x.ok(P.editor, 'POST', `/suggestions/${id}/${action}`)
async function until(is: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await is()) return
    await Bun.sleep(50)
  }
  throw new Error('it did not come')
}
const arrowsOf = (map: DesignMap) => {
  const names = new Map(map.boxes.map((b) => [b.id, b.name]))
  return map.arrows.map((a) => [names.get(a.from)!, names.get(a.to)!, a.word]).sort()
}
/** Presses, and accepts all of it. */
async function drawn(p: Project): Promise<DesignMap> {
  const out = await update(p)
  for (const s of await pending(out.document!.id)) await decide(s.id, 'accept')
  await until(async () => (await mapOf(p)).boxes.filter((b) => b.component !== null).length === out.suggested.length)
  return mapOf(p)
}

describe('"Update from the code" in full depth', () => {
  test('the small shop: every part as people call it, every arrow with what goes over it, and nothing else', async () => {
    const p = await x.project()
    await x.connect(p, 'shop')
    const map = await drawn(p)
    expect(map.boxes.map((b) => [b.name, b.kind]).sort()).toEqual(SMALL_SHOP_PARTS.map(([name, kind]) => [name, kind]).sort())
    expect(arrowsOf(map)).toEqual(SMALL_SHOP_ARROWS.map((a) => [...a]).sort())
    // the name of the files is the block's own
    expect(map.boxes.find((b) => b.name === 'Ordering')!.component).toBe('OrderingApi')
    // a second press has nothing to say
    expect(await update(p)).toMatchObject({ suggested: [], known: SMALL_SHOP_PARTS.length, waiting: 0, rejected: 0, broken: [], hidden: 0 })
  })

  test('no address, user, password or key of a settings file is in the database or in an answer', async () => {
    const p = await x.project()
    await x.connect(p, 'shop')
    const answer = JSON.stringify([await update(p), await mapOf(p)])
    const rows = JSON.stringify(await x.w.t.admin`select after_text, note from spec_suggestions where project_id = ${p.id}`)
    for (const secret of [...SHOP_SECRETS, 'http://', 'postgres://', 'amqp://', ':4001']) expect([secret, answer.includes(secret), rows.includes(secret)]).toEqual([secret, false, false])
  })

  test('a project with three repositories has one map, with arrows from one into another', async () => {
    const p = await x.project()
    await x.connect(p, 'web', 'catalog', 'ordering')
    const map = await drawn(p)
    expect(map.documents).toHaveLength(1)
    expect(map.boxes.map((b) => b.name).sort()).toEqual(['Catalog', 'Ordering', 'PostgreSQL', 'RabbitMQ', 'Storefront'])
    expect(arrowsOf(map)).toContainEqual(['Storefront', 'Ordering', 'orders'])
    expect(arrowsOf(map)).toContainEqual(['Ordering', 'Catalog', 'stock'])
  })

  test('what was drawn, named or rejected before the switch was on stays: under the name of the files it is the same part', async () => {
    const p = await x.project()
    await x.connect(p, 'shop')
    await x.fullDepth(false)
    const before = await update(p)
    expect(before.suggested.map((s) => s.name)).toContain('Ordering API')
    expect([before.broken, before.hidden, before.suggested.flatMap((s) => s.arrows).some((a) => a.word !== null)]).toEqual([undefined, undefined, false])
    const waiting = await pending(before.document!.id)
    const of = (name: string) => waiting.find((g) => g.note!.startsWith(`From the code: ${name}.`))!.id
    await decide(of('Ordering API'), 'accept')
    await decide(of('Catalog API'), 'reject')
    await until(async () => (await mapOf(p)).boxes.some((b) => b.name === 'Ordering API' && b.component !== null))
    await x.fullDepth(true)
    const after = await update(p)
    // one is there, one was rejected, and the others wait
    expect(after).toMatchObject({ suggested: [], known: 1, rejected: 1, waiting: SMALL_SHOP_PARTS.length - 2 })
    expect((await mapOf(p)).boxes.some((b) => b.name === 'Ordering')).toBe(false)
  })

  test('a repository that the person may not open is not read, and the answer says how many there are and names none', async () => {
    const p = await x.project()
    await x.connect(p, 'shop')
    await x.ok(P.owner, 'PUT', '/git/settings', { agentReadsPersonAccess: true })
    try {
      const out = await update(p)
      expect(out).toMatchObject({ suggested: [], read: 0, hidden: 1, notRead: [], document: null })
      expect(JSON.stringify(out)).not.toMatch(/octo-org|shop/)
    } finally {
      await x.ok(P.owner, 'PUT', '/git/settings', { agentReadsPersonAccess: false })
    }
    expect((await update(p)).suggested).toHaveLength(SMALL_SHOP_PARTS.length)
  })

  test('a build file that does not read is named, and the other parts are there', async () => {
    const p = await x.project()
    await x.push('growing', { 'apps/basket/package.json': '{"name":"basket","scripts":{"start":"node index.js"},"dependencies":{"express":"5"}}', 'services/tax/package.json': '{"name": "tax", ' })
    await x.connect(p, 'growing')
    const out = await update(p)
    expect([out.suggested.map((s) => s.name), out.broken]).toEqual([['Basket'], [{ repository: 'octo-org/growing', path: 'services/tax/package.json' }]])
  })
})
