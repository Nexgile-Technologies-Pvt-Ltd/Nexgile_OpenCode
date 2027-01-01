/**
 * DFT-6: the list "Code and documents" without a browser: its address, the cards and their order, what a line says, what can have one
 * answer together and what is chosen at the start; then the bar, the offer and the cards of what is at work, drawn with the English
 * strings. Pressing, the keys and the focus run in the browser (`e2e/specs/specs-differences-list.e2e.ts`).
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { DifferenceLine, DifferenceOverviewQuery, DifferencesAtWork, type DifferenceChecks, type DifferenceChecksCost, type DifferenceOverview } from '@nexgile/platform-client'
import { en, ORG_ID, project, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { ChecksOffer, monthOf } from '../ChecksOffer'
import { NothingWaits } from '../DifferencesPage'
import { ChoiceBar, chosenWords, itemsWords, type ChoiceBarProps } from '../ChoiceBar'
import { JobCards } from '../JobCards'
import { LineCards, type LineCardsProps } from '../LineCards'
import { cardsOf, choiceOf, chosenAtStart, chosenIn, isChoosable, lineName, lineSays, listAddressOf, listSearchOf, MOST_TOGETHER, NOTHING_CHOSEN, opinionOf, orderOf, pullsNote, withMore, type Chosen, type ListAddress } from '../list-model'
import { becameOf, checkedParts, leftWords, momentWords } from '../list-words'
import { ADAM, design, EDDIE, OLIVIA, requirement } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const NOW = '2026-12-21T09:00:00.000Z'
beforeAll(() => setSystemTime(new Date(NOW)))
afterAll(() => setSystemTime())

type Side = DifferenceLine['sides'][number]
const side = (o: Partial<Side>): Side => ({ kind: 'code', readable: true, value: '60 days', document: null, anchor: null, heading: null, ...o })
const ofDesign = (title = 'Checkout service', value: string | null = '90 days'): Side => side({ kind: 'design', value, document: { ...design().document!, specTitle: null, title }, anchor: '#clearing-job', heading: 'Clearing job' })
const ofRequirement = (value: string | null = '90 days'): Side => side({ kind: 'requirement', value, document: requirement().document!, anchor: '2.2', heading: 'After 90 days' })
const line = (number: number, o: Partial<DifferenceLine> = {}): DifferenceLine => ({
  number, version: 1, question: 'How long is a basket kept?', state: 'open', group: 'designs', waitsForMe: false, beforeMerge: false, since: '2026-12-19T09:00:00.000Z',
  sides: [ofDesign(), side({})], opinion: 'code', asked: ADAM, pullRequest: 214, problem: null, decided: null, ended: null, itemKey: null, ...o,
})
const requirementLine = (number: number, o: Partial<DifferenceLine> = {}) => line(number, { group: 'requirements', sides: [ofRequirement(), side({})], opinion: 'text', asked: OLIVIA, ...o })
const MAY = { changeDesigns: true, makeItems: true }
const NOT = { changeDesigns: false, makeItems: false }

test('the made-up lines are what the server answers', () => {
  for (const one of [line(1), requirementLine(2)]) expect(DifferenceLine.parse(one)).toEqual(one)
})

describe('the address', () => {
  const plain: ListAddress = { show: 'waiting', by: 'kind', found: null, q: '' }

  test('without anything it is what waits, by its kind; each choice comes back from what it wrote', () => {
    expect(listAddressOf('')).toEqual(plain)
    expect(listSearchOf(plain)).toBe('')
    for (const show of ['mine', 'waiting', 'decided', 'gone', 'all'] as const) for (const by of ['kind', 'document', 'pull_request', 'person'] as const) for (const found of [null, '2026-12']) expect(listAddressOf(listSearchOf({ show, by, found }))).toEqual({ show, by, found, q: '' })
  })

  test('a search stands in it with every sign as it was typed, without the space at its ends; not longer than the server takes', () => {
    for (const q of ['basket', '#12', '100 % & more + less', 'saved-basket.ts', 'a=b?c#d', 'Größe 日本', '"<b>"']) expect(listAddressOf(listSearchOf({ ...plain, q }))).toEqual({ ...plain, q })
    expect(listSearchOf({ ...plain, show: 'decided', q: 'basket' })).toBe('?show=decided&q=basket')
    expect(listAddressOf('?q=%20%20basket%20').q).toBe('basket')
    for (const none of ['?q=', '?q=%20%20', '?q']) expect(listAddressOf(none)).toEqual(plain)
    expect(listAddressOf(`?q=${'x'.repeat(300)}`).q).toBe('x'.repeat(100))
    expect(DifferenceOverviewQuery.parse({ q: listAddressOf(`?q=${'y'.repeat(99)}%20z`).q }).q).toBe('y'.repeat(99))
  })

  test('a month shows whatever became of them; anything that is no view, no group and no month is as if it was not there', () => {
    expect(listAddressOf('?found=2026-12')).toEqual({ ...plain, show: 'all', found: '2026-12' })
    expect(listSearchOf({ show: 'all', by: 'kind', found: '2026-12' })).toBe('?found=2026-12')
    expect(listAddressOf('?found=2026-12&show=waiting')).toEqual({ ...plain, found: '2026-12' })
    for (const search of ['?found=2026-13', '?found=2026-1', '?found=', '?show=x&by=y', '?found=2026-12-01', '?show=__proto__']) expect(listAddressOf(search)).toEqual(plain)
  })
})

describe('the cards', () => {
  const lines = [requirementLine(15), line(14, { pullRequest: 211 }), line(13, { asked: null }), line(12, { group: 'documents', sides: [ofRequirement('90 days'), ofRequirement('30 days')], pullRequest: null })]
  const names = (by: ListAddress['by'], show: ListAddress['show'] = 'waiting') => cardsOf(lines, by, show).map((c) => [t(c.title.key, { ...c.title.values, n: c.lines.length }), c.lines.map((l) => l.number)])

  test('by kind: the designs first, then what is decided one by one; every line stands in one card', () => {
    expect(names('kind')).toEqual([['Designs that are behind the code, 2', [14, 13]], ['Requirements, 1', [15]], ['Documents that contradict each other, 1', [12]]])
    // of those that are answered nobody says which side is behind
    expect(names('kind', 'decided')[0]).toEqual(['Designs, 2', [14, 13]])
    expect(orderOf(cardsOf(lines, 'kind', 'waiting'))).toEqual([14, 13, 15, 12])
  })

  test('by document, pull request and person; what has none of it comes last', () => {
    expect(names('document')).toEqual([['Saved basket › Requirements, 2', [15, 12]], ['Checkout service, 2', [14, 13]]])
    expect(names('pull_request')).toEqual([['Pull request 214, 2', [15, 13]], ['Pull request 211, 1', [14]], ['Found without a pull request, 1', [12]]])
    expect(names('person')).toEqual([['Olivia Owner, 1', [15]], ['Adam Admin, 2', [14, 12]], ['Nobody looks after these, 1', [13]]])
  })

  test('a document that the reader may not see has no name in a card of its own', () => {
    const hidden = line(3, { sides: [side({ kind: 'design', readable: false, value: null }), side({})] })
    expect(cardsOf([hidden], 'document', 'waiting').map((c) => [c.id, c.title.key])).toEqual([['none', 'specs.differences.list.card.hidden']])
    expect(lineName(hidden)).toBeNull()
  })

  test('beside the designs: their pull requests in order, each once; of more than four how many', () => {
    const pulls = (...numbers: Array<number | null>) => pullsNote(numbers.map((pullRequest) => ({ pullRequest })))
    expect(pulls(214, 208, 211, 208, null)).toEqual({ key: 'specs.differences.list.byPulls', values: { count: 3, numbers: '208,211,214' } })
    expect(pulls(1, 2, 3, 4, 5)).toEqual({ key: 'specs.differences.list.byManyPulls', values: { count: 5 } })
    expect(pulls(null)).toBeNull()
    expect(cardsOf(lines, 'pull_request', 'waiting').map((c) => c.note)).toEqual([null, null, null])
    expect(cardsOf(lines, 'kind', 'waiting').map((c) => c.note?.key)).toEqual(['specs.differences.list.byPulls', 'specs.differences.list.byItself', 'specs.differences.list.byItself'])
    expect(cardsOf(lines, 'kind', 'gone').map((c) => c.note)).toEqual([null, null, null])
  })
})

describe('a line', () => {
  const says = (o: Partial<DifferenceLine>) => {
    const is = lineSays(line(1, o))
    return is === null ? null : 'words' in is ? t(is.words.key, is.words.values) : is.more > 0 ? [...is.either, is.more] : is.either
  }

  test('names the design, or the requirement with its place', () => {
    expect(lineName(line(1))).toBe('Checkout service')
    expect(lineName(requirementLine(1))).toBe('Saved basket 2.2')
  })

  test('says what the sides come to, as far as they come to something', () => {
    expect(says({})).toBe('60 days, the design says 90 days')
    expect(says({ sides: [ofDesign('A', null), side({})] })).toBe('The code says 60 days')
    expect(says({ sides: [ofDesign(), side({ value: null })] })).toBe('The design says 90 days')
    expect(says({ sides: [ofDesign('A', null), side({ value: null })] })).toBeNull()
    expect(says({ group: 'requirements', sides: [ofRequirement(), side({})] })).toEqual(['90 days', '60 days'])
    expect(says({ group: 'requirements', sides: [ofRequirement(), side({ readable: false, value: null })] })).toBeNull()
  })

  test('several texts that name one number in other words count as one, with how many were left out; the code always stands there', () => {
    const texts = (code: string | null, ...values: string[]) => says({ group: 'requirements', sides: [...values.map((value) => ofRequirement(value)), side({ value: code })] })
    expect(texts('21 complete 24-hour periods', '14 complete periods for other goods', '14 complete 24-hour periods', '14 days')).toEqual(['14 days', '21 complete 24-hour periods', 2])
    expect(texts('60 €', '50.00 €', '50 €')).toEqual(['50 €', '60 €', 1])
    expect(texts('1,000 rows', '1 row', '1.0 rows of a page', '10 rows')).toEqual(['1 row', '10 rows', '1,000 rows', 1])
    // the same number with something else behind it is what differs
    expect(texts('30 minutes', '30 days', '30 days after shipping')).toEqual(['30 days', '30 minutes', 1])
    expect(texts(null, '30 days', '30 minutes', '30 hours')).toEqual(['30 days', '30 minutes', '30 hours'])
    // two are as they are, and so are words without a number
    expect(texts('30 minutes', '30 days')).toEqual(['30 days', '30 minutes'])
    expect(texts('by a person', 'By itself', 'by itself', 'never')).toEqual(['By itself', 'never', 'by a person', 1])
  })

  test('says what the agent thinks as a name, and nothing where it said nothing', () => {
    const thinks = (o: Partial<DifferenceLine>) => opinionOf(line(1, o))?.key.split('.').at(-1) ?? null
    expect([thinks({}), thinks({ opinion: 'text' }), thinks({ opinion: 'unsure' }), thinks({ opinion: null })]).toEqual(['code', 'design', 'unsure', null])
    expect(thinks({ group: 'requirements', opinion: 'text' })).toBe('requirement')
    expect(thinks({ group: 'documents', opinion: 'text' })).toBeNull()
  })

  test('that does not wait any more says what became of it', () => {
    const became = (o: Partial<DifferenceLine>) => {
      const is = becameOf(line(1, o))
      return is && [t(is.words.key), is.by, is.at]
    }
    expect(became({})).toBeNull()
    expect(became({ state: 'asked' })).toBeNull()
    expect(became({ beforeMerge: true })).toEqual(['Found before the merge', null, null])
    expect(became({ state: 'text_wrong', decided: { by: ADAM, at: NOW } })).toEqual(['The documents follow', 'Adam Admin', NOW])
    expect(became({ state: 'code_wrong', decided: { by: { userId: null, name: null }, at: NOW } })).toEqual(['The code has to change', null, NOW])
    expect(became({ state: 'not_a_difference' })).toEqual(['It is not a difference', null, null])
    expect(became({ state: 'gone', ended: { at: NOW, why: 'agree' } })).toEqual(['Both say the same now', null, NOW])
    expect(became({ state: 'gone', ended: { at: NOW, why: 'not_merged' } })?.[0]).toBe('Its pull request was closed without a merge')
    expect(became({ state: 'gone', ended: { at: NOW, why: 'same' } })?.[0]).toBe('It is the same as another one')
  })
})

describe('several together', () => {
  test('designs and requirements that wait; never documents alone, one of an open pull request, or one that is answered', () => {
    const can = (o: Partial<DifferenceLine>, may = MAY) => isChoosable(line(1, o), may)
    expect([can({}), can({ state: 'asked' }), can({ group: 'requirements' })]).toEqual([true, true, true])
    expect([can({ group: 'documents' }), can({ beforeMerge: true }), can({ state: 'code_wrong' }), can({ state: 'gone' })]).toEqual([false, false, false, false])
    expect([can({}, NOT), can({ group: 'requirements' }, NOT)]).toEqual([false, false])
    // who can only change documents has nothing to do with several requirements
    expect(can({ group: 'requirements' }, { changeDesigns: true, makeItems: false })).toBe(false)
  })

  test('at the start: the designs of which the agent thinks that the code is right, and nobody else was asked, and nothing failed', () => {
    const lines = [line(1), line(2, { opinion: 'text' }), line(3, { opinion: 'unsure' }), line(4, { opinion: null }), line(5, { state: 'asked' }), line(6, { problem: 'nothing_written' }), requirementLine(7, { opinion: 'code' }), line(8)]
    expect(chosenAtStart(lines, MAY)).toEqual([1, 8])
    expect(chosenAtStart(lines, NOT)).toEqual([])
    expect(chosenAtStart(lines, { changeDesigns: false, makeItems: true })).toEqual([])
    expect(chosenAtStart(Array.from({ length: 80 }, (_, i) => line(i + 1)), MAY)).toHaveLength(MOST_TOGETHER)
  })

  test('a search: what it hides stays chosen, what it shows for the first time is chosen as at the start, fifty at most; what comes meanwhile is not', () => {
    const ids = (c: Chosen) => [...c.ids].map(Number)
    const lines = [1, 2, 3].map((n) => line(n))
    const opened = chosenIn(NOTHING_CHOSEN, { of: 'waiting', words: '', lines }, MAY, true)
    expect(ids(opened)).toEqual([1, 2, 3])
    // somebody takes 2 out; a search for it does not choose it again, and hides the others
    const own: Chosen = { ...opened, ids: new Set(['1', '3']), anchor: '2' }
    const searched = chosenIn(own, { of: 'waiting', words: 'two', lines: [lines[1]!] }, MAY, true)
    expect([ids(searched), searched.anchor, choiceOf([lines[1]!], searched.ids, MAY).all]).toEqual([[1, 3], '2', []])
    // 4 comes while they search, 5 while everything is shown: the first is seen when the search ends, the second is not chosen
    const all = chosenIn(searched, { of: 'waiting', words: '', lines: [...lines, line(4)] }, MAY, true)
    expect(ids(all)).toEqual([1, 3, 4])
    expect(ids(chosenIn(all, { of: 'waiting', words: '', lines: [...lines, line(4), line(5)] }, MAY, true))).toEqual([1, 3, 4])
    // opened with a search: the others follow when it is cleared, up to the most that one answer takes
    const many = Array.from({ length: MOST_TOGETHER + 9 }, (_, i) => line(i + 1))
    const few = chosenIn(NOTHING_CHOSEN, { of: 'waiting', words: 'x', lines: many.slice(-2) }, MAY, true)
    expect(ids(few)).toHaveLength(2)
    expect(ids(chosenIn(few, { of: 'waiting', words: '', lines: many }, MAY, true))).toHaveLength(MOST_TOGETHER)
    // another view begins anew; in one of what does not wait nothing is chosen, nor for who may change nothing
    expect(ids(chosenIn(own, { of: 'mine', words: '', lines }, MAY, true))).toEqual([1, 2, 3])
    expect(ids(chosenIn(own, { of: 'decided', words: '', lines }, MAY, false))).toEqual([])
    expect(ids(chosenIn(NOTHING_CHOSEN, { of: 'waiting', words: '', lines }, NOT, true))).toEqual([])
  })

  test('counts designs and requirements apart, without what went or cannot be chosen any more', () => {
    const lines = [line(1), line(2), requirementLine(3), line(4, { state: 'gone' })]
    const choice = choiceOf(lines, new Set(['1', '3', '4', '99']), MAY)
    expect([choice.designs, choice.requirements, choice.all].map((of) => of.map((l) => l.number))).toEqual([[1], [3], [1, 3]])
    expect(choice.isTooMany).toBe(false)
    const many = Array.from({ length: MOST_TOGETHER + 1 }, (_, i) => line(i + 1))
    expect(choiceOf(many, new Set(many.map((l) => String(l.number))), MAY).isTooMany).toBe(true)
  })

  test('the next page goes behind, and one that came twice stands there once', () => {
    expect(withMore([line(3), line(2)], [line(2, { version: 9 }), line(1)]).map((l) => [l.number, l.version])).toEqual([[3, 1], [2, 1], [1, 1]])
  })
})

describe('the sentences', () => {
  const at = (iso: string) => {
    const { key, values } = momentWords(iso)
    return t(key, values)
  }

  test('when a check looked last: today, yesterday, or the day', () => {
    expect(at('2026-12-21T08:20:00.000Z')).toMatch(/^today at \d\d?:\d\d/)
    expect(at('2026-12-20T08:20:00.000Z')).toMatch(/^yesterday at \d\d?:\d\d/)
    expect(at('2026-12-03T08:20:00.000Z')).toMatch(/^on (3 December|December 3) at /)
    expect(at('2025-12-03T08:20:00.000Z')).toContain('2025')
  })

  test('the commit stands apart, so that the page can make a link of it; without one it is not spoken of', () => {
    const checked = { at: '2026-12-21T08:20:00.000Z', commit: 'a1b2c3d4e5f60000000000000000000000000000', commitUrl: null, repository: 'octo-org/shop', pullRequest: null }
    const last = checkedParts(checked, 'last', t)
    expect(`${last.before}|${last.commit}|${last.after}`).toMatch(/^Last checked today at .+ on \|a1b2c3d\|\.$/)
    expect(checkedParts(checked, 'now', t).before).toMatch(/^Checked today at .+ on $/)
    expect(checkedParts({ ...checked, commit: null }, 'last', t)).toEqual({ before: expect.stringMatching(/^Last checked today at .+\.$/), commit: null, after: '' })
  })

  test('why some were left: each reason once, with its number and who was faster', () => {
    const left = (number: number, reason: 'decided' | 'gone' | 'changed' | 'not_found', by: string | null = null) => ({ number, reason, by })
    expect(leftWords([], t)).toEqual([])
    expect(leftWords([left(1, 'decided', 'Eddie Editor'), left(2, 'decided', 'Eddie Editor'), left(3, 'changed'), left(4, 'gone'), left(5, 'not_found')], t)).toEqual([
      '2 were already answered by Eddie Editor.', '1 changed while you looked at it. Read it again, then choose.', '2 are gone meanwhile.',
    ])
    expect(leftWords([left(1, 'decided')], t)).toEqual(['1 was already answered.'])
  })
})

describe('the drawn lines', () => {
  const lines = [...Array.from({ length: 13 }, (_, i) => line(i + 1)), requirementLine(14, { waitsForMe: true }), requirementLine(15, { opinion: 'unsure', asked: EDDIE })]
  const draw = (o: Partial<LineCardsProps> = {}) =>
    render(<LineCards cards={cardsOf(lines, 'kind', 'waiting')} may={MAY} chosen={new Set(['1', '2'])} orgSlug="acme" projectKey="SHOP" mayAnswer isOpenView goesThrough="all" isStill={false} onChoose={() => {}} onChooseAll={() => {}} {...o} />)

  test('as the target picture has them: 13 designs of which four are there at once, and two requirements with a button each', () => {
    const html = draw()
    expect(textOf(html)).toContain('Designs that are behind the code, 13 by pull request 214 Choose all Checkout service How long is a basket kept? 60 days, the design says 90 days the agent thinks: The code AA Waits for Adam Admin Found 2 days ago')
    expect(textOf(html)).toContain('9 more Requirements, 2 each one is decided by itself Choose all Saved basket 2.2 How long is a basket kept? 90 days or 60 days the agent thinks: The requirement OO Waits for Olivia Owner Found 2 days ago Decide')
    expect(html.match(/data-line=/g)).toHaveLength(6)
    expect(html.match(/checked=""/g)).toHaveLength(2)
    expect(html.match(/data-line-decide="decide"/g)).toHaveLength(2)
  })

  test('five lines are all there, because a button for one more says no less than the line', () => {
    const html = draw({ cards: cardsOf(lines.slice(0, 5), 'kind', 'waiting') })
    expect(html.match(/data-line=/g)).toHaveLength(5)
    expect(html).not.toContain('data-card-more')
  })

  test('who may not answer several chooses nothing, and opens what they cannot decide', () => {
    const html = draw({ may: NOT, mayAnswer: false })
    expect(html).not.toContain('type="checkbox"')
    expect(html).not.toContain('data-choose-all')
    expect(html.match(/data-line-decide="open"/g)).toHaveLength(2)
    expect(textOf(html)).not.toContain('Decide')
  })

  test('one that the agent could not change says why, and words that look like markup stay words', () => {
    const html = draw({ cards: cardsOf([line(1, { problem: 'nothing_written', question: '<img src=x>?' })], 'kind', 'waiting') })
    expect(textOf(html)).toContain('The agent could not change this one. The agent found nothing to change.')
    expect(html).not.toContain('<img')
  })

  test('of those that are decided: what, by whom, and the item; nothing to choose and nobody who waits', () => {
    const html = draw({ isOpenView: false, cards: cardsOf([line(1, { state: 'code_wrong', decided: { by: ADAM, at: NOW }, itemKey: 'SHOP-41' })], 'kind', 'decided') })
    expect(textOf(html)).toMatch(/The code has to change Adam Admin, .*2026 SHOP-41/)
    expect(html).toContain('href="/o/acme/specs/SHOP/items/SHOP-41"')
    expect(html).not.toContain('type="checkbox"')
    expect(textOf(html)).not.toContain('Waits for')
  })
})

describe('the bar', () => {
  const lines = [...Array.from({ length: 13 }, (_, i) => line(i + 1)), requirementLine(14), requirementLine(15)]
  const bar = (chosen: readonly number[], o: Partial<ChoiceBarProps> = {}) => {
    const may = o.may ?? MAY
    return render(<ChoiceBar choice={choiceOf(lines, new Set(chosen.map(String)), may)} may={may} most={MOST_TOGETHER} costPerDesign={0.0923} doing={null} problem={null} onDecide={async () => {}} onOneByOne={() => {}} onNone={() => {}} onCloseProblem={() => {}} {...o} />)
  }
  const designs = lines.slice(0, 13).map((l) => l.number)
  const acts = (html: string) => [...html.matchAll(/<button[^>]*data-choice-act="([^"]+)"[^>]*>(.*?)<\/button>/gs)].map((m) => `${m[1]}: ${textOf(m[2]!)}`)

  test('13 designs: one press to bring them up to date, items instead, and what it costs', () => {
    const html = bar(designs)
    expect(acts(html)).toEqual(['designs: Bring them up to date', 'items: Make items instead'])
    expect(textOf(html)).toContain('13 designs chosen')
    expect(textOf(html)).toContain('You read every change before it counts. About $1.20')
  })

  test('items for the code: where another document says the old thing too, its change is suggested, and that is said before', () => {
    expect(itemsWords([line(1)], t)).toBe('The document stays as it is, and the code has to change. A bug holds what each side says, for whoever takes it up.')
    const three = line(2, { sides: [...line(2).sides, { ...line(2).sides.find((s) => s.kind !== 'code')!, kind: 'requirement' as const }] })
    expect(itemsWords([line(1), three], t)).toEndWith('for whoever takes it up. Where another document says the old thing too, the agent suggests the change in it.')
  })

  test('designs and requirements: two buttons with their numbers, the requirements apart with the reason', () => {
    const html = bar([...designs, 14, 15])
    expect(acts(html)).toEqual(['designs: Bring 13 designs up to date', 'items: Make items for all 15', 'one-by-one: Decide 2 requirements one by one'])
    expect(textOf(html)).toContain('13 designs and 2 requirements chosen')
    expect(textOf(html)).toContain('2 requirements are counted apart: people agreed to them, so they are never changed together with designs.')
  })

  test('requirements alone: items, or one after the other; no cost, because no agent changes them', () => {
    const html = bar([14, 15])
    expect(acts(html)).toEqual(['items: Make items for them', 'one-by-one: Decide them one by one'])
    expect(html).not.toContain('data-choice-cost')
  })

  test('who may only make items has no button for the documents', () => {
    expect(acts(bar(designs, { may: { changeDesigns: false, makeItems: true } }))).toEqual(['items: Make items for them'])
  })

  test('nothing chosen: no bar, and the number is said all the same', () => {
    const html = bar([])
    expect(html).not.toContain('data-choice-bar')
    expect(textOf(html)).toBe('Nothing is chosen.')
    expect(chosenWords({ designs: [line(1)], requirements: [] }, t)).toBe('1 design chosen')
  })

  test('more than one answer takes: it says so and no button does anything', () => {
    const many = Array.from({ length: MOST_TOGETHER + 1 }, (_, i) => line(i + 1))
    const html = bar([], { choice: choiceOf(many, new Set(many.map((l) => String(l.number))), MAY) })
    expect(textOf(html)).toContain('One answer takes at most 50. Choose fewer, then do the others after them.')
    expect(html.match(/aria-disabled="true"[^>]*data-choice-act/g)).toHaveLength(2)
  })

  test('while an answer is on its way nothing else can be pressed; why it failed stands in it', () => {
    const html = bar(designs, { doing: 'text_wrong', problem: { key: 'specs.agent.errors.dailyCost', retryable: false } as ChoiceBarProps['problem'] })
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3)
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('role="alert"')
  })
})

describe('what is at work', () => {
  const job = (o: Partial<DifferencesAtWork> = {}): DifferencesAtWork => ({ jobId: '00000000-0000-4000-8000-000000000501', by: ADAM, at: '2026-12-21T08:58:00.000Z', status: 'waiting', differences: 13, suggestions: 14, documents: 6, first: design().document!, others: [], moreOthers: 0, ...o })
  const draw = (o: Partial<DifferencesAtWork> = {}, mayReview = true) => render(<JobCards jobs={[job(o)]} orgSlug="acme" projectKey="SHOP" mayReview={mayReview} />)

  test('the agent writes: no way on yet', () => {
    expect(DifferencesAtWork.parse(job())).toEqual(job())
    const html = draw({ status: 'writing', suggestions: 0, documents: 0, first: null })
    expect(textOf(html)).toBe('13 designs are being brought up to date The agent reads the documents and the code. You do not have to wait here. Adam Admin, 2 minutes ago.')
    expect(html).not.toContain('data-job-review')
  })

  test('its changes are ready: one press opens the review of all of them', () => {
    const html = draw()
    expect(textOf(html)).toContain('The changes for 13 designs are ready 14 changes wait in 6 documents. They count once somebody accepts them. Adam Admin, 2 minutes ago. Review 14 changes')
    expect(html).toContain('href="/o/acme/specs/SHOP/s/baskets/design?job=00000000-0000-4000-8000-000000000501"')
    expect(textOf(draw({}, false))).toContain('Read 14 changes')
    // the documents that they are in are outside of the reader's parts
    expect(draw({ first: null })).not.toContain('data-job-review')
  })

  test('what says the old thing too is named, each with its difference', () => {
    const html = draw({ others: [{ number: 3, document: requirement().document!, test: null }, { number: 4, document: null, test: 'TC-7' }, { number: 5, document: null, test: null }], moreOthers: 2 })
    expect(textOf(html)).toContain('These say the old thing too, and were not changed with them: Saved basket › Requirements Difference 3 TC-7 Difference 4 A document you cannot open Difference 5 2 more')
    expect(html).toContain('href="/o/acme/specs/SHOP/tests/cases/7"')
  })
})

describe('the offer', () => {
  const client = { call: () => new Promise(() => {}), events: () => ({ close() {} }) } as unknown as SpecsClient
  const checks = (o: Partial<DifferenceChecks> = {}): DifferenceChecks => ({ hasCode: true, pullRequests: false, merges: false, offer: { repositories: ['octo-org/shop'], isNew: true }, mayAnswer: true, people: [], ...o })
  const draw = (o: Partial<DifferenceChecks> = {}, at: 'list' | 'home' = 'home') => render(<ChecksOffer client={client} orgId={ORG_ID} projectId={PROJECT_ID} place={{ orgSlug: 'acme', projectKey: 'SHOP' }} checks={checks(o)} onAnswered={() => {}} at={at} />)

  test('asks with both checks ticked, what it costs, and three answers', () => {
    const html = draw()
    expect(textOf(html)).toContain('Shall I tell you when code and documents say different things? In octo-org/shop.')
    expect(html.match(/type="checkbox"[^>]*checked=""|checked=""[^>]*type="checkbox"/g)).toHaveLength(2)
    expect(textOf(html)).toEndWith('Working out what it costs… Yes Only on pull requests Not now')
  })

  test('one that is on already stands there with its tick and cannot be taken out', () => {
    const html = draw({ pullRequests: true })
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*data-checks-choose="pulls"/)
    expect(html).not.toMatch(/<input[^>]*disabled=""[^>]*data-checks-choose="merges"/)
    expect(textOf(html)).toContain('blocks nothing. It is on already.')
    expect(textOf(html)).toEndWith('Yes Only on pull requests Not now')
    // in the list, once it was answered, "only on pull requests" would change nothing
    expect(textOf(draw({ pullRequests: true, offer: { repositories: ['octo-org/shop'], isNew: false } }, 'list'))).toEndWith('Yes')
    // the other way round there is nothing to choose between
    expect(textOf(draw({ merges: true }))).toEndWith('Yes Not now')
  })

  test('comes by itself once, for who can say yes; the list has it for as long as something is off', () => {
    expect(draw({ offer: { repositories: ['octo-org/shop'], isNew: false } })).toBe('')
    expect(draw({ offer: null })).toBe('')
    expect(draw({ mayAnswer: false, people: ['Olivia Owner'] })).toBe('')
    const list = draw({ offer: { repositories: ['octo-org/shop'], isNew: false } }, 'list')
    expect(list).toContain('data-checks-offer="list"')
    // it was answered: there is nothing to put off again
    expect(list).not.toContain('data-checks-answer="not_now"')
  })

  test('who cannot say yes reads who can', () => {
    const html = draw({ mayAnswer: false, people: ['Olivia Owner', 'Adam Admin'] }, 'list')
    expect(textOf(html)).toBe('Nobody is told yet when code and documents say different things In octo-org/shop. Olivia Owner or Adam Admin can switch it on.')
    expect(html).not.toContain('<button')
    expect(textOf(draw({ mayAnswer: false }, 'list'))).toEndWith('An Owner or Admin of the project can switch it on.')
  })

  test('of many repositories three are named', () => {
    expect(textOf(draw({ offer: { repositories: ['a/1', 'a/2', 'a/3', 'a/4', 'a/5'], isNew: true } }))).toContain('In a/1, a/2, a/3, and 2 more.')
  })

  test('the month is known only when each ticked check is', () => {
    const cost = (pulls: number | null, merges: number | null): DifferenceChecksCost => ({ weeks: 4, merged: 23, pullRequests: { usd: pulls, perMonth: 9 }, merges: { usd: merges, perMonth: 23 }, basis: 'estimate', first: null })
    const both = { pullRequests: true, merges: true }
    expect(monthOf(cost(1.2, 2.8), both)).toBe(4)
    expect(monthOf(cost(null, 2.8), both)).toBeNull()
    expect(monthOf(cost(null, 2.8), { pullRequests: false, merges: true })).toBe(2.8)
    expect(monthOf(cost(0, 0), both)).toBe(0)
  })
})

describe('nothing waits for a decision', () => {
  const overview = (o: Partial<DifferenceOverview>): DifferenceOverview => ({
    items: [], nextCursor: null, counts: { mine: 0, waiting: 0, decided: 0, gone: 0 }, toPutRight: { code: 0, documents: 0 }, atWork: [], may: MAY, costPerDesignUsd: 0.02,
    checked: { at: '2026-12-21T08:46:00.000Z', commit: null, commitUrl: null, repository: null, pullRequest: null }, unread: [], ...o,
  })
  const org = { orgId: ORG_ID, slug: 'acme' } as never
  const checks = { state: 'ready', checks: null, problem: null, reload: () => {}, put: () => {} } as const
  const draw = (o: Partial<DifferenceOverview>) => render(<NothingWaits overview={overview(o)} checks={checks} org={org} project={project()} client={{} as SpecsClient} isPart={false} />)

  test('both say the same only when nothing that was decided is still to come', () => {
    expect(textOf(draw({}))).toStartWith('Code and documents say the same. Checked today')
    expect(textOf(draw({ toPutRight: undefined }))).toStartWith('Code and documents say the same.')
    const html = draw({ toPutRight: { code: 2, documents: 1 } })
    expect(textOf(html)).toStartWith('Nothing waits for a decision. 3 are decided, and the changes are still to come. In 2 the code has to change. In 1 the documents have to change. Last checked today')
    expect(textOf(html)).not.toContain('say the same')
    expect(html).toContain('?show=decided"')
    expect(textOf(draw({ toPutRight: { code: 1, documents: 0 } }))).toStartWith('Nothing waits for a decision. 1 is decided, and the change is still to come. In 1 the code has to change. Last checked')
  })

  test('a check of a pull request read only what that changes: the page does not say that all documents are like the code', () => {
    const checked = { ...overview({}).checked!, pullRequest: 214 }
    const html = draw({ checked })
    expect(textOf(html)).toMatch(/^No difference is open\. Checked today at .+That was the check of pull request 214\. It reads what the pull request changes, not every document\./)
    expect(textOf(html)).not.toContain('say the same')
    expect(html).not.toContain('data-differences-same')
    expect(textOf(draw({ checked, toPutRight: { code: 1, documents: 0 } }))).toStartWith('Nothing waits for a decision. 1 is decided')
  })

  test('decided before any check looked: nothing says that no check did, and with a repository that cannot be read nobody can say', () => {
    expect(textOf(draw({ checked: null, toPutRight: { code: 1, documents: 0 } }))).toBe('Nothing waits for a decision. 1 is decided, and the change is still to come. In 1 the code has to change. Show it')
    const unread = [{ repository: 'octo-org/shop', provider: 'github', why: 'no_access', since: NOW }] as unknown as DifferenceOverview['unread']
    expect(textOf(draw({ unread, toPutRight: { code: 1, documents: 0 } }))).toStartWith('Nobody can say now whether code and documents say the same.')
  })
})
