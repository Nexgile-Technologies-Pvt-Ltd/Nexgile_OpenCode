/**
 * Agent jobs (SAG-01 steps 4, 5 and 7): the one pipeline every job goes through, whoever asks (a person through
 * `POST …/agent-jobs`, SAG-04's automations, SAG-05, SAG-06 and SAG-08 with their own kinds).
 *
 * - `createAgentJob(tx, input)` checks the kill switch, the kind's target and permission (`AgentJobKind.authorize`),
 *   the one-job-per-document rule (409 `job_running`), the per-person rate, the day's cost, PLT-11's
 *   `specs.agent_jobs.daily` quota; then inserts the row `queued`, enqueues `specs.agent_job.dispatch` (dedupe key
 *   `agent-job:<jobId>`, 4 attempts), records PLT-11's `specs.agent_jobs` usage and `specs.agent_job.requested`, all in
 *   the caller's transaction (under the organisation's agent-jobs lock, so two requests cannot take the last slot).
 * - `cancelAgentJob(tx, jobId, by)`: the person who asked, an Admin of the project, or the automation that started it.
 *   A final job is answered as it is; otherwise it ends `canceled` and the runner is told to stop
 *   (`stopRunnerJob`, after the transaction commits; the dispatcher's wait also sees it within seconds).
 * - `finishJob` gives a job its final status in one place: the instruction and selection are set to null, the
 *   `specs.agent_job.finished` activity and audit rows are written, and `observeFinished` counts the metrics and logs
 *   `specs.agent_job.finished` once the transaction committed. Never any instruction, document or answer text.
 *
 * The kinds: `registerAgentJobKind`. `draft` and `refine` are registered here (document-kinds.ts).
 *
 * GRN-6.1: a kind that `takesSources` (draft, refine) takes the sources a person picked (sources.ts): checked with the
 * person's rights before the row is made (404 `source_not_found`), stored with the job, read again at dispatch.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { createJobQueue, sqlState } from '@nexgile/db'
import { AGENT_JOB_LIMITS, type AgentJobErrorCode, type AgentJobSource, type AgentJobStatus, type AgentJobTarget, type ModelBehindWord, type ModelWord, type ModelWork } from '@nexgile/platform-client'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import type { SpecAgentCheckoutRequest, SpecAgentCodeSnippet, SpecAgentJobPromptInput, SpecAgentJobResult, SpecAgentJobStop, SpecAgentJobTools, SpecAgentSource, SpecAgentThinking } from '@nexgile/spec-model'
import type { Term } from '@nexgile/spec-model/terms'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { AgentKnowledgeInput, AgentKnowledgeSearch } from '../../knowledge/agent-context.ts'
import { isKeptFromJobs } from '../../knowledge/labels/model.ts'
import { forgetReader } from '../../knowledge/outline/reads.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import type { HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { RunnerCallDeps } from '../../modules/runners/call-runner.ts'
import type { RunnerServices } from '../../modules/runners/index.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { jobSubject } from '../../modules/runners/line/work.ts'
import type { GitHostClient } from '../repo-sync/git-host.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import type { PersonScopeCheck } from './person-scope.ts'
import type { QuotaService } from '../../modules/usage/quotas.ts'
import type { UsageRecorder } from '../../modules/usage/record.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import type { Logger } from '../../observability/logger.ts'
import { recordSpecsEvent, type SpecsEventContext, type SpecsRequestMeta } from '../activity.ts'
import { effectiveRole, findLiveDocumentProject, findLiveProject, refuseReadOnly, runsProject, type SpecsActor, type SpecsCheck } from '../authz.ts'
import type { SuggestionsEnv } from '../suggestions.ts'
import type { StoredReference } from '../agent-chat/references.ts'
import type { CommentsEnv } from '../comments.ts'
import type { OpenPointsEnv } from '../open-points/service.ts'
import { agentDayCost, agentDayLimit, dailyCostDecision, dayCostRefusal, lockOrgAgentJobs, noteDailyCostRefusal, personJobsLastHour, personRateDecision, refusePastHostedPlanCap, type AgentLimit } from './limits.ts'
import type { SkillTryInput } from '../skill-learning/tries.ts'
import { refuseWhenNotReady } from './readiness.ts'
import { checkedJobSources } from './sources.ts'
import { activeJobOfDocument, readJob, type AgentJobBaseVersion, type AgentJobRow } from './store.ts'
import type { JobTurns } from './turns.ts'
import { requireBudget } from '../../modules/usage/budget-gate.ts'

export const DISPATCH_JOB = 'specs.agent_job.dispatch'
export const WATCHDOG_JOB = 'specs.agent_job.watchdog'
export const RETENTION_JOB = 'specs.agent_job.retention'
/** PLT-02 attempts of one dispatch; after the last, a runner that cannot be reached ends the job `runner_unavailable`. */
export const DISPATCH_MAX_ATTEMPTS = 4

// ── the environment ─────────────────────────────────────────────────────────

export interface AgentJobsMetrics {
  jobs: Pick<Counter, 'inc'>
  duration: Pick<Histogram, 'observe'>
  cost: Pick<Histogram, 'observe'>
  limitRefusals: Pick<Counter, 'inc'>
  /** Failed jobs by error code (the alert on runner_unavailable, turn_failed and lost). */
  failures: Pick<Counter, 'inc'>
  /** SAG-08: `specs_status_proposals_total{state}` (open when made, then how each was decided). */
  proposals?: Pick<Counter, 'inc'>
}

