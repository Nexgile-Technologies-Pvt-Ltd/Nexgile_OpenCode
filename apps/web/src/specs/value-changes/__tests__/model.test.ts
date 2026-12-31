/** SOU-3: the words of a changed value, what is ticked, and where each place leads (docs/specs/value-changes.md). */
import { describe, expect, test } from 'bun:test'
import type { ValueChangePlace } from '@nexgile/platform-client'
import { i18n } from '../../__tests__/fixtures'
import {
  AFTER_CHARS, BEFORE_CHARS, canFlag, canTick, chipOf, codeFiles, codePlaces, countWords, decidedWords, filePlaces, firstTicks, flagIds, goesOut, inOrder, isAsking, isComing, isRecent, isWaiting, otherIds, otherWriting, placeHref, placeName, RECENT_MS, ruleIs, sentenceParts,
  stateOf, textPlaces, ticksAfter, titleOf, valueChangeOf, valuePlaceOf, wayWords, withValueChange,
} from '../model'
import { AT, change, CHANGE_ID, ID, place } from './cases'

const t = i18n.t
const where = { orgSlug: 'acme-dev', projectKey: 'INV' }

describe('the address', () => {
  test('names the change and the place, and keeps the rest of the query', () => {
    expect(withValueChange('', CHANGE_ID)).toBe(`?value=${CHANGE_ID}`)
    expect(withValueChange('?tab=x&value=old&at=old', CHANGE_ID, ID(7))).toBe(`?tab=x&value=${CHANGE_ID}&at=${ID(7)}`)
    expect(withValueChange(`?tab=x&value=${CHANGE_ID}&at=${ID(7)}`, null, ID(7))).toBe('?tab=x')
    expect(withValueChange(`?value=${CHANGE_ID}`, null)).toBe('')
    expect([valueChangeOf(`?value=${CHANGE_ID}`), valuePlaceOf(`?value=${CHANGE_ID}&at=${ID(7)}`)]).toEqual([CHANGE_ID, ID(7)])
  })
  test('is nothing where it is no id', () => {
    for (const bad of ['', '?value=', '?value=1', '?value=../x', `?value=${CHANGE_ID}0`, `?value=%3Cb%3E`]) expect(valueChangeOf(bad), bad).toBeNull()
  })
})

