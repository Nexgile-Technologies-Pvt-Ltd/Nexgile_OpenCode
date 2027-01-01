/** The features on the map (DGN-4): where each stands, what is folded, and what stays strong while a person looks at one. */
import { beforeAll, describe, expect, test } from 'bun:test'
import i18n, { type TFunction } from 'i18next'
import type { MapFeature, MapFeatureBox } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { boxesToTick } from '../PlaceFeature'
import { byWords, openWords } from '../map-feature-words'
import { boxesOf, featuresOn, hasOpen, indexOfFeatures, lookAt, placedCount, shownAs, withBelow } from '../map-features'
import { inOrder, shownMap, type MapView } from '../map-model'
import { sceneOfMap, type Scene } from '../map-scene'
import { legendOf } from '../map-states'
import { estimate } from '../map-text'
import { boxWords, spokenWords } from '../map-words'
import { arrow, box, CHECKOUT, many, SHOP, system } from './a-system'

let t: TFunction
beforeAll(async () => {
  t = await i18n.createInstance().init({ lng: 'en', keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false }, resources: { en: { translation: en } } })
})

const on = (...names: string[]): MapFeatureBox[] => names.map((name) => ({ box: `name:${name}`, by: ['code'], files: 1 }))
const feature = (id: string, boxes: MapFeatureBox[] = [], more: Partial<MapFeature> = {}): MapFeature => ({ id, name: id, title: id, parentId: null, flags: 0, work: 'not_built', hasTests: false, code: 0, boxes, said: null, lost: [], version: 0, ...more })
const PLACES = indexOfFeatures([
  feature('Ordering'),
  feature('Place an order', on('orders', 'webshop'), { parentId: 'Ordering', flags: 1 }),
  feature('Cancel an order', on('orders'), { parentId: 'Ordering', work: 'planned' }),
  feature('Pay', on('paymentgateway'), { parentId: 'Ordering', work: 'built' }),
  feature('Baskets', on('basketmerge', 'checkoutservice')),
  feature('Gift cards'),
  feature('Alerts', [], { flags: 2 }),
])
const shownOf = (view: Partial<MapView> = {}, look: string | null = null, index = PLACES, map = SHOP) => shownMap(map, view.part ? CHECKOUT : null, { part: null, groups: [], ...view }, 'features', false, { index, look })
const titles = (shown: ReturnType<typeof shownOf>, id: string) => inOrder(shown).find((i) => i.id === `name:${id}` || i.id === id)!.features.map((f) => f.title)
const sceneOf = (shown: ReturnType<typeof shownOf>): Scene => sceneOfMap(shown, (item) => boxWords(t, item, shown.about), estimate)

describe('where a feature stands', () => {
  test('on the box that it lives on, those with something open first', () => {
    const open = shownOf({ part: 'name:checkoutservice' })
    expect(titles(open, 'orders')).toEqual(['Cancel an order', 'Place an order'])
    expect(titles(open, 'webshop')).toEqual(['Place an order'])
    // its own, not those of the pieces that are shown in it
    expect(titles(open, 'checkoutservice')).toEqual(['Baskets'])
    expect(titles(open, 'customer')).toEqual([])
  })
  test('a closed part has those of its pieces too, each once', () => {
    expect(titles(shownOf(), 'checkoutservice')).toEqual(['Cancel an order', 'Place an order', 'Baskets'])
  })
  test('a feature that stands nowhere is in the tray, and a group whose features stand somewhere is not', () => {
    expect(PLACES.nowhere.map((f) => f.title)).toEqual(['Alerts', 'Gift cards'])
    expect(placedCount(PLACES)).toBe(5)
    expect([...boxesOf(PLACES, 'Ordering')].sort()).toEqual(['name:orders', 'name:paymentgateway', 'name:webshop'])
  })
  test('those of what is joined stand at the group, and not twice', () => {
    const map = many(40)
    const index = indexOfFeatures([feature('Everywhere', map.boxes.map((b) => ({ box: b.id, by: ['code'], files: 1 }))), feature('Last', [{ box: 'name:part40', by: ['design'], files: 0 }])])
    const shown = shownOf({}, null, index, map)
    const [group] = shown.items.filter((i) => i.is === 'group')
    expect(group!.features.map((f) => f.title)).toEqual(['Everywhere', 'Last'])
    expect(boxWords(t, group!, shown.about).state?.words).toBe('2 features')
  })
  test('a circle in the answer ends, and an unknown feature is nothing', () => {
    const index = indexOfFeatures([feature('a', on('webshop'), { parentId: 'b' }), feature('b', [], { parentId: 'a' })])
    expect(withBelow(index, 'a').map((f) => f.id)).toEqual(['a', 'b'])
    expect(index.nowhere).toEqual([])
    expect(withBelow(index, 'c')).toEqual([])
    expect(lookAt(shownOf(), index, 'c')).toBeNull()
  })
  test('something is open: a flag, or a change that is planned or being made', () => {
    expect([feature('a'), feature('b', [], { flags: 1 }), feature('c', [], { work: 'planned' }), feature('d', [], { work: 'doing' }), feature('e', [], { work: 'built' }), feature('f', [], { work: 'not_built' })].map(hasOpen)).toEqual([false, true, true, true, false, false])
  })
})

