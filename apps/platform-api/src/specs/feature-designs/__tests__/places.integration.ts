/**
 * DGN-5 on PostgreSQL, through HTTP: every feature has the place of its design from the start (docs/specs/features.md#how-a-feature-works-inside).
 *
 * - the place: where it is said (`…/feature-designs`, the map, the tree of all pages, its own address), of which features, and that nothing of it is in the database;
 * - the first word makes the page: with the words as they were typed, once for two people at the same moment, under a free name;
 * - the design goes with its feature: a new name, retired and brought back, deleted and brought back, taken over into another product;
 * - roles, another organisation, bad input, and the switch: while it is off everything is as before.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { BegunFeatureDesign, DesignMap, DesignPlace, FEATURE_DESIGN_LIMITS, FeatureDesignList, SpecTree, type FeatureOfDesigns, type ProjectDocumentSummary } from '@nexgile/platform-client'
import { parseSpecMarkdown } from '@nexgile/spec-editor'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { errorOf, good, onePageWorld, pageOf, PAY, type OnePageWorld } from '../../one-page/__tests__/one-page-world.ts'

setDefaultTimeout(60_000)

let o: OnePageWorld
beforeAll(async () => {
  o = await onePageWorld('places')
}, 120_000)
afterAll(async () => {
  const logs = [...(o?.w.lines ?? [])].join('\n')
  await o?.close()
  // what somebody typed is in no log line
  expect(logs).not.toContain('SECRETWORD')
}, 60_000)
beforeEach(async () => {
  o.nextHour()
  await o.flip(true)
})

const path = (projectId: string, rest = '') => `/spec-projects/${projectId}/feature-designs${rest}`
const designOf = async (projectId: string, featureId: string, who: Person = o.P.viewer) => FeatureDesignList.parse(good(await o.call(who, 'GET', `${path(projectId)}?featureId=${featureId}`)).body).items[0]!
const byFeature = async (projectId: string, who: Person = o.P.viewer): Promise<FeatureOfDesigns[] | undefined> => DesignMap.parse(good(await o.call(who, 'GET', `/spec-projects/${projectId}/design-map?level=system`)).body).byFeature
const treeOf = async (projectId: string, who: Person = o.P.viewer): Promise<SpecTree> => SpecTree.parse(good(await o.call(who, 'GET', `/spec-projects/${projectId}/contents/tree`)).body)
const placeAt = (projectId: string, name: string, who: Person = o.P.viewer) => o.call(who, 'GET', path(projectId, `/places/${encodeURIComponent(name)}`))
const begin = (projectId: string, featureId: string, text: string, who: Person = o.P.editor) => o.call(who, 'POST', path(projectId, '/places'), { featureId, text })
const begun = async (projectId: string, featureId: string, text = 'One table for each gift card.', who: Person = o.P.editor) => BegunFeatureDesign.parse(good(await begin(projectId, featureId, text, who), 201).body)
const designs = async (projectId: string, query = '') => (good(await o.call(o.P.viewer, 'GET', `/spec-projects/${projectId}/documents?kind=system_design${query}`)).body as { items: ProjectDocumentSummary[] }).items
const stored = async (projectId: string) =>
  ((await o.w.t.admin`select count(*)::int as n from spec_documents where project_id = ${projectId} and kind = 'system_design'`) as Array<{ n: number }>)[0]!.n
let copies = 0
/** What is written in the designs of a project. */
const textOf = async (projectId: string) =>
  ((await o.w.t.admin`select markdown from spec_documents where project_id = ${projectId} and kind = 'system_design' order by name`) as Array<{ markdown: string }>).map((d) => d.markdown)
const row = async (id: string) =>
  ((await o.w.t.admin`select name, title, lock, deleted_at is not null as deleted, retired_at is not null as retired from spec_documents where id = ${id}`) as Array<{ name: string; title: string; lock: string; deleted: boolean; retired: boolean }>)[0]!