describe('the words above the list', () => {
  test('a value, a name and a rule have their own title', () => {
    expect(titleOf(change([]), t)).toBe('5,000 euros is now 10,000 euros')
    expect(titleOf(change([], { kind: 'name', was: 'Reviewer', now: 'Approver' }), t)).toBe('Reviewer is now called Approver')
    expect(titleOf(change([], { kind: 'rule', was: 'x', now: null }), t)).toBe('A rule was taken back')
    // a name is written as it is
    expect(titleOf(change([], { kind: 'name', was: '<b>&', now: '{{was}}' }), t)).toBe('<b>& is now called {{was}}')
  })
  test('a rule that is gone, one that says something else, and something new each have their own', () => {
    const [gone, other, fresh] = [null, 'At once.', 'Each night.'].map((now) => change([], { kind: 'rule', was: 'Each night.', now }))
    expect([gone!, other!, fresh!].map(ruleIs)).toEqual(['gone', 'other', 'new'])
    expect([gone!, other!, fresh!].map((c) => titleOf(c, t))).toEqual(['A rule was taken back', 'A rule says something else now', 'Something was decided'])
    expect([gone!, other!, fresh!].map((c) => chipOf(c, t))).toEqual(['a rule is gone', 'a rule changed', 'a rule changed'])
    expect([ruleIs(change([])), chipOf(change([]), t), chipOf(change([], { kind: 'name' }), t)]).toEqual([null, 'a value changed', 'a name changed'])
  })
  test('who decided it, by the ways it can be decided', () => {
    const meeting = { fileId: ID(3), name: 'Weekly', day: '2026-12-10', second: 841 }
    expect(decidedWords(change([], { how: 'meeting', meeting }), t)).toMatch(/^Decided in the meeting of .*10.*, at 14:01\.$/)
    expect(decidedWords(change([], { how: 'meeting', meeting: { ...meeting, second: null } }), t)).toMatch(/^Decided in the meeting of .*10[^:]*\.$/)
    expect(decidedWords(change([], { how: 'meeting', meeting: { ...meeting, day: null } }), t)).toBe('Decided in Weekly, at 14:01.')
    expect(decidedWords(change([], { how: 'meeting', meeting: { ...meeting, day: null, second: null } }), t)).toBe('Decided in Weekly.')
    // who may not read the meeting hears who accepted it
    expect(decidedWords(change([], { how: 'meeting', meeting: null }), t)).toStartWith('A suggestion was accepted by Olivia Owner on ')
    expect(decidedWords(change([], { how: 'typed' }), t)).toStartWith('Changed by Olivia Owner on ')
    expect(decidedWords(change([], { how: 'flag' }), t)).toStartWith('A flag was decided by Olivia Owner on ')
    expect(decidedWords(change([], { how: 'typed', decidedBy: null }), t)).toStartWith('Changed on ')
  })
  test('how many places there are, how many mean the same, and why nobody could say it', () => {
    const [same, other, unsure] = [place(), place({ means: 'other' }), place({ means: 'unsure' })]
    expect(countWords(change([]), t)).toEqual(['The old value stands nowhere else.'])
    expect(countWords(change([], { kind: 'rule' }), t)).toEqual(['No other place says the same.'])
    // once they were changed it stands there no longer
    expect(countWords(change([same, same, other], { state: 'changed' }), t)).toEqual(['The old value stood in 3 other places.'])
    expect(countWords(change([same], { state: 'changed', kind: 'rule', now: null }), t)).toEqual(['1 other place talked about it.'])
    expect(countWords(change([same, same], { state: 'changed', kind: 'rule' }), t)).toEqual(['2 other places still said something else.'])
    expect(countWords(change([same, same, other]), t)).toEqual(['The old value stands in 3 other places.', 'In 2 it means the same.'])
    expect(countWords(change([same, same]), t)).toEqual(['The old value stands in 2 other places.', 'It means the same in all of them.'])
    expect(countWords(change([same]), t)).toEqual(['The old value stands in 1 other place.', 'In 1 it means the same.'])
    expect(countWords(change([other]), t)).toEqual(['The old value stands in 1 other place.', 'It means the same in none of them.'])
    expect(countWords(change([same, unsure], { meaning: 'waiting' }), t)).toEqual(['The old value stands in 2 other places.', 'An agent is reading which of them mean the same.'])
    expect(countWords(change([same, unsure]), t).at(-1)).toBe('Look at the ones that are not ticked.')
    expect(countWords(change([unsure, unsure], { meaning: 'silent', meaningError: 'agent_not_ready' }), t)).toEqual(['The old value stands in 2 other places.', 'No agent is ready here, so nobody has read which of them mean the same. Tick them yourself.'])
    // a person said it of one of them
    expect(countWords(change([same, unsure], { meaning: 'silent', meaningError: 'agent_not_ready' }), t).at(-1)).toBe('Look at the ones that are not ticked.')
    expect(countWords(change([unsure, unsure], { meaning: 'silent', meaningError: 'cost_limit' }), t).at(-1)).toStartWith('The spending limit')
    expect(countWords(change([unsure, unsure], { meaning: 'silent', meaningError: 'no_verdict' }), t).at(-1)).toStartWith('The agent gave no answer, so nobody has read')
    // it answered about some of them only
    expect(countWords(change([same, unsure], { meaning: 'said', meaningError: 'no_verdict' }), t).at(-1)).toStartWith('The agent gave no answer about some of them')
    // of a rule that says something else, only what contradicts it is a place
    const rule = { kind: 'rule', was: 'Each night.', now: 'At once.' } as const
    expect(countWords(change([same], rule), t)).toEqual(['1 other place still says something else.'])
    expect(countWords(change([same, same], rule), t)).toEqual(['2 other places still say something else.'])
    expect(countWords(change([same, other], rule), t)).toEqual(['2 other places still say something else.', 'In 1 it means the same.'])
    expect(countWords(change([], rule), t)).toEqual(['No other place says the same.'])
    // a place in the code is no place of a page
    expect(countWords(change([same, place({ foundOn: 'code' })]), t)[0]).toBe('The old value stands in 1 other place.')
  })
  test('an example that was chosen for the old value is said apart: it never had it', () => {
    const [same, example] = [place(), place({ isExample: true, written: '6,000 euros', nowText: '12,000 euros' })]
    expect(countWords(change([same, same, example]), t)).toEqual(['The old value stands in 2 other places.', 'It means the same in all of them.', '1 example was chosen for the old value.'])
    expect(countWords(change([example, example]), t)).toEqual(['The old value stands nowhere else.', '2 examples were chosen for the old value.'])
    expect(countWords(change([same, example], { state: 'changed' }), t)).toEqual(['The old value stood in 1 other place.', '1 example was chosen for the old value.'])
    expect(countWords(change([same, place({ isExample: true, means: 'unsure' })]), t).at(-1)).toBe('Look at the ones that are not ticked.')
  })
  test('1,000 places are written as everybody writes them', () => {
    expect(countWords(change(Array.from({ length: 1000 }, () => place())), t)[0]).toBe('The old value stands in 1,000 other places.')
  })
})

