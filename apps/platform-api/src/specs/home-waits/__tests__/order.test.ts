/** The order of "Waits for you" and the word on each button (SHL-3): the one table that says both, and the words of a comment. */
import { describe, expect, test } from 'bun:test'
import { HOME_PAGE_ALERTS, PAGE_ALERT_KINDS, PROJECT_WAIT_ACTIONS, PROJECT_WAIT_KINDS, PROJECT_WAIT_WEIGHTS, type HomePageAlert } from '@nexgile/platform-client'
import { comparePlaces, inOrder, placeOf, WAIT_TABLE, weighed, weighedAlert, weighedPast, weighedRun } from '../order.ts'
import { nextDay } from '../put-off.ts'
import { cut, firstLine } from '../words.ts'

const at = (minute: number) => new Date(Date.UTC(2027, 0, 4, 9, minute)).toISOString()

describe('the order', () => {
  test('each kind has a weight and one of the words for a button', () => {
    expect(Object.keys(WAIT_TABLE).toSorted()).toEqual([...PROJECT_WAIT_KINDS].toSorted())
    for (const kind of PROJECT_WAIT_KINDS) {
      expect(PROJECT_WAIT_WEIGHTS).toContain(WAIT_TABLE[kind].weight)
      expect(PROJECT_WAIT_ACTIONS).toContain(WAIT_TABLE[kind].action)
    }
  })

  test('urgent, then what somebody waits for, then what differs, then proposals; of the same weight the one that waits longest', () => {
    const entries = [
      { id: 'suggestion:1', weight: weighed('suggestion').weight, since: at(1) },
      { id: 'difference:1', weight: weighed('difference').weight, since: at(2) },
      { id: 'approval:2', weight: weighed('approval').weight, since: at(4) },
      { id: 'comment:1', weight: weighed('comment').weight, since: at(3) },
      { id: 'approval:1', weight: weighed('approval').weight, since: at(4) },
      { id: 'blocked_item:1', weight: weighed('blocked_item', { isUrgent: true }).weight, since: at(9) },
    ]
    const ids = ['blocked_item:1', 'comment:1', 'approval:1', 'approval:2', 'difference:1', 'suggestion:1']
    expect(inOrder(entries).map((e) => e.id)).toEqual(ids)
    expect(inOrder(entries.toReversed()).map((e) => e.id)).toEqual(ids)
    expect(entries.map((e) => comparePlaces(placeOf(e), placeOf(e)))).toEqual(entries.map(() => 0))
  })

  test('of a page the code comes first, then two pages, then a flag; then what is not finished, by its kind, however long it waits', () => {
    const differs = weighed('difference').weight
    const alert = (kind: HomePageAlert, minute: number) => ({ id: `page_alert:${kind}`, weight: weighedAlert(kind).weight, alert: kind, since: at(minute) })
    const entries = [
      { id: 'suggestion:1', weight: weighed('suggestion').weight, since: at(0) },
      { id: 'old_system:1', weight: weighed('old_system').weight, since: at(0) },
      ...HOME_PAGE_ALERTS.toReversed().map((kind, i) => alert(kind, i)),
      { id: 'chat_question:1', weight: weighed('chat_question').weight, chatId: '1', since: at(8) },
      { id: 'long_run:1', weight: weighedRun('pages').weight, runId: '1', since: at(12) },
      { id: 'past_work:items', weight: weighedPast('items').weight, since: at(3) },
      { id: 'past_work:go_on', weight: weighedPast('go_on').weight, since: at(13) },
      { id: 'comment:1', weight: weighed('comment', { isFlag: true }).weight, since: at(1) },
      { id: 'difference:pages', weight: differs, since: at(2), sides: [{ kind: 'requirement' as const, value: null }, { kind: 'design' as const, value: null }] },
      { id: 'difference:code', weight: differs, since: at(9), sides: [{ kind: 'requirement' as const, value: null }, { kind: 'code' as const, value: null }] },
      { id: 'reworded_item:1', weight: weighed('reworded_item').weight, since: at(11) },
      { id: 'approval:1', weight: weighed('approval').weight, since: at(10) },
    ]
    expect(inOrder(entries).map((e) => e.id)).toEqual(['approval:1', 'difference:code', 'difference:pages', 'comment:1', 'reworded_item:1', 'long_run:1', 'chat_question:1', ...HOME_PAGE_ALERTS.map((kind) => `page_alert:${kind}`), 'old_system:1', 'past_work:go_on', 'suggestion:1', 'past_work:items'])
    expect(HOME_PAGE_ALERTS.map((kind) => [weighedAlert(kind).weight, weighedAlert(kind).action])).toEqual([['unfinished', 'read'], ['unfinished', 'draft_tests'], ['unfinished', 'read'], ['unfinished', 'read'], ['unfinished', 'read'], ['unfinished', 'read'], ['unfinished', 'ask_approval']])
    expect((['tree', 'go_on', 'pages'] as const).map((needs) => [weighedRun(needs).weight, weighedRun(needs).action])).toEqual([['unfinished', 'decide'], ['unfinished', 'go_on'], ['unfinished', 'read']])
    // finished items are a proposal; a reading that stands still is something that is not finished
    expect([weighedPast('items'), weighedPast('go_on')]).toEqual([{ weight: 'proposed', action: 'read' }, { weight: 'unfinished', action: 'go_on' }])
    // the same order as the cards beside the page
    expect(HOME_PAGE_ALERTS.map((kind) => PAGE_ALERT_KINDS.indexOf(kind))).toEqual([3, 4, 5, 6, 7, 8, 9])
  })

  test('QAL-2: of what says two things, code that is wrong and has the priority High comes first, however new it is; the other wrong code stands among the differences', () => {
    const weight = weighed('wrong_code').weight
    const wrong = (id: string, minute: number, priority?: 'urgent' | 'high' | 'medium' | 'low') => ({ id: `wrong_code:${id}`, weight, isMine: false, since: at(minute), ...(priority ? { priority } : {}) })
    const entries = [
      wrong('low', 1, 'low'),
      wrong('none', 2),
      { id: 'difference:code', weight: weighed('difference').weight, since: at(3), sides: [{ kind: 'code' as const, value: null }] },
      wrong('medium', 4, 'medium'),
      { id: 'comment:1', weight: weighed('comment', { isFlag: true }).weight, since: at(0) },
      wrong('high', 9, 'high'),
      wrong('older', 8, 'high'),
    ]
    expect(inOrder(entries).map((e) => e.id)).toEqual(['wrong_code:older', 'wrong_code:high', 'wrong_code:low', 'wrong_code:none', 'difference:code', 'wrong_code:medium', 'comment:1'])
  })

  test('what makes one entry another than its kind', () => {
    expect(weighed('comment')).toEqual({ weight: 'stops_others', action: 'answer' })
    expect(weighed('comment', { isFlag: true })).toEqual({ weight: 'differs', action: 'settle' })
    expect(weighed('open_point', { isToAnswer: true })).toEqual({ weight: 'stops_others', action: 'answer' })
    expect(weighed('difference')).toEqual({ weight: 'differs', action: 'decide' })
    expect(weighed('difference', { isBetweenDocuments: true })).toEqual({ weight: 'differs', action: 'settle' })
    expect(weighed('expert_question', { isOnlyToRead: true })).toEqual({ weight: 'stops_others', action: 'read' })
    expect(weighed('meeting')).toEqual({ weight: 'proposed', action: 'review' })
    expect(weighed('meeting', { isAsked: true })).toEqual({ weight: 'stops_others', action: 'review' })
    expect(weighed('contract_clause', { isUrgent: true })).toEqual({ weight: 'urgent', action: 'read' })
  })
})

