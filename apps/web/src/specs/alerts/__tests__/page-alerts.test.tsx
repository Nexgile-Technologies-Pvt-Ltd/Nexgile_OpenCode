/**
 * PGE-6 without a browser: the words of each kind, their order among the other cards of a page, the reasons of "Not now", the
 * list in the history, which events are a reason to ask again, and the cards themselves (0, 1, 2, 3 and 9, folded while the agent works).
 * The presses are in `e2e/specs/specs-document-alerts.e2e.ts`; what is an alert, the server decides (`page-alerts.integration.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { PAGE_ALERT_KINDS, PAGE_ALERT_REASONS, PageAlert, type HiddenPageAlert, type PageAlertKind } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { en, render, textOf } from '../../__tests__/fixtures'
import { SENTENCE_LIMIT, TITLE_LIMIT } from '../../components/piece-text'
import { DocumentAlertsView, newWords, STOPS_THE_PERSON, type DocumentAlert } from '../../editor/DocumentAlerts'
import { PageList } from '../../editor/page-list'
import type { SideTab } from '../../editor/side-panel-places'
import { alertHref, alertOf, asksForChanges, docChangesHref, docVersionOf } from '../../paths'
import { PutAsideList } from '../PutAside'
import { gapOf, hasPageAlerts, OTHER_GAP_MS, OWN_GAP_MS } from '../usePageAlerts'
import { alertWords, ASKED_WEIGHT, hiddenWords, KIND_KEYS, reasonHint, REASON_KEYS, toldWords, WEIGHTS } from '../words'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-20T12:00:00.000Z'
const common = { count: 1, since: AT, mayAct: true, told: null }

/** One of each kind, as the server answers them. */
const ALERTS: { [K in PageAlertKind]: Extract<PageAlert, { kind: K }> } = {
  difference: { ...common, kind: 'difference', number: 12, question: 'How long is a basket kept?' },
  contradiction: { ...common, kind: 'contradiction', number: 13, question: 'Which number of an item counts?' },
  flags: { ...common, kind: 'flags', count: 6, threadId: ID(1), kinds: [{ kind: 'contradicts', count: 1 }, { kind: 'missing', count: 3 }, { kind: 'unclear', count: 2 }] },
  value_elsewhere: {
    ...common,
    kind: 'value_elsewhere',
    count: 4,
    rule: 'REQ-PRL-002',
    was: '14 days',
    now: '21 days',
    others: 0,
    places: [
      { on: 'rule', name: 'REQ-PRL-011', page: 'premium-reminders' },
      { on: 'design', name: 'Premium reminders', page: 'premium-reminders-inside' },
      { on: 'rule', name: 'REQ-LET-001', page: 'letters' },
    ],
  },
  untested: { ...common, kind: 'untested', count: 5, criteria: ['1.1', '1.2', '2.1'], of: 9 },
  source_changed: { ...common, kind: 'source_changed' },
  summary_behind: { ...common, kind: 'summary_behind', count: 2, titles: ['Saved basket', 'Payments'], gone: 0 },
  design_behind: { ...common, kind: 'design_behind', because: 'requirements', source: { documentId: ID(2), kind: 'requirements', versionId: ID(3) }, spec: null },
  work_behind: { ...common, kind: 'work_behind', count: 2, items: [{ key: 'NEX-3', title: 'Keep the basket', isDone: false }, { key: 'NEX-4', title: 'Clear old baskets', isDone: true }] },
  ready: { ...common, kind: 'ready', phase: 'requirements' },
}
const words = (alert: PageAlert, on: SpecDocumentKind = 'requirements') => alertWords(alert, on, en)

