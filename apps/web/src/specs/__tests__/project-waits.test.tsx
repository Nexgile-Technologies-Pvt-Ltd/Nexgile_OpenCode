/**
 * SHL-3 without a browser: "Waits for you". The words, the chip, the verb and the way of each kind; the lines and the
 * card in each state (nothing yet, nothing, one, five of more, put off, a kind that is missing, an error), and the page of the whole
 * list. The order is the server's (home-waits/__tests__/order.test.ts); each button is pressed in `e2e/specs/specs-home-waits.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { HOME_PAGE_ALERTS, LATE_ITEM_STATUSES, PROJECT_WAIT_KINDS, type HomePageAlert, type ProjectWait, type ProjectWaitKind, type ProjectWaits } from '@nexgile/platform-client'
import { isWalkAddress } from '../comments/walk/model'
import type { RecentEntry } from '../home/recent'
import { fasterWords, movedOut, stillToGo, type PutOffChanges, type PutOffs } from '../home/use-waits'
import { ACTION_KEYS, CHIP_KEYS, chipOf, faceOf, KIND_KEYS, reviewWalksFrom, waitDetails, waitHref, waitTitle, walkKey } from '../home/waits'
import { WaitRows } from '../home/WaitRows'
import { WaitsForYou, type WaitsForYouProps } from '../home/WaitsForYou'
import { alertOf, askedApprovalPath, asksForApprovals, asksForRulesFirst, matchSpecsRoute, waitsPath } from '../paths'
import { readViewSearch } from '../views/model/query-url'
import { en, render, textOf } from './fixtures'

const PLACE = { orgSlug: 'acme', projectKey: 'NEX' }
const NOW = Date.parse('2026-12-19T12:00:00.000Z')
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const AGO = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString()

const inSpec = (kind: 'requirements' | 'design', title: string) => ({ documentId: ID(1), specId: ID(2), specSlug: 'saved-baskets', specName: 'Saved baskets', kind, name: null, title })
const every = (kind: ProjectWaitKind, n = 9) => ({ id: `${kind}:${ID(n)}`, weight: 'stops_others' as const, title: null, person: { name: 'Eddie Editor' }, byAgent: false, since: AGO(3), dueOn: null })

/** One of each kind, as the server answers them. */
const WAITS: { [K in ProjectWaitKind]: Extract<ProjectWait, { kind: K }> } = {
  urgent_fix: { ...every('urgent_fix'), kind: 'urgent_fix', weight: 'urgent', action: 'settle', title: 'The server was down', dueOn: '2026-12-17', fixId: ID(9), key: 'NEX-7' },
  late_items: { ...every('late_items'), kind: 'late_items', weight: 'urgent', action: 'finish', title: 'Print the receipt', person: null, dueOn: '2026-12-17', waiting: 1, key: 'NEX-8' },
  approval: { ...every('approval'), kind: 'approval', action: 'review', title: 'Gift cards', phase: 'design', document: inSpec('design', 'Design'), standsInFor: null, comments: { open: 0, settled: 2 } },
  comment: { ...every('comment'), kind: 'comment', action: 'answer', title: 'How long is it kept?', threadId: ID(9), finding: null, document: inSpec('requirements', 'Requirements'), quote: 'the basket' },
  blocked_item: { ...every('blocked_item'), kind: 'blocked_item', action: 'unblock', title: 'Send the receipt', key: 'NEX-12', reason: 'The bank has not answered.' },
  automation_call: { ...every('automation_call'), kind: 'automation_call', action: 'decide', title: 'Read what people say', byAgent: true, runId: ID(9), tool: 'triage_feedback', about: { key: 'FB-2', title: 'The list on the tablet is empty' }, test: false, expiresAt: '2026-12-26T12:00:00.000Z' },
  question_set: { ...every('question_set'), kind: 'question_set', action: 'answer', title: 'Before we build the basket', dueOn: '2026-12-24', setId: ID(9), waiting: 4 },
  sent_page: { ...every('sent_page'), kind: 'sent_page', action: 'read', waiting: 4 },
  rule_check: { ...every('rule_check'), kind: 'rule_check', action: 'answer', waiting: 3 },
  rule_sample: { ...every('rule_sample'), kind: 'rule_sample', action: 'answer', title: 'The old till', systemId: ID(9), waiting: 38, size: 61 },
  expert_question: { ...every('expert_question'), kind: 'expert_question', action: 'answer', waiting: 2, toRead: 0 },
  restricted_text: { ...every('restricted_text'), kind: 'restricted_text', action: 'decide', person: null, waiting: 1 },
  contract_clause: { ...every('contract_clause'), kind: 'contract_clause', action: 'read', title: 'The shop hands over its data.', dueOn: '2026-12-31', demandId: ID(9), listId: ID(8), listName: 'Contract with Acme', number: '2.4', delivery: 'not_started' },
  open_point: { ...every('open_point'), kind: 'open_point', action: 'decide', title: 'Is it kept for 30 or for 90 days?', dueOn: '2026-12-31', number: 12, pointKind: 'contradiction', standsInFor: null },
  refused_feedback: { ...every('refused_feedback'), kind: 'refused_feedback', action: 'decide', title: 'Storefront', person: null, senderId: ID(9), from: 'https://shop.example' },
  wrong_code: { ...every('wrong_code'), kind: 'wrong_code', weight: 'differs', action: 'assign', title: 'The reminder goes out after 45 days', key: 'NEX-31', place: 'item', isMine: false, priority: 'high' },
  difference: { ...every('difference'), kind: 'difference', weight: 'differs', action: 'decide', title: 'How long is a basket kept?', person: null, byAgent: true, number: 41, sides: [{ kind: 'requirement', value: '90 days' }, { kind: 'code', value: '60 days' }], document: inSpec('requirements', 'Requirements'), anchor: '1.1', threadId: ID(9), pullRequest: 214 },
  reworded_item: { ...every('reworded_item'), kind: 'reworded_item', weight: 'differs', action: 'read', title: 'Keep the basket', person: null, dueOn: '2026-12-31', key: 'NEX-32', criteria: ['1.1', '1.2'], count: 2 },
  chat_question: { ...every('chat_question'), kind: 'chat_question', weight: 'unfinished', action: 'answer', title: 'A basket on every device', person: null, byAgent: true, chatId: ID(9), waiting: 3 },
  meeting: { ...every('meeting'), kind: 'meeting', weight: 'proposed', action: 'review', title: 'Weekly, 12 December', person: null, byAgent: true, fileId: ID(9), waiting: 4 },
  page_alert: { ...every('page_alert'), kind: 'page_alert', weight: 'unfinished', action: 'draft_tests', person: null, alert: 'untested', document: inSpec('requirements', 'Requirements'), count: 4 },
  long_run: { ...every('long_run'), kind: 'long_run', weight: 'unfinished', action: 'read', title: null, person: null, byAgent: true, runId: ID(9), needs: 'pages', waiting: 15 },
  past_work: { ...every('past_work'), kind: 'past_work', weight: 'proposed', action: 'read', title: null, person: null, byAgent: true, needs: 'items' },
  old_system: { ...every('old_system'), kind: 'old_system', weight: 'unfinished', action: 'go_on', title: 'The old till', person: null, systemId: ID(9), step: 'compare' },
  written_page: { ...every('written_page'), kind: 'written_page', weight: 'proposed', action: 'read', title: 'The shelves of the shop', person: null, byAgent: true, chatId: ID(9), waiting: 14 },
  suggestion: { ...every('suggestion'), kind: 'suggestion', weight: 'proposed', action: 'review', title: 'Saved baskets', byAgent: true, document: inSpec('design', 'Design'), suggestionId: ID(9), pending: 1 },
  proposed_point: { ...every('proposed_point'), kind: 'proposed_point', weight: 'proposed', action: 'review', person: null, byAgent: true, waiting: 3, number: null },
  status_proposal: { ...every('status_proposal'), kind: 'status_proposal', weight: 'proposed', action: 'review', title: 'Keep the basket', byAgent: true, proposalId: ID(9), jobId: ID(7), key: 'NEX-3', verdict: 'done' },
  skill_proposal: { ...every('skill_proposal'), kind: 'skill_proposal', weight: 'proposed', action: 'read', title: 'Write requirements', person: null, byAgent: true, proposalId: ID(9), change: 'change_skill', saw: 'People asked for the case that it fails.', seen: [{ kind: 'chat', places: 8, of: 11 }] },
}
const said = (wait: ProjectWait) => waitDetails(wait, en, NOW, 'en').map((p) => p.text).join(' · ')

