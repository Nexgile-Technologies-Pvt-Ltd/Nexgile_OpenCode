/**
 * The six steps of a cloud run in words (CWK-2), without React: which steps are shown, how far each is, how long it took, what is going
 * on now, and what the run is for the person who reads it. `CloudRunBox` (in the item) and `CloudRunPage` draw it;
 * `run-model.test.ts` checks it. The platform decides which step is done (`cloud-run-steps.ts`); nothing here does.
 */
import { isActiveCloudRunStatus, isShownStep, type CloudRun, type CloudRunStep, type CloudRunStepModel, type CloudRunStepName, type CloudRunStepReason, type CloudRunStepState, type WorkItemDetail } from '@nexgile/platform-client'
import { formatList, formatNumber, numberFormat, startSentence } from '../../../format'
import { MODEL_KIND_NAMES } from '../../model-words/model-words'
import { awaitsPullRequest, threadGoesOn, waitsForOthers, waitsForRoom, waitsForTurn, waitsForWork } from '../cloud-run-model'

type T = (key: string, values?: Record<string, unknown>) => string

/** How long after an answer a run with steps is read again: a step must be on the screen within five seconds. */
export const RUN_STEPS_POLL_MS = 2_000
/** The same for one that is over: it goes on when somebody asks for a change, and who only looks at it sees that too. */
export const RUN_OVER_POLL_MS = 15_000

export const hasSteps = (run: Pick<CloudRun, 'steps'>): boolean => run.steps.some(isShownStep)
/** The steps of a round that exist here, in their order. */
export const stepsOf = (run: Pick<CloudRun, 'steps'>, round: number): CloudRunStep[] => run.steps.filter((step) => step.round === round && isShownStep(step))

/** A step is at work: in a run that is active, or in one that finished a moment ago, whose last step is reported after its end. */
export const isInSteps = (run: Pick<CloudRun, 'status' | 'steps' | 'round'>): boolean => hasSteps(run) && (isActiveCloudRunStatus(run.status) || (run.status === 'finished' && stepNow(run) !== null))
/** Something of the run may still move: it is active, a step or its pull request is on its way, or its thread goes on. */
export const isMoving = (run: CloudRun, now: number): boolean => isActiveCloudRunStatus(run.status) || isInSteps(run) || awaitsPullRequest(run, now) || threadGoesOn(run) !== null

export const STEP_NAMES: Readonly<Record<CloudRunStepName, string>> = {
  plan: 'specs.cloudRun.steps.plan',
  build: 'specs.cloudRun.steps.build',
  check: 'specs.cloudRun.steps.check',
  tests: 'specs.cloudRun.steps.tests',
  try: 'specs.cloudRun.steps.try',
  pull_request: 'specs.cloudRun.steps.pullRequest',
}

export const STEP_STATES: Readonly<Record<CloudRunStepState, string>> = {
  waits: 'specs.cloudRun.steps.state.waits',
  running: 'specs.cloudRun.steps.state.running',
  done: 'specs.cloudRun.steps.state.done',
  not_possible: 'specs.cloudRun.steps.state.notPossible',
  failed: 'specs.cloudRun.steps.state.failed',
  stopped: 'specs.cloudRun.steps.state.stopped',
}

/** What came of it is not enough, so it is done once more after the steps before it. */
const isAgain = (step: Pick<CloudRunStep, 'state' | 'seconds' | 'numbers'>): boolean => step.state === 'waits' && (step.seconds > 0 || Object.values(step.numbers).some((n) => n !== undefined))

/** How far a step is, in words. */
export const stateWords = (step: Pick<CloudRunStep, 'state' | 'seconds' | 'numbers'>, t: T): string => t(isAgain(step) ? 'specs.cloudRun.steps.state.again' : STEP_STATES[step.state])

