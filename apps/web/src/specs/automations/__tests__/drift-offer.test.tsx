/**
 * RPO-13: the offer to turn Detect code drift on, without a browser: the store the chat's card and the Design page's
 * line share (one read at a time, a press sent once, what a press did kept at its place, a refusal that takes the
 * offer away still said, a read that began before a press not believed), the answer the card stands under, and both
 * views with the real English strings: what it does and costs before anything is spent, whom to ask, what each press
 * did, and names as text.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, type CodeDriftOffer, type CodeDriftOfferAnswer, type TurnOnCodeDriftAnswer } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { activityWords } from '../../components/ActivityList'
import { createDriftOfferStore, driftCardAnswer, driftOfferStoreFor, repositoryWords, resetDriftOffers, type DriftOfferClient, type DriftOfferState, type DriftOfferStore } from '../drift-offer'
import { DriftOfferCard, DriftOfferLine, type DriftOfferProps } from '../DriftOffer'
import { automationProblem } from '../model'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ORG, PROJECT, REPO1, REPO2, AUTO, RUN, CHAT, ANSWER] = [1, 2, 3, 4, 5, 6, 7, 8].map(ID) as [string, string, string, string, string, string, string, string]
const SCRIPT = '<script>alert(1)</script>'
const err = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) })

const offer = (over: Partial<CodeDriftOffer> = {}): CodeDriftOffer => ({
  documents: 14,
  repositories: [{ repositoryId: REPO1, fullName: 'acme/api', documents: 14, firstCheck: true }],
  checked: 14,
  estimatedCostUsd: 0.7,
  maxCostUsd: 0.5,
  monthlyRuns: 20,
  monthlyCostUsd: 2,
  ...over,
})
const NOTHING: CodeDriftOfferAnswer = { offer: null, ask: null, runAnswer: null }
const OFFERED: CodeDriftOfferAnswer = { offer: offer(), ask: null, runAnswer: { chatId: CHAT, messageId: ANSWER } }
const on = (over: Partial<TurnOnCodeDriftAnswer['turnedOn'][number]> = {}): TurnOnCodeDriftAnswer['turnedOn'][number] => ({ repositoryId: REPO1, fullName: 'acme/api', automationId: AUTO, firstCheck: { runId: RUN, skippedReason: null }, ...over })

/** A client whose answers a test queues per call; every call waits until the test lets it go. */
function fakeClient() {
  const calls: Array<{ name: string; args: unknown[]; answer(value: unknown): Promise<void>; fail(error: unknown): Promise<void> }> = []
  const settled = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  }
  const client = {
    call: (name: string, ...args: unknown[]) =>
      new Promise((resolve, reject) => {
        calls.push({ name, args, answer: async (v) => (resolve(v), settled()), fail: async (e) => (reject(e), settled()) })
      }),
  } as unknown as DriftOfferClient
  return { client, calls, names: () => calls.map((c) => c.name.replace('specs.automations.', '')) }
}

/** A store that has read `answer`. */
async function storeWith(answer: CodeDriftOfferAnswer) {
  const fake = fakeClient()
  const store = createDriftOfferStore(fake.client, ORG, PROJECT)
  void store.refresh()
  await fake.calls[0]!.answer(answer)
  return { ...fake, store }
}

