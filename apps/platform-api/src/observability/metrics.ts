/**
 * Counters, gauges and histograms with Prometheus text output (exposition format 0.0.4), served on the internal
 * listener only. Labels hold route ids, methods and status codes, never raw paths, ids or client addresses.
 */

type Labels = Record<string, string>

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"')
}

function escapeHelp(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')
}

function formatLabels(labelNames: readonly string[], values: readonly string[], extra?: [string, string]): string {
  const parts = labelNames.map((name, i) => `${name}="${escapeLabelValue(values[i] ?? '')}"`)
  if (extra) parts.push(`${extra[0]}="${escapeLabelValue(extra[1])}"`)
  return parts.length > 0 ? `{${parts.join(',')}}` : ''
}

function formatNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Infinity) return '+Inf'
  if (value === -Infinity) return '-Inf'
  return String(value)
}

const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/
const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/

/** Most label combinations one metric keeps; beyond this new combinations are folded into one `overflow` series. */
const MAX_SERIES = 10_000

/** What a registered metric is, for OPS-04's catalogue tests (`MetricsRegistry.describe`). */
export interface MetricDescription {
  name: string
  kind: 'counter' | 'gauge' | 'histogram'
  help: string
  labelNames: readonly string[]
  /** Upper bounds of a histogram's buckets. */
  buckets?: readonly number[]
}

interface Metric {
  readonly name: string
  render(): string
  describe(): MetricDescription
}

abstract class LabeledMetric<T> implements Metric {
  protected readonly series = new Map<string, { values: string[]; state: T }>()

  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: readonly string[],
  ) {
    if (!METRIC_NAME.test(name)) throw new Error(`Invalid metric name: ${name}`)
    for (const label of labelNames) if (!LABEL_NAME.test(label)) throw new Error(`Invalid label name: ${label}`)
  }

  protected entry(labels: Labels | undefined, init: () => T): T {
    const values = this.labelNames.map((name) => String(labels?.[name] ?? ''))
    let key = values.join('\u0000')
    let found = this.series.get(key)
    if (!found && this.series.size >= MAX_SERIES) {
      const overflow = this.labelNames.map(() => 'overflow')
      key = overflow.join('\u0000')
      found = this.series.get(key)
      if (!found) {
        found = { values: overflow, state: init() }
        this.series.set(key, found)
      }
    }
    if (!found) {
      found = { values, state: init() }
      this.series.set(key, found)
    }
    return found.state
  }

  abstract render(): string

  describe(): MetricDescription {
    return { name: this.name, kind: this.kind, help: this.help, labelNames: this.labelNames, ...(this instanceof Histogram ? { buckets: this.buckets } : {}) }
  }

  protected abstract readonly kind: MetricDescription['kind']
}

export class Counter extends LabeledMetric<{ value: number }> {
  protected readonly kind = 'counter' as const
  private collector: (() => number) | null = null

  inc(labels?: Labels, value = 1): void {
    if (!Number.isFinite(value) || value < 0) return
    this.entry(labels, () => ({ value: 0 })).value += value
  }

  /**
   * Read a total that something else keeps (unlabelled counters only), when /metrics is scraped; the value only ever
   * rises, so a reading below the last one (it cannot happen for the process's CPU time) is ignored.
   */
  collect(fn: () => number): this {
    this.collector = fn
    return this
  }

  get(labels?: Labels): number {
    const values = this.labelNames.map((name) => String(labels?.[name] ?? ''))
    return this.series.get(values.join('\u0000'))?.state.value ?? 0
  }

  render(): string {
    if (this.collector) {
      const total = this.collector()
      const state = this.entry(undefined, () => ({ value: 0 }))
      if (Number.isFinite(total) && total >= state.value) state.value = total
    }
    const lines = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} counter`]
    for (const { values, state } of this.series.values()) {
      lines.push(`${this.name}${formatLabels(this.labelNames, values)} ${formatNumber(state.value)}`)
    }
    return lines.join('\n')
  }
}

export class Gauge extends LabeledMetric<{ value: number }> {
  protected readonly kind = 'gauge' as const
  private collector: (() => number) | null = null
  private eachCollector: (() => Iterable<{ labels: Labels; value: number }>) | null = null

  set(value: number, labels?: Labels): void {
    this.entry(labels, () => ({ value: 0 })).value = value
  }

  inc(labels?: Labels, value = 1): void {
    this.entry(labels, () => ({ value: 0 })).value += value
  }

  dec(labels?: Labels, value = 1): void {
    this.entry(labels, () => ({ value: 0 })).value -= value
  }

  get(labels?: Labels): number {
    const values = this.labelNames.map((name) => String(labels?.[name] ?? ''))
    return this.series.get(values.join('\u0000'))?.state.value ?? 0
  }

  /** Read the value when /metrics is scraped (unlabelled gauges only). */
  collect(fn: () => number): this {
    this.collector = fn
    return this
  }

  /** The same for a gauge with labels. A series that `fn` no longer names stands at 0. */
  collectEach(fn: () => Iterable<{ labels: Labels; value: number }>): this {
    this.eachCollector = fn
    return this
  }

  render(): string {
    if (this.collector) this.set(this.collector())
    if (this.eachCollector) {
      for (const { state } of this.series.values()) state.value = 0
      for (const { labels, value } of this.eachCollector()) this.set(value, labels)
    }
    const lines = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} gauge`]
    for (const { values, state } of this.series.values()) {
      lines.push(`${this.name}${formatLabels(this.labelNames, values)} ${formatNumber(state.value)}`)
    }
    return lines.join('\n')
  }
}

export class Histogram extends LabeledMetric<{ counts: number[]; sum: number; count: number }> {
  protected readonly kind = 'histogram' as const
  readonly buckets: readonly number[]

  constructor(name: string, help: string, labelNames: readonly string[], buckets: readonly number[]) {
    super(name, help, labelNames)
    if (labelNames.includes('le')) throw new Error('Histogram label "le" is reserved')
    this.buckets = [...buckets].sort((a, b) => a - b)
  }

  observe(labels: Labels | undefined, value: number): void {
    if (!Number.isFinite(value)) return
    const state = this.entry(labels, () => ({ counts: this.buckets.map(() => 0), sum: 0, count: 0 }))
    for (let i = 0; i < this.buckets.length; i++) {
      if (value <= (this.buckets[i] as number)) state.counts[i] = (state.counts[i] as number) + 1
    }
    state.sum += value
    state.count += 1
  }