const REASONS: Readonly<Record<Exclude<CloudRunStepReason, 'not_set_up' | 'tests_failed'>, string>> = {
  not_wanted: 'specs.cloudRun.steps.reason.notWanted',
  no_plan: 'specs.cloudRun.steps.reason.noPlan',
  nothing_changed: 'specs.cloudRun.steps.reason.nothingChanged',
  no_tests: 'specs.cloudRun.steps.reason.noTests',
  tests_unread: 'specs.cloudRun.steps.reason.testsUnread',
  tests_outdated: 'specs.cloudRun.steps.reason.testsOutdated',
  no_pull_request: 'specs.cloudRun.steps.reason.noPullRequest',
  push_refused: 'specs.cloudRun.steps.reason.pushRefused',
  not_pushed: 'specs.cloudRun.steps.reason.notPushed',
  awaits_pull_request: 'specs.cloudRun.steps.reason.awaitsPullRequest',
  not_checked: 'specs.cloudRun.steps.reason.notChecked',
  check_budget: 'specs.cloudRun.steps.reason.checkBudget',
  findings_left: 'specs.cloudRun.steps.reason.findingsLeft',
  check_outdated: 'specs.cloudRun.steps.reason.checkOutdated',
  not_started: 'specs.cloudRun.steps.reason.notStarted',
  does_not_hold: 'specs.cloudRun.steps.reason.doesNotHold',
  not_tried: 'specs.cloudRun.steps.reason.notTried',
  try_outdated: 'specs.cloudRun.steps.reason.tryOutdated',
}
/** What the step's own sentence always says already, with more of it. */
const SAID_BY_SUMMARY: ReadonlySet<CloudRunStepReason> = new Set(['not_checked', 'check_budget', 'findings_left', 'not_started', 'does_not_hold', 'not_tried'])

/* ---- times and money ---- */

/** How long a step was at work until `now`, in seconds. */
export function secondsOf(step: Pick<CloudRunStep, 'seconds' | 'activeSince'>, now: number): number {
  return step.seconds + (step.activeSince ? Math.max(0, Math.floor((now - Date.parse(step.activeSince)) / 1000)) : 0)
}

/** How long the agents worked in all rounds; what waited for a person or for its turn does not count. */
export const secondsOfRun = (run: Pick<CloudRun, 'steps'>, now: number): number => run.steps.reduce((sum, step) => sum + secondsOf(step, now), 0)

const unit = (n: number, name: 'hour' | 'minute', locale: string, display: 'long' | 'short') => numberFormat(locale, { style: 'unit', unit: name, unitDisplay: display }).format(n)

/** "4 minutes", "3 hours, 5 minutes"; `short`: "4 min". Under a minute in words, since a number of seconds would never stand still. */
export function timeWords(seconds: number, t: T, locale: string, display: 'long' | 'short' = 'long'): string {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 1) return t('specs.cloudRun.time.underMinute')
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  return formatList([...(hours ? [unit(hours, 'hour', locale, display)] : []), ...(rest ? [unit(rest, 'minute', locale, display)] : [])], { locale, type: 'conjunction', style: 'narrow' })
}

/** US dollars: "$1.40", "$5"; four digits below a cent, so that a run that spent something never says it spent nothing. */
export function dollars(amount: number, locale: string): string {
  const digits = amount > 0 && amount < 0.01 ? 4 : 2
  return numberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: Number.isInteger(amount) ? 0 : digits, maximumFractionDigits: digits }).format(amount)
}

/**
 * The agents finished work, and it cost nothing: a model without a known price (one of a server of one's own). "$0 of $5" would say that the
 * limit holds, and it stops nothing then. What a step costs is counted with it, so a run with a price has some as soon as something is built.
 * While it works the server knows it from the start (`hasNoPrice`), as the window that started it did.
 */
export const withoutPrice = (run: Pick<CloudRun, 'steps' | 'seesCosts' | 'spentUsd' | 'status' | 'hasNoPrice'>): boolean =>
  run.seesCosts && (run.spentUsd ?? 0) === 0 && (run.hasNoPrice === true || run.status === 'finished' || run.steps.some((step) => step.step === 'build' && step.state === 'done'))

/** "18 minutes, $1.40 of $5"; only the time for who may not see costs, and nothing before the first step began. */
export function effortWords(run: Pick<CloudRun, 'steps' | 'seesCosts' | 'spentUsd' | 'budgetUsd' | 'status' | 'hasNoPrice'>, now: number, t: T, locale: string): string {
  if (!run.steps.some((step) => step.startedAt !== null)) return ''
  const time = timeWords(secondsOfRun(run, now), t, locale)
  if (!run.seesCosts) return startSentence(time, locale)
  if (withoutPrice(run)) return startSentence(t('specs.cloudRun.time.andUnknownCost', { time }), locale)
  return startSentence(t('specs.cloudRun.time.andCost', { time, spent: dollars(run.spentUsd ?? 0, locale), limit: dollars(run.budgetUsd, locale) }), locale)
}

