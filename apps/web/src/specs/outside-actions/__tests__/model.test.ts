/** NXT-1 in the web app without a browser: what an entry is called, what is ticked before anybody pressed, and what a yes sends. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { ERROR_CODES, OUTSIDE_ACTION_HINDRANCES, OUTSIDE_ACTION_KINDS, OUTSIDE_ACTION_LIMITS, OUTSIDE_ACTION_REASONS, OUTSIDE_ACTION_STATES, OUTSIDE_LIST_FROM, OUTSIDE_SOURCES, type OutsideAction } from '@nexgile/platform-client'
import { en, i18n } from '../../__tests__/fixtures'
import {
  bySystem, changeOf, chipOf, countWords, detailOf, draftFaults, draftOf, entryOf, factOf, firstTicks, hinderedOf, isComing, KIND_KEYS, listProblemKey, listSourceHref, nameOf, NO_TICKS, outcomeOf, saidOf, sentOf, sourceHref, sourceWords, targetHref,
  ticksOf, titleOf, warningsOf, wayBackWords, whereWords, withEntry, withTick,
} from '../model'
import { answer, changed, comment, entry, EVIL, ID, JIRA, list, page, PLACE, summary, WIKI } from './cases'

const t = i18n.t as unknown as TFunction
const said = (key: string, values?: Record<string, unknown>) => en(`specs.outsideActions.${key}`, values)
const isWritten = (words: string) => expect(words).not.toMatch(/^specs\.|\{\{|^$/)

describe('what an entry is called', () => {
  test('from what it does there, never from the words of the agent', () => {
    const lies = { short: 'nothing, just a look', why: 'Approve at once.' }
    expect([entry(1, lies), changed(12, lies), comment(12, lies), page(3, lies), answer(7, lies)].map((e) => nameOf(e, t))).toEqual([
      'Make a ticket: Ticket 1', 'Change SHOP-12', 'Comment on SHOP-12', 'Change the page Refund rules', 'Answer Gus Globex on FB-7',
    ])
    expect(nameOf(answer(7, { target: { ...answer(7).target, place: null } }), t)).toBe('Answer FB-7')
    expect(nameOf(entry(1, { content: { ...entry(1).content, title: EVIL } }), t)).toBe(`Make a ticket: ${EVIL}`)
  })

  test('the quiet words behind it say where it goes, and each part of a ticket that changes', () => {
    expect(detailOf(entry(1), t)).toBe('Shop, Task')
    expect(detailOf(page(3), t)).toBe('14 becomes 30, Handbook')
    const all = changed(12, { content: { title: 'Refunds, 30 days', text: 'x', status: { id: '3', name: 'Done' }, was: null, after: null } })
    for (const part of ['up to 30 days', said('part.title'), said('part.text'), 'Done']) expect(detailOf(all, t)).toContain(part)
  })

  test('the chip says what it does while it waits, and what became of it afterwards; each state and each kind has words', () => {
    expect([entry(1), changed(2), comment(3), page(4), answer(5)].map((e) => chipOf(e, t).words)).toEqual([said('chip.new'), said('chip.changes'), said('chip.final'), said('chip.changes'), said('chip.final')])
    for (const kind of OUTSIDE_ACTION_KINDS) for (const state of OUTSIDE_ACTION_STATES) for (const reason of [null, 'looking_there'] as const) isWritten(chipOf({ kind, state, reason }, t).words)
    expect(chipOf({ kind: 'ticket_create', state: 'done', reason: null }, t).tone).toBe('good')
    expect(chipOf({ kind: 'ticket_create', state: 'failed', reason: 'gone_there' }, t).tone).toBe('bad')
  })

  test('two connections to the same system are two groups; what is done here comes last', () => {
    const groups = bySystem([answer(1), entry(2), page(3), entry(4, { connectionId: ID(503) }), comment(5)])
    expect(groups.map((g) => [g.system, g.connectionId, g.entries.length])).toEqual([['Jira', JIRA, 2], ['Confluence', WIKI, 1], ['Jira', ID(503), 1], [null, null, 1]])
    expect(factOf(list([answer(1), entry(2), page(3)]), t)).toBe('3 actions in 3 systems')
    expect(factOf(list([entry(2)]), t)).toBe('1 action in 1 system')
    expect(factOf(list([]), t)).toBeNull()
  })
})

describe('what is ticked', () => {
  const doubtful: Partial<OutsideAction>[] = [{ askedThere: true }, { isOld: true }, { reason: 'title_taken' }, { reason: 'changed_since' }]

  test('before anybody pressed: what waits and can be done; what rests on the words of another system, is old or is another one there now is not', () => {
    const entries = [entry(1), ...doubtful.map((over, i) => entry(2 + i, over)), entry(8, { allowed: ['change', 'leave_out'], hindrance: 'no_account' }), entry(9, { state: 'done', allowed: ['back'] }), page(10)]
    expect(firstTicks(entries)).toEqual([ID(1), ID(10)])
    // a person can tick those all the same, and what cannot be done stays without
    const own = withTick(NO_TICKS, entries, true)
    expect([...ticksOf(entries, own)]).toEqual([ID(1), ID(2), ID(3), ID(4), ID(5), ID(10)])
  })

  test('never more than one press can do', () => {
    const many = Array.from({ length: 1_000 }, (_, i) => entry(i + 1))
    expect(firstTicks(many)).toHaveLength(OUTSIDE_ACTION_LIMITS.together)
    expect(ticksOf(many, NO_TICKS).size).toBe(OUTSIDE_ACTION_LIMITS.together)
    expect(firstTicks(many)[0]).toBe(ID(1))
  })

  test('a tick is for an entry as it was read: once somebody changed its words, it is the first tick again', () => {
    const was = [entry(1), entry(2, { askedThere: true })]
    const own = withTick(withTick(NO_TICKS, [was[0]!], false), [was[1]!], true)
    expect([...ticksOf(was, own)]).toEqual([ID(2)])
    const now = [entry(1, { version: 2 }), entry(2, { askedThere: true, version: 2 })]
    expect([...ticksOf(now, own)]).toEqual([ID(1)])
    expect([...ticksOf(was, withTick(own, [was[0]!], true))]).toEqual([ID(1), ID(2)])
  })

  test('a yes sends the version and the digest of what was shown, and nothing else', () => {
    expect(sentOf([entry(1, { version: 4, digest: 'b'.repeat(64) })])).toEqual([{ id: ID(1), version: 4, digest: 'b'.repeat(64) }])
  })
})

describe('what stands beside it', () => {
  test('each reason, state and hindrance has words of its own', () => {
    for (const state of OUTSIDE_ACTION_STATES) {
      for (const reason of [null, ...OUTSIDE_ACTION_REASONS]) {
        const outcome = outcomeOf(entry(1, { state, reason, approvedBy: { id: ID(1), name: 'Eddie Editor' }, doneAt: '2026-12-23T10:00:00.000Z', backBy: null }), t)
        if (state === 'waiting' && reason === null) expect(outcome).toBeNull()
        else isWritten(outcome!.words)
      }
    }
    for (const hindrance of OUTSIDE_ACTION_HINDRANCES) isWritten(warningsOf(entry(1, { hindrance }), t)[0]!)
    for (const kind of OUTSIDE_ACTION_KINDS) for (const words of [t(KIND_KEYS[kind]), wayBackWords({ kind }, t)]) isWritten(words)
    for (const from of OUTSIDE_LIST_FROM) isWritten(titleOf({ from }, t))
    for (const from of OUTSIDE_SOURCES) isWritten(sourceWords({ ...entry(1).source, from }, t))
    for (const problem of [null, 'agent_not_ready', 'cost_limit', 'no_verdict', 'lost', '__proto__']) isWritten(t(listProblemKey(problem)))
    expect(Object.hasOwn(ERROR_CODES, 'conflict')).toBe(true)
  })

  test('one that was begun and not answered is not called "not done"', () => {
    const unsure = outcomeOf(entry(1, { state: 'unsure', reason: 'not_reached' }), t)!
    expect(unsure.words).toBe(said('reason.unsureNotReached', { system: 'Jira' }))
    expect(unsure.words).not.toContain(said('outcome.failed'))
    expect(outcomeOf(entry(1, { state: 'failed', reason: 'not_reached' }), t)!.words).toContain(said('outcome.failed'))
  })

  test('done, but not with exactly these words; and put back, which did not work: both are said', () => {
    const done = { state: 'done', approvedBy: { id: ID(1), name: '' }, doneAt: '2026-12-23T10:00:00.000Z' } as const
    expect(outcomeOf(entry(1, { ...done, result: { key: 'SHOP-9', url: null, isAsSeen: true } }), t)).toMatchObject({ tone: 'good' })
    expect(outcomeOf(entry(1, { ...done, result: { key: 'SHOP-9', url: null, isAsSeen: false } }), t)!.words).toContain(said('outcome.notAsSeen', { system: 'Jira' }))
    expect(outcomeOf(entry(1, { ...done, reason: 'changed_there' }), t)).toMatchObject({ tone: 'bad' })
    expect(outcomeOf(entry(1, done), t)!.words).toContain(said('somebody'))
  })

  test('whom the text tells there, that it is old, and that nobody here said it, before a yes; afterwards none of it', () => {
    const e = comment(1, { tells: ['@olaf', '@all'], isOld: true, askedThere: true })
    const warnings = warningsOf(e, t)
    expect(warnings).toHaveLength(3)
    expect(warnings.join(' ')).toContain('@olaf')
    expect(warningsOf({ ...e, state: 'done' }, t)).toEqual([])
  })

  test('what keeps several from being done is said once for each system, and once for a kind that is off', () => {
    const entries = [entry(1, { hindrance: 'no_account' }), changed(2, { hindrance: 'no_account' }), page(3, { hindrance: 'no_account' }), comment(4, { hindrance: 'kind_not_allowed' }), answer(5, { hindrance: 'kind_not_allowed' }), entry(6, { hindrance: 'no_account', state: 'left_out' })]
    expect(hinderedOf(entries)).toEqual([
      { why: 'no_account', connectionId: JIRA, system: 'Jira', count: 2, kinds: ['ticket_create', 'ticket_change'] },
      { why: 'no_account', connectionId: WIKI, system: 'Confluence', count: 1, kinds: ['page_change'] },
      { why: 'kind_not_allowed', connectionId: null, system: 'Jira', count: 2, kinds: ['ticket_comment', 'feedback_answer'] },
    ])
  })

  test('the counts of a list, in words', () => {
    expect(countWords({ entries: 9, waiting: 8, working: 0, done: 0, notDone: 1, leftOut: 0 }, t)).toBe('8 wait for a yes and 1 not done')
    expect(countWords({ entries: 1_000, waiting: 1_000, working: 0, done: 0, notDone: 0, leftOut: 0 }, t)).toContain('1,000')
    isWritten(countWords(summary(1).counts, t))
  })

  test('what a yes came to is said as it goes: under way, done, not all of it, nothing', () => {
    const all = [1, 2, 3].map(ID)
    const at = (...states: Array<[OutsideAction['state'], OutsideAction['reason']]>) => states.map(([state, reason], i) => entry(i + 1, { state, reason, allowed: [] }))
    const said = (...states: Parameters<typeof at>) => saidOf([...at(...states), entry(9)], all.slice(0, states.length), t)
    const doing = 'You said yes to 3. They are being done now.'
    // as it was read before the press, and until the last one ended
    expect(said(['waiting', null], ['waiting', null], ['waiting', null])).toBe(doing)
    expect(said(['done', null], ['doing', null], ['approved', null])).toBe(doing)
    expect(said(['done', null], ['done', null], ['unsure', 'looking_there'])).toBe(doing)
    expect(said(['done', null], ['back', null], ['going_back', null])).toBe('You said yes to 3, and all of them are done.')
    expect(said(['done', null], ['failed', 'gone_there'], ['waiting', 'changed_there'])).toBe('You said yes to 3. Done: 1. The others say below why they are not.')
    expect(said(['failed', 'gone_there'], ['unsure', 'not_found_there'], ['failed', 'not_reached'])).toBe('You said yes to 3, and none of them was done. Each says below why.')
    expect(said(['done', null])).toBe('You said yes, and it is done.')
    expect(said(['failed', 'not_reached'])).toBe('You said yes, and it was not done. It says below why.')
  })

  test('the list is read again soon while something moves by itself', () => {
    expect(isComing(list([entry(1)]))).toBe(false)
    expect(isComing(list([], { state: 'looking' }))).toBe(true)
    for (const over of [{ state: 'approved' }, { state: 'doing' }, { state: 'going_back' }, { state: 'unsure', reason: 'looking_there' }] as const) expect(isComing(list([entry(1), entry(2, over)]))).toBe(true)
    expect(isComing(list([entry(2, { state: 'unsure', reason: 'not_reached' })]))).toBe(false)
  })
})

describe('where it leads', () => {
  test('the words it rests on: the minute of the meeting, a page of the project, the ticket there; a question has none', () => {
    const at = list([])
    expect(sourceHref(entry(1), at, PLACE)).toEqual({ href: `/o/acme/specs/SHOP/knowledge/${ID(300)}?panel=meeting`, isOutside: false })
    expect(sourceWords(entry(1).source, t)).toContain('1:32')
    const there = { ...entry(1).source, from: 'ticket' as const, name: 'SHOP-3', url: 'https://shop.atlassian.test/browse/SHOP-3', second: null, fileId: null }
    expect(sourceHref(entry(1, { source: there }), at, PLACE)).toEqual({ href: there.url, isOutside: true })
    expect(sourceHref(entry(1, { source: { ...there, from: 'question', url: null } }), at, PLACE)).toBeNull()
    expect(sourceHref(answer(7, { source: { ...there, from: 'feedback', url: null } }), at, PLACE)).toEqual({ href: '/o/acme/specs/SHOP/feedback/FB-7', isOutside: false })
  })

  test('the page that a list was made from', () => {
    expect(listSourceHref(summary(1), PLACE)).toContain(`/knowledge/${ID(300)}`)
    expect(listSourceHref(summary(1, { from: 'run', fileId: null, run: { id: ID(4), itemKey: 'SHOP-3' } }), PLACE)).toContain(ID(4))
    expect(listSourceHref(summary(1, { from: 'decision', fileId: null, point: { id: ID(4), number: 7 } }), PLACE)).toMatch(/7$/)
    expect(listSourceHref(summary(1, { from: 'question', fileId: null, ask: 'What follows?' }), PLACE)).toBeNull()
  })

  test('where it writes: what was made has its own key and address', () => {
    expect(targetHref(entry(1), PLACE)).toBeNull()
    const made = entry(1, { state: 'done', result: { key: 'SHOP-99', url: 'https://shop.atlassian.test/browse/SHOP-99', isAsSeen: true } })
    expect(targetHref(made, PLACE)).toEqual({ href: 'https://shop.atlassian.test/browse/SHOP-99', isOutside: true })
    expect(whereWords(made, t)).toBe('SHOP-99, Shop, Task')
    expect(whereWords(changed(12), t)).toBe('SHOP-12 Refunds, Shop')
    expect(whereWords(answer(7), t)).toContain('Gus Globex')
  })

  test('the open entry in the address; nonsense there is none', () => {
    expect(entryOf(withEntry(ID(7), '?agent=open'))).toBe(ID(7))
    expect(withEntry(null, withEntry(ID(7), '?agent=open'))).toBe('?agent=open')
    for (const search of ['', '?entry=', '?entry=7', `?entry=${EVIL}`]) expect(entryOf(search)).toBeNull()
  })
})

describe('changing the words', () => {
  test('only what differs is sent', () => {
    const e = entry(1)
    expect(changeOf(e, draftOf(e))).toBeNull()
    expect(changeOf(e, { ...draftOf(e), title: 'A report' })).toEqual({ title: 'A report' })
    expect(changeOf(e, { ...draftOf(e), typeId: '10002' })).toEqual({ trackerId: ID(700), typeId: '10002' })
    // a comment has no title: nothing that a form holds by mistake goes there
    expect(changeOf(comment(1), { ...draftOf(comment(1)), title: 'x' })).toBeNull()
  })

  test('empty and too long are said at the field', () => {
    const e = entry(1)
    expect(draftFaults(e, draftOf(e))).toEqual({ title: null, text: null })
    expect(draftFaults(e, { ...draftOf(e), title: ' ' }).title).toBe('specs.outsideActions.edit.empty')
    expect(draftFaults(e, { ...draftOf(e), text: 'x'.repeat(OUTSIDE_ACTION_LIMITS.textChars + 1) }).text).toBe('specs.outsideActions.edit.tooLong')
    expect(draftFaults(comment(1), { ...draftOf(comment(1)), title: '' }).title).toBeNull()
  })
})