describe('the words', () => {
  test('of one of each kind', () => {
    for (const kind of PAGE_ALERT_KINDS) expect(PageAlert.safeParse(ALERTS[kind]).success).toBe(true)
    expect(Object.fromEntries(PAGE_ALERT_KINDS.map((kind) => [kind, Object.values(words(ALERTS[kind]))]))).toEqual({
      difference: ['Code and requirement differ', 'How long is a basket kept?'],
      contradiction: ['This page and another one differ', 'Which number of an item counts?'],
      flags: ['6 open flags on this page', '1 contradicts, 3 missing, and 2 unclear.'],
      value_elsewhere: ['4 places still say “14 days”', 'REQ-PRL-002 says “21 days” now. Not so yet: REQ-PRL-011, the design “Premium reminders”, REQ-LET-001 and 1 more.'],
      untested: ['5 criteria have no test', 'No test checks 1.1, 1.2, 2.1 and 2 more.'],
      source_changed: ['A source of this page has changed', 'See whether this page still says the right thing.'],
      summary_behind: ['2 sources changed', 'Saved basket and Payments are newer than this page.'],
      design_behind: ['The design is out of date', 'The requirements were changed on Dec 20, 2026, after the design was written.'],
      work_behind: ['2 work items were begun with other words', 'See whether what was built still fits: NEX-3 Keep the basket and NEX-4 Clear old baskets (done).'],
      ready: ['Ready for approval', 'Nothing is open on this page. Ask somebody to approve it.'],
    })
  })

  test('of one work item, and of more than the card names', () => {
    const { work_behind: behind } = ALERTS
    expect(words({ ...behind, count: 1, items: behind.items.slice(0, 1) })).toEqual({ title: '1 work item was begun with other words', text: 'See whether what was built still fits: NEX-3 Keep the basket.' })
    expect(words({ ...behind, count: 9 }).text).toBe('See whether what was built still fits: NEX-3 Keep the basket, NEX-4 Clear old baskets (done) and 7 more.')
  })

  test('a page that is ready asks whoever may approve it, and nobody else, to do so', () => {
    expect(alertWords(ALERTS.ready, 'requirements', en, { mayApprove: true })).toEqual({ title: 'Ready for approval', text: 'Nothing is open on this page. You can approve it.' })
    expect(alertWords(ALERTS.flags, 'requirements', en, { mayApprove: true, openCases: 12 })).toEqual(words(ALERTS.flags))
    // the bar of the page counts the cases without an answer: then nobody is told that nothing is open
    expect(alertWords(ALERTS.ready, 'requirements', en, { mayApprove: true, openCases: 12 }).text).toBe('No comment and no suggestion waits on this page, and 12 cases have no answer yet. You can approve it as it is.')
    expect(alertWords(ALERTS.ready, 'requirements', en, { openCases: 1 }).text).toBe('No comment and no suggestion waits on this page, and 1 case has no answer yet. Ask somebody to look at it and approve it.')
  })

  test('of several, of a design, and of a question that may not be told', () => {
    expect(words({ ...ALERTS.difference, count: 3 }).title).toBe('Code and requirements differ in 3 places')
    expect(words(ALERTS.difference, 'design').title).toBe('Code and design differ')
    expect(words(ALERTS.difference, 'system_design').title).toBe('Code and design differ')
    expect(words({ ...ALERTS.difference, count: 2 }, 'feature').title).toBe('Code and this page differ in 2 places')
    expect(words({ ...ALERTS.contradiction, count: 2, question: null })).toEqual({ title: 'This page and other ones differ in 2 places', text: 'Which side is right? One answer settles it.' })
    expect(words({ ...ALERTS.flags, count: 1, kinds: [{ kind: 'twice', count: 1 }] })).toEqual({ title: '1 open flag on this page', text: '1 written twice.' })
    expect(words({ ...ALERTS.untested, count: 1, criteria: ['AC-CHK-003.1'] })).toEqual({ title: '1 criterion has no test', text: 'No test checks AC-CHK-003.1.' })
    expect(words({ ...ALERTS.untested, count: 3 }).text).toBe('No test checks 1.1, 1.2, and 2.1.')
    const { value_elsewhere: elsewhere } = ALERTS
    expect(words({ ...elsewhere, count: 1, places: elsewhere.places.slice(0, 1) })).toEqual({ title: '1 place still says “14 days”', text: 'REQ-PRL-002 says “21 days” now. Not so yet: REQ-PRL-011.' })
    expect(words({ ...elsewhere, count: 3, now: null }).text).toBe('REQ-PRL-002 does not say “14 days” any more. Not so yet: REQ-PRL-011, the design “Premium reminders”, and REQ-LET-001.')
    // of several rules the first is said, and that there are more
    expect(words({ ...elsewhere, count: 9, others: 2 })).toEqual({ title: '9 places still say what was changed here', text: 'REQ-PRL-002 says “21 days” now. Not so yet: REQ-PRL-011, the design “Premium reminders”, and REQ-LET-001. The same is so for 2 more changes.' })
    expect(words({ ...ALERTS.source_changed, count: 4 }).title).toBe('4 sources of this page have changed')
    expect(words({ ...ALERTS.design_behind, source: { documentId: ID(2), kind: 'bugfix', versionId: null } }).text).toContain('The bug description was changed')
    const ofFeature = { ...ALERTS.design_behind, source: { documentId: ID(2), kind: 'feature' as const, name: 'saved-basket', versionId: ID(3) } }
    expect(PageAlert.safeParse(ofFeature).success).toBe(true)
    expect(words(ofFeature, 'system_design').text).toBe('The requirements were changed on Dec 20, 2026, after the design was written.')
    const finished = { ...ALERTS.design_behind, because: 'finished_specs' as const, source: null, spec: { title: 'Gift cards', slug: 'gift-cards' } }
    expect(words(finished, 'system_design').text).toBe('It is older than the finished spec “Gift cards”.')
    expect(words({ ...finished, count: 3 }, 'system_design').text).toBe('It is older than the finished spec “Gift cards” and 2 more.')
  })

  test('fit on their card, but for a question, which is cut there', () => {
    for (const kind of PAGE_ALERT_KINDS) {
      const { title, text } = words({ ...ALERTS[kind], count: 999 } as PageAlert)
      expect([kind, title.length <= TITLE_LIMIT, text.length <= SENTENCE_LIMIT]).toEqual([kind, true, true])
    }
  })

  test('whom the person told', () => {
    expect(toldWords({ name: 'Eddie Editor', at: new Date().toISOString() }, en)).toBe('You told Eddie Editor now.')
    expect(toldWords({ name: null, at: new Date(Date.now() - 3 * 3_600_000).toISOString() }, en)).toBe('You told the person who looks after it 3 hours ago.')
  })

  test('the three reasons, and what choosing one does: only an editor hides one for everybody', () => {
    expect(PAGE_ALERT_REASONS.map((reason) => en(REASON_KEYS[reason]))).toEqual(['I will do it later', 'It is not a problem', 'It is not my part'])
    const hints = (mayEdit: boolean) => PAGE_ALERT_REASONS.map((reason) => reasonHint(reason, mayEdit, en))
    expect(hints(false)).toEqual(Array(3).fill('Hides it for you, for 14 days.'))
    expect(hints(true)).toEqual(['Hides it for you, for 14 days.', 'Hides it for everybody. The history keeps your name.', 'Hides it for you, for 14 days.'])
  })
})

