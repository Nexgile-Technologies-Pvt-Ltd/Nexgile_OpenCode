/**
 * The Tests tab of a project (TST-1 step 7), the web app's side without React: what the list, the create dialog and the
 * case page share.
 *
 * - The list's filters live in the address (`?q=&status=&result=&assignee=&label=&workItem=&criterion=&variant=&rule=&group=`), so a
 *   filtered list can be shared, and the requirements page links to the cases of one criterion (`?criterion=cart:2.3`), the
 *   Rules tab of a feature to those of one rule.
 * - The steps editor works on a list of drafts with a local id each, so React keeps a step's fields when a step above it
 *   moves or goes; `stepsOf` gives the API its `{ action, expected }` list back.
 * - `caseFaults` is the API's own check (`checkTestCaseFields`) with each problem as a sentence of the page, so the
 *   dialog and the page refuse what the API would refuse before sending it.
 * - A save sends the `version` the page read; on `version_conflict` the page keeps the person's change and offers to
 *   reload the case and apply it again (`reapplyCase`).
 */
import {
  checkTestCaseFields,
  SpecVariantParam,
  TEST_CASE_GROUPS,
  TEST_CASE_STATUSES,
  TEST_LIMITS,
  TEST_RESULTS,
  type BulkTestCasesAnswer,
  type SpecVariantMark,
  type TestCase,
  type TestCaseBefore,
  type TestCaseEvent,
  type TestEventSource,
  type TestCaseGroup,
  type TestCasePage,
  type TestCaseStatus,
  type TestCaseSummary,
  type TestFieldProblem,
  type TestResult,
  type TestsAction,
  type TestStep,
} from '@nexgile/platform-client'
import { labelsBack } from '../views/model/bulk-back'

/** The list reads this many cases a page (the API's largest). */
export const CASES_PAGE = 100

export const STATUS_KEYS: Readonly<Record<TestCaseStatus, string>> = {
  draft: 'specs.tests.status.draft',
  active: 'specs.tests.status.active',
  deprecated: 'specs.tests.status.deprecated',
}

/** Who made a case, a change or a comment, when it was not a person in the web app (`mcp` names its client). */
export const SOURCE_KEYS: Readonly<Record<TestEventSource, string>> = {
  person: 'specs.tests.source.person',
  agent: 'specs.tests.source.agent',
  automation: 'specs.tests.source.automation',
  mcp: 'specs.tests.source.mcp',
  api: 'specs.tests.source.api',
  system: 'specs.tests.source.system',
}

export const GROUP_KEYS: Readonly<Record<TestCaseGroup, string>> = {
  none: 'specs.tests.list.groupNone',
  status: 'specs.tests.list.groupStatus',
  assignee: 'specs.tests.list.groupAssignee',
  label: 'specs.tests.list.groupLabel',
}

/** What the person may do on the project's test cases. */
export interface TestsRights {
  read: boolean
  comment: boolean
  write: boolean
  manage: boolean
}

export function testsRights(allowed: readonly TestsAction[] | readonly string[]): TestsRights {
  const has = (a: TestsAction) => (allowed as readonly string[]).includes(a)
  return { read: has('tests.read'), comment: has('tests.comment'), write: has('tests.write'), manage: has('tests.manage') }
}

// ---- the list's filters, in the address ----

export interface CaseFilters {
  q: string
  status: TestCaseStatus | null
  /** The last result; `untested` for a case that has none. */
  result: TestResult | null
  /** `me`, `none` or a person's id. */
  assignee: string | null
  /** A label's id. */
  label: string | null
  /** A work item's key. */
  workItem: string | null
  /** `cart:2.3`. */
  criterion: string | null
  /** DBR-7: only the cases that no rule and no criterion is linked to or proposed for. */
  noRule: boolean
  /** RUL-8: the id of a rule of a feature (a link from the feature's Rules tab). */
  rule: string | null
  /** SCP-10: `DE` or `DE,PRO`: the cases that are for this variant. */
  variant: string | null
  group: TestCaseGroup
}

