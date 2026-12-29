/** The file of evidence as a document (LNK-4): its parts, its number and what it says of a source that is not for its maker. */
import { describe, expect, test } from 'bun:test'
import type { JSONContent } from '@tiptap/core'
import type { ConnectionNode, Connections, OldSpecDifference, OldSpecsOfRule, RequirementSource } from '@nexgile/platform-client'
import { sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model'
import { translator } from '../../../doc-files/words.ts'
import { checkNumber, evidenceFile } from '../document.ts'
import { placesOf, type Evidence, type EvidenceDocument, type EvidencePart } from '../facts.ts'

const [DOC, DESIGN, FILE, TEST] = ['30', '31', '51', '41'].map((n) => `01a2273d-97a2-7000-9e62-918f72541d${n}`) as [string, string, string, string]
const COMMIT = '9f2c3a7be1d04c55aa119f2c3a7be1d04c55aa11'
const PULL = 'pull_request:github/acme/shop#219'
const node = (ref: string, more: Record<string, unknown> = {}) => ({ ref, kind: ref.split(':')[0], key: null, title: 'A title', state: null, fact: null, place: {}, ...more }) as ConnectionNode
const source = (more: Partial<RequirementSource> = {}): RequirementSource =>
  ({ id: 's1', documentId: DOC, anchor: '1.3', anchorText: '', anchorGone: false, state: 'active', kind: 'knowledge', createdAt: '2026-12-12T09:00:00Z', readable: true, name: 'Weekly, 12 December', fileId: FILE, fileVersion: 2, url: null, headingPath: null, quote: 'The higher number wins.', change: null, withdrawn: null, fileState: 'here', refId: null, passageRemovedAt: null, code: null, ...more }) as RequirementSource

const page: EvidenceDocument = { id: DOC, kind: 'requirements', title: 'Requirements', revision: 14, updatedAt: new Date('2026-12-20T04:00:00Z'), sha256: 'a'.repeat(64), isApproved: false, spec: { id: DOC, title: 'Saved basket' } }
const criterion: SourceAnchor = { id: '1.3', kind: 'criterion', text: 'If the same item is in both, the higher number is kept.', line: 9, endLine: 9 }
const start = `criterion:${DOC}/1.3`
/** Everything of the target picture. */
const full: Connections = {
  of: start,
  missing: [],
  closed: [],
  nodes: [
    node(start, { key: '1.3', title: criterion.text, state: 'proved', place: { spec: 'saved-basket' } }),
    node(`knowledge:${FILE}`, { title: 'Weekly, 12 December', fact: { code: 'minute', second: 756 } }),
    node('theme:1', { key: 'THM-3', title: 'Baskets are lost', fact: { code: 'people', count: 2 } }),
    node(`design:${DESIGN}`, { title: 'Checkout service' }),
    node('work_item:1', { key: 'SHOP-2', title: 'Merge baskets', state: 'done' }),
    node(PULL, { key: '#219', title: 'Merge baskets', state: 'merged', place: { repository: 'acme/shop', url: 'https://github.com/acme/shop/pull/219' } }),
    node(`test:${TEST}`, { key: 'TC-1', title: 'Same on both', state: 'proved', fact: { code: 'result', result: 'pass', at: '2026-12-28T05:00:00Z' } }),
  ],
  edges: [
    { from: start, to: `knowledge:${FILE}`, meaning: 'decided_in', words: [{ passage: 's1', quote: 'The higher number wins.', speaker: 'Lena', second: 756 }] },
    { from: start, to: 'theme:1', meaning: 'asked_by' },
    { from: start, to: `design:${DESIGN}`, meaning: 'designed_in' },
    { from: start, to: 'work_item:1', meaning: 'built_by' },
    { from: 'work_item:1', to: PULL, meaning: 'built_by' },
    { from: start, to: `test:${TEST}`, meaning: 'proved_by' },
  ] as Connections['edges'],
  groups: [
    { kind: 'work_item', count: 1, shown: 1, states: { done: 1 } },
    { kind: 'pull_request', count: 1, shown: 1, states: { merged: 1 } },
    { kind: 'test', count: 1, shown: 1, states: { proved: 1 } },
  ] as Connections['groups'],
}
const part = (more: Partial<EvidencePart> = {}): EvidencePart => ({ place: criterion, parent: null, answer: full, sources: [source()], agreed: [{ by: 'Olivia Owner', at: new Date('2026-12-21T09:00:00Z'), revision: 14, isOld: false, step: null }], handbook: null, ...more })
const evidence = (more: Partial<Evidence> = {}, first: Partial<EvidencePart> = {}): Evidence => ({
  org: 'Acme Dev',
  project: { key: 'SHOP', name: 'Storefront' },
  page,
  name: 'Saved basket',
  of: criterion,
  whole: full,
  parts: [part(first)],
  rest: [],
  points: new Map(),
  documents: new Map([[DESIGN, { ...page, id: DESIGN, kind: 'design', revision: 4, sha256: 'b'.repeat(64), spec: { id: DESIGN, title: 'Checkout service' } }]]),
  tests: new Map([[TEST, { version: 3, last: { result: 'pass', at: new Date('2026-12-28T05:00:00Z'), version: 3, by: 'Eddie Editor', isByAgent: false, run: 'Release 4' } }]]),
  commits: new Map([[PULL, COMMIT]]),
  madeBy: 'Eddie Editor',
  madeAt: new Date('2026-12-28T06:30:00Z'),
  ...more,
})
const file = (of: Evidence, timeZone = 'UTC') => evidenceFile(of, 'a4', { t: translator(), timeZone })
const lacks = (words: string) => words.split('What is missing\n')[1]!.split('\nAbout this file')[0]!
const texts = (node: JSONContent): JSONContent[] => [...(node.text === undefined ? [] : [node]), ...(node.content ?? []).flatMap(texts)]

test('all that is known stands in it, and that nothing is missing', () => {
  const { words, job } = file(evidence())
  for (const said of ['Evidence: Saved basket 1.3', 'Olivia Owner, on 21 December 2026, to revision 14', 'Lena, 12:36 into the recording: “The higher number wins.”', 'commit 9f2c3a7be1d0', 'version 3 of the test (entered by Eddie Editor)', 'revision 4']) expect([said, words.includes(said)]).toEqual([said, true])
  expect(lacks(words)).toBe('Nothing')
  expect(job.head).toMatchObject({ paper: 'a4', hasContents: false })
  // several parts: they are found by their contents
  expect(file(evidence({ of: null, parts: [part(), part()] })).job.head).not.toHaveProperty('hasContents')
})

test('the days and the time are those of the time zone of the person', () => {
  expect(file(evidence(), 'Asia/Tokyo').words).toContain('28 December 2026 at 15:30 (Asia/Tokyo)')
  expect(file(evidence({ madeAt: new Date('2026-12-31T23:30:00Z') }), 'Europe/Berlin').words).toContain('1 January 2027 at 00:30 (Europe/Berlin)')
})

describe('the number', () => {
  test('stands at the end and in the head of each page, and is the same for the same words', () => {
    const { number, words, job } = file(evidence())
    expect(number).toMatch(/^[0-9A-F]{4}( [0-9A-F]{4}){7}$/)
    expect([job.head.version, words.split(number).length, file(evidence()).number]).toEqual([number, 2, number])
  })
  test('is another one as soon as one letter of the file is, wherever it stands', () => {
    const { document, number } = file(evidence())
    const json = (document.text as { json: JSONContent }).json
    // the words the number was made of: all but the number itself
    const without = (at: JSONContent): JSONContent => ({ ...at, ...(at.content ? { content: at.content.map(without) } : {}), ...(at.text === number ? { text: '' } : {}) })
    const content = without(json)
    const was = checkNumber(content, ['a head'])
    const words = texts(content).filter((t) => t.text)
    expect(words.length).toBeGreaterThan(40)
    const same = words.filter((t) => {
      const { text } = t
      t.text = `${text!.slice(0, -1)}${text!.endsWith('x') ? 'y' : 'x'}`
      const now = checkNumber(content, ['a head'])
      t.text = text!
      return now === was
    })
    expect(same).toEqual([])
    expect([checkNumber(content, ['a head']), checkNumber(content, ['a heed']) === was]).toEqual([was, false])
  })
  test('is another one for every fact', () => {
    const numbers = [
      evidence(),
      evidence({ page: { ...page, revision: 15 } }),
      evidence({ page: { ...page, sha256: 'c'.repeat(64) } }),
      evidence({ madeBy: 'Mia Member' }),
      evidence({ madeAt: new Date('2026-12-28T06:31:00Z') }),
      evidence({ commits: new Map() }),
      evidence({}, { place: { ...criterion, text: criterion.text.replace('higher', 'lower') } }),
      evidence({}, { agreed: [] }),
      evidence({}, { sources: [source({ quote: 'The lower number wins.' })], answer: { ...full, edges: full.edges.map((e) => (e.meaning === 'decided_in' ? { from: e.from, to: e.to, meaning: e.meaning } : e)) as Connections['edges'] } }),
    ].map((e) => file(e).number)
    expect(new Set(numbers).size).toBe(numbers.length)
  })
})

test('lines of code are a source by their file, their lines and their commit, not by their text', () => {
  const code = source({ kind: 'code', name: 'src/cart.ts:16-24', fileId: null, fileVersion: null, quote: null, code: { path: 'src/cart.ts', lineFrom: 16, lineTo: 24, commit: COMMIT, text: 'return Math.max(a, b)' } as RequirementSource['code'] })
  const { words } = file(evidence({}, { sources: [code] }))
  expect(words).toMatch(/src\/cart\.ts:16-24\n: the code as it was at commit 9f2c3a7be1d0/)
  expect(words).not.toContain('Math.max')
})

test('a source that its maker may not open is there, and nothing else of it', () => {
  const hidden: Connections = { ...full, nodes: full.nodes.map((n) => (n.kind === 'knowledge' ? ({ ref: 'source:s1', kind: 'source', hidden: true } as ConnectionNode) : n)), edges: full.edges.map((e) => (e.meaning === 'decided_in' ? { from: start, to: 'source:s1', meaning: 'decided_in' } : e)) as Connections['edges'] }
  // the server gives no name with it; should one ever come along, it is not written either
  const { words } = file(evidence({ whole: hidden }, { answer: hidden, sources: [source({ readable: false, name: 'Board minutes', quote: 'A secret', url: 'https://files.example/board' })] }))
  expect(words.split('A source that the person who made this file may not open').length).toBe(2)
  expect(words).toContain('Decided in a source that the person who made this file may not open')
  for (const said of ['Board minutes', 'A secret', 'files.example']) expect(words).not.toContain(said)
})

describe('the old handbook', () => {
  const [RULE, POINT] = ['61', '62'].map((n) => `01a2273d-97a2-7000-9e62-918f72541d${n}`) as [string, string]
  const SAYS = 'after 60 days a second one with costs of 10 euros.'
  const WHY = 'The council raised the costs in 2015.'
  const side = (more: Partial<NonNullable<OldSpecDifference['handbook']>> = {}) => ({ hidden: false, quote: SAYS, silent: null, files: [{ id: FILE, name: 'Handbook 2009.pdf', headingPath: [], page: 4, year: 2009 }], ...more })
  const hidden = side({ hidden: true, quote: null, files: [] })
  const olivia = { id: RULE, name: 'Olivia Owner' }
  const decision = (more: Partial<NonNullable<OldSpecDifference['decision']>> = {}) => ({ outcome: 'code' as const, reason: WHY, by: olivia, at: '2026-12-29T00:47:37Z', expert: null, answer: null, bug: null, ...more })
  const differs = (more: Partial<OldSpecDifference> = {}): OldSpecDifference =>
    ({ id: RULE, kind: 'value', state: 'open', title: null, amount: 10, today: { side: 'rule', text: 'The second reminder adds 12.50 euros', heading: null, ruleId: RULE, changed: false, document: null, places: [] }, handbook: side(), point: null, decision: null, ...more })
  const of = (differences: OldSpecDifference[], same: OldSpecsOfRule['same'] = [], more: Partial<Evidence> = {}, sources = [source()]) =>
    file(evidence(more, { sources, handbook: { looked: true, same, differences: differences.map((difference) => ({ planId: RULE, difference })) } })).words
  const row = (words: string) => words.split('In the old handbook\n')[1]?.split('\nWho asked for it')[0]

  test('nobody looked there: nothing is said of it', () => expect(file(evidence()).words).not.toContain('In the old handbook'))
  test('it says the same: the file, the page and its words', () => {
    const words = of([], [side()])
    expect(row(words)).toBe(`Handbook 2009.pdf\n: says the same, page 4\n“${SAYS}”`)
    expect(lacks(words)).toBe('Nothing')
  })
  test('without a page its chapter stands there, and how many copies say it too', () => {
    const at = { id: FILE, name: 'Handbook 2009.pdf', headingPath: ['Invoices', 'Reminders'], page: null, year: null }
    expect(row(of([], [side({ files: [at, at, at] })]))).toStartWith('Handbook 2009.pdf\n: says the same, Reminders (and 2 more files say it like this)\n')
    expect(row(of([], [side({ files: [at, at] })]))).toContain('(and one more file says it like this)')
  })
  test('it says something else and nobody decided: that is missing', () => {
    const words = of([differs()])
    expect(row(words)).toBe(`Handbook 2009.pdf\n: another number or value, page 4\n“${SAYS}”`)
    expect(lacks(words)).toBe('“Handbook 2009.pdf” says something else, and nobody has decided yet which of the two is right.')
  })
  test('the code is right: who said so, when and why', () => {
    const words = of([differs({ state: 'decided', decision: decision() })])
    expect(row(words)).toEndWith(`Olivia Owner, on 29 December 2026: the code is right, and the handbook is out of date.\nWhy: ${WHY}`)
    expect(lacks(words)).toBe('Nothing')
  })
  test('the handbook is right: the code is to be changed, with the bug if there is one', () => {
    expect(row(of([differs({ state: 'decided', decision: decision({ outcome: 'handbook', bug: { id: RULE, key: 'BUG-3' } }) })]))).toContain('the handbook is right, and the code is to be changed (BUG-3).')
    expect(row(of([differs({ state: 'decided', decision: decision({ outcome: 'handbook', by: null }) })]))).toContain('Someone, on 29 December 2026: the handbook is right, and the code is to be changed.')
  })
  test('somebody was asked: who, and that it is not decided', () => {
    const words = of([differs({ state: 'asked', decision: decision({ outcome: 'expert', reason: null, expert: { id: POINT, name: 'Eddie Editor' } }) })])
    expect(row(words)).toEndWith('Eddie Editor was asked on 29 December 2026 which of the two is right.')
    expect(lacks(words)).toContain('nobody has decided yet')
  })
  test('of other words than those of now it says that', () => expect(row(of([differs({ today: { ...differs().today, changed: true } })]))).toEndWith('It was compared with an earlier wording of this rule.'))
  test('only the code says it: that is no gap', () => {
    const words = of([differs({ kind: 'only_code', handbook: null, amount: null })])
    expect([row(words), lacks(words)]).toEqual(['No old file speaks of it.', 'Nothing'])
  })
  test('a handbook that its maker may not open is there, and nothing else of it', () => {
    const words = of([differs({ handbook: hidden, state: 'decided', decision: decision() }), differs({ handbook: hidden })], [hidden])
    expect(row(words)).toBe('A source that the person who made this file may not open')
    expect(lacks(words)).toBe('An old handbook says something else, and nobody has decided yet which of the two is right.')
    expect(words).not.toContain(WHY)
  })
  test('decided at an open point that is a source of the rule: who, when and why stand there, the reason once', () => {
    const said = source({ kind: 'statement', name: 'OP-5', refId: POINT, fileId: null, fileVersion: null, quote: 'The second reminder adds 12.50 euros.' })
    const points = (verdict: 'keep' | 'fix' | null, reason: string | null = WHY) => ({ points: new Map([[POINT, { by: 'Olivia Owner', at: new Date('2026-12-29T00:47:37Z'), verdict, reason }]]) })
    const point = { number: 5, status: 'decided' as const, verdict: 'keep' as const }
    const words = of([differs({ state: 'decided', point, decision: decision() })], [], points('keep'), [said])
    expect(words).toContain(`Decided by Olivia Owner on 29 December 2026: the rule is right as it is.\nWhy: ${WHY}`)
    expect(words.split(WHY)).toHaveLength(2)
    expect(row(of([differs({ state: 'decided', point })], [], points('keep'), [said]))).toEndWith('It was decided at the open point OP-5.')
    expect(of([], [], points('fix', null), [said])).toContain('Decided by Olivia Owner on 29 December 2026: the code is wrong, and is to be changed.')
    expect(of([], [], points(null, ' '), [said])).toContain('Decided by Olivia Owner on 29 December 2026.\n')
  })
})

test('what is missing is a sentence for each gap', () => {
  const bare: Connections = { ...full, nodes: [full.nodes[0]!], edges: [], groups: [] }
  expect(lacks(file(evidence({ whole: bare }, { answer: bare, sources: [], agreed: [] })).words).split('\n')).toEqual(['Nobody agreed to it yet.', 'Nobody said where it comes from.', 'Nothing is planned or built for it yet.', 'No test checks it.'])
  // what is not for this person is said to be so, and not called missing
  const closed = lacks(file(evidence({ whole: bare }, { answer: { ...bare, closed: ['tests', 'sources'] }, sources: [] })).words)
  expect(closed).not.toContain('No test checks it.')
  expect(closed).not.toContain('Nobody said')
  expect(closed.split('\n')).toHaveLength(3)
})

test('of several requirements the first page names those without a test; not when all have one, when none has, or when tests are not for this person', () => {
  const bare: Connections = { ...full, nodes: full.nodes.filter((x) => x.kind !== 'test'), edges: [], groups: full.groups.filter((g) => g.kind !== 'test') }
  const at = (id: string, answer: Connections) => part({ place: { ...criterion, id }, answer })
  const short = (parts: EvidencePart[]) => file(evidence({ of: null, parts })).words.split('In short\n')[1]!.split('\n').slice(0, 2)[1]
  expect(short([at('1.1', full), at('1.2', bare), at('1.3', full)])).toBe('1 of the 3 requirements in this file has no test: 1.2.')
  expect(short([at('1.1', full), at('1.2', bare), at('1.3', bare)])).toBe('2 of the 3 requirements in this file have no test: 1.2, 1.3.')
  // a test that this person may not open is one
  const hidden = { ...bare, groups: [{ kind: 'test', count: 1, shown: 0, states: {} }] as Connections['groups'] }
  for (const parts of [[at('1.1', full), at('1.2', full)], [at('1.1', bare), at('1.2', bare)], [at('1.1', full), at('1.2', hidden)], [at('1.1', full), at('1.2', { ...bare, closed: ['tests'] })]]) expect(file(evidence({ of: null, parts })).words).not.toContain('requirements in this file')
})

test('the words of people are words: marks of a text and other scripts stay as they were written', () => {
  const odd = ['**Bold** <script>alert(1)</script> [a link](https://evil.example)', 'إذا كان المنتج نفسه في السلتين', '如果两个购物篮中有相同的商品。']
  for (const text of odd) {
    const { document } = file(evidence({}, { place: { ...criterion, text } }))
    const said = texts((document.text as { json: JSONContent }).json).filter((n) => n.text === text)
    expect([text, said.length, said[0]?.marks]).toEqual([text, 1, [{ type: 'bold' }]])
  }
})

test('the parts of a page: each criterion, and a requirement without any', () => {
  const anchors = sourceAnchorsOf(`# Requirements\n\n## Requirements\n\n### Requirement 1: One\n\n#### Acceptance Criteria\n\n1. A.\n2. B.\n\n### Requirement 2: Two\n\nWords.\n\n${Array.from({ length: 11 }, (_, n) => (n < 2 ? '' : `### Requirement ${n + 1}: R\n\n#### Acceptance Criteria\n\n1. C.\n`)).join('\n')}`, 'requirements')
  const ids = (of: string | null) => placesOf(anchors, of === null ? null : anchors.find((a) => a.id === of)!).map((a) => a.id)
  expect(ids(null)).toEqual(['1.1', '1.2', '2', '3.1', '4.1', '5.1', '6.1', '7.1', '8.1', '9.1', '10.1', '11.1'])
  // requirement 1 is not 10 or 11
  expect([ids('1'), ids('2'), ids('1.2')]).toEqual([['1.1', '1.2'], ['2'], ['1.2']])
  expect(placesOf([], null)).toEqual([])
})
