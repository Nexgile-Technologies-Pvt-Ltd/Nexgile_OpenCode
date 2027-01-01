/** The file of evidence as a document (LNK-4): its parts, its number and what it says of a source that is not for its maker. */
import { describe, expect, test } from 'bun:test'
import type { JSONContent } from '@tiptap/core'
import type { CodeToday, ConnectionNode, Connections, OldSpecDifference, OldSpecsOfRule, RequirementSource } from '@nexgile/platform-client'
import { sourceAnchorsOf, type SourceAnchor } from '@nexgile/spec-model'
import { translator } from '../../../doc-files/words.ts'
import { checkNumber, evidenceFile } from '../document.ts'
import type { DecidedDifference, DecidedPoint, OtherSide } from '../decided.ts'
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
type Changed = NonNullable<OtherSide['changed']>
const part = (more: Partial<EvidencePart> = {}): EvidencePart => ({ place: criterion, parent: null, answer: full, sources: [source()], agreed: [{ by: 'Olivia Owner', at: new Date('2026-12-21T09:00:00Z'), revision: 14, isOld: false, step: null }], handbook: null, readText: null, stillSay: [], points: [], asked: [], differences: [], today: [], ...more })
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
  accepted: new Map(),
  added: new Map(),
  held: new Map(),
  answered: new Map(),
  design: null,
  documents: new Map([[DESIGN, { ...page, id: DESIGN, kind: 'design', revision: 4, sha256: 'b'.repeat(64), spec: { id: DESIGN, title: 'Checkout service' } }]]),
  tests: new Map([[TEST, { version: 3, isDraft: false, last: { result: 'pass', at: new Date('2026-12-28T05:00:00Z'), version: 3, by: 'Eddie Editor', isByAgent: false, run: 'Release 4' } }]]),
  commits: new Map([[PULL, COMMIT]]),
  madeBy: 'Eddie Editor',
  madeAt: new Date('2026-12-28T06:30:00Z'),
  ...more,
})
const file = (of: Evidence, timeZone = 'UTC', code?: 'place' | 'lines') => evidenceFile(of, 'a4', { t: translator(), timeZone, code })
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

test('lines of code are a source by their file, their lines and their commit; the lines themselves only when whoever makes it says so', () => {
  const code = source({ kind: 'code', name: 'src/cart.ts:16-24', fileId: null, fileVersion: null, quote: null, code: { path: 'src/cart.ts', lineFrom: 16, lineTo: 24, commit: COMMIT, text: 'return Math.max(a, b)' } as RequirementSource['code'] })
  const { words } = file(evidence({}, { sources: [code] }))
  expect(words).toMatch(/src\/cart\.ts:16-24\n: the code as it was at commit 9f2c3a7be1d0/)
  expect(words).not.toContain('Math.max')
  // and the file says that it leaves them out, once, at its end
  expect(words.split('The lines themselves are not in this file.')).toHaveLength(2)
  const two = { ...code, code: { ...code.code!, text: 'const most = 3\n\n  return Math.max(a, b)\n' } }
  const written = file(evidence({}, { sources: [two] }), 'UTC', 'lines')
  expect(written.words).toContain('const most = 3\n \n  return Math.max(a, b)')
  expect(written.words).not.toContain('The lines themselves are not in this file.')
  expect(written.number).not.toBe(file(evidence({}, { sources: [two] })).number)
  // lines that nobody compared yet have no text, and one that may not be opened has none for its maker
  expect(file(evidence({}, { sources: [{ ...code, code: { ...code.code!, text: null } }] }), 'UTC', 'lines').words).not.toContain('Math.max')
  expect(file(evidence({}, { sources: [{ ...two, readable: false }] }), 'UTC', 'lines').words).not.toContain('Math.max')
  expect(file(evidence()).words).not.toContain('Not in it')
})