/** What the agent job functions need. main.ts sets it once per process (`configureAgentJobs`); tests set their own. */
export interface AgentJobsEnv {
  db: Db
  config: SpecsAgentConfig
  events: SpecsEventContext
  now: () => number
  logger: Logger
  metrics: AgentJobsMetrics
  /** OPS-16: `specs.agent_drafting` for the organisation (and the person who asked). */
  /**
   * `specs.agent_drafting`; KB-1.2 reads `specs.agent_job_tools`, `specs.mcp` and `specs.knowledge` at each dispatch;
   * GRN-6.1 reads `specs.agent_job_sources` at create and at dispatch; GRN-6.2 `specs.agent_job_guesses` at dispatch
   * and when the answer arrives, and so does TRC-1 `specs.requirement_sources`, IMP-3 `specs.rule_states`, RUL-1 `specs.rule_evidence`, DBR-3.2 `specs.rule_why` and RPO-16 `specs.compare_systems`;
   * REG-1's `specs.open_points` is `openPoints`' own.
   */
  flagEnabled: (
    key: 'specs.agent_drafting' | 'specs.full_depth' | 'specs.model_words' | 'specs.agent_chat_models' | 'specs.agent_job_tools' | 'specs.mcp' | 'specs.knowledge' | 'specs.knowledge_drawings' | 'specs.knowledge_outline' | 'specs.knowledge_chapters' | 'specs.agent_job_sources' | 'specs.agent_job_guesses' | 'specs.two_ways' | 'specs.skill_rules' | 'specs.requirement_sources' | 'specs.terms' | 'cloud.company_map' | 'specs.rule_states' | 'specs.past_versions' | 'specs.rule_evidence' | 'specs.rule_certainty' | 'specs.open_repository' | 'specs.rule_why' | 'specs.compare_systems' | 'specs.restricted_sources' | 'specs.connected_systems' | 'specs.knowledge_connections',
    ctx: { orgId: string; userId?: string },
  ) => boolean
  /**
   * KB-1.2: the Specs MCP address a job's runner session reads the project through (`SPECS_AGENT_MCP_URL`, the chat's);
   * without it, jobs run without the Specs tools.
   */
  mcpUrl?: string
  /** PLT-11's quotas (`specs.agent_jobs.daily`); without them only this issue's own limits apply. */
  quotas?: Pick<QuotaService, 'check' | 'refusal'>
  /** ACC-5: Nexgile's own model (`modules/ai-settings/hosted-model.ts`); absent: never offered. */
  hostedModel?: HostedModelGate
  /** PLT-11's usage recorder (`specs.agent_jobs`). */
  usage?: UsageRecorder
  /** PLT-15's runner calls (the worker's, and the API's for cancel). */
  runnerCalls: RunnerCallDeps
  /**
   * SAG-07's `searchCodeAcross` on the project's repositories, in the index of its agent workspace (`workspaceId` null: it has
   * none) or of the platform (null: no index to use, the job goes on without snippets). Without it no job searches.
   */
  searchCode?: (input: { orgId: string; projectId: string; workspaceId: string | null; repositories: readonly string[]; query: string; maxHits: number; maxChars: number; actingFor: PlatformCallActingFor }) => Promise<SpecAgentCodeSnippet[] | null>
  /**
   * SAG-02's knowledge search (knowledge/agent-context.ts) in a transaction of the job's organisation as the person who
   * asked; it finds nothing while `specs.knowledge` is off. Without it no job searches knowledge.
   */
  searchKnowledge?: AgentKnowledgeSearch
  /** PLT-07's project agent workspace. */
  runners: Pick<RunnerServices, 'createAgentWorkspace' | 'setAgentWorkspaceRepositories'> & Partial<Pick<RunnerServices, 'line'>>
  /**
   * BRN-4: the repositories the person who asked may have a job read, when their organisation limits the agent to them
   * (person-scope.ts). Absent: every connected repository, as before.
   */
  personScope?: PersonScopeCheck
  /** DBR-3.2: a repository's host with its pull requests and issues read (`change_reason`); null for one without them. */
  changeHost?: (orgId: string, repo: ConnectedRepository) => Pick<GitHostClient, 'pullRequestsOf' | 'readIssue'> | null
  /** SPC-04's suggestions (the agent's become whole-block suggestions). */
  suggestions: SuggestionsEnv
  /** GRN-6.2: SPC-05's comments (a draft's guesses become comment threads); without it no job comments. */
  comments?: CommentsEnv
  /** REG-1: the open points a draft proposes where its sources contradict each other; without it no job proposes any. */
  openPoints?: OpenPointsEnv
  /** The kind's own check of the target (`specsCheckOf(deps)`: the app's authorizer); PLT-04's default registry without it. */
  checkSpecs?: SpecsCheck
  /** The dispatcher's wait: how often it reads the job's status (default 2 s) and the kill switch (default 10 s). */
  waitPollMs?: number
  flagPollMs?: number
  /** How long a job that asks several times may give no sign of life (default 2 minutes, `STILL_THERE_MS` in turns.ts). */
  stillThereMs?: number
}

let active: AgentJobsEnv | null = null

/** Sets the environment of `createAgentJob`, `cancelAgentJob` and the dispatcher's jobs (main.ts; tests). */
export function configureAgentJobs(env: AgentJobsEnv | null): void {
  active = env
}

export function agentJobsEnv(): AgentJobsEnv {
  if (!active) throw new Error('agent jobs are not configured (configureAgentJobs)')
  return active
}

/** The configured environment, or null. */
export function configuredAgentJobsEnv(): AgentJobsEnv | null {
  return active
}

// ── kinds ───────────────────────────────────────────────────────────────────