/* ---- the bars ---- */

export interface Bar {
  step: CloudRunStepName
  state: CloudRunStepState
  /** 0 to 1. Between them only while it is at work. */
  filled: number
  /** How far it is was counted; without that a step at work says only that it goes on. */
  isCounted: boolean
}

export function barOf(step: CloudRunStep): Bar {
  const { passed, total } = step.numbers
  const isCounted = step.state === 'running' && step.step === 'tests' && !!total
  // A step at work is never drawn empty, nor full
  const filled = step.state === 'done' ? 1 : step.state === 'running' ? (isCounted ? Math.min(0.95, Math.max(0.08, (passed ?? 0) / total!)) : 0.5) : 0
  return { step: step.step, state: step.state, filled, isCounted }
}

/** "Step 3 of 6, Second agent checks, running": what a screen reader says for a bar. */
export function barWords(steps: readonly CloudRunStep[], index: number, t: T): string {
  const step = steps[index]!
  return t('specs.cloudRun.steps.place', { n: index + 1, count: steps.length, name: t(STEP_NAMES[step.step]), state: stateWords(step, t) })
}

/** The step that is at work now. */
export function stepNow(run: Pick<CloudRun, 'steps' | 'round'>): CloudRunStep | null {
  return stepsOf(run, run.round).find((step) => step.state === 'running') ?? null
}

/* ---- what a step did ---- */

const counted = (n: number | undefined): n is number => n !== undefined && n > 0

/** What was counted for a step, as one line: "6 files changed, 212 lines, on a branch of its own". Empty while nothing was. */
export function factWords(step: CloudRunStep, t: T, locale: string): string {
  const n = step.numbers
  const say = (key: string, count: number) => t(key, { count, n: formatNumber(count, { locale }) })
  const facts: string[] = []
  switch (step.step) {
    case 'plan':
      if (counted(n.requirements)) facts.push(say('specs.cloudRun.steps.fact.requirements', n.requirements))
      if (counted(n.designs)) facts.push(say('specs.cloudRun.steps.fact.designs', n.designs))
      if (counted(n.meetings)) facts.push(say('specs.cloudRun.steps.fact.meetings', n.meetings))
      if (counted(n.documents)) facts.push(say('specs.cloudRun.steps.fact.documents', n.documents))
      if (counted(n.filesRead)) facts.push(say('specs.cloudRun.steps.fact.code', n.filesRead))
      break
    case 'build':
      if (counted(n.files)) {
        const lines = (n.added ?? 0) + (n.removed ?? 0)
        facts.push(say('specs.cloudRun.steps.fact.files', n.files), ...(lines > 0 ? [say('specs.cloudRun.steps.fact.lines', lines)] : []), t('specs.cloudRun.steps.fact.ownBranch'))
      }
      break
    case 'tests':
      if (counted(n.total)) facts.push(testWords(n, t, locale), ...(counted(n.newTests) ? [say('specs.cloudRun.steps.fact.newTests', n.newTests)] : []), ...(counted(n.skipped) ? [say('specs.cloudRun.steps.fact.skipped', n.skipped)] : []))
      break
    case 'try':
      if (counted(n.lines)) facts.push(n.held === n.lines ? say('specs.cloudRun.steps.fact.allHeld', n.lines) : t('specs.cloudRun.steps.fact.held', { held: formatNumber(n.held ?? 0, { locale }), total: formatNumber(n.lines, { locale }) }))
      break
    case 'check':
      if (step.state === 'waits' && counted(n.left)) facts.push(say('specs.cloudRun.steps.fact.sentBack', n.left))
      // Its own sentence says what they are
      else if (!step.summary && counted(n.findings)) facts.push(say('specs.cloudRun.steps.fact.findings', n.findings))
      if (counted(n.files) && (n.filesRead ?? n.files) < n.files) facts.push(t('specs.cloudRun.steps.fact.readSome', { read: formatNumber(n.filesRead ?? 0, { locale }), total: formatNumber(n.files, { locale }) }))
      break
    case 'pull_request':
      break
  }
  return facts.length > 0 ? startSentence(formatList(facts, { locale, type: 'conjunction', style: 'narrow' }), locale) : ''
}