describe('the words of a line', () => {
  const LINES: Record<ProjectWaitKind, [chip: string, title: string, why: string, verb: string]> = {
    urgent_fix: ['Spec is late', 'NEX-7 The server was down', 'Fixed without its spec, which Eddie Editor owed by Dec 17, 2026', 'Settle'],
    approval: ['Approve', 'Design: Gift cards', 'Eddie Editor asked 3 hours ago · 2 comments are settled', 'Review'],
    comment: ['Comment', 'How long is it kept?', 'Eddie Editor wrote in Saved baskets › Requirements 3 hours ago · about “the basket”', 'Answer'],
    late_items: ['Late', 'NEX-8 Print the receipt', 'Overdue, was due Dec 17, 2026', 'Finish'],
    blocked_item: ['Blocked', 'NEX-12 Send the receipt', 'The bank has not answered. · Eddie Editor blocked it 3 hours ago', 'Unblock'],
    automation_call: ['Automation', 'Read what people say', 'About FB-2 The list on the tablet is empty · Waits to: Triage feedback items · 3 hours ago', 'Decide'],
    question_set: ['Questions', 'Before we build the basket', 'Eddie Editor asked 3 hours ago · 4 questions · Due Dec 24, 2026', 'Answer'],
    sent_page: ['Pages', '4 pages of the agent wait for you', 'Eddie Editor sent them 3 hours ago', 'Read'],
    written_page: ['Pages', '14 pages that the agent wrote are not in the project yet', 'In the chat “The shelves of the shop” · 3 hours ago', 'Read'],
    rule_check: ['Rules', '3 rules', 'Eddie Editor asked 3 hours ago · Are they right?', 'Answer'],
    rule_sample: ['Rules', '38 of the 61 rules of a sample', 'Eddie Editor asked 3 hours ago · From the old system “The old till”', 'Answer'],
    expert_question: ['Question', '2 questions', 'Eddie Editor asked 3 hours ago', 'Answer'],
    restricted_text: ['Restricted', '1 text', 'Written for you 3 hours ago, from files that not everybody may read', 'Decide'],
    contract_clause: ['Contract', '2.4 The shop hands over its data.', 'Due Dec 31, 2026 · Not started · Contract with Acme', 'Read'],
    open_point: ['Open point', 'Is it kept for 30 or for 90 days?', 'Contradiction · Eddie Editor asked 3 hours ago · Due Dec 31, 2026', 'Decide'],
    refused_feedback: ['Cannot send', 'Storefront', 'Somebody wanted to send feedback from shop.example 3 hours ago and could not', 'Decide'],
    wrong_code: ['Code is wrong', 'NEX-31 The reminder goes out after 45 days', 'High priority · Nobody has it yet · Eddie Editor decided that the code is wrong, 3 hours ago', 'Assign'],
    difference: ['Code differs', 'How long is a basket kept?', 'The requirement says 90 days, the code says 60 days · Found in pull request 214 3 hours ago', 'Decide'],
    reworded_item: ['Words changed', 'NEX-32 Keep the basket', '1.1, 1.2 say something else than when the work began · 3 hours ago · Due Dec 31, 2026', 'Read'],
    chat_question: ['The agent asks', 'A basket on every device', 'The agent goes on when you have answered 3 questions · 3 hours ago', 'Answer'],
    meeting: ['Meeting', 'Weekly, 12 December', '4 decisions are on no page yet · The agent read it 3 hours ago', 'Review'],
    page_alert: ['No test', 'Saved baskets › Requirements', '4 criteria have no test · 3 hours ago', 'Draft the tests'],
    long_run: ['Whole product', 'The whole product is written', '15 pages that the agent wrote are not in the project yet · 3 hours ago', 'Read'],
    past_work: ['Finished work', 'The work already done is listed', 'Look at the finished items and take them over · 3 hours ago', 'Read'],
    old_system: ['Old system', 'The old till', 'The next step is Compare', 'Go on'],
    suggestion: ['Suggestion', 'Saved baskets › Design', 'The agent proposed 1 change 3 hours ago', 'Review'],
    proposed_point: ['Open point', '3 open points', 'The agent added them, the first 3 hours ago. Open each to answer or dismiss it.', 'Review'],
    status_proposal: ['Status', 'NEX-3 Keep the basket', '3 hours ago', 'Review'],
    skill_proposal: ['Improve', 'The agent proposes a better skill: Write requirements', 'People asked for the case that it fails. Seen in 8 of 11 shared chats. · 3 hours ago', 'Read'],
  }
  for (const kind of PROJECT_WAIT_KINDS) {
    test(`${kind}: the chip, its name, why it waits and one verb`, () => {
      const wait = WAITS[kind]
      const [chip, title, why, verb] = LINES[kind]
      const chipHere = chipOf(wait)
      expect('key' in chipHere ? en(chipHere.key) : chipHere.finding).toBe(chip)
      expect(waitTitle(wait, en)).toContain(title)
      expect(said(wait)).toContain(why)
      expect(said(wait)).not.toMatch(/undefined|null|specs\./)
      expect(en(ACTION_KEYS[wait.action])).toBe(verb)
      expect(en(KIND_KEYS[kind])).not.toStartWith('specs.')
      if (kind !== 'page_alert') expect(en(CHIP_KEYS[kind])).not.toStartWith('specs.')
    })
  }

  test('PAS-2: the reading of the work already done that is paused says who lets it go on', () => {
    const paused: ProjectWait = { ...WAITS.past_work, needs: 'go_on', weight: 'unfinished', action: 'go_on' }
    expect([waitTitle(paused, en), said(paused)]).toEqual(['Reading the work already done is paused', 'It goes on when you say so · 3 hours ago'])
  })

  test('WLK-1: a long run says what it needs: its tree, that it goes on, its pages, and then what stands open in them, which leads to its report', () => {
    const of = (over: Partial<Extract<ProjectWait, { kind: 'long_run' }>>) => {
      const wait = { ...WAITS.long_run, ...over } as ProjectWait
      return [waitTitle(wait, en), said(wait), waitHref(wait, PLACE)]
    }
    expect(of({ needs: 'tree', action: 'decide' })).toEqual(['The tree of the whole product is ready', 'Nothing is written before you approve it · 3 hours ago', '/o/acme/specs/NEX/recovery'])
    expect(of({ needs: 'go_on', action: 'go_on' })).toEqual(['The run that writes the whole product is paused', 'It goes on when you say so · 3 hours ago', '/o/acme/specs/NEX/recovery'])
    const report = `/o/acme/specs/NEX/recovery/report?run=${ID(9)}`
    expect(of({ needs: 'decisions', action: 'decide', waiting: 1_036 })).toEqual(['Decide what the whole product leaves open', 'Its report names what is still open, the most important first · 3 hours ago', report])
    expect(matchSpecsRoute(report.split('?')[0]!.slice('/o/acme/specs/'.length)).page).not.toBe('notFound')
  })

  test('a sample of which nothing is graded, and one of a server that does not say how large it is: only what waits', () => {
    const title = (over: object) => waitTitle({ ...WAITS.rule_sample, ...over } as ProjectWait, en)
    expect([title({ waiting: 40, size: 40 }), title({ size: undefined }), title({ waiting: 1, size: 61 }), title({ waiting: 1_200, size: 2_400 })]).toEqual(['40 rules of a sample', '38 rules of a sample', '1 of the 61 rules of a sample', '1,200 of the 2,400 rules of a sample'])
  })
  test('what is wrong with a passage is the chip of its comment; of two documents that differ the chip does not speak of code', () => {
    expect(chipOf({ ...WAITS.comment, finding: 'unclear' })).toEqual({ finding: 'unclear' })
    expect(chipOf({ ...WAITS.difference, sides: [{ kind: 'requirement', value: null }, { kind: 'design', value: null }] })).toEqual({ key: CHIP_KEYS.difference, tone: 'differs' })
  })

  test('an open point of which nobody assumed anything yet is called a question', () => {
    const point = WAITS.open_point as Extract<ProjectWait, { kind: 'open_point' }>
    expect(said({ ...point, pointKind: 'assumption' })).toStartWith('Assumption · ')
    expect(said({ ...point, pointKind: 'assumption', isQuestion: true })).toStartWith('Question · ')
  })

  test('names that are gone, a passage without a quote, a comment without words, and a difference that says nothing', () => {
    expect(said({ ...WAITS.approval, person: { name: null }, comments: { open: 3, settled: 2 } })).toBe('Someone asked 3 hours ago · 3 comments are open')
    expect(said({ ...WAITS.approval, standsInFor: { name: 'Olivia Owner' }, comments: { open: 0, settled: 0 } })).toContain('Olivia Owner')
    expect(said({ ...WAITS.comment, person: { name: null }, quote: null })).toBe('Someone wrote in Saved baskets › Requirements 3 hours ago')
    expect(said({ ...WAITS.comment, byAgent: true, quote: null })).toBe('The agent wrote in Saved baskets › Requirements 3 hours ago')
    expect(waitTitle({ ...WAITS.comment, title: null }, en)).toBe('A comment in Saved baskets › Requirements')
    // several late work items are one line, which leads to the list of just these
    const late = { ...(WAITS.late_items as Extract<ProjectWait, { kind: 'late_items' }>), title: null, key: null, waiting: 3 }
    expect([waitTitle(late, en), said(late)]).toEqual(['3 of your work items are late', 'The first was due Dec 17, 2026'])
    const { state, refused } = readViewSearch(new URL(waitHref(late, PLACE), 'http://x.test').search)
    expect([waitHref(late, PLACE).split('?')[0], state, refused]).toEqual(['/o/acme/specs/NEX/items', { view: 'mine', filters: { status: [...LATE_ITEM_STATUSES], assignee: ['me'], due: 'overdue' }, sort: [], group: null }, []])
    expect(said({ ...WAITS.blocked_item, reason: '', person: null })).toBe('Nobody said why · blocked 3 hours ago')
    expect(said({ ...WAITS.blocked_item, byAgent: true })).toContain('the agent blocked it 3 hours ago')
    expect(said({ ...WAITS.difference, sides: [{ kind: 'requirement', value: null }], pullRequest: null })).toBe('Found 3 hours ago')
    expect(waitTitle({ ...WAITS.expert_question, waiting: 0, toRead: 2 }, en)).toContain('2 sentences')
    expect(said({ ...WAITS.meeting, byAgent: false, person: { name: 'Mia Member' }, waiting: 1 })).toBe('1 decision is on no page yet · Mia Member asked 3 hours ago')
    expect([waitTitle({ ...WAITS.chat_question, title: null }, en), said({ ...WAITS.chat_question, waiting: 1 })]).toEqual(['The agent asks', 'The agent goes on when you have answered 1 question · 3 hours ago'])
    expect(said({ ...WAITS.suggestion, byAgent: false, pending: 4 })).toBe('Eddie Editor proposed 4 changes, the first 3 hours ago')
    expect(said({ ...WAITS.suggestion, byAgent: false, person: null, pending: 2 })).toBe('2 changes were proposed, the first 3 hours ago')
  })

  test('what the agents learned: the title says what it would do; without a count the sentence stands alone', () => {
    const titles = (['new_skill', 'new_automation', 'remove_skill', 'remove_automation'] as const).map((change) => waitTitle({ ...WAITS.skill_proposal, change, title: 'Weekly list' }, en))
    expect(titles).toEqual(['The agent proposes a new skill: Weekly list', 'The agent proposes an automation: Weekly list', 'The agent proposes to remove a skill: Weekly list', 'The agent proposes to switch off an automation: Weekly list'])
    expect(said({ ...WAITS.skill_proposal, seen: [] })).toBe('People asked for the case that it fails. · 3 hours ago')
  })

  test('of many criteria that changed three are named, and one alone is one', () => {
    const many = (count: number) => said({ ...WAITS.reworded_item, criteria: Array.from({ length: Math.min(count, 20) }, (_, i) => `1.${i + 1}`), count, dueOn: null })
    expect([many(1), many(3), many(4), many(60)]).toEqual([
      '1.1 says something else than when the work began · 3 hours ago',
      '1.1, 1.2, 1.3 say something else than when the work began · 3 hours ago',
      '1.1, 1.2, 1.3, … say something else than when the work began · 3 hours ago',
      '1.1, 1.2, 1.3, … say something else than when the work began · 3 hours ago',
    ])
  })

  test('what is open on a page is said as it is beside the page (PGE-6)', () => {
    const page = (alert: HomePageAlert, count: number) => ({ ...WAITS.page_alert, alert, count })
    const lines = HOME_PAGE_ALERTS.map((alert) => {
      const chip = chipOf(page(alert, 1))
      return ['key' in chip && en(chip.key), said(page(alert, 1)), alertOf(new URL(waitHref(page(alert, 1), PLACE), 'http://x.test').search)]
    })
    expect(lines).toEqual([
      ['Out of date', '1 place still says a value that was changed here · 3 hours ago', 'value_elsewhere'],
      ['No test', '1 criterion has no test · 3 hours ago', 'untested'],
      ['Source changed', '1 source of it has changed · 3 hours ago', 'source_changed'],
      ['Source changed', '1 source changed · 3 hours ago', 'summary_behind'],
      ['Out of date', 'The design is out of date · 3 hours ago', 'design_behind'],
      ['Words changed', '1 work item was begun with other words · 3 hours ago', 'work_behind'],
      ['Ready', 'Nobody was asked to approve it yet · 3 hours ago', 'ready'],
    ])
    expect(said(page('source_changed', 3))).toBe('3 sources of it have changed · 3 hours ago')
  })

  test('what is late is marked: its last day was yesterday, and not today', () => {
    const late = (wait: ProjectWait) => waitDetails(wait, en, NOW, 'en').some((p) => p.late)
    expect([late({ ...WAITS.contract_clause, dueOn: '2026-12-18' }), late({ ...WAITS.contract_clause, dueOn: '2026-12-19' }), late({ ...WAITS.contract_clause, dueOn: null })]).toEqual([true, false, false])
    expect([late(WAITS.automation_call), late({ ...WAITS.automation_call, weight: 'urgent' })]).toEqual([false, true])
  })

  test('the face is of the person who waits; the agent has none', () => {
    expect([faceOf(WAITS.approval), faceOf(WAITS.difference), faceOf(WAITS.suggestion), faceOf({ ...WAITS.approval, person: { name: null } })]).toEqual(['Eddie Editor', null, null, null])
  })
})