describe('a rule that a meeting changed (QAL-2)', () => {
  const NOW = 'A contract more than 21 days late gets a first reminder letter.'
  const WAS = 'A contract more than 14 days late gets a first reminder letter.'
  const rule: SourceAnchor = { id: 'REQ-PRL-002', kind: 'requirement', text: NOW, line: 9, endLine: 9 }
  const at = `requirement:${DOC}/REQ-PRL-002`
  const answer: Connections = {
    ...full,
    of: at,
    nodes: [node(at, { key: 'REQ-PRL-002', title: NOW }), node(`knowledge:${FILE}`, { title: 'Reminders, 27 December' }), node('code:1', { title: 'PRMDUE02.cbl', state: 'earlier', place: { path: 'cobol/PRMDUE02.cbl' }, fact: { code: 'lines', from: 64, to: 67 } })],
    edges: [{ from: at, to: `knowledge:${FILE}`, meaning: 'decided_in' }, { from: at, to: 'code:1', meaning: 'built_by' }] as Connections['edges'],
    groups: [],
  }
  const meeting = source({ anchor: 'REQ-PRL-002', name: 'Reminders, 27 December' })
  const feature: EvidenceDocument = { ...page, kind: 'feature', title: 'Premium reminders', spec: null }
  const accepted = (words: string) => new Map([['s1', { by: 'Olivia Owner', at: new Date('2026-12-29T09:00:00Z'), words }]])
  const of = (more: Partial<Evidence> = {}, one: Partial<EvidencePart> = {}) => evidence({ page: feature, name: 'Premium reminders', of: rule, whole: answer, accepted: accepted('21'), ...more }, { place: rule, answer, sources: [meeting], agreed: [], ...one })

  test('who accepted the decision agreed to it, by name, day and source: "Nobody yet" would hide that', () => {
    const { words } = file(of())
    expect(words).toContain('Who agreed\nOlivia Owner accepted it into the text on 29 December 2026, from “Reminders, 27 December”')
    expect(words).not.toContain('Nobody yet')
    expect(lacks(words)).not.toContain('Nobody agreed')
  })
  test('beside somebody who said that the rule is right; and that the text was changed after both', () => {
    const adam = { by: 'Adam Admin', at: new Date('2026-12-30T09:00:00Z'), revision: null, isOld: false, step: null }
    expect(file(of({}, { agreed: [adam] })).words).toContain('Adam Admin, on 30 December 2026\nOlivia Owner accepted it into the text')
    const old = file(of({ accepted: accepted('28') }, { agreed: [{ ...adam, isOld: true }] })).words
    expect(old.split('The text was changed after that.')).toHaveLength(3)
    expect(lacks(old)).toContain('The text was changed after it was agreed to.')
    // one of the two is of the words of now
    expect(lacks(file(of({}, { agreed: [{ ...adam, isOld: true }] })).words)).not.toContain('agreed to')
  })
  test('the whole rule in the suggestion is this rule too; without words, and in a spec, nothing is said of it', () => {
    expect(file(of({ accepted: accepted(`- **REQ-PRL-002**: ${NOW}\n- **REQ-PRL-003**: Another.`) })).words).not.toContain('The text was changed after that.')
    expect(file(of({ accepted: accepted(' ') })).words).toContain('Nobody yet')
    // the approvals of a spec's phase are what counts there
    expect(file(evidence({ accepted: accepted('higher') }, { agreed: [] })).words).toContain('Nobody yet')
  })
  test('two sources of one suggestion are one line', () => {
    const both = new Map([...accepted('21'), ['s2', accepted('21').get('s1')!]])
    expect(file(of({ accepted: both }, { sources: [meeting, { ...meeting, id: 's2' }] })).words.split('accepted it into the text')).toHaveLength(2)
  })
  test('what the text said when the code was read, that the code may still do it, and what else still says it', () => {
    const { words } = file(of({}, { readText: WAS, stillSay: [{ was: '14 days', places: ['REQ-PRL-011', 'Premium reminders inside'] }] }))
    expect(words).toContain(`When the code was read, the text said: “${WAS}”`)
    expect(lacks(words)).toContain('The lines of PRMDUE02.cbl were read when the text said something else. Nobody has said since that they do what it says now, so the running code may still do what it said before.')
    expect(lacks(words)).toContain('These still say “14 days”: REQ-PRL-011, Premium reminders inside.')
    expect(lacks(file(of({}, { readText: WAS, stillSay: [{ was: '14 days', places: ['REQ-PRL-011'] }] })).words)).toContain('REQ-PRL-011 still says “14 days”.')
    // nothing is known of what it said: as before
    expect(lacks(file(of()).words)).toContain('were named for an earlier wording')
  })
  test('what somebody else said right after the quoted words: with it the decision of a meeting is one of two people', () => {
    const answered = (words: string) => file(of({ answered: new Map([['s1', { speaker: 'Mia', second: 59, words }]]) })).words
    expect(answered('Agreed. And the second one stays as it is?')).toContain('Right after it Mia, 0:59 into the recording: “Agreed. And the second one stays as it is?”')
    const long = answered(`Agreed. ${'And so on. '.repeat(60)}`)
    expect([/And( so)?( on\.)?…”/.test(long), long.split('And so on.').length < 32]).toEqual([true, true])
  })
  test('the day of the meeting, where a calendar said it', () => {
    expect(file(of({ held: new Map([['s1', new Date('2026-12-27T09:00:00Z')]]), added: new Map([['s1', new Date('2026-12-29T07:00:00Z')]]) })).words).toContain(': Knowledge, version 2, the meeting of 27 December 2026, added on 29 December 2026')
  })
  test('a test that nobody took over is a draft, run or not', () => {
    const proved: Connections = { ...answer, nodes: [...answer.nodes, node(`test:${TEST}`, { key: 'TC-1', title: 'On day 22', state: 'not_run' })] }
    const words = file(of({ tests: new Map([[TEST, { version: 1, isDraft: true, last: null }]]) }, { answer: proved })).words
    expect(words).toContain('TC-1 On day 22\nA draft: nobody has taken it over yet\nNever run (version 1 of the test)')
    expect(lacks(words)).toContain('TC-1 is a draft that nobody has taken over yet, and was never run.')
    expect(lacks(words)).not.toContain('TC-1 was never run.')
    const run = file(of({ tests: new Map([[TEST, { version: 1, isDraft: true, last: { result: 'pass', at: new Date('2026-12-28T05:00:00Z'), version: 1, by: null, isByAgent: true, run: 'Release 4' } }]]) }, { answer: proved })).words
    expect(run).toContain('A draft: nobody has taken it over yet\nPassed on 28 December 2026')
  })
  test('the day a recording was added, because its name often has no year', () => {
    expect(file(of({ added: new Map([['s1', new Date('2026-12-29T07:00:00Z')]]) })).words).toContain('Reminders, 27 December\n: Knowledge, version 2, added on 29 December 2026')
  })
  test('the design of the feature stands there when no design names the rule', () => {
    expect(file(of()).words).toContain('Design\nNo design names it\n')
    const design = { ...feature, id: DESIGN, kind: 'system_design', title: 'Premium reminders inside', revision: 3 }
    expect(file(of({ design })).words).toContain('No design names it by its number. The design of the feature is Premium reminders inside, revision 3')
    expect(file(evidence({ design })).words).not.toContain('by its number')
  })
  test('an open point that is a source and not decided is missing', () => {
    const point = (state: string) => lacks(file(of({}, { sources: [source({ kind: 'open_point', name: 'OP-14 After how many days?', fileId: null, fileVersion: null, quote: null, point: { number: 14, kind: 'contradiction', state } as RequirementSource['point'] })] })).words)
    for (const state of ['open', 'proposed']) expect(point(state)).toContain('The question “OP-14 After how many days?” is not decided yet.')
    for (const state of ['decided', 'confirmed', 'dismissed']) expect(point(state)).not.toContain('is not decided yet')
  })
})

