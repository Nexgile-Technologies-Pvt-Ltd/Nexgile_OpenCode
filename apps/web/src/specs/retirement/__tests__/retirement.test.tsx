/**
 * IMP-11 in the web app: the words of every state, part and refusal, what the form misses and sends, what the panel shows to whom
 * in each state of a plan, what is left of a retired feature, and the group Retired with its filter. Rendered with
 * `react-dom/server` and the real English strings; the requests run in the browser (`e2e/specs/specs-retire-feature.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import {
  ChangeRetirementBody,
  FeatureRetirement,
  PlanRetirementBody,
  PlatformApiError,
  RETIREMENT_LIMITS,
  RETIREMENT_PARTS,
  RETIREMENT_REFUSALS,
  RETIREMENT_WORK_DECISIONS,
  type RetirementEarlier,
  type RetirementPlan,
} from '@nexgile/platform-client'
import { en, render, rowNames, textOf } from '../../__tests__/fixtures'
import { FeatureTree } from '../../features/FeatureTree'
import { PlanFields } from '../dialogs'
import { approverLeft, DECISION_KEYS, linesOf, PART_KEYS, planBody, planChange, planFaults, planForm, planStand, retirementProblem, textFault, type PlanForm } from '../model'
import { RetiredFeatures } from '../RetiredFeatures'
import { RetirementView, type RetirementViewProps } from '../RetirementPanel'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const noop = () => undefined
const EVA = { userId: id(1), name: 'Eva Editor' }
const ADA = { userId: id(2), name: 'Ada Admin' }
const AT = '2026-12-10T09:00:00.000Z'
const TILL = { id: id(10), name: 'till', title: 'Till' }
const CARDS = { id: id(11), name: 'card-payments', title: 'Card payments' }

const plan = (over: Partial<RetirementPlan> = {}): RetirementPlan => ({
  id: id(20),
  version: 3,
  state: 'waiting',
  reason: 'Nobody pays with cash.',
  retireOn: '2026-12-31',
  replacedBy: CARDS,
  touched: 'Two shops in Bonn.',
  told: 'By letter.',
  askedBy: EVA,
  askedAt: AT,
  approver: ADA,
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  retiredAt: null,
  spec: { id: id(21), slug: 'retire-till', title: 'Retire: Till' },
  parts: RETIREMENT_PARTS.map((part) => ({ part, item: null })),
  ...over,
})
const APPROVED = { state: 'approved', decidedBy: ADA, decidedAt: '2026-12-11T09:00:00.000Z' } as const
const RETIRED = { ...APPROVED, state: 'retired', retiredAt: '2026-12-31T00:05:00.000Z' } as const
/** What the server answers; read once by its schema, so that no test shows what cannot come. */
const answer = (over: Partial<FeatureRetirement> = {}): FeatureRetirement =>
  FeatureRetirement.parse({ enabled: true, feature: TILL, mayPlan: false, mayDecide: false, standsInFor: null, mayBringBack: false, today: '2026-12-12', approvers: [], plan: null, specs: [], code: [], testCases: null, mayDeprecate: false, counts: { specs: 0, code: 0, testCases: null }, earlier: [], ...over })
const view = (over: Partial<FeatureRetirement> = {}, props: Partial<RetirementViewProps> = {}) =>
  render(<RetirementView orgSlug="acme" projectKey="SHOP" me={id(9)} answer={answer(over)} busy={false} problem={null} onPlan={noop} onAnswer={noop} onDecide={noop} onMakeItems={noop} onDeprecate={noop} {...props} />)
const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*data-retirement-([a-z]+)=/g)].map((m) => m[1])
const refusal = (code: string, details?: unknown, status = 409) => new PlatformApiError({ status, code: code as never, message: 'no', ...(details ? { details } : {}) })

