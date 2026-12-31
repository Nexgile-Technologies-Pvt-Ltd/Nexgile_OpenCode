/**
 * What the agent writes about an urgent fix once its pull request is merged (IMP-5): what changed for the people who use
 * the product, which rules of the features it touches, and which test files came with it. The changed rules become
 * suggestions on the feature documents, which a person accepts or rejects; the debt waits for them.
 *
 * - `queueDraft` marks the fix `waiting` and enqueues `specs.urgent_fix.draft`, after the merge or when a person asks
 *   again. The job starts the agent job `urgent_fix` as the person who owes the spec (else who recorded it, else the
 *   project's responsible person of drift checks) while they may suggest, and marks the fix `started`; a refusal marks
 *   it `failed` with its reason. The organisation's daily cost and job limits hold; the daily look
 *   (`pull-request.ts`) tries again what one of them stopped.
 * - The agent reads its prompt only (`noFiles`): the merged pull request's title, description and differences, the changed
 *   files whole (at most ten, tests and new files left out), read from the host while the prompt is made and never stored, and the numbered rules of the project's features, those whose
 *   code links name a changed file first. A checkout would let a folder that cannot be fetched keep the draft away.
 * - The answer may name only rules the prompt listed and files the pull request changed (`parseUrgentFixReply`); a test
 *   file it did not name is added from the pull request itself (`testFilesOf`). An
 *   approved feature takes no suggestion: its changes are named in the report alone. The report is kept with the fix
 *   (`urgent_fixes.draft`), because the job's own is cleared after 90 days and an audit asks later. A second draft adds to
 *   it: what the first one changed and still stands is kept (`standingChanges`).
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { UrgentFixReport } from '@nexgile/platform-client'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { parseFeatureRules, ruleKey, type FeatureRule } from '@nexgile/spec-model/feature-rules'
import { applyUrgentFixChanges, buildUrgentFixPrompt, parseUrgentFixReply, URGENT_FIX_REPLY, type UrgentFixDraft, type UrgentFixFile } from '@nexgile/spec-model/urgent-fix'
import { ApiError } from '../../http/errors.ts'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { maySuggest, readDriftSettings, responsibleOf } from '../../drift/settings.ts'
import { isCovered } from '../../drift/uncovered.ts'
import { onSpecsActivity, recordSpecsEvent, type SpecsActivityEntry } from '../activity.ts'
import { planSuggestions } from '../agent-jobs/block-diff.ts'
import { AgentJobTargetGone, invalidTarget, writeBlockSuggestions } from '../agent-jobs/document-kinds.ts'
import { jsonbTextBytes, refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { configuredAgentJobsEnv, createAgentJobWith, invalid, registerAgentJobKind, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs, type SpecsCheck } from '../authz.ts'
import { readProject } from '../design-docs/coverage.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { isConnectedHost } from '../repo-sync/host-error-types.ts'
import { settledFeatureText } from '../rule-ids.ts'
import { readChangedFiles, readPullRequest, withWholeFiles, type HostRepository, type UrgentFixHost } from './host.ts'
import { namesOf, type UrgentFixWrites } from './service.ts'
import { lockFix, readFix, reportOf, URGENT_FIXES_FLAG, type UrgentFixRow } from './store.ts'

export const URGENT_FIX_KIND = 'urgent_fix'
export const DRAFT_JOB = 'specs.urgent_fix.draft'
export const DRAFT_FINISHED_SUBSCRIBER = 'urgent_fixes.draft_finished'
/** Features whose rules one prompt may hold; the nearest to the changed files come first. */
const FEATURES_MAX = 200
/** `urgent_fixes.draft` holds 262,144 bytes as PostgreSQL prints them. */
const REPORT_MAX_BYTES = 250_000

export interface UrgentFixesEnv extends UrgentFixWrites {
  db: Db
  logger: Logger
  flagEnabled: (key: typeof URGENT_FIXES_FLAG | 'specs.agent_drafting' | 'specs.rule_evidence', ctx: { orgId: string; userId?: string }) => boolean
  check: SpecsCheck
  host: UrgentFixHost
  notifier: SpecsNotifier
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('urgent fixes enqueue their jobs in the transaction of the change only')
    },
  }),
)

// ── starting ────────────────────────────────────────────────────────────────

/** Marks the fix's draft `waiting` and enqueues its job, which does nothing unless it waits (the caller holds the fix's row). */
export async function queueDraft(tx: OrgTx, fixId: string, at: Date): Promise<void> {
  await tx.named('specs.urgent_fixes.draft_waiting')`
    update urgent_fixes set draft_state = 'waiting', draft_reason = null, draft_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${fixId}`
  await IN_TX.enqueue({ kind: DRAFT_JOB, payload: { fixId }, maxAttempts: 4 }, tx)
}

