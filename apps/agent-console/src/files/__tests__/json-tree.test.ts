import { type JsonNode, readJson, readJsonLines } from '@nexgile/agent-spec/json-text'
import { describe, expect, test } from 'bun:test'
import { countOf, foundIn, isBranch, lineOf, type Misfit, unfitIn } from '../json-tree.ts'

const TURNOVER = { month: '2026-12', total: '112400.00', articles: [{ name: 'Lamps', total: '48300.00' }, { name: 'Bulbs', total: '33200.00' }, { name: 'Others', total: null }], notes: { by: 'Ada', lines: [] } }
const treeOf = (value: unknown): JsonNode => readJson(JSON.stringify(value))!.root
const root = treeOf(TURNOVER)
const at = (node: JsonNode, ...path: Array<string | number>): JsonNode =>
  path.reduce((one, step) => (one.kind === 'object' ? one.fields.find(({ name }) => name === step)!.value : one.kind === 'list' ? one.entries[step as number]! : one), node)
const misfit = (place: string): Misfit => ({ place, message: 'It does not fit.' })
const line = (node: JsonNode, misfits: Misfit[] = []): string => (isBranch(node) ? lineOf(node, unfitIn(root, misfits)).map(({ text, isUnfit }) => (isUnfit ? `<${text}>` : text)).join('') : '')

describe('a part that is closed', () => {
  test('stands in one line, with what lies in it as a sign', () => {
    expect(line(at(root, 'articles', 0))).toBe('{ "name": "Lamps", "total": "48300.00" }')
    expect(line(root)).toBe('{ "month": "2026-12", "total": "112400.00", "articles": [ 3 ], "notes": { … } }')
    expect(line(at(root, 'notes'))).toBe('{ "by": "Ada", "lines": [] }')
    expect([line(treeOf({})), line(treeOf([]))]).toEqual(['{}', '[]'])
  })

  test('is cut where it is long, but shows what does not fit', () => {
    const long = treeOf(Object.fromEntries(Array.from({ length: 60 }, (_, n) => [`field-${n}`, `value ${n}`])))
    expect(line(long)).toEndWith(', … }')
    expect(line(long).length).toBeLessThan(220)
    const pieces = lineOf(long as Extract<JsonNode, { kind: 'object' }>, unfitIn(long, [misfit('["field-59"]')]))
    expect(pieces.filter(({ isUnfit }) => isUnfit)).toEqual([{ text: '"field-59": "value 59"', isUnfit: true }])
    // a text of a page stands there with its beginning
    expect(line(treeOf(['x'.repeat(5_000)]))).toBe(`[ "${'x'.repeat(79)}…" ]`)
  })
})

describe('what does not fit', () => {
  test('is marked where it stands, and a part that would hide it is open', () => {
    const unfit = unfitIn(root, [misfit('articles[2].total'), misfit('month')])
    expect(unfit.at).toEqual(new Set([at(root, 'articles', 2, 'total'), at(root, 'month')]))
    // the entry itself stays closed: its line shows it
    expect(unfit.holds).toEqual(new Set([root, at(root, 'articles')]))
    expect(line(at(root, 'articles', 2), [misfit('articles[2].total')])).toBe('{ "name": "Others", <"total": null> }')
    expect(unfit.missing.size).toBe(0)
  })

  test('is said in the part in which it is missing', () => {
    const unfit = unfitIn(root, [misfit('articles[1].sku'), misfit('currency'), misfit('notes["who has read it"].at'), misfit('articles[7]')])
    expect([...unfit.missing]).toEqual([[at(root, 'articles', 1), ['sku']], [root, ['currency']], [at(root, 'notes'), ['["who has read it"].at']], [at(root, 'articles'), ['[7]']]])
    expect(unfit.holds.has(at(root, 'articles', 1))).toBe(true)
    expect(unfit.holds.has(at(root, 'articles', 0))).toBe(false)
  })

  test('is not said to be missing where the file is cut off, and the whole of it can be wrong', () => {
    const cut = readJson('{"month":"2026-12","articles":[{"name":"La')!
    expect(cut.isWhole).toBe(false)
    expect(unfitIn(cut.root, [misfit('articles[9].total'), misfit('currency')]).missing.size).toBe(0)
    expect(unfitIn(root, [misfit('')]).at).toEqual(new Set([root]))
  })

  test('of names that begin in the same way, only the one is meant', () => {
    const alike = treeOf({ total: 1, totals: { of: 2 }, 'total.of': 3 })
    expect(unfitIn(alike, [misfit('totals.of')]).at).toEqual(new Set([at(alike, 'totals', 'of')]))
    expect(unfitIn(alike, [misfit('["total.of"]')]).at).toEqual(new Set([at(alike, 'total.of')]))
  })
})

describe('somebody looks for something', () => {
  test('and sees the values with these letters, with all around them. Of a name, they see all below it', () => {
    const found = foundIn(root, ' LAMPS ')!
    expect(found).toEqual(new Set([root, at(root, 'articles'), at(root, 'articles', 0), at(root, 'articles', 0, 'name')]))
    expect(countOf(root, found)).toBe(1)
    expect(countOf(root, foundIn(root, 'notes')!)).toBe(1)
    expect(countOf(root, foundIn(root, 'total')!)).toBe(4)
    expect(countOf(root, foundIn(root, 'nowhere')!)).toBe(0)
    expect(foundIn(root, '  ')).toBeNull()
  })

  test('100,000 values are looked through in less than a second', () => {
    const { root: many } = readJsonLines(Array.from({ length: 25_000 }, (_, n) => JSON.stringify({ sku: `S-${n}`, name: 'Pump', price: '12.00', stock: n })).join('\n'))!
    const began = performance.now()
    expect(countOf(many, foundIn(many, 's-24999')!)).toBe(1)
    expect(unfitIn(many, Array.from({ length: 50 }, (_, n) => misfit(`[${n * 400}].price`))).at.size).toBe(50)
    expect(performance.now() - began).toBeLessThan(1_000)
  })
})