describe('words', () => {
  test('every part, decision and refusal has its own', () => {
    for (const [names, keys] of [[RETIREMENT_PARTS, PART_KEYS], [RETIREMENT_WORK_DECISIONS, DECISION_KEYS]] as const) {
      expect(Object.keys(keys).sort()).toEqual([...names].sort())
      const words = Object.values(keys).map((k) => en(k))
      expect(words.some((x) => x.includes('specs.'))).toBe(false)
      expect(new Set(words).size).toBe(words.length)
    }
    const of = (error: unknown) => retirementProblem(error)
    // the panel stands on features only, so this one says no more than any other
    for (const reason of RETIREMENT_REFUSALS.filter((r) => r !== 'not_feature')) expect(of(refusal('conflict', { reason })).key, reason).toStartWith('specs.retirement.errors.')
    expect(['retirement_planned', 'retirement_changed', 'retirement_state', 'retirement_own'].map((reason) => of(refusal('conflict', { reason })).stale ?? false)).toEqual([true, true, true, false])
    expect([of(refusal('feature_disabled')).key, of(refusal('not_found', undefined, 404)).gone, of(refusal('forbidden', undefined, 403)).notAllowed]).toEqual(['specs.retirement.errors.off', true, true])
    for (const [path, key] of [['body.approverId', 'errors.approver'], ['body.replacedById', 'errors.replacement'], ['body.retireOn', 'fault.dayPast']]) expect(of(refusal('validation_failed', [{ path, message: 'no' }], 400)).key).toBe(`specs.retirement.${key}`)
    expect(of(refusal('limit_reached', { limit: 'features_per_project', max: 1_000 }, 422))).toEqual({ key: 'specs.features.errors.tooManyFeatures', values: { max: '1,000' } })
    expect(of(refusal('internal_error', undefined, 500)).key).not.toStartWith('specs.retirement.')
  })
  test('lines of code', () => {
    const said = (lineFrom: number | null, lineTo: number | null) => {
      const words = linesOf({ lineFrom, lineTo })
      return words && en(words.key, words.values)
    }
    expect([said(null, null), said(4, null), said(4, 4), said(4, 1_200)]).toEqual([null, 'line 4', 'line 4', 'lines 4 to 1,200'])
  })
})

describe('the form', () => {
  const full: PlanForm = { reason: ' Nobody pays with cash. ', retireOn: '2026-12-31', replacedById: '', touched: 'Two shops.', told: 'By letter.', approverId: ADA.userId }
  test('says what is missing, too long, or no day for it', () => {
    const today = '2026-12-12'
    expect(planFaults(full, today, null)).toEqual({})
    expect(Object.keys(planFaults(planForm(null), today, null)).sort()).toEqual(['approverId', 'reason', 'retireOn', 'told', 'touched'])
    const day = (retireOn: string, of: RetirementPlan | null = null) => planFaults({ ...full, retireOn }, today, of).retireOn?.key ?? null
    expect([day(today), day('2026-12-11'), day('2036-12-12'), day('2036-12-13')]).toEqual([null, 'specs.retirement.fault.dayPast', null, 'specs.retirement.fault.dayFar'])
    // a day that has passed while the plan waited is not wrong as long as nobody changes it
    expect(day('2026-12-01', plan({ retireOn: '2026-12-01' }))).toBeNull()
    expect([textFault('x'.repeat(1_000), RETIREMENT_LIMITS.reasonChars), textFault('😀'.repeat(1_001), 1_000)?.values]).toEqual([null, { max: '1,000' }])
  })
  test('sends a plan the server takes, and of a change only what changed', () => {
    expect(PlanRetirementBody.parse(planBody(full))).toEqual({ reason: 'Nobody pays with cash.', retireOn: '2026-12-31', replacedById: null, touched: 'Two shops.', told: 'By letter.', approverId: ADA.userId })
    const opened = plan()
    const now = planForm(opened)
    expect(planChange(opened, { ...now, told: 'By letter. ' })).toBeNull()
    expect(ChangeRetirementBody.parse(planChange(opened, { ...now, replacedById: '', told: 'By phone.' }))).toEqual({ version: 3, replacedById: null, told: 'By phone.' })
  })
  test('shows every field with its hint, a fault at its field, and whoever is named already', () => {
    const markup = render(<PlanFields id="f" form={planForm(plan())} faults={{ told: { key: 'specs.retirement.fault.missing' } }} answer={answer({ plan: plan(), approvers: [{ userId: id(3), name: null }] })} others={[]} busy={false} onChange={noop} />)
    const text = textOf(markup)
    for (const words of ['Reason', 'Day', 'Replaced by', 'Who is touched', 'How they are told', 'Who approves it', 'Unnamed member']) expect(text).toContain(words)
    expect(markup).toMatch(/<textarea id="f-told"[^>]*aria-describedby="f-told-fault f-told-hint"[^>]*aria-invalid="true"/)
    // the approver and the replacement can no longer be chosen by anybody else, and are still seen
    for (const chosen of [ADA.userId, CARDS.id]) expect(markup).toContain(`<option value="${chosen}" selected="">`)
  })
})