describe('where a button leads', () => {
  // the same as the agent gives (apps/platform-api/src/specs/home-waits/links.ts)
  const WAYS: Record<ProjectWaitKind, string> = {
    urgent_fix: `/o/acme/specs/NEX/urgent-fixes/${ID(9)}`,
    approval: '/o/acme/specs/NEX/s/saved-baskets/design?panel=approvals',
    comment: `/o/acme/specs/NEX/s/saved-baskets/requirements?thread=${ID(9)}`,
    late_items: '/o/acme/specs/NEX/items/NEX-8',
    blocked_item: '/o/acme/specs/NEX/items/NEX-12',
    automation_call: `/o/acme/specs/NEX/automations/runs/${ID(9)}`,
    question_set: `/answer/acme/${ID(9)}`,
    sent_page: '/o/acme/specs/NEX/take-over?sent=1',
    rule_check: '/o/acme/specs/NEX/checks?first=rules',
    rule_sample: `/o/acme/specs/NEX/old-system?system=${ID(9)}&step=experts`,
    expert_question: '/o/acme/specs/NEX/checks',
    restricted_text: '/o/acme/specs/NEX/waiting-texts',
    contract_clause: `/o/acme/specs/NEX/demands?list=${ID(8)}&demand=${ID(9)}`,
    open_point: '/o/acme/specs/NEX/open-points/OP-12',
    refused_feedback: `/o/acme/specs/NEX/feedback/connect?sender=${ID(9)}`,
    wrong_code: '/o/acme/specs/NEX/items/NEX-31?field=assignee',
    difference: '/o/acme/specs/NEX/differences/41',
    reworded_item: '/o/acme/specs/NEX/items/NEX-32',
    chat_question: `/o/acme/specs/NEX/ask?chat=${ID(9)}`,
    written_page: `/o/acme/specs/NEX/take-over?chat=${ID(9)}`,
    meeting: `/o/acme/specs/NEX/knowledge/${ID(9)}?panel=meeting`,
    page_alert: '/o/acme/specs/NEX/s/saved-baskets/requirements?alert=untested',
    long_run: `/o/acme/specs/NEX/take-over?run=${ID(9)}`,
    past_work: '/o/acme/specs/NEX/items/past',
    old_system: `/o/acme/specs/NEX/old-system?system=${ID(9)}&step=compare`,
    suggestion: `/o/acme/specs/NEX/s/saved-baskets/design?suggestion=${ID(9)}`,
    proposed_point: '/o/acme/specs/NEX/open-points?state=proposed',
    status_proposal: `/o/acme/specs/NEX/items?check=${ID(7)}&proposal=${ID(9)}`,
    skill_proposal: `/o/acme/specs/NEX/automations?sheet=proposal:${ID(9)}`,
  }
  for (const kind of PROJECT_WAIT_KINDS) {
    test(`${kind}: to the thing itself, on a page there is`, () => {
      const href = waitHref(WAITS[kind], PLACE)
      expect(href).toBe(WAYS[kind])
      const path = href.split('?')[0]!
      if (path.startsWith('/o/')) expect(matchSpecsRoute(path.slice('/o/acme/specs/'.length)).page).not.toBe('notFound')
    })
  }

  test('one point that the agent proposed is opened itself, with its own words on the line', () => {
    const one = { ...WAITS.proposed_point, title: 'Who may empty a basket?', waiting: 1, number: 7 }
    expect([waitHref(one, PLACE), waitTitle(one, en), said(one)]).toEqual(['/o/acme/specs/NEX/open-points/OP-7', 'Who may empty a basket?', 'The agent added it 3 hours ago. Open it to answer or dismiss it.'])
  })

  test('a difference goes to its question, wherever its passages stand', () => {
    const { difference } = WAITS
    expect(waitHref({ ...difference, threadId: null, anchor: null, document: null }, PLACE)).toBe('/o/acme/specs/NEX/differences/41')
  })

  test('a comment on a document of the project itself opens there', () => {
    const document = { ...WAITS.comment.document, specId: null, specSlug: null, specName: null, kind: 'system_design' as const, name: 'payments', title: 'Payments' }
    expect(waitHref({ ...WAITS.comment, document }, PLACE)).toBe(`/o/acme/specs/NEX/design/payments?thread=${ID(9)}`)
  })

  test('the addresses that open a page at the place are read back', () => {
    const search = (href: string) => new URL(href, 'http://x.test').search
    expect(asksForApprovals(search(askedApprovalPath('acme', 'NEX', 'saved-baskets', 'design')))).toBe(true)
    expect(asksForApprovals('?panel=agent')).toBe(false)
    expect([asksForRulesFirst(search(WAYS.rule_check)), asksForRulesFirst(search(WAYS.expert_question))]).toEqual([true, false])
    expect([waitsPath('acme', 'NEX'), waitsPath('acme', 'NEX', 'comment'), waitsPath('acme', 'NEX', 'put_off')]).toEqual(['/o/acme/specs/NEX/waits', '/o/acme/specs/NEX/waits?kind=comment', '/o/acme/specs/NEX/waits?show=put_off'])
  })
})