describe('when the page says something', () => {
  const day = Date.parse(AT)
  test('while something waits or is written, and for a week after it', () => {
    expect(isWaiting(change([place()]))).toBe(true)
    expect(isWaiting(change([place({ means: 'other' })]))).toBe(false)
    expect(isWaiting(change([], { state: 'changing' }))).toBe(true)
    // a flag can be left on an approved page, and a work item made for the code
    expect([isWaiting(change([place({ stays: 'approved' })])), isWaiting(change([place({ foundOn: 'code' })])), isWaiting(change([place({ stays: 'signed' })]))]).toEqual([true, true, false])
    expect(isWaiting(change([], { state: 'over' }))).toBe(false)
    const done = change([place({ state: 'changed' })], { state: 'changed' })
    expect([isRecent(done, day + 1), isRecent(done, day + 25 * 3_600_000), isRecent(done, day + RECENT_MS)]).toEqual([true, true, false])
    expect(isRecent(change([], { state: 'back' }), day)).toBe(false)
    expect(isRecent(change([], { state: 'flagged' }), day)).toBe(false)
    // pressed while an agent still reads: the page keeps the list, without a chip
    const more = change([place({ state: 'changed' })], { meaning: 'asked' })
    expect([more.state, isWaiting(more), isRecent(more, day + 1), isRecent(change([], { meaning: 'asked' }), day + 1)]).toEqual(['open', false, true, false])
  })
  test('it is read again while an agent reads, the code is looked through, or pages are written', () => {
    expect([isAsking(change([], { meaning: 'asked' })), isComing(change([], { isWhole: false })), isComing(change([], { state: 'going_back' })), isComing(change([]))]).toEqual([true, true, true, false])
    expect(isComing(change([], { state: 'changed', meaning: 'asked', isWhole: false }))).toBe(false)
  })
})

