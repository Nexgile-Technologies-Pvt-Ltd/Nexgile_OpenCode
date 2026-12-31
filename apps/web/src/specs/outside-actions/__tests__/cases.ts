/** NXT-1: made-up lists of what to do in other systems, for the unit tests of the web pages. */
import { OutsideAction, OutsideList, OutsideListSummary } from '@nexgile/platform-client'
import type { OpenList } from '../use-outside-list'

export const ID = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
export const AT = '2026-12-23T09:00:00.000Z'
export const EVIL = '<img src=x onerror=alert(1)>'
export const JIRA = ID(501)
export const WIKI = ID(502)
export const PLACE = { orgSlug: 'acme', projectKey: 'SHOP' }

const nothing = { title: null, text: null, status: null, was: null, after: null }

/** An entry that waits: a new ticket that somebody of the meeting asked for. */
export const entry = (n: number, over: Partial<OutsideAction> = {}): OutsideAction =>
  OutsideAction.parse({
    id: ID(n), kind: 'ticket_create', system: 'Jira', connectionId: JIRA,
    target: { what: 'project', key: 'SHOP', name: 'Shop', place: null, type: 'Task', url: null, itemId: null },
    choice: { trackerId: ID(700), typeId: '10001' },
    content: { ...nothing, title: `Ticket ${n}`, text: 'Finance wants to see all refunds of a month.' },
    there: null, short: 'the report', why: 'Olivia asked for it.',
    source: { from: 'meeting', name: 'weekly.vtt', quote: 'Somebody makes a report of all refunds.', second: 92, heading: null, fileId: ID(300), url: null },
    ifNothing: 'Finance goes on counting by hand.', askedThere: false, tells: [], state: 'waiting', reason: null, words: null, version: 1, digest: 'a'.repeat(64),
    isOld: false, canGoBack: false, hindrance: null, account: 'Eddie Editor', changedBy: null, approvedBy: null, approvedAt: null, doneAt: null, result: null, backBy: null, backAt: null,
    createdAt: AT, allowed: ['change', 'leave_out', 'approve'],
    ...over,
  })
export const changed = (n: number, over: Partial<OutsideAction> = {}): OutsideAction =>
  entry(n, {
    kind: 'ticket_change', target: { what: 'ticket', key: `SHOP-${n}`, name: 'Refunds', place: 'Shop', type: 'Story', url: `https://shop.atlassian.test/browse/SHOP-${n}`, itemId: null }, choice: null, short: 'up to 30 days',
    content: { ...nothing, text: 'Refunds are possible for 30 days.' }, there: { ...nothing, text: 'Refunds are possible for 14 days.' }, ...over,
  })
export const comment = (n: number, over: Partial<OutsideAction> = {}): OutsideAction =>
  entry(n, { kind: 'ticket_comment', target: { what: 'ticket', key: `SHOP-${n}`, name: 'Refunds', place: 'Shop', type: 'Bug', url: null, itemId: null }, choice: null, content: { ...nothing, text: 'It is decided: 30 days.' }, short: 'the answer', ...over })
export const page = (n: number, over: Partial<OutsideAction> = {}): OutsideAction =>
  entry(n, {
    kind: 'page_change', system: 'Confluence', connectionId: WIKI, target: { what: 'page', key: null, name: 'Refund rules', place: 'Handbook', type: null, url: 'https://shop.atlassian.test/wiki/x', itemId: null }, choice: null, short: '14 becomes 30',
    content: { ...nothing, text: 'Up to 30 days.', was: 'Up to 14 days.' }, ...over,
  })
export const answer = (n: number, over: Partial<OutsideAction> = {}): OutsideAction =>
  entry(n, {
    kind: 'feedback_answer', system: 'Feedback', connectionId: null, target: { what: 'feedback', key: `FB-${n}`, name: 'Refund after two weeks?', place: 'Gus Globex', type: null, url: null, itemId: null }, choice: null, account: null, short: 'the answer',
    content: { ...nothing, text: 'You have 30 days.' }, ...over,
  })

export const summary = (n: number, over: Partial<OutsideListSummary> = {}): OutsideListSummary =>
  OutsideListSummary.parse({
    id: ID(1000 + n), from: 'meeting', title: 'weekly.vtt', ask: null, fileId: ID(300), run: null, point: null, state: 'ready', problem: null, askedBy: { id: ID(1), name: 'Eddie Editor' }, createdAt: AT,
    counts: { entries: 0, waiting: 0, working: 0, done: 0, notDone: 0, leftOut: 0 }, ...over,
  })
export const list = (entries: OutsideAction[], over: Partial<OutsideList> = {}): OutsideList =>
  OutsideList.parse({
    ...summary(1), entries, rest: [], projects: [{ trackerId: ID(700), key: 'SHOP', name: 'Shop', system: 'Jira', types: [{ id: '10001', name: 'Task' }, { id: '10002', name: 'Story' }] }],
    kinds: ['ticket_create', 'ticket_change', 'ticket_comment', 'page_change', 'feedback_answer'], canLook: true, ...over,
  })

/** A list that nobody presses anything in. */
export const still = (over: Partial<OpenList> = {}): OpenList => {
  const no = async () => false
  return { state: { status: 'loading' }, busy: null, problem: null, clear() {}, reload() {}, retry() {}, approve: no, leaveOut: no, change: no, again: no, back: no, ...over } as OpenList
}
