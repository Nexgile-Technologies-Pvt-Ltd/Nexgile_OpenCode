/**
 * RUL-8 in the web app: which system a run tests (its fields, what a create and an edit send, the list's filter and
 * marks), the rules on a case's page (the limit, other words since, a rule that is gone, by right), a script's file
 * (every reason of the API has a sentence), the guard of **Run with agent** (the confirmation, production by name and by
 * address), what the tests say beside a rule, and the evidence on the page of its open point.
 */
import { describe, expect, test } from 'bun:test'
import {
  TEST_RESULT_ROW_FAULTS,
  TEST_RESULTS_FILE_FAULTS,
  TEST_SYSTEMS,
  type FeatureRuleTests,
  type OpenPointTest,
  type TestCaseExecution,
  type TestEnvironment,
  type TestRule,
  type TestRuleLink,
} from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { RuleTestsState, testedCounts } from '../../feature-rules/RuleTests'
import { TestsOfPoint } from '../../open-points/TestsOfPoint'
import { agentRunSentence, checkAgentRun, closedEnvironmentKey, productionOf, startAgentRunBody, type AgentRunValues } from '../agent-run'
import { CaseRulesView, type CaseRulesViewProps } from '../CaseRules'
import { CaseRunsView } from '../CaseRuns'
import { draftFeatureActionShown } from '../draft-with-agent'
import { rebaseRunValues, runChanges, type EditRunValues } from '../EditTestRunDialog'
import { filtersOf, filtersSearch, hasFilters, historyLine, listQuery, NO_FILTERS } from '../model'
import { checkRun, createRunBody, emptyRun } from '../NewTestRunDialog'
import { SystemFields, SystemTag, systemWords } from '../run-system'
import { numbersOf, rulesProblem } from '../rules-model'
import { NO_RUN_FILTERS, hasRunFilters, runFiltersOf, runFiltersSearch, runListQuery } from '../runs-model'
import { ImportedResults, importProblem, ROW_KEYS } from '../ScriptRunDialog'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const noop = () => {}
const PLACE = { orgSlug: 'acme-dev', projectKey: 'NEX' }
const day = (iso: string) => iso.slice(0, 10)
const AT = '2026-12-23T10:00:00.000Z'