export interface CreateAgentJobInput {
  projectId: string
  kind: string
  target?: AgentJobTarget
  specId?: string
  documentId?: string
  instruction?: string
  selection?: { exact: string; prefix?: string; suffix?: string }
  /** The person who asked, or the person an automation runs as. */
  requestedBy: string
  source: 'person' | 'automation'
  automationId?: string
  /** SAG-08's `check_against_code`: work item ids or keys of the spec (its open items when absent). SAG-06: the linked items. */
  workItemIds?: string[]
  /** SAG-06's `drift_check`: the `drift_checks` row the job belongs to (never taken from a request body). */
  driftCheckId?: string
  /** DRD-8's `describe_drawings`: the knowledge file whose pictures are described; JSY-5's `read_past_versions` and TRC-8's `describe_chapters`: the file it reads (never taken from a request body). */
  knowledgeFileId?: string
  /** IMP-5's `urgent_fix`: the urgent fix the agent writes down (never taken from a request body). */
  urgentFixId?: string
  /** RUL-7's `feature_recheck`: the look the feature is read for (never taken from a request body). */
  recheckId?: string
  /** RUL-9's `compare_old_specs`: the repository in which the agent looks for what only an old spec says (never taken from a request body). */
  oldSpecs?: { repository: { fullName: string; defaultBranch: string } | null }
  /** OLD-2's `sort_code`: which look at how many pieces of a sorting (never taken from a request body). */
  codeSort?: { sortId: string; look: 1 | 2 | 3; pieces: number }
  /** PAS-1's `read_past_work`: a step of the reading of a project's history, about so many pieces of work, or items (never taken from a request body). */
  pastWork?: { pastWorkId: string; step: 'read' | 'gather' | 'phases'; works: number }
  /** SOU-5's `match_tickets`: how many rules of a comparison (never taken from a request body). */
  ruleReasons?: { checkId: string; rules: number }
  /** OLD-3's `check_rules` and `rewrite_rules`: how many rules of a recovery run (never taken from a request body). */
  ruleCheck?: { runId: string; rules: number }
  /** WHL-2's `change_feature_tree`: the recovery run whose tree the agent changes, and how many features it has (never taken from a request body). */
  treeAsk?: { runId: string; features: number }
  /** WHL-1's `read_product` and `product_tree`: how much of the reading of a recovery run, and what the job may cost at most (never taken from a request body). */
  productReading?: { runId: string; items: number; mostUsd: number }
  /** WHL-5's `weigh_report`: the recovery run whose report the agent puts in order, and how many lines (never taken from a request body). */
  reportOrder?: { runId: string; lines: number }
  /** WHL-5's `report_change`: the page on which the agent writes what was decided of these lines of a report (never taken from a request body). */
  reportChange?: { runId: string; documentId: string | null; pageId: string | null; same: readonly string[] }
  /** OLD-6's `check_sentences`, `reword_rules` and `check_new_words`: how many rules of a change of words (never taken from a request body). */
  wordChange?: { changeId: string; texts: number }
  /** SOU-3: the changed value whose places a `same_value` job looks at, and how many they are. */
  valueChange?: { changeId: string; places: number }
  /** NXT-1's `outside_actions`: the list that the agent fills (never taken from a request body). */
  outsideListId?: string
  /** RPO-15's `fork_difference`: the feature or the folder of a fork that the agent reads (never taken from a request body). */
  forkCellId?: string
  /** DPH-5's `check_depth`: the check it is the work of, its document when it is not about an answer, and how many requirements (never taken from a request body). */
  depthCheck?: { checkId: string; documentId: string | null; requirements: number; mostUsd: number }
  /** NXT-2's `several_answers`: the question that several models answer, and how many of them (never taken from a request body). */
  several?: { severalId: string; models: number }
  /** REG-4's `point_changes`: the number of the open point whose changes the agent writes (never taken from a request body). */
  openPoint?: number
  /** DFT-4's `difference_changes`: the differences whose answers say that a text is wrong (never taken from a request body). */
  differences?: readonly string[]
  /** DFT-6: a person answered them together: one that the job has nothing for is open again. */
  together?: boolean
  /** DBR-3.2's `explain_rule`: the rule of a feature document that somebody asked about (never taken from a request body). */
  ruleWhy?: { documentId: string; ruleId: string }
  /** RUL-6's `feature_second_look`: the repository whose code is read again for a feature document, and the ones with code of it that are not (never taken from a request body). */
  secondLook?: { repository: { id: string; gitRepositoryId: string; fullName: string }; others: readonly string[] }
  /** RVW-5's `review_questions`: the findings of the document that the agent writes a question for (never taken from a request body). */
  reviewFindings?: readonly string[]
  /** KNW-4's `meeting_points`: the reading of a meeting that goes on (never taken from a request body). */
  meetingReadingId?: string
  /** SOU-4's `meeting_cases`: the decisions of that reading whose cases the agent goes through (never taken from a request body). */
  meetingDecisionIds?: readonly string[]
  /** RVW-6's `comment_checks`: the comments on the document that the agent looks at (never taken from a request body). */
  commentChecks?: readonly string[]
  /** MAP-4's `design_update`: the finished specs that a design takes in (never taken from a request body). */
  designUpdate?: { specIds: readonly string[]; isFirst: boolean; isPlanned?: boolean }
  /** RPO-16's `compare_features`: the comparison whose rules the agent compares (never taken from a request body). */
  comparisonId?: string
  /** RUL-5's `expert_questions` and `expert_answers`: the interview they write questions or read answers for (never taken from a request body). */
  expertInterviewId?: string
  /** FDB-1's `theme_verdict`: the feedback theme the agent looks at (never taken from a request body). */
  themeId?: string
  /** LRN-5's `skill_try`: which answer of which try of a proposal for a skill (never taken from a request body). */
  skillTry?: SkillTryInput
  /** GRN-6.1: what the agent works from, for a kind that `takesSources` (draft, refine); at most 20. */
  sources?: readonly AgentJobSource[]
  /** TRC-9: the same work again without some files: the sources as the first job had them, and the files that its person left out (held-reply.ts). */
  again?: { sources: readonly StoredReference[]; leftOutFiles: readonly string[] }
  /** WHL-6: files of Knowledge that a job of a long run does not get, because whoever started the run left them out (never taken from a request body). */
  leftOutFiles?: readonly string[]
  /** CWK-7: how hard the person who made the automation, or who asks (TIM-2), said it is; absent: nobody was asked, and the job runs on the default model. */
  model?: ModelWord
  /** At most `SPECS_AGENT_JOB_MAX_COST_USD`; that cap when absent. */
  maxCostUsd?: number
  /** The request, for the audit row. */
  meta?: SpecsRequestMeta
}

/** What a kind's `authorize` found: the job's document (and spec), and the revisions the prompt will read. */
export interface AgentJobTargetInfo {
  specId: string | null
  documentId: string | null
  target: AgentJobTarget | null
  baseVersions: AgentJobBaseVersion[]
  /** SAG-08: the job's report as it starts (the deterministic findings of an analysis), stored with the row. */
  result?: Record<string, unknown>
}

/** DBR-3.2: the runner of the job's agent workspace, asked before the turn; `payload` is the channel's own request. */
export interface RunnerQuestions {
  ask(channel: string, payload: unknown, timeoutMs: number): Promise<unknown>
}

