/**
 * SCP-3's pages without a browser: a row of the list, the quarters, what a request touches for a member and for a person
 * from outside, a sent request in each of its states, who would decide, and the page of the outside person. The clicks are
 * checked in a browser (`e2e/specs/specs-change-request.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { GuestChangeRequest, type ChangeRequest, type ChangeRequestDetail } from '@nexgile/platform-client'
import { GuestChangeView } from '../../../guest/GuestChangePage'
import { ChangeList } from '../../../guest/GuestHomePage'
import { guestSlugOfPath } from '../../../guest/paths'
import { en, render, textOf } from '../../__tests__/fixtures'
import { RequestView, type EffectState } from '../ChangeRequestPage'
import { ChangeRow, QuarterTable, RequiredNote, statesToChoose, UrgentFixesBeside } from '../ChangeRequestsPage'
import { Deciders } from '../dialogs'
import { AskedOtherwise, EffectView, SHOWN, SuggestionWords, useAskedFields, VerdictList, type AskedRequest } from '../parts'
import { AT, CHECKOUT, detail, effect, FULL, id, PLACE, request, sent } from './fixtures'

const noop = () => undefined
const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!)
const verdict = (over: Partial<ChangeRequest['verdicts'][number]> = {}): ChangeRequest['verdicts'][number] => ({ id: id(70), decision: 'accepted', reason: 'Worth it.', stepName: null, by: { id: id(11), name: 'Ann Owner' }, guestDomain: null, at: AT, ...over })

describe('the list', () => {
  const row = (r: ChangeRequest) => render(<ul><ChangeRow request={r} at={PLACE} /></ul>)
  test('a request with its state in words, its cost and its link; a title is text', () => {
    const markup = row(sent({ title: '<img src=x onerror=alert(1)>', myTurn: true }))
    const text = textOf(markup)
    expect(markup).not.toContain('<img')
    expect(hrefs(markup)).toEqual(['/o/acme-dev/specs/NEX/changes/CR-4'])
    for (const words of ['CR-4', en('specs.changes.state.in_review'), en('specs.changes.list.myTurn'), '4.5 person days', '€3,000.00', 'Sales']) expect(text).toContain(words)
    expect(textOf(row(sent({ state: 'decided', decision: 'postponed', decidedAt: AT })))).toContain(en('specs.changes.state.postponed'))
    expect(textOf(row(request({ effortDays: 1 })))).toContain('1 person day')
  })
  test('#1118: the page says what holds for reopening now; with the switch off that is not the setting', () => {
    const note = (required: boolean, hasFrozen: boolean, on: boolean) => textOf(render(<RequiredNote required={required} hasFrozen={hasFrozen} on={on} />))
    expect(note(true, true, true)).toBe(en('specs.changes.requiredOn'))
    expect(note(true, false, true)).toBe(en('specs.changes.requiredLater'))
    expect(note(false, true, true)).toBe('')
    // switched off, reopening asks for no request: the setting would be an untruth
    expect(note(true, true, false)).toBe(en('specs.changes.offNote'))
    expect(note(false, false, false)).toBe(en('specs.changes.offNote'))
  })
  test('the quarters add up by currency; none, no table', () => {
    const quarter = { quarter: '2027-Q1', requests: 7, effortDays: 40, accepted: 3, acceptedEffortDays: 12.5, refused: 2, postponed: 1, acceptedCost: [{ amount: 9000, currency: 'EUR' }, { amount: 500, currency: 'USD' }], urgentFixes: 6 }
    const text = textOf(render(<QuarterTable quarters={[quarter]} />))
    for (const words of ['2027', '7', '40', '12.5', '€9,000.00', '$500.00', '6']) expect(text).toContain(words)
    expect(render(<QuarterTable quarters={[]} />)).toBe('')
  })
  test('urgent fixes beside them', () => {
    const markup = render(<UrgentFixesBeside at={PLACE} fixes={[{ id: id(80), text: 'Card payments <b>fail</b>', state: 'open', recordedAt: AT, dueOn: '2026-12-09' }]} />)
    expect(markup).toContain(`/urgent-fixes/${id(80)}`)
    expect(markup).not.toContain('<b>fail')
    expect(render(<UrgentFixesBeside at={PLACE} fixes={[]} />)).toBe('')
  })
})

describe('the states above the list', () => {
  const counts = (over: Partial<Parameters<typeof statesToChoose>[0]> = {}) => ({ draft: 0, in_review: 0, decided: 0, done: 0, ...over })

  test('only those that leave some of the requests and not all', () => {
    expect(statesToChoose(counts({ draft: 2, done: 1 }), 'all')).toEqual(['all', 'draft', 'done'])
    expect(statesToChoose(counts({ draft: 2 }), 'all')).toEqual([])
    expect(statesToChoose(counts(), 'all')).toEqual([])
  })

  test('the one that is chosen stays, also when no request has it any more', () => {
    expect(statesToChoose(counts({ draft: 2 }), 'in_review')).toEqual(['all', 'in_review'])
    expect(statesToChoose(counts({ draft: 2 }), 'draft')).toEqual(['all', 'draft'])
  })
})

describe('what a request touches', () => {
  test('both specs, the five work items, the test and the clause, each with its link', () => {
    const markup = render(<EffectView effect={FULL} at={PLACE} />)
    const text = textOf(markup)
    expect(text).toContain('2 requirements, 2 specs, 5 work items, 1 test case, 1 contract clause')
    expect(text).toContain('v1.0')
    expect(text).toContain(en('specs.changes.effect.reopens', { files: 'Requirements, Design' }))
    expect(text).toContain(en('specs.changes.effect.notApproved'))
    // the words of a criterion where they are known; an effect kept before they were has none
    expect(text).toContain('1.2 WHEN a card is refused THE system SHALL say why')
    expect(text).toContain('1.3 (Dropped)')
    expect(text).toContain('Contract 4.2')
    expect(text).toContain(en('specs.changes.effect.whole'))
    expect(hrefs(markup)).toEqual(expect.arrayContaining(['/o/acme-dev/specs/NEX/s/checkout', '/o/acme-dev/specs/NEX/s/refunds', '/o/acme-dev/specs/NEX/items/NEX-11', '/o/acme-dev/specs/NEX/items/NEX-15', '/o/acme-dev/specs/NEX/tests/cases/7']))
  })
  test('nothing yet; and nothing that hangs on it', () => {
    expect(textOf(render(<EffectView effect={effect()} at={PLACE} />))).toBe(en('specs.changes.effect.none'))
    const alone = effect({ documents: [{ document: CHECKOUT, specId: id(1), whole: true, requirements: [] }] })
    expect(textOf(render(<EffectView effect={alone} at={PLACE} />))).toContain(en('specs.changes.effect.nothingLinked'))
  })
  test('a long list shows its first entries and how many there are', () => {
    const many = Array.from({ length: SHOWN + 5 }, (_, n) => ({ id: id(700 + n), specId: id(1), number: n + 1, title: 'x', status: 'ready' as const }))
    const markup = render(<EffectView effect={{ ...FULL, workItems: many, totals: { ...FULL.totals, workItems: many.length } }} at={PLACE} />)
    expect(markup.match(/data-effect-item="/g)).toHaveLength(SHOWN)
    expect(textOf(markup)).toContain(en('specs.changes.effect.showAll', { count: SHOWN + 5 }))
  })
  test('SCP-2: clauses that only named people can open are counted and not shown', () => {
    const show = (demands: typeof FULL.demands, total: number) => render(<EffectView effect={{ ...FULL, demands, totals: { ...FULL.totals, demands: total } }} at={PLACE} />)
    expect(textOf(show(FULL.demands, 3))).toContain(en('specs.changes.effect.more_other', { count: 2 }))
    expect(textOf(show([], 1))).toContain(en('specs.changes.effect.limited_one', { count: 1 }))
    expect(show([], 1)).not.toContain('<ul class="flex min-w-0 flex-col gap-1.5 text-label-sm"></ul>')
    expect(show(FULL.demands, FULL.totals.demands)).not.toContain('data-effect-rest')
  })
})

describe('a request to read', () => {
  const read = (request: ChangeRequest, now: EffectState | null = null) => render(<RequestView detail={detail(request)} effect={now} at={PLACE} onRetryEffect={noop} />)
  const view = (over: Partial<ChangeRequest>, now: EffectState | null = null) => read(sent(over), now)
  test('says what is asked and whom it waits for', () => {
    const text = textOf(view({}))
    for (const words of ['Sales', 'Buyers ask for it.', 'Buyers may pay after 14 days.', 'Also after 14 days', '€3,000.00', 'Mar 1, 2027', en('specs.changes.verdict.waits', { count: 1, done: 0 })]) expect(text).toContain(words)
    expect(textOf(view({ steps: [{ id: 's', name: null, state: 'open', count: 1, required: 2 }] }))).toContain('1 of 2')
    const steps = textOf(view({ steps: [{ id: 'a', name: 'Finance', state: 'done', count: 1, required: 1 }, { id: 'b', name: 'Sponsor', state: 'open', count: 0, required: 1 }] }))
    expect(steps).toContain('Sponsor (0 of 1)')
    expect(steps).not.toContain('Finance')
    expect(textOf(view({ steps: [], outside: { id: id(20), name: 'Uma', domain: 'example.test' } }))).toContain('Uma')
  })
  test('says when nobody is left who can decide it, and what the reader can do about it', () => {
    const steps: ChangeRequest['steps'] = [{ id: 'b', name: '<i>Sponsor</i>', state: 'open', count: 0, required: 1 }]
    const stuck = (over: Partial<ChangeRequestDetail>, r: Partial<ChangeRequest> = {}) => render(<RequestView detail={detail(sent({ steps, ...r }), over)} effect={null} at={PLACE} onRetryEffect={noop} />)
    const here = { step: '<i>Sponsor</i>', people: 0, required: 1 }
    const left = stuck({ stuck: [{ name: '<i>Sponsor</i>', people: 0, required: 1 }], allowed: ['take_back'] })
    expect(left).toContain('data-change-stuck="1"')
    expect(left).not.toContain('<i>')
    for (const words of [en('specs.changes.stuck.step', here), en('specs.changes.stuck.do')]) expect(textOf(left)).toContain(words)
    // who only reads cannot take it back
    expect(textOf(stuck({ stuck: [{ name: 'Sponsor', people: 0, required: 1 }] }))).toContain(en('specs.changes.stuck.ask'))
    expect(textOf(stuck({ stuck: [{ name: 'Sponsor', people: 2, required: 2 }] }))).toContain(en('specs.changes.stuck.shared', { step: 'Sponsor' }))
    expect(textOf(stuck({ stuck: [{ name: null, people: 1, required: 2 }] }))).toContain(en('specs.changes.stuck.few', { people: 1, required: 2 }))
    const outside = { steps: [], outside: { id: id(20), name: 'Uma', domain: 'example.test' } }
    const guest = (allowed: ChangeRequestDetail['allowed']) => textOf(stuck({ stuck: [{ name: null, people: 0, required: 1 }], allowed }, outside))
    for (const words of [en('specs.changes.stuck.outside', { name: 'Uma' }), en('specs.changes.stuck.doBack')]) expect(guest(['take_back'])).toContain(words)
    expect(guest([])).toContain(en('specs.changes.stuck.askBack'))
    expect(stuck({})).not.toContain('data-change-stuck')
  })
  test("a draft of somebody else is words to read, with what it touches now, and no form", () => {
    const now: EffectState = { status: 'ready', value: { effect: FULL, differs: true } }
    const markup = read(request({ why: 'Buyers ask for it.', places: [{ documentId: CHECKOUT.id, anchor: '1', change: 'changed', words: 'Also after 14 days' }], documents: [CHECKOUT] }), now)
    expect(markup).not.toMatch(/<(input|textarea|select|button type="submit")/)
    const text = textOf(markup)
    for (const words of ['Buyers ask for it.', 'Also after 14 days', en('specs.changes.notSaid'), en('specs.changes.effect.title'), '2 requirements, 2 specs']) expect(text).toContain(words)
    // it was not sent, it waits for nobody, and nothing was kept that could differ
    for (const words of [en('specs.changes.sent'), en('specs.changes.verdict.title'), en('specs.changes.effect.differs')]) expect(text).not.toContain(words)
    expect(textOf(read(request(), { status: 'loading' }))).toContain(en('specs.changes.effect.loading'))
    expect(textOf(read(request(), { status: 'ready', value: { effect: effect(), differs: false } }))).toContain(en('specs.changes.effect.none'))
  })
  test('says when it touches something else by now', () => {
    const now = (differs: boolean): EffectState => ({ status: 'ready', value: { effect: effect(), differs } })
    expect(view({}, now(true))).toContain('data-effect-differs')
    expect(view({}, now(false))).not.toContain('data-effect-differs')
  })
  test('accepted: what is still to reopen, and what was', () => {
    const decided: Partial<ChangeRequest> = { state: 'decided', decision: 'accepted', decidedAt: AT, verdicts: [verdict()] }
    const text = textOf(view(decided))
    expect(text).toContain(en('specs.changes.made.toReopen', { files: 'Requirements, Design' }))
    expect(text).toContain('Worth it.')
    const reopened = view({ ...decided, reopens: [{ specId: id(1), slug: 'checkout', title: 'Checkout', phase: 'requirements', by: { id: id(12), name: null }, at: AT, approvedAgain: false }] })
    expect(reopened).not.toContain('data-change-to-reopen')
    expect(textOf(reopened)).toContain(en('specs.changes.made.notYet'))
    expect(textOf(reopened)).toContain(en('specs.members.unnamed'))
  })
  test('refused: the decision and its reason, and nothing to make', () => {
    const markup = view({ state: 'decided', decision: 'refused', decidedAt: AT, verdicts: [verdict({ decision: 'refused', reason: 'Too <b>dear</b>.\nAsk again.', guestDomain: 'example.test', by: { id: null, name: 'Uma' } })] })
    expect(markup).not.toContain('data-change-made')
    expect(markup).not.toContain('<b>dear')
    expect(textOf(markup)).toContain('example.test')
  })
  test('done: by itself, or by a person', () => {
    const done: Partial<ChangeRequest> = { state: 'done', decision: 'accepted', decidedAt: AT, doneAt: AT, verdicts: [verdict()] }
    expect(textOf(view(done))).toContain('approved again')
    const byHand = textOf(view({ ...done, doneBy: { id: id(11), name: 'Ann Owner' } }))
    expect(byHand).toContain('Ann Owner marked it as done')
    // nothing is left to do for it
    expect(byHand).toContain(en('specs.changes.made.notReopened', { files: 'Requirements, Design' }))
    expect(byHand).not.toContain('still to reopen')
  })
  test('a step names itself beside the decision', () => {
    expect(textOf(render(<VerdictList verdicts={[verdict({ stepName: 'Finance' })]} />))).toContain('(Finance)')
  })
  test('a deputy’s decision names both; an account that is gone is still somebody', () => {
    const said = (over: Parameters<typeof verdict>[0]) => textOf(render(<VerdictList verdicts={[verdict({ by: { id: id(12), name: 'Dana' }, ...over })]} />))
    expect(said({ standingInFor: { userId: id(13), displayName: 'Kim' } })).toContain('Dana for Kim')
    expect(said({ standingInFor: { userId: null, displayName: null } })).toContain('Dana for Someone')
    expect(said({})).not.toContain(' for ')
  })
})

test('a suggestion reads as what it takes away and puts in', () => {
  const markup = render(<SuggestionWords before="card" after="invoice" />)
  expect(markup).toContain('<del')
  expect(markup).toContain('<ins')
  expect(textOf(render(<SuggestionWords before="" after="" />))).toBe(en('specs.suggestions.panel.noText'))
})

test('who would decide: the names, how many of them, and a step nobody can decide in', () => {
  const steps = (people: Array<string | null>, required = 1, more = 0) => textOf(render(<Deciders steps={[{ name: 'Sponsor', required, people, more }]} />))
  expect(steps(['Ann', 'Ben'])).toContain('Ann or Ben')
  expect(steps(['Ann', 'Ben', 'Cho'], 2, 3)).toContain('2 of Ann, Ben, Cho, and 3 more')
  expect(steps([])).toContain(en('specs.changes.send.nobody'))
})

describe('the outside person', () => {
  const guest = (over: Partial<GuestChangeRequest> = {}): GuestChangeRequest => {
    const r = sent()
    return GuestChangeRequest.parse({
      id: r.id, key: r.key, projectName: 'Shop', title: r.title, state: 'in_review', decision: null, sentAt: AT, askedBy: r.askedBy, why: r.why, what: r.what, effortDays: r.effortDays, cost: r.cost, newDate: r.newDate, dateStays: false, risk: null,
      releaseName: 'v1.0', places: [], suggestions: [], hiddenChanges: 0, documents: [FULL.documents[0]], hiddenDocuments: 1, totals: FULL.totals, version: 2, verdict: null, ...over,
    })
  }
  const view = (over: Partial<GuestChangeRequest> = {}) => render(<GuestChangeView request={guest(over)} orgSlug="acme" onDecide={noop} />)
  test('reads the request and its cost, opens what was given to them, and only learns how much else there is', () => {
    const markup = view()
    const text = textOf(markup)
    for (const words of ['Shop', '€3,000.00', 'Buyers may pay after 14 days.', 'Checkout: Requirements', en('specs.changes.effect.hidden', { count: 1 })]) expect(text).toContain(words)
    expect(text).not.toContain('Refunds')
    expect(hrefs(markup)).toEqual([`/shared/acme/${CHECKOUT.id}`])
    expect(markup).toContain('data-change-action="decide"')
  })
  test('reads what changes: the word on a place and the suggestions, and how many more there are elsewhere', () => {
    const text = textOf(view({
      what: null,
      places: [{ documentId: CHECKOUT.id, anchor: '1.1', change: 'changed', words: '14 days become 30' }],
      suggestions: [{ id: crypto.randomUUID(), documentId: CHECKOUT.id, state: 'pending', before: '24', after: '48' }],
      hiddenChanges: 2,
    }))
    for (const words of ['Checkout: Requirements 1.1: 14 days become 30', en('specs.changes.places.suggestions'), '24', '48', en('specs.changes.places.hidden', { count: 2 })]) expect(text).toContain(words)
    expect(textOf(view())).not.toContain(en('specs.changes.places.suggestions'))
  })
  test('once decided: their own decision, and no button', () => {
    const markup = view({ state: 'decided', decision: 'refused', verdict: { decision: 'refused', reason: 'Not now.', at: AT } })
    expect(markup).not.toContain('<button')
    expect(textOf(markup)).toContain('You refused it')
    expect(textOf(markup)).toContain(en('specs.changes.effect.then'))
  })
  test('RPL-9: in a project that can only be read it is read as before, says so, and offers no decision', () => {
    const markup = view({ readOnly: true })
    expect(markup).not.toContain('<button')
    expect(textOf(markup)).toContain(en('specs.changes.rests'))
    expect(textOf(markup)).not.toContain(en('specs.changes.myTurn'))
    expect(textOf(markup)).toContain('€3,000.00')
    // once decided there is nothing to say about a decision that cannot be made
    expect(textOf(view({ readOnly: true, state: 'decided', decision: 'refused', verdict: { decision: 'refused', reason: 'Not now.', at: AT } }))).not.toContain(en('specs.changes.rests'))
  })
  test('the list of what they decide leads to their own pages', () => {
    const { id: requestId, key, projectName, title, state, decision, sentAt } = guest({ title: '<i>x</i>' })
    const markup = render(<ChangeList id="x" title="Changes" org={{ slug: 'acme' }} items={[{ id: requestId, key, projectName, title, state, decision, sentAt }]} />)
    expect(markup).not.toContain('<i>x')
    expect(hrefs(markup)).toEqual([`/shared/acme/changes/${requestId}`])
    expect(guestSlugOfPath(hrefs(markup)[0]!)).toBe('acme')
  })
})

describe('#2503: a request that changed while somebody decides about it', () => {
  const asked = (r: ChangeRequest): AskedRequest => ({ ...r, release: r.release?.name ?? null, named: r.documents })
  const fieldsOf = (r: ChangeRequest): Record<string, string> => {
    let out: Record<string, string> = {}
    const Fields = () => {
      out = Object.fromEntries(useAskedFields()(asked(r)))
      return null
    }
    render(<Fields />)
    return out
  }
  test('everything that is asked for is compared, in the words of the page', () => {
    const suggestions = [{ id: id(61), documentId: CHECKOUT.id, state: 'pending' as const, before: 'five days', after: 'two days' }]
    const fields = fieldsOf(sent({ suggestions, release: { id: null, name: 'v1.0' }, risk: 'None' }))
    expect(fields).toMatchObject({ Title: 'Pay later', 'Asked by': 'Sales', 'Effort in person days': '4.5 person days', Cost: '€3,000.00', 'Measured against': 'v1.0', Why: 'Buyers ask for it.\nEvery week.', Risk: 'None' })
    expect(fields[en('specs.changes.form.places')]).toContain('Also after 14 days')
    expect(fields[en('specs.changes.places.suggestions')]).toMatch(/Checkout.*five days.*two days/)
    expect(Object.values(fieldsOf(request({ title: '' }))).join('')).toBe('')
  })
  test('nothing is said while nothing of it changed', () => {
    expect(render(<AskedOtherwise request={asked(sent())} />)).toBe('')
    expect(fieldsOf(sent({ version: 9, myTurn: true }))).toEqual(fieldsOf(sent()))
  })
})