describe('the order', () => {
  test('is that of the server; the one that a link leads to is first, but not before what stops the person', () => {
    const byWeight = [...PAGE_ALERT_KINDS].sort((a, b) => WEIGHTS[b] - WEIGHTS[a])
    expect(byWeight).toEqual([...PAGE_ALERT_KINDS])
    expect(new Set(Object.values(WEIGHTS)).size).toBe(PAGE_ALERT_KINDS.length)
    expect([ASKED_WEIGHT > Math.max(...Object.values(WEIGHTS)), ASKED_WEIGHT < STOPS_THE_PERSON]).toEqual([true, true])
  })
})

describe('when it is read again', () => {
  test('soon after something of this page or of no page, later after another text, and not after a comment elsewhere', () => {
    const gap = (type: string, documentId?: string) => gapOf({ type, ...(documentId ? { documentId } : {}) }, 'd1')
    expect([gap('comment.changed', 'd1'), gap('alert.changed', 'd1'), gap('workitem.updated')]).toEqual([OWN_GAP_MS, OWN_GAP_MS, OWN_GAP_MS])
    expect([gap('document.changed', 'd2'), gap('document.restored', 'd2')]).toEqual([OTHER_GAP_MS, OTHER_GAP_MS])
    expect([gap('comment.changed', 'd2'), gap('alert.changed', 'd2')]).toEqual([null, null])
  })

  test('never for a guest, or somebody who only got a link', () => {
    expect([hasPageAlerts({}), hasPageAlerts({ shared: true }), hasPageAlerts({ shared: true, guest: true })]).toEqual([true, false, false])
  })
})

describe('the addresses', () => {
  test('of a page with one of its alerts, and of what changed since a version', () => {
    expect(alertHref('/o/a/specs/K/s/x/design', 'design_behind')).toBe('/o/a/specs/K/s/x/design?alert=design_behind')
    expect(alertHref('/o/a?b=1', 'ready')).toBe('/o/a?b=1&alert=ready')
    expect(PAGE_ALERT_KINDS.map((kind) => alertOf(new URL(alertHref('/x', kind), 'http://x.test').search))).toEqual([...PAGE_ALERT_KINDS])
    expect(['', '?alert=', '?alert=nothing', '?alert=__proto__', '?alert=READY'].map(alertOf)).toEqual([null, null, null, null, null])
    const search = new URL(docChangesHref('/x', ID(3)), 'http://x.test').search
    expect([docVersionOf(search), asksForChanges(search), asksForChanges(`?docVersion=${ID(3)}`)]).toEqual([ID(3), true, false])
  })
})