describe('which system a run tests', () => {
  test('a create sends it once someone said it, a name with another system only', () => {
    const v = { ...emptyRun(), name: 'Old shop' }
    expect(createRunBody(v)).not.toHaveProperty('system')
    expect(createRunBody({ ...v, system: 'old', systemName: 'typed before' })).toMatchObject({ system: 'old' })
    expect(createRunBody({ ...v, system: 'old', systemName: 'typed before' })).not.toHaveProperty('systemName')
    expect(createRunBody({ ...v, system: 'other', systemName: ' Pilot ' })).toMatchObject({ system: 'other', systemName: 'Pilot' })
    // another system needs its name
    expect(checkRun({ ...v, system: 'other', systemName: '  ' }).map((f) => f.field)).toEqual(['systemName'])
    expect(checkRun({ ...v, system: 'other', systemName: 'Pilot' })).toEqual([])
    expect(checkRun({ ...v, system: 'other', systemName: 'x'.repeat(101) }).map((f) => f.field)).toEqual(['systemName'])
  })

  test('an edit sends it when it changed, and a 409 keeps the choice of the person who made one', () => {
    const run = { name: 'Old shop', environment: '', system: null, systemName: null, owner: null }
    const v: EditRunValues = { name: 'Old shop', environment: '', system: '', systemName: '', ownerId: '', cases: new Map(), tester: '' }
    expect(runChanges(run, v)).toEqual({})
    expect(runChanges(run, { ...v, system: 'old' })).toEqual({ system: 'old' })
    const other = { ...run, system: 'other' as const, systemName: 'Pilot' }
    expect(runChanges(other, { ...v, system: 'other', systemName: 'Pilot ' })).toEqual({})
    expect(runChanges(other, { ...v, system: 'other', systemName: 'Pilot 2' })).toEqual({ system: 'other', systemName: 'Pilot 2' })
    expect(rebaseRunValues(run, other, v)).toMatchObject({ system: 'other', systemName: 'Pilot' })
    expect(rebaseRunValues(run, other, { ...v, system: 'old' })).toMatchObject({ system: 'old' })
  })

  test('the fields offer "not said" while the run has none, and a name for another system', () => {
    const fields = (saved: 'old' | null, system: 'old' | 'other' | '' = '') => render(<SystemFields values={{ system, systemName: '' }} saved={saved} faults={system === 'other' ? [{ field: 'systemName', key: 'specs.tests.errors.required' }] : []} busy={false} onChange={noop} />)
    expect(textOf(fields(null))).toContain(en('specs.tests.system.unset'))
    expect(textOf(fields('old', 'old'))).not.toContain(en('specs.tests.system.unset'))
    expect(fields(null)).not.toContain('data-run-system-name')
    const named = fields(null, 'other')
    expect(named).toContain('data-run-system-name')
    expect(named).toContain('aria-invalid="true"')
    expect(textOf(named)).toContain(en('specs.tests.errors.required'))
  })

  test('the filter lives in the address; an unknown system is left out', () => {
    for (const system of TEST_SYSTEMS) {
      const f = { ...NO_RUN_FILTERS, system }
      expect(runFiltersOf(runFiltersSearch(f))).toEqual(f)
      expect(hasRunFilters(f)).toBe(true)
      expect(runListQuery(f, Date.parse(AT))).toMatchObject({ system })
    }
    expect(runFiltersOf('?system=mainframe')).toEqual(NO_RUN_FILTERS)
  })

  test("a run's system has words, another one its own name; nothing while nobody said", () => {
    const t = ((key: string) => en(key)) as never
    expect(TEST_SYSTEMS.map((s) => systemWords(t, s, s === 'other' ? 'Pilot' : null))).toEqual(['The new system', 'The old system', 'Pilot'])
    expect(render(<SystemTag system={null} name={null} />)).toBe('')
    const x: TestCaseExecution = { id: ID(1), runId: ID(2), runName: 'Night', runStatus: 'in_progress', runSystem: 'old', runSystemName: null, result: 'pass', variant: [], tester: null, finishedAt: AT, createdAt: AT }
    const html = render(<CaseRunsView orgSlug="acme-dev" projectKey="NEX" items={[x, { ...x, id: ID(3), runSystem: null }]} status="ready" hasMore={false} loadingMore={false} now={Date.parse(AT)} onMore={noop} onRetry={noop} />)
    expect(html.match(/data-run-system="old"/g)).toHaveLength(1)
  })
})

