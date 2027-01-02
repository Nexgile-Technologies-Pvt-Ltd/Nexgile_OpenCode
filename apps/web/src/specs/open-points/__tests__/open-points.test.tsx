/**
 * REG-1 in the web app, without a browser: the filters in the address, what each side says and what stands where a
 * reader may not open its source, the page of a point for each role and state, the history's sentences, what the form
 * still needs and what it sends, and each refusal's sentence.
 * The clicks are checked in a browser (`e2e/specs/specs-open-points.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { CreateOpenPointBody, OPEN_POINT_EVENTS, OPEN_POINT_KINDS, OPEN_POINT_LIMITS, OPEN_POINT_STATES, OpenPoint, type OpenPointDetail, type OpenPointEvent, type OpenPointLink, type OpenPointSide } from '@nexgile/platform-client'
import { FIND_CONTRADICTIONS_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { ALLOWED, en, render, textOf } from '../../__tests__/fixtures'
import { OnlyRead } from '../../components/only-read'
import { FIND_CONTRADICTIONS } from '../agent'
import { linkBody } from '../LinkDialog'
import { checkPoint, countOf, dueFault, emptyPoint, emptySide, eventText, eventWords, hasPointFilters, isOverdue, isSound, mayChangePoint, NO_FILTERS, POINT_KIND_KEYS, POINT_STATE_FILTERS, POINT_STATE_KEYS, pointBody, pointFiltersOf, pointFiltersSearch, pointListQuery, pointProblem, pointRights, sideName, today, type PointFilters, type PointValues } from '../model'
import { HISTORY_SHOWN, PointView, type PointViewProps } from '../OpenPointPage'
import { PointFiltersBar, PointsSection, type PointsList } from '../OpenPointsPage'
import { togetherOf } from '../walk'
import { PointsList as PointsBehind } from '../PointsOfDocument'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = id(1)
const EDDIE = id(2)
const PROJECT = id(3)
const SPEC = id(4)
const DOC = id(5)
const NOW = new Date(2026, 11, 22, 12).getTime()
const T0 = '2026-12-20T10:00:00.000Z'
const AT = { orgId: id(9), orgSlug: 'acme-dev', projectKey: 'NEX' }
const day = (ymd: string) => ymd
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

const side = (over: Partial<OpenPointSide> = {}): OpenPointSide => ({
  id: id(20), kind: 'knowledge', readable: true, says: 'Refunds are paid within 14 days.', name: 'Refund policy.md', fileId: id(21), fileVersion: 1, fileCurrentVersion: 1, fileState: 'here', passageRemovedAt: null, refId: null, url: null, headingPath: ['Refunds', 'Limits'], document: null, date: '2026-12-01', ...over,
})
const second = side({ id: id(22), says: 'Refunds are paid within 30 days.', name: 'Support handbook.md', fileId: id(23), headingPath: null })
const point = (over: Partial<OpenPoint> = {}): OpenPoint =>
  OpenPoint.parse({
    id: id(30), projectId: PROJECT, number: 12, key: 'OP-12', kind: 'contradiction', state: 'open', title: 'Is the refund limit 14 or 30 days?', note: null, assumed: null, howToCheck: null, ifWrong: null, ownerId: null, ownerName: null, dueOn: null, decision: null,
    sides: [side(), second], rule: null, verdict: null, fix: null, reliedOnBy: null, code: [], test: null, links: [], source: 'person', createdBy: ME, createdByName: 'Mia Member', createdAt: T0, updatedAt: T0, ...over,
  })
const decision = { sideId: id(22), decision: '30 days hold for every order.', reason: 'The law asks for it.', by: EDDIE, byName: 'Eddie Editor', at: T0 }
const event = (over: Partial<OpenPointEvent> = {}): OpenPointEvent => ({ id: id(40), event: 'created', by: ME, byName: 'Mia Member', source: 'person', at: T0, body: null, reason: null, sideId: null, personId: null, personName: null, dueOn: null, ...over })
const place: OpenPointLink = { id: id(50), kind: 'place', spec: null, document: { id: DOC, kind: 'requirements', name: null, title: 'Requirements', specSlug: 'refunds', specTitle: 'Refunds' }, anchor: '1.2', anchorText: 'WHEN a refund is late…', anchorGone: false }

const editor = pointRights(ALLOWED.editor)
const commenter = pointRights(ALLOWED.commenter)
const viewer = pointRights(ALLOWED.viewer)
const noop = () => {}
const view = (p: OpenPoint, props: Partial<PointViewProps> = {}, history: OpenPointEvent[] = [event()], log: OpenPointDetail['log'] = null) =>
  <PointView at={AT} detail={{ point: p, history, log, tests: [], oldDifference: null } satisfies OpenPointDetail} me={ME} rights={editor} members={[{ userId: ME, displayName: 'Mia Member' }, { userId: EDDIE, displayName: 'Eddie Editor' }]} now={NOW} busy={false} problem={null} commentProblem={null} said="" agentOn onAccept={noop} onLog={noop} onAskAgent={noop} onOpen={noop} onChange={noop} onUnlink={noop} onComment={async () => true} {...props} />
const show = (...of: Parameters<typeof view>) => render(view(...of))
const actions = (markup: string) => [...markup.matchAll(/data-point-action="([a-z]+)"/g)].map((m) => m[1])

describe('words and filters', () => {
  test('every state and kind has its English word', () => {
    for (const key of [...POINT_STATE_FILTERS.map((s) => POINT_STATE_KEYS[s]), ...OPEN_POINT_KINDS.map((k) => POINT_KIND_KEYS[k])]) expect(en(key)).not.toBe(key)
    expect(new Set<string>(POINT_STATE_FILTERS)).toEqual(new Set([...OPEN_POINT_STATES, 'all']))
  })

  test('the filters live in the address; what is not one is left out', () => {
    expect(pointFiltersOf('')).toEqual(NO_FILTERS)
    const all: PointFilters = { state: 'decided', kind: 'contradiction', owner: 'me', spec: SPEC, verdict: null, q: 'late refunds' }
    expect(pointFiltersOf(pointFiltersSearch(all))).toEqual(all)
    expect(pointFiltersOf('?state=gone&kind=x&owner=somebody&spec=1')).toEqual(NO_FILTERS)
    expect(pointFiltersSearch(NO_FILTERS)).toBe('')
    expect([hasPointFilters(NO_FILTERS), hasPointFilters({ ...NO_FILTERS, state: 'all' }), hasPointFilters({ ...NO_FILTERS, owner: 'none' })]).toEqual([false, false, true])
    expect(pointListQuery(all, 'next')).toEqual({ state: 'decided', limit: 25, kind: 'contradiction', owner: 'me', specId: SPEC, q: 'late refunds', cursor: 'next' })
    expect([hasPointFilters({ ...NO_FILTERS, q: 'x' }), pointFiltersOf('?q=%20%20').q, pointFiltersOf(`?q=${'x'.repeat(500)}`).q.length]).toEqual([true, '', 200])
  })

  test('counts of a tab', () => {
    const counts = { open: 2, proposed: 1, decided: 4, confirmed: 0, wrong: 0, dismissed: 0 }
    expect([countOf(counts, 'open'), countOf(counts, 'all')]).toEqual([2, 7])
  })

  test('overdue: an undecided point whose day is over where the reader is', () => {
    expect(today(NOW)).toBe('2026-12-22')
    expect([isOverdue(point({ dueOn: '2026-12-21' }), NOW), isOverdue(point({ dueOn: '2026-12-22' }), NOW), isOverdue(point({ dueOn: '2026-12-21', state: 'decided', decision }), NOW), isOverdue(point(), NOW)]).toEqual([true, false, false, false])
  })

  test('what a side is called', () => {
    const none = { fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null } as const
    expect(sideName(side(), t)).toBe('Refund policy.md')
    expect(sideName(side({ readable: false, name: null }), t)).toBe('A source you cannot open')
    expect(sideName(side({ ...none, kind: 'comment', name: 'Eddie' }), t)).toBe('Comment by Eddie')
    expect(sideName(side({ ...none, kind: 'comment', name: 'Eddie', comment: { source: 'person', sourceRef: {} } }), t)).toBe('Comment by Eddie')
    expect(sideName(side({ ...none, kind: 'comment', name: 'Eddie', comment: { source: 'agent', sourceRef: {} } }), t)).toBe("Comment by Eddie's agent")
    expect(sideName(side({ ...none, kind: 'web', name: null, url: 'https://example.test/p' }), t)).toBe('https://example.test/p')
    expect(sideName(side({ ...none, kind: 'document', name: 'Tech' }), t)).toBe('Tech (deleted)')
  })
})

describe('the history', () => {
  test('every kind of line is a sentence of its own', () => {
    const lines = OPEN_POINT_EVENTS.map((e) => eventWords(event({ event: e, body: 'Refunds, 1.2', personId: EDDIE, personName: 'Eddie Editor', dueOn: '2026-12-24', sideId: id(22) }), [side(), second], t, day))
    expect(new Set(lines).size).toBe(OPEN_POINT_EVENTS.length)
    // a push writes two of them, and nobody did it (MAP-5)
    const pushes = ['A push changed its code.', 'A push took its code away.']
    for (const line of lines) if (!pushes.includes(line)) expect(line).toMatch(/^Mia Member .*\.$/)
    expect(lines.filter((line) => pushes.includes(line)).sort()).toEqual(pushes)
    expect(lines).toContain('Mia Member decided. The decision follows side 2.')
    expect(lines).toContain('Mia Member made Eddie Editor the owner.')
    // Whoever takes it, or adds it for themselves, is not named twice (QAL-1)
    const taken = event({ event: 'assigned', by: EDDIE, byName: 'Eddie Editor', personId: EDDIE, personName: 'Eddie Editor' })
    expect(eventWords(taken, [], t, day)).toBe('Eddie Editor took the point.')
    expect(eventWords({ ...taken, source: 'agent' }, [], t, day)).toBe('The agent made Eddie Editor the owner.')
    expect(eventWords({ ...taken, by: null, byName: null, personId: null, personName: null }, [], t, day)).toBe('Someone took the owner off.')
  })

  test('the agent, someone whose account is gone, nobody as the owner, no date', () => {
    expect(eventWords(event({ source: 'agent' }), [], t, day)).toBe('The agent proposed the point.')
    expect(eventWords(event({ event: 'comment', by: null, byName: null }), [], t, day)).toBe('Someone commented.')
    expect(eventWords(event({ event: 'assigned' }), [], t, day)).toBe('Mia Member took the owner off.')
    expect(eventWords(event({ event: 'due' }), [], t, day)).toBe('Mia Member took the due date off.')
    expect(eventWords(event({ event: 'decided' }), [], t, day)).toBe('Mia Member decided.')
  })

  test('the words before an edit and what was linked are told apart from what was said', () => {
    expect(eventText(event({ event: 'edited', body: 'Old title' }))).toEqual({ body: 'Old title', before: true, reason: null })
    expect(eventText(event({ event: 'linked', body: 'Refunds, 1.2' }))).toEqual({ body: null, before: false, reason: null })
    expect(eventText(event({ event: 'decided', body: '30 days', reason: 'The law' }))).toEqual({ body: '30 days', before: false, reason: 'The law' })
  })

  test('a long history starts with its newest lines and says how many are earlier', () => {
    const many = Array.from({ length: HISTORY_SHOWN + 3 }, (_, i) => event({ id: id(100 + i), event: 'comment', body: `Comment ${i}` }))
    const markup = show(point(), {}, many)
    expect(markup.match(/data-point-event="/g)).toHaveLength(HISTORY_SHOWN)
    const text = textOf(markup)
    expect(text).toContain('Show 3 earlier lines')
    expect(text).toContain(`Comment ${HISTORY_SHOWN + 2}`)
    expect(text).not.toContain('Comment 2 ')
  })
})

describe('the page of a point', () => {
  test('both sides with their words, where from and since when; what a document or a file has besides', () => {
    const markup = show(point({ sides: [side({ fileCurrentVersion: 3 }), side({ id: id(22), kind: 'document', fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, name: 'Requirements', document: place.document, date: null })] }))
    const text = textOf(markup)
    for (const words of ['Side 1', 'Side 2', 'Refunds are paid within 14 days.', 'Refunds › Limits', 'Version 1', 'The file is now at version 3.']) expect(text).toContain(words)
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/s/refunds/requirements"')
    expect(markup).toContain('data-side-download')
  })

  test('a side whose file is at its source opens there and offers no download', () => {
    const markup = show(point({ sides: [side({ atSource: { url: 'https://notes.example.test/p/1', source: { name: 'Handbook', kind: 'notion' }, email: null } }), side({ id: id(22) })] }))
    expect(markup.match(/data-side-download/g)).toHaveLength(1)
    expect(markup.match(/data-knowledge-at-source/g)).toHaveLength(1)
    expect(textOf(markup)).toContain('Open in Notion')
  })

  test('a side the reader may not open says that and nothing of it', () => {
    const hidden = side({ id: id(22), readable: false, says: null, name: null, fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, headingPath: null, date: null })
    const markup = show(point({ sides: [side(), hidden] }))
    expect(markup).toContain('data-side-readable="false"')
    expect(textOf(markup)).toContain('A source you cannot open')
    expect(markup.match(/data-side-download/g)).toHaveLength(1)
  })

  test('who may do what: an editor, the commenter who added it, another commenter, a viewer', () => {
    expect(actions(show(point()))).toEqual(['decide', 'dismiss', 'edit', 'link'])
    // it is answered at once: to keep it in the list answers nothing (QAL-1)
    expect(actions(show(point({ state: 'proposed', source: 'agent' })))).toEqual(['decide', 'accept', 'dismiss', 'edit', 'link'])
    expect(actions(show(point({ state: 'decided', decision })))).toEqual(['reopen', 'log', 'changes', 'link'])
    expect(actions(show(point(), { rights: commenter }))).toEqual(['edit', 'link'])
    expect(actions(show(point({ createdBy: EDDIE }), { rights: commenter }))).toEqual(['link'])
    expect(actions(show(point(), { rights: viewer }))).toEqual([])
    expect(show(point(), { rights: viewer })).not.toContain('data-point-text="comment"')
    expect([mayChangePoint(commenter, ME, point({ source: 'agent' })), mayChangePoint(commenter, ME, point({ state: 'decided', decision }))]).toEqual([false, false])
  })

  test('a decision: once it is in the decision log the page leads there; the agent is asked only while it is on, and by people who may edit', () => {
    const closed = point({ state: 'decided', decision })
    const log = { id: id(60), kind: 'system_design', name: 'op-12-refund-limit', title: 'Is the refund limit 14 or 30 days?', specSlug: null, specTitle: null }
    const logged = show(closed, {}, undefined, log)
    expect(actions(logged)).toEqual(['reopen', 'changes', 'link'])
    expect(logged).toContain('href="/o/acme-dev/specs/NEX/design/op-12-refund-limit"')
    expect(textOf(logged)).toContain('In the decision log: Is the refund limit 14 or 30 days?')
    expect(actions(show(closed, { agentOn: false }))).toEqual(['reopen', 'log', 'link'])
    expect(actions(show(closed, { agentOn: false }, undefined, log))).toEqual(['reopen', 'link'])
    for (const rights of [commenter, viewer]) expect(actions(show(closed, { rights })).filter((a) => a === 'log' || a === 'changes')).toEqual([])
    // everyone reads where the decision is
    expect(show(closed, { rights: viewer }, undefined, log)).toContain('data-point-log=')
    expect(actions(show(point({ state: 'dismissed', decision: { ...decision, decision: null, sideId: null } })))).toEqual(['reopen', 'link'])
  })

  test('the built-in skill is named as the catalogue names it', () => {
    expect(FIND_CONTRADICTIONS).toBe(FIND_CONTRADICTIONS_SOURCE)
  })

  test('a commenter gives a point to nobody but themselves', () => {
    const options = (rights: typeof editor) => textOf(/data-point-owner-select=""[^>]*>(.*?)<\/select>/.exec(show(point(), { rights }))![1]!)
    expect(options(editor)).toBe('Nobody yet Me Eddie Editor')
    expect(options(commenter)).toBe('Nobody yet Me')
    // an owner who left the project keeps their name
    expect(textOf(show(point({ ownerId: id(8), ownerName: 'Olivia Owner' })))).toContain('Olivia Owner')
  })

  test('who is asked but cannot settle it is named with the role, and who can only read is told so on a point that is theirs', () => {
    const members = [{ userId: ME, displayName: 'Mia Member', role: 'editor' as const }, { userId: EDDIE, displayName: 'Eddie Editor', role: 'editor' as const, countsAs: 'viewer' as const }, { userId: id(9), displayName: null, role: 'commenter' as const }, { userId: id(10), displayName: 'Olivia Owner', role: 'owner' as const }]
    expect(textOf(/data-point-owner-select=""[^>]*>(.*?)<\/select>/.exec(show(point(), { members }))![1]!)).toBe('Nobody yet Me Eddie Editor (Viewer) Unnamed member (Commenter) Olivia Owner')
    const reads = 'You are the owner of this point, but you can only read this project.'
    expect(textOf(show(point({ ownerId: ME }), { rights: viewer }))).toContain(reads)
    // #2550: once the system is switched off there is no editor who could settle it
    const off = textOf(render(<OnlyRead.Provider value>{view(point({ ownerId: ME }), { rights: viewer })}</OnlyRead.Provider>))
    expect([off.includes(en('specs.closing.note.onlyRead')), off.includes(reads)]).toEqual([true, false])
    for (const markup of [show(point({ ownerId: ME }), { rights: commenter }), show(point({ ownerId: ME }), { rights: editor }), show(point({ ownerId: EDDIE }), { rights: viewer }), show(point({ ownerId: ME, state: 'decided', decision }), { rights: viewer })]) expect(textOf(markup)).not.toContain(reads)
    expect(textOf(show(point({ ownerId: ME }), { rights: commenter }))).toContain('Write what you know as a comment')
  })

  test('the decision: what holds, why, who, when, and which side it follows', () => {
    const markup = show(point({ state: 'decided', decision }))
    const text = textOf(markup)
    for (const words of ['30 days hold for every order.', 'Why: The law asks for it.', 'Eddie Editor', 'The decision follows this side']) expect(text).toContain(words)
    expect(markup.match(/data-side-chosen/g)).toHaveLength(1)
    const dismissed = textOf(show(point({ state: 'dismissed', decision: { ...decision, sideId: null, decision: null, reason: null } })))
    expect(dismissed).toContain('Dismissed: there is nothing to decide')
    expect(dismissed).not.toContain('Why:')
  })

  test('what it concerns leads there; a place that is gone says so', () => {
    const markup = show(point({ links: [{ id: id(51), kind: 'spec', spec: { id: SPEC, slug: 'refunds', title: 'Refunds' }, document: null, anchor: null, anchorText: null, anchorGone: false }, place, { ...place, id: id(52), anchor: '1.3', anchorGone: true }] }))
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/s/refunds"')
    const text = textOf(markup)
    expect(text).toContain('Refunds: Requirements, Criterion 1.2')
    expect(text).toContain('This place is no longer in the document.')
    expect(markup.match(/data-point-unlink/g)).toHaveLength(3)
    expect(show(point({ createdBy: EDDIE, links: [place] }), { rights: commenter })).not.toContain('data-point-unlink')
  })

  test('words are text, whatever they look like', () => {
    const evil = '<img src=x onerror=alert(1)>'
    const markup = show(point({ title: evil, note: evil, sides: [side({ says: evil, name: evil }), second] }), {}, [event({ event: 'comment', body: evil })])
    expect(markup).not.toContain('<img')
    expect(show(point({ sides: [side({ kind: 'web', url: 'https://example.test/p', name: 'P' }), second] }))).toContain('rel="noopener noreferrer nofollow"')
  })
})

describe('the list', () => {
  const ready = (items: OpenPoint[], over: Partial<Extract<PointsList, { status: 'ready' }>> = {}): PointsList => ({ status: 'ready', items, nextCursor: null, counts: { open: items.length, proposed: 0, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 }, loadingMore: false, moreError: null, ...over })
  const section = (list: PointsList, filters: PointFilters = NO_FILTERS, mayAdd = true) => render(<PointsSection list={list} filters={filters} at={AT} now={NOW} mayAdd={mayAdd} onMore={noop} onRetry={noop} onState={noop} />)

  test('a row: the key and the title lead to the point, both sides, the owner, the date, what it concerns', () => {
    const markup = section(ready([point({ dueOn: '2026-12-20', ownerId: EDDIE, ownerName: 'Eddie Editor', links: [place, { ...place, id: id(53), anchor: '1.3' }, { ...place, id: id(54), anchor: '1.4' }, { ...place, id: id(55), anchor: '1.5' }] })]))
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-12"')
    const text = textOf(markup)
    for (const words of ['OP-12', 'Refunds are paid within 14 days.', 'Refunds are paid within 30 days.', 'Owner: Eddie Editor', 'Overdue since', 'and 1 more']) expect(text).toContain(words)
  })

  test('QAL-2: points that wait about the same sentence stand below the first of them; one that was decided is named; a search shows each', () => {
    const of = (number: number, more: Partial<OpenPoint> = {}) => point({ id: id(700 + number), number, key: `OP-${number}`, title: `Point ${number}`, ...more })
    const five = [
      of(31, { state: 'proposed', alike: [14, 13, 7], alikeDecided: [14] }), of(20), of(13, { state: 'open', alike: [31, 7] }), of(14, { state: 'decided', alike: [31] }),
      // it shares a sentence with 13 only, so an answer to 31 would not be one to it
      of(9, { alike: [13] }),
    ]
    expect(togetherOf(five).map(({ first, others }) => [first.number, others.map((o) => o.number)])).toEqual([[31, [13]], [20, []], [14, []], [9, []]])
    // a decided point takes nobody below it, nor does one go below it
    expect(togetherOf([of(1, { state: 'decided', alike: [2] }), of(2, { alike: [1] })]).map((g) => g.first.number)).toEqual([1, 2])

    const markup = section(ready(five))
    expect(markup).toContain('data-points-list="5"')
    expect([...markup.matchAll(/data-point-row="([^"]+)"/g)].map((m) => m[1])).toEqual(['OP-31', 'OP-20', 'OP-14', 'OP-9'])
    expect([...markup.matchAll(/data-point-below="([^"]+)"/g)].map((m) => m[1])).toEqual(['OP-13'])
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-13"')
    const row = textOf(markup.split('data-point-row="OP-20"')[0]!)
    for (const words of ['1 more about the same sentence. One answer can settle both.', 'Point 13', 'Somebody has decided about the same sentence already: OP-14', 'Same sentence as OP-7']) expect(row).toContain(words)
    expect(row).not.toContain('Same sentence as OP-14')
    // of a decided point it is no news that another was decided
    expect(markup.split('data-point-row="OP-14"')[1]!).not.toContain('data-point-answered-before')

    const found = section(ready(five), { ...NO_FILTERS, q: 'point' })
    expect([...found.matchAll(/data-point-row="/g)]).toHaveLength(5)
    expect(found).not.toContain('data-points-below')
    expect(textOf(found)).toContain('Same sentence as OP-13, OP-7')
  })

  test('nothing yet, nothing that matches, more to come, a failure', () => {
    expect(section(ready([]))).toContain('data-points-empty="none"')
    expect(textOf(section(ready([]), NO_FILTERS, false))).not.toContain('add a point')
    expect(section(ready([]), { ...NO_FILTERS, owner: 'me' })).toContain('data-points-empty="filter"')
    // QAL-2: nothing is open, but what the agent found waits for a person
    const waits = section(ready([], { counts: { open: 0, proposed: 29, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 } }))
    expect(waits).toContain('data-points-empty="proposed"')
    expect(textOf(waits)).toContain('Nothing is open. 29 points that the agent found wait for you')
    expect(waits).toContain('data-points-proposed')
    expect(section(ready([], { counts: { open: 0, proposed: 29, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 } }), { ...NO_FILTERS, state: 'decided' })).toContain('data-points-empty="filter"')
    // none is open, but one was decided
    expect(section(ready([], { counts: { open: 0, proposed: 0, decided: 1, confirmed: 0, wrong: 0, dismissed: 0 } }))).toContain('data-points-empty="filter"')
    expect(section(ready([point()], { nextCursor: 'x' }))).toContain('data-points-more')
    expect(section({ status: 'error', error: new Error('x') })).toContain('role="alert"')
  })

  test('QAL: words that only points of another state have: it says so, and offers them', () => {
    const search = { ...NO_FILTERS, q: 'refund' }
    const counts = { open: 0, proposed: 1, decided: 3, confirmed: 0, wrong: 0, dismissed: 0 }
    const elsewhere = section(ready([], { counts }), search)
    expect(elsewhere).toContain('data-points-empty="elsewhere"')
    expect(textOf(elsewhere)).toContain('Nothing in this state has these words. 4 in other states do. Show them')
    expect(textOf(section(ready([], { counts: { ...counts, proposed: 0, decided: 1 } }), search))).toContain('1 in another state does.')
    // nowhere; and in all of the states already
    expect(section(ready([]), search)).toContain('data-points-empty="filter"')
    expect(section(ready([]), { ...search, state: 'all' })).toContain('data-points-empty="filter"')
  })

  test('QAL: a list of eight has a search, one of seven has none; while words are in it, it stays', () => {
    const bar = (open: number, q = '', view: 'oddities' | null = null, found: number | null = null) => render(<PointFiltersBar at={AT} filters={{ ...NO_FILTERS, q }} counts={{ open, proposed: 0, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 }} found={found} members={[]} specs={[]} me={ME} view={view} onFilters={noop} />)
    expect([bar(7), bar(8), bar(0, 'refund')].map((markup) => markup.includes('data-point-search'))).toEqual([false, true, true])
    expect(textOf(bar(8))).toContain('Search the open points')
    expect(textOf(bar(8, '', 'oddities'))).toContain('Search the oddities')
    expect(textOf(bar(8420))).toContain('Open (8,420)')
    expect(bar(1, 'refund')).toContain('value="refund"')
    // how many it found is said once the list is the answer to it
    expect([textOf(bar(1, 'refund')).includes('found'), textOf(bar(1, 'refund', null, 1)).includes('1 found'), textOf(bar(0, 'refund', null, 0)).includes('0 found')]).toEqual([false, true, true])
  })

  test('the tabs carry their counts; the owner and the spec of the address stay chosen though unknown', () => {
    const markup = render(<PointFiltersBar at={AT} filters={{ ...NO_FILTERS, owner: id(8), spec: SPEC }} counts={{ open: 3, proposed: 1, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 }} members={[{ userId: ME, displayName: 'Mia Member' }]} specs={[]} me={ME} onFilters={noop} />)
    const text = textOf(markup)
    expect(text).toContain('Open (3)')
    expect(text).toContain('Proposed by the agent (1)')
    expect(markup).toContain(`<option value="${id(8)}" selected="">`)
    expect(markup).toContain(`<option value="${SPEC}" selected="">`)
  })
})

describe('the form', () => {
  const quote = { id: 'q', text: 'Refunds are paid within 14 days.', note: 'Refunds', headingPath: ['Refunds'], version: 2 }
  const filled = (): PointValues => {
    const [file, page] = [emptySide('knowledge'), emptySide('web')]
    return { ...emptyPoint(SPEC), title: '  Is it 14\n or 30 days? ', sides: [{ ...file, target: { ...file.target, file: { id: id(21), text: 'Policy.md', note: '', version: 2 }, quote } }, { ...page, datedOn: '2026-11-30', target: { ...page.target, url: 'example.test/p', webQuote: 'Within 30 days.' } }] }
  }

  test('a day: today and what the platform takes, not one that is over nor one too far away', () => {
    const at = (days: number) => dueFault(today(NOW + days * 86_400_000), NOW)
    expect(['', today(NOW)].map((day) => dueFault(day, NOW))).toEqual([null, null])
    expect([at(-1), at(1), at(OPEN_POINT_LIMITS.dueDays - 1), at(OPEN_POINT_LIMITS.dueDays + 1), dueFault('2099-01-31', NOW)]).toEqual(['specs.openPoints.add.dueOver', null, null, 'specs.openPoints.add.dueFar', 'specs.openPoints.add.dueFar'])
    expect(checkPoint({ ...filled(), dueOn: '2099-01-31' }, NOW).dueOn?.key).toBe('specs.openPoints.add.dueFar')
  })

  test('what is missing, each under its own field', () => {
    const faults = checkPoint(emptyPoint(), NOW)
    expect(faults.title?.key).toBe('specs.openPoints.add.titleMissing')
    expect(Object.keys(faults.sides)).toEqual(['0', '1'])
    expect(isSound(faults)).toBe(false)
    const page = emptySide('web')
    page.target.url = 'https://example.test/p'
    const item = { ...emptySide('work_item'), datedOn: '20' }
    const wrong = checkPoint({ ...filled(), sides: [page, item], dueOn: '2026-12-21', note: 'x'.repeat(OPEN_POINT_LIMITS.noteChars + 1), title: '😀'.repeat(OPEN_POINT_LIMITS.titleChars + 1) }, NOW)
    expect(wrong.sides[0]?.webQuote?.key).toBe('specs.openPoints.add.wordsMissing')
    expect(Object.keys(wrong.sides[1]!).sort()).toEqual(['datedOn', 'item', 'says'])
    expect([wrong.dueOn?.key, wrong.note?.key, wrong.title?.key]).toEqual(['specs.openPoints.add.dueOver', 'specs.sources.add.tooLong', 'specs.sources.add.tooLong'])
    for (const f of [faults.title!, wrong.dueOn!, wrong.note!, wrong.sides[0]!.webQuote!, wrong.sides[1]!.says!, wrong.sides[1]!.datedOn!]) expect(en(f.key, { max: 1 })).not.toBe(f.key)
  })

  test('what is sent is what the service takes', () => {
    const values = filled()
    expect(isSound(checkPoint(values, NOW))).toBe(true)
    const body = pointBody(values)
    expect(body).toEqual({
      title: 'Is it 14 or 30 days?',
      sides: [{ target: { kind: 'knowledge', fileId: id(21), version: 2, quote: quote.text, section: 'Refunds' } }, { target: { kind: 'web', url: 'https://example.test/p', quote: 'Within 30 days.' }, datedOn: '2026-11-30' }],
      links: [{ specId: SPEC }],
    })
    expect(CreateOpenPointBody.safeParse(body).success).toBe(true)
    expect(pointBody({ ...values, ownerId: ME, dueOn: '2026-12-24', specId: '', note: ' why ' }, true)).toMatchObject({ ownerId: ME, dueOn: '2026-12-24', note: 'why', evenIfThere: true })
  })

  test('what a link names: the spec, one of its documents, a place in it, a document of the project', () => {
    expect(linkBody('', '', '')).toBeNull()
    expect(linkBody(`spec:${SPEC}`, '', '')).toEqual({ specId: SPEC })
    expect(linkBody(`spec:${SPEC}`, DOC, '')).toEqual({ documentId: DOC })
    expect(linkBody(`spec:${SPEC}`, DOC, '1.2')).toEqual({ documentId: DOC, anchor: '1.2' })
    expect(linkBody(`document:${DOC}`, '', '#rules')).toEqual({ documentId: DOC, anchor: '#rules' })
  })
})

describe('refusals', () => {
  const refusal = (code: string, status: number, details: Record<string, unknown> = {}) => Object.assign(new Error(code), { name: 'ApiRequestError', code, status, details })

  test('which sides, by their place, and why', () => {
    const p = pointProblem(refusal('source_refused', 422, { sides: [{ index: 1, problem: 'quote_not_found' }] }))
    expect(p.sides).toEqual([{ index: 1, key: 'specs.sources.errors.quoteNotFound' }])
    expect(en(p.key, p.values)).toBe('One side cannot be used. It is marked above.')
  })

  test('someone was faster: the point as it is now', () => {
    const current = point({ state: 'decided', decision })
    expect(pointProblem(refusal('already_decided', 409, { current }))).toEqual({ key: 'specs.openPoints.errors.decided', current })
    expect(pointProblem(refusal('version_conflict', 409, { current })).key).toBe('specs.openPoints.errors.decided')
    expect(pointProblem(refusal('version_conflict', 409, { current: point() }))).toEqual({ key: 'specs.openPoints.errors.changed', current: point() })
    expect(pointProblem(refusal('version_conflict', 409, { current: { id: 1 } })).current).toBeUndefined()
  })

  test('each has its sentence', () => {
    expect(pointProblem(refusal('open_point_exists', 409, { number: 7 })).exists).toBe(7)
    for (const p of [
      pointProblem(refusal('open_point_exists', 409, { number: 7 })),
      ...['open_points', 'open_point_links', 'open_point_history'].map((limit) => pointProblem(refusal('limit_reached', 422, { limit, max: 5 }))),
      pointProblem(refusal('feature_disabled', 403)),
      pointProblem(refusal('validation_failed', 400)),
      pointProblem(refusal('forbidden', 403)),
      pointProblem(new TypeError('network')),
    ])
      expect(en(p.key, p.values)).not.toMatch(/^specs\.|\{\{/)
  })
})

describe('the points that concern a document, on its page', () => {
  const view = (points: { number: number; title: string }[]) => render(<PointsBehind points={points} orgSlug="acme" projectKey="PAY" />)

  test('each is named and leads to its page', () => {
    const html = view([{ number: 20, title: 'Which system does <b>remote_address</b> point to?' }, { number: 3, title: 'يبدأ متى' }])
    expect(html).toContain('href="/o/acme/specs/PAY/open-points/OP-20"')
    expect(html).toContain('&lt;b&gt;remote_address&lt;/b&gt;')
  })
})