describe('a place', () => {
  const name = (over: Partial<ValueChangePlace>) => placeName(place(over), t)
  test('is called by its page or its thing, and where in it', () => {
    expect(name({ name: 'Approval', heading: 'Rules' })).toBe('Feature: Approval, Rules')
    expect(name({ pageKind: 'requirements', name: 'Approve an invoice', ref: '002.1', heading: 'Limits' })).toBe('Approve an invoice, 002.1')
    expect(name({ pageKind: 'product', name: 'Product', heading: 'Product' })).toBe('Product')
    expect(name({ pageKind: 'system_design', name: 'rules service' })).toBe('Design: rules service')
    expect(name({ foundOn: 'test', objectKey: 'TC-12', name: 'Two people' })).toBe('Test TC-12: Two people')
    expect(name({ foundOn: 'item', objectKey: 'INV-31', name: 'Settings' })).toBe('Work item INV-31: Settings')
    expect([name({ foundOn: 'item', objectKey: 'INV-31', name: 'At 5,000', sentence: 'At 5,000' }), name({ foundOn: 'test', objectKey: 'TC-1', name: 'At 5,000', sentence: 'At 5,000' })]).toEqual(['Work item INV-31', 'Test TC-1'])
    // the page that changed has other places, too
    expect(placeName(place({ name: 'Approval', documentId: ID(2) }), t, ID(2))).toBe('Feature: Approval, introduction')
    expect(name({ foundOn: 'title', name: 'Up to 5,000' })).toBe('Name of the page Up to 5,000')
    expect([name({ foundOn: 'data' }), name({ foundOn: 'term' }), name({ foundOn: 'comment' }), name({ foundOn: 'drawing' }), name({ foundOn: 'release' })]).toEqual(['Test data: Approval', 'Term: Approval', 'Comment on Approval', 'Drawing: Approval', 'Release Approval'])
  })
  test('shows its sentence with the old value apart, cut between two words', () => {
    expect(sentenceParts(place())).toEqual({ before: 'An invoice up to ', written: '5,000', after: ' euros needs one approval.' })
    expect(sentenceParts(place({ state: 'changed', nowText: '10,000' }))).toEqual({ before: 'An invoice up to ', written: '10,000', after: ' euros needs one approval.' })
    const long = `${'word '.repeat(60)}5,000${' word'.repeat(60)}`
    const { before, written, after } = sentenceParts(place({ sentence: long, at: 300 }))
    expect([before.startsWith('… word'), written, after.endsWith(' …')]).toEqual([true, '5,000', true])
    expect(before.length).toBeLessThanOrEqual(BEFORE_CHARS + 1)
    expect(after.length).toBeLessThanOrEqual(AFTER_CHARS + 1)
  })
  test('#2288: code beside the value has the name of its file, as on the page', () => {
    const code = (file: string, line: number) => `#[[file:shed/share//src/${file}#L${line}]]`
    const sentence = `${code('loans.ts', 7)} refuses at 4 loans ${code('a/fees.ts', 9)}, not ${code('b/fees.ts', 2)}.`
    expect(sentenceParts(place({ sentence, at: sentence.indexOf('4 loans'), written: '4' }))).toEqual({ before: 'loans.ts:7 refuses at ', written: '4', after: ' loans a/fees.ts:9, not b/fees.ts:2.' })
    expect(sentenceParts(place({ sentence, at: 0, written: 'another' })).written).toBe('loans.ts:7 refuses at 4 loans a/fees.ts:9, not b/fees.ts:2.')
  })
  test('no picture sign is cut in two, and a place whose words do not fit shows its sentence', () => {
    const emoji = '😀'.repeat(80)
    const { before, after } = sentenceParts(place({ sentence: `${emoji}5${emoji}`, at: 160, written: '5' }))
    for (const text of [before, after]) expect(text).toBe(text.toWellFormed())
    expect(sentenceParts(place({ sentence: 'abc', at: 1, written: '5' }))).toEqual({ before: '', written: 'abc', after: '' })
  })
  test('says what the program writes where that is not simply the new value', () => {
    const value = (over: Partial<ValueChangePlace>) => otherWriting(place(over), 'value')
    expect([value({ nowText: 'EUR 10.000' }), value({ nowText: '9,999.99', isNear: true }), value({ nowText: null, isNear: true }), value({ nowText: '9,999.99', isNear: true, state: 'changed' }), value({ nowText: '12,000', isExample: true })]).toEqual([null, '9,999.99', null, null, '12,000'])
    // of a rule each sentence has new words of its own, or none
    const rule = (over: Partial<ValueChangePlace>) => [otherWriting(place(over), 'rule'), goesOut(place(over))]
    expect([rule({ nowText: 'At once.' }), rule({ nowText: '' }), rule({ nowText: null }), rule({ nowText: 'At once.', state: 'suggested' }), rule({ nowText: '', state: 'changed' })]).toEqual([['At once.', false], [null, true], [null, false], ['At once.', false], [null, false]])
  })
  test('says what became of it, or why it stays', () => {
    const says = (over: Partial<ValueChangePlace>) => stateOf(place(over), t)?.words
    expect(says({})).toBeUndefined()
    expect(says({ state: 'changed' })).toBe('Changed')
    expect(says({ state: 'suggested' })).toBe('Waits there as a suggestion')
    expect([says({ state: 'flagged' }), says({ state: 'flagged', reason: 'no_right' })]).toEqual(['Has a flag', 'Has a flag, for somebody who may change it'])
    for (const stays of ['finished', 'approved', 'signed', 'released'] as const) expect(says({ stays }), stays).toStartWith('Stays')
    expect(says({ means: 'other', why: 'rows in one file' })).toBe('Another thing: rows in one file')
    expect(says({ means: 'unsure' })).toBe('Nobody knows yet whether it means the same')
    // the words above the list have said it already
    expect(stateOf(place({ means: 'unsure' }), t, { isJudged: false })).toBeNull()
    expect(says({ reason: 'changed_meanwhile' })).toBe('Somebody changed this sentence meanwhile. Look at it.')
    expect(says({ foundOn: 'drawing', isWritable: false, way: null })).toBe('Only a person can change it there.')
    const example = { isExample: true, nowText: '12,000 euros' }
    expect([says({ ...example, why: '6,000 euros need one approval now' }), says(example), says({ ...example, nowText: null, isWritable: false, way: null }), says({ ...example, means: 'unsure', why: 'It does not say of what' }), says({ ...example, state: 'changed' })]).toEqual([
      'This example no longer fits: 6,000 euros need one approval now', 'This example no longer fits the new value', 'This example no longer fits. Only a person can change it.', 'Not clear: It does not say of what', 'Changed',
    ])
  })
})