describe('looking at one feature', () => {
  const strong = (look: ReturnType<typeof lookAt>) => [...look!.strong].map((id) => id.replace('name:', '')).sort()
  test('its parts and the arrows between them stay strong, nothing else', () => {
    const look = lookAt(shownOf(), PLACES, 'Place an order')
    expect(strong(look)).toEqual(['checkoutservice', 'webshop'])
    expect([...look!.arrows]).toEqual(['name:webshop\nname:checkoutservice'])
  })
  test('in an open part its piece, with the part around it', () => {
    expect(strong(lookAt(shownOf({ part: 'name:checkoutservice' }), PLACES, 'Cancel an order'))).toEqual(['checkoutservice', 'orders'])
  })
  test('of a group of features those of all of them', () => {
    expect(strong(lookAt(shownOf(), PLACES, 'Ordering'))).toEqual(['checkoutservice', 'paymentgateway', 'webshop'])
  })
  test('the steps of a request number the parts, a part that takes two has both', () => {
    const look = lookAt(shownOf(), PLACES, 'Place an order', [{ words: 'asks', boxes: ['name:webshop'] }, { words: 'makes it', boxes: ['name:orders'] }, { words: 'pays', boxes: ['name:paymentgateway', 'name:orders'] }, { words: 'nobody knows where', boxes: [] }])
    expect([...look!.steps]).toEqual([['name:webshop', [1]], ['name:checkoutservice', [2, 3]], ['name:paymentgateway', [3]]])
    expect(strong(look)).toContain('paymentgateway')
  })
  test('that nothing places leaves nothing strong', () => {
    expect(strong(lookAt(shownOf(), PLACES, 'Gift cards'))).toEqual([])
  })
  test('none of its parts is joined with others', () => {
    const map = many(40)
    const index = indexOfFeatures([feature('Far', [{ box: 'name:part39', by: ['person'], files: 0 }])])
    const isAlone = (look: string | null) => inOrder(shownOf({}, look, index, map)).some((i) => i.id === 'name:part39')
    expect([isAlone(null), isAlone('Far')]).toEqual([false, true])
    const as = shownAs(shownOf({}, null, index, map))
    expect(as.get('name:part39')).toBe('group:service')
  })
  test('a box that is to stand by itself is not joined either', () => {
    const map = many(40)
    const alone = (keep?: ReadonlySet<string>) => inOrder(shownMap(map, null, { part: null, groups: [] }, 'features', false, { index: indexOfFeatures([]), look: null, ...(keep && { keep }) })).some((i) => i.id === 'name:part39')
    expect([alone(), alone(new Set(['name:part39']))]).toEqual([false, true])
  })
})