export const NO_FILTERS: CaseFilters = { q: '', status: null, result: null, assignee: null, label: null, workItem: null, criterion: null, noRule: false, rule: null, variant: null, group: 'none' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ITEM_KEY = /^[A-Z][A-Z0-9]{1,5}-\d{1,6}$/
const CRITERION = /^[a-z0-9][a-z0-9-]{0,63}:[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/

/** The filters of an address's query (`?status=active&group=label`); anything the API would refuse is left out. */
export function filtersOf(search: string): CaseFilters {
  const p = new URLSearchParams(search)
  const status = p.get('status')
  const result = TEST_RESULTS.find((r) => r === p.get('result')) ?? null
  const assignee = p.get('assignee')
  const label = p.get('label')
  const workItem = p.get('workItem')
  const criterion = p.get('criterion')
  const rule = p.get('rule')
  const variant = SpecVariantParam.safeParse(p.get('variant'))
  const group = p.get('group')
  return {
    q: [...(p.get('q') ?? '')].slice(0, TEST_LIMITS.queryChars).join(''),
    status: status && (TEST_CASE_STATUSES as readonly string[]).includes(status) ? (status as TestCaseStatus) : null,
    result,
    assignee: assignee && (assignee === 'me' || assignee === 'none' || UUID.test(assignee)) ? assignee : null,
    label: label && UUID.test(label) ? label : null,
    workItem: workItem && ITEM_KEY.test(workItem) ? workItem : null,
    criterion: criterion && CRITERION.test(criterion) ? criterion : null,
    noRule: p.get('rule') === 'none',
    rule: rule && UUID.test(rule) ? rule : null,
    variant: variant.success ? variant.data.join(',') : null,
    group: group && (TEST_CASE_GROUPS as readonly string[]).includes(group) ? (group as TestCaseGroup) : 'none',
  }
}

/** The address's query for the filters (empty ones left out), with its `?`, or '' for none. */
export function filtersSearch(f: CaseFilters): string {
  const p = new URLSearchParams()
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.status) p.set('status', f.status)
  if (f.result) p.set('result', f.result)
  if (f.assignee) p.set('assignee', f.assignee)
  if (f.label) p.set('label', f.label)
  if (f.workItem) p.set('workItem', f.workItem)
  if (f.criterion) p.set('criterion', f.criterion)
  if (f.noRule) p.set('rule', 'none')
  if (f.rule) p.set('rule', f.rule)
  if (f.variant) p.set('variant', f.variant)
  if (f.group !== 'none') p.set('group', f.group)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** The labels a page of cases names: all that cases of the project have (on the first page), and those of the page's own cases. */
export function labelsOfPage(page: Pick<TestCasePage, 'items' | 'labels'>): Array<{ id: string; name: string }> {
  return [...(page.labels ?? []), ...page.items.flatMap((c) => c.labels)]
}

/** The list route's query for the filters (and a page's cursor). */
export function listQuery(f: CaseFilters, cursor?: string | null): Record<string, string | number> {
  return {
    limit: CASES_PAGE,
    ...(f.q.trim() ? { q: f.q.trim() } : {}),
    ...(f.status ? { status: f.status } : {}),
    ...(f.result ? { result: f.result } : {}),
    ...(f.assignee ? { assignee: f.assignee } : {}),
    ...(f.label ? { label: f.label } : {}),
    ...(f.workItem ? { workItem: f.workItem } : {}),
    ...(f.criterion ? { criterion: f.criterion } : {}),
    ...(f.noRule ? { noRule: 'true' } : {}),
    ...(f.rule ? { rule: f.rule } : {}),
    ...(f.variant ? { variant: f.variant } : {}),
    ...(f.group !== 'none' ? { groupBy: f.group } : {}),
    ...(cursor ? { cursor } : {}),
  }
}

/** Whether an event of the project can change a list of test cases, runs or bugs: a case, a run, a result or a bug, never the rest of a busy project. */
export function isTestEvent(event: { verb: string }): boolean {
  return event.verb.startsWith('specs.test_')
}

/**
 * A list as it is now, as long as the one on the screen: its pages are read again until they hold `shown` rows, so that
 * a change of somebody else does not take a person back to the first page. `first`: the answer of the first page (its totals).
 * `shown` is asked after each page: it grows when somebody presses "Load more" meanwhile. Without it the first page is enough.
 */
export async function readAsLong<Page extends { items: Array<{ id: string }>; nextCursor: string | null }>(shown: (() => number) | undefined, read: (cursor: string | null) => Promise<Page>): Promise<{ first: Page; items: Page['items']; next: string | null }> {
  const first = await read(null)
  const items: Page['items'] = [...first.items]
  let next = first.nextCursor
  while (next !== null && items.length < (shown?.() ?? 0)) {
    const page = await read(next)
    items.push(...page.items.filter((row) => !items.some((x) => x.id === row.id)))
    next = page.nextCursor
  }
  return { first, items, next }
}

export function hasFilters(f: CaseFilters): boolean {
  return f.q.trim() !== '' || f.status !== null || f.result !== null || f.assignee !== null || f.label !== null || f.workItem !== null || f.criterion !== null || f.noRule || f.rule !== null || f.variant !== null
}

// ---- grouping ----

export interface CaseGroup {
  /** A status, a person's id or a label's id; null: no assignee, no label. */
  value: string | null
  /** The group's size on every page (from the API's `groups`), or the cases shown when it did not say. */
  count: number
  items: TestCaseSummary[]
}

/**
 * The cases shown, by the list's grouping: statuses in their order, people and labels in the order the API counted
 * them (the most first), "no assignee" or "no label" last. A case with two labels is in both groups. Groups the API
 * counted but that have no case on the pages read so far are kept (empty), so the headings do not jump as pages load.
 */
export function groupCases(items: readonly TestCaseSummary[], group: TestCaseGroup, counts: readonly { value: string | null; count: number }[]): CaseGroup[] {
  if (group === 'none') return [{ value: null, count: items.length, items: [...items] }]
  const valuesOf = (c: TestCaseSummary): Array<string | null> => {
    if (group === 'status') return [c.status]
    if (group === 'assignee') return [c.defaultAssignee?.id ?? null]
    return c.labels.length ? c.labels.map((l) => l.id) : [null]
  }
  const byValue = new Map<string | null, TestCaseSummary[]>()
  for (const c of items) for (const v of valuesOf(c)) byValue.set(v, [...(byValue.get(v) ?? []), c])
  const order: Array<string | null> =
    group === 'status' ? [...TEST_CASE_STATUSES] : [...counts.filter((g) => g.value !== null).map((g) => g.value), ...[...byValue.keys()].filter((v) => v !== null)]
  const seen = new Set<string | null>()
  const out: CaseGroup[] = []
  const counted = new Map(counts.map((g) => [g.value, g.count]))
  for (const v of [...order, null]) {
    if (seen.has(v)) continue
    seen.add(v)
    const list = byValue.get(v) ?? []
    const count = counted.get(v) ?? list.length
    if (count === 0 && list.length === 0) continue
    out.push({ value: v, count, items: list })
  }
  return out
}

// ---- the steps editor ----

export interface StepDraft extends TestStep {
  /** The editor's own id (never sent). */
  key: string
}

let stepSeq = 0
export function newStep(step: Partial<TestStep> = {}): StepDraft {
  stepSeq += 1
  return { key: `step-${stepSeq}`, action: step.action ?? '', expected: step.expected ?? '' }
}

export function draftsOf(steps: readonly TestStep[]): StepDraft[] {
  return steps.map((s) => newStep(s))
}

export function stepsOf(drafts: readonly StepDraft[]): TestStep[] {
  return drafts.map(({ action, expected }) => ({ action, expected }))
}

/** The steps with the one at `index` moved by `by` (-1 up, 1 down); unchanged at an end. */
export function moveStep<T>(steps: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by
  if (index < 0 || index >= steps.length || to < 0 || to >= steps.length) return [...steps]
  const out = [...steps]
  const [moved] = out.splice(index, 1)
  out.splice(to, 0, moved as T)
  return out
}

export function removeStep<T>(steps: readonly T[], index: number): T[] {
  return steps.filter((_, i) => i !== index)
}

export function sameSteps(a: readonly TestStep[], b: readonly TestStep[]): boolean {
  return a.length === b.length && a.every((s, i) => s.action === b[i]!.action && s.expected === b[i]!.expected)
}

// ---- checks before sending ----

export interface CaseFault {
  /** `title`, `description`, `preconditions`, `steps`, `steps.2.action`, … (without `body.`). */
  field: string
  key: string
  values?: Record<string, string | number>
}

const RULE_KEYS: Readonly<Record<TestFieldProblem['rule'], string>> = {
  required: 'specs.tests.errors.required',
  max_chars: 'specs.tests.errors.tooLong',
  control_characters: 'specs.tests.errors.controlCharacters',
  single_line: 'specs.tests.errors.singleLine',
  min_items: 'specs.tests.errors.noStep',
  max_items: 'specs.tests.errors.tooManySteps',
}

/** The API's problems of a check (`checkTestCaseFields`, `checkTestRunFields`), each as a sentence (an i18n key and its values). */
export function faultsOfProblems(problems: readonly TestFieldProblem[]): CaseFault[] {
  return problems.map((p) => ({ field: p.field.replace(/^body\./, ''), key: RULE_KEYS[p.rule], ...(p.max !== undefined ? { values: { max: p.max } } : {}) }))
}

/** The API's check of the fields given, each problem as a sentence (an i18n key and its values). */
export function caseFaults(fields: { title?: string; description?: string; preconditions?: string; steps?: readonly TestStep[] }): CaseFault[] {
  return faultsOfProblems(checkTestCaseFields(fields))
}

/** The fault of one field, with an API answer's `details` (422 `invalid_test_case`) as a fault too. */
export function faultOf(faults: readonly CaseFault[], field: string): CaseFault | undefined {
  return faults.find((f) => f.field === field)
}

const OTHER_RULE_KEYS: Readonly<Record<string, string>> = {
  not_in_project: 'specs.tests.errors.notInProject',
  not_a_writer: 'specs.tests.errors.notAWriter',
  // TST-3: a case named twice in a run's testers, a comment sent with Untested
  not_in_run: 'specs.tests.errors.notInRun',
  untested: 'specs.tests.errors.untestedComment',
  // TST-5: a bug filed with Pass or Untested, a run that is not the execution's
  result: 'specs.tests.bugs.errors.result',
  not_the_execution_run: 'specs.tests.bugs.errors.notTheExecutionRun',
  secret: 'specs.tests.bugs.errors.secret',
  // TST-7: a regression case made Active while a step still lacks its action or expected result
  step_incomplete: 'specs.tests.errors.stepIncomplete',
}

/** A 422 `invalid_test_case`, `invalid_test_run` or `invalid_test_bug` (or 400 `validation_failed`) answer's problems as faults, or [] for any other failure. */
export function faultsOfError(error: unknown): CaseFault[] {
  const details = (error as { details?: unknown; code?: string } | null)?.details as { field?: unknown; rule?: unknown; max?: unknown; problems?: unknown } | undefined
  if (!details || typeof details !== 'object') return []
  const list: unknown[] = Array.isArray(details.problems) ? details.problems : [details]
  const out: CaseFault[] = []
  for (const p of list) {
    const field = (p as { field?: unknown }).field
    const rule = (p as { rule?: unknown }).rule
    if (typeof field !== 'string' || typeof rule !== 'string') continue
    // a run's tester or owner (TST-3) who may not write tests, as a case's default assignee
    const runPerson = rule === 'not_a_writer' && /^body\.(testerId|testers|ownerId)/.test(field)
    // a bug's assignee (TST-5), and a work item to link that the project does not have
    const bugAssignee = rule === 'not_a_writer' && /^body\.(fileBug\.)?assigneeId$/.test(field)
    const bugItem = rule === 'not_in_project' && field === 'body.workItem'
    // the run or the result that the bug is about, deleted while its page was open
    const gone = rule !== 'not_in_project' ? undefined : /^body\.(fileBug\.)?runId$/.test(field) ? 'specs.tests.bugs.errors.runGone' : /^body\.(fileBug\.)?executionId$/.test(field) ? 'specs.tests.errors.executionGone' : undefined
    const key = runPerson
      ? 'specs.tests.errors.testerNotAWriter'
      : bugAssignee
        ? 'specs.tests.bugs.errors.assigneeNotAWriter'
        : bugItem
          ? 'specs.tests.bugs.errors.workItemNotInProject'
          : (gone ?? (RULE_KEYS as Record<string, string>)[rule] ?? OTHER_RULE_KEYS[rule] ?? 'specs.tests.errors.invalid')
    const max = (p as { max?: unknown }).max
    out.push({ field: field.replace(/^body\./, ''), key, ...(typeof max === 'number' ? { values: { max } } : {}) })
  }
  return out
}

// ---- changes of the case page ----

/** One change of the case page: the fields it sends (without `version`). */
export type CaseChange = Partial<{
  title: string
  description: string
  preconditions: string
  steps: TestStep[]
  status: TestCaseStatus
  defaultAssigneeId: string | null
  labels: string[]
  workItems: string[]
  criteria: string[]
  /** Criteria that have other words since: somebody looked, and the case still fits them. */
  criteriaFit: string[]
  variants: SpecVariantMark | null
}>

/** The change sent again on top of the case as it is now (after a `version_conflict`). */
export function reapplyCase(change: CaseChange, fresh: Pick<TestCase, 'version'>): CaseChange & { version: number } {
  return { ...change, version: fresh.version }
}

// ---- history ----

const FIELD_KEYS: Readonly<Record<string, string>> = {
  created: 'specs.tests.history.created',
  title: 'specs.tests.history.title',
  description: 'specs.tests.history.description',
  preconditions: 'specs.tests.history.preconditions',
  steps: 'specs.tests.history.steps',
  status: 'specs.tests.history.status',
  defaultAssignee: 'specs.tests.history.defaultAssignee',
  labels: 'specs.tests.history.labels',
  workItems: 'specs.tests.history.workItems',
  criteria: 'specs.tests.history.criteria',
  variants: 'specs.tests.history.variants',
  deleted: 'specs.tests.history.deleted',
}

/** How the history names a status and a person (the page passes its translations and the project's members). */
export interface HistoryWords {
  status(status: string): string
  person(userId: string): string
  /** SCP-10: for which variants a case is, as the history keeps it. */
  variants(written: string): string
}

const PLAIN_WORDS: HistoryWords = { status: (s) => s, person: (id) => id, variants: (written) => written || '—' }

/**
 * A history row as a sentence: its i18n key and values. Markdown fields are named, never quoted (the API keeps their
 * length only); steps by their count; a status and a person in the page's words; lists joined with commas.
 */
export function historyLine(e: Pick<TestCaseEvent, 'field' | 'old' | 'new'>, words: HistoryWords = PLAIN_WORDS): { key: string; values: Record<string, string> } {
  const key = FIELD_KEYS[e.field] ?? 'specs.tests.history.other'
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(', ') : '')
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  if (e.field === 'created') {
    const { status, importedFrom } = (e.new ?? {}) as { status?: unknown; importedFrom?: unknown }
    const values = { status: typeof status === 'string' ? words.status(status) : '' }
    return typeof importedFrom === 'string' ? { key: 'specs.tests.history.imported', values: { ...values, tool: importedFrom } } : { key, values }
  }
  if (e.field === 'status') return { key, values: { from: words.status(text(e.old)), to: words.status(text(e.new)) } }
  if (e.field === 'title') return { key, values: { from: text(e.old), to: text(e.new) } }
  if (e.field === 'steps') {
    const count = (v: unknown) => String((v as { count?: unknown } | null)?.count ?? 0)
    return { key, values: { from: count(e.old), to: count(e.new) } }
  }
  if (e.field === 'defaultAssignee') {
    const to = text(e.new)
    return to ? { key, values: { to: words.person(to) } } : { key: 'specs.tests.history.defaultAssigneeNone', values: {} }
  }
  // DBR-7: one rule at a time, by its id or its first words
  const [ruleBefore, ruleNow] = e.field === 'rules' ? [text(e.old), text(e.new)] : ['', '']
  // RUL-8: another limit of the rule, or a person looked whether the case still fits it
  if (ruleBefore && ruleNow) return ruleBefore === ruleNow ? { key: 'specs.tests.history.ruleFits', values: { rule: ruleNow } } : { key: 'specs.tests.history.ruleChanged', values: { from: ruleBefore, to: ruleNow } }
  if (e.field === 'rules') return text(e.new) ? { key: 'specs.tests.history.ruleLinked', values: { rule: text(e.new) } } : { key: 'specs.tests.history.ruleUnlinked', values: { rule: text(e.old) } }
  // the same criteria twice: they had other words, and a person looked whether the case still fits
  if (e.field === 'criteria' && list(e.old) !== '' && list(e.old) === list(e.new)) return { key: 'specs.tests.history.criteriaFit', values: { criteria: list(e.new) } }
  if (e.field === 'labels' || e.field === 'workItems' || e.field === 'criteria') return { key, values: { from: list(e.old) || '—', to: list(e.new) || '—' } }
  // for whom it is, as the history keeps it: `DE, AT` or `not DE`; nothing for everybody
  if (e.field === 'variants') return { key, values: { from: words.variants(text(e.old)), to: words.variants(text(e.new)) } }
  return { key, values: { field: e.field } }
}

/** Labels typed as a comma-separated line: trimmed, empty ones left out, each once (compared without case). */
export function parseLabelLine(line: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of line.split(',')) {
    const name = raw.trim()
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    out.push(name)
  }
  return out
}

