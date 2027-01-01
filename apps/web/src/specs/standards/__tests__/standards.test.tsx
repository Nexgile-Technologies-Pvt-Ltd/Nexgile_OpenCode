/**
 * DSI-2 in the web app, without a browser: a design's rows in the side panel (broken, not clear, excepted, not checked,
 * kept) with who may ask for an exception; what the Approve dialog says; the Standards page for its Owners and Admins and
 * for everyone else; a project's Standards settings; the days an exception may last; each refusal's sentence; and when
 * the panel's tab shows. The clicks are checked in a browser (`e2e/specs/specs-standards.e2e.ts`).
 */
import { describe, expect, setSystemTime, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode, STANDARDS_API_LIMITS, type DesignStandardRow, type DesignStandards, type ProjectStandards, type StandardException, type StandardRuleRef, type Standards, type StandardsOverview } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'
import { ApproveNoticeView } from '../ApproveNotice'
import { DesignStandardsStore, resetDesignStandards } from '../design-store'
import { asksForPanel, panelShown } from '../index'
import { checkProblem, costOf, dayFault, designGroups, DAY_FAULT_KEYS, EXCEPTION_STATE_KEYS, failureKey, FILE_PROBLEM_KEYS, GROUP_KEYS, LEVEL_KEYS, latestUntil, proposedUntil, standardsProblem, standardsShown, VERDICT_KEYS, withKind } from '../model'
import { ProjectStandardsView } from '../ProjectStandardsSettings'
import { kindsWith, StandardsSettingsForm } from '../StandardsSettingsForm'
import { StandardsView } from '../StandardsPage'
import { StandardsPanelView } from '../StandardsPanel'

const T0 = '2026-12-01T10:00:00.000Z'
const NOW = Date.parse('2026-12-10T12:00:00.000Z')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const OLIVIA = { userId: id(1), displayName: 'Olivia Owner' }
const rule = (number: string, overrides: Partial<StandardRuleRef> = {}): StandardRuleRef => ({ id: id(100 + Number(number)), standard: 'architecture.md', number, text: `Every service keeps rule ${number}.`, level: 'must', owner: OLIVIA, ...overrides })
const row = (number: string, overrides: Partial<DesignStandardRow> = {}): DesignStandardRow => ({ rule: rule(number), verdict: 'keeps', passage: null, why: null, doubt: null, outdated: false, checkedAt: T0, threadId: null, exception: null, requested: false, ...overrides })
const exception = (overrides: Partial<StandardException> = {}): StandardException => ({
  id: id(300),
  rule: rule('3'),
  project: { id: id(501), key: 'NEX', name: 'Nexgile' },
  document: null,
  reason: 'The old system goes in spring.',
  requestedBy: { userId: id(2), displayName: 'Eddie Editor' },
  requestedAt: T0,
  state: 'requested',
  until: '2027-03-31',
  endsSoon: false,
  decidedBy: null,
  decidedAt: null,
  note: null,
  version: 1,
  mayDecide: false,
  mayWithdraw: false,
  ...overrides,
} as StandardException)
const design = (state: DesignStandards['state'], rows: DesignStandardRow[] = [], counts: Partial<DesignStandards['counts']> = {}, overrides: Partial<DesignStandards> = {}): DesignStandards => ({ state, reason: null, checkedAt: null, mayCheck: true, mayAsk: true, rows, counts: { breaksMust: 0, breaksShould: 0, excepted: 0, unclear: 0, keeps: 0, notApplicable: 0, unchecked: 0, ...counts }, ...overrides })
const refusal = (status: number, code: PlatformErrorCode, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code, message: 'no', details })
const noop = () => {}
const groupsOf = (html: string) => [...html.matchAll(/data-standards-group="(\w+)"/g)].map((m) => m[1])

