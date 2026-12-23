/** RPL-1.2: a page of what the agent reads, and the checks of what it proposes (the database tests do the same through its tools). */
import { describe, expect, test } from 'bun:test'
import { checkProposals, featuresOfPage, folderPage, nextOf, PARITY_FOLDER_LIMITS, type FolderPage, type FolderQuery, type NewFeature, type OldDetail, type OldFeature, type PlanRule, type ProposedFeature } from '../compare.ts'

const old = (...places: Array<[id: string, depth: number, left?: boolean]>): OldFeature[] => places.map(([id, depth, left = true]) => ({ id, name: `Old ${id}`, depth, left }))
const rule = (id: string, text = `Rule ${id}.`, ref: string | null = `REQ-${id.toUpperCase()}-001`): PlanRule => ({ id, ref, text })
const now = (id: string, ...rules: PlanRule[]): NewFeature => ({ id, name: `New ${id}`, rules, code: [] })
const flat = (n: number) => old(...Array.from({ length: n }, (_, i): [string, number] => [`f${i}`, 1]))
const page = (list: OldFeature[], query: FolderQuery, details: Map<string, OldDetail>, side: NewFeature[]) => {
  const found = featuresOfPage(list, query)
  if (!found || 'missing' in found) throw new Error('no page')
  return folderPage(list, found, details, side, query.named ?? [])
}
const detail = (...rules: PlanRule[]): OldDetail => ({ rules, code: [], before: null })

describe('featuresOfPage', () => {
  const list = old(['a', 1, false], ['a1', 2], ['b', 1], ['c', 1], ['c1', 2, false])
  const ids = (q: FolderQuery) => {
    const f = featuresOfPage(list, q)
    return f && ('missing' in f ? f.missing : [f.folder, f.page.map((r) => r.id)])
  }
  test('what is left of the folder a run goes on with, or of the one asked for; again: all of it', () => {
    expect([ids({}), ids({ folder: 'c' }), ids({ folder: null }), ids({ folder: 'a', again: true })]).toEqual([['a', ['a1']], ['c', ['c']], [null, ['b']], ['a', ['a', 'a1']]])
  })
  test('a page after a feature, and what is not there', () => {
    expect([ids({ folder: 'a', again: true, after: 'a' }), ids({ folder: 'a', after: 'a' }), ids({ folder: 'a1' }), ids({ folder: 'x' })]).toEqual([['a', ['a1']], 'after', 'folder', 'folder'])
    expect(featuresOfPage(list.map((r) => ({ ...r, left: false })), {})).toBeNull()
  })
  test('a page has twelve features at most', () => {
    const found = featuresOfPage(flat(30), {}) as { page: OldFeature[] }
    expect(found.page.length).toBe(PARITY_FOLDER_LIMITS.features)
  })
})

describe('folderPage', () => {
  test('a small new side is whole; of a large one, the most alike with their rules, those asked for, and the names of the rest', () => {
    const small = [now('x', rule('x1')), now('y')]
    const list = flat(1)
    const whole = page(list, {}, new Map(), small)
    expect(whole).toMatchObject({ new: [{ feature: 'x', rules: [{ rule: 'x1', ref: 'REQ-X1-001' }] }, { feature: 'y', rules: [] }], others: [], next: null, left: 1 })
    const large = Array.from({ length: 400 }, (_, n) => ({ ...now(`n${n}`, rule(`r${n}`, 'x'.repeat(100))), name: n === 7 ? 'Old f0' : `Thing ${n}` }))
    const some = page(list, { named: ['n300'] }, new Map(), large) as FolderPage
    expect(some.new).toMatchObject([{ feature: 'n300' }, { feature: 'n7' }])
    expect(some.others.length).toBe(PARITY_FOLDER_LIMITS.others)
  })
  test('ends before it is too long, yet always has one feature; the next page has the rest', () => {
    const long = rule('l', 'x'.repeat(PARITY_FOLDER_LIMITS.chars))
    const list = flat(3)
    const first = page(list, {}, new Map(list.map((f) => [f.id, detail(long)])), [])
    expect(first).toMatchObject({ features: [{ item: 'f0' }], next: { id: null, title: null }, left: 3 })
    expect((first as FolderPage).features.length).toBe(1)
  })
  test('a new feature that is asked for and is not there', () => expect(page(flat(1), { named: ['nowhere'] }, new Map(), [])).toEqual({ missing: 'named' }))
  test('no new feature at all', () => expect(page(flat(1), {}, new Map([['f0', detail(rule('o'))]]), [])).toMatchObject({ features: [{ alike: [] }], new: [], others: [] }))
  test('the next folder by its name', () => {
    expect(nextOf(old(['a', 1], ['a1', 2]))).toEqual({ id: 'a', title: 'Old a' })
    expect([nextOf(old(['a', 1])), nextOf([])]).toEqual([{ id: null, title: null }, null])
  })
})

