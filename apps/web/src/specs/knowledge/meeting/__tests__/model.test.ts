/** KNW-4: which files are a meeting, what the cards say and link to, what one press sends, and which lines of a text decided something. */
import { describe, expect, test } from 'bun:test'
import { CreateOpenPointBody, OPEN_POINT_LIMITS, type KnowledgeFile, type MeetingPoint, type SpecTree } from '@nexgile/platform-client'
import { shownLines } from '@nexgile/file-readers/transcript-text'
import { en } from '../../../__tests__/fixtures'
import { canMove, canTake, changeWords, decidedIn, decisionsIn, foldersOf, isMarkedWhole, isMeeting, isTranscript, matchingPages, mayBeMeeting, openPointOf, outcomeWords, pageHref, pagesOf, partAt, placeWords, pointsAtLine, resultHref, saidPassage, secondOfHeading, talkedAbout, timeWords, todosIn, toSuggest } from '../model'
import { countWords, takenWords } from '../MeetingPanel'
import { ADDRESS, ME, OLIVIA, page, point } from './fixtures'

const t = en as never
const file = (over: Partial<KnowledgeFile>) => ({ kind: 'file', contentType: 'application/pdf', status: 'ready', ...over }) as KnowledgeFile
const PHASE = { id: '01a2bd0f-0000-7000-8000-000000000009', name: 'Payments' }
const done = (type: NonNullable<MeetingPoint['result']>['type'], status: NonNullable<MeetingPoint['result']>['status'], over: Partial<MeetingPoint> = {}) => point({ state: 'done', doneBy: ME, result: { type, id: '01a2bd0f-0000-7000-8000-000000000099', key: type === 'work_item' ? 'SHOP-7' : null, status }, ...over })

describe('which files are a meeting', () => {
  test('a recording and a transcript for sure, notes and pictures perhaps, every other file when somebody asks', () => {
    expect([file({ recording: { state: 'done' } as never }), file({ contentType: 'text/vtt' })].map((f) => [isTranscript(f), mayBeMeeting(f)])).toEqual([[true, true], [true, true]])
    expect([file({ kind: 'note', contentType: 'text/markdown' }), file({ contentType: 'image/png' })].map((f) => [isTranscript(f), mayBeMeeting(f)])).toEqual([[false, true], [false, true]])
    expect([file({}), file({ contentType: null as never }), file({ contentType: 'text/markdown' })].map((f) => [isTranscript(f), mayBeMeeting(f)])).toEqual([[false, false], [false, false], [false, false]])
  })

  test('a file whose name says that it is one, in the languages people write; not one that only shares a word with it', () => {
    const named = (name: string) => isMeeting(file({ name, contentType: 'application/pdf' }))
    for (const name of ['Meeting 12 Dec.md', 'team_meeting_notes.txt', 'Minutes of 3 May.docx', 'Minutes.pdf', 'Sprint 12 - minutes.pdf', 'Workshop returns.docx', 'Kick-off billing', 'Standup 2026-12-04', 'Teambesprechung Retouren.docx', 'Sitzungsprotokoll 4.pdf', 'Réunion du 3 mars.md', 'Re\u0301union.md', 'Compte rendu.pdf', 'Reunión de equipo', 'Riunione fornitori', 'Reunião semanal', 'Notulen maandag', '定例会議メモ.txt', '議事録.docx', '会议纪要.md', '주간회의.md']) expect([name, named(name)]).toEqual([name, true])
    for (const name of ['Refund within 30 minutes.pdf', '30 minutes.pdf', 'HTTP-Protokoll.pdf', 'Sitzungsverwaltung.md', 'Reunification.pdf', 'Shops_api.md', 'Motel prices.xlsx', 'Handbook.pdf', '']) expect([name, named(name)]).toEqual([name, false])
    expect(isMeeting({ kind: 'file', contentType: null as never, status: 'ready' })).toBe(false)
    // whoever only may be one is asked, and gets no line above the text
    expect([isMeeting, mayBeMeeting].map((is) => is(file({ kind: 'note', name: 'Prices', contentType: 'text/markdown' })))).toEqual([false, true])
  })
})