describe('the words', () => {
  test('every level, verdict, state, group and problem has its English word', () => {
    for (const key of [LEVEL_KEYS, VERDICT_KEYS, EXCEPTION_STATE_KEYS, GROUP_KEYS, DAY_FAULT_KEYS].flatMap((keys) => Object.values(keys))) expect(en(key, { count: 1 })).not.toBe(key)
    for (const key of Object.values(FILE_PROBLEM_KEYS)) expect(en(key, { count: 201, numbers: '3' })).not.toBe(key)
  })

  test("a failed check's reason is an agent job's sentence, whatever the server sent", () => {
    for (const reason of [null, 'unknown', 'toString', 'runner_unavailable']) expect(en(failureKey(reason))).not.toBe(failureKey(reason))
  })
})

describe('days', () => {
  test('an exception lasts to today at least and two years at most, in UTC days', () => {
    expect(proposedUntil(NOW)).toBe('2027-03-10')
    expect(dayFault('2026-12-10', NOW)).toBeNull()
    expect(dayFault('2026-12-10', Date.parse('2026-12-10T23:59:59.999Z'))).toBeNull()
    expect(dayFault('2026-12-09', NOW)).toBe('past')
    expect(dayFault(latestUntil(NOW), NOW)).toBeNull()
    expect(dayFault(new Date(Date.parse(latestUntil(NOW)) + 86_400_000).toISOString().slice(0, 10), NOW)).toBe('far')
    for (const typed of ['', '2027', '2027-13-01', 'tomorrow', '01/02/2027']) expect(dayFault(typed, NOW)).toBe('missing')
  })
})

describe('what an Admin types', () => {
  test('a kind of project: trimmed, once in any case, and no more than the most', () => {
    expect(withKind(['Web app'], '  Data pipeline ')).toEqual(['Web app', 'Data pipeline'])
    for (const name of ['', '   ', 'web APP']) expect(withKind(['Web app'], name)).toBeNull()
    expect(withKind(Array.from({ length: STANDARDS_API_LIMITS.kinds }, (_, i) => `k${i}`), 'one more')).toBeNull()
  })

  test('a cost: two decimals, a comma too, within the limits', () => {
    expect([costOf('5'), costOf('2.50'), costOf(' 2,5 '), costOf('２．５')]).toEqual([5, 2.5, 2.5, 2.5])
    for (const typed of ['', 'five', '-1', '1.234', '0', '1e3', String(STANDARDS_API_LIMITS.dailyCostMax + 1)]) expect(costOf(typed)).toBeNull()
  })
})

describe('refusals', () => {
  test('each reason has its own sentence', () => {
    const say = (e: unknown) => {
      const p = standardsProblem(e)
      return en(p.key, p.values)
    }
    const sentences = [
      say(refusal(409, 'version_conflict')),
      ...['standards_off', 'empty_design', 'already_added', 'file_restricted', 'kind_in_use', 'already_requested', 'decided', 'past'].map((reason) => say(refusal(409, 'conflict', { reason }))),
      say(refusal(409, 'limit_reached', { limit: 'standards_files' })),
      say(refusal(409, 'limit_reached', { limit: 'exceptions_per_project' })),
      say(refusal(403, 'forbidden')),
    ]
    expect(new Set(sentences).size).toBe(sentences.length)
    for (const sentence of sentences) expect(sentence).not.toContain('specs.')
    expect(standardsProblem(refusal(409, 'conflict', { reason: 'decided' })).changed).toBe(true)
    expect(standardsProblem(refusal(409, 'conflict', { reason: 'past' })).changed).toBe(false)
    expect(standardsProblem(refusal(403, 'forbidden')).notAllowed).toBe(true)
  })

  test("a check that does not start: the day's limit, and what every agent job says", () => {
    expect(checkProblem(refusal(429, 'quota_exceeded', { limitKey: 'specs.standards.daily_cost' })).key).toBe('specs.standards.errors.dailyCost')
    expect(checkProblem(refusal(409, 'conflict', { reason: 'empty_design' })).key).toBe('specs.standards.errors.emptyDesign')
    const other = checkProblem(refusal(500, 'internal'))
    expect(en(other.key, other.values)).not.toBe(other.key)
  })
})

