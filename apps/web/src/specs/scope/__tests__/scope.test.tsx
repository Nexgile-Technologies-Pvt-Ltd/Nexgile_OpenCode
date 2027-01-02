/**
 * SCP-11 in the web app: the columns of the Scope board with the line where it falls, what the cut changes, the forms and
 * what they send, and the words of a refusal. Rendered with `react-dom/server` and the real English strings; dragging, the
 * dialogs and the requests run in the browser (`e2e/specs/specs-scope.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, ReleaseScopeChange, SCOPE_LIMITS, SetScopeBody, type PlatformErrorCode } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { formatNumber } from '../../../format'
import { FrozenScope, frozenColumns, ScopeChangeRow } from '../frozen'
import { boardIn, changeOf, columnsOf, decisionText, faultText, formOf, movesOf, foundOn, namesOf, parseDays, placesOf, planFormOf, planOf, queryOf, rebaseForm, requirementName, scopeProblem, sumsOf, theirWords, titleWords, tooMuchMust } from '../model'
import { ScopeColumns } from '../ScopeBoard'
import { BoardPicker } from '../ScopePage'
import { CutPanel, PlanPanel, PlanToggle } from '../ScopePlanPanel'
import { board, DOCUMENT, id, key, requirement, SPEC, type Row } from './fixtures'

const noop = () => {}
const t = (k: string, values?: Record<string, unknown>) => en(k, values)
const refusal = (code: PlatformErrorCode, status: number, details = {}) => new PlatformApiError({ status, code, message: 'no', details })

/**
 * 10 days. By hand: 1 (3 days, 5 for them), 2 (1 day, value 1) = 4, then the should 3 (5 days) with 7 (1 day), "not now",
 * which it needs = 10. The line. 4 (2 days) does not fit any more; nothing is left, so nothing below it would fit.
 */
const ROWS: Row[] = [['1', 'must', 5, 'M'], ['2', 'must', 1, 1], ['3', 'should', 4, 5, ['7']], ['4', 'could', 3, 2], ['5', 'could', 5, null], ['6', null, null, null], ['7', 'not_now', null, 1], ['8', 'not_now', 2, 'L']]
const shape = (b: Parameters<typeof columnsOf>[0], moving?: Parameters<typeof columnsOf>[1]) => Object.fromEntries(columnsOf(b, moving).map((c) => [c.id, { above: c.cards.slice(0, c.above).map((x) => x.requirement.anchor), below: c.cards.slice(c.above).map((x) => x.requirement.anchor), apart: c.apart.map((x) => x.requirement.anchor), days: c.days }]))

describe('the columns', () => {
  test('in the order they are taken, with the line, the days, and those without an effort apart', () => {
    expect(shape(board(ROWS, 10))).toEqual({
      unsorted: { above: [], below: [], apart: ['6'], days: 0 },
      must: { above: ['1', '2'], below: [], apart: [], days: 4 },
      should: { above: ['3'], below: [], apart: [], days: 5 },
      could: { above: [], below: ['4'], apart: ['5'], days: 2 },
      not_now: { above: ['7', '8'], below: [], apart: [], days: 9 },
    })
    const cards = new Map(columnsOf(board(ROWS, 10)).flatMap((c) => [...c.cards, ...c.apart]).map((c) => [c.requirement.anchor, c]))
    expect(cards.get('7')).toMatchObject({ state: 'in', neededBy: key('3'), returns: true })
    expect([cards.get('4')!.state, cards.get('5')!.state, cards.get('8')!.state]).toEqual(['out', null, null])
  })

  test('without a number of days there is no line and no word about what fits', () => {
    const columns = columnsOf(board(ROWS))
    expect(columns.every((c) => c.above === c.cards.length)).toBe(true)
    expect(columns.flatMap((c) => c.cards).every((c) => c.state === null)).toBe(true)
  })

  test('the line is in "must" when not even that fits', () => {
    expect(shape(board([['1', 'must', 5, 6], ['2', 'must', 1, 6], ['3', 'should', 1, 1]], 6))).toMatchObject({ must: { above: ['1'], below: ['2'] }, should: { above: [], below: ['3'] } })
  })

  test('a card on its way stands where it is going, and nothing is said of it until the next board', () => {
    const moved = columnsOf(board(ROWS, 10), new Map([[key('1'), 'not_now' as const], [key('6'), 'must' as const]]))
    const [, must, , , notNow] = moved
    expect([must!.cards.map((c) => c.requirement.anchor), must!.apart.map((c) => c.requirement.anchor), must!.days]).toEqual([['2'], ['6'], 1])
    expect(notNow!.cards.find((c) => c.requirement.anchor === '1')).toMatchObject({ state: null, requirement: { importance: 'not_now' } })
  })

  test('a move back to "not sorted"', () => {
    expect(shape(board(ROWS, 10), new Map([[key('8'), null]])).unsorted).toEqual({ above: ['8'], below: [], apart: ['6'], days: 8 })
  })
})