describe('the rules of a case', () => {
  const link = (o: Partial<TestRuleLink> = {}, rule: Partial<TestRule> = {}): TestRuleLink => ({
    id: ID(70),
    status: 'accepted',
    rule: { id: ID(1), documentId: ID(90), feature: 'Checkout', featureName: 'checkout', ref: 'R-1', text: 'Shipping is free from 50 EUR.', gone: false, ...rule },
    reason: null,
    limit: '50 EUR',
    side: 'at',
    changed: false,
    createdAt: AT,
    ...o,
  })
  const shown = (items: TestRuleLink[], over: Partial<CaseRulesViewProps> = {}) =>
    render(<CaseRulesView at={{ orgSlug: 'acme-dev', projectKey: 'NEX' }} items={items} canEdit isBusy={false} problem={null} found={null} isSearching={false} onSearch={noop} onLink={noop} onUnlink={noop} onSay={noop} {...over} />)
  const chosen = (html: string) => /<option value="([^"]*)" selected=""/.exec(html)?.[1]

  test('the side of a limit: every number of the rule is offered, and the one the case is on is chosen', () => {
    const html = shown([link()])
    expect([...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])).toEqual(['', 'below 50 EUR', 'at 50 EUR', 'above 50 EUR'])
    expect(chosen(html)).toBe('at 50 EUR')
    expect(chosen(shown([link({ limit: null, side: null })]))).toBe('')
    // nothing to choose for a rule without a number, for a proposal, and while the switch is off
    expect(shown([link({ limit: null, side: null }, { text: 'A name is needed.' })])).not.toContain('<select')
    expect(shown([link({ status: 'proposed', reason: 'Step 2 checks it.', limit: null, side: null })])).not.toContain('<select')
    const off = shown([link({ changed: true })], { onSay: null })
    for (const what of ['<select', 'data-case-rule-limit', 'data-case-rule-changed']) expect(off).not.toContain(what)
  })

  test('someone who may only read sees the side as words, and has nothing to press', () => {
    const read = shown([link({ changed: true })], { canEdit: false })
    expect(textOf(read)).toContain('This case tests: At 50 EUR')
    expect(textOf(read)).toContain(en('specs.tests.rules.changed'))
    for (const what of ['<select', '<button']) expect(read).not.toContain(what)
  })

  test('other words since ask to look again; without its number the case has to say what it tests now; a rule that left the text says only that', () => {
    expect(shown([link({ changed: true })])).toContain('data-case-rule-fits')
    const other = shown([link({ changed: true }, { text: 'Shipping is free from 80 EUR.' })])
    expect(other).not.toContain('data-case-rule-fits')
    expect(textOf(other)).toContain(en('specs.tests.rules.changedLimit'))
    expect(chosen(other)).toBe('at 50 EUR')
    const gone = shown([link({ changed: true }, { gone: true })])
    expect(textOf(gone)).toContain(en('specs.tests.rules.gone'))
    for (const what of ['data-case-rule-fits', 'data-case-rule-changed', '<select']) expect(gone).not.toContain(what)
  })

  test('the numbers of a rule', () => {
    expect(numbersOf('At most 5 pieces, from 50 EUR; again 50 EUR.')).toEqual(['5', '50 EUR'])
    expect(numbersOf('A name is needed.')).toEqual([])
    // SCP-10: a value is said as the rule says it, for each variant
    expect(numbersOf('From {Limit} a yes is needed. (Limit: 50 EUR; BANK: 25 EUR)')).toEqual(['50 EUR', '25 EUR'])
    // no case is below or above the code of an answer
    expect(numbersOf('It requires inDate (HTTP 400 "Please specify inDate" when missing) and hotelId (400 "Please specify hotelId").')).toEqual([])
    expect(numbersOf('More than 10 rooms are refused with HTTP 422; a price of 1,000.50 EUR is not.')).toEqual(['10', '1,000.50 EUR'])
    // the section of a contract and the family of a version are names
    expect(numbersOf('Firmware 4.x, section 3.2 (Abschnitt 7): an answer within 5 seconds and a temperature from -40 to 85 °C.')).toEqual(['5 seconds', '-40', '85'])
    expect(numbersOf('At most 400 rooms; an answer with status 400 says so.')).toEqual(['400'])
  })

  test('what the API refuses has its own words, and the history says what changed', () => {
    expect(rulesProblem({ code: 'invalid_test_case', details: { field: 'body.limit', rule: 'not_a_limit' } })).toEqual({ key: 'specs.tests.rules.notALimit' })
    const line = (before: string | null, now: string | null) => {
      const { key, values } = historyLine({ field: 'rules', old: before, new: now })
      return en(key, values)
    }
    expect(line(null, 'R-1 (at 50 EUR)')).toBe('linked the rule R-1 (at 50 EUR)')
    expect(line('R-1 (at 50 EUR)', 'R-1 (above 50 EUR)')).toBe('changed the rule R-1 (at 50 EUR) to R-1 (above 50 EUR)')
    expect(line('R-1', 'R-1')).toBe('checked that the case still fits the rule R-1')
    expect(line('R-1', null)).toBe('unlinked the rule R-1')
  })

  test('the list of cases can show those of one rule', () => {
    const f = { ...NO_FILTERS, rule: ID(1) }
    expect(filtersOf(filtersSearch(f))).toEqual(f)
    expect(listQuery(f)).toMatchObject({ rule: ID(1) })
    expect(hasFilters(f)).toBe(true)
    expect(filtersOf('?rule=R-1')).toEqual(NO_FILTERS)
  })
})

describe('results of a script', () => {
  test('every reason of the API has a sentence', () => {
    for (const reason of TEST_RESULTS_FILE_FAULTS) {
      const p = importProblem({ code: 'validation_failed', details: { reason, column: 'result' } })
      expect(en(p.key, p.values)).toMatch(/\. Nothing was imported\.$/)
      expect(en(p.key, p.values)).not.toContain('{{')
    }
    expect(en(importProblem({ code: 'validation_failed', details: { reason: 'column_missing', column: 'result' } }).key, { column: 'result' })).toContain('result')
    for (const reason of TEST_RESULT_ROW_FAULTS) expect(en(ROW_KEYS[reason])).not.toBe(ROW_KEYS[reason])
    expect(importProblem({ code: 'run_completed' }).key).toBe('specs.tests.runs.errors.runCompleted')
  })

  test('the counts, each refused row with why, and how many more there are', () => {
    const html = render(<ImportedResults answer={{ recorded: 11, unchanged: 1, refusedRows: 3, refused: [{ row: 4, case: 'TC-99', reason: 'case_unknown' }, { row: 7, case: '', reason: 'case_missing' }] }} />)
    expect(textOf(html)).toContain('11 results were recorded. 1 row changed nothing. 3 rows were not taken.')
    expect(textOf(html)).toContain('Row 4, TC-99: This run has no such test case. Row 7: It names no test case, such as TC-12.')
    expect(textOf(html)).toContain('And 1 more.')
    const fine = render(<ImportedResults answer={{ recorded: 1, unchanged: 0, refusedRows: 0, refused: [] }} />)
    expect(textOf(fine)).toBe('1 result was recorded.')
  })
})