describe('the panel', () => {
  const rows = [
    row('1'),
    row('2', { rule: rule('2', { level: 'should' }), verdict: 'breaks', passage: 'Data is kept in <b>two</b> places.', why: 'The rule asks for one place.' }),
    row('3', { verdict: 'breaks', passage: 'A shared database', why: 'It is shared.', threadId: id(900) }),
    row('4', { verdict: 'unclear', doubt: 'passage_not_found' }),
    row('5', { verdict: 'breaks', passage: 'Cookies', exception: { id: id(300), until: '2027-03-31', forProject: true } }),
    row('6', { verdict: 'not_applicable' }),
    row('7', { verdict: null, checkedAt: null }),
    row('8', { verdict: 'breaks', passage: 'Polling', requested: true, outdated: true }),
  ]
  const show = (mayAsk = true, list = rows) => render(<StandardsPanelView rows={list} mayAsk={mayAsk} onAsk={noop} onPassage={() => true} onThread={noop} />)

  test('the broken rules first, musts before shoulds; a rule an exception covers is no broken one', () => {
    const groups = designGroups(rows)
    expect(groups.breaks.map((r) => r.rule.number)).toEqual(['3', '8', '2'])
    expect([groups.unclear, groups.excepted, groups.keeps, groups.notApplicable, groups.unchecked].map((g) => g.map((r) => r.rule.number))).toEqual([['4'], ['5'], ['1'], ['6'], ['7']])
    expect(groupsOf(show())).toEqual(['breaks', 'unclear', 'excepted', 'unchecked', 'keeps', 'notApplicable'])
    expect(textOf(show())).toContain('Broken (3)')
  })

  test('a broken rule shows its passage and why, as text; its comment only when it has one', () => {
    const html = show(true, [rows[1]!, rows[2]!])
    expect(html).not.toContain('<b>two</b>')
    expect(textOf(html)).toContain('Data is kept in <b>two</b> places.')
    expect(textOf(html)).toContain('The rule asks for one place.')
    expect(html.match(/data-rule-comment/g)).toHaveLength(1)
    expect(html).toContain(`aria-label="${en('specs.standards.panel.commentOf', { number: '3' })}"`)
  })

  test('asking: for a broken rule nobody asked about, more time for an excepted one, never without the right', () => {
    expect(show().match(/data-rule-ask/g)).toHaveLength(3)
    expect(textOf(show(true, [rows[4]!]))).toContain(en('specs.standards.panel.extend'))
    expect(textOf(show(true, [rows[7]!]))).toContain(en('specs.standards.panel.requested'))
    expect(show(true, [rows[7]!])).not.toContain('data-rule-ask')
    expect(show(false)).not.toContain('data-rule-ask')
  })

  test('an exception says until when and for what', () => {
    expect(textOf(show(true, [rows[4]!]))).toContain('The project may go against it until Mar 31, 2027.')
    expect(textOf(show(true, [row('5', { verdict: 'breaks', exception: { id: id(1), until: '2027-01-01', forProject: false } })]))).toContain('This design may go against it until Jan 1, 2027.')
  })
})

