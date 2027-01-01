/** How the text of a wiki's page is laid out (WIS-3): the tree, the row of boxes, the drawing, the lines, what is searched and what somebody types. */
import { describe, expect, test } from 'bun:test'
import type { WikiPageEntry, WikiSection } from '@nexgile/platform-client'
import { anchorOf, placeOf, wikiPath } from '../address'
import { flowchartOf, isRows, isShownWithNext, linesWord, markedOf, pathTo, piecesOf, rowOf, treeOf, usdIn, withoutEnd, type TreePage } from '../shape'

const ID = '01890000-0000-7000-8000-000000000001'
const page = (slug: string, parent: string | null = null): WikiPageEntry => ({ slug, title: slug.toUpperCase(), kind: 'own', parent, toLookAt: 0 })
const drawn = (pages: readonly TreePage[]): unknown[] => pages.map(({ slug, under }) => (under.length > 0 ? [slug, drawn(under)] : slug))
const box = (name: string) => ({ name, lines: [] })
const arrow = (from: number, to: number, label = '') => ({ from, to, label, lines: [] })
const claim = (text: string, lines: number[] = []) => ({ spans: [{ text }], lines })

describe('the address', () => {
  test('of the list, a wiki, a page and a part of it', () => {
    expect([wikiPath('acme'), wikiPath('acme', ID), wikiPath('acme', ID, 'an-order-is-paid'), wikiPath('a b', ID, 'zahlung-prüfen', 'was gilt?')]).toEqual([
      '/o/acme/agents/wiki', `/o/acme/agents/wiki/${ID}`, `/o/acme/agents/wiki/${ID}/an-order-is-paid`, `/o/a%20b/agents/wiki/${ID}/zahlung-pr%C3%BCfen#was%20gilt%3F`,
    ])
  })
  test('is read, and says when it can be nothing', () => {
    expect(placeOf('')).toEqual({ repositoryId: null, page: null, isWrong: false })
    expect(placeOf(ID.toUpperCase())).toEqual({ repositoryId: ID, page: null, isWrong: false })
    expect(placeOf(`${ID}/`)).toEqual({ repositoryId: ID, page: null, isWrong: false })
    expect(placeOf(`${ID}/設定`)).toEqual({ repositoryId: ID, page: '設定', isWrong: false })
    for (const rest of [`${ID}/a b`, `${ID}/a/b`, `${ID}/../x`]) expect(placeOf(rest)).toMatchObject({ repositoryId: ID, isWrong: true })
    for (const rest of ['shop-demo', '123', `${ID}0`]) expect(placeOf(rest)).toEqual({ repositoryId: null, page: null, isWrong: true })
  })
  test('the part behind # is read as it was written, also when it is broken', () => {
    expect(['', '#', '#when-it-fails', '#pr%C3%BCfen', '#50%'].map(anchorOf)).toEqual(['', '', 'when-it-fails', 'prüfen', '50%'])
  })
})