async function draftFailed(tx: OrgTx, fixId: string, reason: string, at: Date): Promise<void> {
  await tx.named('specs.urgent_fixes.draft_failed')`
    update urgent_fixes set draft_state = 'failed', draft_reason = ${reason.replace(/[^a-z0-9_:]/g, '_').slice(0, 80)}, draft_at = ${at}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${fixId} and draft_state in ('waiting', 'started')`
}

/** Who the agent works for: the owner of the debt, else who recorded it, else who drift checks are attributed to. */
async function draftPerson(env: UrgentFixesEnv, tx: OrgTx, row: UrgentFixRow): Promise<string | null> {
  const drift = await readDriftSettings(tx, row.projectId)
  for (const userId of [row.ownerId, row.recordedBy, drift ? responsibleOf(drift) : null]) {
    if (userId && (await maySuggest(tx, row.projectId, userId, env.check))) return userId
  }
  return null
}

class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`urgent fix draft refused: ${refusal.code}`)
  }
}

export type DraftOutcome = { kind: 'started'; jobId: string } | { kind: 'failed'; reason: string } | { kind: 'skipped' }

/** The `specs.urgent_fix.draft` job: starts the agent job of a fix whose draft waits, or records why none runs. */
export async function startDraft(env: UrgentFixesEnv, orgId: string, fixId: string): Promise<DraftOutcome> {
  const jobs = configuredAgentJobsEnv()
  if (!jobs) throw new Error(`${DRAFT_JOB}: agent jobs are not configured in this process`)
  const at = () => new Date(env.now())
  let outcome: DraftOutcome
  try {
    outcome = await env.db.withOrg(
      orgId,
      async (tx): Promise<DraftOutcome> => {
        const row = await lockFix(tx, fixId)
        if (row.draftState !== 'waiting') return { kind: 'skipped' }
        const why = async (reason: string): Promise<DraftOutcome> => {
          await draftFailed(tx, fixId, reason, at())
          return { kind: 'failed', reason }
        }
        if (row.state !== 'open') return why('closed')
        if (!env.flagEnabled(URGENT_FIXES_FLAG, { orgId })) return why('turned_off')
        const person = await draftPerson(env, tx, row)
        if (!person) return why('no_person')
        if (!env.flagEnabled('specs.agent_drafting', { orgId, userId: person })) return why('feature_disabled')
        let job: { id: string }
        try {
          job = await createAgentJobWith(jobs, tx, { projectId: row.projectId, kind: URGENT_FIX_KIND, requestedBy: person, source: 'automation', urgentFixId: fixId })
        } catch (err) {
          // the refusal may come after a write: roll back, and record the reason in a transaction of its own
          if (err instanceof ApiError) throw new Refused(err)
          throw err
        }
        // `draft` stays: an earlier report is kept until the new one takes over what still stands of it, also when this one fails
        await tx.named('specs.urgent_fixes.draft_started')`
          update urgent_fixes set draft_state = 'started', draft_reason = null, draft_job_id = ${job.id}, draft_at = ${at()}, updated_at = ${at()} where org_id = ${tx.orgId} and id = ${fixId}`
        await recordSpecsEvent(tx, env.events, { projectId: row.projectId, verb: 'specs.urgent_fix.draft_started', objectType: 'urgent_fix', objectId: fixId, source: 'system', actorUserId: null, data: { project_id: row.projectId, job_id: job.id } })
        return { kind: 'started', jobId: job.id }
      },
      { name: 'specs.urgent_fixes.draft' },
    )
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return { kind: 'skipped' }
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    await env.db.withOrg(orgId, (tx) => draftFailed(tx, fixId, reason, at()), { name: 'specs.urgent_fixes.draft_refused' })
    outcome = { kind: 'failed', reason }
  }
  if (outcome.kind !== 'skipped') {
    env.logger.info(outcome.kind === 'started' ? 'The draft of an urgent fix started' : 'The draft of an urgent fix did not start', {
      event: `specs.urgent_fix.draft_${outcome.kind}`,
      org_id: orgId,
      urgent_fix_id: fixId,
      ...(outcome.kind === 'started' ? { job_id: outcome.jobId } : { reason: outcome.reason }),
    })
  }
  return outcome
}

// ── the agent job ───────────────────────────────────────────────────────────

interface Feature {
  documentId: string
  name: string
  title: string
  markdown: string
  approved: boolean
  /** The folders and files its code links name in the repository of the pull request. */
  code: Set<string>
}