describe('the Approve dialog', () => {
  const show = (value: DesignStandards | null) => render(<ApproveNoticeView projectId="p" state={{ value, error: null, starting: false, problem: null }} onCheck={noop} />)

  test('nothing where designs are not checked, no rule is for the project or nothing was read', () => {
    for (const value of [null, design('off'), design('no_rules')]) expect(show(value)).toBe('')
  })

  test('how many rules it breaks, and that it is not checked since it changed', () => {
    expect(textOf(show(design('checked', [], { breaksMust: 2, breaksShould: 1 })))).toBe('This design breaks 2 rules it must keep. It breaks 1 rule it should keep.')
    expect(textOf(show(design('checked')))).toBe('This design breaks none of your standards.')
    expect(textOf(show(design('outdated', [], { breaksMust: 1 })))).toBe('This design breaks 1 rule it must keep. It was not checked against your standards since the design or a rule changed. Check now')
    expect(textOf(show(design('unchecked')))).toBe('It was not checked against your standards yet. Check now')
    // #1118: "breaks none" is said only when the agent could tell for every rule
    expect(textOf(show(design('checked', [], { unclear: 4 })))).toBe('The check found no broken rule. For 4 rules the agent could not tell: Standards, beside the text, says what is missing.')
    expect(textOf(show(design('checked', [], { unclear: 1 })))).toBe('The check found no broken rule. For 1 rule the agent could not tell: Standards, beside the text, says what is missing.')
    expect(textOf(show(design('checked', [], { breaksMust: 1, unclear: 2 })))).toBe('This design breaks 1 rule it must keep. For 2 more rules the agent could not tell: Standards, beside the text, says what is missing.')
    expect(textOf(show(design('checked', [], { keeps: 3, notApplicable: 2 })))).toBe('This design breaks none of your standards.')
    // a check that broke off says so, or pressing Check now would seem to do nothing
    expect(textOf(show(design('failed', [], {}, { reason: 'turn_failed' })))).toBe(`The last check gave no answer. ${en(failureKey('turn_failed'))} Check now`)
    expect(show(design('running'))).not.toContain('data-approve-standards-check')
    expect(show(design('unchecked', [], {}, { mayCheck: false }))).not.toContain('data-approve-standards-check')
  })
})