describe('what is ticked', () => {
  const same = place()
  const other = place({ means: 'other' })
  const unsure = place({ means: 'unsure' })
  const approved = place({ stays: 'approved', isWritable: false, way: null })
  const signed = place({ stays: 'signed', isWritable: false, way: null })
  const written = place({ state: 'changed', way: null })
  const all = [same, other, unsure, approved, signed, written]

  test('at first only what means the same and can be changed: never a trap, never one that nobody could judge', () => {
    expect([...firstTicks(all)]).toEqual([same.id])
    expect(all.map(canTick)).toEqual([true, true, true, false, false, false])
    expect(all.map(canFlag)).toEqual([true, true, true, true, false, false])
  })
  test('what the person ticked or cleared stays, while an agent judges the others', () => {
    const [a, b, c] = [place({ means: 'waiting' }), place({ means: 'waiting' }), place({ means: 'waiting' })]
    const ticked = new Set([a.id])
    const touched = new Set([a.id, b.id])
    expect([...ticksAfter([a, b, c], ticked, touched)]).toEqual([a.id])
    // the agent says that all three mean the same: the one that the person cleared stays clear
    expect([...ticksAfter([a, b, c].map((p) => ({ ...p, means: 'same' as const })), ticked, touched)]).toEqual([a.id, c.id])
    // it was written meanwhile
    expect([...ticksAfter([{ ...a, state: 'changed', way: null }, b, c], ticked, touched)]).toEqual([])
  })
  test('a flag also goes to an approved page, and the rest can be set aside', () => {
    expect(flagIds(all, firstTicks(all))).toEqual([same.id, approved.id])
    expect(otherIds(all, firstTicks(all))).toEqual([unsure.id])
    expect(otherIds(all, new Set())).toEqual([same.id, unsure.id])
  })
  test('they stand in the order in which they are read', () => {
    expect(inOrder([signed, other, unsure, approved, same]).map(({ id }) => id)).toEqual([same.id, unsure.id, approved.id, other.id, signed.id])
    const here = place({ documentId: ID(1) })
    expect(inOrder([same, here, other], ID(1)).map(({ id }) => id)).toEqual([here.id, same.id, other.id])
  })
  test('the button says how many become suggestions and flags', () => {
    const [suggest, flag] = [place({ way: 'suggest' }), place({ way: 'flag' })]
    expect(wayWords([same, suggest, flag], new Set([same.id]), t)).toBeNull()
    expect(wayWords([same, suggest, flag], new Set([same.id, suggest.id, flag.id]), t)).toBe('1 of them becomes a suggestion, for somebody who may edit that page. 1 of them gets a comment, for somebody who may change it.')
  })
})