describe('the store', () => {
  test('one per project, shared by the card and the line; it reads the project’s offer', async () => {
    resetDriftOffers()
    const { client, calls } = fakeClient()
    const store = driftOfferStoreFor(client, ORG, PROJECT)
    expect(driftOfferStoreFor(client, ORG, PROJECT)).toBe(store)
    expect(driftOfferStoreFor(client, ORG, ID(99))).not.toBe(store)
    void store.refresh()
    expect(calls[0]!.args).toEqual([{ params: { orgId: ORG, projectId: PROJECT } }])
    await calls[0]!.answer(OFFERED)
    expect(store.snapshot()).toEqual({ answer: OFFERED, busy: null, done: null, problem: null })
    resetDriftOffers()
  })

  test('reads asked for while one is on its way become one more read, not one each', async () => {
    const { client, calls } = fakeClient()
    const store = createDriftOfferStore(client, ORG, PROJECT)
    for (let i = 0; i < 5; i++) void store.refresh()
    expect(calls).toHaveLength(1)
    await calls[0]!.answer(NOTHING)
    expect(calls).toHaveLength(2)
    await calls[1]!.answer(OFFERED)
    expect(calls).toHaveLength(2)
    expect(store.snapshot().answer).toEqual(OFFERED)
  })

  test('a read that fails keeps what is shown; one that says the project is gone, or not mine, takes it away', async () => {
    for (const [status, code, kept] of [[500, 'internal', true], [429, 'rate_limited', true], [404, 'not_found', false], [403, 'forbidden', false]] as const) {
      const { store, calls } = await storeWith(OFFERED)
      void store.refresh()
      await calls[1]!.fail(err(status, code))
      expect([status, store.snapshot().answer]).toEqual([status, kept ? OFFERED : null])
    }
  })

  test('Turn on: sent once however often it is pressed, with an idempotency key; what it did stays at its place, with the answer it stood under', async () => {
    const { store, calls, names } = await storeWith(OFFERED)
    void store.turnOn('chat')
    void store.turnOn('chat')
    void store.notNow('page')
    expect(names()).toEqual(['codeDriftOffer', 'turnOnCodeDrift'])
    expect(store.snapshot().busy).toEqual({ place: 'chat', what: 'on' })
    expect((calls[1]!.args[1] as { idempotencyKey: string }).idempotencyKey).toMatch(/\S{16,}/)
    await calls[1]!.answer({ turnedOn: [on()] })
    expect(names()).toEqual(['codeDriftOffer', 'turnOnCodeDrift', 'codeDriftOffer'])
    await calls[2]!.answer(NOTHING)
    expect(store.snapshot()).toEqual({ answer: NOTHING, busy: null, done: { place: 'chat', runAnswer: OFFERED.runAnswer, what: 'on', turnedOn: [on()] }, problem: null })
    expect(driftCardAnswer(store.snapshot())).toBe(ANSWER)
    // the page is left: only its own words go
    store.leave('page')
    expect(store.snapshot().done).not.toBeNull()
    store.leave('chat')
    expect([store.snapshot().done, driftCardAnswer(store.snapshot())]).toEqual([null, null])
  })

  test('Not now hides the offer at once; a read that began before the press does not bring it back', async () => {
    const { store, calls, names } = await storeWith(OFFERED)
    void store.refresh()
    void store.notNow('page')
    expect(names()).toEqual(['codeDriftOffer', 'codeDriftOffer', 'hideCodeDriftOffer'])
    await calls[2]!.answer(NOTHING)
    expect(store.snapshot()).toMatchObject({ answer: null, busy: null, done: { place: 'page', what: 'hidden' } })
    await calls[1]!.answer(OFFERED)
    expect(store.snapshot().answer).toBeNull()
    // the press asked for one more read, which waited for that one
    await calls[3]!.answer(NOTHING)
    expect(store.snapshot().answer).toEqual(NOTHING)
    // it was pressed on the page: the card has nothing to say
    expect(driftCardAnswer(store.snapshot())).toBeNull()
  })

  test('a refused press says so where it was pressed, also when the offer is gone with it; the next press forgets it', async () => {
    const { store, calls } = await storeWith(OFFERED)
    void store.turnOn('chat')
    const refused = err(409, 'conflict', { reason: 'org_paused' })
    await calls[1]!.fail(refused)
    await calls[2]!.answer(NOTHING)
    expect(store.snapshot()).toMatchObject({ answer: NOTHING, busy: null, done: null, problem: { place: 'chat', error: refused } })
    expect(driftCardAnswer(store.snapshot())).toBe(ANSWER)
    void store.refresh()
    await calls[3]!.answer(OFFERED)
    expect(store.snapshot().problem).not.toBeNull()
    void store.turnOn('page')
    expect(store.snapshot().problem).toBeNull()
  })
})

describe('the answer the card stands under', () => {
  const at = (over: Partial<DriftOfferState>): DriftOfferState => ({ answer: null, busy: null, done: null, problem: null, ...over })
  test('the run’s last one while there is an offer or somebody to ask; none for a run in another person’s chat, or before it is read', () => {
    expect(driftCardAnswer(at({}))).toBeNull()
    expect(driftCardAnswer(at({ answer: OFFERED }))).toBe(ANSWER)
    expect(driftCardAnswer(at({ answer: { ...OFFERED, offer: null, ask: { documents: 1, people: [] } } }))).toBe(ANSWER)
    expect(driftCardAnswer(at({ answer: { ...OFFERED, runAnswer: null } }))).toBeNull()
    expect(driftCardAnswer(at({ answer: NOTHING }))).toBeNull()
  })
})