const change = async (id: string, body: Record<string, unknown>) => good(await o.call(o.P.editor, 'PATCH', `/documents/${id}`, body)).body as ProjectDocumentSummary
const shape = (items: FeatureOfDesigns[] | undefined) => items?.map((f) => [f.title, f.name, f.isPlace, f.hasText ?? null, ...(f.level > 1 ? [f.level] : [])])

describe('the place of a design', () => {
  test('a new feature has one at once, in the order of the tree, and nothing of it is in the database', async () => {
    const projectId = await o.project()
    const cart = await o.feature(projectId, 'Cart', undefined, 'cart')
    const gift = await o.feature(projectId, 'Gift cards', undefined, 'gift-cards')
    good(await o.call(o.P.editor, 'PATCH', `/documents/${gift}/position`, { parentId: cart }))
    const pay = await o.feature(projectId, 'Payment', pageOf('Payment', 'PAY', [PAY]), 'payment')
    // "Cart" only holds another one together; nobody wrote what it does
    expect(shape(await byFeature(projectId))).toEqual([['Cart', null, false, null], ['Gift cards', 'gift-cards', true, false, 2], ['Payment', 'payment', true, true]])
    expect((await treeOf(projectId)).designPlaces).toEqual([{ featureId: gift, name: 'gift-cards' }, { featureId: pay, name: 'payment' }])
    expect(await designOf(projectId, gift)).toMatchObject({ state: 'none', design: null, place: { name: 'gift-cards', hasText: false } })
    expect((await designOf(projectId, cart)).place).toBeUndefined()
    const { intro, sections, ...there } = DesignPlace.parse(good(await placeAt(projectId, 'gift-cards')).body)
    expect(there).toEqual({ featureId: gift, featureName: 'gift-cards', featureTitle: 'Gift cards', name: 'gift-cards', hasText: false })
    // what belongs there: what the page will start with
    expect(intro).toStartWith('How this feature works inside today')
    expect(sections.map((s) => s.heading)).toEqual(['How it works', 'Parts it uses', 'Data', 'When something fails', 'Decisions'])
    expect(sections[0]!.hint).toStartWith('What happens from the start to the end')
    expect(errorOf(await placeAt(projectId, 'cart'))).toEqual([404, 'not_found'])
    // a group with a text of its own has one too
    await o.write(cart, pageOf('Cart', 'CRT', [PAY]))
    expect(shape(await byFeature(projectId))![0]).toEqual(['Cart', 'cart', true, true])
    expect([await stored(projectId), await designs(projectId)]).toEqual([0, []])
  })

  test('200 features at once make no page, and all of them have their place', async () => {
    const projectId = await o.project()
    await o.w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, updated_at)
      select gen_random_uuid(), ${o.A}, ${projectId}, 'feature', 'part-' || n, 'Part ' || n, '# Part ' || n, encode(sha256(convert_to('# Part ' || n, 'UTF8')), 'hex'), 10, now() from generate_series(1, 200) n`
    const started = performance.now()
    const all = await byFeature(projectId)
    expect(performance.now() - started).toBeLessThan(1_000)
    expect([all!.length, all!.every((f) => f.isPlace), new Set(all!.map((f) => f.name)).size]).toEqual([200, true, 200])
    expect([await stored(projectId), (await treeOf(projectId)).designPlaces!.length]).toEqual([0, 200])
  })

  test('a name that is taken: the place has the next one, and the page gets exactly that', async () => {
    const projectId = await o.project()
    good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/documents`, { kind: 'system_design', name: 'checkout', title: 'Checkout service', scope: 'service' }), 201)
    const feature = await o.feature(projectId, 'Checkout', undefined, 'checkout')
    expect((await designOf(projectId, feature)).place?.name).toBe('checkout-2')
    // that is the name of another feature: it keeps it for its own design
    const second = await o.feature(projectId, 'Second checkout', undefined, 'checkout-2')
    expect(shape(await byFeature(projectId))).toEqual([['Checkout', 'checkout-3', true, false], ['Second checkout', 'checkout-2', true, false]])
    good(await o.call(o.P.owner, 'DELETE', `/documents/${second}`), 204)
    // the address of the page that is there is not the one of the place
    expect(errorOf(await placeAt(projectId, 'checkout'))).toEqual([404, 'not_found'])
    expect((await begun(projectId, feature)).document).toMatchObject({ name: 'checkout-2', title: 'Checkout', design: { featureId: feature } })
  })

  test('the name of the feature changes: the old address of the place leads to it', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Vouchers', undefined, 'vouchers')
    await change(feature, { name: 'gift-cards', title: 'Gift cards' })
    expect(good(await placeAt(projectId, 'vouchers')).body).toMatchObject({ featureId: feature, name: 'gift-cards' })
    good(await o.call(o.P.owner, 'DELETE', `/documents/${feature}`), 204)
    for (const name of ['vouchers', 'gift-cards', 'nothing-like-it', '%', "a'b"]) expect(errorOf(await placeAt(projectId, name))).toEqual([404, 'not_found'])
  })
})