// ── the history ─────────────────────────────────────────────────────────────

describe('what was put aside', () => {
  const row = (over: Partial<HiddenPageAlert> = {}): HiddenPageAlert => ({ id: ID(1), kind: 'untested', reason: 'later', forAll: false, by: { name: 'Eddie Editor', isMe: true }, at: AT, until: '2027-01-03T12:00:00.000Z', count: 2, shownAgain: null, mayShowAgain: true, ...over })

  test('says who, why, for whom and until when', () => {
    expect(hiddenWords(row(), en)).toEqual({ what: 'Criteria without a test', who: 'You put it aside on Dec 20, 2026: I will do it later', until: 'Hidden for you until Jan 3, 2027, or until something new comes to it.' })
    const all = row({ reason: 'not_a_problem', forAll: true, by: { name: 'Eddie Editor', isMe: false }, until: null })
    expect(hiddenWords(all, en)).toEqual({ what: 'Criteria without a test', who: 'Eddie Editor put it aside on Dec 20, 2026: It is not a problem', until: 'Hidden for everybody, until something new comes to it.' })
    expect(hiddenWords({ ...all, by: { name: null, isMe: false } }, en).who).toStartWith('Someone put it aside')
    expect(hiddenWords({ ...all, shownAgain: { by: 'Olivia Owner', at: AT } }, en).until).toBe('Olivia Owner had it shown again on Dec 20, 2026.')
    expect(hiddenWords({ ...all, shownAgain: { by: null, at: AT } }, en).until).toBe('It is shown again since Dec 20, 2026.')
    expect(new Set(PAGE_ALERT_KINDS.map((kind) => hiddenWords(row({ kind }), en).what)).size).toBe(PAGE_ALERT_KINDS.length)
    for (const kind of PAGE_ALERT_KINDS) expect(en(KIND_KEYS[kind])).not.toStartWith('specs.')
  })

  test('has Show again only for what is hidden still and may be shown by this person, and says why a press failed', () => {
    const rows = [row(), row({ id: ID(2), kind: 'flags', mayShowAgain: false }), row({ id: ID(3), kind: 'ready', shownAgain: { by: null, at: AT } })]
    const html = render(<PutAsideList rows={rows} problem={{ kind: 'untested', key: 'specs.alerts.notSaved' }} onShowAgain={() => Promise.resolve()} />)
    expect([...html.matchAll(/data-show-again="([a-z_]+)"/g)].map((m) => m[1])).toEqual(['untested'])
    expect(html).toContain('aria-label="Show again: Criteria without a test"')
    // two are hidden now
    expect(html).toMatch(/frame-mark-count">2</)
    expect([...html.matchAll(/role="alert"/g)]).toHaveLength(1)
    expect(textOf(html)).toContain('That did not work. Try again in a moment.')
  })
})

// ── the cards ───────────────────────────────────────────────────────────────

describe('the cards', () => {
  const card = (n: number, weight: number, over: Partial<DocumentAlert> = {}): DocumentAlert => ({ id: `card-${n}`, weight, kind: 'warning', title: `Card ${n}`, text: 'Something.', main: { label: 'Decide', onPress: () => undefined }, ...over })
  const drawn = (alerts: DocumentAlert[], isReading = false, hasLittleRoom = false, tab: SideTab = 'agent') => {
    const list = new PageList<DocumentAlert>()
    list.give('test', alerts)
    return render(<DocumentAlertsView list={list} tab={tab} isReading={isReading} hasLittleRoom={hasLittleRoom} />)
  }
  const ids = (html: string) => [...html.matchAll(/data-document-alert="([^"]+)"/g)].map((m) => m[1])

  test('0, 1, 2, 3 and 9 of them: two are drawn, and a button says how many more there are', () => {
    const many = (n: number) => drawn(Array.from({ length: n }, (_, i) => card(i, 60 - i)))
    expect([textOf(many(0)), many(0).includes('<section')]).toEqual(['', false])
    expect([1, 2, 3, 9].map((n) => [ids(many(n)).length, /data-document-alerts-more="(\d+)"/.exec(many(n))?.[1]])).toEqual([[1, undefined], [2, undefined], [2, '1'], [2, '7']])
    expect(textOf(many(9))).toContain('7 more')
  })

  test('over the chat on a phone: the heaviest one, and a button for the others', () => {
    const inChat = (n: number) => drawn(Array.from({ length: n }, (_, i) => card(i, 60 + i)), false, true)
    expect([1, 2, 9].map((n) => [ids(inChat(n)), /data-document-alerts-more="(\d+)"/.exec(inChat(n))?.[1]])).toEqual([[['card-0'], undefined], [['card-1'], '1'], [['card-8'], '8']])
  })

  test('what a tab offers itself has no card over that tab, and makes room for the next one', () => {
    const cards = [{ ...card(1, 64), offeredOn: 'comments' as const }, card(2, 62), card(3, 60)]
    expect(ids(drawn(cards))).toEqual(['card-1', 'card-2'])
    expect(ids(drawn(cards, false, false, 'comments'))).toEqual(['card-2', 'card-3'])
    expect(drawn(cards.slice(0, 1), false, false, 'comments')).not.toContain('<section')
  })

  test('while the agent works one line stands for them, and what stops the person stays', () => {
    const html = drawn([card(1, 64), card(2, 62), card(3, STOPS_THE_PERSON)], true)
    expect(ids(html)).toEqual(['card-3'])
    expect(html).toContain('data-document-alerts-folded="2"')
    expect(textOf(html)).toContain('2 things need you')
    expect(textOf(drawn([card(1, 64)], true))).toContain('1 thing needs you')
    // nothing to fold: no line
    expect(drawn([card(3, STOPS_THE_PERSON)], true)).not.toContain('data-document-alerts-folded')
    expect(textOf(drawn([], true))).toBe('')
  })

  test('only the button of the first card is filled: one next step on the page, whatever the others ask (QAL-1)', () => {
    const looks = (html: string) => [...html.matchAll(/<button[^>]*data-piece-action="main"[^>]*>/g)].map(([button]) => button.includes('bg-accent'))
    expect(looks(drawn([card(1, 62), card(2, 61)]))).toEqual([true, false])
    const quiet = { label: 'Not now', onPress: () => undefined }
    expect(looks(drawn([card(1, 61, { quiet }), card(2, 62, { quiet })]))).toEqual([true, false])
    expect(looks(drawn([card(1, 61)]))).toEqual([true])
  })

  test('a line for what went wrong is no card: it is not counted, and it says nothing of "no problems"', () => {
    const line = card(9, 0, { isLine: true, text: en('specs.alerts.notRead'), main: { label: en('specs.alerts.readAgain'), onPress: () => undefined } })
    const alone = drawn([line])
    expect(alone).toContain('data-document-alerts="0"')
    expect(alone).not.toContain('data-alert-card')
    expect(textOf(alone)).toBe('What is open on this page could not be read. Try again')
    expect(ids(drawn([card(1, 64), card(2, 63), line]))).toEqual(['card-1', 'card-2', 'card-9'])
  })

  test('a screen reader hears of a card once: not when it is unfolded again, but when its words are others, or when it went and is back', () => {
    const known = new Map<string, string>()
    const say = (...all: Array<[string, string, boolean]>) => newWords(known, all)
    expect(say()).toBe('')
    expect(say(['flags', '1 open flag', true], ['untested', '3 criteria', true])).toBe('1 open flag. 3 criteria')
    expect(say(['flags', '1 open flag', true], ['untested', '3 criteria', true])).toBeNull()
    // folded while the agent works, then unfolded
    expect([say(['flags', '1 open flag', false], ['untested', '3 criteria', false]), say(['flags', '1 open flag', true], ['untested', '3 criteria', true])]).toEqual([null, null])
    // one that lies behind "1 more" is said when it comes out
    expect([say(['flags', '2 open flags', true], ['source', 'A source', false]), say(['flags', '2 open flags', true], ['source', 'A source', true])]).toEqual(['2 open flags', 'A source'])
    expect([say(['source', 'A source', true]), say(['flags', '2 open flags', true], ['source', 'A source', true])]).toEqual([null, '2 open flags'])
    // another page has the same words: nothing is left of the one before
    expect([say(), say(['source', 'A source', true])]).toEqual(['', 'A source'])
  })

  test('"Not now" is a button with a list of reasons, named after its card; a problem is said on the card', () => {
    const quiet = { label: 'Not now', says: 'Not now: Card 1', question: 'Why not now?', choices: PAGE_ALERT_REASONS.map((id) => ({ id, label: en(REASON_KEYS[id]), onPress: () => undefined })) }
    const html = drawn([card(1, 64, { quiet, problem: 'That did not work.' })])
    expect(html).toContain('aria-label="Not now: Card 1"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toMatch(/role="alert"[^>]*data-alert-problem=""[^>]*>That did not work\./)
  })
})