describe('the lines', () => {
  const rows = (waits: ProjectWait[], over: Partial<Parameters<typeof WaitRows>[0]> = {}) =>
    render(<WaitRows waits={waits} place={PLACE} label="Waits" now={NOW} locale="en" busy={new Set()} put="off" onPut={() => {}} onOpen={() => {}} {...over} />)

  test('both buttons of a line say what they are about; the first line has the filled one', () => {
    const html = rows([WAITS.approval, WAITS.comment], { isFirstFilled: true })
    for (const name of ['Review: Design: Gift cards', 'Not today: Design: Gift cards', 'Answer: How long is it kept?', 'Not today: How long is it kept?']) expect(html).toContain(`aria-label="${name}"`)
    const [first, second] = [...html.matchAll(/<a [^>]*data-wait-go="[a-z]+"/g)].map((m) => m[0])
    expect([/bg-accent/.test(first!), /bg-accent(?![-/\w])/.test(second!)]).toEqual([true, false])
    expect(html).toContain('title="Eddie Editor"')
  })

  test('one document that waits for two things: each button and link also says which, with the kind and why it waits', () => {
    const html = rows([{ ...WAITS.approval, title: 'Gift cards' }, { ...WAITS.comment, title: 'Gift cards' }])
    const words = new Map([...html.matchAll(/<span id="([^"]+)"[^>]*>(.*?)<\/span>(?=<div|<\/div>|<a )/g)].map(([, id, inside]) => [id!, textOf(inside!)]))
    const told = [...html.matchAll(/<(?:a|button) [^>]*data-wait-(?:title|put|go)[^>]*>/g)].map(([one]) => /aria-describedby="([^"]+)"/.exec(one)![1]!.split(' ').map((id) => words.get(id)).join(' '))
    expect(told).toHaveLength(6)
    expect(told[0]).toContain(en(CHIP_KEYS.approval))
    expect(told[3]).toContain(en(CHIP_KEYS.comment))
    expect([new Set(told.slice(0, 3)).size, new Set(told.slice(3)).size, new Set(told).size]).toEqual([1, 1, 2])
  })

  test('two or more findings of one page: the first of them leads to all of them, one question at a time (RVW-5)', () => {
    const on = (n: number, page: number, finding: 'missing' | 'unclear' | null = 'missing') => ({ ...WAITS.comment, ...every('comment', n), kind: 'comment' as const, threadId: ID(n), finding, document: { ...WAITS.comment.document, documentId: ID(page) } })
    // a comment that is no finding, a page with one finding, a page with three
    const waits = [on(11, 1, null), on(12, 1), on(13, 2), WAITS.approval, on(14, 3), on(15, 3, 'unclear'), on(16, 3)]
    const ways = reviewWalksFrom(waits, PLACE)
    expect([...ways]).toEqual([[waits[4]!.id, '/o/acme/specs/NEX/s/saved-baskets/requirements?walk=1']])
    expect(isWalkAddress(new URL([...ways.values()][0]!, 'http://x.test').search)).toBe(true)
    const html = rows(waits)
    expect(html.match(/data-wait-walk/g)).toHaveLength(1)
    expect(textOf(html)).toContain('Go through all findings of this page, one question at a time')
    // not among those that are put off, and a page that is gone leads nowhere
    expect(rows(waits, { put: 'back' })).not.toContain('data-wait-walk')
    expect(reviewWalksFrom([], PLACE).size).toBe(0)
  })

  test('QAL-2: what a line is about leads to the same place as its button, and the keyboard stops there once', () => {
    for (const wait of Object.values(WAITS)) {
      const links = [...rows([wait]).matchAll(/<a [^>]*>/g)].map((m) => m[0]).filter((a) => /data-wait-(?:title|go)/.test(a))
      expect(links.map((a) => /href="([^"]*)"/.exec(a)![1])).toEqual(Array(2).fill(waitHref(wait, PLACE).replaceAll('&', '&amp;')))
      expect(links.map((a) => a.includes('tabindex="-1"'))).toEqual([true, false])
    }
  })

  test('QAL-2: the priority of wrong code is said when it is a high one; an old system says how many differences wait', () => {
    const wrong = WAITS.wrong_code as Extract<ProjectWait, { kind: 'wrong_code' }>
    expect([undefined, 'low', 'medium', 'high', 'urgent'].map((priority) => said({ ...wrong, priority } as ProjectWait).split(' · ')[0])).toEqual(['Nobody has it yet', 'Nobody has it yet', 'Nobody has it yet', 'High priority', 'Urgent'])
    // a bug has its person on a page of its own
    expect(waitHref({ ...wrong, place: 'bug', key: 'BUG-4' }, PLACE)).toBe('/o/acme/specs/NEX/tests/bugs/4?field=assignee')
    expect(waitHref({ ...wrong, place: 'bug', key: 'BUG-4', isMine: true, action: 'begin' }, PLACE)).toBe('/o/acme/specs/NEX/tests/bugs/4')
    // somebody has it: there is nobody to choose
    expect(waitHref({ ...wrong, isMine: true, action: 'begin' }, PLACE)).toBe('/o/acme/specs/NEX/items/NEX-31')
    const old = WAITS.old_system as Extract<ProjectWait, { kind: 'old_system' }>
    expect([said({ ...old, differences: 97 }), said({ ...old, differences: 1 })]).toEqual(['97 differences with the old handbook wait for somebody to say which is right', '1 difference with the old handbook waits for somebody to say which is right'])
  })

  test('while one is being put off its button waits, and the others do not', () => {
    const html = rows([WAITS.approval, WAITS.comment], { busy: new Set([WAITS.comment.id]) })
    expect([...html.matchAll(/<button [^>]*>/g)].map((m) => /disabled=""/.test(m[0]))).toEqual([false, true])
    expect(textOf(html)).toContain('Saving…')
    expect(rows([WAITS.comment], { put: 'back' })).toContain('aria-label="Bring back: How long is it kept?"')
  })

  test('a very long name, one in Arabic, and one with a tag in it stay text', () => {
    const html = rows([{ ...WAITS.comment, title: '<img src=x onerror=alert(1)>' }, { ...WAITS.approval, title: 'سلة المشتريات' }, { ...WAITS.blocked_item, title: 'x'.repeat(300) }])
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('dir="auto"')
    expect(html).toContain('wrap-anywhere')
  })
})

