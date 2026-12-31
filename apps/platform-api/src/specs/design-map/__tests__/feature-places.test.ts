/** DGN-4: on which boxes a feature lives, what a person's word does to it, and that the word is known again when the map is written anew. */
import { describe, expect, test } from 'bun:test'
import { boxFinder, buildMap, markedBoxes, type SystemMap } from '../build.ts'
import { placesOfFeatures, saidBoxOf, sayPlaces, type FeatureEvidence, type SaidBox } from '../feature-places.ts'
import { inputOf } from './shop.ts'
import type { ShopDocument } from './shop-documents.ts'

const block = (...lines: string[]) => ['```component', ...lines, '```'].join('\n')
const doc = (title: string, scope: ShopDocument['scope'], ...text: string[]): ShopDocument => ({ title, name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), scope, text: text.join('\n\n') })
const part = (name: string, code: string | null, ...more: string[]) => block(`name: ${name}`, 'kind: service', ...(code === null ? [] : [`code: [${code}]`]), ...more)
const R = 'acme/shop'
const mapOf = (...docs: ShopDocument[]) => buildMap(inputOf(docs, { repository: R }))

const SHOP = mapOf(
  doc('Whole system', 'overview', part('Basket', 'services/basket'), part('Payments', 'services/payments'), block('name: Cards', 'kind: outside')),
  doc('Ordering', 'service', 'Makes orders.', '[Its code](services/orders/)', block('name: Cancel', 'code: [services/orders/src/cancel]'), block('name: Refunds')),
)
const box = (map: SystemMap, name: string) => map.boxes.find((b) => b.name === name)!.id
const feature = (more: Partial<FeatureEvidence> = {}): FeatureEvidence => ({ id: 'f', code: [], designs: [], linked: [], said: null, ...more })
const file = (path: string, repository: string | null = R, files = 1) => ({ repository, path, files })
/** Where a feature stands, as one reads it: `Basket: code 2`. */
const places = (map: SystemMap, f: FeatureEvidence) => {
  const names = new Map(map.boxes.map((b) => [b.id, b.name]))
  const { boxes, lost } = placesOfFeatures(map, [f]).get('f')!
  return [...boxes.map((b) => `${names.get(b.box)}: ${b.by.join(' ')} ${b.files}`), ...lost.map((name) => `lost: ${name}`)]
}
/** What a person says, as a new state of the feature. */
const say = (map: SystemMap, f: FeatureEvidence, add: string[], remove: string[] = []): { f: FeatureEvidence; isChanged: boolean } => {
  const now = sayPlaces(map, f, { add: add.map((n) => box(map, n)), remove: remove.map((n) => box(map, n)) })
  if ('unknown' in now) throw new Error(now.unknown)
  return { f: { ...f, said: now.said }, isChanged: now.isChanged }
}