/** "22 of 22 pass": how many passed of those that ran. */
function testWords(n: CloudRunStep['numbers'], t: T, locale: string): string {
  return t('specs.cloudRun.steps.fact.tests', { passed: formatNumber(n.passed ?? 0, { locale }), total: formatNumber(n.total ?? 0, { locale }) })
}

/** Why a step is not done, in words; null when nothing says it beside the step's own summary. */
export function reasonWords(step: Pick<CloudRunStep, 'reason' | 'numbers' | 'state' | 'summary'>, t: T, locale: string): string | null {
  if (step.reason === null || step.reason === 'not_set_up' || (step.summary && SAID_BY_SUMMARY.has(step.reason))) return null
  if (step.reason !== 'tests_failed') return t(REASONS[step.reason])
  const { failed = 0, total = 0 } = step.numbers
  return failed > 0
    ? t('specs.cloudRun.steps.reason.testsFailed', { n: formatNumber(failed, { locale }), total: formatNumber(total, { locale }) })
    : t('specs.cloudRun.steps.reason.noneRan')
}

/** What nobody could look at before the change was ready, though this project has the step: the second agent, the tests, the running application. */
export const uncheckedSteps = (steps: readonly CloudRunStep[]): CloudRunStep[] =>
  steps.filter((step) => step.state === 'not_possible' && step.reason !== 'not_set_up' && (step.step === 'check' || step.step === 'tests' || step.step === 'try'))

/** The heading of a step on the page. A plan that nobody read for is no "Two agents read first". */
export function stepTitle(step: CloudRunStep, t: T, locale: string): string {
  if (step.step === 'plan') {
    const readers = Math.max(step.numbers.readers ?? 0, 2)
    return step.state === 'done' || step.state === 'running' ? t('specs.cloudRun.steps.title.plan', { count: readers, n: formatNumber(readers, { locale }) }) : t(STEP_NAMES.plan)
  }
  if (step.step === 'build') return t('specs.cloudRun.steps.title.build')
  if (step.step === 'check') return t('specs.cloudRun.steps.title.check')
  if (step.step === 'try') return t('specs.cloudRun.steps.title.try')
  return t(STEP_NAMES[step.step])
}

/** Beside a step's title: its time, and how often it was done when more than once. */
export function stepTime(step: CloudRunStep, now: number, t: T, locale: string): string {
  if (step.startedAt === null && !isAgain(step)) return ''
  const time = timeWords(secondsOf(step, now), t, locale, 'short')
  const rounds = step.numbers.rounds ?? 1
  return rounds > 1 ? t('specs.cloudRun.steps.timeAndRounds', { time, count: rounds, n: formatNumber(rounds, { locale }) }) : time
}

/** One line on what the agents do at this moment: "Now: 14 of 22 tests pass". `steps`: those of the round, for what a build puts right. */
export function nowWords(step: CloudRunStep | null, t: T, locale: string, steps: readonly CloudRunStep[] = []): string {
  if (!step) return t('specs.cloudRun.now.working')
  if (step.step === 'build') {
    const again = (name: CloudRunStepName) => steps.find((other) => other.step === name && other.state === 'waits')?.numbers
    if (counted(again('try')?.findings)) return t('specs.cloudRun.now.fixTried')
    if (counted(again('check')?.left)) return t('specs.cloudRun.now.fixFound')
  }
  const { files, total } = step.numbers
  if (step.step === 'build' && counted(files)) return t('specs.cloudRun.now.buildFiles', { count: files, n: formatNumber(files, { locale }) })
  if (step.step === 'tests' && counted(total)) return t('specs.cloudRun.now.testsCounted', { passed: formatNumber(step.numbers.passed ?? 0, { locale }), total: formatNumber(total, { locale }) })
  return t(({
    plan: 'specs.cloudRun.now.plan',
    build: 'specs.cloudRun.now.build',
    check: 'specs.cloudRun.now.check',
    tests: 'specs.cloudRun.now.tests',
    try: 'specs.cloudRun.now.try',
    pull_request: step.reason === 'awaits_pull_request' ? 'specs.cloudRun.steps.reason.awaitsPullRequest' : 'specs.cloudRun.now.pullRequest',
  } as const)[step.step])
}