  /** What was observed under these labels so far, for tests. */
  observed(labels: Labels): { count: number; sum: number } {
    const { count, sum } = this.entry(labels, () => ({ counts: this.buckets.map(() => 0), sum: 0, count: 0 }))
    return { count, sum }
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} histogram`]
    for (const { values, state } of this.series.values()) {
      this.buckets.forEach((bound, i) => {
        lines.push(`${this.name}_bucket${formatLabels(this.labelNames, values, ['le', formatNumber(bound)])} ${state.counts[i]}`)
      })
      lines.push(`${this.name}_bucket${formatLabels(this.labelNames, values, ['le', '+Inf'])} ${state.count}`)
      lines.push(`${this.name}_sum${formatLabels(this.labelNames, values)} ${formatNumber(state.sum)}`)
      lines.push(`${this.name}_count${formatLabels(this.labelNames, values)} ${state.count}`)
    }
    return lines.join('\n')
  }
}

export class MetricsRegistry {
  private readonly metrics = new Map<string, Metric>()

  private add<M extends Metric>(metric: M): M {
    if (this.metrics.has(metric.name)) throw new Error(`Metric registered twice: ${metric.name}`)
    this.metrics.set(metric.name, metric)
    return metric
  }

  counter(name: string, help: string, labelNames: readonly string[] = []): Counter {
    return this.add(new Counter(name, help, labelNames))
  }

  gauge(name: string, help: string, labelNames: readonly string[] = []): Gauge {
    return this.add(new Gauge(name, help, labelNames))
  }

  histogram(name: string, help: string, labelNames: readonly string[], buckets: readonly number[]): Histogram {
    return this.add(new Histogram(name, help, labelNames, buckets))
  }

  /** Every registered metric, in registration order. */
  describe(): MetricDescription[] {
    return [...this.metrics.values()].map((m) => m.describe())
  }

  /** Prometheus text exposition format 0.0.4. */
  render(): string {
    return `${[...this.metrics.values()].map((m) => m.render()).join('\n')}\n`
  }
}

export const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

/** Request duration buckets, 5 ms to 10 s. */
export const HTTP_DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const

/** The metrics of the HTTP layer, created once per registry. */
export interface HttpMetrics {
  registry: MetricsRegistry
  requestsTotal: Counter
  requestDuration: Histogram
  inFlight: Gauge
  rateLimitRefusals: Counter
  /** Calls of routes marked `deprecated` (PLT-14 step 12), by route id. */
  deprecatedCalls: Counter
  /** Stored answers sent again for a repeated Idempotency-Key, by route id (PLT-13). */
  idempotencyReplays: Counter
  /** 409 answers to an Idempotency-Key, by route id and reason (`idempotency_key_reused`, `idempotency_in_progress`). */
  idempotencyConflicts: Counter
  /** Sign-ins by outcome: `succeeded` or the `/sign-in?error=` code (PLT-03). */
  authSignIns: Counter
  /**
   * Codes of the sign-in by email, by what became of them (ADR 0013): `sent`, `suppressed` and `send_failed` when one
   * is asked for; `wrong`, `expired`, `attempts` and `no_request` when one is typed (a code that signs the person in
   * counts in `auth_sign_in_total`).
   */
  authEmailCodes: Counter
  /** Active sessions, sampled every minute by the api role (PLT-03). */
  authSessionsActive: Gauge
  /** OPS-04: the database server's own numbers, sampled every 30 s by the api role (database.ts `startDbServerSampler`). */
  dbServer: DbServerMetrics
  /** Time the sign-in callback spends itself, without the provider's answers (PLT-03). */
  authCallbackDuration: Histogram
  /** Decisions of `authorize()`, by action and `allowed` (`true` or `false`) (PLT-04). */
  authzDecisions: Counter
  /** Feature flag evaluations, by flag key and result (`on`, `off`); never by organisation (OPS-16). */
  flagEvaluations: Counter
  /** Failed reads of the stored flag rules; the last values stay in use (OPS-16). */
  flagRefreshFailures: Counter
  unhandledRejections: Counter
  /** Reads that found a kill switch's rules changed, by flag; each instance counts its own (OPS-16's alert). */
  flagKillSwitchChanges: Counter
  /** Decryptions of organisation data (secrets, workspace keys, encryptForOrg values), by outcome (PLT-09). */
  secretsDecrypt: Counter
  /** When a key rotation last succeeded, by kind (`signing`), in seconds since the epoch (PLT-09). */
  keysRotationLastSuccess: Gauge
  /** GitHub webhook deliveries, by event and outcome: on receipt `accepted`, `duplicate`, `requeued`, `signature_invalid`, `bad_request`; when the job ends `done`, `ignored`, `failed`, `dead` (PLT-05). */
  githubWebhooks: Counter
  /** Calls to sources with a person's own sign-in (CTL-7), by what came of them. */
  personSourceCalls: Counter
  /** Calls to GitHub's API, by endpoint id and status (`error` for no answer) (PLT-05). */
  githubApiRequests: Counter
  /** `x-ratelimit-remaining` of GitHub's last answer, by installation (GitHub's id; `app` for App JWT calls) (PLT-05). */
  githubRateLimitRemaining: Gauge
  /** Installation tokens handed out, by permission set and whether the cache had it (PLT-05). */
  githubTokensIssued: Counter
  /** Workspaces in state `running`, by resource class, set by every reconciler pass (PLT-07). */
  runnersRunning: Gauge
  /** OPS-04: workspaces in each lifecycle state but `deleted`, set by every reconciler pass (the runners dashboard). */
  runnersByState: Gauge
  /** Seconds from a workspace's first runner instance to `running` (PLT-07). */
  runnerStartSeconds: Histogram
  /** Seconds from a wake (or crash restart) to `running` (PLT-07). */
  runnerWakeSeconds: Histogram
  /** Workspaces in our cloud that ended `failed`, by reason (`start_timeout`, `crash_loop`, `provider_error`, `quota`) (PLT-07). */
  runnerFailures: Counter
  /** Crash restarts of runners (PLT-07). */
  runnerRestarts: Counter
  /** Runners removed by the orphan clean-up (PLT-07). */
  runnerOrphansRemoved: Counter
  /** Workspaces of every organisation that hold a runner, the count the cap compares (OPS-13, `runners.capacity` every minute). */
  capacityRunningRunners: Gauge
  /** `PLATFORM_MAX_RUNNING_RUNNERS`, so alerts can compare the count with it (OPS-13). */
  capacityMaxRunningRunners: Gauge
  /** Creates, starts and wakes refused with 503 `capacity_full` (OPS-13). */
  capacityRejected: Counter
  /** TIM-4: requests that wait in line for a workspace, in every organisation, and how long the oldest one has waited. */
  lineWaiting: Gauge
  lineOldestWait: Gauge
  /** How long each request waited until it had its workspace, by kind of work. */
  lineWaited: Histogram
  /** Copies of a workspace's disk for its threads (MCH-1), by outcome: `ready`, `retried` or `failed`. */
  threadCopies: Counter
  /** How long a workspace stood still for each of them. */
  threadCopyHeld: Histogram
  /** Runner provider calls that threw, by method (PLT-07). */
  runnerProviderErrors: Counter
  /** `register` calls by outcome: `ok` or the refusal reason (PLT-15). */
  runnerRegister: Counter
  /** Runner credentials refused, by reason, on every runner route (PLT-15). */
  runnerCredentialsRefused: Counter
  runnerEvents: Counter
  runnerEventsRejected: Counter
  /** PLT-15: calls of a platform service to a runner (`callRunner`, `subscribeRunner`), by service, channel and outcome. */
  runnerPlatformCalls: Counter
  /** PLT-15: stopped workspaces woken by a GitHub event they watch, and the wakes held back (`woken`, `limited`, `refused`). */
  runnerGitHubWakes: Counter
  /** Seconds since the oldest last heartbeat of a running runner instance (PLT-15; set by `runner.idle_check`). */
  runnerHeartbeatAge: Gauge
  /** OPS-11: when the runner CA (RUNNER_TLS_CA_FILE, signing with RUNNER_TLS_CA_KEY_FILE) expires; 0 while its files do not load (kubernetes provider only). */
  runnerTlsCaExpiry: Gauge
  /** `specs_limit_reached_total{limit}` (SPC-01). */
  specsLimitReached: Counter
  /** `specs_activity_jobs_enqueued_total{subscriber}` (SPC-01): `onSpecsActivity` jobs enqueued by changes. */
  specsActivityJobsEnqueued: Counter
  /** SPC-04: suggestions created by source, decided by decision, outdated, anchors not found or ambiguous, decisions not applied. */
  specsSuggestionsCreated: Counter
  specsSuggestionsDecided: Counter
  specsSuggestionsOutdated: Counter
  specsSuggestionsAnchorFailures: Counter
  specsSuggestionsApplyFailures: Counter
  specsSuggestionsPaused: Counter
  /** SAG-01: agent jobs by kind and final status, their duration and cost, and requests refused at a limit. */
  specsAgentJobs: Counter
  specsAgentJobDuration: Histogram
  specsAgentJobCost: Histogram
  specsAgentLimitRefusals: Counter
  /** SAG-01: failed agent jobs by error code (the alert's share of runner_unavailable, turn_failed and lost). */
  specsAgentJobFailures: Counter
  specsStatusProposals: Counter
  /**
   * SAG-09: Ask the agent turns that ended, by outcome (done, failed, canceled, cost_limit, timeout); the seconds to the
   * first text and to the end of a turn; what a turn cost; the event streams open on this instance.
   */
  specsAgentChatTurns: Counter
  specsAgentChatWriting: Counter
  specsAgentChatFirstToken: Histogram
  specsAgentChatTurnSeconds: Histogram
  specsAgentChatCost: Histogram
  specsAgentChatSseConnections: Gauge
  studioAssistantSseConnections: Gauge
  /** SAG-09: proposals of Ask the agent answers a person applied, by kind (suggestion, work_items). */
  specsAgentChatProposalsApplied: Counter
  specsAgentChatToolsUnreachable: Counter
  /** SAG-06: drift checks that completed (by conclusion), their time from queued to completed, and their GitHub writes. */
  driftChecks: Counter
  driftCheckSeconds: Histogram
  driftGithubRequests: Counter
  /** PRQ-1: automatic reviews of pull requests that ended, what they found, and their time. */
  pullRequestReviews: Counter
  pullRequestReviewSeconds: Histogram
  pullRequestReviewFindings: Counter
  /** PRQ-9: approvals by a rule. */
  pullRequestApprovals: Counter
  /** SCN-2: searches of whole repositories whose work ended or stands still, and what became of what the agents claimed. */
  codeSearches: Counter
  codeSearchClaims: Counter
  publicCodeChecks: Counter
  /** SAG-05: feedback items stored (by source), public form posts refused (by reason), and the public form's answer time. */
  feedbackItems: Counter
  feedbackFormRejected: Counter
  /** BTN-1: messages of customers' own applications refused, by reason. */
  feedbackApplicationRejected: Counter
  /** AUT-1: messages to addresses of tasks by what became of them, how long an answer took, and from a message to its run. */
  taskMessages: Counter
  taskMessageSeconds: Histogram
  taskStartSeconds: Histogram
  /** BTN-4: what became of each alarm, and the calls that were refused. */
  feedbackAlarms: Counter
  feedbackAlarmsRejected: Counter
  feedbackFormSeconds: Histogram
  /** SAG-01: organisations refused at the day's agent cost limit in the last hour, on this instance. */
  specsAgentDailyCostOrgs: Gauge
  /** SAG-04: automation runs that ended (by trigger, action and status), skips by reason, schedule lag, webhook sends. */
  automationRuns: Counter
  automationSkips: Counter
  automationLabelStarts: Counter
  automationSchedulerLag: Histogram
  automationWebhookRequests: Counter
  /** HND-02: cloud runs that ended (by outcome and source), the time to start, the runner events and the limit refusals. */
  handoffCloudRuns: Counter
  handoffCloudRunStartSeconds: Histogram
  handoffSyncEvents: Counter
  handoffStepEvents: Counter
  handoffTries: Counter
  handoffBudgetRefusals: Counter
  coworkThreads: Counter
  coworkThreadStartSeconds: Histogram
  coworkThreadCalls: Counter
  coworkWaitingSeconds: Gauge
  coworkThreadEvents: Counter
  /** SPC-05: comments created by source, threads orphaned, comments refused by reason. */
  specsCommentsCreated: Counter
  specsCommentThreadsOrphaned: Counter
  specsCommentsRefused: Counter
  /** SAG-07: code index refresh jobs by result, searches by result, and how long a search took. */
  codeIndexRefreshJobs: Counter
  codeIndexSearches: Counter
  codeIndexSearchSeconds: Histogram
  /** SPC-02, live co-editing of this instance: open sockets, open rooms, refused updates, closes and the group commit. */
  specsCollabConnections: Gauge
  specsCollabRooms: Gauge
  specsCollabRejected: Counter
  specsCollabCloses: Counter
  specsCollabPersistLatency: Histogram
  specsCollabPersistFailures: Counter
  /** SPC-02 M2: the Markdown copy of a room (time of one, and failures). */
  specsCollabMaterialize: Histogram
  specsCollabMaterializeFailures: Counter
  specsCollabFanoutLatency: Histogram
  specsCollabFanoutConnected: Gauge
  specsCollabMessages: Counter
  /** SPC-08: the checks route's cache hits and misses, runs stopped after 2 s, and findings by code (once per revision). */
  specsChecksCache: Counter
  specsChecksStopped: Counter
  specsChecksFindings: Counter
  /** SPC-07: approve calls by result, reopens by cause, and how long an approval took (the version write included). */
  specsPhaseApprovals: Counter
  /** SPC-10: syncs of a `tasks.md` with its work items, their failures and conflicts, and items generated from task lines. */
  specsWorkItemsSyncSeconds: Histogram
  specsWorkItemsSyncConflicts: Counter
  specsWorkItemsSyncFailures: Counter
  specsWorkItemsGenerated: Counter
  specsWorkItemsTotal: Gauge
  /** SPC-11: bulk edits and the items they named (their ratio is the mean size), moves refused as stale, and saved views whose stored query no longer parses. */
  specsWorkItemsBulkEdits: Counter
  specsWorkItemsBulkItems: Counter
  specsWorkItemsMoveConflicts: Counter
  specsViewsOutdated: Counter
  /** SPC-12: GitHub deliveries the pull request sync took, its GraphQL reads, delivery-to-item latency and reconciliation fixes. */
  specsPrSyncDeliveries: Counter
  specsPrSyncLatency: Histogram
  specsPrSyncGraphqlCalls: Counter
  specsPrSyncHostReads: Counter
  specsPrSyncCorrections: Counter
  specsPhaseReopens: Counter
  specsApprovalDuration: Histogram
  specsCollabUpdateBytes: Counter
  specsCollabApplyLatency: Histogram
  specsCollabPropagation: Histogram
  specsCollabBufferedBytes: Gauge
  /** SPC-06: versions written by kind, and versions the retention job deleted. */
  specsVersionsWritten: Counter
  specsVersionsPruned: Counter
  specsVersionRestores: Counter
  specsVersionsCompareSeconds: Histogram
  /** SPC-13: exports to a repository by result, and their seconds from the request to the pull request. */
  specsRepoExports: Counter
  specsRepoExportSeconds: Histogram
  specsRepoImports: Counter
  specsRepoImportFiles: Counter
  specsRepoConflicts: Counter
  /** SPC-09: link checks (seconds, by result), their GitHub calls, the tree cache, and the statuses they gave. */
  specsLinkCheckSeconds: Histogram
  specsLinkCheckGithubCalls: Counter
  /** RPO-2.1: the same for GitLab (the pages of a kept file list are not counted here). */
  specsLinkCheckGitlabCalls: Counter
  specsLinkCheckAzureCalls: Counter
  specsLinkCheckBitbucketCalls: Counter
  specsLinkTreeCache: Counter
  specsLinkStatuses: Counter
  /** SAG-02: finished ingests of knowledge files by status (`ready`, `refused`, `failed`). */
  knowledgeIngest: Counter
  /** SAG-02: seconds to convert, check and index one knowledge file, by content type. */
  knowledgeIngestSeconds: Histogram
  /** DRD-1: notes of knowledge files' reading reports, each code once a file. */
  knowledgeReadingNotes: Counter
  knowledgeReconvert: Counter
  /** DRD-5: scanned pages by what became of them. */
  knowledgeRecognisedPages: Counter
  /** DRD-5: seconds of one scanned page. */
  knowledgeRecogniseSeconds: Histogram
  /** DRD-14: runs over recorded meetings by what became of them. */
  knowledgeRecordings: Counter
  /** DRD-14: seconds that one minute of a recording takes. */
  knowledgeRecordingPace: Histogram
  /** SAG-02: seconds of one knowledge search, by where it was asked (`rest`, `mcp`, `agent`). */
  knowledgeSearchSeconds: Histogram
  /** SAG-02: knowledge chunks in every organisation, sampled every minute by the worker. */
  knowledgeChunks: Gauge
  /** LNG-1.3: searches that could ask by meaning, by route and result: `used`, or words alone because the question's vector was `slow` or `unavailable`. */
  knowledgeSearchMeaning: Counter
  /** LNG-1.2: passages of files that miss vectors for the search by meaning, sampled with the one above. */
  knowledgePassagesWaiting: Gauge
  /** LNG-1.2: passages asked of the embedding model, by result (`stored`, `none`). */
  knowledgeEmbedPassages: Counter
  /** LNG-1.2: seconds the model took for one passage, on average over a batch. */
  knowledgeEmbedSeconds: Histogram
  /** SAG-02: files sent to the extract service, by result (`ok`, `refused`: it answered 422, `error`: 5xx or no answer). */
  knowledgeExtractRequests: Counter
  /** SRC-5: what the syncs of connected sources did with each original, the bytes they stored, how often a source asked them to wait, how their runs ended, and how late the worst source is. */
  knowledgeSyncItems: Counter
  knowledgeSyncBytes: Counter
  knowledgeSyncWaits: Counter
  knowledgeSyncRuns: Counter
  knowledgeSyncLate: Gauge
  /** JSY-1.1: what the readings of tickets did with each, how often they had to wait and why, and how they ended. */
  trackerTickets: Counter
  trackerWaits: Counter
  trackerRuns: Counter
  /** JSY-2.1: tickets applied to their work items, messages of Jira's webhooks, and looks at the webhooks that Nexgile made. */
  trackerChanges: Counter
  trackerSends: Counter
  trackerWebhooks: Counter
  ticketAgentNews: Counter
  ticketAgentComments: Counter
  coworkChatEvents: Counter
  coworkChatMessages: Counter
  knowledgeMails: Counter
  knowledgeThreads: Counter
  trackerWebhookChecks: Counter
  /** DSI-5 (specs/frames/read.ts, webhook.ts). */
  figmaReads: Counter
  figmaFrames: Counter
  figmaWebhooks: Counter
  /** SRC-17 (specs/publishing/job.ts). */
  specPublications: Counter
  /** SAG-03: Skills Library publishes, by result (`approved`, `pending`, `bundle_invalid`, `scan_blocked`). */
  skillsLibraryPublish: Counter
  /** SAG-03: bytes of each stored Skills Library bundle (its canonical tar). */
  skillsLibraryBundleBytes: Histogram
  /** SAG-03: answers of the two runner routes (`list`, `bundle`), by HTTP status. */
  skillsLibraryInternalRequests: Counter
  /** SPC-14: seconds from a source change (a document revision, a comment, a work item) to its search chunks being written. */
  specsSearchIndexLag: Histogram
  /** SPC-14: search chunks in every organisation, sampled every hour by the worker. */
  specsSearchChunks: Gauge
  /** SPC-14: searches that found nothing (the zero-result rate; never the words), by where they were asked: rest or mcp. */
  specsSearchResultsEmpty: Counter
  /** SPC-14: searches stopped at the 3 s statement timeout, by where they were asked. */
  specsSearchTimeouts: Counter
  residentMemory: Gauge
  /** OPS-08: the process's user and system CPU seconds, read at each scrape. */
  cpuSeconds: Counter
}

/** SAG-07: a code search is one or two runner calls; the runner answers within 30 s at most. */
/** SPC-07: an approve call's seconds (the target is 0.5 s at the 95th percentile with a 512 KB document). */
export const APPROVAL_DURATION_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 2, 5] as const
/** SPC-10's sync of a tasks.md, in milliseconds (a sync with a write-back is a few database round trips and one server change). */
export const WORK_ITEMS_SYNC_SECONDS_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] as const
/** `specs_pr_sync_latency_seconds` (SPC-12): the 5-second debounce window plus a GraphQL read, 0.5 s to 2 minutes. */
export const PR_SYNC_LATENCY_BUCKETS = [0.5, 1, 2, 5, 7.5, 10, 15, 30, 60, 120] as const
export const CODE_INDEX_SEARCH_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 35] as const
/** Buckets of the co-editing latencies, in seconds (SPC-02): 5 ms to 5 s. */
/** SAG-01: an agent job takes seconds to the job timeout (10 minutes by default). */
export const AGENT_JOB_DURATION_BUCKETS = [1, 5, 10, 20, 30, 60, 90, 120, 180, 300, 600, 900] as const
/** SAG-03: a skill bundle is a few kilobytes to 10 MB. */
export const SKILL_BUNDLE_BYTES_BUCKETS = [4096, 16_384, 65_536, 262_144, 1_048_576, 2_097_152, 5_242_880, 10_485_760, 11_534_336] as const
/** Drift checks: seconds to an hour (the agent job takes most of it; SAG-06 promises 10 minutes). */
export const DRIFT_CHECK_BUCKETS = [1, 5, 15, 30, 60, 120, 300, 600, 1200, 3600] as const
/** The public feedback form's answers (SAG-05: p95 under 0.5 s). */
export const FEEDBACK_FORM_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5] as const
/** SAG-09: the first text of an Ask the agent answer (5 s at p95 on a woken runner), and the whole turn (3 minutes at most). */
export const AGENT_CHAT_FIRST_TOKEN_BUCKETS = [0.25, 0.5, 1, 2, 3, 5, 7.5, 10, 20, 30, 60] as const
/** SPC-14: the index lag target is 5 s at the 95th percentile; the alert fires past 30 s. */
export const SEARCH_INDEX_LAG_BUCKETS = [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 30, 60, 300, 900] as const
export const AGENT_CHAT_TURN_BUCKETS = [1, 2, 5, 10, 20, 30, 60, 90, 120, 180, 300] as const
/** SAG-01: a job's cost against the default cap of 1 US dollar. */
export const AGENT_JOB_COST_BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5] as const
/** SAG-04: from a schedule's due time to its run, 1 second to an hour (the target is a minute at p99). */
export const AUTOMATION_SCHEDULER_LAG_BUCKETS = [1, 5, 10, 30, 60, 120, 300, 600, 1800, 3600] as const
/** HND-02: from Run in cloud to the thread running, in seconds (a running runner answers in a few; waking one takes up to its start timeout). */
export const HANDOFF_START_BUCKETS = [0.5, 1, 2, 5, 10, 20, 30, 60, 90, 120, 180, 300] as const
/** AUT-1: from a message to its run: at once in a workspace that is up, a minute or two to wake one. What waited longer than an hour, where no workspace can run, is above the last one. */
export const TASK_START_BUCKETS = [0.5, 1, 2, 5, 10, 30, 60, 120, 300, 900, 3600] as const
export const COLLAB_LATENCY_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5] as const
/** `specs_collab_propagation_seconds` (SPC-02, OPS-04's "Specs edit propagation" SLO): the buckets the issue names, 10 ms to 5 s. */
export const COLLAB_PROPAGATION_BUCKETS = [0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5] as const

/** Buckets of runner start and wake times, in seconds. */
export const RUNNER_START_BUCKETS = [1, 2, 5, 10, 20, 30, 45, 60, 90, 120, 180, 300] as const

/** OPS-04: `HttpMetrics.dbServer`. */
export interface DbServerMetrics {
  connections: Gauge
  maxConnections: Gauge
  databaseSize: Gauge
  storageLimit: Gauge
  startTime: Gauge
  inRecovery: Gauge
}

export function createHttpMetrics(registry = new MetricsRegistry()): HttpMetrics {
  return {
    registry,
    requestsTotal: registry.counter('http_requests_total', 'HTTP requests answered, by route id, method and status.', ['route', 'method', 'status']),
    requestDuration: registry.histogram(
      'http_request_duration_seconds',
      'Time to answer an HTTP request, by route id and method.',
      ['route', 'method'],
      HTTP_DURATION_BUCKETS,
    ),
    inFlight: registry.gauge('http_requests_in_flight', 'HTTP requests being handled now.'),
    rateLimitRefusals: registry.counter('rate_limit_refusals_total', 'Requests refused with 429 by a rate limit, by route id.', ['route']),
    deprecatedCalls: registry.counter('api_deprecated_calls_total', 'Calls of a deprecated route (it answers with Deprecation and Sunset headers), by route id.', ['route']),
    idempotencyReplays: registry.counter('idempotency_replays_total', 'Stored answers replayed for a repeated Idempotency-Key, by route id.', ['route']),
    idempotencyConflicts: registry.counter('idempotency_conflicts_total', 'Requests refused with 409 for an Idempotency-Key, by route id and reason.', ['route', 'reason']),
    authSignIns: registry.counter('auth_sign_in_total', 'Sign-ins by outcome: succeeded, or the /sign-in?error= code.', ['outcome']),
    authEmailCodes: registry.counter('auth_email_codes_total', 'Codes of the sign-in by email, by outcome: sent, suppressed, send_failed, wrong, expired, attempts, no_request.', ['outcome']),
    authSessionsActive: registry.gauge('auth_sessions_active', 'Active sessions (not revoked, not expired), sampled every minute.'),
    dbServer: {
      connections: registry.gauge('db_server_connections', 'Client connections the database server holds now (every client, not only this instance).'),
      maxConnections: registry.gauge('db_server_max_connections', "The database server's max_connections setting."),
      databaseSize: registry.gauge('db_server_database_size_bytes', 'Size of the platform database on disk.'),
      storageLimit: registry.gauge('db_server_storage_limit_bytes', 'Storage the database server has (DATABASE_STORAGE_LIMIT_BYTES; 0 when unset).'),
      startTime: registry.gauge('db_server_start_time_seconds', 'When the database server process started (epoch seconds): a change is a restart or a failover.'),
      inRecovery: registry.gauge('db_server_in_recovery', 'One while the server this instance reaches is a standby in recovery, else 0 (after a failover it must be 0).'),
    },
    authCallbackDuration: registry.histogram(
      'auth_callback_duration_seconds',
      "Time the sign-in callback spends itself, without the identity provider's answers.",
      [],
      HTTP_DURATION_BUCKETS,
    ),
    authzDecisions: registry.counter('authz_decisions_total', 'Decisions of authorize(), by action and whether it allowed it.', ['action', 'allowed']),
    flagEvaluations: registry.counter('flags_evaluations_total', 'Feature flag evaluations, by flag key and result (on or off).', ['key', 'result']),
    flagRefreshFailures: registry.counter('flags_refresh_failures_total', 'Reads of the stored feature flag rules that failed (the last values stay in use).'),
    unhandledRejections: registry.counter('unhandled_rejections_total', 'Promises that failed while nobody waited for them (logged with their stack; the service keeps serving).'),
    flagKillSwitchChanges: registry.counter('flags_kill_switch_changes_total', 'Reads that found a kill switch changed, by flag (each instance counts its own).', ['flag']),
    secretsDecrypt: registry.counter('secrets_decrypt_total', 'Decryptions of organisation secrets and keys, by outcome (success or failure).', ['outcome']),
    keysRotationLastSuccess: registry.gauge('keys_rotation_last_success_timestamp', 'When the newest signing key was created (kind signing), in seconds since the epoch.', ['kind']),
    personSourceCalls: registry.counter('person_source_calls_total', "Calls to sources with a person's own sign-in, by what came of them (CTL-7).", ['outcome']),
    githubWebhooks: registry.counter('github_webhooks_total', 'GitHub webhook deliveries, by event and outcome.', ['event', 'outcome']),
    githubApiRequests: registry.counter('github_api_requests_total', "Calls to GitHub's API, by endpoint id and status.", ['endpoint', 'status']),
    githubRateLimitRemaining: registry.gauge('github_rate_limit_remaining', "GitHub's x-ratelimit-remaining after the last call, by installation.", ['installation']),
    githubTokensIssued: registry.counter('github_tokens_issued_total', 'GitHub installation tokens handed out, by permission set and cache.', ['permission_set', 'cached']),
    runnersRunning: registry.gauge('runners_running', 'Workspaces whose runner is running, by resource class (set by every reconciler pass).', ['resource_class']),
    runnersByState: registry.gauge('runners_by_state', 'Workspaces in each lifecycle state but deleted (set by every reconciler pass).', ['state']),
    runnerStartSeconds: registry.histogram('runner_start_seconds', "Seconds from a workspace's first runner instance to running.", [], RUNNER_START_BUCKETS),
    runnerWakeSeconds: registry.histogram('runner_wake_seconds', 'Seconds from a wake or crash restart to running.', [], RUNNER_START_BUCKETS),
    runnerFailures: registry.counter('runner_failures_total', 'Workspaces that ended failed, by reason.', ['reason']),
    runnerRestarts: registry.counter('runner_restarts_total', 'Crash restarts of runners.'),
    runnerOrphansRemoved: registry.counter('runner_orphans_removed_total', 'Runners removed by the orphan clean-up.'),
    capacityRunningRunners: registry.gauge('capacity_running_runners', 'Workspaces of every organisation that hold a runner (the count PLATFORM_MAX_RUNNING_RUNNERS caps), recounted every minute.'),
    capacityMaxRunningRunners: registry.gauge('capacity_max_running_runners', 'PLATFORM_MAX_RUNNING_RUNNERS: the most runners the environment runs at once.'),
    capacityRejected: registry.counter('capacity_rejected_total', 'Workspace creates, starts and wakes refused with 503 capacity_full.'),
    lineWaiting: registry.gauge('runners_line_waiting', 'Requests of every organisation that wait in line for a workspace.'),
    lineOldestWait: registry.gauge('runners_line_oldest_wait_seconds', 'How long the oldest request has waited in line for a workspace; 0 while nobody waits.'),
    lineWaited: registry.histogram('runners_line_wait_seconds', 'How long a request waited until it had its workspace, by kind of work.', ['kind'], [1, 5, 15, 60, 120, 300, 600, 900, 1800, 3600]),
    threadCopies: registry.counter('runner_thread_copies_total', "Copies of a workspace's disk for the machines of its threads, by outcome (ready, retried or failed).", ['outcome']),
    threadCopyHeld: registry.histogram('runner_thread_copy_hold_seconds', "How long a workspace's programs stood still while its disk was copied.", [], [0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 10]),
    runnerProviderErrors: registry.counter('runner_provider_errors_total', 'Runner provider calls that threw, by method.', ['method']),
    runnerRegister: registry.counter('runner_register_total', 'Runner register calls, by outcome (ok or the refusal reason).', ['outcome']),
    runnerCredentialsRefused: registry.counter('runner_credentials_refused_total', 'Runner credentials refused on the runner routes, by reason.', ['reason']),
    runnerEvents: registry.counter('runner_events_total', 'Runner events accepted (stored for the first time), by type.', ['type']),
    runnerEventsRejected: registry.counter('runner_events_rejected_total', 'Runner events rejected, by type (unknown when not registered) and reason.', ['type', 'reason']),
    runnerPlatformCalls: registry.counter('runner_platform_calls_total', 'Calls of a platform service to a runner, by service, channel and outcome (ok, timeout, workspace_unavailable, refused, disconnected, runner_error).', ['service', 'channel', 'outcome']),
    runnerGitHubWakes: registry.counter('runner_github_wakes_total', 'Stopped workspaces a watched GitHub event asked to run, by outcome (woken, limited: within 5 minutes of the last one, refused: the start was not allowed).', ['outcome']),
    runnerHeartbeatAge: registry.gauge('runner_heartbeat_age_seconds', 'Seconds since the oldest last heartbeat of a running runner instance (the largest age).'),
    runnerTlsCaExpiry: registry.gauge('runner_tls_ca_expiry_timestamp_seconds', 'When the runner CA certificate platform-api signs runner certificates with expires, in seconds since the epoch; 0 while the CA files do not load (RUNNER_PROVIDER=kubernetes only).'),
    specsLimitReached: registry.counter('specs_limit_reached_total', 'Specs changes refused with 422 limit_reached, by limit (SPC-01).', ['limit']),
    specsActivityJobsEnqueued: registry.counter('specs_activity_jobs_enqueued_total', 'Specs activity subscriber jobs enqueued, by subscriber (SPC-01).', ['subscriber']),
    specsSuggestionsCreated: registry.counter('specs_suggestions_created_total', 'Suggestions created, by source (person, agent, automation, mcp, api; SPC-04).', ['source']),
    specsSuggestionsDecided: registry.counter('specs_suggestions_decided_total', 'Suggestions accepted or rejected, by decision (accept, reject; SPC-04).', ['decision']),
    specsSuggestionsOutdated: registry.counter('specs_suggestions_outdated_total', 'Suggestions that became outdated because the text they changed is gone (SPC-04).'),
    specsSuggestionsAnchorFailures: registry.counter('specs_suggestions_anchor_failures_total', 'Suggestions refused because their anchor was not found or occurs more than once, by reason (not_found, ambiguous; SPC-04).', ['reason']),
    specsSuggestionsApplyFailures: registry.counter('specs_suggestions_apply_failures_total', 'Suggestion decisions whose document change could not be applied (nothing changed; SPC-04).'),
    specsSuggestionsPaused: registry.counter('specs_suggestions_paused_total', 'Suggestions refused because their source made more than 200 in the document in the last hour, by source (agent, automation, mcp, api; SPC-04).', ['source']),
    specsAgentJobs: registry.counter('specs_agent_jobs_total', 'Agent jobs that ended, by kind and final status (succeeded, failed, canceled, refused; SAG-01).', ['kind', 'status']),
    specsAgentJobDuration: registry.histogram('specs_agent_job_duration_seconds', 'Seconds from an agent job being asked for to its final status, by kind (SAG-01).', ['kind'], AGENT_JOB_DURATION_BUCKETS),
    specsAgentJobCost: registry.histogram('specs_agent_job_cost_usd', 'US dollars an agent job cost, by kind, when the runner reported it (SAG-01).', ['kind'], AGENT_JOB_COST_BUCKETS),
    specsAgentLimitRefusals: registry.counter('specs_agent_limit_refusals_total', 'Agent job requests, Ask the agent messages and the writes of a turn refused at a limit (person_rate, daily_cost, jobs_daily; SAG-01; chat_turns_daily, chat_daily_cost; SAG-09; chat_suggestions_per_turn, chat_documents_per_turn, chat_comments_per_turn; AGT-2.3; rules_not_read: a write before the skills tied to its kind were read, SSK-2.2).', ['limit']),
    specsAgentJobFailures: registry.counter('specs_agent_job_failures_total', 'Agent jobs that ended failed, by kind and error code (runner_unavailable, turn_failed, lost, no_document, …; SAG-01).', ['kind', 'error_code']),
    specsAgentChatTurns: registry.counter('specs_agent_chat_turns_total', 'Ask the agent turns that ended, by outcome (done, failed, canceled, cost_limit, timeout; SAG-09).', ['outcome']),
    specsAgentChatWriting: registry.counter('specs_agent_chat_writing_total', 'Ask the agent answers with the time to write that ended, by what came of them (written, asked, stopped, nothing; TIM-1).', ['outcome']),
    specsAgentChatFirstToken: registry.histogram('specs_agent_chat_first_token_seconds', "Seconds from a person's message to the first text of the answer (SAG-09).", [], AGENT_CHAT_FIRST_TOKEN_BUCKETS),
    specsAgentChatTurnSeconds: registry.histogram('specs_agent_chat_turn_seconds', "Seconds from a person's message to the end of the answer (SAG-09).", [], AGENT_CHAT_TURN_BUCKETS),
    specsAgentChatCost: registry.histogram('specs_agent_chat_cost_usd', 'US dollars an Ask the agent turn cost, when the runner reported it (SAG-09).', [], AGENT_JOB_COST_BUCKETS),
    specsAgentChatSseConnections: registry.gauge('specs_agent_chat_sse_connections', 'Ask the agent event streams open on this instance (SAG-09).'),
    studioAssistantSseConnections: registry.gauge('studio_assistant_sse_connections', "Event streams of Studio's assistant open on this instance (STU-3)."),
    specsAgentChatProposalsApplied: registry.counter('specs_agent_chat_proposals_applied_total', 'Proposals of Ask the agent answers a person applied, by kind (suggestion, work_items; SAG-09; document, rename, move, delete: AGT-2.2).', ['kind']),
    specsAgentChatToolsUnreachable: registry.counter('specs_agent_chat_tools_unreachable_total', 'Ask the agent turns that ended without the Specs MCP tools (the egress host or /mcp is broken; SAG-09).'),
    specsStatusProposals: registry.counter('specs_status_proposals_total', 'Status proposals of agent checks against code, by state: open when made, then accepted, rejected or stale when decided (SAG-08).', ['state']),
    driftChecks: registry.counter('drift_checks_total', 'Drift checks of pull requests completed on GitHub, by conclusion (success, neutral, failure, cancelled, skipped) and outcome (verdict, could_not_run, limited, off, cancelled; SAG-06).', ['conclusion', 'outcome']),
    driftCheckSeconds: registry.histogram('drift_check_seconds', 'Seconds from a drift check being queued to its check run completed (SAG-06).', [], DRIFT_CHECK_BUCKETS),
    pullRequestReviews: registry.counter('pull_request_reviews_total', 'Automatic reviews of pull requests that ended, by status (completed, failed, canceled, skipped) and reason (PRQ-1).', ['status', 'reason']),
    pullRequestReviewSeconds: registry.histogram('pull_request_review_seconds', 'Seconds from the event of a pull request to the end of its automatic review (PRQ-1).', [], DRIFT_CHECK_BUCKETS),
    pullRequestReviewFindings: registry.counter('pull_request_review_findings_total', 'Findings of automatic reviews, by severity (must, should, note) of those that were written, and dropped for those that the second look did not confirm (PRQ-1).', ['severity']),
    pullRequestApprovals: registry.counter('pull_request_approvals_total', 'Approvals of pull requests by a rule, by end (approved, refused, withdrawn) and why (PRQ-9).', ['end', 'why']),
    codeSearches: registry.counter('code_searches_total', 'Searches of whole repositories whose work ended or stands still, by search, scope (all, changed), status (completed, stopped, failed) and reason (SCN-2).', ['search', 'scope', 'status', 'reason']),
    codeSearchClaims: registry.counter('code_search_claims_total', 'What agents claimed in searches of whole repositories, by end: holds, disproved, or not_in_code for lines that are not there (SCN-2).', ['end']),
    publicCodeChecks: registry.counter('public_code_checks_total', 'New code compared with public code before a pull request, by state (checked, partly, not_checked) and outcome (free, noted, rewrite, held; SCN-7).', ['state', 'outcome']),
    feedbackItems: registry.counter('feedback_items_total', 'Feedback items stored, by source (web_form, api, mcp, member, application, alarm; SAG-05).', ['source']),
    feedbackFormRejected: registry.counter('feedback_form_rejected_total', 'Public feedback form posts refused or dropped, by reason (honeypot, rate_limited, disabled, origin, validation, csrf, sign_in; SAG-05).', ['reason']),
    feedbackApplicationRejected: registry.counter('feedback_application_rejected_total', "Messages of customers' own applications refused or dropped, by reason (key, origin, signature, off, rate_limited, honeypot, validation; BTN-1).", ['reason']),
    taskMessages: registry.counter('cowork_task_messages_total', "What came in for tasks through their addresses and triggers, by outcome (taken, repeated, started, skipped, refused, expired; and what was not taken: address, off, task_off, rate_limited, signature, unreadable, too_many; and of a trigger that would go round in a circle: looped, or that somebody did who may not write to the repository: no_write_access; AUT-1, AUT-2, AUT-3).", ['outcome']),
    taskMessageSeconds: registry.histogram('cowork_task_message_seconds', 'Seconds the address of a task took to answer (AUT-1).', [], FEEDBACK_FORM_BUCKETS),
    taskStartSeconds: registry.histogram('cowork_task_start_seconds', 'Seconds from a message to an address until its workspace took it (AUT-1).', [], TASK_START_BUCKETS),
    feedbackAlarms: registry.counter('feedback_alarms_total', 'Alarms of monitoring tools, by tool (alertmanager, grafana, sentry, datadog, pagerduty, own) and outcome (new, again, back, resolved, many, repeated, unknown; BTN-4).', ['tool', 'outcome']),
    feedbackAlarmsRejected: registry.counter('feedback_alarm_rejected_total', "Calls to a project's address for alarms refused, by reason (secret, off, rate_limited, json, form; BTN-4).", ['reason']),
    feedbackFormSeconds: registry.histogram('feedback_form_request_seconds', 'Seconds the public feedback routes took to answer, by route (read, post: the form; send, file: a customer\'s own application; alarm: a monitoring tool; SAG-05, BTN-1, BTN-4).', ['route'], FEEDBACK_FORM_BUCKETS),
    driftGithubRequests: registry.counter('drift_github_requests_total', 'GitHub calls of drift checks, by op (create, update, comment_create, comment_update, read_pull) and status (the HTTP status, or error; SAG-06).', ['op', 'status']),
    codeIndexRefreshJobs: registry.counter('code_index_refresh_jobs_total', 'Code index refresh jobs, by result (refreshed, failed, deferred, disabled, gone, refused, timeout, unreachable, retry, invalid; SAG-07).', ['result']),
    codeIndexSearches: registry.counter('code_index_search_total', 'Code index searches of platform features, by result (hits, empty, asleep, indexing, disabled, error; SAG-07).', ['result']),
    codeIndexSearchSeconds: registry.histogram('code_index_search_seconds', 'Seconds a code index search took, the runner calls included (SAG-07).', [], CODE_INDEX_SEARCH_BUCKETS),
    specsAgentDailyCostOrgs: registry.gauge('specs_agent_daily_cost_orgs', "Organisations this instance refused at the day's agent cost limit (SPECS_AGENT_ORG_DAILY_COST_USD) in the last hour (SAG-01)."),
    automationRuns: registry.counter('automation_runs_total', 'Cloud automation runs that ended, by trigger type, action type and status (succeeded, failed, skipped, canceled; SAG-04).', ['trigger', 'action', 'status']),
    automationSkips: registry.counter('automation_skips_total', 'Cloud automation runs skipped, by reason (run_as_no_access, daily_limit, loop_guard, org_paused, feature_disabled, quota_exceeded, …; SAG-04).', ['reason']),
    automationLabelStarts: registry.counter('automation_label_starts_total', 'Labels that asked for an agent on a work item, by result (started, not_allowed, not_a_person, not_linked, not_known, not_started, or the first thing the item lacks: closed, epic, criteria, waits_for, repository, which_repository, workspace, run_active; CWK-6).', ['result']),
    automationSchedulerLag: registry.histogram('automation_scheduler_lag_seconds', "Seconds from a schedule or once automation's due time to its run starting (SAG-04).", [], AUTOMATION_SCHEDULER_LAG_BUCKETS),
    automationWebhookRequests: registry.counter('automation_webhook_requests_total', 'Webhook sends of cloud automations, by result (2xx, 4xx, 5xx, timeout, refused, error; SAG-04).', ['result']),
    handoffCloudRuns: registry.counter('handoff_cloud_runs_total', 'Cloud runs of work items that ended, by outcome (finished, failed, stopped, refused), source (person, automation) and error code (a code of the run, none or other; HND-02).', ['outcome', 'source', 'error_code']),
    handoffCloudRunStartSeconds: registry.histogram('handoff_cloud_run_start_seconds', 'Seconds from Run in cloud to the thread running on the runner (HND-02).', [], HANDOFF_START_BUCKETS),
    handoffSyncEvents: registry.counter('handoff_sync_events_total', 'Thread changes of cloud runs (work_item_thread.changed events, and re-reads of quiet runs), by result (applied, duplicate, unknown_run, wrong_workspace, resynced; HND-02).', ['result']),
    handoffStepEvents: registry.counter('handoff_step_events_total', 'Reports of the steps of cloud runs (work_item_thread.steps events), by result (applied, duplicate, no_steps, unknown_run, wrong_workspace; CWK-2).', ['result']),
    handoffTries: registry.counter('handoff_tries_total', 'How the changes of cloud runs were tried out in the running application (work_item_thread.tried events), by result (tried, not_started, not_tried, or why the event was ignored: duplicate, no_steps, unknown_run, wrong_workspace; CWK-4).', ['result']),
    handoffBudgetRefusals: registry.counter('handoff_budget_refusals_total', 'Cloud run requests and threads from outside refused at a limit (person_rate, active_runs, daily_budget, waiting_runs; HND-02, DOR-1).', ['limit']),
    coworkThreads: registry.counter('cowork_threads_total', 'Threads started from outside the app that ended, by door (api, mcp, slack, teams, comment, cli), outcome (finished, failed, stopped) and error code (none for one that finished; DOR-1).', ['door', 'outcome', 'error_code']),
    coworkThreadStartSeconds: registry.histogram('cowork_thread_start_seconds', 'Seconds from the call of a door to the thread working on its runner (DOR-1).', [], HANDOFF_START_BUCKETS),
    coworkThreadCalls: registry.counter('cowork_thread_calls_total', "Changes of threads from outside sent to the address of their caller, by result (taken, again, given_up; DOR-2).", ['result']),
    coworkWaitingSeconds: registry.gauge('cowork_waiting_seconds', 'Age in seconds of the oldest piece of work from outside that waits though nothing is known to hold it, by what (task, thread, message, review); counted by the worker every minute (LST-4).', ['what']),
    coworkThreadEvents: registry.counter('cowork_thread_events_total', 'Changes of threads from outside (outside_thread.changed events), by result (applied, older, not_followed, stopped_here, unknown_thread, wrong_workspace; DOR-1).', ['result']),
    specsCommentsCreated: registry.counter('specs_comments_created_total', 'Comments written (new threads and replies), by source (person, agent, automation, mcp, api; SPC-05).', ['source']),
    specsCommentThreadsOrphaned: registry.counter('specs_comment_threads_orphaned_total', 'Comment threads whose anchored text was removed from the document (SPC-05).'),
    specsCommentsRefused: registry.counter('specs_comments_refused_total', 'Comments refused, by reason (secret, mention_not_member, too_many_mentions, limit; SPC-05).', ['reason']),
    specsCollabConnections: registry.gauge('specs_collab_connections', 'Open collaboration sockets of this instance (SPC-02).'),
    specsCollabRooms: registry.gauge('specs_collab_rooms_open', 'Documents with a room on this instance (SPC-02).'),
    specsCollabRejected: registry.counter('specs_collab_rejected_total', 'Updates refused by the collaboration service, by reason (read_only, schema, too_large, rate, locked, malformed).', ['reason']),
    specsCollabCloses: registry.counter('specs_collab_closes_total', 'Collaboration sockets closed by the server, by close code.', ['code']),
    specsCollabPersistLatency: registry.histogram('specs_collab_persist_latency_seconds', 'Time of one group commit of a room, in seconds.', [], COLLAB_LATENCY_BUCKETS),
    specsCollabPersistFailures: registry.counter('specs_collab_persist_failures_total', 'Group commits that failed and were kept for the next tick.'),
    specsCollabMaterialize: registry.histogram('specs_collab_materialize_seconds', "Time of one write of a document's Markdown copy, in seconds.", [], COLLAB_LATENCY_BUCKETS),
    specsCollabMaterializeFailures: registry.counter('specs_collab_materialize_failures_total', "Markdown copies that could not be written (retried)."),
    specsCollabFanoutLatency: registry.histogram('specs_collab_fanout_latency_seconds', "Time from another instance's update notification to its updates applied in this instance's room, in seconds.", [], COLLAB_LATENCY_BUCKETS),
    specsCollabFanoutConnected: registry.gauge('specs_collab_fanout_connected', "Whether this instance's co-editing listener receives its own pings: 1, else 0."),
    specsCollabMessages: registry.counter('specs_collab_messages_total', 'Messages received on collaboration sockets, by type (sync_step1, sync_update, awareness, query_awareness, malformed).', ['type']),
    specsChecksCache: registry.counter('specs_checks_cache_total', 'Calls of the spec checks routes answered from the cache (hit) or by a run (miss; SPC-08).', ['result']),
    specsChecksStopped: registry.counter('specs_checks_runs_stopped_total', 'Spec checks runs stopped after 2 s, answered 503 (SPC-08).'),
    specsChecksFindings: registry.counter('specs_checks_findings_total', 'Findings of the spec checks routes, by code, counted once per set of document revisions (SPC-08).', ['code']),
    specsWorkItemsSyncSeconds: registry.histogram('specs_work_items_sync_seconds', "Seconds a sync of a tasks.md with its work items took, the document's write-back included (SPC-10).", [], WORK_ITEMS_SYNC_SECONDS_BUCKETS),
    specsWorkItemsSyncConflicts: registry.counter('specs_work_items_sync_conflicts_total', 'Changes of a tasks.md a sync could not apply to the work items, by reason (dependency_cycle, limit_reached; SPC-10).', ['reason']),
    specsWorkItemsSyncFailures: registry.counter('specs_work_items_sync_failures_total', 'Syncs of a tasks.md with its work items that failed (the next revision or the job retry catches up; SPC-10).'),
    specsWorkItemsGenerated: registry.counter('specs_work_items_generated_total', 'Work items made from task lines of tasks.md (SPC-10).'),
    specsWorkItemsTotal: registry.gauge('specs_work_items', 'Work items by status, summed over every organisation and project, sampled every minute by the worker (SPC-10).', ['status']),
    specsWorkItemsBulkEdits: registry.counter('specs_work_items_bulk_edits_total', 'Bulk edits of work items from the views that were applied (SPC-11).'),
    specsWorkItemsBulkItems: registry.counter('specs_work_items_bulk_items_total', 'Work items changed by bulk edits from the views; divided by specs_work_items_bulk_edits_total, the mean size of an edit (SPC-11).'),
    specsWorkItemsMoveConflicts: registry.counter('specs_work_items_move_conflicts_total', 'Moves of a work item refused because it changed since it was read (409; a high rate means people move the same cards; SPC-11).'),
    specsViewsOutdated: registry.counter('specs_views_outdated_total', "Saved views answered as outdated: their stored query no longer parses with today's WorkItemQuery (SPC-11)."),
    specsPrSyncDeliveries: registry.counter('specs_pr_sync_deliveries_total', 'GitHub deliveries the pull request sync took, by result (applied, duplicate, not_connected, disabled; SPC-12).', ['result']),
    specsPrSyncLatency: registry.histogram('specs_pr_sync_latency_seconds', 'Seconds from a GitHub delivery being received to its pull request applied to the work items, debounce window included (SPC-12).', [], PR_SYNC_LATENCY_BUCKETS),
    specsPrSyncGraphqlCalls: registry.counter('specs_pr_sync_graphql_calls_total', 'GraphQL reads of pull requests by the sync, by status (ok, not_found, rate_limited, error; SPC-12).', ['status']),
    specsPrSyncHostReads: registry.counter('specs_pr_sync_host_reads_total', 'Reads of pull requests of GitLab, Azure DevOps and Bitbucket by the sync, by host and status (ok, not_found, rate_limited, refused, error; SPC-12).', ['provider', 'status']),
    specsPrSyncCorrections: registry.counter('specs_pr_sync_reconcile_corrections_total', 'Links and status changes the pull request reconciliation made that the deliveries had missed (SPC-12).'),
    specsPhaseApprovals: registry.counter('specs_phase_approvals_total', 'Approve and Finish calls of spec phases, by result (approved, partial, stale, refused; SPC-07).', ['result']),
    specsPhaseReopens: registry.counter('specs_phase_reopens_total', 'Spec phases reopened, by cause (person, suggestion; SPC-07), and phases a step sent back (sent_back; SGN-1).', ['cause']),
    specsApprovalDuration: registry.histogram('specs_approval_duration_seconds', 'Seconds an approve call took, the approval version write included (SPC-07).', [], APPROVAL_DURATION_BUCKETS),
    specsCollabUpdateBytes: registry.counter('specs_collab_update_bytes_total', 'Bytes of the CRDT updates applied from collaboration sockets.'),
    specsCollabApplyLatency: registry.histogram('specs_collab_apply_latency_seconds', 'Time from receiving an update to broadcasting it to the room, in seconds.', [], COLLAB_LATENCY_BUCKETS),
    specsCollabPropagation: registry.histogram(
      'specs_collab_propagation_seconds',
      'Time from receiving an update on its first instance to sending it to the last receiving connection, fan-out included, in seconds (OPS-04: nexgile.coediting.propagation.duration).',
      [],
      COLLAB_PROPAGATION_BUCKETS,
    ),
    specsCollabBufferedBytes: registry.gauge('specs_collab_buffered_bytes', 'Bytes of updates this instance holds that are not stored yet.'),
    specsVersionsWritten: registry.counter('specs_versions_written_total', 'Versions of spec documents written, by kind (auto, named, approval, import, export, restore; SPC-06).', ['kind']),
    specsVersionsPruned: registry.counter('specs_versions_pruned_total', 'Unnamed automatic versions of spec documents deleted by the retention job (SPC-06).'),
    specsVersionRestores: registry.counter('specs_version_restores_total', 'Restores of spec documents to a version, by result (ok, stale, locked, mismatch; SPC-06).', ['result']),
    specsVersionsCompareSeconds: registry.histogram('specs_versions_compare_seconds', 'Time to compare two versions of a spec document (SPC-06).', [], [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2.5]),
    specsRepoExports: registry.counter('specs_repo_exports_total', 'Exports of specs to a repository, by result (opened, updated, failed, abandoned; SPC-13) and Git host (github, gitlab; RUN-19).', ['result', 'provider']),
    specsRepoExportSeconds: registry.histogram('specs_repo_export_duration_seconds', 'Seconds from an export request to its pull request or merge request (SPC-13), by Git host (RUN-19).', ['provider'], [0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300]),
    specsRepoImports: registry.counter('specs_repo_imports_total', 'Imports of specs from a repository, by result (previewed, applied, failed; SPC-13).', ['result']),
    specsRepoImportFiles: registry.counter('specs_repo_import_files_total', 'Files of applied imports, by plan result (new, unchanged, fast_forward, tasks_status_only, merged, conflict, refused; SPC-13).', ['result']),
    specsRepoConflicts: registry.counter('specs_repo_conflicts_total', 'Conflicting regions found by import previews (SPC-13).'),
    specsLinkCheckSeconds: registry.histogram('specs_link_check_duration_seconds', "Seconds to check one document's links against its repository, by result (ok, failed; SPC-09).", ['result'], [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30]),
    specsLinkCheckGithubCalls: registry.counter('specs_link_check_github_calls_total', 'GitHub calls of link checks and the path picker, by result (ok, error, rate_limited; SPC-09).', ['result']),
    specsLinkCheckGitlabCalls: registry.counter('specs_link_check_gitlab_calls_total', 'GitLab calls of link checks and the path picker, by result (ok, error, rate_limited; RPO-2.1).', ['result']),
    specsLinkCheckAzureCalls: registry.counter('specs_link_check_azure_devops_calls_total', 'Azure DevOps calls of link checks and the path picker, by result (ok, error, rate_limited; RPO-3.2).', ['result']),
    specsLinkCheckBitbucketCalls: registry.counter('specs_link_check_bitbucket_calls_total', 'Bitbucket calls of link checks and the path picker, by result (ok, error, rate_limited; RPO-4).', ['result']),
    specsLinkTreeCache: registry.counter('specs_link_tree_cache_total', 'Reads of a repository tree by link checks and the path picker, by result (hit, miss; SPC-09).', ['result']),
    specsLinkStatuses: registry.counter('specs_links_status_total', 'Code links checked, by the status the check gave (ok, missing, unchecked; SPC-09).', ['status']),
    knowledgeIngest: registry.counter('knowledge_ingest_total', 'Finished ingests of knowledge files, by status (ready, held, refused, failed, or locked for a file that needs a password; SAG-02).', ['status']),
    knowledgeIngestSeconds: registry.histogram('knowledge_ingest_seconds', 'Seconds to convert, check and index one knowledge file, by content type (SAG-02).', ['content_type'], [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60, 120]),
    knowledgeReadingNotes: registry.counter('knowledge_reading_notes_total', 'What reading a knowledge file found that its text does not say, by code (no_text, little_text, reconvert_failed), each code once a file (DRD-1).', ['code']),
    knowledgeReconvert: registry.counter('knowledge_reconvert_total', 'Knowledge files taken by the job that reads them again after the converter improved, by result (converted, kept, skipped, postponed; DRD-1).', ['result']),
    knowledgeRecognisedPages: registry.counter('knowledge_recognised_pages_total', 'Scanned pages and images taken by text recognition, by result: read, unsure (hard to read), empty (no words on it) or failed (DRD-5).', ['result']),
    knowledgeRecogniseSeconds: registry.histogram('knowledge_recognise_page_seconds', 'Seconds to read one scanned page and store its text (DRD-5).', [], [0.25, 0.5, 1, 2, 3, 5, 10, 20, 30, 60]),
    knowledgeRecordings: registry.counter('knowledge_recordings_total', 'Runs over recorded meetings by result: written, continues (the next run goes on), waiting (for the switch or the speech models), failed or skipped (DRD-14).', ['result']),
    knowledgeRecordingPace: registry.histogram('knowledge_recording_pace_seconds', 'Seconds it takes to write one minute of a recorded meeting down (DRD-14).', [], [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120]),
    knowledgeSearchSeconds: registry.histogram('knowledge_search_seconds', 'Seconds of one knowledge search, by where it was asked: rest, mcp or agent (SAG-02).', ['route'], [0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 1, 2.5]),
    knowledgeChunks: registry.gauge('knowledge_chunks', 'Knowledge chunks in every organisation, sampled every minute by the worker (SAG-02; the issue named it knowledge_chunks_total, but only counters end in _total here).'),
    knowledgeSearchMeaning: registry.counter('knowledge_search_meaning_total', 'Knowledge searches that ask by meaning, by route and result: used, or answered from words alone because the vector of the question was slow (over 300 ms) or unavailable (LNG-1.3).', ['route', 'result']),
    knowledgePassagesWaiting: registry.gauge('knowledge_passages_waiting', 'Passages of knowledge files that wait for a vector of the search by meaning, sampled every minute by the worker (LNG-1.2).'),
    knowledgeEmbedPassages: registry.counter('knowledge_embed_passages_total', 'Passages asked of the embedding model, by result: stored, or none when it gave no vector (LNG-1.2).', ['result']),
    knowledgeEmbedSeconds: registry.histogram('knowledge_embed_seconds', 'Seconds the embedding model took for one passage, on average over a batch (LNG-1.2).', [], [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]),
    specsSearchIndexLag: registry.histogram('specs_search_index_lag_seconds', 'Seconds from a source change (a document revision, a comment, a work item) to its search chunks being written (SPC-14).', [], SEARCH_INDEX_LAG_BUCKETS),
    specsSearchChunks: registry.gauge('specs_search_chunks', 'Search chunks in every organisation, sampled every hour by the worker (SPC-14).'),
    specsSearchResultsEmpty: registry.counter('specs_search_results_empty_total', 'Specs searches that found nothing, by where they were asked: rest or mcp (SPC-14; never the words).', ['route']),
    specsSearchTimeouts: registry.counter('specs_search_timeouts_total', 'Specs searches stopped at the 3 s statement timeout, by where they were asked: rest or mcp (SPC-14).', ['route']),
    knowledgeSyncItems: registry.counter('knowledge_sync_items_total', 'Originals of connected document sources, by what a sync did with them (added, changed, updated, unchanged, withdrawn, left_out, failed; SRC-5).', ['result']),
    knowledgeSyncBytes: registry.counter('knowledge_sync_bytes_total', 'Bytes of originals that syncs of connected document sources stored (SRC-5).'),
    knowledgeSyncWaits: registry.counter('knowledge_sync_waits_total', 'Times a document source asked a sync to wait, by whether it named the time itself (asked) or the wait grew by our own rule (growing; SRC-5).', ['time']),
    knowledgeSyncRuns: registry.counter('knowledge_sync_runs_total', 'Syncs of connected document sources that ended, by state (done, failed, stopped; SRC-5).', ['state']),
    knowledgeSyncLate: registry.gauge('knowledge_sync_late_seconds', 'How late the worst connected document source is: seconds since its next good sync was due, 0 when none is late, sampled every minute by the worker (SRC-5).'),
    trackerTickets: registry.counter('tracker_tickets_total', 'Tickets read from connected trackers, by what the copy did with them (added, changed, unchanged, gone, and refused: its text was left out; JSY-1.1).', ['result']),
    trackerWaits: registry.counter('tracker_waits_total', 'Times a reading of tickets had to wait, by why (too_many_requests, unreachable, connection_waits, turned_off; JSY-1.1).', ['reason']),
    trackerRuns: registry.counter('tracker_runs_total', 'Readings of tickets that ended, by state (done, failed, stopped; JSY-1.1).', ['state']),
    trackerChanges: registry.counter('tracker_changes_total', 'Tickets applied to their work items, by what that did (changed, unchanged, gone, made, failed; JSY-2.1).', ['result']),
    trackerSends: registry.counter('tracker_sends_total', 'Tickets that were told what changed in their work items, by what became of it (sent, refused, failed; JSY-2.2).', ['result']),
    knowledgeMails: registry.counter('knowledge_mails_total', 'Emails sent to the addresses of projects, by what became of them (stored, known, or why it was refused; SRC-13).', ['result']),
    knowledgeThreads: registry.counter('knowledge_thread_messages_total', 'Messages of the action Save to Specs in a chat, by what became of them (asked for the project, saved, or why not; SRC-13).', ['result']),
    trackerWebhooks: registry.counter('tracker_webhooks_total', 'Messages of Jira webhooks, by what became of them (heard, ignored, dropped, refused, not_json; JSY-2.1).', ['result']),
    ticketAgentNews: registry.counter('ticket_agent_news_total', 'What webhooks said of tickets that an agent may have to hear of, by what became of it (started, went_on, told, stopped, refused, own, …; DOR-7).', ['result']),
    ticketAgentComments: registry.counter('ticket_agent_comments_total', 'Comments that agents write into tickets, by kind (status, question, report, refusal) and result (written, changed, refused, gone; DOR-7).', ['kind', 'result']),
    coworkChatEvents: registry.counter('cowork_chat_events_total', 'What chat programs said of messages and buttons, by kind of program and what became of it (started, passed_on, answered, known, not_linked, …; DOR-4).', ['kind', 'result']),
    coworkChatMessages: registry.counter('cowork_chat_messages_total', 'Messages of the bot in chat programs, by kind of program and result (written, changed, put_off, refused, given_up, …; DOR-4).', ['kind', 'result']),
    trackerWebhookChecks: registry.counter('tracker_webhook_checks_total', 'Looks at the Jira webhooks that Nexgile made, by result (there, made_again, turned_off, not_allowed, failed; JSY-2.1).', ['result']),
    figmaReads: registry.counter('figma_reads_total', 'Times a file in Figma was asked for, by what came of it (read, unchanged, waiting: Figma asked for time, closed: the account does not see it, failed; DSI-5).', ['result']),
    figmaFrames: registry.counter('figma_frames_total', 'Frames read from Figma, by what became of them (same, changed, gone, too_large; DSI-5).', ['result']),
    figmaWebhooks: registry.counter('figma_webhooks_total', "Messages of Figma's webhooks, by what became of them (heard, ignored, dropped, refused, not_json; DSI-5).", ['result']),
    specPublications: registry.counter('spec_publications_total', 'Specs that were due to be published in Confluence or SharePoint, by what came of it (published, unchanged, nothing: nothing is approved or wanted, asks: sources that only some people can read, edited: somebody has to decide what was changed there, looked: nothing was to be published and nothing had changed, waiting: the document system asked for time, failed; SRC-17).', ['result']),
    knowledgeExtractRequests: registry.counter('knowledge_extract_requests_total', 'Files sent to the knowledge extract service, by result: ok, refused (422) or error (5xx or no answer) (SAG-02).', ['result']),
    skillsLibraryPublish: registry.counter('skills_library_publish_total', 'Skills Library publishes, by result: approved, pending, bundle_invalid or scan_blocked (SAG-03).', ['result']),
    skillsLibraryBundleBytes: registry.histogram('skills_library_bundle_bytes', 'Bytes of each stored Skills Library bundle, its canonical tar (SAG-03).', [], SKILL_BUNDLE_BYTES_BUCKETS),
    skillsLibraryInternalRequests: registry.counter('skills_library_internal_requests_total', 'Answers of the Skills Library runner routes, by route (list or bundle) and HTTP status (SAG-03).', ['route', 'status']),
    residentMemory: registry.gauge('process_resident_memory_bytes', 'Resident memory of the process in bytes.').collect(() => process.memoryUsage().rss),
    // OPS-08: the API's CPU in a load run (`api.cpu.max_ratio`), the same on every host (no container metrics needed)
    cpuSeconds: registry.counter('process_cpu_seconds_total', 'User and system CPU time of the process in seconds.').collect(() => {
      const { user, system } = process.cpuUsage()
      return (user + system) / 1e6
    }),
  }
}

/** The method label: the five route methods plus HEAD and OPTIONS; anything else is OTHER. */
export function methodLabel(method: string): string {
  const m = method.toUpperCase()
  return ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(m) ? m : 'OTHER'
}