describe('the panel', () => {
  test('without a plan: a button for who may, nothing for the others', () => {
    expect(view()).toBe('')
    expect(buttons(view({ mayPlan: true }))).toEqual(['start'])
  })
  test('a plan that waits: who asks for what, and a button for each who may do something', () => {
    const reader = textOf(view({ plan: plan() }))
    for (const words of ['Eva Editor asks to retire this feature on Dec 31, 2026', 'Ada Admin has to approve it first.', 'Nobody pays with cash.', 'Two shops in Bonn.', 'By letter.', 'The impact report of the spec Retire: Till']) expect(reader).toContain(words)
    expect(view({ plan: plan() })).toContain('href="/o/acme/specs/SHOP/s/retire-till/impact"')
    expect(view({ plan: plan() })).toContain('href="/o/acme/specs/SHOP/features/card-payments"')
    expect(buttons(view({ plan: plan() }))).toEqual([])
    expect(buttons(view({ plan: plan(), mayPlan: true, approvers: [ADA] }))).toEqual(['change', 'withdraw', 'make'])
    expect(buttons(view({ plan: plan(), mayDecide: true }))).toEqual(['approve', 'refuse'])
    expect(textOf(view({ plan: plan(), mayDecide: true }))).toContain('It waits for your answer.')
    expect(textOf(view({ plan: plan(), mayDecide: true, standsInFor: 'Ada Admin' }))).toContain('You may answer for Ada Admin, who is away.')
    expect(textOf(view({ plan: plan({ retireOn: '2026-12-11' }) }))).toContain('as soon as this is approved')
    expect(reader).not.toContain('as soon as this is approved')
  })
  test('an approver who may no longer approve is said to those who can name another', () => {
    const left = answer({ plan: plan(), mayPlan: true, approvers: [{ userId: id(3), name: 'Cem' }] })
    expect([approverLeft(left, id(9)), approverLeft(left, ADA.userId), approverLeft({ ...left, mayPlan: false }, id(9)), approverLeft({ ...left, approvers: [ADA] }, id(9))]).toEqual([true, false, false, false])
    expect(textOf(view(left))).toContain('Ada Admin can no longer approve here.')
  })
  test('approved: the day, and what can still be changed', () => {
    const markup = view({ plan: plan({ ...APPROVED, decisionNote: 'After the season.' }), mayPlan: true, approvers: [ADA] })
    for (const words of ['Will be retired on Dec 31, 2026', 'Approved by Ada Admin on Dec 11, 2026. The feature holds until then.', 'Note with the answer', 'After the season.']) expect(textOf(markup)).toContain(words)
    expect(buttons(markup)).toEqual(['change', 'withdraw', 'make'])
  })
  test('retired: since when, that it can come back, and also while the switch is off', () => {
    const over = { plan: plan(RETIRED), mayBringBack: true, enabled: false }
    expect(textOf(view(over))).toContain('Retired on Dec 31, 2026 The product no longer has this feature.')
    expect(textOf(view(over))).toContain('Asked for by Eva Editor, approved by Ada Admin.')
    expect(buttons(view(over))).toEqual(['back'])
    expect(buttons(view({ plan: plan(RETIRED), mayPlan: true, mayBringBack: true }))).toEqual(['back', 'make'])
  })
  test('open work: a decision for each, with who said it; a work item without one follows its spec', () => {
    const by = { note: 'Nearly done.', by: ADA, at: AT }
    const specs = [
      { id: id(30), slug: 'drawer', title: 'New drawer', answer: { decision: 'stops' as const, ...by }, items: [{ id: id(31), key: 'SHOP-4', title: 'Order the drawer', status: 'in_progress' as const, answer: null }] },
      { id: id(32), slug: 'coins', title: 'Count coins', answer: null, items: [] },
    ]
    const over = { plan: plan(), specs, counts: { specs: 120, code: 0, testCases: null } }
    const text = textOf(view(over))
    for (const words of ['Stops, says Ada Admin', 'Nearly done.', 'SHOP-4 Order the drawer In progress Follows its spec', 'Count coins Not decided', '2 of 120 are shown.', 'nothing is closed by it']) expect(text).toContain(words)
    expect(buttons(view(over))).toEqual([])
    const editor = view({ ...over, mayPlan: true, approvers: [ADA] })
    expect(buttons(editor).filter((b) => b === 'decide').length).toBe(3)
    for (const label of ['Decide about New drawer', 'Decide about SHOP-4', 'Decide about Count coins']) expect(editor).toContain(`aria-label="${label}"`)
    expect(textOf(view({ plan: plan() }))).toContain('No other open spec changes this feature.')
  })
  test('what it leaves behind: a work item for each part, or a box to tick for who may make one', () => {
    const parts = RETIREMENT_PARTS.map((part) => ({ part, item: part === 'code' ? { id: id(40), key: 'SHOP-9', title: 'Remove the code', status: 'done' as const } : null }))
    const [reader, editor] = [view({ plan: plan({ parts }) }), view({ plan: plan({ parts }), mayPlan: true, approvers: [ADA] })]
    expect(textOf(reader)).toContain('Code: SHOP-9 Remove the code Done')
    expect([reader.match(/type="checkbox"/g)?.length ?? 0, textOf(reader).split('No work item yet').length - 1]).toEqual([0, 5])
    expect(editor.match(/type="checkbox"/g)?.length).toBe(5)
    // nothing is ticked: nothing to make
    expect(editor).toMatch(/<button[^>]*disabled=""[^>]*data-retirement-make=""/)
    const all = plan({ parts: parts.map((p) => ({ ...p, item: parts[0]!.item })) })
    expect(buttons(view({ plan: all, mayPlan: true, approvers: [ADA] }))).toEqual(['change', 'withdraw'])
  })
  test('test cases: proposed for Deprecated once the feature is retired, to who may set it', () => {
    const cases = { testCases: [{ id: id(50), number: 7, title: 'Open the drawer', status: 'active' as const }], counts: { specs: 0, code: 0, testCases: 1 } }
    expect(textOf(view({ plan: plan(APPROVED), ...cases, mayDeprecate: true }))).toContain('Once the feature is retired, they can be set to Deprecated here.')
    expect(buttons(view({ plan: plan(APPROVED), ...cases, mayDeprecate: true }))).toEqual([])
    expect(textOf(view({ plan: plan(RETIRED), ...cases, mayDeprecate: true }))).toContain('Set 1 test case to Deprecated')
    expect(buttons(view({ plan: plan(RETIRED), ...cases }))).toEqual([])
    expect(textOf(view({ plan: plan(RETIRED), testCases: [], counts: { specs: 0, code: 0, testCases: 0 } }))).not.toContain('Deprecated')
  })
  test('code: a list before the day, leftovers after it, and that none is left', () => {
    const code = [
      { repository: 'acme/shop', path: 'src/till.ts', lineFrom: 4, lineTo: 9, rule: 'REQ-TIL-001', checked: true },
      { repository: null, path: 'src/old.ts', lineFrom: null, lineTo: null, rule: null, checked: false },
    ]
    const over = { code, counts: { specs: 0, code: 2, testCases: null } }
    expect(textOf(view({ plan: plan(), ...over }))).toContain('Code of this feature')
    const text = textOf(view({ plan: plan(RETIRED), ...over }))
    for (const words of ['Leftover code', 'acme/shop: src/till.ts , lines 4 to 9 Rule: REQ-TIL-001', 'src/old.ts Linked in the text · Not checked yet']) expect(text).toContain(words)
    expect(textOf(view({ plan: plan(RETIRED) }))).toContain('No code of this feature is known to be left.')
    expect(textOf(view({ plan: plan() }))).not.toContain('Code of this feature')
  })
  test('earlier plans stay, also for a reader of a feature without one now', () => {
    const base = { id: id(60), reason: 'Too dear.', retireOn: '2026-11-30', replacedBy: null, askedBy: EVA, askedAt: AT, decidedBy: ADA, decidedAt: '2026-11-02T10:00:00.000Z', decisionNote: null, retiredAt: null, backBy: null, backAt: null, backReason: null }
    const earlier: RetirementEarlier[] = [
      { ...base, state: 'brought_back', retiredAt: '2026-11-30T00:10:00.000Z', backBy: EVA, backAt: '2026-12-05T10:00:00.000Z', backReason: 'Bonn needs it.' },
      { ...base, id: id(61), state: 'refused', decisionNote: 'Not before Christmas.' },
      { ...base, id: id(62), state: 'withdrawn', decidedBy: null, decidedAt: null },
    ]
    const text = textOf(view({ earlier }))
    for (const words of ['3 earlier plans', 'Retired on Nov 30, 2026, brought back by Eva Editor on Dec 5, 2026', 'Brought back because: Bonn needs it.', 'For Nov 30, 2026, refused by Ada Admin on Nov 2, 2026', 'Answer: Not before Christmas.', 'For Nov 30, 2026, withdrawn', 'Reason: Too dear.']) expect(text).toContain(words)
    expect(buttons(view({ earlier }))).toEqual([])
  })
})

