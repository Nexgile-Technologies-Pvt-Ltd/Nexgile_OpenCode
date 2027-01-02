/**
 * The rules of the Feedback screen that begins with the question (FDB-2): which themes stand first, which answers belong to which
 * verdict, the words of a decision, of how many people wrote and of where a message came from, the bars, what a move does to a
 * message, and what "Connected" shows once.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, THEME_VERDICT_ANSWERS, THEME_VERDICT_PROBLEMS, THEME_VERDICTS, type Automation, type Connections, type FeedbackItem, type ThemeDetail, type ThemeVerdictRef } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import type { SpecsClient } from '../../../hooks/useSpecsProject'
import { ALL_FEEDBACK, asksForList } from '../../model'
import { NO_ANSWER, NO_LOOK, ORG, often, summary, T0, theme, uuid } from '../../__tests__/fixtures'
import {
  answerProblem,
  answersOf,
  answerWords,
  barHeights,
  connectedRows,
  coverChip,
  decisionWords,
  FOLD_CHARS,
  fromWords,
  growingThemes,
  holdsMore,
  isLong,
  LOOK_PROBLEM_KEYS,
  monthAhead,
  peopleWords,
  sorters,
  sortsNewItems,
  sortsWaiting,
  suggestedOf,
  themeChip,
  verdictKey,
  weekWords,
  type Words,
} from '../model'
import { twinsTold } from '../../../connections/connections-model'
import { changeEach, changeOfMove, changeOfUndo, movableItem, movableReport, type Movable } from '../moves'
import { historyOf } from '../ThemeHistory'
import { given, ITEM, verdict } from './fixtures'

const say = (words: Words) => en(words.key, words.values)
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

describe('the themes that grow', () => {
  test('those of whom most people wrote this week stand first, then most people at all, then the newest', () => {
    const list = [theme(1, { people: 30 }), theme(2, { people: 9, peopleThisWeek: 2 }), theme(3, { people: 14, peopleThisWeek: 6 }), theme(4, { people: 30 }), theme(5, { people: 12, peopleThisWeek: 2 })]
    expect(growingThemes(list, Date.parse(T0)).map((x) => x.key)).toEqual(['THM-3', 'THM-5', 'THM-2', 'THM-4', 'THM-1'])
  })

  test('an archived theme is no question; a live one is one again when people write; "Not now" waits at the end; other decisions do not', () => {
    const put = (answer: 'not_now' | 'raise') => ({ answer, lookAgainOn: answer === 'not_now' ? '2027-01-28' : null, decidedAt: T0 })
    const list = [theme(1, { status: 'archived', people: 5, peopleThisWeek: 5 }), theme(2, { status: 'shipped', people: 5 }), theme(3, { status: 'shipped', people: 5, peopleThisWeek: 1 }), theme(4, { people: 9, peopleThisWeek: 9, answered: put('not_now') }), theme(5, { people: 1, answered: put('raise') }), theme(6, { status: 'planned' })]
    expect(growingThemes(list, Date.parse(T0)).map((x) => x.key)).toEqual(['THM-3', 'THM-5', 'THM-6', 'THM-4'])
  })

  test('BTN-4: an alarm of this week counts like one person, and keeps a live theme a question; an older one does not', () => {
    const DAY = 86_400_000
    const alarms = (daysAgo: number, times = 38) => ({ times, lastAt: new Date(Date.parse(T0) - daysAgo * DAY).toISOString() })
    const list = [theme(1, { alarms: alarms(0, 1_000) }), theme(2, { peopleThisWeek: 2, people: 2 }), theme(3, { status: 'shipped', alarms: alarms(6.9) }), theme(4, { status: 'shipped', alarms: alarms(7) }), theme(5, { peopleThisWeek: 1, people: 1, alarms: alarms(1) }), theme(6)]
    expect(growingThemes(list, Date.parse(T0)).map((x) => x.key)).toEqual(['THM-2', 'THM-5', 'THM-3', 'THM-1', 'THM-6'])
  })

  test('nothing is changed in the list that comes in', () => {
    const list = Object.freeze([theme(1), theme(2, { peopleThisWeek: 1 })])
    expect(growingThemes(list, Date.parse(T0)).map((x) => x.number)).toEqual([2, 1])
  })

  test('how many people: nobody, one, many with their dots, and this week only when somebody wrote', () => {
    const words = (people: number, peopleThisWeek = 0) => peopleWords({ people, peopleThisWeek, alarms: null }, t)
    expect([words(0), words(1), words(4), words(14, 6), words(1_400, 1_000)]).toEqual(['Nobody yet', '1 person', '4 people', '14 people, 6 this week', '1,400 people, 1,000 this week'])
  })

  test('BTN-4: and how often its alarms came, which are nobody', () => {
    const words = (people: number, peopleThisWeek: number, times: number) => peopleWords({ people, peopleThisWeek, alarms: { times, lastAt: T0 } }, t)
    expect([words(0, 0, 1), words(0, 0, 1_038), words(1, 0, 38), words(14, 6, 2)]).toEqual(['1 alarm', '1,038 alarms', '1 person, 38 alarms', '14 people, 6 this week, 2 alarms'])
  })

  test('what covers it, in a word and a colour of its own', () => {
    const chip = (status: string) => coverChip({ kind: 'work_item', key: 'SHOP-3', status })
    expect([coverChip(null), coverChip({ kind: 'requirement' }), chip('in_progress'), chip('in_review'), chip('backlog'), chip('ready'), chip('blocked'), chip('done')].map((c) => [c.tone, say(c.words)])).toEqual([
      ['wait', 'No requirement'],
      ['accent', 'Requirement exists'],
      ['good', 'In work, SHOP-3'],
      ['good', 'In work, SHOP-3'],
      ['accent', 'Planned, SHOP-3'],
      ['accent', 'Planned, SHOP-3'],
      ['accent', 'Planned, SHOP-3'],
      ['neutral', 'Done, SHOP-3'],
    ])
    expect(say(themeChip({ cover: { kind: 'requirement' }, answered: { answer: 'not_now', lookAgainOn: '2027-01-28', decidedAt: T0 }, liveSince: null, cameBack: false }, Date.parse(T0)).words)).toBe('Not now, until Jan 28, 2027')
    expect(say(themeChip({ cover: { kind: 'requirement' }, answered: { answer: 'write', lookAgainOn: null, decidedAt: T0 }, liveSince: null, cameBack: false }, Date.parse(T0)).words)).toBe('Requirement exists')
  })
})

describe('the answers', () => {
  const next = (o: Partial<ThemeDetail['next']> = {}): ThemeDetail['next'] => ({ ...NO_ANSWER, ...o })

  test('raising needs an open work item; the other three are always there', () => {
    expect(answersOf({ next: next() })).toEqual(['fix', 'write', 'not_now'])
    expect(answersOf({ next: next({ workItem: ITEM }) })).toEqual(['raise', 'fix', 'write', 'not_now'])
  })

  test('for each verdict the agent would take the answer it gave, and one that is not offered any more becomes "Fix it now"', () => {
    for (const kind of THEME_VERDICTS) {
      for (const answer of THEME_VERDICT_ANSWERS) {
        for (const workItem of [null, ITEM]) {
          const at = { next: next({ workItem }), look: { ...NO_LOOK, verdict: verdict({ verdict: kind, answer }) } }
          expect(answersOf(at)).toContain(suggestedOf(at)!)
          expect(suggestedOf(at)).toBe(answer === 'raise' && !workItem ? 'fix' : answer)
        }
      }
    }
    expect(suggestedOf({ next: next(), look: NO_LOOK })).toBeNull()
  })

  test('the two lines of each button say what it does for this person', () => {
    const words = (answer: Parameters<typeof answerWords>[0], o: Partial<ThemeDetail['next']> = {}) => Object.values(answerWords(answer, next(o))).map(say)
    expect(words('raise', { workItem: ITEM })).toEqual(['Raise SHOP-2 to urgent', 'Tells Mia Member why'])
    expect(words('raise', { workItem: { ...ITEM, priority: 'urgent', assignee: null } })).toEqual(['SHOP-2 is urgent already', 'Nobody owns it yet'])
    expect(words('raise', { workItem: { ...ITEM, assignee: { userId: uuid('0501', 1), name: null } } })[1]).toBe('Tells its owner why')
    expect(words('fix')).toEqual(['Fix it now', 'Makes a work item and lets Cowork build it. You look at it once more before it starts'])
    expect(words('fix', { fix: 'ask' })[1]).toBe('Makes a work item and asks somebody who may let Cowork build it')
    expect(words('fix', { fix: 'off' })[1]).toBe('Makes a work item for somebody to build')
    expect((['may', 'ask', 'off'] as const).map((fix) => words('fix', { fix, workItem: ITEM })[1])).toEqual(['Lets Cowork build SHOP-2. You look at it once more before it starts', 'Asks somebody who may let Cowork build SHOP-2', 'Makes SHOP-2 ready for somebody to build'])
    expect(words('write')).toEqual(['Write a requirement', 'When nothing asks for it yet'])
    expect(words('not_now')).toEqual(['Not now', 'Says why, and looks again in a month'])
  })

  test('every verdict and every reason for none has its words', () => {
    expect(THEME_VERDICTS.map((kind) => en(verdictKey({ verdict: kind, against: false })))).toEqual(['This is a known gap, not a bug', 'This is a new wish', 'This is a bug', 'This came back', 'It is not clear yet what this is'])
    expect(en(verdictKey({ verdict: 'known_gap', against: true }))).toBe('This was decided against')
    for (const problem of THEME_VERDICT_PROBLEMS) expect(en(LOOK_PROBLEM_KEYS[problem])).toStartWith('The agent')
  })

  test('a decision says what came of it, also when that was deleted since', () => {
    const spec = { id: uuid('5bec', 1), slug: 'ways-to-pay', title: 'Ways to pay' }
    expect(
      [
        given(),
        given({ workItem: null }),
        given({ answer: 'fix', workItem: { ...ITEM, status: 'ready' } }),
        given({ answer: 'fix', asked: true, workItem: { ...ITEM, status: 'backlog' } }),
        ...(['in_progress', 'in_review', 'canceled', 'done'] as const).map((status) => given({ answer: 'fix', asked: status === 'in_review', workItem: { ...ITEM, status } })),
        given({ answer: 'fix', workItem: null }),
        given({ answer: 'write', workItem: null, spec }),
        given({ answer: 'write', workItem: null }),
        given({ answer: 'not_now', workItem: null, lookAgainOn: '2027-01-28', reason: 'After the summer' }),
      ].map((g) => say(decisionWords(g))),
    ).toEqual([
      'SHOP-2 was raised to urgent.',
      'A work item was raised to urgent. It is no longer there.',
      'SHOP-2 is to be built now.',
      'SHOP-2 is to be built now. Somebody who may start Cowork was asked.',
      'SHOP-2 is being built.',
      'SHOP-2 was built. Somebody has to look at it.',
      'SHOP-2 was to be built, and then canceled.',
      'SHOP-2 is done.',
      'It is to be built now. The work item is no longer there.',
      'A requirement was started: Ways to pay.',
      'A requirement was started. It is no longer there.',
      'Not now. The question comes back on Jan 28, 2027.',
    ])
  })

  test('a month ahead is the same day, or the last one of a shorter month', () => {
    expect(['2026-12-28T04:00:00Z', '2027-01-31T23:59:59Z', '2028-01-30T00:00:00Z', '2027-12-31T12:00:00Z'].map((at) => monthAhead(Date.parse(at)))).toEqual(['2027-01-28', '2027-02-28', '2028-02-29', '2028-01-31'])
  })

  test('a refused answer: what somebody decided meanwhile, a theme that was archived, an item that was finished, and the rest', () => {
    const refused = (status: number, code: string, details: unknown = {}) => answerProblem(new PlatformApiError({ status, code: code as never, message: 'no', details, routeId: 'specs.themeAnswers.give' } as never))
    const current = given()
    expect(refused(409, 'version_conflict', { current })).toMatchObject({ decided: { current } })
    expect(refused(409, 'version_conflict', { current: null })).toMatchObject({ decided: { current: null } })
    expect(refused(409, 'conflict', { reason: 'theme_archived' })).toEqual({ problem: { key: 'specs.feedback.desk.errors.archived', conflict: true }, decided: null })
    expect(refused(409, 'item_closed').problem.key).toBe('specs.feedback.desk.errors.itemClosed')
    expect(refused(422, 'limit_reached').problem.key).toBe('specs.feedback.desk.errors.tooMany')
    expect(refused(409, 'set_in_tracker', { fields: ['priority'], key: 'SHOP-9' }).problem).toEqual({ key: 'specs.feedback.desk.errors.inTracker', values: { tracker: 'Jira', key: 'SHOP-9' } })
    expect(refused(500, 'internal')).toMatchObject({ decided: null })
  })
})

describe('what people said, and how often', () => {
  test('where it came from: the sender or the way, then device, page and version', () => {
    const from = { sender: null, device: null, page: null, version: null }
    expect(fromWords({ source: 'application', from: { sender: 'Form in the shop', device: 'iPhone 15', page: '/basket', version: '4.12' } }, t)).toBe('Form in the shop, iPhone 15, page /basket, version 4.12')
    expect(['web_form', 'application', 'api', 'mcp', 'member'].map((source) => fromWords({ source, from }, t))).toEqual(['web_form', 'application', 'api', 'mcp', 'member'].map((source) => en(({ web_form: 'specs.feedback.source.webForm', application: 'specs.feedback.source.application', api: 'specs.feedback.source.api', mcp: 'specs.feedback.source.mcp', member: 'specs.feedback.source.member' } as Record<string, string>)[source]!)))
  })

  test('a long message is folded, by its letters or by its lines', () => {
    expect([isLong('a'.repeat(FOLD_CHARS)), isLong('a'.repeat(FOLD_CHARS + 1)), isLong('a\nb\nc\nd\ne'), isLong('a\nb\nc\nd\ne\nf')]).toEqual([false, true, false, true])
  })

  test('the bars: the highest week is full, one with somebody never looks empty, and nobody at all is no division by zero', () => {
    expect(barHeights(often(14, [0, 1, 2, 1, 2, 2, 0, 6]))).toEqual([0, 17, 33, 17, 33, 33, 0, 100])
    expect(barHeights(often(501, [1, 500])).slice(-2)).toEqual([4, 100])
    expect(barHeights(often(0))).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
    expect([0, 6, 7].map((i) => say(weekWords(i, 8)))).toEqual(['7 weeks ago', '1 week ago', 'this week'])
  })
})

describe('the agent that sorts', () => {
  const automation = (o: object = {}) => ({ state: 'active', enabled: true, triggers: [{ type: 'feedback_created' }], ...o }) as never
  test('on, paused and off', () => {
    expect(sortsNewItems([automation()], null as never)).toBe('on')
    expect(sortsNewItems([automation({ state: 'paused' })], null as never)).toBe('paused')
    expect(sortsNewItems([automation()], { pausedAt: T0 } as never)).toBe('paused')
    expect(sortsNewItems([automation({ enabled: false }), automation({ triggers: [{ type: 'code_push' }] })], null as never)).toBe('off')
    expect(sortsNewItems([], null as never)).toBe('off')
  })
  test('the runs that wait for a yes are counted for the automations that sort, not for others', () => {
    const facts = [{ automationId: 'a', waiting: 2 }, { automationId: 'b', waiting: 5 }, { automationId: 'c', waiting: 1 }]
    expect(sortsWaiting(facts, ['a', 'c'])).toBe(3)
    expect(sortsWaiting(facts, [])).toBe(0)
    const all: Pick<Automation, 'id' | 'enabled' | 'triggers'>[] = [automation({ id: 'a' }), automation({ id: 'b', enabled: false }), automation({ id: 'c', triggers: [{ type: 'code_push' }] })]
    expect(sorters(all).map((a) => a.id)).toEqual(['a'])
  })
})

describe('"More" is open when something stands in it', () => {
  test('each field opens it, and none does not', () => {
    const bare = { ...theme(1), look: NO_LOOK, next: NO_ANSWER, brief: null, case: null, links: [], description: null } as unknown as ThemeDetail
    expect(holdsMore(bare)).toBe(false)
    for (const o of [{ description: 'x' }, { type: 'bug' }, { priority: 'high' }, { feature: { id: 'f' } }, { assignee: { id: 'p' } }, { labels: ['a'] }, { brief: { text: 'b' } }, { case: { state: 'draft' } }]) expect(holdsMore({ ...bare, ...o } as unknown as ThemeDetail)).toBe(true)
  })
})

describe('what it is connected with', () => {
  const place = { orgSlug: 'acme', projectKey: 'SHOP' }
  const requirement = (o: object = {}) => ({ kind: 'requirement', documentId: uuid('d0c0', 1), documentKind: 'requirements', specSlug: 'saved-basket', name: null, anchor: '001', label: 'Saved basket 001', text: 'Keep the basket for people who sign in.', approved: true, ...o }) as ThemeVerdictRef
  const at = (restsOn: ThemeVerdictRef[], links: object[] = []) => ({ look: { ...NO_LOOK, verdict: verdict({ restsOn }) }, links }) as unknown as ThemeDetail
  const node = (o: object) => ({ id: 'n', title: 'A title', state: null, place: {}, ...o })

  test('the requirement, the item and the design, each once and in this order; the document and the spec of the requirement are not said again', () => {
    const connections = {
      nodes: [
        node({ kind: 'spec', title: 'Saved basket', state: 'open', place: { spec: 'saved-basket' } }),
        node({ kind: 'feature', title: 'Saved basket', state: 'approved', place: { spec: 'saved-basket', documentId: uuid('d0c0', 1), documentKind: 'requirements' } }),
        node({ kind: 'design', title: 'Checkout service', state: 'approved', place: { spec: 'saved-basket', documentId: uuid('d0c0', 2), documentKind: 'design' } }),
        node({ kind: 'work_item', key: 'SHOP-2', title: 'Keep the basket', state: 'in_progress', fact: null }),
        { hidden: true },
      ],
    } as unknown as Connections
    const rows = connectedRows(at([requirement(), { kind: 'work_item', id: ITEM.id, label: 'SHOP-2', text: 'Keep the basket', status: 'backlog', priority: 'high', type: 'story' }], [{ id: 'l', toKind: 'spec', key: 'saved-basket', title: 'Saved basket' }]), connections, place)
    expect(rows.map((r) => [r.kind, r.name, r.state && ('key' in r.state ? en(r.state.key) : r.state.text)])).toEqual([
      ['requirement', 'Saved basket 001', 'Agreed'],
      ['work_item', 'SHOP-2', 'In progress'],
      ['design', 'Checkout service', 'Agreed'],
    ])
    expect(rows.map((r) => r.href)).toEqual(['/o/acme/specs/SHOP/s/saved-basket/requirements#001', '/o/acme/specs/SHOP/items/SHOP-2', '/o/acme/specs/SHOP/s/saved-basket/design'])
    expect(rows.every((r) => !('document' in r) && !('spec' in r))).toBe(true)
  })

  test('two pages of one name are told apart', () => {
    const page = (n: number, name: string) => node({ ref: `feature:${n}`, kind: 'feature', key: null, title: 'Basket', place: { name, documentId: uuid('d0c0', n), documentKind: 'feature' } })
    const rows = connectedRows(at([]), twinsTold({ nodes: [page(3, 'basket'), page(4, 'basket-2')] } as unknown as Connections), place)
    expect(rows.map((r) => [r.name, r.href])).toEqual([['Basket (basket)', '/o/acme/specs/SHOP/features/basket'], ['Basket (basket-2)', '/o/acme/specs/SHOP/features/basket-2']])
  })

  test('without the connections the theme itself still says what it knows; text and name that are the same are said once', () => {
    const rows = connectedRows(at([requirement({ label: 'Saved basket', text: 'Saved basket', anchor: null, approved: false })], [{ id: 'l', toKind: 'work_item', key: 'OTHER-7', title: 'Of another project' }, { id: 'm', toKind: 'spec', key: 'prices', title: 'Prices' }]), null, place)
    expect(rows.map((r) => [r.name, r.title, r.href])).toEqual([
      ['Saved basket', null, '/o/acme/specs/SHOP/s/saved-basket/requirements'],
      ['Prices', null, '/o/acme/specs/SHOP/s/prices'],
      ['OTHER-7', 'Of another project', '/o/acme/specs/OTHER/items/OTHER-7'],
    ])
    expect(connectedRows(at([]), null, place)).toEqual([])
  })
})

describe('moving messages', () => {
  const at = (o: Partial<Movable> = {}): Movable => ({ id: uuid('fb00', 1), key: 'FB-1', title: 'Item 1', updatedAt: T0, themeId: null, status: 'new', ...o })
  const refuse = (status: number, code: string, details = {}) => new PlatformApiError({ status, code: code as never, message: 'no', details, routeId: 'specs.feedback.update' } as never)

  test('into a theme; out of one it is to be sorted again, unless somebody planned or finished it', () => {
    expect(changeOfMove(at(), { id: 'T', key: 'THM-1' })).toEqual({ themeId: 'T' })
    expect((['triaged', 'planned', 'done', 'duplicate'] as const).map((status) => changeOfMove(at({ status, themeId: 'T' }), null))).toEqual([{ themeId: null, status: 'new' }, { themeId: null }, { themeId: null }, { themeId: null }])
  })

  test('back is where it was and as it was; a duplicate keeps its status, which it may not be given alone', () => {
    expect(changeOfUndo(at())).toEqual({ themeId: null, status: 'new' })
    expect(changeOfUndo(at({ themeId: 'T', status: 'planned' }))).toEqual({ themeId: 'T', status: 'planned' })
    expect(changeOfUndo(at({ themeId: 'T', status: 'duplicate' }))).toEqual({ themeId: 'T' })
  })

  test('what is read of an item and of a report is enough to move it and to take it back', () => {
    expect(movableItem(summary(3, { theme: { id: 'T', key: 'THM-1', title: 'x' }, status: 'planned' }))).toMatchObject({ key: 'FB-3', themeId: 'T', status: 'planned', updatedAt: T0 })
    expect(movableReport({ id: 'r', key: 'FB-9', title: 'x', status: 'triaged', updatedAt: T0 } as never, 'T')).toEqual({ id: 'r', key: 'FB-9', title: 'x', status: 'triaged', updatedAt: T0, themeId: 'T' })
  })

  test('each with the version the person saw; one that somebody changed or deleted is counted and holds up no other; undo holds the moved ones only', async () => {
    const asked: unknown[] = []
    const answers: Array<{ item: Partial<FeedbackItem> } | Error> = [{ item: { updatedAt: '2026-12-02T11:00:00.000Z' } }, refuse(409, 'version_conflict', { current: { id: 'i2', theme: null, status: 'triaged' } }), refuse(404, 'not_found'), refuse(500, 'internal'), { item: { updatedAt: '2026-12-02T11:00:01.000Z' } }]
    const client = {
      async call(id: string, input: { params: { itemId: string }; body: unknown }) {
        asked.push([id, input.params.itemId, input.body])
        const next = answers.shift()!
        if (next instanceof Error) throw next
        return next
      },
    } as unknown as SpecsClient
    const items = [1, 2, 3, 4, 5].map((n) => at({ id: `i${n}`, key: `FB-${n}`, updatedAt: `2026-12-02T10:00:0${n}.000Z` }))
    const outcome = await changeEach(client, ORG, items, (item) => changeOfMove(item, { id: 'T', key: 'THM-1' }))
    expect(outcome).toMatchObject({ moved: 2, conflicts: 2, failed: 1 })
    expect(outcome.problem).not.toBeNull()
    expect(outcome.undo.map((item) => [item.key, item.updatedAt])).toEqual([['FB-1', '2026-12-02T11:00:00.000Z'], ['FB-5', '2026-12-02T11:00:01.000Z']])
    expect(asked.map((call) => (call as unknown[])[2])).toEqual(items.map((item) => ({ themeId: 'T', updatedAt: item.updatedAt })))
  })
})

describe('the history, and the addresses', () => {
  test('decisions and what the agent said stand in one line of time, the newest first', () => {
    const day = (n: number) => `2026-12-0${n}T10:00:00.000Z`
    const rows = historyOf([given({ id: 'b', decidedAt: day(4) }), given({ id: 'a', decidedAt: day(2) })], [verdict({ id: 'w', madeAt: day(3) }), verdict({ id: 'v', madeAt: day(1) })])
    expect(rows.map((r) => r.id)).toEqual(['b', 'w', 'a', 'v'])
  })

  test('an address with a filter, as links of before have it, asks for the list; the plain one and nonsense ask what should happen', () => {
    expect([ALL_FEEDBACK, '?status=planned', '?days=30', '?theme=none', '?q=basket', '?source=api'].map(asksForList)).toEqual([true, true, true, true, true, true])
    expect(['', '?', '?status=nonsense', '?theme=1', '?days=-1', '?view=other', '?q='].map(asksForList)).toEqual([false, false, false, false, false, false, false])
  })
})