/** What `onResult` needs from the time the prompt was built; `prepare` fills what it read at the host. */
interface UrgentFixContext {
  fixId: string
  features: Feature[]
  files: UrgentFixFile[]
}

async function readFeatures(tx: OrgTx, projectId: string, gitRepositoryId: string): Promise<Feature[]> {
  const project = await readProject(tx, projectId)
  const connection = project.repositories.find((r) => r.gitRepositoryId === gitRepositoryId)
  const rows = await tx.named('specs.urgent_fixes.features')<Omit<Feature, 'code'>>`
    select id as "documentId", coalesce(name, 'feature') as name, title, markdown, lock = 'approved' as approved from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null
    order by updated_at desc, id`
  const tidy = (p: string) => p.replace(/^\.?\/+/, '').replace(/\/+$/, '')
  const linksOf = Map.groupBy(project.links.filter((l) => l.repositoryId === connection?.id), (l) => l.documentId)
  return rows.map((r) => ({ ...r, code: new Set((linksOf.get(r.documentId) ?? []).map((l) => tidy(l.targetPath)).filter(Boolean)) }))
}

/** The features whose code the pull request changed first, those with the most changed files leading; then as they came. */
export function nearestFirst<F extends { code: ReadonlySet<string> }>(features: readonly F[], files: readonly Pick<UrgentFixFile, 'path'>[]): F[] {
  const touched = new Map(features.map((f) => [f, files.filter((file) => isCovered(file.path, f.code)).length]))
  return [...features].sort((a, b) => touched.get(b)! - touched.get(a)!)
}

async function repositoryOf(tx: OrgTx, row: UrgentFixRow): Promise<HostRepository> {
  const [repo] = await tx.named('specs.urgent_fixes.draft_repository')<{ id: string; installationId: string | null; fullName: string; provider: string; removed: boolean }>`
    select id, installation_id as "installationId", full_name as "fullName", provider, removed_at is not null as removed from repositories where org_id = ${tx.orgId} and id = ${row.repositoryId}`
  if (!repo || repo.removed || !repo.installationId || (repo.provider !== 'github' && !isConnectedHost(repo.provider))) throw new AgentJobTargetGone('repository_gone', 'no_repository')
  return { id: repo.id, installationId: repo.installationId, fullName: repo.fullName, provider: repo.provider }
}