describe('the chips on a box', () => {
  const ninety = indexOfFeatures(Array.from({ length: 90 }, (_, i) => feature(`Feature number ${i + 1}`, on('webshop'), { flags: i === 80 ? 1 : 0 })))
  const chipsAt = (shown: ReturnType<typeof shownOf>, id = 'webshop') => sceneOf(shown).boxes.find((b) => b.id === `name:${id}`)!
  test('are inside it, and none is on another', () => {
    for (const shown of [shownOf(), shownOf({ part: 'name:checkoutservice' }), shownOf({}, null, ninety)]) {
      for (const b of sceneOf(shown).boxes) {
        for (const [i, c] of b.chips.entries()) {
          expect(c.x >= 0 && c.y >= 0 && c.x + c.width <= b.width && c.y + c.height <= b.height).toBe(true)
          for (const other of b.chips.slice(i + 1)) expect(c.x + c.width <= other.x || other.x + other.width <= c.x || c.y + c.height <= other.y || other.y + other.height <= c.y).toBe(true)
        }
      }
    }
  })
  test('of ninety a few are shown, what is open before the others, and the rest is a number', () => {
    const { chips } = chipsAt(shownOf({}, null, ninety))
    const [last] = chips.slice(-1)
    expect(chips.length).toBeLessThanOrEqual(8)
    expect(chips[0]).toMatchObject({ id: 'Feature number 81', isOpen: true })
    expect(last).toMatchObject({ id: null, words: `${90 - (chips.length - 1)} more` })
  })
  test('the one that the person looks at is never folded', () => {
    expect(chipsAt(shownOf({}, 'Feature number 50', ninety)).chips.map((c) => c.id)).toContain('Feature number 50')
  })
  test('a long title ends in an ellipsis inside its chip', () => {
    const index = indexOfFeatures([feature('Rechtsschutzversicherungsgesellschaftenverwaltungsdatenbankabfrage', on('webshop'))])
    const b = chipsAt(shownOf({}, null, index))
    expect(b.chips).toHaveLength(1)
    expect(b.chips[0]!.words).toEndWith('…')
    expect(b.chips[0]!.x + b.chips[0]!.width).toBeLessThanOrEqual(b.width)
  })
  test('there are none while the map says something else', () => {
    const shown = shownMap(SHOP, null, { part: null, groups: [] }, 'state', false, { index: PLACES, look: null })
    expect(shown.items.flatMap((i) => i.features)).toEqual([])
    expect(sceneOfMap(shown, (item) => boxWords(t, item, shown.about), estimate).boxes.flatMap((b) => b.chips)).toEqual([])
  })
  test('500 features on 40 parts are laid out in a moment', () => {
    const map = many(40)
    const index = indexOfFeatures(Array.from({ length: 500 }, (_, i) => feature(`Feature ${i + 1}`, [{ box: `name:part${(i % 40) + 1}`, by: ['code'], files: 2 }, { box: `name:part${((i * 7) % 40) + 1}`, by: ['design'], files: 0 }])))
    const start = performance.now()
    const scene = sceneOf(shownOf({ groups: ['group:service'] }, null, index, map))
    expect(performance.now() - start).toBeLessThan(400)
    expect(scene.boxes.length).toBeGreaterThanOrEqual(40)
  })
})

describe('in words', () => {
  test('a box says how many live on it, and what is open', () => {
    const shown = shownOf()
    const say = (id: string) => spokenWords(t, shown, inOrder(shown).find((i) => i.id === id)!, 'en')
    expect(say('name:checkoutservice')).toContain('3 features, 2 open')
    expect(say('name:customer')).not.toContain('feature')
  })
  test('a feature says its flags and how far it is, and what says where it lives', () => {
    expect([openWords(t, { flags: 0, work: 'not_built' }), openWords(t, { flags: 1, work: 'planned' }), openWords(t, { flags: 3, work: 'built' })]).toEqual(['not built', '1 flag, planned', '3 flags, built'])
    const by = (one: MapFeatureBox, said: MapFeature['said'] = null) => byWords(t, one, said, 'en')
    expect(by({ box: 'x', by: ['code'], files: 3 })).toBe('3 files of its code')
    expect(by({ box: 'x', by: ['code', 'design', 'person'], files: 1 }, { by: 'Olivia Owner', at: '2026-12-30T10:00:00.000Z' })).toBe('1 file of its code, its design, and Olivia Owner said so')
    expect(by({ box: 'x', by: ['person'], files: 0 }, { by: null, at: '2026-12-30T10:00:00.000Z' })).toBe('somebody said so')
  })
  test('the legend has only what is on the map', () => {
    const states = (index: typeof PLACES) => legendOf(t, shownOf({}, null, index), null).map((e) => e.is)
    expect(states(PLACES)).toEqual(['open', 'quiet', 'differs'])
    expect(states(indexOfFeatures([feature('a', on('webshop'))]))).toEqual(['quiet', 'differs'])
  })
  test('to tick there are the parts by name, each with its pieces, and those that several share last', () => {
    const map = system([box('Zebra'), box('Alpha', { pieces: 1 }), box('Inner', { level: 'piece', kind: 'piece', parent: 'name:alpha' }), box('Common', { level: 'piece', kind: 'piece' })], [arrow('zebra', 'alpha')])
    expect(boxesToTick(map).map(({ box: b, isInside }) => `${isInside ? '> ' : ''}${b.name}`)).toEqual(['Alpha', '> Inner', 'Zebra', 'Common'])
  })
  test('featuresOn names each once', () => {
    expect(featuresOn(PLACES, ['name:orders', 'name:webshop']).map((f) => f.title)).toEqual(['Cancel an order', 'Place an order'])
  })
})
