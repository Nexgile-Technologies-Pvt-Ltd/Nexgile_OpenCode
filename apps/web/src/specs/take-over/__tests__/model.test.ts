/**
 * BIG-2 without React: which pages an address asks for, the groups and the order of the list, the words of a flag, what a person leaves out,
 * and the request that takes a page over: once for each page with the same words, whoever was faster.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, PAGE_FLAG_REASONS, ROUTES, type PageFlag, type PageTake } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { takeOverPath } from '../../paths'
import { changeWords, flagWords, groupsOf, isForOnePress, isSentHere, isTooLong, laterTake, leavable, madePath, mayReadPage, maySend, nextWaiting, pageKey, placeWords, sendProblem, takenWords, takeOver, takeOverOf, takeOverProblem, takeProblem, textMark, textToSend, typeWords, withoutRequirements, writtenWords, type OwnWords } from '../model'
import { ANSWER, CHAT, FIRST, page, SECOND, text } from './fixtures'

const RUN = '00000000-0000-4000-8000-0000000000b1'
const ORG = '00000000-0000-4000-8000-000000000001'
const PROJECT = '00000000-0000-4000-8000-0000000000f1'
const AT = { orgId: ORG, projectId: PROJECT }
const search = (path: string) => path.slice(path.indexOf('?'))
const own = (over: Partial<OwnWords> = {}): OwnWords => ({ text: text(FIRST, SECOND), left: [], kind: 'feature', from: '1.a', ...over })

describe('the address', () => {
  test('names a chat, one answer of it, a run, or what was sent, and the page that is open; each address that is built reads back', () => {
    const at = { messageId: ANSWER, proposalId: 'p12' }
    expect(takeOverOf(search(takeOverPath('acme', 'NEX', { chat: CHAT })))).toEqual({ of: { chat: CHAT, answer: null }, page: null })
    expect(takeOverOf(search(takeOverPath('acme', 'NEX', { chat: CHAT, answer: ANSWER }, at)))).toEqual({ of: { chat: CHAT, answer: ANSWER }, page: at })
    expect(takeOverOf(search(takeOverPath('acme', 'NEX', { run: RUN }, at)))).toEqual({ of: { run: RUN }, page: at })
    expect(takeOverOf(search(takeOverPath('acme', 'NEX', { sent: true }, at)))).toEqual({ of: { sent: true }, page: at })
    expect(takeOverOf(`?chat=${CHAT.toUpperCase()}`)).toEqual({ of: { chat: CHAT, answer: null }, page: null })
  })
  test('that cannot exist names nothing; a page that cannot exist leaves the list', () => {
    for (const nothing of ['', '?chat=', '?chat=1', '?run=x', '?sent=0', '?sent', `?answer=${ANSWER}`, `?chat=${CHAT}'--`]) expect(takeOverOf(nothing)).toBeNull()
    for (const wrong of ['x', ANSWER, `${ANSWER}.q1`, `${ANSWER}.p1234`, `${'-'.repeat(36)}.p1`]) expect(takeOverOf(`?chat=${CHAT}&page=${wrong}`)).toEqual({ of: { chat: CHAT, answer: null }, page: null })
  })
})

describe('the list', () => {
  const flag: PageFlag = { kind: 'unclear', reason: 'point', anchor: '1.1', text: 'How long?' }
  const pages = [
    page({ proposalId: 'p1', flag, flags: 1 }),
    page({ proposalId: 'p2', flag, flags: 2, state: 'text_waits' }),
    page({ proposalId: 'p3' }),
    page({ proposalId: 'p4', state: 'writing' }),
    page({ proposalId: 'p5', state: 'not_yours', flag, flags: 1 }),
    page({ proposalId: 'p6', state: 'taken' }),
    page({ proposalId: 'p7', state: 'gone' }),
  ]
  const ids = (list: ReadonlyArray<{ proposalId: string }>) => list.map((p) => p.proposalId)

  test('each page stands in one group, and only what somebody can take over now waits', () => {
    const groups = groupsOf(pages)
    expect({ flagged: ids(groups.flagged), clean: ids(groups.clean), others: ids(groups.others), taken: ids(groups.taken), gone: ids(groups.gone) }).toEqual({ flagged: ['p1', 'p2'], clean: ['p3'], others: ['p4', 'p5'], taken: ['p6'], gone: ['p7'] })
  })
  test('the next page is the next one that waits, from this one on and then from the top; the last has none', () => {
    expect(nextWaiting(pages, pages[0]!)?.proposalId).toBe('p2')
    expect(nextWaiting(pages, pages[2]!)?.proposalId).toBe('p1')
    expect(nextWaiting([pages[2]!, pages[3]!, pages[5]!], pages[2]!)).toBeNull()
    expect(nextWaiting([], pages[0]!)).toBeNull()
  })
  test('what was sent to the reader is theirs to read, to take over and to pass on; what the reader sent waits for the other one, and stays the reader’s', () => {
    const [mia, adam] = [{ id: RUN, name: 'Mia' }, { id: ORG, name: 'Adam' }]
    const at = '2026-12-30T10:00:00.000Z'
    const here = page({ proposalId: 'p1', of: adam, sent: { to: mia, by: adam, at, isToMe: true } })
    const away = page({ proposalId: 'p2', sent: { to: mia, by: adam, at, isToMe: false } })
    const [own, others, open] = [page({ proposalId: 'p3' }), page({ proposalId: 'p4', of: adam, state: 'not_yours' }), page({ proposalId: 'p5', of: adam, state: 'not_yours', mayRead: true })]
    const all = [here, away, own, others, open]
    expect([ids(all.filter(isSentHere)), ids(all.filter(mayReadPage)), ids(all.filter(maySend)), ids(all.filter((p) => isForOnePress(p, false)))]).toEqual([['p1'], ['p1', 'p2', 'p3', 'p5'], ['p1', 'p2', 'p3'], ['p1', 'p3']])
    const groups = groupsOf([...all, { ...away, proposalId: 'p6', flag, flags: 1 }])
    expect([ids(groups.flagged), ids(groups.clean), ids(groups.others)]).toEqual([[], ['p1', 'p3'], ['p2', 'p4', 'p5', 'p6']])
    // whoever reads one after the other is not led to what is with somebody else
    expect([nextWaiting(all, here)?.proposalId, nextWaiting([away, own], own)]).toEqual(['p3', null])
    // sent back to the person of the chat, it is one of their own
    expect([isSentHere({ ...here, of: null }), mayReadPage({ ...here, of: null }), isForOnePress({ ...here, of: null }, false)]).toEqual([false, true, true])
    // it was taken over meanwhile, or the agent still writes
    expect((['taken', 'gone', 'writing'] as const).map((state) => maySend({ ...away, state }))).toEqual([false, false, false])
  })
  test('each reason of a flag has a sentence, with the words that it is about', () => {
    const said = PAGE_FLAG_REASONS.map((reason) => flagWords({ kind: 'unclear', reason, anchor: null, text: 'Basket' }, en))
    expect(new Set(said).size).toBe(PAGE_FLAG_REASONS.length)
    for (const words of said) expect(words).toContain('Basket')
    // a rule that the code does not bear out, and one of which nobody could tell
    expect(flagWords({ kind: 'differs', reason: 'rule', anchor: null, text: 'Basket' }, en)).toBe('The agent read the code again and does not agree with: Basket')
    expect(flagWords({ kind: 'unclear', reason: 'rule', anchor: null, text: 'Basket' }, en)).toBe('The agent read the code again and could not tell whether this is so: Basket')
    expect(flagWords({ kind: 'missing', reason: 'sources', anchor: null, text: '' }, en)).toBe('A source is gone, or you cannot open it')
    expect(flagWords({ kind: 'unclear', reason: 'edited', anchor: null, text: '' }, en)).toBe('Somebody else changed this page in the last day')
    expect(typeWords(page({ documentType: 'system_design' }), en)).toBe('System design')
  })
  test('a page that was made opens where its kind lives', () => {
    const created = (type: NonNullable<ReturnType<typeof page>['created']>['type'], over = {}) => page({ created: { type, id: CHAT, specId: null, specSlug: null, name: null, ...over } })
    expect(madePath('acme', 'NEX', created('feature', { name: 'cancel' }))).toContain('/features/cancel')
    expect(madePath('acme', 'NEX', created('spec', { specSlug: 'cancel' }))).toContain('/s/cancel')
    expect(madePath('acme', 'NEX', created('system_design', { name: 'ordering' }))).toContain('ordering')
    for (const type of ['product', 'steering'] as const) expect(madePath('acme', 'NEX', created(type, { name: 'overview' }))).toContain('overview')
    expect(madePath('acme', 'NEX', created('feature'))).toBeNull()
    expect(madePath('acme', 'NEX', page())).toBeNull()
  })
})

describe('what a person leaves out', () => {
  test('goes from its heading to the next one: the rest stays letter by letter', () => {
    const whole = text(FIRST, SECOND)
    expect(leavable(whole, 'feature').map((r) => r.anchor.id)).toEqual(['REQ-CAN-001', 'REQ-CAN-002'])
    expect(withoutRequirements(whole, 'feature', ['REQ-CAN-001'])).toBe(text(SECOND))
    expect(withoutRequirements(whole, 'feature', ['REQ-CAN-002'])).toBe(text(FIRST))
    const none = withoutRequirements(whole, 'feature', ['REQ-CAN-001', 'REQ-CAN-002'])
    expect(none).not.toContain('REQ-CAN')
    expect(none).toContain('## Out of scope\n\n- Returns\n')
  })
  test('nothing goes without a choice, or with one that names no requirement of the text', () => {
    const whole = text(FIRST, SECOND)
    expect(withoutRequirements(whole, 'feature', [])).toBe(whole)
    expect(withoutRequirements(whole, 'feature', ['REQ-CAN-9', '1.1'])).toBe(whole)
  })
  test('a place on a button is called by the words of its heading, and never by the ID that the machine made of them', () => {
    const journeys = '# Users and journeys\n\n## The way of an invoice\n\n### It goes to the ledger\n\nAt once.\n'
    expect([...placeWords(journeys, 'product', ['#it-goes-to-the-ledger', '#gone-since', '1.2', 'REQ-CAN-001']).values()]).toEqual(['It goes to the ledger', 'gone-since', '1.2', 'REQ-CAN-001'])
    expect(placeWords(journeys, 'product', []).size).toBe(0)
  })
  test('the text that is sent has the own words without what was left out; without own words the agent’s is taken as it is', () => {
    expect(textToSend(null)).toBeUndefined()
    expect(textToSend(own({ left: ['REQ-CAN-002'] }))).toBe(text(FIRST))
    expect(textToSend(own())).toBe(text(FIRST, SECOND))
    expect([isTooLong(undefined), isTooLong('x'.repeat(AGENT_CHAT_LIMITS.pageTextChars)), isTooLong('x'.repeat(AGENT_CHAT_LIMITS.pageTextChars + 1))]).toEqual([false, false, true])
  })
  test('another text has another mark', () => {
    expect(textMark('a b')).toBe(textMark('a b'))
    expect(new Set(['', 'a', 'ab', 'ba', 'ab ', 'aB'].map(textMark)).size).toBe(6)
  })
})

describe('many pages with one press', () => {
  const change = { documentId: RUN, places: 3 }
  test('it takes what nothing speaks against, new pages and changes of pages that exist alike', () => {
    const flag: PageFlag = { kind: 'unclear', reason: 'edited', anchor: null, text: 'Kim' }
    const mine = (over: Parameters<typeof page>[0], isChanged = false) => isForOnePress(page(over), isChanged)
    expect([mine({}), mine({ change }), mine({ change, state: 'text_waits' })]).toEqual([true, true, true])
    for (const over of [{ flag, flags: 1 }, { change, flag, flags: 1 }, { checking: 1 }, { isLookedAt: true }, { state: 'text_waits' }, { state: 'writing' }, { state: 'taken' }, { change, state: 'taken' }, { of: { id: RUN, name: 'Kim' } }] as const) expect(mine(over)).toBe(false)
    expect(mine({}, true)).toBe(false)
  })
  test('the title counts what is new and what is changed', () => {
    const [made, changed] = [page(), page({ change })]
    expect(writtenWords([made, made], 0, en)).toBe('2 pages are written')
    expect(writtenWords([made, made, changed], 1_000, en)).toBe('1,002 pages are written, and 1 page is changed')
    expect(writtenWords([changed, changed], 0, en)).toBe('2 pages are changed')
    expect([changeWords(changed, en), changeWords(page({ change: { ...change, places: 1 } }), en), changeWords(made, en)]).toEqual(['Change of a page that exists, 3 places', 'Change of a page that exists, 1 place', null])
  })
  test('the bar says how many were made and how many were changed; what stays is still there', () => {
    const at = (isChange: boolean, state: PageTake['pages'][number]['state']) => ({ isChange, state })
    expect(takenWords([at(false, 'taken'), at(false, 'stays'), at(true, 'taken'), at(true, 'failed'), at(false, 'flagged')], en)).toBe('2 pages are in the project now, with their text. 1 page is changed.')
    expect(takenWords([at(true, 'taken')], en)).toBe('1 page is changed.')
  })
  test('of two answers the newer press counts, and of one press the later answer', () => {
    const at = (id: string, startedAt: string, readAt: string) => ({ id, startedAt, readAt }) as PageTake
    const [early, later, other] = [at('a', '1', '2'), at('a', '1', '3'), at('b', '2', '2')]
    expect([laterTake(early, later), laterTake(later, early), laterTake(later, other), laterTake(other, later), laterTake(null, early), laterTake(early, null), laterTake(null, null)]).toEqual([later, later, other, other, early, early, null])
  })
  test('a list that was read before Undo and answered after it does not bring the old state back', () => {
    const at = (state: PageTake['state'], changedAt: string, readAt: string) => ({ id: 'a', startedAt: '1', state, changedAt, readAt }) as PageTake
    const [undoing, crossing, undone] = [at('undoing', '3', '4'), at('done', '2', '5'), at('undone', '6', '6')]
    expect([laterTake(undoing, crossing), laterTake(crossing, undoing), laterTake(undoing, undone), laterTake(undone, undoing)]).toEqual([undoing, undoing, undone, undone])
  })
})

describe('taking a page over', () => {
  const refusal = (code: string, details: Record<string, unknown> = {}) => Object.assign(new Error(code), { status: 409, code, details })
  /** Answers one after the other; an error is thrown. */
  function client(...answers: unknown[]) {
    const calls: Array<{ route: string; body: unknown; key: string | undefined; params: unknown }> = []
    const call = async (route: string, input: { params: unknown; body?: unknown }, options?: { idempotencyKey?: string }) => {
      // as the real client: a key for a route that takes none is refused before anything is sent
      if (options?.idempotencyKey !== undefined && (ROUTES[route as keyof typeof ROUTES] as { idempotency?: string }).idempotency !== 'supported') throw new Error('the route does not accept an idempotency key')
      calls.push({ route, body: input.body, params: input.params, key: options?.idempotencyKey })
      const answer = answers.shift()
      if (answer instanceof Error) throw answer
      return answer
    }
    return { calls, client: { call } as never }
  }
  const made = (over = {}) => ({ proposal: { applied: { at: '2026-12-30T10:00:00.000Z', withText: true, skipped: 0, ...over } } })

  test('is one request: the agent’s text as it is, or the person’s words for it', async () => {
    const it = client(made(), made({ skipped: 2, sourcesLeft: 1 }))
    expect(await takeOver(it.client, AT, page({ proposalId: 'p1' }), null)).toEqual({ is: 'taken', short: 0, sourcesLeft: 0 })
    expect(await takeOver(it.client, AT, page({ proposalId: 'p2' }), own({ left: ['REQ-CAN-001'] }))).toEqual({ is: 'taken', short: 2, sourcesLeft: 1 })
    expect(it.calls.map((c) => [c.route, c.body])).toEqual([
      ['specs.agentChats.apply', { proposalId: 'p1' }],
      ['specs.agentChats.apply', { proposalId: 'p2', text: text(SECOND) }],
    ])
    expect(it.calls[0]!.params).toEqual({ orgId: ORG, chatId: CHAT, messageId: ANSWER })
  })
  test('a press after a lost answer has the key of the first one, and other words have another', async () => {
    const it = client(new TypeError('network'), made(), made())
    const at = page({ proposalId: 'p3' })
    await expect(takeOver(it.client, AT, at, null)).rejects.toThrow('network')
    await takeOver(it.client, AT, at, null)
    await takeOver(it.client, AT, at, own())
    const [first, again, other] = it.calls.map((c) => c.key)
    expect(first).toBeString()
    expect(again).toBe(first!)
    expect(other).not.toBe(first)
  })
  test('somebody was faster: the page is there, and whoever changed words is told that they are not in it', async () => {
    const it = client(refusal('proposal_applied'), refusal('proposal_applied'), refusal('forbidden'))
    expect(await takeOver(it.client, AT, page({ proposalId: 'p4' }), null)).toEqual({ is: 'there', ownWordsLeft: false })
    expect(await takeOver(it.client, AT, page({ proposalId: 'p5' }), own())).toEqual({ is: 'there', ownWordsLeft: true })
    await expect(takeOver(it.client, AT, page({ proposalId: 'p6' }), null)).rejects.toThrow('forbidden')
  })
  test('a page that was sent to the reader is taken over without its chat, a change too; one that is with somebody else by now says so', async () => {
    const applied = (over = {}) => ({ applied: { at: '2026-12-30T10:00:00.000Z', withText: true, skipped: 0, ...over } })
    const sent = { to: { id: RUN, name: 'Mia' }, by: null, at: '2026-12-30T10:00:00.000Z', isToMe: true }
    const here = page({ of: { id: ORG, name: 'Adam' }, sent, proposalId: 'p21' })
    const change = { ...here, proposalId: 'p22', change: { documentId: RUN, places: 1 } }
    const it = client(applied({ sourcesLeft: 1 }), applied({ suggestionIds: ['1'] }), { decided: [{ id: '1' }], skipped: [] }, refusal('not_found'), refusal('proposal_applied'))
    expect(await takeOver(it.client, AT, here, own())).toEqual({ is: 'taken', short: 0, sourcesLeft: 1 })
    expect(await takeOver(it.client, AT, change, null)).toEqual({ is: 'taken', short: 0, sourcesLeft: 0 })
    expect(it.calls.map((c) => [c.route, c.body])).toEqual([['specs.sentPages.take', { text: text(FIRST, SECOND) }], ['specs.sentPages.take', {}], ['specs.suggestions.decide', { decision: 'accept', ids: ['1'] }]])
    expect(it.calls[0]!.params).toEqual({ orgId: ORG, projectId: PROJECT, messageId: ANSWER, proposalId: 'p21' })
    expect(await takeOver(it.client, AT, { ...here, proposalId: 'p23' }, null).then(() => null, takeOverProblem)).toEqual({ key: 'specs.takeOver.send.notHere' })
    expect(await takeOver(it.client, AT, { ...here, proposalId: 'p24' }, null)).toEqual({ is: 'there', ownWordsLeft: false })
  })
  test('why pages were not sent is said in words', () => {
    const why = (code: string, reason?: string) => en(sendProblem(refusal(code, reason ? { reason } : {})).key)
    const said = [why('conflict', 'closed_file'), why('invalid_target', 'may_not_take'), why('conflict', 'taken'), why('not_found')]
    expect(said.map((words) => words.slice(0, 30))).toEqual(['For some of these pages the ag', 'This person may not create pag', 'These pages are in the project', 'Some of these pages are not th'])
  })
  test('a page from before, whose text waits as suggestions, gets all of them accepted; one that somebody decided meanwhile is not short', async () => {
    const it = client({ decided: [{ id: '3' }], skipped: [{ id: '1', reason: 'already_decided' }, { id: '2', reason: 'outdated' }] }, { decided: [], skipped: [{ id: '1', reason: 'already_decided' }] })
    const old = page({ state: 'text_waits', suggestionIds: ['1', '2', '3'], created: { type: 'feature', id: RUN, specId: null, specSlug: null, name: 'cancel' } })
    expect(await takeOver(it.client, AT, old, null)).toEqual({ is: 'taken', short: 1, sourcesLeft: 0 })
    expect(it.calls[0]).toMatchObject({ route: 'specs.suggestions.decide', params: { orgId: ORG, documentId: RUN }, body: { decision: 'accept', ids: ['1', '2', '3'] } })
    // somebody else accepted all of them a moment before
    expect(await takeOver(it.client, AT, old, null)).toEqual({ is: 'there', ownWordsLeft: false })
  })
  test('a change of a page that exists: its places are made and accepted; what fails between the two goes on with the next press', async () => {
    const [change, documentId] = [{ documentId: RUN, places: 3 }, RUN]
    const applied = (over = {}) => ({ proposal: { applied: { at: '2026-12-30T10:00:00.000Z', suggestionIds: ['1', '2'], skipped: 0, ...over } } })
    const it = client(applied(), { decided: [{ id: '1' }, { id: '2' }], skipped: [] }, applied({ skipped: 1 }), new TypeError('network'), { decided: [{ id: '1' }], skipped: [{ id: '2', reason: 'outdated' }] })
    expect(await takeOver(it.client, AT, page({ proposalId: 'p11', change }), null)).toEqual({ is: 'taken', short: 0, sourcesLeft: 0 })
    expect(it.calls.map((c) => [c.route, c.body])).toEqual([['specs.agentChats.apply', { proposalId: 'p11' }], ['specs.suggestions.decide', { decision: 'accept', ids: ['1', '2'] }]])
    expect(it.calls[1]!.params).toEqual({ orgId: ORG, documentId })
    await expect(takeOver(it.client, AT, page({ proposalId: 'p12', change }), null)).rejects.toThrow('network')
    // the list was read again, and says that the suggestions wait
    expect(await takeOver(it.client, AT, page({ proposalId: 'p12', change, state: 'text_waits', suggestionIds: ['1', '2'] }), null)).toEqual({ is: 'taken', short: 1, sourcesLeft: 0 })
    expect(it.calls).toHaveLength(5)
  })
  test('a change of which no word is there any more says so, and one that somebody made already too', async () => {
    const change = { documentId: RUN, places: 1 }
    const [none, faster, decided] = [client({ decided: [], skipped: [{ id: '1', reason: 'outdated' }] }), client(refusal('proposal_applied')), client({ decided: [], skipped: [{ id: '1', reason: 'already_decided' }] })]
    const waiting = page({ change, state: 'text_waits', suggestionIds: ['1'] })
    const problem = await takeOver(none.client, AT, waiting, null).then(() => null, takeOverProblem)
    expect(problem).toEqual({ key: 'specs.takeOver.change.none' })
    expect(await takeOver(faster.client, AT, page({ proposalId: 'p13', change }), null)).toEqual({ is: 'there', ownWordsLeft: false })
    expect(await takeOver(decided.client, AT, waiting, null)).toEqual({ is: 'there', ownWordsLeft: false })
  })
  test('why one of many was not taken over is said for a page, and for a change', () => {
    expect((['not_found', 'conflict', 'proposal_applied', 'forbidden'] as const).map((code) => takeProblem(refusal(code), true).key)).toEqual(['specs.takeOver.change.isGone', 'specs.takeOver.change.none', 'specs.takeOver.change.isThere', 'specs.takeOver.all.mayNot'])
    expect([takeProblem(refusal('not_found')), takeProblem(refusal('conflict', { reason: 'looked_at' })), takeProblem(refusal('conflict', { reason: 'not_kept' }))].map((p) => p.key)).toEqual(['specs.takeOver.all.pageGone', 'specs.takeOver.all.lookedAt', 'specs.takeOver.all.notKept'])
  })
  test('what a person made of the text is said in words', () => {
    expect(takeOverProblem(refusal('validation_failed', { reason: 'text_empty' })).key).toBe('specs.takeOver.empty')
    expect(takeOverProblem(refusal('validation_failed', { reason: 'text_misfit' })).key).toBe('specs.takeOver.misfit')
    expect(takeOverProblem(refusal('name_taken')).key).toBe('specs.agent.chat.errors.nameTaken')
    expect(takeOverProblem(refusal('limit_reached', { limit: 'features_per_project', max: 5000 }))).toEqual({ key: 'specs.recovery.errors.tooManyFeatures', values: { max: '5,000' } })
  })
  test('each page has a key of its own', () => expect(pageKey(page({ proposalId: 'p7' }))).toBe(`${ANSWER}.p7`))
})