/** The runner request of one job, and what its `onResult` needs from the time it was built (kept in memory). */
export interface AgentJobRequestPlan {
  prompt: string
  context: unknown
  /**
   * SAG-07: a design target's code search (the spec's name and the document's headings) and the prompt with its
   * hits. The dispatcher searches once the agent workspace runs, outside the transaction; no hit keeps `prompt`.
   */
  codeSearch?: { query: string; render(snippets: SpecAgentCodeSnippet[]): string }
  /**
   * SAG-02: a draft or refine job's knowledge search (the spec's name, the document's title, the introduction and the
   * instruction). The dispatcher searches after the dispatch transaction, as the person who asked, keeps the file
   * versions it quoted in `agent_jobs.knowledge_used`, and builds the prompt with `render`.
   */
  knowledgeSearch?: AgentKnowledgeInput
  /** The prompt with what the searches found (SAG-02's knowledge, SAG-07's code); without it, `codeSearch.render`. */
  render?(found: Pick<SpecAgentJobPromptInput, 'knowledge' | 'knowledgeNotChecked' | 'codeSnippets'>): string
  /**
   * SAG-08: the turn reads a detached checkout of this repository at this ref (the runner's `checkout`), not the
   * checkouts folder; the commit it read is kept in `agent_jobs.base_commit`. SAG-06 adds `diffBase` and `maxFiles`:
   * the runner lists the changed files since the merge base where the prompt holds `{{DIFF_STAT}}`.
   */
  checkout?: SpecAgentCheckoutRequest
  /**
   * SAG-06: the prompt is made once the dispatch transaction committed, before the runner is reached (a drift check
   * reads the pull request's title and body from GitHub there: never stored, and no network call holds the
   * organisation's lock). Throwing `AgentJobTargetGone` ends the job with its code; any other error puts the job back
   * (its dispatch is tried again) until the last attempt, which ends it `turn_failed`.
   */
  prepare?: () => Promise<string>
  /**
   * DBR-3.2: the prompt is made once the project's agent workspace runs, from what its runner and others answer, outside
   * any transaction. An outcome in place of a prompt ends the job with it and without a turn: there was nothing to ask the
   * agent. What it throws counts as `prepare`'s; a runner that is not reached is tried again.
   */
  collect?: (runner: RunnerQuestions) => Promise<string | AgentJobOutcome>
  /**
   * DPH-5: the job asks its agent several times, each question from the answers before (turns.ts), instead of one turn: `prompt` is not sent and
   * the kind's `onResult` not called. It begins anew on another instance when this one stops, so it stores what it has as it goes. Its
   * questions have no tools and no folder. What it answers ends the job; a `TurnNotAnswered` that it lets through ends it with its problem.
   */
  converse?: (turns: JobTurns) => Promise<AgentJobOutcome>
  /**
   * SAG-05: the turn reads nothing but its prompt (Suggest themes), so no working folder is sent even when the project
   * has repositories: the runner runs it in its temporary folder.
   */
  noFiles?: boolean
  /** FDB-1: the model of the project's own connection that the turn runs on instead of its default one (`quickModelOf`); not on Nexgile's own model. */
  model?: { llmConnection: string; model: string }
  /** PAS-1: how long the model thinks first; absent: as always. For many small decisions it costs more than the answer. */
  thinking?: SpecAgentThinking
  /**
   * KB-1.2: the turn gets the Specs read tools (`AgentJobBuildContext.specsTools` was given and the kind's prompt names
   * them): the dispatcher issues a `specs:read` token of the person who asked for the job's time and sends it as the
   * request's `mcp`, and revokes it when the job ends.
   */
  specsTools?: boolean
  /** DRD-8: without those tools the turn has nothing to go by: the job fails (`turn_failed`, `no_tools`) instead of going on. */
  needsTools?: boolean
}

export interface AgentJobBuildContext {
  /** Whether the project's agent workspace has a checkout of a connected repository. */
  repositoryAvailable: boolean
  /** CWK-7: `specs.model_words` is on, so short work takes the model behind Quick. */
  modelWords: boolean
  /** RPO-5.1: a job's own checkout may be of a repository the workspace opens on demand (absent: only of a main one). */
  openOnDemand?: boolean
  /**
   * KB-1.2: the Specs read tools a kind may give its turn (the organisation's slug and the project's key its prompt
   * names); null while `specs.agent_job_tools` or `specs.mcp` is off, or without an MCP address. Draft and refine use
   * them; a kind that ignores them runs without tools.
   */
  specsTools?: SpecAgentJobTools | null
  /**
   * GRN-6.1: the sources the person picked, read again as them (sources.ts `promptJobSources`), and how many are gone
   * or no longer theirs; null for a job without any, or while `specs.agent_job_sources` is off.
   */
  sources?: { sources: SpecAgentSource[]; unavailable: number } | null
  /** DRD-8: `specs.knowledge_drawings` is on for the person who asked. */
  drawings?: boolean
  /** JSY-5: `specs.past_versions` and `specs.knowledge` are on for them. */
  pastVersions?: boolean
  /** GRN-6.2: the prompt asks where the agent had to guess (`specs.agent_job_guesses` on for the person who asked). */
  guesses?: boolean
  /**
   * TRC-1: the prompt asks for the sources of what the agent writes: `specs.requirement_sources` and `specs.knowledge`
   * are on for the person who asked, and there is a knowledge file they may read.
   */
  namedSources?: boolean
  /**
   * REG-1: the prompt asks for an open point where two sources cannot both hold: `specs.open_points` and
   * `specs.knowledge` are on for the person who asked, and there is a knowledge file they may read.
   */
  openPoints?: boolean
  /** REG-4: the prompt asks for the assumptions the agent went on with (`specs.open_points` on for the person who asked). */
  assumptions?: boolean
  /**
   * SSK-2.2: the team's writing rules go into the prompt (the skills tied to the target's kind of writing, read as the
   * person who asked); false while `specs.skill_rules` is off for the organisation and that person.
   */
  skillRules?: boolean
  /** DPH-3: `specs.full_depth` is on for the person who asked: the project's list of cases stands under the rules of requirements. */
  fullDepth?: boolean
  /** #2547: `specs.two_ways` is on for the person who asked: a day or an amount that can be two is asked and never chosen. */
  twoWays?: boolean
  /**
   * DSI-4: the project's agreed terms that occur in these texts or in the features the spec changes, for the prompt
   * (terms.ts `promptTerms`: none while `specs.terms` is off). Absent: the prompt says nothing about terms.
   */
  terms?: (about: { specId?: string | null; texts: readonly string[] }) => Promise<Term[]>
  /** LNG-4: all of the project's agreed terms, for what the code calls the things a search of it asks for. */
  allTerms?: () => Promise<Term[]>
  /**
   * IMP-3: a draft of requirements lists the rules of the features the spec changes and asks which of them it changes,
   * and a feature update keeps to the rules people linked; null while `specs.rule_states` is off. `at`: the job's time.
   * RUL-2: with `certainty` (`specs.rule_certainty`), the ones an agent concluded are called uncertain.
   */
  ruleStates?: { at: Date; certainty: boolean } | null
}

/**
 * What a kind's `onResult` answers: the suggestions made and skipped, or why the job failed. GRN-6.2: `guessCount`, the
 * comment threads a draft or refine left where it had to guess.
 */
export type AgentJobOutcome =
  | { suggestionCount: number; skippedCount: number; guessCount?: number }
  | { error: AgentJobErrorCode; detail?: string; status?: 'failed' | 'canceled'; suggestionCount?: number; skippedCount?: number; guessCount?: number }