describe('the words of a comment as one line', () => {
  test.each([
    ['How long does it stay?', 'How long does it stay?'],
    ['**Which** [bank](https://bank.test)?', 'Which bank?'],
    ['> It stays 30 days\n\nWhy 30?', 'Why 30?'],
    ['> only a quote', 'only a quote'],
    ['\n\n## A heading\n\ntext', 'A heading'],
    ['- [ ] one\n- two', 'one'],
    ['1. first', 'first'],
    ['@[Olivia Owner](user:0f8b5a3e-0000-7000-8000-000000000001) can you look?', '@Olivia Owner can you look?'],
    ['`REQ-1` says _never_', 'REQ-1 says never'],
    ['snake_case_name and 2 * 3 * 4', 'snake_case_name and 2 * 3 * 4'],
    ['![A picture](https://x.test/a.png)', 'A picture'],
    ['---\n\n…\n\nThe text', 'The text'],
    ['```ts\nconst a = 1\n```', 'const a = 1'],
    ['a \\* b', 'a * b'],
    ['Zwei   Wörter\tmehr', 'Zwei Wörter mehr'],
    ['<b>bold</b>', '<b>bold</b>'],
    ['🚧🚧', ''],
    ['', ''],
  ])('%j', (markdown, line) => {
    expect(firstLine(markdown, 160)).toBe(line)
  })

  test('is cut at a word, and never in the middle of a character', () => {
    expect(cut('one two three', 13)).toBe('one two three')
    expect(cut('one two three', 12)).toBe('one two…')
    expect(cut('x'.repeat(20), 10)).toBe(`${'x'.repeat(9)}…`)
    const flags = cut('👩‍💻'.repeat(100), 20)
    expect([...flags].length).toBeLessThanOrEqual(20)
    expect(flags).not.toContain('\ud83d…')
    expect(firstLine('word '.repeat(10_000), 160).length).toBeLessThanOrEqual(160)
  })

  test('long and strange text takes no time', () => {
    const start = performance.now()
    for (const text of ['*'.repeat(4000), '['.repeat(4000), '_a'.repeat(2000), '> '.repeat(2000), '`'.repeat(4000), '~~'.repeat(2000), '('.repeat(4000)]) firstLine(text, 160)
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('until the next day begins, where the person is', () => {
  test.each([
    ['UTC', '2027-03-09T23:59:00Z', '2027-03-10T00:00:00.000Z'],
    ['Asia/Kolkata', '2027-03-09T18:29:00Z', '2027-03-09T18:30:00.000Z'],
    ['Asia/Kolkata', '2027-03-09T18:31:00Z', '2027-03-10T18:30:00.000Z'],
    ['America/Los_Angeles', '2027-03-10T07:59:00Z', '2027-03-10T08:00:00.000Z'],
    // the day in which the clocks go forward has 23 hours, and the one in which they go back 25
    ['America/Los_Angeles', '2027-03-14T08:01:00Z', '2027-03-15T07:00:00.000Z'],
    ['America/Los_Angeles', '2027-11-07T07:01:00Z', '2027-11-08T08:00:00.000Z'],
    // midnight itself does not exist
    ['America/Santiago', '2027-09-04T20:00:00Z', '2027-09-05T04:00:00.000Z'],
    ['Pacific/Kiritimati', '2027-12-31T09:59:00Z', '2027-12-31T10:00:00.000Z'],
  ])('%s at %s', (timeZone, now, until) => {
    expect(nextDay(Date.parse(now), timeZone).toISOString()).toBe(until)
  })
})