describe('Run with agent on a test system only', () => {
  const values = (o: Partial<AgentRunValues> = {}): AgentRunValues => ({ executionIds: [ID(1)], environmentUrl: 'https://staging.shop.test/start', browserEnvironment: '', notes: '', testSystem: false, ...o })
  const environments: TestEnvironment[] = [
    { name: 'staging', kind: 'staging', url: 'https://staging.shop.test', sites: [] },
    { name: 'live', kind: 'production', url: 'https://shop.test', sites: ['*.shop.test'] },
  ]
  const faults = (v: AgentRunValues, guard = { environments }) => checkAgentRun(v, guard).map((f) => [f.field, f.key.split('.').pop()])

  test('needs the word of the person, only while the switch is on', () => {
    expect(faults(values())).toEqual([['testSystem', 'notConfirmed']])
    expect(faults(values({ testSystem: true }))).toEqual([])
    expect(checkAgentRun(values(), null)).toEqual([])
    expect(startAgentRunBody(values({ testSystem: true }))).toMatchObject({ testSystem: true })
    expect(startAgentRunBody(values())).not.toHaveProperty('testSystem')
  })

  test('refuses production by its name and by its address, not a test system the file names more closely', () => {
    expect(faults(values({ testSystem: true, browserEnvironment: 'live' }))).toEqual([['environmentUrl', 'production']])
    expect(faults(values({ testSystem: true, environmentUrl: 'https://shop.test/admin' }))).toEqual([['environmentUrl', 'production']])
    expect(faults(values({ testSystem: true, environmentUrl: 'https://www.shop.test' }))).toEqual([['environmentUrl', 'production']])
    expect(productionOf(values(), { environments })).toBeNull()
    expect(productionOf(values({ environmentUrl: 'https://shop.test' }), null)).toBeNull()
    // the file was not read: the platform still looks before the agent opens a page
    expect(faults(values({ testSystem: true, environmentUrl: 'https://shop.test' }), { environments: [] })).toEqual([])
  })

  test('lists production and a developer\'s computer with the reason why neither can be chosen', () => {
    const says = (kind: TestEnvironment['kind']) => {
      const key = closedEnvironmentKey({ kind })
      return key && en(key, { name: 'laptop' })
    }
    expect([says('dev'), says('staging'), says('preview')]).toEqual([null, null, null])
    expect(says('production')).toBe('laptop (production, never tested)')
    expect(says('local')).toBe("laptop (a developer's computer, not reachable from the cloud)")
  })

  test('says when the platform stopped it there', () => {
    const a = { id: ID(1), status: 'failed', executionIds: [ID(1), ID(2)], done: 0, errorCode: 'production_environment', maxCostUsd: 20, stoppedBy: null, currentExecutionId: null } as never
    const line = agentRunSentence(a, () => null, 'former')
    expect(en(line.key, line.values)).toBe('Stopped after 0 of 2: the project’s .nexgile/browser.json marks this environment as production.')
  })
})