// ---- TST-2.2: a case Ask the agent drafted ----

const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CHAT_REF = 'agent-chat:'

/**
 * A case made with **Create drafts** under an answer of Ask the agent (source `agent`, source reference
 * `agent-chat:<chat id>`): the page says so, and links the chat for the person who created the case (a chat is its
 * person's own: nobody else may open it). Null for any other case.
 */
export function draftedFromChat(tc: Pick<TestCase, 'source' | 'sourceRef' | 'createdBy'>, me: string | null, askPage: string): { href: string | null } | null {
  if (tc.source !== 'agent' || !tc.sourceRef?.startsWith(CHAT_REF)) return null
  const chatId = tc.sourceRef.slice(CHAT_REF.length)
  if (!CHAT_ID.test(chatId)) return { href: null }
  return { href: me !== null && tc.createdBy?.id === me ? `${askPage}?chat=${encodeURIComponent(chatId.toLowerCase())}` : null }
}

/** What one change sets on every ticked case. */
export interface CasesBulkChange {
  status?: TestCaseStatus
  defaultAssigneeId?: string | null
  labelsAdd?: string[]
  labelsRemove?: string[]
}

/** One request that gives cases back what they had: those that somebody changed since (`versions`) stay as they are. */
export type CasesBack = CasesBulkChange & { ids: string[]; versions: Record<string, number> }

