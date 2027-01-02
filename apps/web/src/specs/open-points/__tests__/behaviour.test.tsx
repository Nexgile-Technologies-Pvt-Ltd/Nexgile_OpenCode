/**
 * RUL-4 in the web app, without a browser: the page of a rule that looks wrong for each role and state (the rule with its
 * lines of code beside what speaks against it, what a fix waits for and who may do the next step), the list with its
 * filter for the answer, what the form sends, and each refusal's sentence.
 * The dialogs and the presses are checked in a browser (`e2e/specs/specs-rule-decisions.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { CreateOpenPointBody, OPEN_POINT_LIMITS, OpenPoint, RULE_FIX_STAGES, RULE_VERDICTS, type CodeToday, type OpenPointBug, type OpenPointRule, type RuleFixStage } from '@nexgile/platform-client'
import { ALLOWED, en, render, textOf } from '../../__tests__/fixtures'
import { CHANGED, CODE } from '../../sources/__tests__/fixtures'
import { checkPoint, isSound, pointAboutRule, pointBody, pointFiltersOf, pointFiltersSearch, pointListQuery, NO_FILTERS, pointProblem, pointRights, sideLimits, statesOf, VERDICT_KEYS, withKind, withVerdict, type PointFilters } from '../model'
import { PointView, type PointViewProps } from '../OpenPointPage'
import { PointFiltersBar, PointRow, PointsSection } from '../OpenPointsPage'
import { TodayRule } from '../rule-dialogs'
import { CODE_SHOWN, FixState, type FixStateProps } from '../RuleOfPoint'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = id(1)
const NOW = new Date(2026, 11, 22, 12).getTime()
const T0 = '2026-12-20T10:00:00.000Z'
const AT = { orgId: id(9), orgSlug: 'acme-dev', projectKey: 'NEX' }
const TODAY = 'Amounts are rounded down.'
const RIGHT = 'Amounts are rounded up.'
const noop = () => {}

const rule = (over: Partial<OpenPointRule> = {}): OpenPointRule => ({ id: id(60), ref: 'REQ-PRC-001', text: TODAY, now: TODAY, document: { id: id(61), kind: 'feature', name: 'prices', title: 'Prices', specSlug: null, specTitle: null }, evidence: [CODE], changed: false, ...over })
const bug = (over: Partial<OpenPointBug> = {}): OpenPointBug => ({ id: id(70), number: 31, key: 'BUG-31', title: `REQ-PRC-001 should be: ${RIGHT}`, status: 'unresolved', workItems: [], ...over })
const point = (over: Partial<OpenPoint> = {}): OpenPoint =>
  OpenPoint.parse({
    id: id(30), projectId: id(3), number: 12, key: 'OP-12', kind: 'behaviour', state: 'open', title: 'Up or down?', note: null, assumed: null, howToCheck: null, ifWrong: null, rule: rule(), verdict: null, fix: null, reliedOnBy: null, code: [], test: null, ownerId: null, ownerName: null, dueOn: null, decision: null,
    sides: [{ id: id(20), kind: 'knowledge', readable: true, says: RIGHT, name: 'Rounding policy.md', fileId: id(21), fileVersion: 1, fileCurrentVersion: 1, fileState: 'here', passageRemovedAt: null, refId: null, url: null, headingPath: null, document: null, date: null }],
    links: [], source: 'person', createdBy: ME, createdByName: 'Mia Member', createdAt: T0, updatedAt: T0, ...over,
  })
const decided = (text: string) => ({ sideId: null, decision: text, reason: 'The law asks for it.', by: id(2), byName: 'Eddie Editor', at: T0 })
const kept = (over: Partial<OpenPoint> = {}) => point({ state: 'decided', verdict: 'keep', decision: decided(TODAY), ...over })
const fixed = (stage: RuleFixStage, of: OpenPointBug | null = bug()) => point({ state: 'decided', verdict: 'fix', decision: decided(RIGHT), fix: { stage, bug: of } })

const [editor, commenter, viewer] = [pointRights(ALLOWED.editor), pointRights(ALLOWED.commenter), pointRights(ALLOWED.viewer)]
const show = (p: OpenPoint, props: Partial<PointViewProps> = {}) =>
  render(<PointView at={AT} detail={{ point: p, history: [], log: null, tests: [], oldDifference: null }} me={ME} rights={editor} members={[]} now={NOW} busy={false} problem={null} commentProblem={null} said="" agentOn onAccept={noop} onLog={noop} onAskAgent={noop} onOpen={noop} onChange={noop} onUnlink={noop} onComment={async () => true} {...props} />)
const fix = (p: OpenPoint, props: Partial<FixStateProps> = {}) => render(<FixState point={p} at={AT} busy={false} onFileBug={noop} onPromote={noop} onWording={noop} {...props} />)
const actions = (markup: string) => [...markup.matchAll(/data-point-action="([a-z-]+)"/g)].map((m) => m[1])

describe('the page of a rule that looks wrong', () => {
  test('what the product does today with its lines of code, and what speaks against it', () => {
    const markup = show(point())
    const text = textOf(markup)
    for (const words of ['What the product does today', `REQ-PRC-001 ${TODAY}`, 'A rule of Prices', 'src/billing/refund.ts', 'const LIMIT = 14', 'What speaks against it', RIGHT, 'Rule that looks wrong']) expect(text).toContain(words)
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/features/prices"')
    // the sides are what speaks against it; the rule is none of them
    expect(markup).toContain('data-point-sides="1"')
    // lines that a push changed stand beside those of now; nobody says here that they still hold
    const pushed = show(point({ rule: rule({ evidence: [{ ...CODE, ...CHANGED }] }) }))
    expect(textOf(pushed)).toContain('const LIMIT = 30')
    expect(pushed).not.toContain('data-source-still-right')
  })

  test('OLD-4: what an old handbook says otherwise is decided in the words of its list, proposed or accepted; who only reads sees no button', () => {
    const comparisonHref = '/o/acme-dev/specs/NEX/old-specs/1?show=differs'
    const pair = ['code', 'handbook', 'expert']
    const answers = (markup: string) => actions(markup).filter((a) => !['edit', 'people', 'link'].includes(a!))
    for (const kind of ['behaviour', 'contradiction'] as const) {
      const proposed = show(point({ kind, state: 'proposed', source: 'agent' }), { comparisonHref })
      expect(answers(proposed)).toEqual([...pair, 'dismiss'])
      expect(textOf(proposed)).toContain('An old handbook says something else. Say which of the two is right')
      for (const words of ['The code is right', 'The handbook is right', 'Ask the expert']) expect(textOf(proposed)).toContain(words)
      expect(textOf(proposed)).not.toContain('Accept')
      expect(proposed).toContain(`href="${comparisonHref}"`)
    }
    // accepted before: the same two answers; that nobody knows it yet can still be said of a rule
    expect(answers(show(point(), { comparisonHref }))).toEqual([...pair, 'unknown', 'dismiss'])
    expect(answers(show(point({ kind: 'contradiction' }), { comparisonHref }))).toEqual([...pair, 'dismiss'])
    for (const rights of [viewer, commenter]) {
      const markup = show(point({ state: 'proposed', source: 'agent' }), { comparisonHref, rights })
      expect(actions(markup).filter((a) => pair.includes(a!))).toEqual([])
      expect(markup).not.toContain('data-point-old-difference')
    }
    // decided: nothing of it is left
    expect(actions(show(kept(), { comparisonHref })).filter((a) => pair.includes(a!))).toEqual([])
  })

  test('DBR-7: a test that expects something else is one of the sides: its lines as text, and a link to them', () => {
    const side = { ...point().sides[0]!, kind: 'code' as const, name: 'src/price/round.test.ts:4-6', fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, url: 'https://github.com/octo-org/shop/blob/c0ffee/src/price/round.test.ts#L4-L6', says: 'expect(round(1.5)).toBe(2) // <img src=x onerror=alert(1)>' }
    const markup = show(point({ sides: [side] }))
    expect(markup).toContain('data-side-kind="code"')
    for (const words of ['A test', 'src/price/round.test.ts:4-6', 'expect(round(1.5)).toBe(2)']) expect(textOf(markup)).toContain(words)
    expect(markup).toContain('href="https://github.com/octo-org/shop/blob/c0ffee/src/price/round.test.ts#L4-L6"')
    expect(markup).not.toContain('<img src=x')
    // other lines of code are code, and a repository that has no page for them gives no link
    const other = show(point({ sides: [{ ...side, name: 'src/price/round.ts:4', url: null }] }))
    expect(textOf(other)).not.toContain('A test')
    expect(other).not.toContain('round.test.ts')
  })

  test('other words since, a rule that is gone, no lines of code, and more of them than fit', () => {
    expect(textOf(show(point({ rule: rule({ now: 'Amounts are cut.' }) })))).toContain('The rule has other words now: Amounts are cut.')
    const gone = show(point({ rule: rule({ id: null, now: null, document: null, evidence: [] }) }))
    expect(textOf(gone)).toContain('This rule is no longer in the text of its document.')
    expect(textOf(gone)).toContain('No lines of code are named for this rule.')
    // a guest reads that there are some
    const hidden = textOf(show(point({ rule: rule({ evidence: [] }), hidesCode: true }), { isGuest: true }))
    expect(hidden).toContain('It has a place in the code. The code is for members only.')
    expect(hidden).not.toContain('No lines of code are named')
    // nothing to decide about it any more
    expect(actions(gone)).toEqual(['dismiss', 'edit', 'link'])
    const many = show(point({ rule: rule({ evidence: Array.from({ length: OPEN_POINT_LIMITS.ruleEvidence }, (_, i) => ({ ...CODE, lineFrom: i + 1 })) }) }))
    expect(many.match(/data-source-code="named"/g)).toHaveLength(CODE_SHOWN)
    expect(textOf(many)).toContain(`Show ${OPEN_POINT_LIMITS.ruleEvidence - CODE_SHOWN} more places in the code`)
  })

  test('each answer stands beside what it does, and none of them stands out', () => {
    const does = (markup: string) => Object.fromEntries([...markup.matchAll(/<p id="([^"]+)"[^>]*data-point-does="([a-z]+)">([^<]*)</g)].map((m) => {
      // read out with its button
      expect(markup).toMatch(new RegExp(`<button[^>]*aria-describedby="${m[1]}"[^>]*data-point-action="${m[2]}"`))
      return [m[2], m[3]]
    }))
    const ofRule = show(point())
    expect(does(ofRule)).toEqual({
      keep: 'The product stays as it is, and so does the document. The reason stands beside the rule, so that nobody takes it for a mistake again.',
      fix: 'A bug is filed with this rule, its lines of code and what is right. The document keeps saying what the product does today, until the code has changed.',
      unknown: 'The point stays open. Name who finds out, and until when.',
    })
    const looks = [...ofRule.matchAll(/<button[^>]*class="([^"]*)"[^>]*data-point-action="(?:keep|fix|unknown)"/g)].map((m) => m[1])
    expect([looks.length, new Set(looks).size]).toEqual([3, 1])
    // a bug that is open is told, and without bugs none is promised
    expect(does(show(point({ fix: { stage: 'bug', bug: bug() } }))).fix).toStartWith('BUG-31 is told what is right.')
    expect(does(show(point(), { bugsOn: false })).fix).toStartWith('Bugs are turned off right now, so none is filed.')
    // one difference is not "each"
    const old = does(show(point({ state: 'proposed', source: 'agent' }), { comparisonHref: '/o/acme-dev/specs/NEX/old-specs/1' }))
    expect(Object.keys(old)).toEqual(['code', 'handbook', 'expert'])
    expect(old.handbook).toBe('A bug is filed: the code should do what the handbook says. The rule in the document stays until the code is changed.')
    expect(old.code).toStartWith('The rule stays as it is.')
    // who may not decide, and what is decided, has no choices
    for (const none of [show(point(), { rights: viewer }), show(kept()), show(point({ kind: 'contradiction' }))]) expect(none).not.toContain('data-point-choices')
  })

  describe('QAL-2: the code does something else today', () => {
    const today = (over: Partial<CodeToday> = {}): CodeToday => ({ why: 'code_is_wrong', does: 'more than 45 days late', right: null, differences: [3], openPoint: null, at: T0, work: [{ key: 'NEX-4', title: 'Lapse after 60 days' }], ...over })
    const isSaid = (markup: string) => textOf(markup).includes('What the product does today')
    const other = (codeToday: CodeToday[], over: Partial<OpenPoint> = {}) => point({ rule: rule({ codeToday }), ...over })

    test('the page says what the rule says, and why it is not what the product does, with the ways to the difference, the point and the work', () => {
      const markup = show(other([today({ openPoint: 9, work: [{ key: 'NEX-4', title: 'Lapse after 60 days' }, { key: 'BUG-2', title: 'Too early', isBug: true }] })]))
      const text = textOf(markup)
      expect(isSaid(markup)).toBe(false)
      for (const words of ['What the rule says', 'The code does something else today: “more than 45 days late”. A person decided that the code is wrong (difference 3 on the page “Code and documents”, OP-9). It is to be changed with NEX-4 and BUG-2.']) expect(text).toContain(words)
      for (const href of ['/differences/3', '/open-points/OP-9', '/items/NEX-4', '/tests/bugs/2']) expect(markup).toMatch(new RegExp(`href="/o/acme-dev/specs/NEX[^"]*${href}"`))
      expect(text).toContain('src/billing/refund.ts')
    })

    test('nobody decided it, new words wait, or only the lines were changed: none is what the product does today', () => {
      for (const [codeToday, words] of [
        [today({ why: 'undecided', work: [] }), 'Nobody has decided yet which of the two is right'],
        [today({ why: 'new_words', does: 'Amounts are cut.', differences: [], work: [] }), 'Nobody has accepted the new words yet: “Amounts are cut.”'],
        [today({ why: 'changed', does: null, differences: [], work: [] }), 'Its lines of code were changed on'],
      ] as const) {
        const markup = show(other([codeToday]))
        expect(isSaid(markup)).toBe(false)
        expect(textOf(markup)).toContain(words)
      }
    })

    test('a rule that says what the code does and was called wrong is what the product does today; what was decided at this point is not said twice', () => {
      const own = today({ does: null, right: RIGHT, differences: [], openPoint: 12, work: [{ key: 'BUG-31', title: 'x', isBug: true }] })
      const markup = show({ ...fixed('bug'), rule: rule({ codeToday: [own] }) })
      expect(isSaid(markup)).toBe(true)
      expect(markup).not.toContain('data-code-today=')
      // found by a check of the code as well: that is said, without a way to the page one is on
      const both = show({ ...fixed('bug'), rule: rule({ codeToday: [{ ...own, differences: [3] }] }) })
      expect(both).toContain('data-code-today-difference="3"')
      expect(both).not.toContain('data-code-today-point')
    })

    test('the two answers do not say that the product does what the rule says', () => {
      const text = textOf(show(other([today()])))
      expect(text).toContain('The two may go on saying different things: if the rule is right, choose “Fix the code”.')
      expect(text).toContain('The code may do something else today than this rule says. A bug is filed')
      expect(text).not.toContain('The document keeps saying what the product does today')
      expect(textOf(show(other([today()], { fix: { stage: 'bug', bug: bug() } })))).toContain('BUG-31 is told what is right. If the rule is right, the document stays as it is.')
      expect(textOf(show(other([today()]), { bugsOn: false }))).toContain('Bugs are turned off right now')
    })

    test('the row of the list says it too, once', () => {
      const row = render(<ul><PointRow point={other([today()])} at={AT} now={NOW} /></ul>)
      expect(isSaid(row)).toBe(false)
      expect(textOf(row)).toContain('The code does something else today: “more than 45 days late”.')
      expect(row.match(/data-point-code-today=/g)).toHaveLength(1)
      const plain = render(<ul><PointRow point={point()} at={AT} now={NOW} /></ul>)
      expect(isSaid(plain)).toBe(true)
      expect(plain).not.toContain('data-point-code-today')
    })

    test('in the windows of the answers the same, without ways that lose what somebody typed', () => {
      const markup = render(<TodayRule point={other([today()])} />)
      expect(isSaid(markup)).toBe(false)
      for (const words of ['What the rule says', 'more than 45 days late']) expect(textOf(markup)).toContain(words)
      expect(markup).not.toContain('<a ')
      expect(isSaid(render(<TodayRule point={point()} />))).toBe(true)
    })
  })

  test('who decides: an editor; a commenter, a viewer and everybody while it is turned off do not', () => {
    expect(actions(show(point()))).toEqual(['keep', 'fix', 'unknown', 'dismiss', 'edit', 'link'])
    // it is answered at once: to keep it in the list answers nothing (QAL-1)
    expect(actions(show(point({ state: 'proposed', source: 'agent' })))).toEqual(['keep', 'fix', 'unknown', 'accept', 'dismiss', 'edit', 'link'])
    expect(actions(show(point({ createdBy: id(2) }), { rights: commenter }))).toEqual(['link'])
    expect(actions(show(point(), { rights: viewer }))).toEqual([])
    expect(actions(show(point(), { rulesOn: false }))).toEqual(['dismiss', 'edit', 'link'])
  })

  test('nobody knows yet: it stays open and can be decided', () => {
    const markup = show(point({ verdict: 'unknown', ownerId: id(2), ownerName: 'Eddie Editor', dueOn: '2026-12-24' }))
    expect(textOf(markup)).toContain('Nobody can say yet whether this rule is wrong.')
    expect(actions(markup)).toContain('keep')
  })

  test('kept: the reason, who and when; the rule and its code of another day say so; the agent is not asked to change documents', () => {
    const markup = show(kept())
    for (const words of ['Kept: the rule stays as it is', TODAY, 'Why: The law asks for it.', 'Eddie Editor']) expect(textOf(markup)).toContain(words)
    expect(markup).not.toContain('data-point-rule-changed')
    // who relies on it may be said later (IMP-7), only while oddities are on
    expect(actions(markup)).toEqual(['reopen', 'edit', 'log', 'link'])
    expect(actions(show(kept(), { odditiesOn: false }))).toEqual(['reopen', 'log', 'link'])
    expect(textOf(show(kept({ rule: rule({ changed: true }) })))).toContain('The rule or its code has changed since this was decided.')
  })

  test('to be fixed: what is right stands under its own heading, never as what the product does today', () => {
    const markup = show(fixed('bug'), { fixing: fix(fixed('bug')) as never })
    const [before, after] = textOf(markup).split('What the product does today')
    expect(before).toContain(`The code is wrong: this is right ${RIGHT}`)
    expect(after!.split('What speaks against it')[0]).not.toContain(RIGHT)
    // changed code is what was asked for
    expect(show({ ...fixed('wording'), rule: rule({ changed: true }) })).not.toContain('data-point-rule-changed')
  })
})

describe('what a fix waits for', () => {
  test('each stage has its sentence and its next step', () => {
    const steps: Record<RuleFixStage, string[]> = { no_bug: ['file-bug'], bug: ['promote'], declined: [], code: [], wording: ['wording'], suggested: [], done: [] }
    const said = RULE_FIX_STAGES.map((stage) => {
      const p = fixed(stage, stage === 'no_bug' ? null : bug({ status: stage === 'bug' ? 'unresolved' : stage === 'declined' ? 'declined' : 'resolved' }))
      expect(actions(fix(p))).toEqual(steps[stage])
      expect(actions(fix(p, { onFileBug: null, onPromote: null, onWording: null }))).toEqual([])
      return textOf(fix(p))
    })
    expect(new Set(said).size).toBe(RULE_FIX_STAGES.length)
    for (const s of said) expect(s).not.toContain('specs.openPoints')
  })

  test('a rule with other words than its lines of code were named for: nothing calls it what the product does today, and right already it needs no new ones', () => {
    const ahead = rule({ text: RIGHT, now: RIGHT, evidence: [{ ...CODE, earlier: true }] })
    const text = textOf(show(point({ rule: ahead })))
    expect(text).toContain('What the rule says')
    expect(text).not.toContain('What the product does today')
    // one piece that was named for the words of now, and it is what the product does
    expect(textOf(show(point({ rule: rule({ evidence: [CODE, { ...CODE, earlier: true }] }) })))).toContain('What the product does today')
    const says = (stage: RuleFixStage) => textOf(fix({ ...fixed(stage), rule: ahead }))
    expect(says('bug')).toContain('The rule says already what is right, so it needs no new words.')
    expect(says('code')).toContain('It is done once a push changes them.')
    expect(says('done')).toContain('The rule says what is right.')
    expect(says('declined')).toContain('The bug was declined')
  })

  test('the bug leads to its page, a planned one to its work items; the new words lead to the document', () => {
    const planned = fix(fixed('bug', bug({ status: 'planned', workItems: [{ id: id(80), key: 'NEX-7' }] })))
    expect(planned).toContain('href="/o/acme-dev/specs/NEX/tests/bugs/31"')
    expect(planned).toContain('NEX-7')
    expect(actions(planned)).toEqual([])
    expect(fix(fixed('suggested', bug({ status: 'resolved' })))).toContain('href="/o/acme-dev/specs/NEX/features/prices"')
    expect(fix(kept())).toBe('')
  })
})

describe('the list', () => {
  const section = (p: OpenPoint) => render(<PointsSection list={{ status: 'ready', items: [p], nextCursor: null, counts: { open: 1, proposed: 0, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 }, loadingMore: false, moreError: null }} filters={NO_FILTERS} at={AT} now={NOW} mayAdd onMore={noop} onRetry={noop} />)

  test('a row says what the product does, and once decided the answer: the reason it stays, or the bug and what is right', () => {
    expect(textOf(section(point()))).toContain(`What the product does today REQ-PRC-001 ${TODAY}`)
    const stays = textOf(section(kept()))
    expect(stays).toContain('It stays as it is Why: The law asks for it.')
    expect(stays).not.toContain('Decision:')
    const wrong = textOf(section(fixed('bug')))
    expect(wrong).toContain('The code is to be fixed BUG-31')
    expect(wrong).toContain(`What is right: ${RIGHT}`)
  })

  test('the answer is a filter of this kind only, lives in the address, and brings its state along', () => {
    for (const v of RULE_VERDICTS) expect(en(VERDICT_KEYS[v])).not.toBe(VERDICT_KEYS[v])
    const rules: PointFilters = { ...NO_FILTERS, kind: 'behaviour' }
    const stays = withVerdict(rules, 'keep')
    expect(stays).toEqual({ ...rules, verdict: 'keep', state: 'decided' })
    expect(pointFiltersOf(pointFiltersSearch(stays))).toEqual(stays)
    expect(pointListQuery(stays)).toEqual({ state: 'decided', limit: 25, kind: 'behaviour', verdict: 'keep' })
    expect([withVerdict(stays, 'unknown').state, withVerdict({ ...rules, state: 'all' }, 'fix').state, withVerdict(stays, null).state]).toEqual(['open', 'all', 'decided'])
    expect(withKind(stays, 'assumption')).toEqual({ ...NO_FILTERS, kind: 'assumption' })
    expect(withKind(stays, null)).toEqual({ ...NO_FILTERS, state: 'decided' })
    expect(pointFiltersOf('?kind=contradiction&verdict=keep').verdict).toBeNull()
    expect(pointFiltersOf('?kind=behaviour&verdict=x').verdict).toBeNull()
    expect(statesOf('behaviour')).toEqual(['open', 'proposed', 'decided', 'dismissed', 'all'])
    const bar = (filters: PointFilters) => render(<PointFiltersBar at={AT} filters={filters} counts={null} members={[]} specs={[]} me={ME} onFilters={noop} />)
    expect(bar(stays)).toContain('data-point-filter-verdict')
    expect(bar(NO_FILTERS)).not.toContain('data-point-filter-verdict')
  })
})

describe('asking whether a rule is wrong', () => {
  test('one side is enough, five are the most, and what is sent is what the service takes', () => {
    const start = pointAboutRule(id(60), `Is this rule wrong? ${'x'.repeat(400)}`)
    expect(Array.from(start.title)).toHaveLength(OPEN_POINT_LIMITS.titleChars)
    expect([start.sides.length, sideLimits('behaviour'), sideLimits('contradiction')]).toEqual([1, { min: 1, max: 5 }, { min: 2, max: 6 }])
    expect(Object.keys(checkPoint(start, NOW).sides)).toEqual(['0'])
    const values = { ...start, title: 'Up or down?', sides: [{ ...start.sides[0]!, target: { ...start.sides[0]!.target, statement: RIGHT } }] }
    expect(isSound(checkPoint(values, NOW))).toBe(true)
    const body = pointBody(values)
    expect(body).toEqual({ kind: 'behaviour', ruleId: id(60), title: 'Up or down?', sides: [{ target: { kind: 'statement', statement: RIGHT } }] })
    expect(CreateOpenPointBody.safeParse(body).success).toBe(true)
  })

  test('each refusal has its sentence, and a page that is out of date is read again', () => {
    const refusal = (code: string, status: number, details: Record<string, unknown> = {}) => Object.assign(new Error(code), { name: 'ApiRequestError', code, status, details })
    const said = ['reworded', 'not_in_text', 'bug_open', 'code_unchanged', 'overlap', 'has_criteria'].map((reason) => pointProblem(refusal('conflict', 409, { reason })))
    expect(new Set(said.map((p) => en(p.key))).size).toBe(6)
    for (const p of said) expect([p.stale, en(p.key)]).toEqual([true, expect.not.stringMatching(/^specs\./)])
    expect(en(pointProblem(refusal('feature_disabled', 403, { flag: 'specs.rule_decisions' })).key)).toBe('Decisions about rules are turned off right now.')
    expect(en(pointProblem(refusal('feature_disabled', 403, { flag: 'specs.tests' })).key)).toBe('Bugs are turned off right now.')
  })
})
