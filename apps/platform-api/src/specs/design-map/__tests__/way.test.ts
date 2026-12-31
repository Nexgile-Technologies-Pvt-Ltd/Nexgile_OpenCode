/** DGN-4: the way of a request, from the numbered list or the sequence diagram of a feature's design. */
import { describe, expect, test } from 'bun:test'
import { buildMap } from '../build.ts'
import { wayOf } from '../way.ts'
import { inputOf } from './shop.ts'
import type { ShopDocument } from './shop-documents.ts'

const part = (name: string, title = name) => ['```component', `name: ${name}`, `title: ${title}`, 'kind: service', '```'].join('\n')
const OVERVIEW: ShopDocument = { title: 'Whole system', name: 'whole-system', scope: 'overview', text: [part('WebShop', 'Web shop'), part('Order'), part('OrderService', 'Order service'), part('Basket'), part('Payments')].join('\n\n') }
/** The steps, as one reads them: which boxes, and the words. */
const read = (text: string) => {
  const map = buildMap(inputOf([OVERVIEW, { title: 'Cancel', name: 'cancel', scope: 'feature' as never, text }]))
  const names = new Map(map.boxes.map((b) => [b.id, b.name]))
  return wayOf(map, map.input.documents[1]!.id, text).map((s) => [s.boxes.map((b) => names.get(b)).join(', '), s.words])
}
const link = (name: string) => `[#${name}](https://app.example.test/o/acme/specs/SHOP/design/components/${name})`

describe('a numbered list', () => {
  test('is the way when its steps name boxes: by their names, by a link, by the name of a component', () => {
    expect(read(['# Cancel', '## How it works', '1. The customer presses **Cancel** in the web shop.', `2. ${link('OrderService')} asks whether the parcel left.`, '3. Payments gives the money back.', '', 'The end.'].join('\n'))).toEqual([
      ['Web shop', 'The customer presses Cancel in the web shop.'],
      ['Order service', '#OrderService asks whether the parcel left.'],
      ['Payments', 'Payments gives the money back.'],
    ])
  })
  test('a step that names no box keeps its number; what is indented belongs to its step', () => {
    expect(read(['1. Web shop: the form', '2. Somebody waits', '   - and Basket is asked', '3. They go home', '4. Payments'].join('\n')).map(([boxes]) => boxes)).toEqual(['Web shop', 'Basket', '', 'Payments'])
  })
  test('the longest name counts, and a word that only looks like a name does not', () => {
    expect(read('1. Order service writes the order\n2. puts it in the basket\n3. Basketball\n4. Order looks again').map(([boxes]) => boxes)).toEqual(['Order service', '', '', 'Order'])
  })
  test('the first list that names two boxes, not the first list', () => {
    expect(read('1. Read this\n2. Then that\n\nText.\n\n1. Basket\n2. Payments\n').map(([boxes]) => boxes)).toEqual(['Basket', 'Payments'])
    expect(read('1. Basket\n2. Basket again\n1. Basket\n2. Payments').map(([boxes]) => boxes)).toEqual(['Basket', 'Payments'])
  })
  test('nothing is guessed: no list, a list of one box, a list with bullets, a list inside code', () => {
    expect([read(''), read('Basket, then Payments.'), read('1. Basket\n2. Basket'), read('- Basket\n- Payments'), read('```\n1. Basket\n2. Payments\n```')]).toEqual([[], [], [], [], []])
  })
  test('is cut at 40 steps, and a step at 300 characters', () => {
    const steps = read(Array.from({ length: 60 }, (_, i) => `${i + 1}. ${i % 2 ? 'Basket' : 'Payments'} ${'word '.repeat(100)}`).join('\n'))
    expect([steps.length, Math.max(...steps.map(([, words]) => words!.length)) <= 300]).toEqual([40, true])
  })
})

describe('a sequence diagram', () => {
  const diagram = (...lines: string[]) => ['```mermaid', 'sequenceDiagram', ...lines, '```'].join('\n')
  test('is the way where no list is, with each message at both of its ends', () => {
    const text = diagram('participant W as Web shop', 'participant O as Order service', 'actor C as Customer', 'C->>W: presses Cancel', 'W->>+O: POST /cancel', 'O-->>-W: done', 'Note over O: a note')
    expect(read(text)).toEqual([
      ['Web shop', 'presses Cancel'],
      ['Web shop, Order service', 'POST /cancel'],
      ['Order service, Web shop', 'done'],
    ])
    expect(read(`${text}\n\n1. Basket\n2. Payments`).map(([boxes]) => boxes)).toEqual(['Basket', 'Payments'])
  })
  test('of another kind is none', () => {
    expect(read('```mermaid\nflowchart LR\n  A[Basket] --> B[Payments]\n```')).toEqual([])
  })
})