describe('the tree', () => {
  test('puts each page under its own, in the order they came', () => {
    expect(drawn(treeOf([page('start'), page('flows'), page('paid', 'flows'), page('refund', 'flows'), page('late', 'refund'), page('data')]))).toEqual(['start', ['flows', ['paid', ['refund', ['late']]]], 'data'])
  })
  test('loses no page whose place is gone or that stands under itself', () => {
    expect(drawn(treeOf([page('a', 'gone'), page('b', 'b'), page('c', 'd'), page('d', 'c'), page('e', 'c')]))).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
  test('the way to a page ends, also in a circle', () => {
    expect(pathTo([page('flows'), page('paid', 'flows'), page('late', 'paid')], 'late')).toEqual(['late', 'paid', 'flows'])
    expect(pathTo([page('c', 'd'), page('d', 'c')], 'c')).toEqual(['c', 'd'])
    expect(pathTo([page('a')], 'gone')).toEqual([])
    expect(pathTo([page('a')], null)).toEqual([])
  })
})

describe('a picture', () => {
  const three = [box('A'), box('B'), box('C')]
  test('that is a chain is a row, whatever the order it was written in', () => {
    expect(rowOf({ boxes: three, arrows: [arrow(0, 1), arrow(1, 2)] })).toEqual([0, 1, 2])
    expect(rowOf({ boxes: three, arrows: [arrow(1, 0), arrow(2, 1)] })).toEqual([2, 1, 0])
  })
  test('that is anything else is none', () => {
    const others = [[], [arrow(0, 1)], [arrow(0, 1), arrow(0, 2)], [arrow(0, 2), arrow(1, 2)], [arrow(0, 1), arrow(1, 0)], [arrow(0, 0), arrow(1, 2)], [arrow(0, 1), arrow(1, 9)], [arrow(0, 1), arrow(1, 2), arrow(2, 0)]]
    for (const arrows of others) expect(rowOf({ boxes: three, arrows })).toBeNull()
    expect(rowOf({ boxes: [box('A')], arrows: [] })).toBeNull()
  })
  test('is drawn without a name that is read as an instruction', () => {
    const code = flowchartOf({ boxes: [box('Shop "web"'), box('x"]; click b0 "javascript:alert(1)"\nend'), box('Grüße & <b>')], arrows: [arrow(0, 1, 'asks | tells'), arrow(1, 2), arrow(2, 7)] })
    expect(code).toBe([
      'flowchart TD', '  b0["Shop #34;web#34;"]', '  b1["x#34;]#59; click b0 #34;javascript:alert(1)#34; end"]', '  b2["Grüße #38; #60;b#62;"]', '  b0 -->|"asks   tells"| b1', '  b1 --> b2',
    ].join('\n'))
  })
})

describe('a sentence and its lines', () => {
  test('keeps its end behind the lines', () => {
    expect(withoutEnd([{ text: 'It is ' }, { text: 'paid.' }])).toEqual({ spans: [{ text: 'It is ' }, { text: 'paid' }], end: '.' })
    expect(withoutEnd([{ text: 'It is paid.  ' }])).toEqual({ spans: [{ text: 'It is paid' }], end: '.' })
    expect(withoutEnd([{ text: '支払い済み。' }])).toEqual({ spans: [{ text: '支払い済み' }], end: '。' })
    for (const spans of [[{ text: 'no end' }], [{ text: 'run ' }, { text: 'a.sh.', style: 'code' as const }], []]) expect(withoutEnd(spans)).toEqual({ spans, end: '' })
  })
  test('names the file so that it says something', () => {
    const at = (path: string, from: number, to = from) => linesWord({ path, from, to })
    expect([at('src/shop/pay.ts', 18, 44), at('src/shop/pay.ts', 9), at('src/providers/index.ts', 9), at('index.ts', 1), at('pkg/a/__init__.py', 2, 3), at('Dockerfile', 1), at('infra/Dockerfile', 1)]).toEqual([
      'pay.ts:18–44', 'pay.ts:9', 'providers/index.ts:9', 'index.ts:1', 'a/__init__.py:2–3', 'Dockerfile:1', 'infra/Dockerfile:1',
    ])
  })
  test('short entries that each name one place are rows', () => {
    expect(isRows([claim('A new way to pay', [0]), claim('Another limit', [1])])).toBe(true)
    for (const items of [[], [claim('A', [0]), claim('B')], [claim('A', [0, 1])], [claim('x'.repeat(91), [0])]]) expect(isRows(items)).toBe(false)
  })
})

test('sentences in a row that the same lines show name them once, behind the last one', () => {
  const said = (...lines: number[][]) => lines.map((own) => ({ spans: [{ text: 'So.' }], lines: own }))
  const hidden = (claims: ReturnType<typeof said>) => claims.map((_, n) => isShownWithNext(claims, n))
  expect(hidden(said([0], [0], [1]))).toEqual([true, false, false])
  expect(hidden(said([0, 1], [1, 0], [0]))).toEqual([true, false, false])
  expect(hidden(said([0]))).toEqual([false])
})

test('a part that waits for a look ends its card, and the last one opens no empty card', () => {
  const section = (id: string, waits = false) => ({ id, toLookAt: waits ? {} : null }) as unknown as WikiSection
  const cards = (sections: WikiSection[]) => piecesOf(sections).map((piece) => piece.map(({ id }) => id).join(''))
  expect(cards([section('a'), section('b', true), section('c')])).toEqual(['ab', 'c'])
  expect(cards([section('a', true), section('b', true)])).toEqual(['a', 'b'])
  expect(cards([section('a'), section('b')])).toEqual(['ab'])
  expect(cards([])).toEqual([''])
})

describe('the search', () => {
  const found = (text: string, words: string) => markedOf(text, words).map((part) => (part.isFound ? `[${part.text}]` : part.text)).join('')
  test('marks its words, the longer one first, and takes no sign as a pattern', () => {
    expect(found('The payment is paid', 'PAY payment')).toBe('The [payment] is paid')
    expect(found('a.b and axb', 'a.b')).toBe('[a.b] and axb')
    expect(found('(x) \\ [y]', '(x) [y] \\')).toBe('[(x)] [\\] [[y]]')
    expect(found('Zahlung prüfen', 'PRÜFEN')).toBe('Zahlung [prüfen]')
    expect(found('nothing here', '')).toBe('nothing here')
  })
})

test('an amount is read as people write it, and only one that can be a limit', () => {
  expect(['20', '4.50', '4,5', '$ 12', ' 0.5 ', '10000'].map(usdIn)).toEqual([20, 4.5, 4.5, 12, 0.5, 10_000])
  for (const wrong of ['', '0', '0.4', '10001', '-3', '1.234', '1,234.00', '20 €', '1e3', 'NaN', '٢٠']) expect(usdIn(wrong)).toBeNull()
})
