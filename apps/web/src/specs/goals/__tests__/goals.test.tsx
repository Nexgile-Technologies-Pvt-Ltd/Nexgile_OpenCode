/**
 * SCP-14 on the page Goals: which part comes up, the requirements under their goals, what a person can do with them and in
 * which words, how a goal changed, and what stands on the pages of the documents. Rendered with `react-dom/server` and the
 * real English strings; the requests run in the browser (`e2e/specs/specs-goals.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type GoalChange } from '@nexgile/platform-client'
import { LINK_TO_GOALS_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { en, render, textOf } from '../../__tests__/fixtures'
import { DocumentAlertsContext, type DocumentAlert } from '../../editor/DocumentAlerts'
import { PageList } from '../../editor/page-list'
import { matchSpecsRoute, goalsPath } from '../../paths'
import { GOALS_SKILL_SOURCE } from '../ask-agent'
import { GoalChanges, GoalWords } from '../GoalFacts'
import { GoalsChangedNotice } from '../GoalsChangedNotice'
import { GoalsLinkView } from '../GoalsLink'
import { LinkGroup, WithoutGoal, WorkRows, type LinkGroupProps } from '../GoalRows'
import { ACTIONS_OF, actionKey, bySpec, changeKind, countOf, GOALS_PAGE_VIEWS, goalsProblem, groupsOf, matchesGoal, shortGoal, VIEW_KEYS, viewOf, viewsOf } from '../model'
import { isTicked, requestsOf, withTick } from '../requirement-goals'
import { AT, DAY, DOCUMENT, documentGoals, goal, goals, id, link, requirement } from './fixtures'

const noop = () => {}
const change = (over: Partial<GoalChange> = {}): GoalChange => ({ id: id(500), was: 'Clinics can order by fax', now: 'Clinics can order by phone', byName: 'Eddie Editor', at: DAY, reason: null, reasonByName: null, reasonAt: null, ...over })
const PHONE = goal(1, 'Clinics can order by phone')
const refusal = (reason: string | null) => new PlatformApiError({ status: 409, code: 'stale_revision', message: 'no', details: reason ? { reason } : {} })

describe('the parts of the page', () => {
  test('what somebody has to decide comes up first, then what the agent proposed, else the goals; the address wins', () => {
    const list = [goal(1, 'a')]
    expect(viewOf('', goals(list, { open: 2, proposed: 3 }))).toBe('open')
    expect(viewOf('', goals(list, { proposed: 3 }))).toBe('proposed')
    expect(viewOf('', goals(list))).toBe('goals')
    expect(viewOf('?view=dropped', goals(list, { open: 2 }))).toBe('dropped')
    expect(viewOf('?view=everything', goals(list, { open: 2 }))).toBe('open')
  })
  test('parts with nothing in them are left out, but not the one that just ran empty', () => {
    const value = goals([goal(1, 'a', { counts: { serves: 1, open: 0, change: 2, dropped: 0, proposed: 0 } }), goal(2, 'b', { isGone: true, document: null })], { withoutGoal: 4, change: 1 })
    expect(viewsOf(value, 'goals')).toEqual(['goals', 'without', 'change'])
    expect(viewsOf(value, 'open')).toEqual(['open', 'goals', 'without', 'change'])
    expect(GOALS_PAGE_VIEWS.map((v) => countOf(value, v))).toEqual([0, 0, 1, 4, 1, 0, 0])
  })
  test('each has its words, and its address leads to the page', () => {
    for (const view of GOALS_PAGE_VIEWS) {
      expect(en(VIEW_KEYS[view])).not.toContain('specs.goals')
      expect(matchSpecsRoute(goalsPath('acme', 'CLIN', view).split('/specs/')[1]!.split('?')[0]!)).toEqual({ page: 'goals', key: 'CLIN' })
    }
    expect(matchSpecsRoute('CLIN/goals/1').page).toBe('notFound')
  })
  test('the button for the agent chooses the skill of the product', () => expect(GOALS_SKILL_SOURCE).toBe(LINK_TO_GOALS_SOURCE))
  test('a refusal says which goal to look at again', () => {
    expect(goalsProblem(refusal('goal_gone'))).toEqual({ key: 'specs.goals.errors.goalGone', stale: true })
    expect(goalsProblem(refusal('goal_changed'))).toEqual({ key: 'specs.goals.errors.goalChanged', stale: true })
    expect(goalsProblem(refusal(null))).toEqual({ key: 'specs.goals.errors.stale', stale: true })
    expect(goalsProblem(new PlatformApiError({ status: 403, code: 'forbidden', message: 'no', details: {} })).stale).toBeUndefined()
  })
})

describe('requirements under their goals', () => {
  const items = [requirement(1, [link(3, 'open'), link(1, 'serves')]), requirement(2, [link(3, 'open'), link(2, 'open')])]
  test('a requirement stands under each goal it waits for, by number; links in another state are left out', () => {
    expect(groupsOf(items, 'open', [PHONE, goal(3, 'gone', { isGone: true, document: null })]).map((g) => [g.number, g.goal?.isGone, g.rows.map((r) => r.requirement.anchor)])).toEqual([[2, undefined, ['2']], [3, true, ['1', '2']]])
    expect(bySpec([...items, requirement(1, [], { specId: id(701), specTitle: 'Delivery' })]).map((s) => [s.title, s.items.length])).toEqual([['Ordering', 2], ['Delivery', 1]])
  })

  const group = (state: Parameters<typeof link>[1], n: number, over: Partial<LinkGroupProps> = {}) =>
    render(<LinkGroup group={groupsOf(Array.from({ length: n }, (_, i) => requirement(i + 1, [link(3, state, over.group ? {} : { reason: 'Without it nobody could order.' })])), state, [])[0]!} at={AT} mayEdit busy={false} ticked={new Set()} onTick={noop} onAct={noop} {...over} />)
  const all = (html: string) => [...html.matchAll(/data-goal-all="(\w+)" data-goal-count="(\d+)"[^>]*>([^<]*)</g)].map((m) => [m[1], Number(m[2]), m[3]])

  test('the buttons above are for all of them, and for the ticked ones once there are any', () => {
    expect(all(group('open', 23))).toEqual([['keep', 23, 'Keep all 23…'], ['change', 23, 'All 23 to be changed'], ['drop', 23, 'Drop all 23']])
    expect(all(group('open', 23, { ticked: new Set([id(10_003), id(20_003)]) }))).toEqual([['keep', 2, 'Keep 2…'], ['change', 2, '2 to be changed'], ['drop', 2, 'Drop 2']])
    expect(all(group('proposed', 3))).toEqual([['accept', 3, 'Accept all 3'], ['decline', 3, 'Decline all 3']])
    expect(all(group('serves', 2)).map((b) => b[2])).toEqual(['Another goal for all 2…', 'None of these 2 serves it'])
    expect(all(group('dropped', 2)).map((b) => b[2])).toEqual(['Decide all 2 again'])
  })
  test('a single one has its own buttons only, each with its name; somebody who only reads has none', () => {
    const html = group('open', 1)
    expect([all(html), html.includes('type="checkbox"')]).toEqual([[], false])
    expect([...html.matchAll(/aria-label="([^"]*)" data-goal-act/g)].map((m) => m[1])).toEqual(['Keep…: Requirement 1 of Ordering', 'To be changed: Requirement 1 of Ordering', 'Drop: Requirement 1 of Ordering'])
    expect(group('open', 3, { mayEdit: false })).not.toMatch(/<button|type="checkbox"/)
  })
  test('every action has words for one, for some and for all', () => {
    for (const [state, actions] of Object.entries(ACTIONS_OF)) {
      for (const action of actions) for (const end of ['', 'All', 'Many']) for (const count of [1, 2]) expect(en(`${actionKey(action, state as 'open')}${end}`, { count })).not.toContain('specs.goals')
    }
  })
  test('a proposal says why; one to be changed says that its text is another by now, and who decided', () => {
    expect(textOf(group('proposed', 1))).toContain('The agent: Without it nobody could order.')
    expect(textOf(group('open', 1))).not.toContain('Without it nobody could order.')
    const rows = [requirement(1, [link(3, 'change', { isTextChanged: true, decided: { byName: 'Adam Admin', at: DAY } })], { openItems: 2, items: [{ id: id(1), key: 'CLIN-7', title: 'Label' }] })]
    const text = textOf(render(<LinkGroup group={groupsOf(rows, 'change', [])[0]!} at={AT} mayEdit={false} busy={false} ticked={new Set()} onTick={noop} onAct={noop} />))
    for (const words of ['Text changed since', 'Adam Admin', '2 open work items: CLIN-7 , …']) expect(text).toContain(words)
  })
  test('one that serves another goal too says so before anybody drops it', () => {
    const rows = [requirement(1, [link(2, 'serves'), link(3, 'open'), link(4, 'serves'), link(5, 'open')]), requirement(2, [link(3, 'open')])]
    const html = render(<LinkGroup group={groupsOf(rows, 'open', [])[0]!} at={AT} mayEdit busy={false} ticked={new Set()} onTick={noop} onAct={noop} />)
    expect([...html.matchAll(/data-goal-also="\d">([^<]*)</g)].map((m) => m[1])).toEqual(['Also serves GOAL-2, GOAL-4'])
  })
  test('words of a document are text, never markup', () => {
    const html = render(<LinkGroup group={groupsOf([requirement(1, [link(3, 'open')], { title: '<img src=x onerror=alert(1)>', specTitle: '<b>x</b>' })], 'open', [])[0]!} at={AT} mayEdit busy={false} ticked={new Set()} onTick={noop} onAct={noop} />)
    expect(html).not.toMatch(/<img|<b>/)
  })
  test('those without a goal are linked one by one or ticked; nothing is offered for all of them at once', () => {
    const list = [requirement(1, []), requirement(2, [])]
    const html = (ticked: string[]) => render(<WithoutGoal title="Ordering" items={list} at={AT} mayEdit busy={false} ticked={new Set(ticked)} onTick={noop} onLink={noop} />)
    expect(html([])).not.toContain('data-goal-all=')
    expect(html([list[1]!.key])).toContain('data-goal-count="1"')
  })
  test('open work is proposed for cancelling with what it is for', () => {
    const item = { id: id(3), key: 'CLIN-12', title: 'Print labels', status: 'in_progress' as const, statusName: null, assigneeName: 'Mia Member', version: 4, requirements: [{ documentId: DOCUMENT, specSlug: 'delivery', specTitle: 'Delivery', anchor: '1', title: 'A label' }] }
    const html = render(<WorkRows items={[item, { ...item, id: id(4), key: 'CLIN-13' }]} at={AT} mayEdit busy={false} ticked={new Set()} onTick={noop} onDecide={noop} />)
    for (const words of ['CLIN-12', 'Print labels', 'In progress · Mia Member', 'Requirement 1 : A label', 'Cancel all 2…', 'Keep all 2']) expect(textOf(html)).toContain(words)
  })
})

describe('a goal and how it changed', () => {
  test('the words before and now, by whom, when and why; a reason of somebody else names them', () => {
    const changed = goal(1, 'Clinics can order by phone', { changes: [change({ reason: 'Nobody has a fax.', reasonByName: 'Adam Admin', reasonAt: DAY }), change({ id: id(501), was: null, now: 'Clinics can order by fax' })] })
    const html = render(<GoalChanges goal={changed} openFirst onExplain={noop} />)
    const text = textOf(html)
    for (const words of ['Clinics can order by fax', 'Eddie Editor', 'Reason: Nobody has a fax. (Adam Admin)', 'Change the reason', '1 earlier change']) expect(text).toContain(words)
    expect([changeKind(change()), changeKind(change({ now: null })), changeKind(change({ was: null }))]).toEqual(['changed', 'gone', 'added'])
    expect(render(<GoalChanges goal={changed} openFirst onExplain={null} />)).not.toContain('<button')
    expect(render(<GoalChanges goal={PHONE} openFirst={false} onExplain={noop} />)).toBe('')
    // a goal that is gone is named by its last words: they are not said twice
    const gone = (was: string) => textOf(render(<GoalChanges goal={goal(1, 'Clinics can order by phone', { isGone: true, document: null, changes: [change({ was, now: null })] })} openFirst onExplain={null} />))
    expect([gone('Clinics can order by phone').includes('Before'), gone('Clinics can order by fax').includes('Clinics can order by fax')]).toEqual([false, true])
  })
  test('a goal links to its document, and says when its ID begins another one too', () => {
    const html = render(<GoalWords goal={{ ...PHONE, isRepeated: true }} at={AT} />)
    expect(html).toContain('/o/acme/specs/CLIN/product/problem')
    expect(textOf(html)).toContain('GOAL-1 begins another goal too')
  })
  test('looked for by its number or its words, and cut where there is little room', () => {
    expect(['GOAL-1', '1', 'phone ORDER', ''].map((q) => matchesGoal(PHONE, q))).toEqual([true, true, true, true])
    expect(matchesGoal(PHONE, 'fax')).toBe(false)
    expect([shortGoal('🩺'.repeat(5), 4), shortGoal('abc', 3)]).toEqual(['🩺🩺🩺…', 'abc'])
  })
})

describe('on the pages of the documents', () => {
  const here = (over: object) => ({ ...documentGoals().goals[0]!, isHere: true, ...over })
  test('a product document says how many requirements wait for each of its goals, and nothing about others', () => {
    const view = (list: ReturnType<typeof here>[], mayDecide = true) => <GoalsChangedNotice goals={list} orgSlug="acme" projectKey="CLIN" mayDecide={mayDecide} />
    const notice = (list: ReturnType<typeof here>[]) => render(view(list))
    expect(textOf(notice([here({ number: 3, open: 23, isGone: true }), here({ id: id(2), number: 2, open: 1 }), here({ id: id(4), number: 4, open: 5, isHere: false })]))).toBe('23 requirements served GOAL-3, which is gone. 1 requirement served GOAL-2, which has other words now. Decide about them')
    expect(notice([here({ open: 0 })])).toBe('')
    // in the frame of a document whoever may decide has a card at the top of the panel, and the others keep the line
    const inPanel = (mayDecide: boolean) => render(<DocumentAlertsContext.Provider value={new PageList<DocumentAlert>()}>{view([here({ number: 3, open: 2, isGone: true })], mayDecide)}</DocumentAlertsContext.Provider>)
    expect(inPanel(true)).toBe('')
    expect(textOf(inPanel(false))).toContain('2 requirements served GOAL-3, which is gone.')
  })
  test('the page Product leads to the goals, and says nothing in a project without one', () => {
    expect(render(<GoalsLinkView value={goals([], { withoutGoal: 0 })} href="/x" />)).toBe('')
    expect(textOf(render(<GoalsLinkView value={goals([PHONE], { withoutGoal: 2, open: 1 })} href="/x" />))).toBe('Goals 1 goal · 2 requirements without a goal · 1 to decide because a goal changed')
  })
})

describe('the goals of a requirement in its document', () => {
  const stored = new Map([
    ['1', { id: '1', anchor: '1', anchorText: 'Take an order', anchorGone: false, links: [link(1, 'serves'), link(2, 'open')] }],
    // the text gives it another number than the stored one
    ['3', { id: '2', anchor: '2', anchorText: 'Know the caller', anchorGone: false, links: [] }],
  ])
  const choices = [{ id: id(1), words: 'Clinics can order by phone' }, { id: id(2), words: 'No wrong parcel' }]
  const texts = [{ anchor: '1', title: 'Take an order' }, { anchor: '3', title: 'Know the caller' }, { anchor: '4', title: 'New one' }]
  test('a goal that changed is not ticked; ticks that are taken back ask for nothing', () => {
    expect([isTicked(new Map(), '1', stored.get('1'), id(1)), isTicked(new Map(), '1', stored.get('1'), id(2)), isTicked(new Map(), '4', undefined, id(1))]).toEqual([true, false, false])
    const once = withTick(new Map(), '1', stored.get('1'), id(1), false)
    expect(isTicked(once, '1', stored.get('1'), id(1))).toBe(false)
    expect(withTick(once, '1', stored.get('1'), id(1), true).size).toBe(0)
  })
  test('one request for each goal with the words as they were read, one for what goes, with the places as they are stored', () => {
    let ticks = withTick(new Map(), '1', stored.get('1'), id(1), false)
    ticks = withTick(ticks, '1', stored.get('1'), id(2), true)
    ticks = withTick(ticks, '3', stored.get('3'), id(2), true)
    ticks = withTick(ticks, '4', undefined, id(1), true)
    expect(requestsOf(ticks, choices, DOCUMENT, stored, texts)).toEqual([
      { action: 'link', goalId: id(1), words: 'Clinics can order by phone', places: [{ documentId: DOCUMENT, anchor: '4', title: 'New one' }] },
      { action: 'link', goalId: id(2), words: 'No wrong parcel', places: [{ documentId: DOCUMENT, anchor: '1', title: 'Take an order' }, { documentId: DOCUMENT, anchor: '2', title: 'Know the caller' }] },
      { action: 'unlink', linkIds: [id(1001)] },
    ])
    expect(requestsOf(new Map(), choices, DOCUMENT, stored, texts)).toEqual([])
  })
})
