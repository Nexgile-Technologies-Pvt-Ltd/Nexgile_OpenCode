/** DFT-3: the words of a difference without drawing them: the marks, the chips, the answers and their rights, and the order of those that wait. */
import { describe, expect, test } from 'bun:test'
import type { DifferencePlace } from '@nexgile/platform-client'
import { answersOf, differingSides, goneThrough, groupsOf, opinionSide, placeWords, rightOf, shownOf, sideName, sidesOf, turnOf } from '../model'
import { handedOn } from '../queue'
import { readPlace } from '../PlaceSheet'
import { sideValues } from '../side-words'
import { ALL, code, design, difference, EDDIE, NOTHING, OLIVIA, requirement } from './fixtures'

const positions = (groups: DifferencePlace[][]) => groups.map((g) => g.map((p) => p.position))
const chips = (places: DifferencePlace[]) => sidesOf({ places }).map((s) => s.chips.map((c) => c.key.replace('specs.differences.chip.', '')))
const alone = (places: DifferencePlace[]) => sidesOf({ places }).map((s) => s.isAlone)
const marked = (places: DifferencePlace[]) => sidesOf({ places }).map((s) => s.marks.map((m) => s.place.says!.slice(m.from, m.to)))

describe('three sides', () => {
  test('the code differs from both: it is alone, the design follows, and each side has its words marked', () => {
    const places = [requirement({ agreed: { by: OLIVIA, at: '2026-12-04T10:00:00.000Z', others: 0 } }), design(), code()]
    expect(chips(places)).toEqual([['agreedBy'], ['follows'], ['fromBoth']])
    expect(alone(places)).toEqual([false, false, true])
    expect(marked(places)).toEqual([['90 days'], ['90 days'], ['60']])
    expect(answersOf({ places, may: ALL }).map((a) => [a.answer, a.right, a.lead.kind, a.wrong.map((p) => p.kind)])).toEqual([
      ['code_wrong', 1, 'requirement', ['code']],
      ['text_wrong', 3, 'code', ['requirement', 'design']],
    ])
  })

  test('once both sides say the same none stands out: no orange, no marked words; who agreed is still there', () => {
    const places = [requirement({ agreed: { by: OLIVIA, at: '2026-12-04T10:00:00.000Z', others: 0 } }), design(), code({ value: '90 days', says: 'const KEEP_DAYS = 90' })]
    const ended = { why: 'agree', at: '2026-12-05T10:00:00.000Z', commit: null, commitUrl: null, document: null, revision: null, sameAs: null } as const
    expect(sidesOf({ places, ended }).map((s) => [s.isAlone, s.chips.map((c) => c.key), s.marks])).toEqual([[false, ['specs.differences.chip.agreedBy'], []], [false, [], []], [false, [], []]])
    // one that is the same as another, or whose pull request was not merged, differs still
    expect(sidesOf({ places: [requirement(), design(), code()], ended: { ...ended, why: 'not_merged' } }).map((s) => s.isAlone)).toEqual([false, false, true])
  })

  test('the design is the odd one, or the requirement: then that one is orange, and the other two are one answer', () => {
    const oddDesign = [requirement(), design({ value: '30 days', says: 'It removes baskets after 30 days.' }), code({ value: '90 days', says: 'const KEEP_DAYS = 90' })]
    expect([alone(oddDesign), chips(oddDesign)]).toEqual([[false, true, false], [[], ['fromBoth'], ['follows']]])
    expect(answersOf({ places: oddDesign, may: ALL }).map((a) => [a.answer, a.right, a.wrong.map((p) => p.kind)])).toEqual([['text_wrong', 1, ['design']], ['code_wrong', 2, ['requirement', 'code']]])
    const oddRequirement = [requirement({ value: '30 days' }), design(), code({ value: '90 days' })]
    expect([alone(oddRequirement), chips(oddRequirement)]).toEqual([[true, false, false], [['fromBoth'], [], []]])
    // the two others are named by the code
    expect(answersOf({ places: oddRequirement, may: ALL }).map((a) => a.lead.kind)).toEqual(['requirement', 'code'])
  })

  test('all three say something else: none stands alone, and there are three answers', () => {
    const places = [requirement(), design({ value: '30 days' }), code()]
    expect([alone(places), chips(places)]).toEqual([[false, false, false], [['fromBoth'], ['fromBoth'], ['fromBoth']]])
    expect(answersOf({ places, may: ALL }).map((a) => [a.answer, a.right, a.wrong.map((p) => p.position)])).toEqual([['code_wrong', 1, [2, 3]], ['code_wrong', 2, [1, 3]], ['text_wrong', 3, [1, 2]]])
    expect(differingSides({ places }).map((p) => p.kind)).toEqual(['requirement', 'design', 'code'])
  })

  test('three things said, one of them twice: only the two that stand alone differ from all the others', () => {
    const places = [
      requirement({ value: 'more than 28 days late' }),
      design({ says: 'The second letter goes out more than 28 days late.', value: 'two letters from more than 28 days late' }),
      design({ position: 3, says: 'The list says 30 days.', value: '30 days' }),
      code({ position: 4, value: 'more than 35 days late' }),
    ]
    expect(positions(groupsOf(places))).toEqual([[1, 2], [3], [4]])
    expect([alone(places), chips(places)]).toEqual([[false, false, false, false], [[], ['follows'], ['fromAll'], ['fromAll']]])
    // without the third, the design that counts the letters too is right as it is
    const two = places.filter((p) => p.position !== 3)
    expect([alone(two), chips(two)]).toEqual([[false, false, true], [[], ['follows'], ['fromBoth']]])
    expect(answersOf({ places: two, may: ALL }).map((a) => [a.answer, a.wrong.map((p) => p.position)])).toEqual([['code_wrong', [4]], ['text_wrong', [1, 2]]])
  })

  test('the design says nothing about it: it is there, and no answer', () => {
    const places = [requirement(), design({ says: null, value: null }), code()]
    expect([alone(places), chips(places)]).toEqual([[false, false, true], [[], [], ['from.requirement']]])
    expect(answersOf({ places, may: ALL }).map((a) => [a.right, a.wrong.map((p) => p.kind)])).toEqual([[1, ['code']], [3, ['requirement']]])
  })

  test('five sides of which four agree, one of them in more words: only the code differs from all the others', () => {
    const places = [
      requirement({ value: 'more than 28 days late' }),
      requirement({ position: 2, value: 'from the 29th day on' }),
      design({ position: 3, says: 'The member gets two letters from more than 28 days late.', value: 'two letters from more than 28 days late' }),
      design({ position: 4, value: '28 days' }),
      code({ position: 5, value: '35 days' }),
    ]
    expect(positions(groupsOf(places))).toEqual([[1, 2, 3, 4], [5]])
    expect(alone(places)).toEqual([false, false, false, false, true])
    expect(chips(places)).toEqual([[], ['follows'], ['follows'], ['follows'], ['fromAll']])
    // the design that says more is marked where the sides differ, and not in how many letters there are
    expect(sidesOf({ places })[2]!.marks.map((m) => places[2]!.says!.slice(m.from, m.to))).toEqual(['28 days'])
    expect(answersOf({ places, may: ALL }).map((a) => [a.answer, a.right, a.wrong.map((p) => p.position)])).toEqual([['code_wrong', 1, [5]], ['text_wrong', 5, [1, 2, 3, 4]]])
  })

  test('two ways to say one limit are one side: more than 60 days late, and from the 61st day; the code alone differs', () => {
    const places = [
      requirement({ says: 'A contract is lapsed when it is more than 60 days late.', value: 'More than 60 days late' }),
      requirement({ position: 2, says: 'A contract exactly 60 days late is not lapsed; lapse starts on the 61st day late.', value: 'Lapse starts on the 61st day late' }),
      design({ position: 3, says: 'It lapses more than 60 days late.', value: 'More than 60 days late' }),
      code({ position: 4, says: 'IF WS-DAYS-LATE > 45 AND POL-REMINDERS >= 2', value: 'More than 45 days late (lapse starts on the 46th day late)' }),
    ]
    expect(positions(groupsOf(places))).toEqual([[1, 2, 3], [4]])
    expect([alone(places), chips(places)]).toEqual([[false, false, false, true], [[], ['follows'], ['follows'], ['fromAll']]])
    expect(answersOf({ places, may: ALL }).map((a) => [a.answer, a.right, a.wrong.map((p) => p.position)])).toEqual([['code_wrong', 1, [4]], ['text_wrong', 4, [1, 2, 3]]])
  })

  test('two documents whose values nobody can compare are one side against the code', () => {
    const places = [requirement({ value: null, says: 'Old baskets go.' }), design({ value: null, says: 'The job removes what is old.' }), code()]
    expect(positions(groupsOf(places))).toEqual([[1, 2], [3]])
    expect(chips(places)).toEqual([[], [], ['fromBoth']])
  })
})