describe('the card on the home', () => {
  const puts: PutOffs = { busy: new Set(), gone: new Set(), last: null, problem: null, putOff: () => {}, takeBack: () => {} }
  const list = (items: ProjectWait[], over: Partial<ProjectWaits> = {}): ProjectWaits => ({ total: items.length, items, putOff: 0, missing: [], ...over })
  const card = (over: Partial<WaitsForYouProps>) =>
    render(<WaitsForYou waits={list([])} problem={null} onRetry={() => {}} place={PLACE} recents={[]} puts={puts} now={NOW} locale="en" onOpen={() => {}} onWalk={() => {}} {...over} />)
  const recent = (n: number): RecentEntry => ({ kind: 'document', id: ID(n), label: `Page ${n}`, href: `/o/acme/specs/NEX/s/page-${n}/requirements`, at: NOW - n }) as unknown as RecentEntry
  const five = [WAITS.urgent_fix, WAITS.approval, WAITS.comment, WAITS.blocked_item, WAITS.difference]
  const lines = (html: string) => [...html.matchAll(/data-wait="([^"]+)"/g)].map((m) => m[1])

  test('while it is read it says so and is busy; when it cannot be read it says so with Retry', () => {
    const loading = card({ waits: null })
    expect(loading).toContain('aria-busy="true"')
    expect(textOf(loading)).toContain('Loading what waits for you…')
    expect(textOf(loading)).not.toContain('Nothing waits')
    const failed = card({ waits: null, problem: { kind: 'message', message: 'The service is busy.' } as never })
    expect(textOf(failed)).not.toContain('Nothing waits')
    expect(failed).not.toContain('data-waits-none')
  })

  test('nothing waits: one friendly line and the last two things, no list, no agent; put off says today', () => {
    const html = card({ recents: [recent(1), recent(2), recent(3)] })
    expect(textOf(html)).toContain('Nothing waits for you in this project. Well done.')
    expect([...html.matchAll(/data-waits-last=""/g)]).toHaveLength(2)
    expect(textOf(html)).toMatch(/You last worked on Page 1 ?, Page 2/)
    expect([html.includes('<ul'), html.includes('data-waits-walk'), html.includes('data-waits-all')]).toEqual([false, false, false])
    // who has not worked on anything here did nothing well yet
    const first = textOf(card({}))
    expect(first).toContain('Nothing waits for you yet. What people and agents need from you will stand here.')
    expect(first).not.toMatch(/You last worked on|Well done/)
    const today = card({ waits: list([], { putOff: 2 }) })
    expect(textOf(today)).toContain('Nothing else waits for you today.')
    expect(textOf(today)).toContain('2 put off until tomorrow')
  })

  test('five of five have no Show all; five of 300 have it, with the number', () => {
    expect(card({ waits: list(five) })).not.toContain('data-waits-all')
    const many = card({ waits: list(five, { total: 1_300 }) })
    expect(lines(many)).toEqual(five.map((w) => w.id))
    expect(textOf(many)).toContain('Show all 1,300')
    expect(many).toContain('href="/o/acme/specs/NEX/waits"')
  })

  test('the agent offers to go through as many as stand there, in words; not to who may not ask it', () => {
    for (const [n, words] of [[1, 'go through it with me'], [2, 'go through both with me'], [3, 'all three'], [4, 'all four'], [5, 'all five']] as const) {
      expect(textOf(card({ waits: list(five.slice(0, n)) }))).toContain(words)
      expect(en(walkKey(n))).toContain(words)
    }
    expect(card({ waits: list(five), onWalk: null })).not.toContain('data-waits-walk')
    expect(en('specs.project.waits.walk.prompt', { count: 5 })).toContain('the first 5 things that wait for me')
    for (const count of [1, 5]) expect(en('specs.project.waits.walk.prompt', { count })).toContain('I decide.')
  })

  test('one that was put off is gone at once and can be brought back; the number goes down with it', () => {
    const html = card({ waits: list(five, { total: 7 }), puts: { ...puts, gone: new Set([WAITS.comment.id]), last: WAITS.comment } })
    expect(lines(html)).not.toContain(WAITS.comment.id)
    expect(html).toContain('data-waits="6"')
    expect(textOf(html)).toContain('“How long is it kept?” comes back tomorrow. Undo')
  })

  test('a kind that could not be read is named, and nobody is told that nothing waits', () => {
    const html = card({ waits: list([], { missing: ['approval', 'comment'] }) })
    expect(textOf(html)).toContain('Not everything could be read. Missing: Approvals and Comments. Try again')
    expect(html).not.toContain('data-waits-none')
    expect(lines(card({ waits: list([WAITS.comment], { missing: ['approval'] }) }))).toEqual([WAITS.comment.id])
  })
})