test('what was said about a plan holds until the plan is another, or stands elsewhere', () => {
  const made = planStand(answer({ plan: plan() }))
  // a work item made for it, or another day, leaves it waiting
  expect(planStand(answer({ plan: plan({ version: 4, retireOn: '2027-01-31' }) }))).toBe(made)
  for (const now of [null, plan(APPROVED), plan(RETIRED), plan({ id: id(22) })]) expect(planStand(answer({ plan: now }))).not.toBe(made)
})

describe('the tree', () => {
  const retired = [
    { ...TILL, retiredAt: '2026-12-31T00:05:00.000Z', replacedBy: 'Card payments' },
    { id: id(12), name: 'vouchers', title: 'Vouchers', retiredAt: '2026-11-01T00:05:00.000Z', replacedBy: null },
  ]
  const group = (over: Partial<Parameters<typeof RetiredFeatures>[0]> = {}) => render(<RetiredFeatures retired={retired} filter="" orgSlug="acme" projectKey="SHOP" {...over} />)
  test('Retired is closed below it, and open for a filter or the page of one of them', () => {
    expect(group({ retired: [] })).toBe('')
    expect(textOf(group())).toStartWith('Retired (2) The product no longer has these features. They do not count towards the limit of 1,000. Till Retired on Dec 31, 2026 · Replaced by Card payments')
    expect(group()).not.toContain('open=""')
    expect([group({ filter: 'vouch' }).includes('open=""'), textOf(group({ filter: 'vouch' })).includes('Till'), group({ filter: 'search' })]).toEqual([true, false, ''])
    expect(group({ currentFeatureId: TILL.id, compact: true })).toMatch(/open="".*aria-current="page"/)
  })
  test('a row says the day its feature will be retired, also in its name', () => {
    const node = { ...CARDS, parentId: null, position: 'a', level: 1, updatedAt: AT, unreadThreads: 2, suggestions: 0, specs: [], specCount: 0 }
    const tree = (over: object, compact = false) => render(<FeatureTree nodes={[{ ...node, ...over }]} view="tree" filter="" orgSlug="acme" projectKey="SHOP" mayMove={false} label="Features" now={Date.parse(AT)} compact={compact} onMove={async () => ({ ok: true })} />)
    expect(rowNames(tree({ retireOn: '2026-12-31' }), 'treeitem')).toEqual(['Card payments (Will be retired on Dec 31, 2026, 2 unread comment threads)'])
    expect(textOf(tree({ retireOn: '2026-12-31' }))).toContain('Will be retired on Dec 31, 2026')
    expect(tree({ retireOn: '2026-12-31' }, true)).not.toContain('>Will be retired on')
    expect(tree({ retireOn: '2026-12-31' }, true)).toContain('title="Will be retired on Dec 31, 2026"')
    expect(tree({})).not.toContain('data-retire-on')
  })
})