describe('two sides', () => {
  test('a requirement and the code', () => {
    const places = [requirement(), code()]
    expect([alone(places), chips(places)]).toEqual([[false, true], [[], ['from.requirement']]])
    expect(answersOf({ places, may: ALL }).map((a) => a.answer)).toEqual(['code_wrong', 'text_wrong'])
  })

  test('two documents: none is orange, and each answer changes the other', () => {
    const places = [requirement(), design({ value: '30 days', says: 'It removes baskets after 30 days.' })]
    expect([alone(places), chips(places)]).toEqual([[false, false], [[], []]])
    expect(answersOf({ places, may: ALL }).map((a) => [a.answer, a.right, a.wrong.map((p) => p.position)])).toEqual([['text_wrong', 1, [2]], ['text_wrong', 2, [1]]])
  })

  test('a document that says nothing is the other side when there is no third one', () => {
    const places = [requirement({ says: 'The shop SHALL export a basket.', value: null }), design({ says: null, value: null })]
    expect(alone(places)).toEqual([false, false])
    expect(answersOf({ places, may: ALL }).map((a) => [a.answer, a.right, a.lead.says])).toEqual([['text_wrong', 1, 'The shop SHALL export a basket.'], ['text_wrong', 2, null]])
  })

  test('the same values that a check found to differ in another way are still two sides', () => {
    expect(positions(groupsOf([requirement(), code({ value: '90 days' })]))).toEqual([[1], [3]])
    expect(positions(groupsOf([requirement(), design(), code({ value: '90 days' })]))).toEqual([[1, 2], [3]])
    expect(positions(groupsOf([requirement(), requirement({ position: 2 })]))).toEqual([[1], [2]])
  })

  test('two requirements of two documents are told apart by their place', () => {
    const other = requirement({ position: 2, value: '30 days', anchor: '4.1', document: { ...requirement().document!, id: '00000000-0000-4000-8000-000000000130', specTitle: 'Gift list' } })
    const d = { places: [requirement(), other] }
    expect(d.places.map((p) => sideName(d, p))).toEqual([
      { key: 'specs.differences.sideAt.requirement', values: { place: 'Saved basket, 2.2' } },
      { key: 'specs.differences.sideAt.requirement', values: { place: 'Gift list, 4.1' } },
    ])
    expect(sideName({ places: [requirement(), code(), code({ position: 4 })] }, code())).toEqual({ key: 'specs.differences.sideAt.code', values: { place: 'clear-baskets.ts' } })
    expect(sideName(difference(), code())).toEqual({ key: 'specs.differences.side.code' })
  })
})