describe('checkProposals', () => {
  const list = flat(2)
  const rules = new Map([['f0', [rule('o1', 'At most 5 pieces.'), rule('o2', 'Sent by email.'), rule('o3', 'Without an id.', null)]], ['f1', []]])
  const side = [now('x', rule('n1', 'No more than 7 pieces.'), rule('n2', 'An email is sent.')), now('y', rule('n3')), now('z')]
  const check = (...input: Array<Partial<ProposedFeature>>) => checkProposals(list, rules, side, input.map((f) => ({ item: 'f0', with: [], note: 'Why.', rules: [], ...f })))
  const issues = (...input: Array<Partial<ProposedFeature>>) => check(...input).issues.map((i) => i.at)

  test('rules by their id or their stable id, in any case; what no rule names is counted', () => {
    const { proposals, issues: none } = check({ item: 'F0', with: ['X', 'x'], rules: [{ old: 'req-o2-001', new: ['n2', 'REQ-N2-001'], result: 'same' }] })
    expect(none).toEqual([])
    expect(proposals).toMatchObject([{ itemId: 'f0', features: [{ id: 'x' }], rules: [{ old: { id: 'o2' }, new: [{ id: 'n2', feature: 'x' }], result: 'same', note: null }], onlyOld: 2, onlyNew: 1 }])
  })
  test('the same with another number becomes different, and is said; a different one keeps its word', () => {
    const { proposals, numbers } = check({ with: ['x'], rules: [{ old: 'o1', new: ['n1'], result: 'same' }, { old: 'o2', new: ['n2'], result: 'different', note: ' By post now. ' }] })
    expect(numbers).toEqual([{ item: 'f0', feature: 'Old f0', rule: 'REQ-O1-001', old: ['5'], new: ['7'] }])
    expect(proposals[0]!.rules.map((r) => [r.result, r.note])).toEqual([['different', null], ['different', 'By post now.']])
  })
  test('two rules with one stable id are only told apart by their ids', () => {
    const twice = new Map([['f0', [rule('o1', 'A.', 'REQ-A-001'), rule('o2', 'B.', 'REQ-A-001')]]])
    const by = (said: string) => checkProposals(list, twice, side, [{ item: 'f0', with: ['x'], note: 'Why.', rules: [{ old: said, new: ['n2'], result: 'same' }] }]).issues.map((i) => i.at)
    expect([by('REQ-A-001'), by('o2')]).toEqual([['features[0].rules[0].old'], []])
  })
  test('a pair names a rule of each partner, unless one of the two features has none', () => {
    expect(issues({ with: ['x', 'y'], rules: [{ old: 'o1', new: ['n1'], result: 'same' }] })).toEqual(['features[0].rules'])
    expect([issues({ with: ['z'] }), issues({ item: 'f1', with: ['x'] })]).toEqual([[], []])
  })
  test('all that is wrong at once, each at its place', () => {
    expect(issues({ item: 'gone' }, { with: ['nowhere'] }, { item: 'f0' }, { item: 'f1', rules: [{ old: 'o1', new: [], result: 'same' }] })).toEqual(['features[0]', 'features[1].with', 'features[2]', 'features[3].rules[0].old'])
    expect(issues({ with: ['x'], rules: [{ old: 'o1', new: ['n1'], result: 'different', note: '  ' }, { old: 'o1', new: ['n2'], result: 'same' }, { old: 'o2', new: ['n3'], result: 'same' }] })).toEqual(['features[0].rules[0].note', 'features[0].rules[1].old', 'features[0].rules[2].new'])
  })
})
