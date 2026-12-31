/** WHL-1: what comes next in a reading, from its rows alone, and what is written at the end. */
import { describe, expect, test } from 'bun:test'
import type { TreeAnswer } from '@nexgile/spec-model/product-reading'
import type { ReadingRow } from '../reading-store.ts'
import { comparedOf, COMPARED_TOGETHER, keyedPages, knowledgeIn, nextStep, readProduct, REPAIR_ROUNDS, toRepair, writtenTree } from '../reading-tree.ts'
import type { KeptFinding } from '../tree-findings.ts'

let position = 0
const reading = (over: Partial<ReadingRow>): ReadingRow => ({ id: `r${++position}`, position, kind: 'code', repositoryId: 'shop', commitSha: null, part: {}, state: 'done', tries: 1, agentJobId: null, maxCostUsd: null, costUsd: 0, answer: null, error: null, startedAt: null, endedAt: null, ...over }) as ReadingRow
const finding = (name: string, files: string[]): KeptFinding => ({ kind: 'feature', name, does: 'People do it.', under: null, says: [], isPlan: false, why: null, files, alsoReads: [], sources: [] })
const part = (files: string[], findings: KeptFinding[] | null, over: Partial<ReadingRow> = {}): ReadingRow => reading({ part: { files }, answer: findings === null ? null : { findings }, ...over })
const NAMES = new Map([['shop', 'acme/shop'], ['web', 'acme/web']])
const tree = (features: Array<{ code: string; name: string; under?: string | null; from: string[] }>): TreeAnswer => ({ features: features.map((f) => ({ does: 'People do it.', page: null, differs: [], alsoReads: [], under: null, ...f })), shared: [], leftOut: [] })

describe('what comes next', () => {
  const none = () => ({ findings: [], plainFolders: new Set<string>() })
  test('parts that wait are worked on, one that runs is waited for, then the tree, then the end', () => {
    const waiting = part(['a.ts'], null, { state: 'waiting' })
    expect(nextStep([part(['b.ts'], []), waiting], none)).toEqual({ do: 'work', waiting: [waiting] })
    expect(nextStep([part(['b.ts'], null, { state: 'running' })], none)).toEqual({ do: 'wait' })
    expect(nextStep([part(['b.ts'], [])], none)).toEqual({ do: 'add', kind: 'tree' })
    const made = tree([{ code: 'ORD', name: 'Ordering', from: [] }])
    expect(nextStep([part(['b.ts'], []), reading({ kind: 'tree', answer: { tree: made } })], none)).toEqual({ do: 'write', tree: made })
  })

  test('what is wrong is asked about again, and never more often than that', () => {
    const wrong = tree([{ code: 'SRV', name: 'orders', from: [] }])
    const product = () => ({ findings: [], plainFolders: new Set(['orders']) })
    const rows = [reading({ kind: 'tree', answer: { tree: wrong } })]
    for (let round = 0; round < REPAIR_ROUNDS; round++) {
      expect(nextStep(rows, product)).toEqual({ do: 'add', kind: 'repair' })
      rows.push(reading({ kind: 'repair', answer: { tree: wrong } }))
    }
    expect(nextStep(rows, product).do).toBe('write')
  })

  test('a repair that failed leaves the tree as it was', () => {
    const made = tree([{ code: 'ORD', name: 'orders', from: [] }])
    const rows = [reading({ kind: 'tree', answer: { tree: made } }), reading({ kind: 'repair', state: 'failed' }), reading({ kind: 'repair', state: 'failed' })]
    expect(nextStep(rows, () => ({ findings: [], plainFolders: new Set(['orders']) }))).toEqual({ do: 'write', tree: made })
  })

  test('what documents say is held against the code last, a few features at a time, and the tree has what came of it', () => {
    const codes = Array.from({ length: COMPARED_TOGETHER.features + 1 }, (_, i) => `F${i}`)
    const found = codes.flatMap((_, i) => [{ ...finding(`Doing ${i}`, []), id: `a${i}`, code: { files: 1, places: ['src/'], repository: null }, document: null }, { ...finding(`Doing ${i}`, []), id: `d${i}`, code: null, document: 'Guide' }]) as never
    const made = tree([...codes.map((code, i) => ({ code, name: `Doing number ${i}`, from: [`a${i}`, `d${i}`] })), { code: 'CODE', name: 'Without a document', from: ['a0'] }])
    const product = () => ({ findings: found, plainFolders: new Set<string>() })
    const rows = [part(['b.ts'], []), reading({ kind: 'tree', answer: { tree: made } })]
    const step = nextStep(rows, product)
    expect(step).toEqual({ do: 'compare', features: [codes.slice(0, COMPARED_TOGETHER.features), codes.slice(COMPARED_TOGETHER.features)] })
    expect(comparedOf(made, product(), ['F1', 'CODE', 'GONE']).map((f) => f.code)).toEqual(['F1'])
    const one = { kind: 'differs' as const, short: '', text: 'Two answers.', a: 'd1', b: 'a1' }
    const first = reading({ kind: 'compare', part: { features: codes.slice(0, 5) }, answer: { differs: { F1: [one] } } })
    expect(nextStep([...rows, first, reading({ kind: 'compare', state: 'running' })], product)).toEqual({ do: 'wait' })
    // one that nobody could answer: the tree is there without it
    const end = nextStep([...rows, first, reading({ kind: 'compare', state: 'failed' })], product)
    expect(end.do === 'write' && end.tree.features.map((f) => f.differs)).toEqual([[], [one], ...Array.from({ length: codes.length - 1 }, () => [])])
  })

  test('a word that may be a customer\'s is asked about once only', () => {
    const made = tree([{ code: 'SVC', name: 'Booking a service', from: [] }])
    const product = { findings: [], plainFolders: new Set<string>() }
    const rows = [reading({ kind: 'tree', answer: { tree: made } })]
    const first = toRepair(rows, product, 1)
    expect(toRepair(rows, product, 2)).toBeNull()
    if (first) expect(first.names.map((n) => n.fault)).toEqual(['layer'])
  })
})