/* ---- the models ---- */

const MODEL_ROLES: Readonly<Record<CloudRunStepModel['role'], string>> = {
  builder: 'specs.cloudRun.models.role.builder',
  checker: 'specs.cloudRun.models.role.checker',
  readers: 'specs.cloudRun.models.role.readers',
  tester: 'specs.cloudRun.models.role.tester',
  summary: 'specs.cloudRun.models.role.summary',
}

export interface StepModel {
  /** "Strong model, $1.50"; with the agent before it where more than one worked on the step: "Readers: Recommended model, $0.10". */
  words: string
  /** The name of the model, for the tooltip: nothing else on the page needs it. */
  tip: string
}

/** CWK-7: which model did a step, by the word that stands for it, and what it cost. Nothing for a run that did not say. */
export function modelsOf(step: Pick<CloudRunStep, 'models'>, t: T, locale: string): StepModel[] {
  const isShared = new Set(step.models.map((one) => one.role)).size > 1
  return step.models.map((one) => {
    const model = one.kind ? t('specs.cloudRun.models.word', { word: t(MODEL_KIND_NAMES[one.kind]) }) : t('specs.cloudRun.models.own')
    // A model whose price nobody knows says nothing rather than "$0"
    const said = one.costUsd ? t('specs.cloudRun.models.cost', { model, cost: dollars(one.costUsd, locale) }) : model
    return {
      words: isShared ? t('specs.cloudRun.models.by', { who: t(MODEL_ROLES[one.role]), model: said }) : said,
      tip: one.insteadOf ? t('specs.modelWord.tipInstead', { model: one.model, insteadOf: one.insteadOf.model }) : one.model,
    }
  })
}

/** The model of a step did not answer, so another one went on. */
export const lacksAnswer = (step: Pick<CloudRunStep, 'models'>): boolean => step.models.some((one) => one.insteadOf?.why === 'no_answer')

/** The models that were chosen and are no longer offered, each with the one that does its work: said once for the run, not at each of its steps. */
export function replacedWords(run: Pick<CloudRun, 'replacedModels' | 'steps'>, t: T): string[] {
  const met = run.steps.flatMap((step) => step.models.flatMap(({ model, insteadOf }) => (insteadOf?.why === 'not_offered' ? [{ model, insteadOf: insteadOf.model }] : [])))
  return [...new Set([...run.replacedModels, ...met].map((one) => t('specs.modelWord.tipInstead', { ...one })))]
}
/** The word that the run works by is worth a line: somebody chose one, or its steps say which model did them. */
export const showsModel = (run: Pick<CloudRun, 'model' | 'steps'>): boolean => run.model !== 'recommended' || run.steps.some((step) => step.models.some((one) => one.kind !== null))

/* ---- the run ---- */

/** The run's pull request as the item knows it; null while it does not. */
export type PullRequestState = 'open' | 'draft' | 'merged' | 'closed' | null

/**
 * The part of a pull request's address that says which one it is. The run has it from the workspace and the item from the Git host: capital
 * letters may differ, and the host where a server has two names.
 */
const pathOf = (url: string | null): string | null => (url && URL.canParse(url) ? new URL(url).pathname.replace(/\/+$/, '').toLowerCase() : null)

export function pullRequestStateOf(item: Pick<WorkItemDetail, 'links'> | null, run: Pick<CloudRun, 'prUrl'>): PullRequestState {
  const path = pathOf(run.prUrl)
  const link = path === null ? undefined : item?.links.find((l) => l.kind === 'pull_request' && pathOf(l.ref.url) === path)
  return link?.kind === 'pull_request' ? link.ref.state : null
}

/** What the run is for the person who reads it. */
export type RunStage = 'waits' | 'starting' | 'works' | 'asks' | 'ready' | 'merged' | 'closed' | 'finished' | 'stopped' | 'failed'