describe('repositories in a sentence', () => {
  test('up to four by name, then the first three and how many more', () => {
    const words = (n: number) => repositoryWords(Array.from({ length: n }, (_, i) => `acme/r${i + 1}`), (count) => en('specs.automations.driftOffer.more', { count }))
    expect(words(1)).toBe('acme/r1')
    expect(words(2)).toBe('acme/r1 and acme/r2')
    expect(words(4)).toMatch(/^acme\/r1, acme\/r2, acme\/r3,? and acme\/r4$/)
    expect(words(200)).toContain('197 more')
    expect(words(200)).not.toContain('acme/r4')
  })
})

const store: Pick<DriftOfferStore, 'turnOn' | 'notNow'> = { turnOn: async () => {}, notNow: async () => {} }
const props = (state: Partial<DriftOfferState>): DriftOfferProps => ({ state: { answer: null, busy: null, done: null, problem: null, ...state }, store, orgSlug: 'acme-dev', projectKey: 'NEX' })
const card = (state: Partial<DriftOfferState>) => render(createElement(DriftOfferCard, props(state)))
const line = (state: Partial<DriftOfferState>) => render(createElement(DriftOfferLine, props(state)))
const at = { runAnswer: OFFERED.runAnswer }

describe('the card', () => {
  test('what it does and costs, and both buttons', () => {
    const html = card({ answer: OFFERED })
    const text = textOf(html)
    expect(text).toContain('Keep these documents in step with the code?')
    expect(text).toContain('Detect code drift reads each push to acme/api that changes a file linked from these 14 design documents')
    expect(text).toContain('A first check starts now and reads 14 documents. Estimated cost: $0.70. A run stops at $0.50.')
    expect(text).toContain('Once it is on, a month with 20 pushes that change a linked file costs about $2.00.')
    expect(text).toContain('It runs as you, and you can turn it off on the Automations page.')
    expect(html).toMatch(/<button[^>]*data-drift-offer-turn-on=""[^>]*>Turn on</)
    expect(html).toMatch(/<button[^>]*data-drift-offer-not-now=""[^>]*>Not now</)
    expect(html).toContain('data-drift-offer-card="offer"')
  })

  test('one document reads in the singular; no first check left to make names no cost of one', () => {
    const one = textOf(card({ answer: { ...OFFERED, offer: offer({ documents: 1, checked: 1, estimatedCostUsd: 0.05, repositories: [{ repositoryId: REPO1, fullName: 'acme/api', documents: 1, firstCheck: true }] }) } }))
    expect(one).toContain('linked from this design document, and comments where the document no longer matches')
    expect(one).toContain('reads 1 document. Estimated cost: $0.05')
    const again = card({ answer: { ...OFFERED, offer: offer({ checked: 0, estimatedCostUsd: 0 }) } })
    expect(again).not.toContain('data-drift-offer-cost')
    expect(textOf(again)).toContain('costs about $2.00')
  })

  test('both buttons wait while one is on its way', () => {
    const html = card({ answer: OFFERED, busy: { place: 'chat', what: 'on' } })
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(2)
    expect(textOf(html)).toContain('Turning on…')
  })

  test('a person who may not turn it on reads whom to ask, without a button or a price; nobody named: the roles', () => {
    const ask = (people: string[]) => card({ answer: { ...OFFERED, offer: null, ask: { documents: 14, people } } })
    const html = ask(['Olivia Owner', 'Eddie Editor'])
    expect(textOf(html)).toContain('Nobody checks if these 14 documents still match the code. Ask Olivia Owner or Eddie Editor to turn on Detect code drift.')
    expect(html).not.toContain('<button')
    expect(textOf(html)).not.toContain('$')
    expect(textOf(ask([]))).toContain('Ask an owner, admin or editor of this project to turn on Detect code drift.')
  })

  test('turned on: each repository with links to its automation and its first check, or why the check did not start', () => {
    const html = card({ answer: NOTHING, done: { ...at, place: 'chat', what: 'on', turnedOn: [on(), on({ repositoryId: REPO2, fullName: 'acme/web', firstCheck: { runId: RUN, skippedReason: 'org_hourly_limit' } }), on({ repositoryId: ID(9), fullName: 'acme/old', firstCheck: null })] } })
    const text = textOf(html)
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/automations/${AUTO}"`)
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/automations/runs/${RUN}"`)
    expect(text).toContain('Detect code drift is on for acme/api. Open it Its first check has started. Open the first check')
    expect(text).toContain(`Detect code drift is on for acme/web. Open it Its first check did not start. ${en('specs.automations.errors.orgHourlyLimit')}`)
    expect(text).toMatch(/is on for acme\/old\. Open it$/)
    expect(html).not.toContain('<button')
    // the question is answered
    expect(text).toStartWith('Documents and code in step')
    expect(html).toMatch(/role="status"[^>]*data-drift-offer-outcome="on"/)
  })

  test('nothing was left to turn on (somebody did it first); Not now says for how long, and where to find it', () => {
    expect(textOf(card({ done: { ...at, place: 'chat', what: 'on', turnedOn: [] } }))).toContain('Detect code drift is on already. Open Automations')
    const hidden = card({ done: { ...at, place: 'chat', what: 'hidden' } })
    expect(textOf(hidden)).toContain('Nobody in this project is asked again for 60 days.')
    expect(hidden).toContain('href="/o/acme-dev/specs/NEX/automations"')
  })

  test('a refusal in words, beside the offer that is still there', () => {
    const paused = card({ answer: OFFERED, problem: { ...at, place: 'chat', error: err(409, 'conflict', { reason: 'org_paused' }) } })
    expect(textOf(paused)).toContain(en('specs.automations.driftOffer.errors.orgPaused'))
    expect(paused).toContain('data-drift-offer-turn-on=""')
    expect(automationProblem(err(422, 'limit_reached', { limit: 'automations_per_project', max: 50 }))).toEqual({ key: 'specs.automations.errors.limitReached', values: { max: 50 } })
    expect(automationProblem(err(403, 'feature_disabled', { flag: 'specs.code_drift' })).key).toBe('specs.automations.errors.featureDisabled')
  })

  test('nothing to say: nothing shown; names are text', () => {
    expect(card({ answer: NOTHING })).toBe('')
    expect(card({ done: { ...at, place: 'page', what: 'hidden' } })).toBe('')
    const html = card({ answer: { ...OFFERED, offer: offer({ repositories: [{ repositoryId: REPO1, fullName: `acme/${SCRIPT}`, documents: 1, firstCheck: true }] }) } }) + card({ answer: { ...OFFERED, offer: null, ask: { documents: 2, people: [SCRIPT, 'محمد'] } } })
    expect(html).not.toContain('<script>')
    expect(textOf(html)).toContain('محمد')
  })
})