/** One kind of agent job: `draft` and `refine` here; SAG-05, SAG-06 and SAG-08 register theirs. */
export interface AgentJobKind {
  kind: string
  /**
   * SAG-04: whether an automation's `agent_job` action may name this kind (422 `invalid_action` otherwise). `refine`
   * and SAG-08's `analyze_requirements` and `check_against_code` are; a kind that needs a person's selection is not.
   */
  automatable?: boolean
  /** CWK-7: what its work is, for the model of an automation's job (absent: `other`). */
  work?: ModelWork
  /**
   * TIM-3: the kind is a step of long work, which has a model of its own (`long-work.ts`): this one, `null` for the default, or `gone` when the
   * one that was given to it is not offered any more: then the job ends, and nothing is asked. Asked only while the words for the models are on.
   */
  modelOf?(tx: OrgTx, job: AgentJobRow): Promise<ModelBehindWord | 'gone' | null>
  /** GRN-6.1: the kind takes the person's `sources` (draft and refine); another kind answers 400 for them. */
  takesSources?: boolean
  /** TRC-9: the texts that `onResult` would show to the project; with it, an answer that rests on a restricted file waits for its person first. */
  textsOf?(reply: string, context: unknown): string[]
  /** TRC-9: the kind writes for others and nobody is asked: its job gets no file that is restricted in its project. */
  openFilesOnly?: boolean
  /** KNW-4: the one file that a job of an `openFilesOnly` kind gets all the same: its result is shown only to who may open that one. */
  aboutFile?(tx: OrgTx, job: Pick<AgentJobRow, 'result'>): Promise<string | null>
  /** RPL-9: nothing of its answer comes into the project, so it also works in one whose system was switched off. */
  writesNothing?: boolean
  /** DRD-8: the kind may work in the organisation's knowledge project (KB-3) besides a project of people. */
  knowledgeProject?: boolean
  /** Checks the input and the person's permission and finds the target, in the request's transaction; throws the refusals of step 4. */
  authorize(tx: OrgTx, actor: SpecsActor, input: CreateAgentJobInput, env: AgentJobsEnv): Promise<AgentJobTargetInfo>
  /** The prompt, from the stored Markdown of the documents (pending suggestions excluded), in the dispatcher's transaction. */
  buildRequest(tx: OrgTx, job: AgentJobRow, ctx: AgentJobBuildContext): Promise<AgentJobRequestPlan>
  /**
   * The agent's answer to suggestions. Runs outside any transaction: each suggestion is a server change of SPC-02
   * (`createBlockSuggestion`), which stores the document before the record.
   */
  onResult(env: AgentJobsEnv, job: AgentJobRow, result: SpecAgentJobResult & { reply: string }, context: unknown): Promise<AgentJobOutcome>
  /** DFT-6: the job ended without what it was for (failed, refused, canceled): in the transaction that ends it, for what waited for it. */
  onEndedWithout?(tx: OrgTx, job: AgentJobRow): Promise<void>
}

const KINDS = new Map<string, AgentJobKind>()

/** Adds a kind (a second registration of a name throws). Returns a function that removes it (tests). */
export function registerAgentJobKind(k: AgentJobKind): () => void {
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(k.kind)) throw new Error(`agent job kind must be 1 to 40 of a-z 0-9 _: ${k.kind}`)
  if (KINDS.has(k.kind)) throw new Error(`agent job kind registered twice: ${k.kind}`)
  KINDS.set(k.kind, k)
  return () => {
    if (KINDS.get(k.kind) === k) KINDS.delete(k.kind)
  }
}

export function agentJobKind(kind: string): AgentJobKind | undefined {
  return KINDS.get(kind)
}

// ── create ──────────────────────────────────────────────────────────────────

/** Jobs are enqueued only in the transaction that inserts or changes their row, so this queue never connects itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('agent jobs enqueue their PLT-02 jobs in the transaction of the change only')
    },
  }),
)

export function invalid(path: string, message: string): ApiError {
  return new ApiError('validation_failed', undefined, { details: [{ path, message }] })
}

function refused(env: AgentJobsEnv, orgId: string, limit: AgentLimit): void {
  env.metrics.limitRefusals.inc({ limit })
  if (limit === 'daily_cost') noteDailyCostRefusal(orgId, env.now())
  env.logger.info('Agent job refused at a limit', { event: 'specs.agent_job.refused', org_id: orgId, limit })
}

const roundUsd = (n: number) => Math.round(n * 10_000) / 10_000

/** The details of an agent job event (ids, kind, target, status, codes, counts, cost). */
export function jobEventData(job: AgentJobRow, extra: Partial<AuditDetailsOf<'specs.agent_job.finished'>> = {}): AuditDetailsOf<'specs.agent_job.finished'> {
  return {
    project_id: job.projectId,
    ...(job.specId ? { spec_id: job.specId } : {}),
    ...(job.documentId ? { document_id: job.documentId } : {}),
    kind: job.kind,
    ...(job.target ? { target: job.target } : {}),
    source: job.source,
    status: job.status,
    ...(job.errorCode ? { error_code: job.errorCode } : {}),
    max_cost_usd: job.maxCostUsd,
    ...(job.costUsd !== null ? { cost_usd: job.costUsd } : {}),
    ...(job.inputTokens !== null ? { input_units: job.inputTokens } : {}),
    ...(job.outputTokens !== null ? { output_units: job.outputTokens } : {}),
    ...extra,
  }
}

/** The document that an event of the job names, for the pages that show it: its own, or the one that a job which does not write into it is about. */
function aboutDocument({ documentId, result }: Pick<AgentJobRow, 'documentId' | 'result'>): { documentId?: string } {
  const about = documentId ?? result?.documentId
  return typeof about === 'string' ? { documentId: about } : {}
}

/** The actor of a job's activity rows: the person who asked (directly, or through an automation). */
function jobActor(job: Pick<AgentJobRow, 'requestedBy' | 'source' | 'automationId'>) {
  return {
    source: job.source,
    actorUserId: job.requestedBy,
    ...(job.automationId ? { sourceRef: `automation:${job.automationId}` } : {}),
  }
}

/**
 * Create a job in `tx` (a transaction of its organisation): every check and refusal of steps 4 and 7, the row, the
 * dispatch job, the usage record and the `requested` event. The caller's transaction commits them together.
 */
export async function createAgentJob(tx: OrgTx, input: CreateAgentJobInput): Promise<AgentJobRow> {
  return createAgentJobWith(agentJobsEnv(), tx, input)
}

