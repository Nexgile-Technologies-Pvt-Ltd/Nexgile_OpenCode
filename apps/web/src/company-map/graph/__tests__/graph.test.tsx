/** What the page of the graph says and leaves out (GRF-1), without a browser. How it is used: `apps/web/e2e/company-map-graph.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { FIRST_KINDS, type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { company, CORNERS, EXAMPLE } from '../../../dev/map-sample'
import { filterOf, isFiltered, NOTHING_WANTED, searchOf, type Wanted, wantedOf } from '../address'
import { Beside } from '../Beside'
import { MapList } from '../MapList'
import { type Shown, useShown, whereIs } from '../picture'
import type { MapAnswer } from '../source'
import { groupWord, nameOf, ownerWord, wordOf } from '../words'

setupI18n()
const t = i18n.t.bind(i18n) as typeof i18n.t

const NO_PLACES: MapAnswer['places'] = { none: new Map(), source: new Map(), area: new Map(), owner: new Map() }
const answerOf = (entries: readonly GraphEntry[], more: Partial<MapAnswer> = {}): MapAnswer => ({ entries, places: NO_PLACES, mayWrite: true, ...more })
function shown(entries: readonly GraphEntry[], wanted: Partial<Wanted> = {}, more: Partial<MapAnswer> = {}): Shown {
  let result: Shown
  const Look = () => { result = useShown(t as never, answerOf(entries, more), { ...NOTHING_WANTED, ...wanted }, 1.6); return null }
  renderToStaticMarkup(<Look />)
  return result!
}
const keys = (all: ReadonlyArray<{ key: string }>): string[] => all.map(({ key }) => key).sort()

describe('the address', () => {
  test('keeps everything that somebody has chosen, and nothing that is as at the beginning', () => {
    expect(searchOf(NOTHING_WANTED)).toBe('')
    expect(wantedOf('')).toEqual(NOTHING_WANTED)
    const all: Wanted = { entry: 'link/placed-by', by: 'owner', folded: ['role:sales-head', '', 'a, b & c=d'], kinds: ['object', 'word'], states: ['draft', 'outdated'], source: 'ERP & more', area: '', owner: 'person:1', isApart: true, isList: true, words: 'café 100%' }
    expect(wantedOf(searchOf(all))).toEqual(all)
    expect(wantedOf(`?${searchOf(all)}`)).toEqual(all)
  })
  test('forgets folded groups when nothing is in groups', () => {
    expect(searchOf({ ...NOTHING_WANTED, folded: ['ERP'] })).toBe('')
  })
  test.each(['entry=../../etc', 'entry=Object/x', 'entry=javascript:alert(1)', 'by=phase', 'view=table', 'kinds=', 'states=approved,secret', 'entry=%', `q=${'x'.repeat(5_000)}`, 'fold=x&fold=x'])('takes anything that somebody writes into it: %p', (search) => {
    const wanted = wantedOf(search)
    expect(wanted.entry).toBeNull()
    expect(wanted.by).toBeNull()
    expect(wanted.words.length).toBeLessThanOrEqual(200)
    expect(wantedOf(searchOf(wanted))).toEqual({ ...wanted, folded: [] })
  })
  test('knows whether something is left out: more kinds than at the beginning is no filter', () => {
    expect(isFiltered(NOTHING_WANTED)).toBe(false)
    expect(isFiltered({ ...NOTHING_WANTED, kinds: [...FIRST_KINDS, 'rule'], isApart: true, words: 'x' })).toBe(false)
    for (const less of [{ kinds: ['object'] }, { states: ['approved'] }, { source: 'ERP' }, { area: '' }, { owner: 'role:x' }] satisfies Array<Partial<Wanted>>) expect(isFiltered({ ...NOTHING_WANTED, ...less })).toBe(true)
    expect(filterOf({ ...NOTHING_WANTED, area: '' })).toEqual({ kinds: FIRST_KINDS, isApart: false, area: '' })
  })
})

describe('the words', () => {
  test('of who is responsible: a role as a name, a person by the name that came with the answer', () => {
    expect(ownerWord(t as never, 'role:sales-head')).toBe('Sales head')
    expect(ownerWord(t as never, 'person:7', { 'person:7': 'Mia Member' })).toBe('Mia Member')
    expect(ownerWord(t as never, undefined)).toBe('Nobody yet')
    expect(groupWord(t as never, 'source', '')).toBe('Without a source')
    expect(groupWord(t as never, 'area', 'Sales')).toBe('Sales')
  })
  test('of a link say how sure it is only until somebody has approved it', () => {
    const entry = EXAMPLE.find(({ id }) => id === 'signed-by')!
    expect(wordOf({ word: 'is signed by', entry, state: 'draft' })).toBe('is signed by 0.93')
    expect(wordOf({ word: 'is signed by', entry, state: 'approved' })).toBe('is signed by')
  })
  test('write out a sign that nobody sees, and a name without a name is its id', () => {
    expect(nameOf({ title: 'Invoice\u202Ecivni', id: 'x' })).toBe('Invoice[U+202E]civni')
    expect(nameOf({ title: '  ', id: 'x' })).toBe('x')
  })
})

describe('what is in the picture', () => {
  test('a part of it closes up, in the order that somebody knows, and nothing of it is kept as its place', () => {
    const all = shown(EXAMPLE)
    const part = shown(EXAMPLE, { source: 'ERP', states: ['approved'] })
    expect(keys(all.scene.boxes)).toHaveLength(8)
    expect(keys(part.scene.boxes)).toEqual(['number/turnover', 'object/invoice', 'object/order', 'object/product', 'thing/customer'])
    for (const a of part.scene.boxes) {
      for (const b of part.scene.boxes) {
        const [before, other] = [all.scene.box.get(a.key)!, all.scene.box.get(b.key)!]
        if (before.x < other.x) expect(a.x).toBeLessThanOrEqual(b.x)
      }
    }
    expect([...part.fresh.keys()].sort()).toEqual([...all.fresh.keys()].sort())
  })
  test('a folded group is one box, with the lines to others counted', () => {
    const { scene, folded, graph } = shown(EXAMPLE, { by: 'source', folded: ['ERP', 'CRM', 'Support'] })
    expect(graph.boxes).toHaveLength(8)
    expect(scene.boxes.every(({ holds }) => holds !== undefined)).toBe(true)
    expect(scene.boxes.reduce((sum, { holds }) => sum + holds!, 0)).toBe(8)
    expect(folded.groups.map(({ name }) => name).sort()).toEqual(['CRM', 'ERP', 'Support'])
  })
  test('a place that is kept counts, and only what has none is fresh', () => {
    const at = { x: 4_000, y: -800 }
    const { scene, fresh } = shown(EXAMPLE, {}, { places: { ...NO_PLACES, none: new Map([['object/order', at]]) } })
    expect(scene.box.get('object/order')).toMatchObject(at)
    expect(fresh.has('object/order')).toBe(false)
    expect(fresh.size).toBe(7)
  })
  test('the list and the picture hold the same entries, whatever is chosen', () => {
    const many = company(190)
    for (const wanted of [{}, { source: 'ERP' }, { states: ['draft'] }, { area: 'Sales', kinds: ['object'] }, { by: 'area' }, { isApart: true }, { owner: 'role:stock-head', by: 'source' }] satisfies Array<Partial<Wanted>>) {
      const { graph, folded, scene } = shown(many, wanted)
      const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapList more={{ keys: new Set(), state: 'done' }} graph={graph} folded={folded} by={(wanted as Partial<Wanted>).by ?? null} words="" all={many.length} chosen={null} names={undefined} hrefOf={(key) => `?entry=${key}`} onGroup={() => {}} nothing={null} /></I18nextProvider>)
      const rows = [...html.matchAll(/data-list-row="([^"]+)"/g)].map(([, key]) => key!)
      const drawn = [...keys(scene.boxes), ...keys(scene.lines.filter(({ key }) => key.startsWith('link/')))]
      expect([...new Set(rows)].sort()).toEqual([...new Set(drawn)].sort())
    }
  })
})

describe('an entry beside the picture', () => {
  const html = (entries: readonly GraphEntry[], key: string, wanted: Partial<Wanted> = {}): string => {
    const { graph } = shown(entries, wanted)
    return renderToStaticMarkup(<I18nextProvider i18n={i18n}><Beside at={whereIs(entries, graph, key)} entries={entries} isApart={false} names={undefined} hrefOf={(other) => `?entry=${other}`} onClose={() => {}} onFollow={() => {}} onShow={() => {}} /></I18nextProvider>)
  }
  const text = (from: string): string => from.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  test('says what it goes with in both directions, as sentences', () => {
    const order = text(html(EXAMPLE, 'object/order'))
    for (const words of ['Order was placed by Customer', 'Order contains Product', 'Order is billed as Invoice']) expect(order).toContain(words)
    expect(text(html(EXAMPLE, 'object/product'))).toContain('Order contains Product')
  })
  test('of a link names both ends', () => expect(text(html(EXAMPLE, 'link/signed-by'))).toContain('Contract is signed by Customer (Draft)'))
  test('says so when the filters hide it, and when it is not there', () => {
    expect(html(EXAMPLE, 'object/product', { source: 'CRM' })).toContain('data-entry-hidden')
    expect(html(EXAMPLE, 'object/product')).not.toContain('data-entry-hidden')
    expect(text(html(EXAMPLE, 'object/never-was'))).toContain('This entry is not in the map')
  })
  test('a name is a text wherever it stands', () => {
    for (const entry of CORNERS.names!) expect(html(CORNERS.names!, graphKey(entry))).not.toMatch(/<(img|script|b)[ >]/)
  })
})