describe('the Standards page', () => {
  const file: Standards['files'][number] = {
    id: id(200),
    fileId: id(201),
    name: 'architecture.md',
    owner: OLIVIA,
    status: 'ready',
    problems: [{ code: 'duplicate_number', numbers: ['4', '7'], count: 2 }],
    readAt: T0,
    rules: [
      { ...rule('1'), kinds: [], ownOwner: false, broken: 2, exceptions: 1, changedAt: T0 },
      { ...rule('2', { level: 'should' }), kinds: ['Web app'], ownOwner: true, broken: 0, exceptions: 0, changedAt: T0 },
    ],
  } as never
  const standards = (overrides: Partial<Standards> = {}): Standards => ({ enabled: true, dailyCostUsd: 5, kinds: ['Web app'], version: 1, mayManage: false, files: [file], ...overrides })
  const overview = (overrides: Partial<StandardsOverview> = {}): StandardsOverview => ({ view: 'own', mostBroken: [], requests: [], ending: [], again: [], againMore: 0, spentTodayUsd: null, limitReached: false, ...overrides })
  const show = (value: Standards, seen: StandardsOverview | null = null) =>
    render(<StandardsView orgSlug="acme-dev" standards={value} overview={seen} overviewProblem={null} busy={false} onAdd={noop} onRule={noop} onOwner={noop} onRemove={noop} onDecide={noop} onWithdraw={noop} onRetryOverview={noop} />)

  test('everyone reads the rules, their level, kinds and how often they are broken; only an Owner or Admin changes them', () => {
    const member = show(standards())
    expect(textOf(member)).toContain('Every service keeps rule 1.')
    expect(textOf(member)).toContain('Broken by 2 designs')
    expect(textOf(member)).toContain('1 exception')
    expect(textOf(member)).toContain('Only for: Web app')
    expect(textOf(member)).toContain('These numbers are there more than once, and only the first of each is used: 4, 7.')
    for (const mark of ['data-standards-add', 'data-rule-change', 'data-standards-owner', 'data-standards-remove']) {
      expect(member).not.toContain(mark)
      expect(show(standards({ mayManage: true }))).toContain(mark)
    }
  })

  test('QAL: a list of the overview that is not whole says how many are left', () => {
    const some = overview({ mostBroken: [{ rule: { ...rule('1') }, designs: 2, exceptions: 0 }] as never })
    expect(show(standards(), some)).not.toContain('data-standards-more')
    const cut = show(standards(), { ...some, more: { mostBroken: 1240, requests: 0, ending: 0 } })
    expect([...cut.matchAll(/data-standards-more="(\d+)"/g)].map((m) => m[1])).toEqual(['1240'])
    expect(textOf(cut)).toContain('and 1,240 more')
  })

  test('QAL: the day\'s limit says what was spent, or that it stops nothing while nobody entered a price for the model', () => {
    const form = (isUnpriced: boolean) => textOf(render(<StandardsSettingsForm client={{} as never} orgId={id(1)} standards={standards({ mayManage: true })} spentTodayUsd={isUnpriced ? 0 : 1.2} isUnpriced={isUnpriced} onSaved={noop} onChanged={noop} />))
    expect(form(false)).toContain('$1.20')
    expect(form(false)).not.toContain(en('specs.agent.price.noStop'))
    expect(form(true)).toContain(en('specs.agent.price.noStop'))
    expect(form(true)).not.toContain('$0.00')
  })

  test('off, and without a file: each says what to do next', () => {
    expect(textOf(show(standards({ enabled: false })))).toContain(en('specs.standards.off'))
    expect(textOf(show(standards({ enabled: false, mayManage: true })))).toContain(en('specs.standards.offManage'))
    const empty = show(standards({ files: [] }))
    expect(textOf(empty)).toContain(en('specs.standards.file.empty'))
    expect(empty).toContain('href="/o/acme-dev/settings/knowledge"')
  })

  test("a rule's owner sees what waits for them; a design to look at again links to its panel", () => {
    const html = show(
      standards(),
      overview({
        requests: [exception({ mayDecide: true })],
        mostBroken: [{ rule: rule('1'), designs: 4, exceptions: 1 }],
        again: [
          { document: { id: id(700), title: 'Checkout design', kind: 'design', name: null }, project: { key: 'NEX', name: 'Nexgile' }, specSlug: 'checkout', rules: [{ id: id(101), standard: 'architecture.md', number: '1' }], running: false },
          { document: { id: id(701), title: 'Payments', kind: 'system_design', name: 'payments' }, project: { key: 'NEX', name: 'Nexgile' }, specSlug: null, rules: [], running: true },
        ],
        againMore: 3,
      }),
    )
    expect(html).toContain('data-exception-approve')
    expect(textOf(html)).toContain('Every design of the project in Nexgile')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/s/checkout/design?panel=standards"')
    expect(html).toMatch(/href="\/o\/acme-dev\/specs\/NEX\/[^"]*payments\?panel=standards"/)
    expect(textOf(html)).toContain('Rule 1')
    expect(textOf(html)).toContain('And 3 more designs.')
    // who owns no rule and manages nothing has no such lists
    expect(show(standards(), overview({ view: 'none' }))).not.toContain('data-standards-overview')
  })
})