const mask = (s: string): string => redactSecretsInText(s)
const cut = (s: string, max: number): string => {
  const chars = [...s]
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`
}

/**
 * The test files a person may name as the proof: those the agent named, then every other one the pull request brought. The
 * agent's own list is not enough: it may name none although the difference holds one, and then only "no test" was left to say.
 */
export function testFilesOf(named: readonly string[], files: readonly UrgentFixFile[]): string[] {
  const brought = files.filter((f) => !f.removed && isTestPath(f.path) && f.path.length <= URGENT_FIX_REPLY.pathChars).map((f) => f.path)
  return [...new Set([...named, ...brought])].slice(0, URGENT_FIX_REPLY.tests)
}

/**
 * What an earlier draft changed and what stands in the features now. A second draft reads the documents as they are, so it
 * finds nothing left to change where the first one's suggestions were accepted: without these lines the record would say
 * that the fix changed no rule.
 */
export function standingChanges(earlier: UrgentFixReport | null, features: readonly Pick<Feature, 'documentId' | 'markdown'>[]): UrgentFixReport['changes'] {
  if (!earlier) return []
  const rules = new Map(features.map((f) => [f.documentId, parseFeatureRules(f.markdown)]))
  const saysNow = (rule: FeatureRule, words: string) => ruleKey(mask(rule.text)) === ruleKey(words)
  return earlier.changes.filter((c) => {
    const now = c.feature.documentId ? rules.get(c.feature.documentId) : undefined
    if (!now) return false
    if (c.action === 'remove') return !now.some((r) => (c.ref ? r.ref === c.ref : saysNow(r, c.before ?? '')))
    return now.some((r) => (!c.ref || r.ref === c.ref) && saysNow(r, c.after ?? ''))
  })
}

/** The report as it is stored and shown: masked, with the words before and after, small enough for its column. `standing` comes from an earlier draft and stands first. */
export function reportFor(draft: UrgentFixDraft, features: readonly Pick<Feature, 'documentId' | 'name' | 'title'>[], suggested: ReadonlySet<number>, standing: UrgentFixReport['changes'] = []): UrgentFixReport {
  const kept = standing.slice(0, URGENT_FIX_REPLY.changes - draft.changes.length)
  const build = (max: number): UrgentFixReport => ({
    behaviour: draft.behaviour.map((b) => cut(mask(b), 500)),
    changes: [...kept.map((c) => ({ ...c, before: c.before && cut(c.before, max), after: c.after && cut(c.after, max) })), ...draft.changes.map((c) => {
      const f = features[c.feature]!
      return {
        action: c.action,
        feature: { documentId: f.documentId, name: f.name.slice(0, 64), title: cut(f.title, 200) },
        section: c.action === 'add' ? c.section : c.rule.section,
        ref: c.action === 'add' ? null : c.rule.ref,
        before: c.action === 'add' ? null : cut(mask(c.rule.text), max),
        after: c.action === 'remove' ? null : cut(mask(c.text), max),
        why: cut(mask(c.why), 500),
        suggested: suggested.has(c.feature),
      }
    })],
    tests: draft.tests,
  })
  const whole = build(4_000)
  return jsonbTextBytes(whole) <= REPORT_MAX_BYTES ? whole : build(500)
}

export function urgentFixKind(envOf: () => UrgentFixesEnv | null): AgentJobKind {
  return {
    kind: URGENT_FIX_KIND,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'documentId', 'instruction', 'selection', 'specId', 'workItemIds', 'sources', 'driftCheckId'])
      // only `startDraft` creates it (SAG-01's create route does not list the kind)
      if (input.source !== 'automation' || !input.urgentFixId) throw invalid('body.kind', 'is not a kind of agent job')
      const row = await readFix(tx, input.urgentFixId)
      if (!row || row.projectId !== input.projectId || row.draftState !== 'waiting' || !row.repositoryId || row.prNumber === null) throw invalidTarget('urgent_fix_gone', 'The urgent fix waits for no draft.')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: URGENT_FIX_KIND, urgentFixId: row.id, counts: {} } }
    },

    async buildRequest(tx, job) {
      const env = envOf()
      if (!env) throw new AgentJobTargetGone('urgent_fixes_unconfigured', 'turn_failed')
      if (!env.flagEnabled(URGENT_FIXES_FLAG, { orgId: job.orgId })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const fixId = (job.result as { urgentFixId?: string } | null)?.urgentFixId
      const row = fixId ? await readFix(tx, fixId) : null
      if (!row || row.draftJobId !== job.id || row.draftState !== 'started' || row.state !== 'open' || row.prNumber === null) throw new AgentJobTargetGone('urgent_fix_gone')
      const repo = await repositoryOf(tx, row)
      const context: UrgentFixContext = { fixId: row.id, features: await readFeatures(tx, job.projectId, repo.id), files: [] }
      const number = row.prNumber
      return {
        prompt: '',
        context,
        noFiles: true,
        prepare: async () => {
          const pr = await readPullRequest(env.host, job.orgId, repo, number)
          if (typeof pr === 'string') throw new AgentJobTargetGone(pr)
          const changed = await readChangedFiles(env.host, job.orgId, repo, number)
          if (typeof changed === 'string') throw new AgentJobTargetGone(changed)
          context.files = changed.files
          // every feature is looked at for its code: the nearest one may be the one that nobody touched for the longest
          context.features = nearestFirst(context.features, changed.files).slice(0, FEATURES_MAX)
          const files = await withWholeFiles(env.host, job.orgId, repo, pr.headSha, changed.files, (err) => env.logger.warn('The changed files of an urgent fix were not read whole', { event: 'specs.urgent_fix.files_unread', org_id: job.orgId, urgent_fix_id: row.id, err }))
          return buildUrgentFixPrompt({ text: row.text, pullRequest: { repository: repo.fullName, number, title: pr.title, body: pr.body }, files, moreFiles: changed.more, features: context.features })
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const c = raw as UrgentFixContext
      const draft = parseUrgentFixReply(result.reply, c.features, c.files)
      if (!draft) return { error: 'no_verdict', detail: 'no_urgent_fix_block' }
      if (!env || !env.flagEnabled(URGENT_FIXES_FLAG, { orgId: job.orgId })) return { error: 'feature_disabled', status: 'canceled' }
      const still = await env.db.withOrg(job.orgId, (tx) => readFix(tx, c.fixId), { name: 'specs.urgent_fixes.result_row' })
      if (!still || still.draftJobId !== job.id || still.draftState !== 'started' || still.state !== 'open') return { error: 'canceled', status: 'canceled' }

      let made = 0
      let skipped = 0
      const suggested = new Set<number>()
      for (const [i, f] of c.features.entries()) {
        const changes = draft.changes.filter((change) => change.feature === i)
        if (changes.length === 0 || f.approved) continue
        const edited = applyUrgentFixChanges(f.markdown, changes)
        // RUL-1: a new rule gets the next number where the feature's rules have ids: without one, no line of code can stand behind it
        const gone = changes.flatMap((change) => (change.action === 'remove' ? [{ ref: change.rule.ref, text: change.rule.text }] : []))
        const reply = env.flagEnabled('specs.rule_evidence', { orgId: job.orgId }) ? await settledFeatureText(env.db, job.orgId, f.documentId, f.markdown, edited, gone) : edited
        const plan = planSuggestions({ base: f.markdown, reply, kind: 'feature' })
        const { outcome } = await writeBlockSuggestions(jobs, job, result, f.documentId, plan)
        made += outcome.suggestionCount ?? 0
        skipped += outcome.skippedCount ?? 0
        if ((outcome.suggestionCount ?? 0) > 0) suggested.add(i)
        if ('error' in outcome) env.logger.warn('An urgent fix made only some of its suggestions', { event: 'specs.urgent_fix.suggestions_stopped', org_id: job.orgId, urgent_fix_id: c.fixId, error_code: outcome.error })
      }

      const report = reportFor({ ...draft, tests: testFilesOf(draft.tests, c.files) }, c.features, suggested, standingChanges(reportOf(still), c.features))
      await saveReport(jobs, job, (r) => ({ ...r, counts: { behaviour: report.behaviour.length, changes: report.changes.length, tests: report.tests.length, suggestions: made } }))
      const at = new Date(env.now())
      await env.db.withOrg(
        job.orgId,
        async (tx) => {
          const row = await lockFix(tx, c.fixId)
          if (row.draftJobId !== job.id || row.draftState !== 'started') return
          await tx.named('specs.urgent_fixes.draft_ready')`
            update urgent_fixes set draft_state = 'ready', draft_reason = null, draft = ${JSON.stringify(report)}::text::jsonb, draft_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${c.fixId}`
          if (row.ownerId) await env.notifier.notify(tx, { type: 'specs.urgent_fix.draft_ready', orgId: tx.orgId, recipients: [row.ownerId], payload: namesOf(row), actorId: null, dedupeKey: `urgent_fix:${row.id}:draft:${job.id}` })
        },
        { name: 'specs.urgent_fixes.draft_ready' },
      )
      return { suggestionCount: made, skippedCount: skipped }
    },
  }
}

/** The job's own cost limit, not the organisation's of a day (`cost_limit`): the daily look does not start it again. */
const JOB_COST_LIMIT = 'job_cost_limit'

/** A job that ended without a draft says so on its fix. */
export async function onDraftJobFinished(env: UrgentFixesEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string; error_code?: string }
  if (data.kind !== URGENT_FIX_KIND || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const [row] = await tx.named('specs.urgent_fixes.of_job')<{ id: string }>`select id from urgent_fixes where org_id = ${tx.orgId} and draft_job_id = ${jobId} and draft_state = 'started' for update`
      if (!row) return
      const [job] = await tx.named('specs.urgent_fixes.job_detail')<{ detail: string | null }>`select error_detail as detail from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      // `target_gone` alone would not say whether the pull request is gone or the host refuses Nexgile
      const reason = data.error_code === 'target_gone' && job?.detail ? job.detail : data.error_code === 'cost_limit' ? JOB_COST_LIMIT : (data.error_code ?? 'no_verdict')
      await draftFailed(tx, row.id, reason, new Date(env.now()))
    },
    { name: 'specs.urgent_fixes.draft_finished' },
  )
}

/** The agent job's kind and its subscriber (API and worker roles). Returns the function that removes them. */
export function startDrafts(envOf: () => UrgentFixesEnv): () => void {
  const offKind = registerAgentJobKind(urgentFixKind(envOf))
  const offFinished = onSpecsActivity(DRAFT_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onDraftJobFinished(envOf(), entry))
  return () => {
    offKind()
    offFinished()
  }
}

export function registerDraftJob(registry: JobRegistry, envOf: () => UrgentFixesEnv): void {
  if (registry.has(DRAFT_JOB)) return
  registry.register(DRAFT_JOB, {
    samplePayload: { fixId: '01a2273d-97a2-7000-9e62-0000000000f1' },
    maxAttempts: 4,
    async handler(payload, ctx: JobContext) {
      if (!ctx.orgId || typeof payload.fixId !== 'string') throw new Error(`${DRAFT_JOB} needs the job's organisation and payload.fixId`)
      await startDraft(envOf(), ctx.orgId, payload.fixId)
    },
  })
}