describe('what was found', () => {
  const here = point({ short: 'one', second: 10 })
  const there = point({ short: 'two', second: 20, place: page('Saved baskets', ['Basket']) })
  const hereToo = point({ short: 'three', second: 30 })
  const fresh = point({ short: 'four', kind: 'page', place: { type: 'new', title: 'Invoice payment', folder: [], foldersThere: 0 } })
  const fresh2 = point({ short: 'five', kind: 'page', place: { type: 'new', title: 'Vouchers', folder: [], foldersThere: 0 } })
  const todo = point({ short: 'six', kind: 'todo', place: null, ticked: false })
  const talked = point({ short: 'seven', kind: 'discussed', place: null, ticked: false })
  const dropped = point({ short: 'eight', state: 'dropped', droppedSecond: 700 })
  const droppedTodo = point({ short: 'nine', kind: 'todo', place: null, state: 'dropped' })
  const all = [here, there, hereToo, fresh, todo, fresh2, talked, dropped, droppedTodo]
  const names = (points: readonly MeetingPoint[]) => points.map((p) => p.short)

  test('cards about one page stand together, in the order in which the pages were spoken of', () => {
    expect(names(decisionsIn(all))).toEqual(['one', 'three', 'two', 'four', 'five'])
    expect(names(todosIn(all))).toEqual(['six'])
    expect(names(talkedAbout(all))).toEqual(['seven', 'eight', 'nine'])
  })
  test('a press sends the ticked decisions that can still become something, never a thing to do', () => {
    expect(names(toSuggest(all))).toEqual(['one', 'three', 'two', 'four', 'five'])
    expect(names(toSuggest([{ ...here, ticked: false }, there, { ...todo, ticked: true }, dropped]))).toEqual(['two'])
    expect(toSuggest([])).toEqual([])
  })
  test('what can be taken: open ones, asked ones for who may suggest there, and after a refusal only when the same press may work later', () => {
    expect([point(), point({ state: 'asked' }), point({ state: 'asked', maySuggest: false }), point({ state: 'done' }), point({ state: 'dropped' })].map(canTake)).toEqual([true, true, false, false, false])
    const after = (['changed', 'there', 'words_gone', 'page_gone', 'full', 'not_allowed', 'personal_data', 'failed'] as const).filter((problem) => canTake(point({ problem })))
    expect(after).toEqual(['full', 'not_allowed', 'failed'])
  })
  test('another page: not for a statement that goes away, not for a draft that was made, not once it became something', () => {
    expect([point(), point({ kind: 'change' }), point({ kind: 'against' }), fresh, point({ kind: 'remove' }), point({ kind: 'page' }), todo, talked, point({ state: 'done' }), point({ state: 'asked', maySuggest: false }), point({ state: 'asked' })].map(canMove)).toEqual([true, true, true, true, false, false, false, false, false, false, true])
  })
})