export function stageOf(run: CloudRun, now: number, pullRequest: PullRequestState = null): RunStage {
  switch (run.status) {
    case 'queued':
      return waitsForWork(run) || waitsForRoom(run) ? 'waits' : 'starting'
    case 'starting':
      return 'starting'
    case 'needs_you':
      return 'asks'
    case 'running':
      return waitsForOthers(run, now) ? 'waits' : waitsForTurn(run) ? 'starting' : 'works'
    case 'finished':
      if (threadGoesOn(run) === 'asks') return 'asks'
      if (threadGoesOn(run) === 'works') return 'works'
      if (pullRequest === 'merged' || pullRequest === 'closed') return pullRequest
      return run.prUrl ? 'ready' : 'finished'
    case 'stopped':
      return 'stopped'
    default:
      return 'failed'
  }
}

/** A person who asks for a change is told when less than a fifth of the limit is left: the agent stops there and asks. */
export const isNearLimit = (run: Pick<CloudRun, 'seesCosts' | 'spentUsd' | 'budgetUsd'>): boolean => run.seesCosts && (run.spentUsd ?? 0) >= run.budgetUsd * 0.8

/** The Git host on which a person merges, by the way it writes the address of a pull request, on any server. */
export function pullRequestHost(url: string): 'GitHub' | 'GitLab' | 'Azure DevOps' | 'Bitbucket' | null {
  if (/\/merge_requests\/\d/.test(url)) return 'GitLab'
  if (/\/pullrequest\/\d/i.test(url)) return 'Azure DevOps'
  if (/\/pull-requests\/\d/.test(url)) return 'Bitbucket'
  return /\/pull\/\d/.test(url) ? 'GitHub' : null
}

/** The number in the address of a pull request, or null for a Git host that writes it in another way. */
export const pullRequestNumber = (url: string): string | null => /\/(?:pull|pulls|pull-requests|pullrequest|merge_requests)\/(\d+)\/?(?:[?#].*)?$/.exec(url)?.[1] ?? null

/** Who or what started it, for a sentence that begins with the item: "started by Olivia Owner". */
export function startedWords(run: Pick<CloudRun, 'source' | 'requestedBy' | 'requestedByName' | 'startedByLabel'>, t: T): string {
  // CWK-6: the label says more than the automation it belongs to
  if (run.startedByLabel) return t('specs.cloudRun.page.startedByLabel', { label: run.startedByLabel.label })
  if (run.source === 'automation') return t('specs.cloudRun.page.startedByAutomation')
  return t('specs.cloudRun.page.startedBy', { name: (run.requestedBy && run.requestedByName) || t('specs.cloudRun.panel.deletedUser') })
}

/** The heading of the box. */
export const STAGE_TITLES: Readonly<Record<RunStage, string>> = {
  waits: 'specs.cloudRun.box.waits',
  starting: 'specs.cloudRun.box.starting',
  works: 'specs.cloudRun.box.works',
  asks: 'specs.cloudRun.box.asks',
  ready: 'specs.cloudRun.box.built',
  merged: 'specs.cloudRun.box.built',
  closed: 'specs.cloudRun.box.built',
  finished: 'specs.cloudRun.box.finished',
  stopped: 'specs.cloudRun.box.stopped',
  failed: 'specs.cloudRun.box.failed',
}

/** The chip beside the title of the run's page. */
export const STAGE_CHIPS: Readonly<Record<RunStage, { key: string; tone: 'neutral' | 'accent' | 'good' | 'wait' | 'bad' }>> = {
  waits: { key: 'specs.cloudRun.status.held', tone: 'neutral' },
  starting: { key: 'specs.cloudRun.status.starting', tone: 'accent' },
  works: { key: 'specs.cloudRun.status.running', tone: 'accent' },
  asks: { key: 'specs.cloudRun.status.needsYou', tone: 'wait' },
  ready: { key: 'specs.cloudRun.page.ready', tone: 'good' },
  merged: { key: 'specs.cloudRun.page.merged', tone: 'good' },
  closed: { key: 'specs.cloudRun.page.closed', tone: 'neutral' },
  finished: { key: 'specs.cloudRun.status.finished', tone: 'neutral' },
  stopped: { key: 'specs.cloudRun.status.stopped', tone: 'neutral' },
  failed: { key: 'specs.cloudRun.status.failed', tone: 'bad' },
}