describe('what was decided where the code says something else (QAL-2)', () => {
  const RIGHT = 'A contract is lapsed when it is more than 60 days late.'
  const rule: SourceAnchor = { id: 'REQ-PRL-005', kind: 'requirement', text: RIGHT, line: 9, endLine: 9 }
  const at = `requirement:${DOC}/REQ-PRL-005`
  const bare: Connections = { ...full, of: at, nodes: [node(at, { key: 'REQ-PRL-005', title: RIGHT }), node('work_item:9', { key: 'PA-2', title: 'The code says 45', state: 'backlog' })], edges: [], groups: [] }
  const feature: EvidenceDocument = { ...page, kind: 'feature', title: 'Premium reminders', spec: null }
  const lines = { name: 'cobol/PRMDUE02.cbl:75', url: 'https://git.example/PRMDUE02.cbl#L75', commit: '8feb285b7c2ed478', says: 'More than 45 days late', changed: null }
  const decided = { by: 'Olivia Owner', at: new Date('2026-12-29T06:44:00Z'), reason: 'The law says 60.', answer: 'code_wrong' as const, right: null }
  const difference = (more: Partial<DecidedDifference> = {}): DecidedDifference => ({ question: 'After how many days late is a contract lapsed?', decision: decided, isRight: 'now', others: [lines], work: { key: 'PA-2', title: 'The code says 45', kind: 'work_item', status: 'backlog', isDone: false }, settledAt: null, ...more })
  const of = (differences: DecidedDifference[], one: Partial<EvidencePart> = {}, more: Partial<Evidence> = {}) => file(evidence({ page: feature, name: 'Premium reminders', of: rule, whole: bare, ...more }, { place: rule, answer: bare, sources: [], agreed: [], differences, ...one })).words
  const row = (words: string) => words.split('What was decided\n')[1]?.split('\nDesign\n')[0]

  test('nothing was found: no such row', () => expect(of([])).not.toContain('What was decided'))
  test('the code is wrong: who, when, why, what the code says, the bug; on the first page, and as what is missing', () => {
    const words = of([difference()])
    expect(row(words)).toBe(
      'After how many days late is a contract lapsed?\nDecided by Olivia Owner on 29 December 2026: the code is wrong, and is to be changed.\nWhy: The law says 60.\ncobol/PRMDUE02.cbl:75\n, commit 8feb285b7c2e: More than 45 days late\nPA-2 The code says 45\n: Backlog',
    )
    expect(words.split('What is asked')[0]).toContain('It was decided that this text is right and the code is wrong. The code was not changed yet.')
    // who says that the text is right agrees to it
    expect(words).toContain('Who agreed\nOlivia Owner decided on 29 December 2026 that this text is right')
    expect(lacks(words)).not.toContain('Nobody agreed')
    expect(lacks(words)).toContain('The code still does something else than this text says, until PA-2 is done.')
    expect(lacks(words)).not.toContain('PA-2 is not done yet.')
  })
  test('the text was changed after that: it is no word for the text of now', () => {
    const words = of([difference({ isRight: 'before' })])
    expect(words).toContain('that this text is right\nThe text was changed after that.')
    expect(lacks(words)).toContain('The text was changed after it was agreed to.')
  })
  test('without a bug it says that too', () => expect(lacks(of([difference({ work: null })]))).toContain('The code still does something else than this text says.'))
  test('of several requirements the first page names which', () => {
    const parts = [part({ differences: [difference()] }), part({ place: { ...criterion, id: '1.4' } })]
    expect(file(evidence({ of: null, parts })).words).toContain('and the code was not changed yet: 1.3.')
  })
  test('put right since then: the day, and nothing is missing any more', () => {
    const words = of([difference({ work: { ...difference().work!, status: 'done', isDone: true }, others: [], settledAt: new Date('2026-12-30T08:00:00Z') })])
    expect(row(words)).toEndWith('PA-2 The code says 45\n: Done\nThey say the same since 30 December 2026.')
    expect(lacks(words)).not.toContain('The code still does')
    expect(words).not.toContain('The code was not changed yet.')
  })
  test('nobody decided yet: what the code says, and that it is missing', () => {
    const words = of([difference({ decision: null, isRight: null, work: null })])
    expect(row(words)).toBe('After how many days late is a contract lapsed?\ncobol/PRMDUE02.cbl:75\n, commit 8feb285b7c2e: More than 45 days late\nNobody has decided yet which of them is right.')
    expect(lacks(words)).toContain('“cobol/PRMDUE02.cbl:75” says something else, and nobody has decided yet which of the two is right.')
    expect(words).toContain('Nobody yet')
  })
  test('the text is wrong: what is right, that this text still says the other thing, and that nobody agreed to it', () => {
    const words = of([difference({ decision: { ...decided, answer: 'text_wrong', right: lines }, isRight: null, others: [], work: null })])
    expect(row(words)).toBe('After how many days late is a contract lapsed?\nDecided by Olivia Owner on 29 December 2026: this text is wrong, and is to be changed. This is right:\ncobol/PRMDUE02.cbl:75\n, commit 8feb285b7c2e: More than 45 days late\nWhy: The law says 60.')
    expect(lacks(words)).toContain('This text still says something else than “cobol/PRMDUE02.cbl:75”, which was decided to be right.')
    expect(words).toContain('Who agreed\nNobody yet')
    expect(words).not.toContain('the code is wrong')
  })
  test('it is no difference, or what was answered is not kept', () => {
    expect(row(of([difference({ decision: { ...decided, answer: 'not_a_difference', reason: null }, isRight: null, work: null })]))).toContain('Decided by Olivia Owner on 29 December 2026: the two say the same.')
    expect(row(of([difference({ decision: { ...decided, answer: 'unknown', reason: null }, isRight: null, work: null, others: [], settledAt: decided.at })]))).toBe('After how many days late is a contract lapsed?\nDecided by Olivia Owner on 29 December 2026.\nThey say the same since 29 December 2026.')
  })
  test('code that its maker may not open is there, and nothing else of it', () => {
    const words = of([difference({ decision: null, isRight: null, work: null, others: [{ name: null, url: null, commit: null, says: null, changed: null }] })])
    expect(row(words)).toContain('Something that the person who made this file may not open')
    expect(lacks(words)).toContain('Another place says something else, and nobody has decided yet which of the two is right.')
  })
  test('at an open point about the rule that no source names: the same facts, with its bug', () => {
    const point: DecidedPoint = { number: 13, title: 'How late must it be?', by: 'Olivia Owner', at: decided.at, verdict: 'fix', words: RIGHT, reason: 'The meeting said so.', bug: { key: 'BUG-1', title: 'It should be 60', kind: 'bug', status: 'unresolved', isDone: false } }
    const words = of([], { points: [point] })
    expect(row(words)).toBe('OP-13 How late must it be?\nDecided by Olivia Owner on 29 December 2026: the code is wrong, and is to be changed.\nWhy: The meeting said so.\nBUG-1 It should be 60\n: Unresolved')
    expect(lacks(words)).toContain('until BUG-1 is done.')
    expect(words).toContain('decided on 29 December 2026 that this text is right')
    expect(words).toContain('The code was not changed yet.')
    // the same person at the same day, twice: one line
    expect(of([difference()], { points: [point] }).split('that this text is right\n')).toHaveLength(2)
    const later = of([], { points: [{ ...point, words: 'Something else.' }] })
    expect(later).toContain('that this text is right\nThe text was changed after that.')
    const done = of([], { points: [{ ...point, bug: { ...point.bug!, status: 'resolved', isDone: true } }] })
    expect([lacks(done).includes('BUG-1'), done.includes('The code was not changed yet.')]).toEqual([false, false])
  })
  describe('what the code does today', () => {
    const wrong: CodeToday = { why: 'code_is_wrong', does: 'more than 45 days late', right: null, differences: [4], openPoint: 13, at: '2026-12-29T06:44:00Z', work: [{ key: 'PA-2', title: 'The code says 45' }] }
    const SAID = 'The code does something else today: “more than 45 days late”. A person decided that the code is wrong (difference 4 on the page “Code and documents”, OP-13). It is to be changed with PA-2.'
    const short = (words: string) => words.split('In short\n')[1]!.split('What is asked')[0]!

    test('the first page says what it does, and not only that it is another thing', () => {
      const words = short(of([difference()], { today: [wrong] }))
      expect(words).toContain(SAID)
      expect(words).not.toContain('It was decided that this text is right')
      expect(words).not.toContain('Where the code does something else today')
    })
    test('of several requirements each by its number, below one title; one that nothing of the code of today is known for keeps its sentence', () => {
      const at = (id: string, more: Partial<EvidencePart>) => part({ place: { ...criterion, id }, ...more })
      const words = short(file(evidence({ of: null, parts: [at('1.1', { differences: [difference()], today: [wrong] }), at('1.2', {}), at('1.3', { today: [{ ...wrong, why: 'changed', does: null, differences: [], openPoint: null, work: [] }] }), at('1.4', { differences: [difference()] })] })).words)
      const [, list] = words.split('Where the code does something else today\n')
      expect(list).toStartWith(`1.1\n: ${SAID}\n1.3\n: Its lines of code were changed on 29 December 2026, and nobody has compared them with this text since.\n`)
      expect(list).toContain('and the code was not changed yet: 1.4.')
      expect(list).not.toContain('1.2')
    })
    test('words that an agent wrote again wait: that is missing as well', () => {
      const words = of([], { today: [{ ...wrong, why: 'new_words', does: null, differences: [], openPoint: null, at: null, work: [] }] })
      const said = 'This was read beside the code again, and the code does not do exactly this today. New words wait in the project, and nobody has accepted them yet.'
      expect([short(words).includes(said), lacks(words).includes(said)]).toEqual([true, true])
    })
    test('who changed the lines, when and with which words, as far as anybody knows', () => {
      const changed: Changed = { by: 'Mia Member', at: new Date('2026-12-29T05:00:00Z'), with: { commit: 'feb3bc0bed8b1234' }, url: 'https://git.example/commit/feb3bc0', words: 'Lapse earlier' }
      const said = (more: Partial<Changed> = {}) => row(of([difference({ others: [{ ...lines, changed: { ...changed, ...more } }] })]))!.split('More than 45 days late\n')[1]!.split('\nPA-2')[0]
      expect(said()).toBe('Changed by Mia Member on 29 December 2026: “Lapse earlier”, \ncommit feb3bc0bed8b')
      expect(said({ with: { pullRequest: 219 }, url: null })).toBe('Changed by Mia Member on 29 December 2026: “Lapse earlier”, \npull request 219')
      expect(said({ at: null })).toStartWith('Changed by Mia Member: “')
      expect(said({ by: null })).toStartWith('Changed on 29 December 2026: “')
      expect(row(of([difference({ others: [{ ...lines, changed: { ...changed, by: null, at: null, words: null } }] })]))).toContain('Changed with: \ncommit feb3bc0bed8b')
    })
  })
  test('a question that still waits is told from what was decided, and an open point says how it ended', () => {
    const point = (state: string) => source({ kind: 'open_point', name: 'OP-15 When does it lapse?', fileId: null, fileVersion: null, quote: null, point: { number: 15, kind: 'contradiction', state } as RequirementSource['point'] })
    const both = of([difference()], { sources: [point('open')] })
    expect(lacks(both)).toContain('The question “OP-15 When does it lapse?” is not decided yet, although another question about this text was.')
    expect(both).toContain('OP-15 When does it lapse?\n: Open point, not decided yet')
    // nothing was decided: there is only the one
    const alone = lacks(of([difference({ decision: null, isRight: null, work: null })], { sources: [point('proposed')] }))
    expect(alone).toContain('The question “OP-15 When does it lapse?” is not decided yet.')
    expect(alone).not.toContain('another question')
    const ends = { decided: 'decided', confirmed: 'confirmed', wrong: 'it turned out to be wrong', dismissed: 'closed without a decision' }
    for (const [state, said] of Object.entries(ends)) expect(of([], { sources: [point(state)] })).toContain(`OP-15 When does it lapse?\n: Settled point, ${said}`)
  })
  test('a question about the rule that its text does not name stands in the file too', () => {
    const asked = [{ id: 'p15', number: 15, title: 'Is it 60 days\nfor every product?' }]
    const ALONE = 'The question “OP-15 Is it 60 days for every product?” is not decided yet.'
    const TOO = `${ALONE.slice(0, -1)}, although another question about this text was.`
    expect(lacks(of([difference()], { asked }))).toContain(TOO)
    for (const words of [of([], { asked }), of([difference({ decision: null, isRight: null })], { asked })]) {
      expect(lacks(words)).toContain(ALONE)
      expect(lacks(words)).not.toContain('another question')
    }
    // what was decided stands at a source that says so, or at an old handbook
    const point: DecidedPoint = { number: 13, title: 'How late must it be?', by: 'Olivia Owner', at: decided.at, verdict: 'keep', words: RIGHT, reason: null, bug: null }
    const statement = source({ kind: 'statement', name: 'OP-13', refId: 'p13', fileId: null, fileVersion: null, quote: RIGHT })
    expect(lacks(of([], { asked, points: [point] }))).toContain(TOO)
    expect(lacks(of([], { asked, sources: [statement] }, { points: new Map([['p13', point]]) }))).toContain(TOO)
    expect(lacks(of([], { asked, sources: [statement] }))).not.toContain('another question')
  })
  test('lines that a push changed: what stood there and what stands there now, each with its commit', () => {
    const code = source({ kind: 'code', name: 'cobol/PRMDUE02.cbl:75-79', fileId: null, fileVersion: null, quote: null, code: { path: 'cobol/PRMDUE02.cbl', lineFrom: 75, lineTo: 79, commit: COMMIT, state: 'changed', text: 'IF DAYS > 60', now: { path: 'cobol/PRMDUE02.cbl', lineFrom: 75, lineTo: 79, commit: '8feb285b7c2ed478', text: 'IF DAYS > 45', url: 'https://git.example/now' } } as RequirementSource['code'] })
    const words = of([], { sources: [code] })
    expect(words).toContain('The lines were changed since. Now:\n \ncobol/PRMDUE02.cbl:75-79\n: the code as it was at commit 8feb285b7c2e')
    expect(words).not.toContain('DAYS >')
    const { words: whole } = file(evidence({}, { sources: [code] }), 'UTC', 'lines')
    expect(whole.indexOf('IF DAYS > 60')).toBeLessThan(whole.indexOf('Now:'))
    expect(whole.indexOf('IF DAYS > 45')).toBeGreaterThan(whole.indexOf('Now:'))
    // as they were read, or gone: nothing stands in their place
    for (const state of ['checked', 'gone']) expect(of([], { sources: [{ ...code, code: { ...code.code!, state, now: null } as RequirementSource['code'] }] })).not.toContain('changed since. Now')
  })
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
    const points = (verdict: 'keep' | 'fix' | null, reason: string | null = WHY) => ({ points: new Map([[POINT, { number: 5, title: 'What does it add?', by: 'Olivia Owner', at: new Date('2026-12-29T00:47:37Z'), verdict, words: null, reason, bug: null }]]) })
    const point = { number: 5, status: 'decided' as const, verdict: 'keep' as const }
    const words = of([differs({ state: 'decided', point, decision: decision() })], [], points('keep'), [said])
    expect(words).toContain(`Decided by Olivia Owner on 29 December 2026: the rule is right as it is.\nWhy: ${WHY}`)
    expect(words.split(WHY)).toHaveLength(2)
    expect(row(of([differs({ state: 'decided', point })], [], points('keep'), [said]))).toEndWith('It was decided at the point OP-5.')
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

test('a name in Arabic keeps its place: a number behind it does not change sides with it, and a line that begins with it runs from the left (#2509)', () => {
  const [kim, basket, sign] = ['كريم', 'سلة محفوظة', '\u200e']
  const { number, document, job } = file(evidence({ org: kim, project: { key: 'SHOP', name: basket }, name: basket, madeBy: kim }, { agreed: [{ by: kim, at: new Date('2026-12-21T09:00:00Z'), revision: 14, step: null, isOld: false }], sources: [source({ name: basket })] }))
  const { json } = document.text as { json: JSONContent }
  const blocks = (at: JSONContent): string[] => (at.content?.some((c) => c.type === 'text') ? at.content.map((c) => (c.type === 'hardBreak' ? '\n' : (c.text ?? ''))).join('').split('\n') : (at.content ?? []).flatMap(blocks))
  expect([job.head.title, ...job.head.subtitles]).toEqual([`Evidence: ${basket}${sign} 1.3`, `${sign}${basket} (SHOP), ${kim}`, `Made by ${kim} on 28 December 2026 at 06:30 (UTC)`])
  expect(blocks(json)).toEqual(expect.arrayContaining([`${sign}${kim}, on 21 December 2026, to revision 14`, `${sign}${basket}: Knowledge, version 2`, kim]))
  // the sign is no word: the number is that of the words alone
  const isOfNumber = (at: JSONContent) => at.type === 'specTableRow' && texts(at).some((c) => c.text === number)
  const bare = (at: JSONContent): JSONContent => ({ ...at, ...(at.content && { content: at.content.filter((c) => !isOfNumber(c)).map(bare) }), ...(at.text !== undefined && { text: at.text.replaceAll(sign, '') }) })
  expect(checkNumber(bare(json), [job.head.title, ...job.head.subtitles].map((line) => line.replaceAll(sign, '')))).toBe(number)
})
