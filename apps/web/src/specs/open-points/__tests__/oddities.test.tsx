/**
 * IMP-7 in the web app, without a browser: the page of an oddity for each role and state (who relies on it, where the
 * code does it, until when it stays, the test that holds it), the list Oddities with its filters, what the forms send,
 * and each refusal's sentence.
 * The dialogs and the presses are checked in a browser (`e2e/specs/specs-oddities.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { CreateOpenPointBody, ListOpenPointsQuery, OPEN_POINT_LIMITS, OpenPoint, UpdateOpenPointBody, type OpenPointBug, type OpenPointCode, type OpenPointEvent, type RuleFixStage } from '@nexgile/platform-client'
import { ALLOWED, en, render, textOf } from '../../__tests__/fixtures'
import { eventWords, hasVerdict, kindsOf, mayChangeAfter, NO_FILTERS, pointFiltersOf, pointFiltersSearch, pointListQuery, pointProblem, pointRights, statesOf, withKind } from '../model'
import { textFaults } from '../OddityDialogs'
import { OddityCode, ReliedOnBy, TestOfPoint, untilKey, UntilText } from '../oddity-parts'
import { PointView, type PointViewProps } from '../OpenPointPage'
import { PointFiltersBar, PointsSection } from '../OpenPointsPage'
import { checkPlace, emptyPlace, linesOf, mayAddPlace, placeBodies, placeOf, placesChanged, placesSound, placeWords } from '../places'
import { refusedPlaces } from '../PlaceFields'
import { FixState } from '../RuleOfPoint'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = id(1)
const NOW = new Date(2026, 11, 23, 12).getTime()
const T0 = '2026-12-20T10:00:00.000Z'
const AT = { orgId: id(9), orgSlug: 'acme-dev', projectKey: 'OXC' }
const TITLE = 'The order export has the customer number after the total.'
const WHO = '40 customers read the file by position.'
const RIGHT = 'The customer number is the first column.'
const noop = () => {}
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

const code = (over: Partial<OpenPointCode> = {}): OpenPointCode => ({ repository: 'acme/hello-world', isConnected: true, path: 'src/export/orders.ts', lineFrom: 2, lineTo: 4, commit: 'abcdef0123456789', text: 'const COLUMNS = [\n  "total",\n  "customer",', url: 'https://github.com/acme/hello-world/blob/abcdef0/src/export/orders.ts#L2-L4', ...over })
const bug = (over: Partial<OpenPointBug> = {}): OpenPointBug => ({ id: id(70), number: 31, key: 'BUG-31', title: 'The order export is wrong', status: 'unresolved', workItems: [], ...over })
const point = (over: Partial<OpenPoint> = {}): OpenPoint =>
  OpenPoint.parse({
    id: id(30), projectId: id(3), number: 12, key: 'OP-12', kind: 'oddity', state: 'open', title: TITLE, note: 'Every other export starts with it.', assumed: null, howToCheck: null, ifWrong: null, rule: null, verdict: null, fix: null,
    reliedOnBy: WHO, code: [code()], test: null, ownerId: null, ownerName: null, dueOn: null, decision: null, sides: [], links: [], source: 'person', createdBy: ME, createdByName: 'Mia Member', createdAt: T0, updatedAt: T0, ...over,
  })
const decided = (text: string) => ({ sideId: null, decision: text, reason: 'They would all have to change.', by: id(2), byName: 'Eddie Editor', at: T0 })
const kept = (over: Partial<OpenPoint> = {}) => point({ state: 'decided', verdict: 'keep', decision: decided(TITLE), ...over })
const fixed = (stage: RuleFixStage, of: OpenPointBug | null = bug(), over: Partial<OpenPoint> = {}) => point({ state: 'decided', verdict: 'fix', decision: decided(RIGHT), fix: { stage, bug: of }, ...over })

const [editor, commenter, viewer] = [pointRights(ALLOWED.editor), pointRights(ALLOWED.commenter), pointRights(ALLOWED.viewer)]
const show = (p: OpenPoint, props: Partial<PointViewProps> = {}) =>
  render(<PointView at={AT} detail={{ point: p, history: [], log: null, tests: [], oldDifference: null }} me={ME} rights={editor} members={[]} now={NOW} busy={false} problem={null} commentProblem={null} said="" agentOn onAccept={noop} onLog={noop} onAskAgent={noop} onOpen={noop} onChange={noop} onUnlink={noop} onComment={async () => true} {...props} />)
const actions = (markup: string) => [...markup.matchAll(/data-point-action="([a-z-]+)"/g)].map((m) => m[1])

describe('the page of an oddity', () => {
  test('what the product does, why it looks wrong, who relies on it and where the code does it; no sides', () => {
    const markup = show(point())
    for (const words of ['Oddity', TITLE, 'Every other export starts with it.', 'Who relies on it', WHO, 'Where the code does it', 'src/export/orders.ts, lines 2 to 4', 'acme/hello-world', 'commit abcdef0', '"customer",']) expect(textOf(markup)).toContain(words)
    expect(markup).toContain('href="https://github.com/acme/hello-world/blob/abcdef0/src/export/orders.ts#L2-L4"')
    for (const none of ['data-point-sides', 'data-point-rule', 'What speaks against it']) expect(markup).not.toContain(none)
  })

  test('who decides: an editor; a commenter, a viewer and everybody while it is turned off do not', () => {
    expect(actions(show(point()))).toEqual(['keep', 'fix', 'unknown', 'dismiss', 'edit', 'link'])
    // it is answered at once: to keep it in the list answers nothing (QAL-1)
    expect(actions(show(point({ state: 'proposed', source: 'agent' })))).toEqual(['keep', 'fix', 'unknown', 'accept', 'dismiss', 'edit', 'link'])
    expect(actions(show(point(), { rights: commenter }))).toEqual(['edit', 'link'])
    expect(actions(show(point({ createdBy: id(2) }), { rights: commenter }))).toEqual(['link'])
    expect(actions(show(point(), { rights: viewer }))).toEqual([])
    // the page still reads and dismisses it
    expect(actions(show(point(), { odditiesOn: false }))).toEqual(['dismiss', 'edit', 'link'])
    // decisions about rules are another switch
    expect(actions(show(point(), { rulesOn: false }))).toContain('keep')
  })

  test('a proposal says what an editor has to say about it', () => {
    const proposed = point({ state: 'proposed', source: 'agent' })
    expect(textOf(show(proposed))).toContain('Dismiss it if nobody can rely on it.')
    expect(textOf(show(proposed, { rights: viewer }))).toContain('An editor of the project decides whether somebody may rely on it.')
  })

  test('kept: the reason and until when; only who, where and the date can change afterwards, by an editor', () => {
    const markup = show(kept({ dueOn: '2027-06-30' }))
    for (const words of ['Kept on purpose', TITLE, 'Why: They would all have to change.', 'Eddie Editor', 'It stays until Jun 30, 2027.', 'It stays until']) expect(textOf(markup)).toContain(words)
    expect(actions(markup)).toEqual(['reopen', 'edit', 'log', 'link'])
    expect(textOf(markup)).toContain('Change who relies on it, and where it is')
    expect(markup).toContain('data-point-due-input')
    expect(markup).not.toContain('data-point-owner-select')
    for (const other of [{ rights: commenter }, { rights: viewer }, { odditiesOn: false }]) {
      const theirs = show(kept({ dueOn: '2027-06-30' }), other)
      expect(actions(theirs)).not.toContain('edit')
      expect(theirs).not.toContain('data-point-due-input')
      expect(textOf(theirs)).toContain('It stays until Jun 30, 2027.')
    }
  })

  test('to be fixed: what is right under its own heading, and what the bug means for it', () => {
    const markup = show(fixed('bug', bug(), { dueOn: '2027-01-15' }), { fixing: render(<FixState point={fixed('bug')} at={AT} busy={false} onFileBug={null} onPromote={null} onWording={null} />) as never })
    for (const words of [`To be fixed: this is right ${RIGHT}`, 'To be fixed by Jan 15, 2027.', 'Fixed by']) expect(textOf(markup)).toContain(words)
    const say = (stage: RuleFixStage) => textOf(render(<FixState point={fixed(stage)} at={AT} busy={false} onFileBug={noop} onPromote={null} onWording={noop} />))
    expect(say('bug')).toContain('Until the bug is resolved, whoever changes these files is told of it.')
    expect(say('declined')).toContain('The bug was declined, so the product goes on as it is.')
    expect(say('done')).toContain('The bug is resolved.')
    expect(say('no_bug')).toContain('No bug is filed for this.')
    // no document has words of it that would have to follow
    for (const stage of ['bug', 'declined', 'done'] as const) expect(say(stage)).not.toMatch(/rule|document/i)
  })

  test('nobody said who relies on it, no file, a file nobody could read, a repository that is gone, a whole file', () => {
    const none = textOf(show(point({ reliedOnBy: null, code: [] })))
    expect(none).toContain('Nobody has said yet who relies on it.')
    expect(none).toContain('No file is named, so nobody who changes the code is warned.')
    const unread = textOf(render(<OddityCode code={[code({ commit: null, text: null, url: null })]} />))
    expect(unread).toContain('This file could not be read when it was named, so nobody checked that it is there.')
    const gone = textOf(render(<OddityCode code={[code({ isConnected: false, commit: null, text: null, url: null })]} />))
    expect(gone).toContain('This repository is no longer connected to the project, so nobody who changes the file is warned.')
    expect(gone).not.toContain('is told of this entry')
    expect(gone).not.toContain('could not be read')
    const whole = textOf(render(<OddityCode code={[code({ lineFrom: null, lineTo: null, text: null })]} />))
    expect(whole).toContain('the whole file')
    expect(whole).not.toMatch(/lines/i)
  })

  test('for a guest of the project: that there is a place in the code, not which; nothing where there is none', () => {
    const markup = show(point({ code: [], hidesCode: true }), { isGuest: true })
    expect(textOf(markup)).toContain('It has a place in the code. The code is for members only.')
    expect(markup).toContain('data-point-code-hidden="true"')
    for (const none of ['No file is named', 'src/', 'acme/hello-world']) expect(textOf(markup)).not.toContain(none)
    const bare = textOf(show(point({ code: [] }), { isGuest: true }))
    for (const none of ['Where the code does it', 'The code is for members only.', 'No file is named']) expect(bare).not.toContain(none)
    // a member of the same project, where somebody named no file, is told so
    expect(textOf(show(point({ code: [] })))).toContain('No file is named')
  })

  test('words are text, whatever they look like', () => {
    const markup = show(point({ title: '<img src=x onerror=alert(1)>', reliedOnBy: '<b>all</b>', code: [code({ text: '</pre><script>x</script>' })] }))
    for (const raw of ['<img src=x', '<b>all', '<script>']) expect(markup).not.toContain(raw)
  })
})

describe('until when', () => {
  test('of what stays and what is to be fixed, and once the day is over; an undecided one has a due date as any point', () => {
    const say = (p: OpenPoint) => textOf(render(<UntilText point={p} now={NOW} />))
    expect(say(kept({ dueOn: '2026-12-23' }))).toBe('It stays until Dec 23, 2026.')
    expect(say(kept({ dueOn: '2026-12-22' }))).toBe('It was to stay until Dec 22, 2026. Open the entry again to decide what happens now.')
    expect(say(fixed('bug', bug(), { dueOn: '2026-12-22' }))).toBe('It was to be fixed by Dec 22, 2026.')
    // what is fixed is not late any more
    expect(untilKey(fixed('done', bug({ status: 'resolved' }), { dueOn: '2026-12-22' }), NOW)).toBe('specs.oddities.until.fix')
    for (const p of [kept(), point({ dueOn: '2027-01-01' }), point({ state: 'dismissed', dueOn: '2027-01-01' }), point({ state: 'open', verdict: 'unknown', dueOn: '2027-01-01' })]) expect(untilKey(p, NOW)).toBeNull()
  })
})

describe('the test that holds it', () => {
  const held = (p: OpenPoint, onMake: (() => void) | null = noop) => render(<TestOfPoint point={p} at={AT} busy={false} onMake={onMake} />)
  test('a button for people who may make work items, then the item with its status; only of what is kept', () => {
    expect(textOf(held(kept()))).toBe('No test holds this yet, so a change could break it unseen. Plan a test that holds it')
    expect(held(kept(), null)).toBe('')
    const item = held(kept({ test: { item: 'OXC-7', status: 'done' } }), null)
    expect(item).toContain('href="/o/acme-dev/specs/OXC/items/OXC-7"')
    expect(textOf(item)).toBe('A test that holds it is planned in OXC-7 (Done)')
    for (const p of [point(), fixed('bug'), point({ kind: 'contradiction' })]) expect(held(p)).toBe('')
  })
})

describe('the list Oddities', () => {
  const list = (points: OpenPoint[], over: Record<string, unknown> = {}) => render(<PointsSection view="oddities" list={{ status: 'ready', items: points, counts: { open: points.length, proposed: 0, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 }, nextCursor: null, loadingMore: false, moreError: null }} filters={NO_FILTERS} at={AT} now={NOW} mayAdd={false} onMore={noop} onRetry={noop} {...over} />)

  test('a row: what it does, why it looks wrong, who relies on it, where, and what was decided until when', () => {
    const text = textOf(list([kept({ dueOn: '2027-06-30', code: [code(), code({ path: 'src/a.ts', lineFrom: 7, lineTo: 7 }), code({ path: 'src/b.ts', lineFrom: null, lineTo: null })] })]))
    for (const words of ['OP-12', TITLE, 'Every other export starts with it.', `Who relies on it : ${WHO}`, 'src/export/orders.ts, lines 2 to 4; src/a.ts, line 7', 'and 1 more', 'It stays until Jun 30, 2027.']) expect(text).toContain(words)
    expect(text).not.toContain('src/b.ts')
    // a row of the list of all points says it too, and an assumption has none of it
    expect(textOf(list([point()], { view: null }))).toContain(`Who relies on it : ${WHO}`)
    expect(render(<ReliedOnBy point={point({ kind: 'assumption', reliedOnBy: null, code: [] })} />)).toBe('')
    expect(render(<ReliedOnBy point={point({ reliedOnBy: null })} short />)).toBe('')
  })

  test('nothing yet, for people who add and people who read, and nothing that matches', () => {
    expect(textOf(list([]))).toContain('it is kept here, so that nobody tidies it up by mistake.')
    expect(textOf(list([], { mayAdd: true }))).toContain('add it here, so that nobody tidies it up by mistake.')
    expect(textOf(list([], { filters: { ...NO_FILTERS, owner: 'me' } }))).toContain('No oddity matches these filters.')
    expect(textOf(list([], { view: null }))).toContain('This project has no open points.')
  })

  test('its filters: both kinds that look wrong, the answer without a kind, and never a state they do not have', () => {
    expect([kindsOf('oddities'), kindsOf(null).length]).toEqual([['behaviour', 'oddity'], 4])
    expect(statesOf(null, 'oddities')).toEqual(['open', 'proposed', 'decided', 'dismissed', 'all'])
    expect(statesOf('oddity')).toEqual(['open', 'proposed', 'decided', 'dismissed', 'all'])
    expect([hasVerdict(null), hasVerdict(null, 'oddities'), hasVerdict('oddity'), hasVerdict('assumption')]).toEqual([false, true, true, false])
    const kept = pointFiltersOf('?state=all&verdict=keep', 'oddities')
    expect(kept).toEqual({ ...NO_FILTERS, state: 'all', verdict: 'keep' })
    expect(pointFiltersSearch(kept)).toBe('?state=all&verdict=keep')
    // a kind that is not on this page is none
    expect(pointFiltersOf('?kind=assumption&verdict=keep', 'oddities')).toEqual({ ...NO_FILTERS, verdict: 'keep' })
    expect(pointFiltersOf('?verdict=keep')).toEqual(NO_FILTERS)
    expect(withKind(kept, 'oddity', 'oddities').verdict).toBe('keep')
    for (const [filters, view] of [[kept, 'oddities'], [NO_FILTERS, 'oddities'], [NO_FILTERS, null]] as const) {
      const query = pointListQuery(filters, null, view)
      expect(query.view).toBe(view ?? (undefined as never))
      expect(ListOpenPointsQuery.safeParse(query).success).toBe(true)
    }
    const bar = (view: 'oddities' | null) => render(<PointFiltersBar at={AT} filters={NO_FILTERS} counts={null} members={[]} specs={[]} me={ME} view={view} onFilters={noop} />)
    expect(bar('oddities')).toContain('data-point-filter-verdict')
    expect(textOf(bar('oddities'))).not.toContain('Assumption')
    expect(bar(null)).not.toContain('data-point-filter-verdict')
  })
})

describe('the places of a form', () => {
  const at = (path: string, lines = '', repository = '') => ({ ...emptyPlace(repository), path, lines })
  test('lines as a person writes them', () => {
    expect(['12', ' 12-20 ', '12 – 20', '12:20', ''].map(linesOf)).toEqual([{ from: 12, to: 12 }, { from: 12, to: 20 }, { from: 12, to: 20 }, { from: 12, to: 20 }, null])
    for (const wrong of ['0', '20-12', 'a', '1-2-3', '-4', '1,5', '999999999']) expect(linesOf(wrong)).toBeUndefined()
  })

  test('what is missing or wrong is said in the words of the field; an empty place is none', () => {
    const faults = (path: string, lines = '') => Object.fromEntries(Object.entries(checkPlace(at(path, lines))).map(([field, said]) => [field, en(said.key, said.values as never)]))
    expect(faults('')).toEqual({})
    expect(faults('', '3')).toEqual({ path: 'Enter the file, for example src/export/orders.ts.' })
    expect(faults('/')).toEqual({ path: 'Enter the file, for example src/export/orders.ts.' })
    expect(faults('../secrets')).toEqual({ path: 'Enter a file of the repository, for example src/export/orders.ts.' })
    // a folder is no file, whatever the lines say
    expect(faults('src/export/')).toEqual({ path: 'Enter a file of the repository, for example src/export/orders.ts.' })
    expect(faults('a.ts', 'top')).toEqual({ lines: 'Enter one line or a range, for example 12 or 12-20.' })
    expect(faults('a.ts', '1-20')).toEqual({})
    expect(faults('a.ts', '1-21')).toEqual({ lines: 'Choose at most 20 lines, or none for the whole file.' })
    expect(placesSound([at(''), at('a.ts', '1')])).toBe(true)
    expect(placesSound([at('a.ts', 'x')])).toBe(false)
  })

  test('what is sent is what the service takes, and a refusal finds the place it is about', () => {
    const places = [at('./src/a.ts', '2-4', 'acme/hello-world'), at(''), at('src/b.ts')]
    const { code: sent, ids } = placeBodies(places)
    expect(sent).toEqual([{ repository: 'acme/hello-world', path: 'src/a.ts', lineFrom: 2, lineTo: 4 }, { path: 'src/b.ts' }])
    expect(CreateOpenPointBody.safeParse({ kind: 'oddity', title: TITLE, code: sent }).success).toBe(true)
    expect(UpdateOpenPointBody.safeParse({ code: sent, reliedOnBy: null, updatedAt: T0 }).success).toBe(true)
    // the second one of the request is the third of the form
    const refused = refusedPlaces([{ index: 1, key: 'specs.sources.errors.fileNotFound' }], ids, t)
    expect([...refused.keys()]).toEqual([places[2]!.id])
    expect(refusedPlaces(undefined, ids, t).size).toBe(0)
  })

  test('the files are sent again only when they are named differently', () => {
    const there = [code(), code({ path: 'src/b.ts', lineFrom: 7, lineTo: 7 }), code({ path: 'src/c.ts', lineFrom: null, lineTo: null })]
    const same = there.map(placeOf)
    expect(same.map((p) => p.lines)).toEqual(['2-4', '7', ''])
    expect(placesChanged(same, there)).toBe(false)
    expect(placesChanged([...same, emptyPlace()], there)).toBe(false)
    expect(placesChanged(same.slice(1), there)).toBe(true)
    expect(placesChanged([{ ...same[0]!, lines: '2-5' }, ...same.slice(1)], there)).toBe(true)
    expect(placesChanged([], [])).toBe(false)
  })

  test('at most ten, and each in words', () => {
    expect(mayAddPlace(Array.from({ length: OPEN_POINT_LIMITS.codePlaces - 1 }, () => emptyPlace()))).toBe(true)
    expect(mayAddPlace(Array.from({ length: OPEN_POINT_LIMITS.codePlaces }, () => emptyPlace()))).toBe(false)
    expect([code(), code({ lineTo: null }), code({ lineTo: 2 }), code({ lineFrom: null, lineTo: null })].map((c) => placeWords(c, t))).toEqual(['src/export/orders.ts, lines 2 to 4', 'src/export/orders.ts, line 2', 'src/export/orders.ts, line 2', 'src/export/orders.ts'])
  })
})

describe('words', () => {
  test('the history of an oddity speaks of no rule', () => {
    const say = (event: OpenPointEvent['event'], kind: 'oddity' | 'behaviour', over: Partial<OpenPointEvent> = {}) => eventWords({ id: id(40), event, at: T0, source: 'person', byName: 'Eddie Editor', body: null, reason: null, sideId: null, personId: null, personName: null, dueOn: null, ...over } as OpenPointEvent, [], t, (d) => d, { kind, assumed: null })
    expect(say('keep', 'oddity')).toBe('Eddie Editor decided that it stays as it is.')
    expect(say('keep', 'behaviour')).toContain('the rule stays')
    expect(say('fix', 'oddity')).toBe('Eddie Editor decided that it is to be fixed, and said what is right.')
    expect(say('test', 'oddity', { body: 'OXC-7' })).toBe('Eddie Editor planned a test that holds it: OXC-7.')
  })

  test('each refusal has its sentence', () => {
    const refusal = (code: string, status: number, details: Record<string, unknown> = {}) => Object.assign(new Error(code), { name: 'ApiRequestError', code, status, details })
    expect(en(pointProblem(refusal('feature_disabled', 403, { flag: 'specs.oddities' })).key)).toBe('Oddities are turned off right now.')
    const places = pointProblem(refusal('source_refused', 422, { places: [{ index: 1, problem: 'file_not_found' }, { index: 2, problem: 'repository_not_connected' }] }))
    expect(en(places.key, places.values as never)).toBe('2 places cannot be used. They are marked above.')
    expect(places.places!.map((p) => p.index)).toEqual([1, 2])
    for (const p of places.places!) expect(en(p.key)).not.toMatch(/^specs\./)
    expect(new Set(places.places!.map((p) => p.key)).size).toBe(2)
  })

  test('who may change it after the decision', () => {
    expect(mayChangeAfter(editor, kept())).toBe(true)
    for (const [rights, p] of [[commenter, kept()], [editor, point()], [editor, point({ state: 'dismissed' })], [editor, point({ kind: 'contradiction', state: 'decided' })]] as const) expect(mayChangeAfter(rights, p)).toBe(false)
  })
})

test('the edit form of a rule that looks wrong asks for what is not settled, not for what the product does', () => {
  const blank = { title: ' ', note: '', reliedOnBy: '' }
  expect(textFaults(blank, true, t as never)).toEqual({ title: en('specs.oddities.add.titleMissing'), note: null, reliedOnBy: null })
  expect(textFaults(blank, false, t as never)).toEqual({ title: en('specs.openPoints.add.titleMissing'), note: null, reliedOnBy: null })
  expect(textFaults({ title: 'x'.repeat(OPEN_POINT_LIMITS.titleChars + 1), note: '', reliedOnBy: '' }, false, t as never).title).toBe(en('specs.sources.add.tooLong', { max: OPEN_POINT_LIMITS.titleChars }))
})