test('the code is counted by files, and only what means the same', () => {
  const line = (path: string, n: number, over: Partial<ValueChangePlace> = {}) => place({ foundOn: 'code', name: 'acme/app', path, line: n, ...over })
  const c = change([place(), line('a.ts', 3), line('a.ts', 9), line('b.ts', 1), line('c.ts', 1, { means: 'other' })])
  expect(codePlaces(c)).toHaveLength(3)
  expect(codeFiles(codePlaces(c)).map((p) => `${p.path}:${p.line}`)).toEqual(['a.ts:3', 'b.ts:1'])
})

test('a file of Knowledge is told apart: nothing can be done with it, and what is another thing is not told', () => {
  const file = (n: number, over: Partial<ValueChangePlace> = {}) => place({ foundOn: 'file', name: `file ${n}`, objectId: ID(n), field: `${n}`, stays: 'file', nowText: null, isWritable: false, way: null, documentId: null, page: null, ...over })
  const c = change([place(), file(1), file(2, { means: 'unsure' }), file(3, { means: 'other' }), file(4, { means: 'waiting' })])
  expect(filePlaces(c).map((p) => p.name)).toEqual(['file 1', 'file 2'])
  expect(textPlaces(c)).toHaveLength(1)
  expect(codePlaces(c)).toEqual([])
  expect([canTick(c.places[1]!), canFlag(c.places[1]!)]).toEqual([false, false])
  expect(firstTicks(c.places).size).toBe(1)
  expect(flagIds(c.places, new Set(c.places.map((p) => p.id)))).toHaveLength(1)
})

describe('Look', () => {
  const href = (over: Partial<ValueChangePlace>) => placeHref(place({ id: ID(7), ...over }), CHANGE_ID, where)
  const list = `value=${CHANGE_ID}&at=${ID(7)}`
  test('leads to the page with the same list beside it', () => {
    expect(href({})).toEndWith(`?${list}`)
    expect(href({})).toStartWith('/o/acme-dev/specs/INV/')
    expect(href({ page: { kind: 'requirements', name: null, specSlug: 'approve-an-invoice' } })).toBe(`/o/acme-dev/specs/INV/s/approve-an-invoice/requirements?${list}`)
    expect(href({ state: 'suggested', suggestionId: ID(8) })).toEndWith(`?${list}&suggestion=${ID(8)}`)
    expect(href({ state: 'flagged', flagId: ID(8) })).toEndWith(`?${list}&thread=${ID(8)}`)
    expect(href({ foundOn: 'comment', objectId: ID(8) })).toEndWith(`?${list}&thread=${ID(8)}`)
  })
  test('leads to the page of a test, a work item, a release, and is not there for a place without one', () => {
    expect(href({ foundOn: 'test', objectKey: 'TC-12' })).toBe('/o/acme-dev/specs/INV/tests/cases/12')
    expect(href({ foundOn: 'item', objectKey: 'INV-31' })).toContain('INV-31')
    expect(href({ foundOn: 'release', objectId: ID(8) })).toEndWith(`/releases/${ID(8)}`)
    expect(href({ foundOn: 'file', objectId: ID(8), field: '12' })).toEndWith(`/${ID(8)}?passage=12`)
    expect([href({ foundOn: 'test', objectKey: null }), href({ foundOn: 'code' }), href({ page: null }), href({ documentId: null })]).toEqual([null, null, null, null])
  })
})