describe('the words of a card', () => {
  const at = (kind: MeetingPoint['kind'], over: Partial<MeetingPoint> = {}, where: string | null = '1.2') => changeWords(t, point({ kind, short: 'the higher number is kept', place: page('Basket merge', ['Basket'], { at: where }), ...over }))
  test('what changes, with the number of the statement where there is one', () => {
    expect([at('change'), at('change', {}, null), at('add'), at('remove'), at('remove', {}, null), at('against'), at('against', {}, null)]).toEqual([
      'Changes 1.2: the higher number is kept',
      'Changes: the higher number is kept',
      'Adds: the higher number is kept',
      'Takes 1.2 away: the higher number is kept',
      'Takes away: the higher number is kept',
      'Says the opposite of 1.2: the higher number is kept',
      'Says the opposite: the higher number is kept',
    ])
    expect(at('page', { place: { type: 'new', title: 'Invoice payment', folder: [], foldersThere: 0 } })).toContain('the higher number is kept')
    expect(at('todo')).toBe('the higher number is kept')
  })
  test('only a time: the words of the meeting stand once', () => {
    const only = { text: '', notBefore: 'not before February' }
    for (const words of [at('add', only), at('page', only)]) expect(words.match(/not before/gi)).toHaveLength(1)
    expect(timeWords(t, point({ ...only, place: { type: 'phase', phaseId: PHASE.id, name: PHASE.name }, phase: PHASE }))).toBeNull()
    expect(timeWords(t, point())).toBeNull()
    expect(timeWords(t, point({ notBefore: 'not before February', phase: PHASE }))).toContain('Payments')
    expect(timeWords(t, point({ notBefore: 'not before February' }))).toContain('not before February')
  })
  test('where that is in the tree', () => {
    const fresh = (folder: string[], foldersThere: number) => placeWords(t, { type: 'new', title: 'Invoice payment', folder, foldersThere })
    expect([placeWords(t, page('Basket merge', ['Basket'])), placeWords(t, page('Prices', [])), fresh(['Checkout', 'Payment'], 2), fresh([], 0)]).toEqual(['In your tree: Basket / Basket merge', 'In your tree: Prices', 'New, under Checkout / Payment', fresh([], 0)])
    expect(fresh(['Checkout', 'Invoices'], 1)).not.toBe(fresh(['Checkout', 'Invoices'], 2))
  })
  test('what became of it, for each result and each state of it', () => {
    const words = (['pending', 'accepted', 'rejected', 'gone'] as const).map((status) => outcomeWords(t, done('suggestion', status), ME.id))
    expect(new Set(words).size).toBe(4)
    expect(new Set((['open', 'resolved', 'gone'] as const).map((status) => outcomeWords(t, done('comment', status), ME.id))).size).toBe(3)
    for (const type of ['page', 'work_item', 'phase'] as const) expect(outcomeWords(t, done(type, 'open'), ME.id)).not.toBe(outcomeWords(t, done(type, 'gone'), ME.id))
    expect(outcomeWords(t, done('work_item', 'open'), ME.id)).toContain('SHOP-7')
    expect(outcomeWords(t, done('page', 'open'), ME.id)).toContain('Eddie Editor')
    // an account that is gone
    expect(outcomeWords(t, done('page', 'open', { doneBy: { id: null, name: null } }), ME.id)).toContain(en('specs.knowledge.meeting.somebody'))
    expect(outcomeWords(t, point(), ME.id)).toBeNull()
    const asked = point({ state: 'asked', asked: { who: OLIVIA, by: ME } })
    expect(outcomeWords(t, asked, ME.id)).toContain('Olivia Owner')
    expect(outcomeWords(t, asked, OLIVIA.id)).toContain('Eddie Editor')
  })
  test('the numbers above the cards', () => {
    expect([countWords(t, 4, 1), countWords(t, 1, 0), countWords(t, 0, 2), countWords(t, 0, 0)]).toEqual(['4 decisions, 1 thing to do.', '1 decision.', '2 things to do.', '0 decisions.'])
  })
  test('what a press did, each kind once', () => {
    const [one, two] = [done('suggestion', 'pending'), done('page', 'open')]
    expect(takenWords(t, [])).toBe('')
    const all = takenWords(t, [one, two, done('work_item', 'open'), point({ state: 'asked' }), point({ problem: 'changed' })])
    expect(all).toBe([en('specs.knowledge.meeting.taken.done', { count: 2 }), en('specs.knowledge.meeting.taken.item'), en('specs.knowledge.meeting.taken.asked', { count: 1 }), en('specs.knowledge.meeting.taken.failed', { count: 1 })].join(' '))
    // something that was refused first and then done
    expect(takenWords(t, [done('suggestion', 'pending', { problem: 'failed' })])).toBe(en('specs.knowledge.meeting.taken.done', { count: 1 }))
  })
})