describe('a chapter and its code that stand apart', () => {
  const made = tree([{ code: 'NEW', name: 'Getting a new password', from: ['d1'] }, { code: 'PSSW', name: 'Resetting', from: ['a1'] }])
  const known = { findings: [{ id: 'a1', kind: 'feature', name: 'Passwords', does: 'x', says: [], code: { files: 1, places: ['pass.ts'] }, document: null }, { id: 'd1', kind: 'feature', name: 'Password', does: 'x', says: [], code: null, document: 'Handbook' }] as never, plainFolders: new Set<string>() }

  test('are asked about once nothing else is, or in the last round', () => {
    const row = (of: TreeAnswer, kind: 'tree' | 'repair' = 'tree') => reading({ kind, answer: { tree: of } })
    const rows = [part(['pass.ts'], []), row(made)]
    expect(toRepair(rows, known, 1)?.oneSided?.onPaper.map((x) => x.code)).toEqual(['NEW'])
    expect(nextStep(rows, () => known)).toEqual({ do: 'add', kind: 'repair' })
    // the answer was that they are two
    expect(toRepair([...rows, row(made, 'repair')], known, 2)).toBeNull()
    expect(nextStep([...rows, row(made, 'repair')], () => known).do).toBe('write')
    const worse = { ...made, features: made.features.map((f) => (f.code === 'PSSW' ? { ...f, name: 'src/pass' } : f)) }
    expect(toRepair([row(worse)], known, 1)).toMatchObject({ names: [{ code: 'PSSW' }], oneSided: null })
    expect(toRepair([row(worse), row(made, 'repair')], known, 2)?.oneSided?.inCode.map((x) => x.code)).toEqual(['PSSW'])
    expect(toRepair([], known, 1)).toBeNull()
  })
})