describe('somebody was faster', () => {
  const done = (over: object) => ({ waits: false, done: { by: 'Adam Admin', byMe: false, at: AGO(0.05), ...over } })
  test('it says who and when, or that it was you; nothing while it waits, or when nobody knows', () => {
    expect(fasterWords(done({}), en, NOW, 'en')).toBe('Adam Admin was faster: this was done 3 minutes ago.')
    expect(fasterWords(done({ by: null }), en, NOW, 'en')).toBe('Someone was faster: this was done 3 minutes ago.')
    expect(fasterWords(done({ byMe: true }), en, NOW, 'en')).toBe('You did this already, 3 minutes ago.')
    expect(fasterWords({ waits: true, done: null }, en, NOW, 'en')).toBeNull()
    expect(fasterWords({ waits: false, done: null }, en, NOW, 'en')).toBeNull()
  })
})

describe('lines that were put off and are still in an older answer', () => {
  const changes: PutOffChanges = new Map([['a', 'off'], ['b', 'back'], ['c', 'off']])
  test('are away from the list they were taken from, and only from that one', () => {
    expect([...movedOut(changes, 'waiting')]).toEqual(['a', 'c'])
    expect([...movedOut(changes, 'put_off')]).toEqual(['b'])
    expect(movedOut(new Map(), 'waiting').size).toBe(0)
  })

  test('stay away as long as the answers have them, whichever answer comes first', () => {
    // asked for before both, then between the two, then after both
    const both = stillToGo(changes, 'waiting', new Set(['a', 'c', 'x']))
    expect(both).toBe(changes)
    const one = stillToGo(both, 'waiting', new Set(['c', 'x']))
    expect([...movedOut(one, 'waiting')]).toEqual(['c'])
    const none = stillToGo(one, 'waiting', new Set(['x']))
    expect(movedOut(none, 'waiting').size).toBe(0)
    // the other list has a say about its own only
    expect(none.get('b')).toBe('back')
    expect(stillToGo(none, 'put_off', new Set()).size).toBe(0)
  })

  test('are shown again once they came back, on the next day or by hand', () => {
    const gone = stillToGo(new Map([['a', 'off']]), 'waiting', new Set())
    expect(movedOut(gone, 'waiting').has('a')).toBe(false)
    const back: PutOffChanges = new Map<string, 'off' | 'back'>([['a', 'off']]).set('a', 'back')
    expect(movedOut(back, 'waiting').has('a')).toBe(false)
    expect(movedOut(back, 'put_off').has('a')).toBe(true)
  })
})