describe('what is not there, or not for this reader', () => {
  test('code that they cannot open is a side with an answer, and nothing of it is said', () => {
    const hidden = code({ readable: false, says: null, value: null, code: null, since: null, by: null })
    const places = [requirement(), design(), hidden]
    expect(positions(groupsOf(places))).toEqual([[1, 2], [3]])
    expect(marked(places)[2]).toEqual([])
    expect(answersOf({ places, may: ALL }).map((a) => [a.answer, a.right])).toEqual([['code_wrong', 1], ['text_wrong', 3]])
  })

  test('a document outside their parts cannot be named as right', () => {
    const places = [requirement(), design({ position: null, readable: false, says: null, value: null, document: null }), code()]
    expect(answersOf({ places, may: ALL }).map((a) => a.right)).toEqual([1, 3])
  })

  test('a place that is gone is no side any more; with one side left nobody has an answer', () => {
    const gone = [requirement(), design({ gone: true }), code()]
    expect(chips(gone)).toEqual([[], ['gone'], ['from.requirement']])
    expect(answersOf({ places: gone, may: ALL })[1]!.wrong.map((p) => p.kind)).toEqual(['requirement'])
    const left = [requirement(), code({ gone: true })]
    expect(answersOf({ places: left, may: ALL })).toEqual([])
    expect(differingSides({ places: left })).toHaveLength(1)
    expect(marked(left)[1]).toEqual([])
  })
})