/** `createAgentJob` with its environment given (the routes, tests). */
export async function createAgentJobWith(env: AgentJobsEnv, tx: OrgTx, input: CreateAgentJobInput): Promise<AgentJobRow> {
  const kind = KINDS.get(input.kind)
  if (!kind) throw invalid('body.kind', 'is not a kind of agent job')
  if (!env.flagEnabled('specs.agent_drafting', { orgId: tx.orgId, userId: input.requestedBy })) {
    throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_drafting' } })
  }
  if (input.instruction !== undefined && input.instruction.length > 4000) throw invalid('body.instruction', 'must be at most 4000 characters')
  const cap = input.maxCostUsd ?? env.config.jobMaxCostUsd
  const mostUsd = Math.max(env.config.jobMaxCostUsd, input.productReading?.mostUsd ?? 0, input.depthCheck?.mostUsd ?? 0)
  if (!(cap > 0) || cap > mostUsd) throw invalid('maxCostUsd', `must be above 0 and at most ${mostUsd}`)
  if (!(await (kind.knowledgeProject ? findLiveDocumentProject : findLiveProject)(tx, input.projectId))) throw new ApiError('not_found')

  if (input.sources !== undefined) {
    if (!kind.takesSources) throw invalid('body.sources', 'is only for draft and refine')
    if (input.sources.length === 0 || input.sources.length > AGENT_JOB_LIMITS.sourcesMax) throw invalid('body.sources', `must hold 1 to ${AGENT_JOB_LIMITS.sourcesMax} sources`)
  }

  const actor: SpecsActor = { userId: input.requestedBy, source: input.source === 'automation' ? 'automation' : 'person' }
  const target = await kind.authorize(tx, actor, input, env)
  if (!kind.writesNothing) await refuseReadOnly(tx, input.projectId)
  // GRN-6.1: each source checked with the person's rights before anything is queued or counted
  const leftOut = input.again?.leftOutFiles ?? input.leftOutFiles ?? []
  const same = (input.again?.sources ?? []).filter((s) => s.kind !== 'knowledgeFile' || !leftOut.includes(s.id))
  let sources: Awaited<ReturnType<typeof checkedJobSources>> | null = same.length > 0 ? [...same] : null
  if (input.sources?.length) {
    const who = { orgId: tx.orgId, userId: input.requestedBy }
    if (!env.flagEnabled('specs.agent_job_sources', who)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.agent_job_sources' } })
    sources = await checkedJobSources(tx, { userId: input.requestedBy, projectId: input.projectId, knowledgeOn: env.flagEnabled('specs.knowledge', who) }, input.sources)
  }
  // ACC-2: a person learns now that the agent has no AI connection, and nothing is queued or counted. An automation's
  // job is queued, and the dispatcher ends it `refused` / `no_ai_connection` (its run shows why).
  const ready = input.source !== 'automation' ? await refuseWhenNotReady(tx, input.projectId, env.hostedModel) : { hostedModel: false }
  // SRC-15: about a file that a label keeps from the model there is nothing to ask it
  if (input.knowledgeFileId !== undefined && (await isKeptFromJobs(tx, input.knowledgeFileId, ready.hostedModel))) {
    throw new ApiError('invalid_target', 'The label of this file keeps it from the agent.', { details: { reason: 'kept_by_label' } })
  }

  const nowMs = env.now()
  await lockOrgAgentJobs(tx)
  if (target.documentId) {
    const running = await activeJobOfDocument(tx, target.documentId)
    if (running) throw jobRunning(running)
  }
  if (input.source === 'person') {
    const rate = personRateDecision(await personJobsLastHour(tx, input.requestedBy, nowMs), nowMs, env.config.personJobsPerHour)
    if (!rate.allowed) {
      refused(env, tx.orgId, 'person_rate')
      throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(rate.retryAfterSeconds) }, details: { retryAfterSeconds: rate.retryAfterSeconds } })
    }
  }
  await requireBudget(tx, { userId: input.requestedBy, work: 'specs' })
  // ACC-5: on Nexgile's own model the day's limit is its own, lower cap
  const day = await agentDayLimit(tx, env, ready.hostedModel)
  const today = await agentDayCost(tx, tx.orgId, nowMs, { withRecovery: ready.hostedModel })
  const spend = dailyCostDecision(today.spentUsd, cap, day.limitUsd, nowMs, today.heldUsd)
  // OLD-3, WHL-1: a long recovery run has a limit of the day of its own, which its work keeps to
  if (!spend.allowed && !input.ruleCheck && !input.productReading) {
    refused(env, tx.orgId, 'daily_cost')
    throw dayCostRefusal("The organisation's agent jobs reached today's cost limit.", spend, day.raisable)
  }
  if (ready.hostedModel) await refusePastHostedPlanCap(env, tx, cap, input.meta?.requestId ?? null)
  if (env.quotas) {
    const q = await env.quotas.check(tx, 'specs.agent_jobs.daily', { adding: 1 })
    if (!q.allowed) {
      refused(env, tx.orgId, 'jobs_daily')
      throw await env.quotas.refusal(tx, 'specs.agent_jobs.daily', q, { requestId: input.meta?.requestId ?? null })
    }
  }

  const id = Bun.randomUUIDv7()
  const at = new Date(nowMs)
  try {
    await tx.named('specs.agent_jobs.insert')`
      insert into agent_jobs (id, org_id, project_id, spec_id, document_id, kind, target, source, requested_by, automation_id, status,
                              instruction, selection, base_versions, max_cost_usd, created_at, result, sources, left_out_files, model_word)
      values (${id}, ${tx.orgId}, ${input.projectId}, ${target.specId}, ${target.documentId}, ${kind.kind}, ${target.target}, ${input.source},
              ${input.requestedBy}, ${input.automationId ?? null}, 'queued', ${input.instruction ?? null},
              ${(input.selection ?? null) as Record<string, unknown> | null}::jsonb, ${target.baseVersions as unknown as Record<string, unknown>[]}::jsonb,
              ${cap}, ${at}, ${(target.result ?? null) as Record<string, unknown> | null}::jsonb, ${(sources as unknown as Record<string, unknown>[] | null) ?? null}::jsonb, ${textArray(leftOut)}::uuid[], ${input.model ?? null})`
  } catch (err) {
    // The unique index (one job not final per document). The organisation's lock above orders requests, so only a job
    // inserted outside this function can get here; the transaction is aborted, so the refusal names nobody.
    if (target.documentId && sqlState(err) === '23505') throw new ApiError('job_running', 'An agent job of this document is still running.')
    throw err
  }
  await IN_TX.enqueue({ kind: DISPATCH_JOB, payload: { jobId: id }, dedupeKey: `agent-job:${id}`, maxAttempts: DISPATCH_MAX_ATTEMPTS }, tx)
  if (env.usage) {
    await env.usage.record(tx, {
      meter: 'specs.agent_jobs',
      quantity: 1,
      occurredAt: at,
      userId: input.requestedBy,
      dimensions: { projectId: input.projectId },
      source: 'specs-agent',
      idempotencyKey: `agent-job:${id}`,
    })
  }
  const job = await readJob(tx, id)
  if (!job) throw new Error('agent_jobs: the insert returned no row')
  await recordSpecsEvent(tx, env.events, {
    projectId: job.projectId,
    verb: 'specs.agent_job.requested',
    objectType: 'spec_agent_job',
    objectId: job.id,
    ...(job.specId ? { specId: job.specId } : {}),
    ...aboutDocument(job),
    eventType: 'agent_job.changed',
    ...jobActor(job),
    data: jobEventData(job, { has_instruction: job.instruction !== null, has_selection: job.selection !== null, ...(sources ? { source_count: sources.length } : {}) }),
    ...(input.meta ? { meta: input.meta } : {}),
  })
  return job
}