describe('the first word', () => {
  test('makes the page of the feature, with the words where they belong', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Gift cards', undefined, 'gift-cards')
    const { document, isNew } = await begun(projectId, feature, 'One table for each card.\r\n\r\n  # not a heading, *not* bold, [x](y), 1. no list  \nنص 日本語 🧾')
    expect(isNew).toBe(true)
    expect(document).toMatchObject({ kind: 'system_design', name: 'gift-cards', title: 'Gift cards', design: { scope: 'feature', featureId: feature } })
    const markdown = await o.markdownOf(document.id)
    expect(markdown).toStartWith('---\n')
    expect(markdown).toContain('feature: gift-cards')
    const { doc } = parseSpecMarkdown(markdown, 'system_design')
    const typed = (doc.content ?? []).filter((n) => n.type === 'paragraph').map((n) => (n.content ?? []).map((t) => t.text ?? '').join(''))
    // the first paragraph is the starter text's, which says what the page is for
    expect(typed.slice(1, 4)).toEqual(['One table for each card.', '# not a heading, *not* bold, [x](y), 1. no list', 'نص 日本語 🧾'])
    // it is a design like any other now, and its place is gone
    expect(await designOf(projectId, feature)).toMatchObject({ design: { documentId: document.id, name: 'gift-cards' } })
    expect((await designOf(projectId, feature)).place).toBeUndefined()
    expect(shape(await byFeature(projectId))).toEqual([['Gift cards', 'gift-cards', false, null]])
    expect((await treeOf(projectId)).designPlaces).toEqual([])
    expect(errorOf(await placeAt(projectId, 'gift-cards'))).toEqual([404, 'not_found'])
    expect((await designs(projectId)).map((d) => d.id)).toEqual([document.id])
  })

  test('two people at the same moment: one page, and the second is told that it is there', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Gift cards', undefined, 'gift-cards')
    const both = await Promise.all([begun(projectId, feature, 'The words of the first.'), begun(projectId, feature, 'The words of the second.', o.P.editor2), begun(projectId, feature, 'The words of the third.')])
    expect(new Set(both.map((b) => b.document.id)).size).toBe(1)
    expect(both.filter((b) => b.isNew)).toHaveLength(1)
    expect(await stored(projectId)).toBe(1)
    const markdown = await o.markdownOf(both[0]!.document.id)
    expect(['first', 'second', 'third'].filter((who) => markdown.includes(`The words of the ${who}.`))).toHaveLength(1)
  })

  test('nothing is made of nothing, of too much, or of what is no feature', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Gift cards', undefined, 'gift-cards')
    for (const text of ['', '  \n\t ', 'x'.repeat(FEATURE_DESIGN_LIMITS.firstWords + 1)]) expect(errorOf(await begin(projectId, feature, text))).toEqual([400, 'validation_failed'])
    expect(errorOf(await begin(projectId, Bun.randomUUIDv7(), 'A word.'))).toEqual([404, 'not_found'])
    const other = await o.project()
    expect(errorOf(await begin(other, feature, 'A word.'))).toEqual([404, 'not_found'])
    good(await o.call(o.P.owner, 'DELETE', `/documents/${feature}`), 204)
    expect(errorOf(await begin(projectId, feature, 'A word.'))).toEqual([404, 'not_found'])
    expect(await stored(projectId)).toBe(0)
    // as many words as the field takes
    const large = await o.feature(projectId, 'Large', undefined, 'large')
    const { document } = await begun(projectId, large, `${'word '.repeat(FEATURE_DESIGN_LIMITS.firstWords / 5 - 1)}end`)
    expect(await o.markdownOf(document.id)).toContain('word end')
  })

  test('only who may make pages begins one; everybody who reads the project sees the place', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Gift cards', undefined, 'gift-cards')
    for (const who of [o.P.viewer, o.P.commenter]) {
      good(await placeAt(projectId, 'gift-cards', who))
      expect(errorOf(await begin(projectId, feature, 'SECRETWORD', who))).toEqual([403, 'forbidden'])
    }
    for (const who of [o.P.nobody, o.P.outsider]) {
      expect(errorOf(await placeAt(projectId, 'gift-cards', who))).toEqual([404, 'not_found'])
      expect(errorOf(await begin(projectId, feature, 'SECRETWORD', who))).toEqual([404, 'not_found'])
    }
    expect((await o.w.call(null, 'POST', `${o.org()}${path(projectId, '/places')}`, { featureId: feature, text: 'x' })).status).toBe(401)
    expect(await stored(projectId)).toBe(0)
  })

  test('who has a part of the project opens the places of its features, and none of the rest', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Gift cards', undefined, 'gift-cards')
    await o.feature(projectId, 'Secret plan', undefined, 'secret-plan')
    const part = o.P.nobody
    good(await o.call(o.P.owner, 'PUT', `/spec-projects/${projectId}/area-members/${part.userId}`, { role: 'editor', documentIds: [feature] }))
    expect((await treeOf(projectId, part)).designPlaces?.map((place) => place.name)).toEqual(['gift-cards'])
    expect(DesignPlace.parse(good(await placeAt(projectId, 'gift-cards', part)).body)).toMatchObject({ featureId: feature, name: 'gift-cards' })
    expect(errorOf(await placeAt(projectId, 'secret-plan', part))).toEqual([404, 'not_found'])
    // a new page is for who has the whole project
    expect(errorOf(await begin(projectId, feature, 'SECRETWORD', part))).toEqual([404, 'not_found'])
  })
})