test('the rights: who may only change documents gives only that answer, and a viewer none', () => {
  const may = (o: Partial<typeof ALL>) => answersOf(difference({ may: { ...NOTHING, ...o } })).map((a) => a.isAllowed)
  expect([may({ textWrong: true }), may({ codeWrong: true }), may({})]).toEqual([[false, true], [true, false], [false, false]])
})

test('who agreed, with how many others; a name that is gone', () => {
  const at = '2026-12-04T10:00:00.000Z'
  const of = (agreed: DifferencePlace['agreed']) => sidesOf({ places: [requirement({ agreed }), code()] })[0]!.chips
  expect(of({ by: OLIVIA, at, others: 2 })).toEqual([{ key: 'specs.differences.chip.agreedByMore', values: { name: 'Olivia Owner', count: 2 }, tone: 'good' }])
  expect(of({ by: { userId: null, name: null }, at, others: 0 })).toEqual([{ key: 'specs.differences.chip.agreed', tone: 'good' }])
})

test('the side that a person said is right, also of an answer that names none', () => {
  const decided = (state: 'code_wrong' | 'text_wrong' | 'not_a_difference', right: number | null) => rightOf(difference({ state, decision: { by: EDDIE, at: '2026-12-21T10:00:00.000Z', reason: null, right } }))?.kind ?? null
  expect([decided('code_wrong', 2), decided('code_wrong', null), decided('text_wrong', null), decided('text_wrong', 1), decided('not_a_difference', null)]).toEqual(['design', 'requirement', 'code', 'requirement', null])
  expect(rightOf(difference())).toBeNull()
})

test('what the agent thinks names a side, and between documents or when it cannot tell none', () => {
  const of = (side: 'code' | 'text' | 'unsure', places = difference().places) => opinionSide({ places, opinion: { side, reason: null } })?.kind ?? null
  expect([of('text'), of('code'), of('unsure'), of('text', [design(), code()]), of('text', [requirement(), design()])]).toEqual(['requirement', 'code', null, 'design', null])
  expect(opinionSide({ places: [], opinion: null })).toBeNull()
})

describe('what a card has room for', () => {
  const shown = (p: DifferencePlace) => {
    const { marks } = sidesOf({ places: [p.kind === 'code' ? requirement() : code(), p] })[1]!
    const s = shownOf(p, marks)
    return { ...s, marked: s.marks.map((m) => s.says.slice(m.from, m.to)) }
  }

  test('one line, one sentence: all of it', () => {
    expect(shown(code())).toMatchObject({ says: 'const KEEP_DAYS = 60', isCutBefore: false, isCutAfter: false, marked: ['60'] })
    expect(shown(requirement())).toMatchObject({ says: requirement().says!, isCutBefore: false, isCutAfter: false, marked: ['90 days'] })
  })

  test('twenty lines: six of them, with the one that differs', () => {
    const lines = Array.from({ length: 20 }, (_, i) => (i === 12 ? 'const KEEP_DAYS = 60' : `// line ${i}`))
    expect(shown(code({ says: lines.join('\n') }))).toMatchObject({ says: lines.slice(10, 16).join('\n'), isCutBefore: true, isCutAfter: true, marked: ['60'] })
    const last = [...lines.slice(0, 12), ...lines.slice(13), 'const KEEP_DAYS = 60']
    expect(shown(code({ says: last.join('\n') }))).toMatchObject({ says: last.slice(14).join('\n'), isCutAfter: false, marked: ['60'] })
  })

  test('a text of a thousand characters: whole words around the one that differs', () => {
    const long = `${'The shop keeps what people put there. '.repeat(18)}After 90 days it is emptied. ${'Nobody is told about it at that time. '.repeat(12)}`.trim()
    const s = shown(requirement({ says: long }))
    expect(s.marked).toEqual(['90 days'])
    expect(s.says.length).toBeLessThanOrEqual(330)
    expect([s.isCutBefore, s.isCutAfter]).toEqual([true, true])
    expect(long).toContain(` ${s.says} `)
    // a language without spaces, and one very long word
    for (const one of ['购物车在九十天后清空。'.repeat(60), 'x'.repeat(1000)]) expect(shown(requirement({ says: one, value: null })).says.length).toBeLessThanOrEqual(330)
  })
})