function jobRunning(running: AgentJobRow): ApiError {
  const who = running.requestedByName ?? 'someone'
  return new ApiError('job_running', `An agent job of this document is still running (started by ${who}).`, {
    details: { jobId: running.id, requestedBy: running.requestedBy, requestedByName: running.requestedByName, status: running.status },
  })
}

// ── finish and cancel ───────────────────────────────────────────────────────

export interface FinishInput {
  status: Extract<AgentJobStatus, 'succeeded' | 'failed' | 'canceled' | 'refused'>
  errorCode?: AgentJobErrorCode | null
  /** A short code only (a limit key, the runner's or provider's code); never model or document text. */
  errorDetail?: string | null
  suggestionCount?: number
  skippedCount?: number
  /** GRN-6.2: the comment threads left where the agent had to guess. */
  guessCount?: number
  usage?: { model?: string | undefined; inputTokens: number; outputTokens: number; costUsd: number } | null
}

const cutCode = (s: string | null | undefined, max: number) => (s ? s.replace(/[^A-Za-z0-9_.:/ -]/g, '_').slice(0, max) : null)

/**
 * Gives `job` (locked by the caller in `tx`) its final status: counts, usage, error code, the instruction and selection
 * set to null (and the sources' passage texts, GRN-6.1), and the `finished` event (with `canceled` too when it was cancelled by someone). Returns the new row;
 * call `observeFinished` after the transaction commits.
 */
export async function finishJob(env: AgentJobsEnv, tx: OrgTx, job: AgentJobRow, f: FinishInput, by?: { canceledBy?: SpecsActor; meta?: SpecsRequestMeta }): Promise<AgentJobRow> {
  const at = new Date(env.now())
  const u = f.usage
  await tx.named('specs.agent_jobs.finish')`
    update agent_jobs set
      status = ${f.status}, error_code = ${f.errorCode ?? null}, error_detail = ${cutCode(f.errorDetail, 200)},
      suggestion_count = ${f.suggestionCount ?? job.suggestionCount}, skipped_count = ${f.skippedCount ?? job.skippedCount},
      guess_count = ${f.guessCount ?? job.guessCount},
      model = coalesce(${cutCode(u?.model, 200)}, model),
      input_tokens = coalesce(${u ? Math.max(0, Math.round(u.inputTokens)) : null}::int, input_tokens),
      output_tokens = coalesce(${u ? Math.max(0, Math.round(u.outputTokens)) : null}::int, output_tokens),
      cost_usd = coalesce(${u ? roundUsd(Math.max(0, u.costUsd)) : null}::numeric, cost_usd),
      instruction = null, selection = null, finished_at = ${at},
      -- GRN-6.1: a final job keeps its sources' names, never a passage's text (nor the start of it its chip showed)
      sources = case when sources is null then null else (
        select jsonb_agg(case when jsonb_typeof(e->'passage') = 'object' then jsonb_set(e - 'passageText', '{passage,quote}', '""'::jsonb) else e - 'passageText' end order by n)
        from jsonb_array_elements(sources) with ordinality as x(e, n)) end
    where id = ${job.id} and org_id = ${tx.orgId}`
  await forgetReader(tx, { jobId: job.id })
  await leaveLine(tx, jobSubject(job.id), at)
  const row = await readJob(tx, job.id)
  if (!row) throw new Error('agent_jobs: the finished job is gone')
  const durationMs = Math.max(0, at.getTime() - row.createdAt.getTime())
  const base = { projectId: row.projectId, objectType: 'spec_agent_job', objectId: row.id, ...(row.specId ? { specId: row.specId } : {}), ...aboutDocument(row), eventType: 'agent_job.changed' }
  if (f.status === 'canceled' && by?.canceledBy) {
    await recordSpecsEvent(tx, env.events, {
      ...base,
      verb: 'specs.agent_job.canceled',
      source: by.canceledBy.source,
      actorUserId: by.canceledBy.userId,
      data: jobEventData(row),
      ...(by.meta ? { meta: by.meta } : {}),
    })
  }
  await recordSpecsEvent(tx, env.events, {
    ...base,
    verb: 'specs.agent_job.finished',
    ...jobActor(row),
    data: jobEventData(row, { suggestion_count: row.suggestionCount, skipped_count: row.skippedCount, ...(row.guessCount > 0 ? { guess_count: row.guessCount } : {}), duration_ms: durationMs }),
  })
  if (row.status !== 'succeeded') await KINDS.get(row.kind)?.onEndedWithout?.(tx, row)
  return row
}

/** Metrics and the `specs.agent_job.finished` log line of a job that just ended (after its transaction committed). */
export function observeFinished(env: AgentJobsEnv, row: AgentJobRow): void {
  const durationMs = Math.max(0, (row.finishedAt?.getTime() ?? env.now()) - row.createdAt.getTime())
  env.metrics.jobs.inc({ kind: row.kind, status: row.status })
  if (row.status === 'failed') env.metrics.failures.inc({ kind: row.kind, error_code: row.errorCode ?? 'none' })
  env.metrics.duration.observe({ kind: row.kind }, durationMs / 1000)
  if (row.costUsd !== null) env.metrics.cost.observe({ kind: row.kind }, row.costUsd)
  env.logger.info('Agent job finished', {
    event: 'specs.agent_job.finished',
    job_id: row.id,
    org_id: row.orgId,
    kind: row.kind,
    status: row.status,
    error_code: row.errorCode,
    error_detail: row.errorDetail,
    duration_ms: durationMs,
    cost_usd: row.costUsd,
    suggestion_count: row.suggestionCount,
    skipped_count: row.skippedCount,
    guess_count: row.guessCount,
  })
}