describe('the Design page’s line', () => {
  test('one sentence and two buttons; the costs only after Turn on', () => {
    const html = line({ answer: OFFERED })
    expect(textOf(html)).toBe('Nobody checks if these 14 documents still match the code. Turn on Not now')
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-drift-offer-open=""/)
    expect(html).not.toContain('data-drift-offer-turn-on')
    expect(textOf(line({ answer: { ...OFFERED, offer: offer({ documents: 1 }) } }))).toContain('Nobody checks if this document still matches the code.')
  })

  test('nothing for a person who may not turn it on, before it is read, or for a press on the card', () => {
    expect(line({})).toBe('')
    expect(line({ answer: { ...OFFERED, offer: null, ask: { documents: 14, people: ['Olivia Owner'] } } })).toBe('')
    expect(line({ answer: NOTHING, done: { ...at, place: 'chat', what: 'hidden' } })).toBe('')
  })

  test('what a press on the page did, or why it was refused, stays there', () => {
    expect(textOf(line({ answer: NOTHING, done: { ...at, place: 'page', what: 'on', turnedOn: [on()] } }))).toContain('Detect code drift is on for acme/api.')
    expect(textOf(line({ answer: NOTHING, problem: { ...at, place: 'page', error: err(403, 'feature_disabled') } }))).toContain(en('specs.automations.errors.featureDisabled'))
  })
})

test('Not now in the project’s activity', () => {
  const words = activityWords(
    { id: '1', verb: 'specs.code_drift_offer.hidden', objectType: 'spec_project', objectId: PROJECT, source: 'person', sourceRef: null, chainDepth: 0, actorUserId: ID(20), data: { days: 60 }, at: '2026-12-22T10:00:00.000Z' },
    { person: () => 'Alice', spec: () => null },
    (key) => en(key),
  )
  expect(en(words.key, words.values)).toBe('Alice put off keeping the documents in step with the code')
})