describe("a project's Standards settings", () => {
  const value = (overrides: Partial<ProjectStandards> = {}): ProjectStandards => ({ enabled: true, allKinds: ['Web app', 'Data pipeline'], kinds: ['Web app'], mayChangeKinds: true, mayAsk: true, rules: [rule('1')], exceptions: [], ...overrides })
  const show = (v: ProjectStandards, kinds = v.kinds) => render(<ProjectStandardsView orgSlug="acme-dev" value={v} kinds={kinds} busy={false} problem={null} said="" onKind={noop} onSaveKinds={noop} onAsk={noop} onDecide={noop} onWithdraw={noop} />)

  test('kinds: changed by an Admin, read by everyone else, saved only when they differ', () => {
    expect(show(value())).toMatch(/<button[^>]*disabled=""[^>]*data-project-kinds-save/)
    expect(show(value(), ['Data pipeline'])).not.toMatch(/<button[^>]*disabled=""[^>]*data-project-kinds-save/)
    const viewer = show(value({ mayChangeKinds: false, mayAsk: false }))
    expect(viewer).not.toContain('data-project-kinds-save')
    expect(viewer).toContain('<fieldset class="flex min-w-0 flex-col gap-2" disabled=""')
    expect(viewer).not.toContain('data-exception-ask')
    expect(textOf(show(value({ allKinds: [], kinds: [] })))).toContain(en('specs.standards.project.noKinds'))
  })

  test('exceptions: the ones that wait or count, and the ones that are over folded; who decided and why', () => {
    const html = show(
      value({
        exceptions: [
          exception(),
          exception({ id: id(301), state: 'approved', decidedBy: OLIVIA, decidedAt: T0, note: 'Only for this release.', mayWithdraw: true, document: { id: id(700), title: 'Checkout design', kind: 'design', name: null, specSlug: 'checkout' } }),
          exception({ id: id(302), state: 'rejected', decidedBy: null, decidedAt: T0 }),
          exception({ id: id(303), state: 'ended', until: '2026-12-01', decidedBy: OLIVIA, decidedAt: T0 }),
        ],
      }),
    )
    const words = textOf(html)
    expect(words).toContain('Waits for Olivia Owner.')
    expect(words).toContain('Approved by Olivia Owner.')
    expect(words).toContain('Only for this release.')
    // the design an exception is for is a press away, for the one who decides about it too
    expect(html).toMatch(/<a[^>]*href="\/o\/acme-dev\/specs\/NEX\/s\/checkout\/design\?panel=standards"[^>]*>Checkout design</)
    expect(html).toContain('data-exceptions-over="2"')
    expect(words).toContain('Ended on Dec 1, 2026')
    expect(html.match(/data-exception-withdraw/g)).toHaveLength(1)
    expect(html).not.toContain('data-exception-approve')
  })

  test('off: says so and links to the Standards page', () => {
    const html = show(value({ enabled: false }))
    expect(textOf(html)).toContain(en('specs.standards.project.off'))
    expect(html).toContain('href="/o/acme-dev/specs/standards"')
  })
})

describe('the store of a design', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
  type Answer = DesignStandards | Error
  const clientOf = (answers: Record<string, Answer[]>) => {
    const calls: string[] = []
    return {
      calls,
      call: (async (name: string) => {
        calls.push(name)
        const next = answers[name]!.length > 1 ? answers[name]!.shift()! : answers[name]![0]!
        if (next instanceof Error) throw next
        return next
      }) as never,
    }
  }
  const params = { orgId: id(1), documentId: id(2) }

  test('reads once however many look, and reads on while a check runs and somebody looks', async () => {
    const client = clientOf({ 'specs.standards.design': [design('running'), design('running'), design('checked')] })
    const store = new DesignStandardsStore(client, params, 1)
    const stops = [store.subscribe(noop), store.subscribe(noop)]
    await tick()
    await tick()
    expect(store.snapshot().value?.state).toBe('checked')
    expect(client.calls).toHaveLength(3)
    for (const stop of stops) stop()
  })

  test('somebody who comes back to it sees what was decided meanwhile', async () => {
    const client = clientOf({ 'specs.standards.design': [design('checked')] })
    const store = new DesignStandardsStore(client, params, 1, 60_000)
    store.subscribe(noop)()
    await tick()
    store.subscribe(noop)()
    expect(client.calls).toHaveLength(1)
    // a minute goes by, on a busy computer too
    setSystemTime(Date.now() + 60_000)
    store.subscribe(noop)()
    setSystemTime()
    expect(client.calls).toHaveLength(2)
  })

  test('a watcher alone does not keep the reads going', async () => {
    const client = clientOf({ 'specs.standards.design': [design('running')] })
    const store = new DesignStandardsStore(client, params, 1)
    let heard = 0
    store.watch(() => heard++)
    await tick()
    await tick()
    expect([client.calls.length, heard]).toEqual([1, 1])
  })

  test('a lost connection keeps what is shown; a design the person lost does not', async () => {
    const client = clientOf({ 'specs.standards.design': [design('checked'), refusal(500, 'internal'), refusal(404, 'not_found')] })
    const store = new DesignStandardsStore(client, params, 1)
    store.start()
    await tick()
    await store.load()
    expect(store.snapshot().value?.state).toBe('checked')
    await store.load()
    expect(store.snapshot().value).toBeNull()
  })

  test('Check now: once at a time, and a refusal is said', async () => {
    const client = clientOf({ 'specs.standards.design': [design('unchecked')], 'specs.standards.check': [design('running'), refusal(429, 'quota_exceeded', { limitKey: 'specs.standards.daily_cost' })] })
    const store = new DesignStandardsStore(client, params, 1_000_000)
    store.start()
    await tick()
    await Promise.all([store.check(), store.check()])
    expect(client.calls.filter((c) => c === 'specs.standards.check')).toHaveLength(1)
    expect(store.snapshot().value?.state).toBe('running')
    await store.check()
    expect(store.snapshot().problem?.key).toBe('specs.standards.errors.dailyCost')
    expect(store.snapshot().starting).toBe(false)
  })
})