export type CancelBy = { userId: string; meta?: SpecsRequestMeta } | { automation: string }

/**
 * Cancel a job: the person who asked, an Admin of its project (an organisation owner or admin is one), or the
 * automation that started it (403 `forbidden` for anyone else who can see it). A final job is answered unchanged.
 * `stopped` is true when this call ended it (then call `observeFinished` and `stopRunnerJob` after the commit).
 */
export async function cancelAgentJob(tx: OrgTx, jobId: string, by: CancelBy): Promise<AgentJobRow> {
  return (await cancelAgentJobWith(agentJobsEnv(), tx, jobId, by)).job
}

export async function cancelAgentJobWith(env: AgentJobsEnv, tx: OrgTx, jobId: string, by: CancelBy): Promise<{ job: AgentJobRow; stopped: boolean }> {
  const job = await readJob(tx, jobId, { lock: true })
  if (!job) throw new ApiError('not_found')
  let actor: SpecsActor
  if ('automation' in by) {
    if (job.automationId !== by.automation || !job.requestedBy) throw new ApiError('forbidden')
    actor = { userId: job.requestedBy, source: 'automation', sourceRef: `automation:${by.automation}` }
  } else {
    actor = { userId: by.userId, source: 'person' }
    if (job.requestedBy !== by.userId) {
      const project = await findLiveProject(tx, job.projectId)
      const role = project ? await effectiveRole(tx, { userId: by.userId }, project) : null
      if (!role) throw new ApiError('not_found')
      if (!runsProject(role)) throw new ApiError('forbidden', 'Only the person who started the job or an Admin can cancel it.')
    }
  }
  if (job.finishedAt) return { job, stopped: false }
  const row = await finishJob(env, tx, job, { status: 'canceled', errorCode: 'canceled' }, { canceledBy: actor, ...('meta' in by && by.meta ? { meta: by.meta } : {}) })
  return { job: row, stopped: true }
}

/** What a runner says a turn used, with nothing in it that is no number. */
export const turnUsage = (u: SpecAgentJobResult['usage']): NonNullable<FinishInput['usage']> => ({
  ...(typeof u.model === 'string' && u.model ? { model: u.model } : {}),
  inputTokens: Number.isFinite(u.inputTokens) ? u.inputTokens : 0,
  outputTokens: Number.isFinite(u.outputTokens) ? u.outputTokens : 0,
  costUsd: Number.isFinite(u.costUsd) ? u.costUsd : 0,
})

/**
 * What the turn of a job cost that was stopped before its answer came: the money is spent, so the job says it, and the automation's run that
 * it worked for, and it counts in the day (`agentDayCost`) and in the automation's month. Once for a job, and never over what its answer said.
 */
export async function keepJobUsage(env: AgentJobsEnv, job: Pick<AgentJobRow, 'id' | 'orgId' | 'kind'>, usage: NonNullable<FinishInput['usage']>): Promise<void> {
  try {
    const rows = await env.db.withOrg(
      job.orgId,
      (tx) => tx.named('specs.agent_jobs.keep_usage')<{ costUsd: number; hasEnded: boolean }>`
        with kept as (update agent_jobs set model = coalesce(model, ${cutCode(usage.model, 200)}), input_tokens = ${Math.max(0, Math.round(usage.inputTokens))}::int,
            output_tokens = ${Math.max(0, Math.round(usage.outputTokens))}::int, cost_usd = ${roundUsd(Math.max(0, usage.costUsd))}::numeric
          where id = ${job.id} and org_id = ${tx.orgId} and cost_usd is null
          returning cost_usd, finished_at, automation_id),
        run as (update automation_runs r set cost_usd = k.cost_usd from kept k
          where r.org_id = ${tx.orgId} and r.automation_id = k.automation_id and r.agent_job_id = ${job.id} and r.finished_at is not null and r.cost_usd is null)
        select cost_usd::float8 as "costUsd", finished_at is not null as "hasEnded" from kept`,
      { name: 'specs.agent_jobs.keep_usage' },
    )
    // one that has not ended is observed with its cost when it does
    if (rows[0]?.hasEnded) env.metrics.cost.observe({ kind: job.kind }, rows[0].costUsd)
  } catch (err) {
    env.logger.warn('Agent job: what a stopped turn cost could not be written down', { event: 'specs.agent_job.usage_lost', job_id: job.id, org_id: job.orgId, cost_usd: usage.costUsd, error: err instanceof Error ? err.name : 'error' })
  }
}

/**
 * Tells the job's runner to stop its turn (`specs:cancelAgentJob`), without waking a stopped runner, and keeps what the turn had cost. Best
 * effort: a runner that cannot be reached has no turn running for long (the turn's own timeout stops it).
 */
export async function stopRunnerJob(env: AgentJobsEnv, job: Pick<AgentJobRow, 'id' | 'orgId' | 'kind' | 'workspaceId' | 'requestedBy' | 'automationId'>, runnerWorkspaceId: string | null): Promise<boolean> {
  if (!job.workspaceId || !runnerWorkspaceId) return false
  try {
    const answer = await env.runnerCalls.callRunner<Partial<SpecAgentJobStop> | null>({ orgId: job.orgId, workspaceId: job.workspaceId }, 'specs:cancelAgentJob', [runnerWorkspaceId, job.id], {
      service: 'specs-agent',
      actingFor: actingForOf(job),
      wake: false,
      timeoutMs: 10_000,
    })
    if (answer?.usage && typeof answer.usage === 'object') await keepJobUsage(env, job, turnUsage(answer.usage))
    return answer?.stopped === true
  } catch (err) {
    env.logger.info('Agent job: the runner was not told to stop', { event: 'specs.agent_job.cancel_unsent', job_id: job.id, org_id: job.orgId, reason: (err as { reason?: string }).reason ?? 'error' })
    return false
  }
}

/** PLT-15's `actingFor` of a job: the automation for SAG-04's jobs, else the person who asked. */
export function actingForOf(job: Pick<AgentJobRow, 'requestedBy' | 'automationId'>): { userId: string } | { automation: string } {
  if (job.automationId) return { automation: job.automationId }
  if (!job.requestedBy) throw new Error('agent job has no requester')
  return { userId: job.requestedBy }
}