describe('its code', () => {
  test('stands on the box that names it most closely, with the number of its files', () => {
    expect(places(SHOP, feature({ code: [file('services/basket/src/add.ts'), file('services/basket/src/list.ts'), file('services/orders/src/place.ts')] }))).toEqual(['Basket: code 2', 'Ordering: code 1'])
    expect(places(SHOP, feature({ code: [file('services/orders/src/cancel/index.ts'), file('services/orders/src/cancel')] }))).toEqual(['Cancel: code 2'])
  })
  test('is in no box where no box names it: not beside a folder that begins the same, not in another repository', () => {
    expect(places(SHOP, feature({ code: [file('services/basketball/a.ts'), file('services/basket/a.ts', 'acme/other'), file('services/basket/a.ts', null), file('docs/a.md'), file('services')] }))).toEqual([])
  })
  test('a repository is compared without looking at capitals, a path is not', () => {
    expect(places(SHOP, feature({ code: [file('services/basket/a.ts', 'Acme/Shop'), file('Services/Payments/a.ts')] }))).toEqual(['Basket: code 1'])
  })
  test('what no box names is of the box that is the whole repository, when it is the only one', () => {
    const one = mapOf(doc('Whole system', 'overview', part('Shop', '.'), part('Payments', 'services/payments')))
    expect(places(one, feature({ code: [file('src/a.ts'), file('services/payments/b.ts')] }))).toEqual(['Shop: code 1', 'Payments: code 1'])
    const two = mapOf(doc('Whole system', 'overview', part('Shop', '.'), part('Desk', '.')))
    expect(places(two, feature({ code: [file('src/a.ts')] }))).toEqual([])
    // the marks and the differences of the map stay as they were: a whole repository says nothing of a line in it
    expect(markedBoxes(one.boxes, [{ repository: R, path: 'src/a.ts' }])).toEqual([])
  })
  test('two boxes with one folder both have it', () => {
    const two = mapOf(doc('Whole system', 'overview', part('Web', 'apps/web'), part('Desk', 'apps/web')))
    expect(places(two, feature({ code: [file('apps/web/a.ts')] }))).toEqual(['Web: code 1', 'Desk: code 1'])
  })
  test('is found at once among a thousand boxes', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ id: `b${i}`, code: [{ repository: R, path: `services/s${i}` }] }))
    const at = boxFinder(many as never)
    const started = performance.now()
    const wrong = Array.from({ length: 20_000 }, (_, i) => at({ repository: R, path: `services/s${i % 1000}/src/deep/er/file${i}.ts` }).join() === `b${i % 1000}`).filter((ok) => !ok).length
    expect([wrong, performance.now() - started < 2000]).toEqual([0, true])
  })
})

describe('its design', () => {
  const map = mapOf(
    doc('Whole system', 'overview', part('Basket', 'services/basket'), part('Payments', 'services/payments')),
    doc('Ordering', 'service', 'Makes orders.', '[Its code](services/orders/)'),
    doc('Cancel an order design', 'feature' as never, 'The [ordering](design-ordering.md) gives back what [#Payments](https://app.example.test/o/acme/specs/SHOP/design/components/Payments) took.'),
  )
  const design = map.input.documents.at(-1)!.id
  test('stands on the boxes that it links or names', () => {
    expect(places(map, feature({ designs: [design] })).toSorted()).toEqual(['Ordering: design 0', 'Payments: design 0'])
  })
  test('and its code go together, and a link of its page counts as a design', () => {
    expect(places(map, feature({ designs: [design], code: [file('services/orders/a.ts')], linked: [{ component: 'basket' }] }))).toEqual(['Ordering: code design 1', 'Basket: design 0', 'Payments: design 0'])
    expect(places(map, feature({ linked: [{ documentId: map.boxes.find((b) => b.name === 'Ordering')!.own!.id }, { documentId: 'gone' }, { component: 'nobody' }] }))).toEqual(['Ordering: design 0'])
  })
})