describe('the links of a card', () => {
  test('its page, and what a press made of it', () => {
    expect(pageHref(ADDRESS, page('Basket merge', ['Basket']))).toBe('/o/acme-dev/specs/SHOP/s/basket-merge/requirements')
    expect(pageHref(ADDRESS, page('Prices', [], { specSlug: null, name: 'prices', kind: 'feature' }))).toContain('prices')
    expect([pageHref(ADDRESS, null), pageHref(ADDRESS, page('Prices', [], { specSlug: null })), pageHref(ADDRESS, { type: 'new', title: 'New', folder: [], foldersThere: 0 })]).toEqual([null, null, null])
    const base = '/o/acme-dev/specs/SHOP/s/basket-merge/requirements'
    expect(resultHref(ADDRESS, done('page', 'open'))).toBe(base)
    for (const type of ['suggestion', 'comment'] as const) {
      const href = resultHref(ADDRESS, done(type, 'pending'))!
      expect(href.startsWith(base)).toBe(true)
      expect(href).toContain('01a2bd0f-0000-7000-8000-000000000099')
    }
    expect(resultHref(ADDRESS, done('work_item', 'open'))).toContain('SHOP-7')
    expect(resultHref(ADDRESS, done('phase', 'open'))).toContain('roadmap')
    expect([resultHref(ADDRESS, done('suggestion', 'gone')), resultHref(ADDRESS, point()), resultHref(ADDRESS, done('suggestion', 'pending', { place: null }))]).toEqual([null, null, null])
  })
})

describe('the lines of the text', () => {
  const TEXT = '[0:32] **Ben:** Two lines or one?\n\n[1:32] **Olivia:** Take the higher number. Two of each is wrong.'
  test('the words of a decision, joined where two decisions share them', () => {
    const a = point({ quote: 'Take the higher number.' })
    const b = point({ quote: 'number. Two of each' })
    const c = point({ quote: 'not in here' })
    const spans = decidedIn(TEXT, [b, a, c])
    expect(spans.map((s) => [TEXT.slice(s.from, s.to), s.points.map((p) => p.id)])).toEqual([['Take the higher number. Two of each', [a.id, b.id]]])
    expect(decidedIn(TEXT, [])).toEqual([])
    // the points themselves stay as they are
    expect(decidedIn(TEXT, [a, b]).length).toBe(1)
  })
  test('a line is one where its second and its words are those of the decision', () => {
    const lines = shownLines('00:01:32', 'Olivia: Take the higher number. Two of each is wrong.')!
    expect(lines.length).toBeGreaterThan(0)
    const line = { ...lines[0]!, second: 92, isGoingOn: false }
    const words = 'Take the higher number. Two of each is wrong.'
    // blocks that begin at 0:10, 1:32 and 2:00
    const blockBegins = (second: number) => [10, 92, 120].findLast((begin) => begin <= second) ?? null
    const pointsAt = (of: typeof line, over: Partial<MeetingPoint>) => pointsAtLine(of, words, [point({ second: 92, quote: 'Take the higher number.', ...over })], blockBegins)
    const at = (over: Partial<MeetingPoint>) => pointsAt(line, over).length
    expect([at({}), at({ second: 91 }), at({ second: null }), at({ quote: 'Something else.' }), at({ second: 9 })]).toEqual([1, 0, 0, 0, 0])
    // the block has one time for all of it, and the words are said later in it; a turn with a time of its own has that one
    expect([at({ second: 119 }), at({ second: 120 })]).toEqual([1, 0])
    expect([pointsAt({ ...line, isOfBlock: false }, {}).length, pointsAt({ ...line, isOfBlock: false }, { second: 119 }).length]).toEqual([1, 0])
    // a sentence that goes on in the next turn
    expect(at({ quote: `${words} And tell the customer.` })).toBe(1)
    expect(pointsAt({ ...line, isGoingOn: true }, { quote: `${words} And tell the customer.` })).toEqual([])
  })
  test('a long line has only the words marked', () => {
    const span = (from: number, to: number) => ({ from, to, points: [] })
    expect([isMarkedWhole(span(0, 100), []), isMarkedWhole(span(0, 100), [span(0, 20)]), isMarkedWhole(span(0, 1000), [span(0, 20)]), isMarkedWhole(span(0, 1000), [span(0, 900)])]).toEqual([true, true, false, true])
  })
  test('the times of the headings', () => {
    expect(['00:01:32', '01:00:05 Olivia', '100:00:00', '1:32', 'Chapter 00:01:32', ''].map(secondOfHeading)).toEqual([92, 3605, 360000, null, null, null])
    const contents = [{ part: 0, text: '00:00:05' }, { part: 1, text: '00:01:32' }, { part: 2, text: 'Something else' }, { part: 3, text: '00:05:00' }]
    expect([0, 5, 91, 92, 299, 300, 9999].map((s) => partAt(contents, s))).toEqual([null, 0, 0, 1, 1, 3, 3])
  })
})