describe('what the tests say beside a rule', () => {
  const tests = (o: Partial<FeatureRuleTests> = {}): FeatureRuleTests => ({ cases: 3, active: 3, limits: [], seen: null, ...o })
  const state = (t: FeatureRuleTests, marked = true, place: typeof PLACE | null = PLACE) => render(<RuleTestsState ruleId={ID(1)} tests={t} marked={marked} place={place} date={day} />)
  const seen = { state: 'seen' as const, at: AT, passed: 3, failed: 0, execution: { id: ID(5), runId: ID(6), runName: 'Old shop', caseKey: 'TC-2' }, point: null }

  test('nothing in a feature without test cases, else which rule has none', () => {
    expect(state(tests({ cases: 0, active: 0 }), false)).toBe('')
    expect(textOf(state(tests({ cases: 0, active: 0 })))).toBe('No test case.')
    expect(testedCounts([{ inText: true, tests: tests({ cases: 0 }) }, { inText: true, tests: null }])).toBeNull()
    expect(testedCounts([{ inText: true, tests: tests({ seen }) }, { inText: true, tests: tests({ cases: 0 }) }, { inText: false, tests: tests({ seen }) }])).toEqual({ tested: 1, seen: 1, rules: 2 })
  })

  test('the cases, the sides of a limit that have none, and the date it was seen', () => {
    const html = state(tests({ active: 2, limits: [{ limit: '50 EUR', sides: ['below', 'above'] }], seen }))
    expect(textOf(html)).toContain('✓ Seen in the running system on 2026-12-23. Result of TC-2')
    expect(textOf(html)).toContain('3 test cases, 2 Active')
    expect(textOf(html)).toContain('No test case for 50 EUR: below it, above it.')
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/tests?rule=${ID(1)}"`)
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/tests/runs/${ID(6)}?execution=${ID(5)}"`)
  })

  test('a result that differs names its open point; without a way to the runs there is no link to one', () => {
    const differs = { ...seen, state: 'differs' as const, failed: 1, point: 4 }
    const html = state(tests({ seen: differs }))
    expect(textOf(html)).toContain('≠ The running system did something else on 2026-12-23. Result of TC-2 OP-4')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-4"')
    expect(state(tests({ seen: { ...differs, execution: null } }))).not.toContain('data-rule-seen-in')
    expect(state(tests({ seen: differs }), true, null)).not.toContain('<a ')
  })
})

describe('the evidence of an open point', () => {
  const found = (o: Partial<OpenPointTest> = {}): OpenPointTest => ({ executionId: ID(5), runId: ID(6), runName: 'Old shop', caseKey: 'TC-12', caseTitle: 'Shipping at 50 EUR', result: 'fail', at: AT, files: 2, ...o })
  test('the cases that did not pass, with their files; a result taken back since says so', () => {
    expect(render(<TestsOfPoint tests={[]} at={PLACE} />)).toBe('')
    const html = render(<TestsOfPoint tests={[found(), found({ executionId: ID(7), caseKey: 'TC-13', result: 'none', files: 0 })]} at={PLACE} />)
    expect(textOf(html)).toContain('Either the rule or the test is wrong.')
    expect(textOf(html)).toContain('TC-12 Shipping at 50 EUR')
    expect(textOf(html)).toContain('2 files as evidence')
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/tests/runs/${ID(6)}?execution=${ID(5)}"`)
    expect(html.match(/This result was taken back since/g)).toHaveLength(1)
  })
  test('with more tests than are listed it says how many older ones there are', () => {
    expect(render(<TestsOfPoint tests={[found()]} at={PLACE} />)).not.toContain('data-point-tests-more')
    expect(textOf(render(<TestsOfPoint tests={[found()]} more={1} at={PLACE} />))).toContain('1 older test is not listed.')
    expect(textOf(render(<TestsOfPoint tests={[found()]} more={1_204} at={PLACE} />))).toContain('1,204 older tests are not listed.')
  })
})

describe('Draft test cases on a feature document', () => {
  const ctx = { orgId: ID(80), kind: 'feature' as const, specId: null, allowed: ['document.read', 'document.edit'] as never, shared: false, locked: false }
  const on = () => true
  test('for who may edit it, also while it is approved; not on a document shared with them alone', () => {
    expect(draftFeatureActionShown(ctx, on)).toBe(true)
    expect(draftFeatureActionShown({ ...ctx, allowed: ['document.read', 'suggestion.decide'] as never, locked: true }, on)).toBe(true)
    expect(draftFeatureActionShown({ ...ctx, allowed: ['document.read', 'document.comment'] as never }, on)).toBe(false)
    expect(draftFeatureActionShown({ ...ctx, shared: true }, on)).toBe(false)
    for (const kind of ['requirements', 'design', 'product'] as const) expect(draftFeatureActionShown({ ...ctx, kind }, on)).toBe(false)
    expect(draftFeatureActionShown(ctx, () => false)).toBe(false)
  })
})