describe('what a person says', () => {
  test('stands without code, first of all, and once', () => {
    const { f, isChanged } = say(SHOP, feature({ code: [file('services/basket/a.ts')] }), ['Payments'])
    expect(isChanged).toBe(true)
    expect(places(SHOP, f)).toEqual(['Payments: person 0', 'Basket: code 1'])
    expect(say(SHOP, f, ['Payments']).isChanged).toBe(false)
    expect(say(SHOP, f, ['Basket']).isChanged).toBe(false)
  })
  test('stays when the code moves away, and when it comes', () => {
    const { f } = say(SHOP, feature({ code: [file('services/basket/a.ts')] }), ['Payments'])
    expect(places(SHOP, { ...f, code: [file('services/orders/a.ts')] })).toEqual(['Payments: person 0', 'Ordering: code 1'])
    expect(places(SHOP, { ...f, code: [file('services/payments/a.ts')] })).toEqual(['Payments: person code 1'])
    expect(places(SHOP, { ...f, code: [] })).toEqual(['Payments: person 0'])
  })
  test('"not here" holds for that box alone, also after a push, until somebody puts it back', () => {
    const { f } = say(SHOP, feature({ code: [file('services/basket/a.ts'), file('services/orders/a.ts')] }), [], ['Basket'])
    expect(places(SHOP, f)).toEqual(['Ordering: code 1'])
    expect(places(SHOP, { ...f, code: [file('services/basket/b.ts'), file('services/payments/b.ts')] })).toEqual(['Payments: code 1'])
    const back = say(SHOP, f, ['Basket'])
    expect(back.isChanged).toBe(true)
    expect(back.f.said).toEqual({ lives: [], notHere: [] })
    expect(places(SHOP, back.f)).toEqual(['Basket: code 1', 'Ordering: code 1'])
  })
  test('putting it back where the code has left makes it a word of the person', () => {
    const { f } = say(SHOP, feature({ code: [file('services/basket/a.ts')] }), [], ['Basket'])
    expect(places(SHOP, say(SHOP, { ...f, code: [] }, ['Basket']).f)).toEqual(['Basket: person 0'])
  })
  test('taking away what only a person said forgets it; taking away what is not there says nothing', () => {
    const { f } = say(SHOP, feature(), ['Payments'])
    const away = say(SHOP, f, [], ['Payments'])
    expect([away.isChanged, away.f.said]).toEqual([true, { lives: [], notHere: [] }])
    expect(say(SHOP, feature(), [], ['Payments']).isChanged).toBe(false)
  })
  test('moves it in one step, and there and back leaves nothing behind', () => {
    const start = feature({ code: [file('services/basket/a.ts')] })
    const there = say(SHOP, start, ['Payments'], ['Basket'])
    expect(places(SHOP, there.f)).toEqual(['Payments: person 0'])
    const back = say(SHOP, there.f, ['Basket'], ['Payments'])
    expect([places(SHOP, back.f), back.f.said]).toEqual([['Basket: code 1'], { lives: [], notHere: [] }])
  })
  test('a box that the map does not have is named, and nothing is said', () => {
    expect(sayPlaces(SHOP, feature(), { add: ['name:nobody'], remove: [] })).toEqual({ unknown: 'name:nobody' })
  })
})

describe('a box is known again', () => {
  const said = (name: string): { lives: SaidBox[]; notHere: SaidBox[] } => ({ lives: [saidBoxOf(SHOP.boxes.find((b) => b.name === name)!)], notHere: [] })
  const f = (name: string) => feature({ said: said(name) })
  test('when a document of its own is written for it', () => {
    expect(places(mapOf(doc('Whole system', 'overview', 'Text.'), doc('Basket', 'service', 'Holds.')), f('Basket'))).toEqual(['Basket: person 0'])
  })
  test('when its title is another one and the name of its block stays', () => {
    expect(places(mapOf(doc('Whole system', 'overview', part('Basket', null, 'title: Shopping basket'))), f('Basket'))).toEqual(['Shopping basket: person 0'])
  })
  test('when a run writes the map again and calls it something else: by its code, where only one box has it', () => {
    expect(places(mapOf(doc('Whole system', 'overview', part('BasketService', 'services/basket', 'title: Basket service'))), f('Basket'))).toEqual(['Basket service: person 0'])
    expect(places(mapOf(doc('Whole system', 'overview', part('A', 'services/basket'), part('B', 'services/basket'))), f('Basket'))).toEqual(['lost: Basket'])
  })
  test('one that is gone is named, and stands again when it comes back; another word leaves it as it was', () => {
    const without = mapOf(doc('Whole system', 'overview', part('Payments', 'services/payments')))
    expect(places(without, f('Basket'))).toEqual(['lost: Basket'])
    const more = say(without, f('Basket'), ['Payments']).f
    expect(places(without, more)).toEqual(['Payments: person 0', 'lost: Basket'])
    expect(places(SHOP, more)).toEqual(['Basket: person 0', 'Payments: person 0'])
  })
})