/** #1865: what takes the bulk change `change` back: one request for all cases that had the same, `TEST_LIMITS.bulkIds` at most in each. */
export function casesBackOf(before: readonly TestCaseBefore[], change: CasesBulkChange): CasesBack[] {
  const groups = new Map<string, { back: CasesBulkChange; cases: TestCaseBefore[] }>()
  for (const was of before) {
    const back: CasesBulkChange = {
      ...(was.status !== undefined ? { status: was.status } : {}),
      ...(was.defaultAssigneeId !== undefined ? { defaultAssigneeId: was.defaultAssigneeId } : {}),
      ...(was.labels !== undefined ? labelsBack(was.labels, change) : {}),
    }
    if (Object.keys(back).length === 0) continue
    const id = JSON.stringify(back)
    const group = groups.get(id) ?? { back, cases: [] }
    group.cases.push(was)
    groups.set(id, group)
  }
  return [...groups.values()].flatMap(({ back, cases }) => {
    const out: CasesBack[] = []
    for (let at = 0; at < cases.length; at += TEST_LIMITS.bulkIds) {
      const some = cases.slice(at, at + TEST_LIMITS.bulkIds)
      out.push({ ...back, ids: some.map((c) => c.id), versions: Object.fromEntries(some.map((c) => [c.id, c.version])) })
    }
    return out
  })
}

/** What a bulk change of the ticked cases did: how many, and what stopped it, with the cases it had not reached. */
export interface BulkOutcome {
  changed: number
  deleted: number
  /** What each case that changed had. */
  before: TestCaseBefore[]
  left: string[]
  error: unknown
}

/**
 * One change of every ticked case, however many: one request takes `TEST_LIMITS.bulkIds` and is all or nothing, so more
 * go in groups, one after the other. The first group that is refused stops the rest; what was changed before stays.
 */
export async function bulkInGroups(ids: readonly string[], send: (ids: string[]) => Promise<BulkTestCasesAnswer>): Promise<BulkOutcome> {
  const done = { changed: 0, deleted: 0, before: [] as TestCaseBefore[] }
  for (let at = 0; at < ids.length; at += TEST_LIMITS.bulkIds) {
    try {
      const answer = await send(ids.slice(at, at + TEST_LIMITS.bulkIds))
      done.changed += answer.changed
      done.deleted += answer.deleted
      done.before.push(...(answer.before ?? []))
    } catch (error) {
      return { ...done, left: ids.slice(at), error }
    }
  }
  return { ...done, left: [], error: null }
}
