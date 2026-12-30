/**
 * BIG-2 without React: which pages an address asks for, the groups and the order of the list, the words of a flag, what a person leaves out,
 * and the request that takes a page over: once for each page with the same words, whoever was faster.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, PAGE_FLAG_REASONS, ROUTES, type PageFlag } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { takeOverPath } from '../../paths'
import { flagWords, groupsOf, isTooLong, leavable, madePath, nextWaiting, pageKey, takeOver, takeOverOf, takeOverProblem, textMark, textToSend, typeWords, withoutRequirements, type OwnWords } from '../model'
import { ANSWER, CHAT, FIRST, page, SECOND, text } from './fixtures'

const RUN = '00000000-0000-4000-8000-0000000000b1'
const ORG = '00000000-0000-4000-8000-000000000001'
const search = (path: string) => path.slice(path.indexOf('?'))
const own = (over: Partial<OwnWords> = {}): OwnWords => ({ text: text(FIRST, SECOND), left: [], kind: 'feature', from: '1.a', ...over })

describe('the address', () => {
  test('names a chat, one answer of it, or a run, and the page that is open; each address that is built reads back', () => {
    const at = { messageId: ANSWER, proposalId: 'p12' }
    expect(takeOverOf(search(takeOverPath('acme', 'NEX', { chat: CHAT })))).toEqual({ of: { chat: CHAT, answer: null }, page: null })
    expect(takeOverOf(search(takeOverPath('acme', 'NEX', { chat: CHAT, answer: ANSWER }, at)))).toEqual({ of: { chat: CHAT, answer: ANSWER }, page: at })
    expect(takeOverOf(search(takeOverPath('acme', 'NEX', { run: RUN }, at)))).toEqual({ of: { run: RUN }, page: at })
    expect(takeOverOf(`?chat=${CHAT.toUpperCase()}`)).toEqual({ of: { chat: CHAT, answer: null }, page: null })
  })
  test('that cannot exist names nothing; a page that cannot exist leaves the list', () => {
    for (const nothing of ['', '?chat=', '?chat=1', '?run=x', `?answer=${ANSWER}`, `?chat=${CHAT}'--`]) expect(takeOverOf(nothing)).toBeNull()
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
  test('each reason of a flag has a sentence, with the words that it is about', () => {
    const said = PAGE_FLAG_REASONS.map((reason) => flagWords({ kind: 'unclear', reason, anchor: null, text: 'Basket' }, en))
    expect(new Set(said).size).toBe(PAGE_FLAG_REASONS.length)
    for (const words of said) expect(words).toContain('Basket')
    expect(flagWords({ kind: 'missing', reason: 'sources', anchor: null, text: '' }, en)).toBe('A source is gone, or you cannot open it')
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
    expect(await takeOver(it.client, ORG, page({ proposalId: 'p1' }), null)).toEqual({ is: 'taken', short: 0, sourcesLeft: 0 })
    expect(await takeOver(it.client, ORG, page({ proposalId: 'p2' }), own({ left: ['REQ-CAN-001'] }))).toEqual({ is: 'taken', short: 2, sourcesLeft: 1 })
    expect(it.calls.map((c) => [c.route, c.body])).toEqual([
      ['specs.agentChats.apply', { proposalId: 'p1' }],
      ['specs.agentChats.apply', { proposalId: 'p2', text: text(SECOND) }],
    ])
    expect(it.calls[0]!.params).toEqual({ orgId: ORG, chatId: CHAT, messageId: ANSWER })
  })
  test('a press after a lost answer has the key of the first one, and other words have another', async () => {
    const it = client(new TypeError('network'), made(), made())
    const at = page({ proposalId: 'p3' })
    await expect(takeOver(it.client, ORG, at, null)).rejects.toThrow('network')
    await takeOver(it.client, ORG, at, null)
    await takeOver(it.client, ORG, at, own())
    const [first, again, other] = it.calls.map((c) => c.key)
    expect(first).toBeString()
    expect(again).toBe(first!)
    expect(other).not.toBe(first)
  })
  test('somebody was faster: the page is there, and whoever changed words is told that they are not in it', async () => {
    const it = client(refusal('proposal_applied'), refusal('proposal_applied'), refusal('forbidden'))
    expect(await takeOver(it.client, ORG, page({ proposalId: 'p4' }), null)).toEqual({ is: 'there', ownWordsLeft: false })
    expect(await takeOver(it.client, ORG, page({ proposalId: 'p5' }), own())).toEqual({ is: 'there', ownWordsLeft: true })
    await expect(takeOver(it.client, ORG, page({ proposalId: 'p6' }), null)).rejects.toThrow('forbidden')
  })
  test('a page from before, whose text waits as suggestions, gets all of them accepted; one that somebody decided meanwhile is not short', async () => {
    const it = client({ decided: [{ id: '3' }], skipped: [{ id: '1', reason: 'already_decided' }, { id: '2', reason: 'outdated' }] }, { decided: [], skipped: [{ id: '1', reason: 'already_decided' }] })
    const old = page({ state: 'text_waits', suggestionIds: ['1', '2', '3'], created: { type: 'feature', id: RUN, specId: null, specSlug: null, name: 'cancel' } })
    expect(await takeOver(it.client, ORG, old, null)).toEqual({ is: 'taken', short: 1, sourcesLeft: 0 })
    expect(it.calls[0]).toMatchObject({ route: 'specs.suggestions.decide', params: { orgId: ORG, documentId: RUN }, body: { decision: 'accept', ids: ['1', '2', '3'] } })
    // somebody else accepted all of them a moment before
    expect(await takeOver(it.client, ORG, old, null)).toEqual({ is: 'there', ownWordsLeft: false })
  })
  test('what a person made of the text is said in words', () => {
    expect(takeOverProblem(refusal('validation_failed', { reason: 'text_empty' })).key).toBe('specs.takeOver.empty')
    expect(takeOverProblem(refusal('validation_failed', { reason: 'text_misfit' })).key).toBe('specs.takeOver.misfit')
    expect(takeOverProblem(refusal('name_taken')).key).toBe('specs.agent.chat.errors.nameTaken')
    expect(takeOverProblem(refusal('limit_reached', { limit: 'features_per_project', max: 5000 }))).toEqual({ key: 'specs.recovery.errors.tooManyFeatures', values: { max: '5,000' } })
  })
  test('each page has a key of its own', () => expect(pageKey(page({ proposalId: 'p7' }))).toBe(`${ANSWER}.p7`))
})
