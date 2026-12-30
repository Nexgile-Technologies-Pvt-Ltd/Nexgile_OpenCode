/**
 * QAL: which documents the prompt of a question names when the project has more than fit: some of each group, the features
 * from the top of their tree, the specs that changed last, and a count of what is not there.
 */
import { describe, expect, test } from 'bun:test'
import { PROMPT_DOCUMENTS_MAX, PROMPT_DOCUMENTS_SHORT, promptDocumentsChosen, type PromptDocumentRow } from '../prompt-documents.ts'

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000)
const row = (id: string, kind: string, over: Partial<PromptDocumentRow> = {}): PromptDocumentRow => ({ id, kind, name: id, title: id, parentId: null, position: null, specId: null, updatedAt: day(0), specUpdatedAt: null, ...over })
const many = (n: number, of: (i: number) => PromptDocumentRow) => Array.from({ length: n }, (_, i) => of(i))
const pad = (i: number) => String(i).padStart(4, '0')
const kinds = (rows: readonly PromptDocumentRow[]) => Object.fromEntries([...Map.groupBy(rows, (r) => r.kind)].map(([kind, of]) => [kind, of.length]))

describe('promptDocumentsChosen', () => {
  test('what fits is named whole, in its order, and nothing is left', () => {
    const rows = [...many(150, (i) => row(`f${pad(i)}`, 'feature')), ...many(50, (i) => row(`s${pad(i)}`, 'skill'))]
    expect(rows).toHaveLength(PROMPT_DOCUMENTS_MAX)
    expect(promptDocumentsChosen(rows, null)).toEqual({ chosen: rows, left: null, more: new Map() })
    expect(promptDocumentsChosen([], null)).toEqual({ chosen: [], left: null, more: new Map() })
  })

  test('400 features, 90 designs and 160 specs: some of each, in the order they came, and the rest is counted', () => {
    const rows = [
      ...many(400, (i) => row(`f${pad(i)}`, 'feature')),
      row('about', 'product'),
      row('tech', 'steering'),
      ...many(90, (i) => row(`d${pad(i)}`, 'system_design', { updatedAt: day(i) })),
      ...many(480, (i) => row(`r${pad(i)}`, ['requirements', 'design', 'tasks'][i % 3]!, { specId: `spec${pad(Math.floor(i / 3))}`, specUpdatedAt: day(Math.floor(i / 3)) })),
      ...many(20, (i) => row(`k${pad(i)}`, 'skill')),
    ]
    const { chosen, left } = promptDocumentsChosen(rows, null)
    expect(chosen).toHaveLength(PROMPT_DOCUMENTS_SHORT)
    expect(rows.filter((r) => chosen.includes(r))).toEqual(chosen)
    const by = kinds(chosen)
    expect(by.product).toBe(1)
    expect(by.steering).toBe(1)
    expect(by.skill).toBeUndefined()
    // a third each, more or less
    for (const n of [by.system_design! + 2, by.feature!, chosen.filter((r) => r.specId !== null).length]) expect([19, 20, 21]).toContain(n)
    // the specs that changed last, and of each its documents together
    const specs = [...new Set(chosen.flatMap((r) => (r.specId ? [r.specId] : [])))]
    expect(specs).toContain('spec0159')
    expect(specs).not.toContain('spec0100')
    expect(chosen.filter((r) => r.specId === 'spec0159')).toHaveLength(3)
    // the designs that changed last
    expect(chosen.some((r) => r.id === 'd0089')).toBe(true)
    expect(chosen.some((r) => r.id === 'd0001')).toBe(false)
    // the skills have a list of their own and are not counted
    expect(left).toEqual({ features: 400 - by.feature!, project: 92 - by.system_design! - 2, specs: 480 - (PROMPT_DOCUMENTS_SHORT - by.feature! - by.system_design! - 2) })
  })

  test('the parent of each feature that is named is named too', () => {
    // 20 at the top, each with 20 below it, and one below each of these
    const tops = many(20, (i) => row(`a${pad(i)}`, 'feature'))
    const below = many(400, (i) => row(`b${pad(i)}`, 'feature', { parentId: `a${pad(i % 20)}` }))
    const deep = many(400, (i) => row(`c${pad(i)}`, 'feature', { parentId: `b${pad(i)}` }))
    // the deep ones first, as the alphabet could have it
    const { chosen, left } = promptDocumentsChosen([...deep, ...below, ...tops], null)
    const ids = new Set(chosen.map((r) => r.id))
    expect(tops.every((r) => ids.has(r.id))).toBe(true)
    expect(chosen.filter((r) => r.parentId !== null && !ids.has(r.parentId))).toEqual([])
    expect(left).toEqual({ features: 820 - PROMPT_DOCUMENTS_SHORT, project: 0, specs: 0 })
  })

  test('BIG-1: each feature that is named says how many below it are not, on every level; a document that is open is one of the named', () => {
    // 10 at the top; below each 40, and below each of these one more
    const tops = many(10, (i) => row(`a${pad(i)}`, 'feature'))
    const below = many(400, (i) => row(`b${pad(i)}`, 'feature', { parentId: `a${pad(i % 10)}` }))
    const deep = many(400, (i) => row(`c${pad(i)}`, 'feature', { parentId: `b${pad(i)}` }))
    const { chosen, left, more } = promptDocumentsChosen([...tops, ...below, ...deep], 'c0399')
    const named = new Set(chosen.map((r) => r.id))
    expect(chosen).toHaveLength(PROMPT_DOCUMENTS_SHORT)
    expect(named.has('c0399')).toBe(true)
    // whatever is not named stands below exactly one at the top
    expect(tops.reduce((n, r) => n + more.get(r.id)!, 0)).toBe(left!.features)
    const parent = chosen.find((r) => r.id.startsWith('b') && r.id !== 'b0399')!
    expect(more.get(parent.id)).toBe(1)
    // 39 or so below the last one, each with one below it, and the open one is named
    const kept = below.filter((r) => r.parentId === 'a0009' && named.has(r.id)).length
    expect(more.get('a0009')).toBe(80 - kept - 1)
    expect([...more.keys()].every((id) => named.has(id))).toBe(true)
  })

  test('what one group does not need goes to the others; the document of the question is always there', () => {
    const rows = [row('open', 'tasks', { specId: 'old', specUpdatedAt: day(-900) }), ...many(5, (i) => row(`f${pad(i)}`, 'feature')), ...many(300, (i) => row(`r${pad(i)}`, 'requirements', { specId: `s${pad(i)}`, specUpdatedAt: day(i) }))]
    const { chosen, left } = promptDocumentsChosen(rows, 'open')
    expect(chosen[0]!.id).toBe('open')
    expect(kinds(chosen)).toEqual({ tasks: 1, feature: 5, requirements: PROMPT_DOCUMENTS_SHORT - 6 })
    expect(left).toEqual({ features: 0, project: 0, specs: 300 - PROMPT_DOCUMENTS_SHORT + 6 })
  })

  test('only skills do not fit: nothing is said to be missing', () => {
    const rows = [...many(PROMPT_DOCUMENTS_SHORT - 10, (i) => row(`f${pad(i)}`, 'feature')), ...many(300, (i) => row(`k${pad(i)}`, 'skill'))]
    const { chosen, left } = promptDocumentsChosen(rows, null)
    expect(kinds(chosen)).toEqual({ feature: PROMPT_DOCUMENTS_SHORT - 10, skill: 10 })
    expect(left).toBeNull()
  })
})