describe('the tab', () => {
  test('shows for a design only, once its read said that the organisation checks it and a rule is for it', async () => {
    resetDesignStandards()
    let answer = design('checked')
    const client = { call: (async () => answer) as never } as never
    let asked = 0
    const shown = (kind: string, documentId: string, shared = false) => panelShown({ orgId: id(1), projectId: id(501), documentId, kind: kind as never, shared }, client, () => asked++)
    expect(shown('requirements', id(20))).toBe(false)
    expect(shown('design', id(21))).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(asked).toBe(1)
    expect(shown('design', id(21))).toBe(true)
    // a design only shared with the person: its project's answers are not theirs
    expect(shown('design', id(21), true)).toBe(false)
    answer = design('off')
    expect(shown('system_design', id(22))).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect([shown('system_design', id(22)), asked]).toEqual([false, 1])
    resetDesignStandards()
  })

  test('the states without a tab, and the address that asks for it', () => {
    expect([null, design('off'), design('no_rules')].map(standardsShown)).toEqual([false, false, false])
    for (const state of ['unchecked', 'running', 'checked', 'outdated', 'failed'] as const) expect(standardsShown(design(state))).toBe(true)
    expect([asksForPanel('?panel=standards'), asksForPanel('?panel=comments'), asksForPanel('')]).toEqual([true, false, false])
  })
})

describe('the AI provider refuses', () => {
  const shown = (value: DesignStandards) => renderRefused(<ApproveNoticeView projectId={REFUSED_PROJECT} state={{ value, error: null, starting: false, problem: null }} onCheck={noop} />)
  test('a check that broke off says why to an owner, before they press Check now again', async () => {
    expect(refusals(await shown(design('failed', [], {}, { reason: 'turn_failed', checkedAt: minutesAgo(2) })))).toBe(1)
    expect(refusals(await shown(design('failed', [], {}, { reason: 'cost_limit', checkedAt: minutesAgo(2) })))).toBe(0)
    expect(refusals(await shown(design('running', [], {}, { reason: 'turn_failed', checkedAt: minutesAgo(2) })))).toBe(0)
  })
})

describe('the kinds of project while two Admins change them', () => {
  test('what a colleague saves stays, without what this person took out and with what they put in', () => {
    expect(kindsWith(['Web app', 'Report', 'Library'], { out: ['Report'], put: ['Data pipeline'] })).toEqual(['Web app', 'Library', 'Data pipeline'])
    // the colleague removed the same one, or added the same one in other letters: once is enough
    expect(kindsWith(['Web app'], { out: ['Report'], put: ['WEB APP'] })).toEqual(['Web app'])
    expect(kindsWith([], { out: [], put: [] })).toEqual([])
  })

  test('when the colleague filled the list, one more finds no place', () => {
    const full = Array.from({ length: STANDARDS_API_LIMITS.kinds }, (_, n) => `Kind ${n}`)
    expect(kindsWith(full, { out: [], put: ['One more'] })).toEqual(full)
    expect(kindsWith(full, { out: ['Kind 0'], put: ['One more'] })).toEqual([...full.slice(1), 'One more'])
  })
})