describe('another place', () => {
  const choice = (title: string, ...folder: string[]) => ({ documentId: title, title, folder })
  const pages = [choice('Basket merge', 'Basket'), choice('Pay by card', 'Checkout', 'Payment'), choice('Prices')]
  test('every word of the search, in the name or the folders, in any case', () => {
    const found = (q: string) => matchingPages(pages, q).map((p) => p.title)
    expect([found(''), found('  '), found('PAY'), found('card checkout'), found('basket card'), found('zzz')]).toEqual([['Basket merge', 'Pay by card', 'Prices'], ['Basket merge', 'Pay by card', 'Prices'], ['Pay by card'], ['Pay by card'], [], []])
  })
  test('a project with nothing in it', () => {
    const empty = { specs: [], documents: [], features: [], tree: { version: 1, folders: [], places: [] } } as unknown as SpecTree
    expect([pagesOf(empty), foldersOf(empty)]).toEqual([[], []])
  })
})

describe('what nobody decided, kept as an open point', () => {
  const asked = point({ kind: 'discussed', text: 'What happens with\na basket that nobody touched?', short: 'old baskets', quote: 'What do we do with it?', second: 160, speaker: 'Rosa', place: null })

  test('the question without an answer, and who asked it, where', () => {
    expect(openPointOf(t, asked, 'talk.vtt')).toEqual({ kind: 'assumption', title: 'What happens with a basket that nobody touched?', note: 'Rosa at 2:40 in talk.vtt. It was not decided:\nWhat do we do with it?' })
    expect(openPointOf(t, { ...asked, speaker: null }, 'talk.vtt').note).toStartWith('A participant at 2:40')
    expect(openPointOf(t, { ...asked, second: null, speaker: null }, 'notes.md').note).toBe('Talked about in notes.md, not decided:\nWhat do we do with it?')
    expect(openPointOf(t, { ...asked, text: '' }, 'talk.vtt').title).toBe('old baskets')
  })
  test('of a file that not everybody can open only the question goes on', () => {
    expect(openPointOf(t, asked, null)).toEqual({ kind: 'assumption', title: 'What happens with a basket that nobody touched?' })
  })
  test('the server takes the longest question and quote', () => {
    const body = openPointOf(t, { ...asked, text: '\u{1F9FA}'.repeat(2000), quote: 'x'.repeat(1000) }, 'a'.repeat(255))
    expect(Array.from(body.title)).toHaveLength(OPEN_POINT_LIMITS.titleChars)
    expect(CreateOpenPointBody.safeParse(body).success).toBe(true)
  })
})

describe('the marked words of a transcript', () => {
  const text = '**Petra Pine** (00:00:05): Let us look at the ledger.\n**Hana Holt** (00:00:40): It is slower.\n**Petra Pine** (00:01:10): We show the number within ten seconds.\n'
  const part = { part: 1, text, headings: [], page: null, leftOut: [] } as never
  const passage = (over: object = {}) => ({ state: 'marked', quote: 'We show the number within ten seconds.', headingPath: ['00:00:05 Petra Pine, Hana Holt'], page: null, pageTo: null, start: { part: 1, at: 100 }, end: { part: 1, at: 138 }, ...over }) as never

  test('say who said them and when, not when the block began', () => {
    expect(saidPassage({ parts: [part], passage: passage() }, t)).toBe('Petra Pine, at 1:10')
    // one voice that nobody named stands with the time of the block
    expect(saidPassage({ parts: [{ part: 1, text: 'We show it.' } as never], passage: passage({ quote: 'We show it.', headingPath: ['Quarter', '01:02:03'] }) }, t)).toBe('A participant, at 1:02:03')
  })
  test('nothing of it where no words are marked, the text is no transcript, or its part is not here', () => {
    for (const over of [{ state: 'changed' }, { state: 'heading', quote: null }, { headingPath: ['Payments'] }, { headingPath: [] }, { start: { part: 7, at: 0 } }]) expect([over, saidPassage({ parts: [part], passage: passage(over) }, t)]).toEqual([over, null])
    expect(saidPassage({ parts: [], passage: null }, t)).toBeNull()
  })
})