describe('the design goes with its feature', () => {
  test('a new name of the feature is the name of its design, until somebody names the design', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Vouchers', undefined, 'vouchers')
    const { document } = await begun(projectId, feature)
    await change(feature, { title: 'Gift cards' })
    expect(await row(document.id)).toMatchObject({ name: 'vouchers', title: 'Gift cards' })
    await change(feature, { name: 'gift-cards' })
    expect(await row(document.id)).toMatchObject({ name: 'gift-cards', title: 'Gift cards' })
    // its old address leads to it, as that of any page
    expect((await designs(projectId))[0]).toMatchObject({ formerNames: ['vouchers'] })
    await change(document.id, { name: 'how-cards-work', title: 'How cards work' })
    await change(feature, { name: 'cards', title: 'Cards' })
    expect(await row(document.id)).toMatchObject({ name: 'how-cards-work', title: 'How cards work' })
  })

  test('retired with its feature, and there again with it', async () => {
    const projectId = await o.project()
    const feature = await o.feature(projectId, 'Gift cards', pageOf('Gift cards', 'GFT', [PAY]), 'gift-cards')
    const { document } = await begun(projectId, feature)
    const today = new Date(o.w.clock.now).toISOString().slice(0, 10)
    const planned = good(await o.call(o.P.editor, 'POST', `/documents/${feature}/retirement`, { reason: 'nobody buys with it', retireOn: today, replacedById: null, touched: 'nobody', told: 'by letter', approverId: o.P.owner.userId }), 201).body
    good(await o.call(o.P.owner, 'POST', `/documents/${feature}/retirement/decision`, { version: planned.plan.version, decision: 'approve' }))
    expect([await row(feature), await row(document.id)]).toMatchObject([{ retired: true, lock: 'approved' }, { retired: true, lock: 'approved' }])
    expect([await designs(projectId), await byFeature(projectId), (await treeOf(projectId)).designPlaces]).toEqual([[], [], []])
    expect((await designs(projectId, '&retired=include')).map((d) => d.id)).toEqual([document.id])
    // whoever has its address still reads it
    expect((await o.call(o.P.viewer, 'GET', `/documents/${document.id}`)).status).toBe(200)
    const now = good(await o.call(o.P.editor, 'GET', `/documents/${feature}/retirement`)).body
    good(await o.call(o.P.editor, 'POST', `/documents/${feature}/retirement/bring-back`, { version: now.plan.version, reason: 'They do after all' }))
    expect(await row(document.id)).toMatchObject({ retired: false, lock: 'none' })
    expect(shape(await byFeature(projectId))).toEqual([['Gift cards', 'gift-cards', false, null]])
  })

  test('deleted with its feature, and there again with it; one that was deleted before stays deleted', async () => {
    const projectId = await o.project()
    const [feature, other] = [await o.feature(projectId, 'Gift cards', undefined, 'gift-cards'), await o.feature(projectId, 'Refunds', undefined, 'refunds')]
    const [design, before] = [(await begun(projectId, feature)).document.id, (await begun(projectId, other)).document.id]
    good(await o.call(o.P.owner, 'DELETE', `/documents/${before}`), 204)
    // its place is free again, under the next name: the name of a deleted page stays taken until it is gone for good
    expect((await designOf(projectId, other)).place?.name).toBe('refunds-2')
    o.w.clock.now += 5_000
    for (const id of [feature, other]) good(await o.call(o.P.owner, 'DELETE', `/documents/${id}`), 204)
    expect(await row(design)).toMatchObject({ deleted: true })
    const back = (id: string) => o.call(o.P.owner, 'POST', `/spec-projects/${projectId}/deleted-documents/${id}/restore`)
    expect(good(await back(feature)).body).toMatchObject({ id: feature, withDesign: true })
    expect(await row(design)).toMatchObject({ deleted: false, name: 'gift-cards' })
    expect(good(await back(other)).body.withDesign).toBeUndefined()
    expect(await row(before)).toMatchObject({ deleted: true })
    expect(shape(await byFeature(projectId))).toEqual([['Gift cards', 'gift-cards', false, null], ['Refunds', 'refunds-2', true, false]])
    // brought back by itself, it takes its place again
    good(await back(before))
    expect(shape(await byFeature(projectId))![1]).toEqual(['Refunds', 'refunds', false, null])
  })

  test('copied with its feature into a project of its own; without the designs the copy has the places of them', async () => {
    const projectId = await o.project()
    const [gift, refunds] = [await o.feature(projectId, 'Gift cards', undefined, 'gift-cards'), await o.feature(projectId, 'Refunds', undefined, 'refunds')]
    await begun(projectId, gift, 'One table for each gift card.')
    const copyWith = async (parts: string[]) => {
      const made = good(await o.call(o.P.owner, 'POST', `/spec-projects/${projectId}/copy`, { name: 'Shop two', key: `CP${(++copies).toString(36).toUpperCase().padStart(3, 'A')}`, visibility: 'private', parts }), 201).body
      expect(made.copy).toMatchObject({ failedPart: null })
      return made.project.id as string
    }
    const whole = await copyWith(['features', 'design'])
    expect(shape(await byFeature(whole, o.P.owner))).toEqual([['Gift cards', 'gift-cards', false, null], ['Refunds', 'refunds', true, false]])
    expect(await textOf(whole)).toEqual([expect.stringContaining('One table for each gift card.')])
    const without = await copyWith(['features'])
    expect(shape(await byFeature(without, o.P.owner))).toEqual([['Gift cards', 'gift-cards', true, false], ['Refunds', 'refunds', true, false]])
    expect(await stored(without)).toBe(0)
    expect(refunds).toBeString()
  })

  test('taken over with its feature when two products become one; a page that nobody wrote in is not', async () => {
    const [from, other, target] = [await o.project(), await o.project(), await o.project()]
    const [gift, refunds] = [await o.feature(from, 'Gift cards', pageOf('Gift cards', 'GFT', [PAY]), 'gift-cards'), await o.feature(from, 'Refunds', undefined, 'refunds')]
    await o.feature(other, 'Vouchers', undefined, 'vouchers')
    await begun(from, gift, 'One table for each gift card.')
    // a page from before the places, with nothing in it but what it began with
    good(await o.call(o.P.editor, 'POST', `/spec-projects/${from}/documents`, { kind: 'system_design', scope: 'feature', featureId: refunds, name: 'refunds', title: 'Refunds' }), 201)
    const merge = good(await o.call(o.P.editor, 'POST', `/spec-projects/${target}/product-merges`, { name: 'One shop', sides: [from, other].map((id) => ({ projectId: id })) }), 201).body as { id: string }
    const at = `/spec-projects/${target}/product-merges/${merge.id}`
    const rows = (good(await o.call(o.P.editor, 'GET', `${at}/rows?limit=100`)).body as { items: Array<{ id: string; version: number; features: Array<{ side: string }> }> }).items
    for (const choice of ['a', 'b']) good(await o.call(o.P.editor, 'POST', `${at}/choices`, { rows: rows.filter((r) => r.features[0]!.side === choice).map(({ id, version }) => ({ id, version })), choice: 'side', side: choice, reason: 'Fewer steps' }))
    const { version } = good(await o.call(o.P.editor, 'GET', at)).body
    good(await o.call(o.P.editor, 'POST', `${at}/tree`, { version }))
    expect(shape(await byFeature(target))).toEqual([['Gift cards', 'gift-cards', false, null], ['Refunds', 'refunds', true, false], ['Vouchers', 'vouchers', true, false]])
    expect(await textOf(target)).toEqual([expect.stringContaining('One table for each gift card.')])
    // where it was taken from it is as before
    expect(await stored(from)).toBe(2)
  })
})

test('with the switch off nothing of it is there, and a feature and its design go their own ways', async () => {
  const projectId = await o.project()
  const [feature, empty] = [await o.feature(projectId, 'Gift cards', undefined, 'gift-cards'), await o.feature(projectId, 'Refunds', undefined, 'refunds')]
  const design = (await begun(projectId, feature)).document.id
  await o.flip(false)
  expect((await designOf(projectId, empty)).place).toBeUndefined()
  expect([await byFeature(projectId), (await treeOf(projectId)).designPlaces]).toEqual([undefined, undefined])
  expect(errorOf(await placeAt(projectId, 'refunds'))).toEqual([403, 'feature_disabled'])
  expect(errorOf(await begin(projectId, empty, 'A word.'))).toEqual([403, 'feature_disabled'])
  await change(feature, { name: 'cards', title: 'Cards' })
  expect(await row(design)).toMatchObject({ name: 'gift-cards', title: 'Gift cards' })
  good(await o.call(o.P.owner, 'DELETE', `/documents/${feature}`), 204)
  expect(await row(design)).toMatchObject({ deleted: false })
})