test('the place in words: the spec, and the criterion or the heading', () => {
  expect([placeWords(requirement()), placeWords(design()), placeWords(requirement({ anchor: null })), placeWords(code())]).toEqual(['Saved basket, 2.2', 'Checkout service, Clearing job', 'Saved basket', ''])
  expect(placeWords(design({ document: { ...design().document!, specTitle: null, title: 'Payments' } }))).toBe('Payments, Clearing job')
})

describe('one after the other', () => {
  test('"1 of 3" stays while they are answered; what came meanwhile is behind them', () => {
    let queue = goneThrough([], [12, 15, 9])
    expect(turnOf(queue, 12)).toEqual({ at: 1, of: 3, before: null, after: 15 })
    queue = goneThrough(queue, [15, 9])
    expect(turnOf(queue, 15)).toEqual({ at: 2, of: 3, before: 12, after: 9 })
    queue = goneThrough(queue, [9, 21])
    expect(turnOf(queue, 9)).toEqual({ at: 3, of: 4, before: 15, after: 21 })
    expect(turnOf(queue, 21)).toEqual({ at: 4, of: 4, before: 9, after: null })
  })

  test('one that is not among them leads to the first; none waits', () => {
    expect(turnOf([15, 9], 12)).toEqual({ at: null, of: 2, before: null, after: 15 })
    expect(turnOf([], 12)).toEqual({ at: null, of: 0, before: null, after: null })
  })

  test('the list of the page before is read only when it is one', () => {
    for (const of of ['mine', 'all', 'these']) expect(handedOn({ differences: { of, numbers: [1, 2] } }) as unknown).toEqual({ of, numbers: [1, 2] })
    for (const state of [null, undefined, {}, 'x', { differences: [1] }, { differences: { of: 'some', numbers: [1] } }, { differences: { of: 'all', numbers: [0] } }, { differences: { of: 'all', numbers: ['1'] } }, { differences: { of: 'all', numbers: Array(1001).fill(1) } }]) expect(handedOn(state)).toBeNull()
  })
})

test('the address of a place', () => {
  expect(readPlace('12/3')).toEqual({ number: 12, position: 3 })
  for (const id of ['', '12', '12/0', '0/1', '12/10', '12/3/1', 'a/1', '1234567890/1']) expect(readPlace(id)).toBeNull()
})

describe('the two sides in a few words, for the line under the map', () => {
  const words = (key: string, values?: Record<string, unknown>) => (key.endsWith('answers.value') ? `${values!.side}=${values!.value}` : key.replace(/^specs\.differences\./, ''))
  test('one for each side that is right for somebody: what agrees is said once', () => {
    expect(sideValues(difference({ places: [requirement(), design(), code()], may: NOTHING }), words)).toEqual(['Side.requirement=90 days', 'Side.code=60 days'])
  })
  test('nothing when a side has no short value, may not be read, or is gone: half of it would mislead', () => {
    expect(sideValues(difference({ places: [design(), code({ value: null })] }), words)).toEqual([])
    expect(sideValues(difference({ places: [design({ gone: true }), code()] }), words)).toEqual([])
    expect(sideValues(difference({ places: [code()] }), words)).toEqual([])
  })
})