const names = (b: ReturnType<typeof board>) => namesOf(b, t)
const columnsHtml = (b: ReturnType<typeof board>, editable = true, saving = new Set<string>()) =>
  render(<ScopeColumns columns={columnsOf(b)} names={names(b)} editable={editable} saving={saving} hrefOf={(c) => `/spec?place=${c.requirement.anchor}`} onMove={noop} onMoveTo={noop} onChange={noop} />)
const card = (html: string, anchor: string) => new RegExp(`<li[^>]*data-scope-card="${anchor}"[\\s\\S]*?</li>`).exec(html)![0]

describe('the board', () => {
  const b = board([...ROWS.slice(0, 6), requirement(['7', 'not_now', null, 1], { openItems: 2, saidBy: 'Sales <b>', title: '' }), requirement(['REQ-PAY-009', 'not_now', 2, 'L'])], 10)
  const html = columnsHtml(b)

  test('each column with its name, its number and its days', () => {
    expect([...html.matchAll(/data-scope-column="(\w+)" data-scope-count="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`)).toEqual(['unsorted:1', 'must:2', 'should:1', 'could:2', 'not_now:2'])
    expect(textOf(html)).toContain('Must 2 requirements')
    expect(textOf(html)).toContain('1 without an effort, not counted')
  })

  test('the line stands once, before what does not fit', () => {
    expect([...html.matchAll(/data-scope-line="(\w+)"/g)].map((m) => m[1])).toEqual(['could'])
    expect(html.indexOf('data-scope-line')).toBeLessThan(html.indexOf('data-scope-card="4"'))
  })

  test('a card says what was decided, by whom, and what it needs; its words are text', () => {
    expect(textOf(card(html, '1'))).toMatch(/^Requirement 1 ?: Title 1/)
    expect(textOf(card(html, '1'))).toContain('Value 5 · M, 3 days')
    expect(textOf(card(html, '2'))).toContain('Value 1 · 1 day')
    expect(textOf(card(html, '3'))).toContain('Needs Requirement 7')
    expect(textOf(card(html, '4'))).toContain('Does not fit')
    expect(card(html, '7')).toContain('Sales &lt;b&gt;')
    expect(textOf(card(html, '7'))).toContain('Needed by Requirement 3')
    expect(textOf(card(html, '7'))).toContain('2 open work items')
    expect(textOf(card(html, 'REQ-PAY-009'))).toMatch(/^REQ-PAY-009 ?: Title/)
    expect(card(html, 'REQ-PAY-009')).toContain('href="/spec?place=REQ-PAY-009"')
  })

  test('two documents may each have a "Requirement 1": what a card, a button and a message say names the document', () => {
    const [other, theirs] = [id(3), id(4)]
    const both = [requirement(['1', 'must', 5, 'M', ['2']]), requirement(['2', 'must', 1, 1]), requirement(['1', 'should', 1, 1], { key: key('1', other), documentId: other, specId: theirs, needs: [key('1'), key('2', other)] }), requirement(['2', 'could', 1, 1], { key: key('2', other), documentId: other, specId: theirs })]
    const shared = board(both, 10, { specs: [{ id: SPEC, slug: 'checkout', title: 'Checkout' }, { id: theirs, slug: 'basket', title: 'Basket' }] })
    const said = columnsHtml(shared) // what is needed stands first
    expect([...said.matchAll(/aria-label="Change ([^"]+)"/g)].map((m) => m[1])).toEqual(['Requirement 2 (Checkout)', 'Requirement 1 (Checkout)', 'Requirement 1 (Basket)', 'Requirement 2 (Basket)'])
    // what a card needs in its own document has the short name; of another one it says which
    const needs = [...said.matchAll(/data-scope-needs="\d">([^<]+)</g)].map((m) => m[1])
    expect(needs).toEqual(['Needs Requirement 2', 'Needs Requirement 1 (Checkout), Requirement 2'])
    expect([...names(shared).values()].map((n) => n.name)).toEqual(['Requirement 1', 'Requirement 2', 'Requirement 1', 'Requirement 2'])
  })

  test('each card has its two buttons with the requirement in their names; a reader has none', () => {
    expect(card(html, '1')).toContain('aria-label="Move to… Requirement 1"')
    expect(card(html, '1')).toContain('aria-label="Change Requirement 1"')
    const read = columnsHtml(b, false)
    expect(read).not.toContain('data-scope-move=')
    expect(read).not.toContain('data-scope-change=')
    expect(read).not.toContain('cursor-grab')
  })

  test('one that is being saved cannot be moved again', () => {
    const busy = card(columnsHtml(b, true, new Set([key('1')])), '1')
    expect(busy).toContain('aria-busy="true"')
    expect((busy.match(/disabled=""/g) ?? []).length).toBe(2)
  })

  test('a long column shows its first 50 cards and says how many more there are', () => {
    const many = columnsHtml(board([...Array.from({ length: 60 }, (_, i): Row => [String(i + 1), 'must', 1, 1]), ['99', 'must', 1, null]]))
    expect((many.match(/data-scope-card=/g) ?? []).length).toBe(50)
    expect(many).toContain('data-scope-more="11"')
    expect(textOf(many)).toContain('Show 11 more')
  })

  test('QAL: looked for by number, title, document and who said it; each column says how many of how many, and the line stays', () => {
    const wanted = board([requirement(['1', 'must', 5, 1], { title: 'Pay back in days' }), requirement(['2', 'must', 5, 12], { title: 'Pay \\[later\\]', saidBy: 'Élodie' }), requirement(['REQ-PAY-009', 'could', 1, null], { title: 'Log' })], 10)
    const find = (q: string) => [...(foundOn(wanted, q, t) ?? ['all'])].map((k) => k.slice(k.indexOf(' ') + 1))
    expect([find(''), find('  '), find('DAYS pay'), find('[later]'), find('elodie'), find('req-pay'), find('Requirement 2'), find('nowhere')]).toEqual([['all'], ['all'], ['1'], ['2'], ['2'], ['REQ-PAY-009'], ['2'], []])
    const shown = (q: string) => render(<ScopeColumns columns={columnsOf(wanted)} names={names(wanted)} found={foundOn(wanted, q, t)} editable saving={new Set()} hrefOf={() => '/spec'} onMove={noop} onMoveTo={noop} onChange={noop} />)
    const later = shown('later')
    expect([...later.matchAll(/data-scope-card="([^"]+)"/g)].map((m) => m[1])).toEqual(['2'])
    // it does not fit: the line stands before it, though what is above the line is not shown
    expect(later.indexOf('data-scope-line="must"')).toBeGreaterThan(0)
    expect(later.indexOf('data-scope-line="must"')).toBeLessThan(later.indexOf('data-scope-card="2"'))
    expect(textOf(later)).toContain('Must 1 of 2')
    expect(textOf(later)).toContain('Could 0 of 1')
    expect(textOf(later)).toContain('Nothing here has these words.')
    expect(shown('back')).not.toContain('data-scope-line="must"')
    expect(textOf(shown(''))).not.toContain(' of 2')
  })

  test('QAL: of the found ones, too, a column shows 50 and offers the rest', () => {
    const many = board(Array.from({ length: 120 }, (_, i) => requirement([String(i + 1), 'must', 1, 1], { title: i % 2 ? 'Refund' : 'Export' })))
    const html = render(<ScopeColumns columns={columnsOf(many)} names={names(many)} found={foundOn(many, 'refund', t)} editable={false} saving={new Set()} hrefOf={() => '/spec'} onMove={noop} onMoveTo={noop} onChange={noop} />)
    expect((html.match(/data-scope-card=/g) ?? []).length).toBe(50)
    expect(html).toContain('data-scope-more="10"')
    expect(textOf(html)).toContain('Must 60 of 120')
  })

  test('the name of a requirement, and of the spec where a board has several', () => {
    expect(faultText({ key: 'specs.scope.form.tooMany', values: { max: 100_000 } }, t, formatNumber)).toBe('Write at most 100,000 days.')
    expect([titleWords('Pay \\[later\\] with **care** \\<b\\>'), titleWords('')]).toEqual(['Pay [later] with care <b>', ''])
    expect([requirementName('3', t), requirementName('REQ-A-001', t)]).toEqual(['Requirement 3', 'REQ-A-001'])
    const two = board([requirement(['1', 'must', 1, 1]), requirement(['1', 'must', 1, 1], { key: key('1', id(8)), documentId: id(8), specId: id(9) })], 5, { specs: [{ id: SPEC, slug: 'a', title: 'Alpha' }, { id: id(9), slug: 'b', title: 'Beta' }] })
    expect([...names(two).values()].map((n) => n.spec)).toEqual(['Alpha', 'Beta'])
    expect(names(board(ROWS)).get(key('1'))!.spec).toBeNull()
    // "Requirement 1, link. Requirement 1, link"
    const drawn = (b: typeof two) => render(<ScopeColumns columns={columnsOf(b)} names={names(b)} editable={false} saving={new Set()} hrefOf={() => '/r'} onMove={noop} onMoveTo={noop} onChange={noop} />)
    expect([...drawn(two).matchAll(/aria-description="([^"]*)"[^>]*data-scope-link/g)].map(([, said]) => said)).toEqual(['Alpha', 'Beta'])
    expect(drawn(board(ROWS))).not.toContain('aria-description')
  })
})

describe('the plan and the cut', () => {
  const plan = (b: ReturnType<typeof board>, editable = true) => render(<PlanPanel board={b} editable={editable} names={names(b)} releasesHref="/releases" onPlan={async () => {}} onStale={noop} />)
  const cut = (b: ReturnType<typeof board>, editable = true) => render(<CutPanel board={b} editable={editable} names={names(b)} busy={false} problem={null} onTake={noop} onUndo={noop} />)

  test('how much is planned of the days there are, what is not counted, and too much "must"', () => {
    const said = textOf(plan(board([...ROWS, ['9', 'must', 3, 20]], 10)))
    expect(said).toContain('Must, should and could together: 31 days of 10 days.')
    expect(said).toContain('That is 21 days too many.')
    expect(said).toContain('1 requirement has no effort and is not counted.')
    expect(said).toContain('1 requirement is not sorted yet.')
    // 24 of 31 days: 77.4 %
    expect(said).toContain('“Must” takes 78% of the days, which is more than the 60% this project wants.')
    const fine = plan(board(ROWS, 40))
    expect(fine).not.toContain('data-scope-over')
    expect(fine).not.toContain('data-scope-must')
    expect(tooMuchMust(sumsOf(board([['1', 'must', 1, 6], ['2', 'could', 1, 4]])), { mustShare: 60 })).toBeNull()
    expect(tooMuchMust(sumsOf(board([['1', 'must', 1, null]])), { mustShare: 60 })).toBeNull()
  })

  test('without days it asks for them; a reader sees text and no field', () => {
    expect(textOf(plan(board(ROWS)))).toContain('Write how many days there are, and the board shows what fits.')
    expect(cut(board(ROWS))).toBe('')
    // whoever may not write a number is not asked for one (#1121)
    const none = textOf(plan(board(ROWS), false))
    expect(none).toContain('Must, should and could take')
    expect(none).not.toContain('Write how many days there are')
    expect(none).toContain('Nobody has said yet how many days there are.')
    const read = plan(board(ROWS, 10, { plan: { capacityDays: 10, until: '2027-03-31' } }), false)
    expect(read).not.toContain('<input')
    expect(textOf(read)).toContain('Available: 10 days.')
    expect(read).toContain('data-scope-date="2027-03-31"')
    expect(textOf(read)).toContain('31, 2027')
  })

  test('a release has its own date, with the way to change it', () => {
    const html = plan(board(ROWS, 10, { of: { type: 'release', id: id(5), title: 'June' }, plan: { capacityDays: 10, until: '2027-06-01' } }))
    expect(html).not.toContain('type="date"')
    expect(html).toContain('href="/releases"')
    expect(textOf(html)).toContain('The release is planned for Jun 1, 2027.')
    expect(textOf(plan(board(ROWS, 10, { of: { type: 'release', id: id(5), title: 'June' } })))).toContain('The release has no date yet.')
  })

  test('what the cut changes, with why something comes back', () => {
    const b = board(ROWS, 10)
    expect(movesOf(b, false)).toEqual([{ key: key('7'), from: 'not_now', to: 'should' }, { key: key('4'), from: 'could', to: 'not_now' }])
    const said = textOf(cut(b))
    expect(said).toContain('4 requirements fit and take 10 days. 1 does not. Left over: 0 days.')
    expect(said).toContain('Requirement 7: Not now becomes Should, because Requirement 3 needs it')
    expect(said).toContain('Requirement 4: Could becomes Not now')
    expect(cut(b)).toContain('data-scope-take=""')
    expect(cut(b, false)).not.toContain('data-scope-take=""')
  })

  test('nothing to cut, one below the line that would still fit, and one whose effort nobody knows', () => {
    expect(textOf(cut(board([['1', 'must', 1, 3]], 10)))).toContain('Everything that is planned fits. There is nothing to cut.')
    expect(cut(board([['1', 'must', 1, 3]], 10))).not.toContain('data-scope-take=""')
    const also = cut(board([['1', 'must', 1, 3], ['2', 'should', 5, 9], ['3', 'could', 1, 2], ['4', 'must', 1, null, ['2']]], 10))
    expect(textOf(also)).toContain('Keep the one below the line that would still fit (2 days)')
    expect(textOf(also)).toContain('Requirement 4 has no effort and needs Requirement 2, which does not fit.')
  })

  test('the way back from a cut is there while something was moved by one', () => {
    const b = board([requirement(['1', 'not_now', 1, 1], { cutFrom: 'could' }), requirement(['2', 'must', 1, 1])], 10)
    expect(textOf(cut(b))).toContain('Take the cut back (1 requirement)')
    expect(cut(b)).toContain('data-scope-undo="1"')
    expect(cut(board(ROWS, 10))).not.toContain('data-scope-undo')
  })
})

describe('the button that opens the plan and the cut', () => {
  const toggle = (b: ReturnType<typeof board>, isOpen = false) => render(<PlanToggle board={b} panel="plan" isOpen={isOpen} onToggle={noop} />)
  const words = (b: ReturnType<typeof board>) => textOf(toggle(b)).replace(/\s+/g, ' ').trim()

  test('says how many days there are, how many are planned of them, what is too much and how many fit', () => {
    expect(words(board(ROWS))).toBe('Days and date no days entered yet')
    // 4 and 5 days, and 2 of "could"
    expect(words(board(ROWS, 10))).toBe('Days and date 11 of 10 days 1 day too many 4 of 5 fit')
    expect(words(board([['1', 'must', 5, 1]], 1))).toContain('1 of 1 day')
    expect(words(board([['1', 'should', 5, 1], ['2', 'must', 5, 0.5]], 2.5))).toBe('Days and date 1.5 of 2.5 days')
  })

  test('says that "must" takes too much, unless there is too much of everything', () => {
    expect(words(board([['1', 'must', 5, 9], ['2', 'could', 1, 1]], 20))).toBe('Days and date 10 of 20 days “must” takes 90%')
    expect(words(board([['1', 'must', 5, 9], ['2', 'could', 1, 1]], 5))).not.toContain('takes')
    expect(words(board([['1', 'must', 5, 9]]))).toContain('“must” takes 100%')
  })

  test('is a button that says whether the panel is open', () => {
    expect(toggle(board(ROWS))).toContain('aria-expanded="false" aria-controls="plan"')
    expect(toggle(board(ROWS), true)).toContain('aria-expanded="true" aria-controls="plan"')
  })
})

describe('the forms', () => {
  test('days as people write them', () => {
    expect(['3', ' 2.5 ', '2,5', '0.01', ''].map((s) => parseDays(s, 100))).toEqual([{ days: 3 }, { days: 2.5 }, { days: 2.5 }, { days: 0.01 }, { days: null }])
    expect(['0', '-1', 'x', '1e3', '101', '1.234', '1.2.3', '٣', '1 000'].map((s) => 'fault' in parseDays(s, 100))).toEqual(Array(9).fill(true))
    expect(parseDays('0', 100, 0)).toEqual({ days: 0 })
    expect(planOf({ days: '40', until: '2027-01-01' })).toEqual({ plan: { capacityDays: 40, until: '2027-01-01' } })
    expect(planOf(planFormOf({ capacityDays: null, until: null }))).toEqual({ plan: { capacityDays: null, until: null } })
    expect('fault' in planOf({ days: String(SCOPE_LIMITS.capacityDaysMax + 1), until: '' })).toBe(true)
  })

  const b = board(ROWS)
  const places = placesOf(b)
  const [one] = b.requirements

  test('only what the person changed is sent, with what stood there', () => {
    expect(changeOf(one!, formOf(one!), places)).toEqual({ body: null, faults: {} })
    const { body } = changeOf(one!, { ...formOf(one!), importance: 'could', effort: 'days', days: '2,5', saidBy: '  Sales   team ', needs: [key('2'), key('4')] }, places)
    expect(SetScopeBody.safeParse(body).success).toBe(true)
    expect(body).toEqual({
      documentId: DOCUMENT,
      anchor: '1',
      title: 'Title 1',
      set: { importance: 'could', effort: { days: 2.5 }, saidBy: 'Sales team' },
      was: { importance: 'must', effort: { size: 'M' }, saidBy: null },
      addNeeds: [{ documentId: DOCUMENT, anchor: '2', title: 'Title 2' }, { documentId: DOCUMENT, anchor: '4', title: 'Title 4' }],
      removeNeeds: [],
    })
    const three = b.requirements[2]!
    expect(changeOf(three, { ...formOf(three), effort: 'none', needs: [] }, places).body).toMatchObject({ set: { effort: null }, was: { effort: { days: 5 } }, addNeeds: [], removeNeeds: [{ anchor: '7' }] })
  })

  test('what is wrong is said at its field, and nothing is sent', () => {
    const fault = (over: Partial<ReturnType<typeof formOf>>) => changeOf(one!, { ...formOf(one!), ...over }, places)
    expect(fault({ effort: 'days', days: '' })).toEqual({ body: null, faults: { days: { key: 'specs.scope.form.daysMissing' } } })
    expect(fault({ effort: 'days', days: '0' }).faults.days?.key).toBe('specs.scope.form.tooFew')
    expect(fault({ saidBy: 'x'.repeat(SCOPE_LIMITS.saidByChars + 1) }).faults.saidBy?.values).toEqual({ max: SCOPE_LIMITS.saidByChars })
    // days left in the field of an effort that is a size do not matter
    expect(fault({ effort: 'S', days: 'nonsense' }).body).toMatchObject({ set: { effort: { size: 'S' } } })
  })

  test('somebody else was first: their words come in, this person’s own stay', () => {
    const mine = { ...formOf(one!), importance: 'should' as const, needs: [key('2')] }
    const theirs = requirement(['1', 'could', 2, 'S', ['4']], { saidBy: 'The board' })
    expect(rebaseForm(mine, one!, theirs)).toEqual({ importance: 'should', value: 2, effort: 'S', days: '', saidBy: 'The board', needs: [key('4'), key('2')] })
    // only what both changed is said: the value is theirs alone, the needs are put together
    expect(theirWords(mine, one!, theirs, t, formatNumber)).toEqual({ importance: 'Could' })
    expect(theirWords({ ...formOf(one!), effort: 'days', days: '4', saidBy: 'Me' }, one!, theirs, t, formatNumber)).toEqual({ effort: 'S, 1 day', saidBy: 'The board' })
    expect(theirWords({ ...formOf(one!), value: 3 }, one!, { ...one!, value: null, effort: null, days: null }, t, formatNumber)).toEqual({ value: 'Not said' })
    // both chose the same: there is nothing to say
    expect(theirWords({ ...formOf(one!), importance: 'could' }, one!, theirs, t, formatNumber)).toEqual({})
    // one this person took away stays away, although the other one still has it
    const three = b.requirements[2]!
    expect(rebaseForm({ ...formOf(three), needs: [] }, three, { ...three, value: 1 })).toMatchObject({ value: 1, needs: [] })
  })

  test('the words of a refusal', () => {
    const problem = (code: PlatformErrorCode, status: number, details = {}) => scopeProblem(refusal(code, status, details))
    expect(problem('stale_revision', 409, { reason: 'changed' })).toMatchObject({ key: 'specs.scope.errors.stale', stale: true })
    expect(problem('stale_revision', 409, { reason: 'requirement_gone' })).toMatchObject({ key: 'specs.scope.errors.gone', stale: true })
    expect(problem('scope_need_invalid', 422, { reason: 'loop' }).key).toBe('specs.scope.errors.loop')
    expect(problem('scope_need_invalid', 422, { reason: 'itself' }).key).toBe('specs.scope.errors.itself')
    expect(problem('limit_reached', 422, { limit: 'needs_per_requirement' })).toMatchObject({ values: { max: SCOPE_LIMITS.needs } })
    // a try again helps nobody: the release has a view of its own with what was decided
    expect(problem('release_frozen', 409)).toEqual({ key: 'specs.releases.errors.frozen', frozen: true })
    for (const [code, status] of [['forbidden', 403], ['not_found', 404], ['feature_disabled', 403], ['internal', 500]] as const) expect(en(problem(code, status).key), code).not.toContain('specs.')
  })
})

describe('which board', () => {
  test('from the address', () => {
    expect(boardIn(`?release=${id(1)}`)).toEqual({ type: 'release', id: id(1) })
    expect(boardIn(`?spec=${id(2)}&x=1`)).toEqual({ type: 'spec', id: id(2) })
    expect([boardIn(''), boardIn('?spec=')]).toEqual([null, null])
    expect([queryOf({ type: 'spec', id: 'a' }), queryOf({ type: 'release', id: 'b' })]).toEqual([{ specId: 'a' }, { releaseId: 'b' }])
  })
  test('the planned releases before the specs, and one that is in neither list', () => {
    const picker = (of: Parameters<typeof BoardPicker>[0]['of'], title: string | null = null) => render(<BoardPicker of={of} title={title} releases={[{ id: id(5), name: 'June <1>' }]} specs={[{ id: id(2), title: 'Checkout' }]} onChoose={noop} />)
    const html = picker({ type: 'spec', id: id(2) })
    expect(html.indexOf('June &lt;1&gt;')).toBeLessThan(html.indexOf('Checkout'))
    expect((html.match(/<option/g) ?? []).length).toBe(2)
    expect(textOf(picker({ type: 'spec', id: id(9) }, 'Far away'))).toContain('Far away')
    expect(textOf(picker({ type: 'release', id: id(9) }))).toContain('Not in the list')
  })
})

describe('where nobody changes it any more', () => {
  const decided = { importance: 'must' as const, value: 4, effort: { size: 'M' as const }, days: 3 }
  test('a decision in one line', () => {
    expect(decisionText(decided, t, formatNumber)).toBe('Must · Value 4 · M, 3 days')
    expect(decisionText({ importance: null, value: null, effort: null, days: null }, t, formatNumber)).toBe('Not sorted yet')
    expect(decisionText({ importance: 'not_now', value: null, effort: { days: 0.5 }, days: 0.5 }, t, formatNumber)).toBe('Not now · 0.5 days')
  })
  test('a frozen release: by importance, only the columns that hold something', () => {
    const scope = [{ ...decided, documentId: DOCUMENT, specId: SPEC, anchor: '1', title: 'Pay', saidBy: 'Sales' }, { importance: 'not_now' as const, value: null, effort: null, days: null, documentId: DOCUMENT, specId: SPEC, anchor: '2', title: 'Points' }]
    expect(frozenColumns(scope).map((c) => [c.id, c.items.length, c.days])).toEqual([['must', 1, 3], ['not_now', 1, 0]])
    const html = render(<FrozenScope contents={{ requirementScope: scope, specs: [] }} documentPath={(d) => `/frozen/${d}`} />)
    expect(textOf(html)).toMatch(/Requirement 1 ?: Pay/)
    expect(textOf(html)).toContain('Value 4 · M, 3 days · Said by Sales')
    expect(html).toContain(`href="/frozen/${DOCUMENT}"`)
  })
  test('a comparison: before and after, and nothing decided', () => {
    const change = ReleaseScopeChange.parse({ documentId: DOCUMENT, spec: { id: SPEC, title: 'Checkout' }, id: '2', title: 'Points', from: null, to: { importance: 'not_now', value: null, effort: null, days: null } })
    expect(textOf(render(<ScopeChangeRow change={change} />))).toMatch(/Requirement 2 ?: Points · Checkout.*Before: nothing decided.*After: Not now/)
  })
})