describe('what is written', () => {
  test('a repository that nobody may open any more takes its files, its findings and its rows along', () => {
    const rows = [part(['a.ts', 'b.ts'], [finding('Ordering', ['a.ts'])]), part(['pages/x.tsx'], null, { repositoryId: 'web', state: 'failed', error: 'no_access' })]
    const product = readProduct(rows, NAMES)
    expect(product.repositories.map((r) => r.repositoryId)).toEqual(['shop'])
    expect([...product.gone]).toEqual([['web', 'no_access']])
    const out = writtenTree(
      tree([{ code: 'ORD', name: 'Ordering', from: [product.findings[0]!.id] }]),
      product,
      { read: [{ kind: 'repository', id: 'shop', name: 'acme/shop', files: 2, read: 2, why: null }, { kind: 'repository', id: 'web', name: 'acme/web', files: 1, read: 1, why: null }], leftOut: [{ why: 'tests', kind: 'tests', text: '', files: 3, places: [{ repositoryId: 'web', path: 'test/', files: 2 }, { repositoryId: 'shop', path: 'test/', files: 1 }] }] as never },
      [],
    )
    expect(out.read.map((r) => [r.id, r.files, r.read, r.why])).toEqual([['shop', 2, 2, null], ['web', 0, 0, 'no_access']])
    expect(out.leftOut).toHaveLength(1)
    expect(out.leftOut[0]).toMatchObject({ files: 1, places: [{ repositoryId: 'shop', path: 'test/', files: 1 }] })
    expect(out.count).toEqual({ files: 3, inFeatures: 2, shared: 0, leftOut: 1 })
  })

  test('documents are no repository, and a part that failed for another reason keeps its files', () => {
    const handbook = { kind: 'knowledge' as const, id: 'k1', title: 'Handbook' }
    const said = [{ ...finding('Paying', []), sources: [handbook, { kind: 'repository' as const, id: 'shop', title: 'README.md' }] }, { ...finding('Returning', []), sources: [handbook] }]
    const rows = [part(['a.ts'], null, { state: 'failed', error: 'timeout' }), part(['b.ts'], [finding('Ordering', ['b.ts'])]), reading({ kind: 'documents', repositoryId: null, answer: { findings: said } }), reading({ kind: 'compare' })]
    const product = readProduct(rows, NAMES)
    expect(product.repositories).toEqual([{ repositoryId: 'shop', code: ['a.ts', 'b.ts'] }])
    expect(product.gone.size).toBe(0)
    expect(product.findings.map((f) => [f.kind, f.name])).toEqual([['unsorted', 'a.ts'], ['feature', 'Ordering'], ['feature', 'Paying'], ['feature', 'Returning']])
    expect(knowledgeIn(product)).toEqual(['k1'])
  })

  test('a feature whose page is gone meanwhile is one like any other, and rows of documents stay as they are', () => {
    const product = readProduct([part(['a.ts'], [finding('Ordering', ['a.ts'])])], NAMES)
    const of = (page: string, code: string) => ({ code, name: `Doing ${code}`, does: 'People do it.', page, differs: [], alsoReads: [], under: null, from: [product.findings[0]!.id] })
    const read = [{ kind: 'knowledge' as const, id: 'k1', name: 'Handbook', files: 1, read: 1, why: null }]
    const out = writtenTree({ features: [of('P1', 'A'), of('P2', 'B')], shared: [], leftOut: [] }, product, { read, leftOut: [] }, [{ key: 'P1', id: 'doc-1', name: 'Doing A', places: [] }])
    expect(out.features.map((f) => [f.name, f.page])).toEqual([['Doing A', 'P1'], ['Doing B', null]])
    expect(out.read).toEqual(read)
  })

  test('pages keep their keys, and a new one gets the next', () => {
    const page = (id: string) => ({ id, name: id, places: [] })
    const first = keyedPages([page('x'), page('y')])
    expect(first.map((p) => [p.key, p.id])).toEqual([['P1', 'x'], ['P2', 'y']])
    expect(keyedPages([page('y'), page('z')], first).map((p) => [p.key, p.id])).toEqual([['P2', 'y'], ['P3', 'z']])
  })
})
