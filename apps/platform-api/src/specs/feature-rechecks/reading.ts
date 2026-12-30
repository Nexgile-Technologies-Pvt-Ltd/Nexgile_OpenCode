/**
 * RUL-7 step 4: the agent reads what changed in the code of the features a look found, `RECHECK_LIMITS.atOnce` features at a
 * time, each in an agent job of the kind `feature_recheck` as the person who pressed Start.
 *
 * - `specs.recheck.read` starts the next jobs. It runs when a person starts the reading and after each job. A limit of
 *   the organisation, a switch that is off or a person who may no longer suggest stops the reading with the reason; what
 *   waits goes on when somebody starts it again. A feature that another agent job works on waits for that one.
 * - The prompt holds the feature's rules, the lines of code they were read from, and the difference (`differencesOf`),
 *   read from the host again while the prompt is made: no code is kept with the look. The agent reads nothing else.
 * - What it answers becomes suggestions (findings.ts). When each of them is written, or nothing had to be, the feature's
 *   rules are right at the commit of now (commits.ts). Not when the difference did not fit into the prompt, the agent could
 *   not judge a rule, a suggestion could not be written or the job failed: the next look compares from the same commit,
 *   unless a person says that the rules are right (`settleFeature`).
 * - A weakness in the code goes to the project's security contacts and into no suggestion (`../job-weaknesses.ts`).
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { RECHECK_LIMITS } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { rewordedRule } from '@nexgile/spec-model/rule-values'
import { buildRecheckPrompt, parseRecheckReply, recheckRulesOf, type RecheckEvidence, type RecheckFile, type RecheckRule } from '@nexgile/spec-model/feature-recheck'
import { ApiError } from '../../http/errors.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { AgentJobTargetGone, invalidTarget } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, createAgentJobWith, invalid, registerAgentJobKind, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { projectRepositories, unreadable, type CoverageEnv } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { reportJobWeaknesses, type WeaknessEnv } from '../job-weaknesses.ts'
import { hostFailure } from '../rule-evidence/check.ts'
import type { RepoRef } from '../repo-sync/git-host.ts'
import { commitsOf, writeCommits } from './commits.ts'
import { differencesOf, type Difference } from './differences.ts'
import { FEATURE_RECHECKS_FLAG, said, type RecheckEvents } from './events.ts'
import { takeBackEarlier } from './earlier.ts'
import { cutText, knownRules, mask, sourcesOf, writeFindings, type FindingsEnv, type KnownRule, type RulePiece } from './findings.ts'
import { readPairs } from './look.ts'
import { itemOfJob, readItems, readRecheck, titlesOfSameFiles, writeItem, writeRecheck, type RecheckItemRow, type RecheckRow } from './store.ts'

export const FEATURE_RECHECK_KIND = 'feature_recheck'
export const RECHECK_READ_JOB = 'specs.recheck.read'
export const RECHECK_FINISHED_SUBSCRIBER = 'feature_rechecks.job_finished'
/** While another agent job works on a feature: looked at every two minutes for about three hours; then the feature counts as failed. */
const RECHECK_READ_ATTEMPTS = 100
const BUSY_WAIT_MS = 120_000
/** What is kept of a rule that the agent could not judge. */
const UNSAID_CHARS = 300

export interface RecheckReadEnv extends CoverageEnv, RecheckEvents, FindingsEnv {
  db: Db
  /** IMP-10: where a weakness goes that the agent came across. */
  weaknesses: WeaknessEnv
  logger: Logger
  now: () => number
  flagEnabled: (key: typeof FEATURE_RECHECKS_FLAG | 'specs.agent_drafting', who: { orgId: string; userId?: string }) => boolean
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the reading of what changed is queued in the transaction of the change only')
    },
  }),
)

/** Queues the start of the next agent jobs. */
export async function queueReading(tx: OrgTx, recheckId: string): Promise<void> {
  await IN_TX.enqueue({ kind: RECHECK_READ_JOB, payload: { recheckId }, maxAttempts: RECHECK_READ_ATTEMPTS }, tx)
}

// ── starting ────────────────────────────────────────────────────────────────

class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`a feature is not read: ${refusal.code}`)
  }
}

/** Refusals that are about one feature: the others go on. */
const OWN_REFUSALS: ReadonlySet<string> = new Set(['target_gone', 'document_too_large'])

type Started = 'started' | 'full' | 'ended' | 'busy' | 'refused'

/** Starts the job of one feature that waits, none of `skip` (null: one that has to wait fails). Ends the run when nothing waits and nothing is read. */
async function startOne(env: RecheckReadEnv, orgId: string, recheckId: string, skip: Set<string> | null): Promise<Started> {
  const jobs = configuredAgentJobsEnv()
  if (!jobs) throw new Error(`${RECHECK_READ_JOB}: agent jobs are not configured in this process`)
  const at = () => new Date(env.now())
  let current: RecheckItemRow | undefined
  const stopped = async (tx: OrgTx, run: RecheckRow, reason: string): Promise<Started> => {
    await writeRecheck(tx, { ...run, state: 'stopped', error: reason }, at())
    await said(tx, env.events, null, run, 'stopped')
    return 'ended'
  }
  try {
    return await env.db.withOrg(
      orgId,
      async (tx): Promise<Started> => {
        const run = await readRecheck(tx, recheckId, { lock: true })
        if (run?.state !== 'reading') return 'ended'
        const items = await readItems(tx, recheckId)
        const reading = items.filter((i) => i.state === 'reading').length
        const waiting = items.filter((i) => i.state === 'waiting')
        if (waiting.length === 0) {
          if (reading > 0) return 'full'
          await writeRecheck(tx, { ...run, state: 'done', error: null, endedAt: at() }, at())
          await said(tx, env.events, null, run, 'done', { features: items.filter((i) => i.state === 'done').length, suggestions: items.reduce((n, i) => n + i.findings.filter((f) => f.suggestionId).length, 0) })
          return 'ended'
        }
        if (reading >= RECHECK_LIMITS.atOnce) return 'full'
        current = waiting.find((i) => !skip?.has(i.id))
        if (!current) return 'busy'
        if (!env.flagEnabled(FEATURE_RECHECKS_FLAG, { orgId })) return stopped(tx, run, 'feature_disabled')
        if (!run.startedBy) return stopped(tx, run, 'no_person')
        try {
          await (jobs.checkSpecs ?? authorizeSpecs)(tx, { userId: run.startedBy, source: 'person' }, 'document.suggest', { projectId: run.projectId })
        } catch (err) {
          // whoever started it left, or may not suggest any more: no feature is at fault
          if (err instanceof ApiError) return stopped(tx, run, 'forbidden')
          throw err
        }
        let job: { id: string }
        try {
          job = await createAgentJobWith(jobs, tx, { projectId: run.projectId, kind: FEATURE_RECHECK_KIND, requestedBy: run.startedBy, source: 'automation', documentId: current.documentId, recheckId })
        } catch (err) {
          // the refusal may come after a write: roll back, and record the reason in a transaction of its own
          if (err instanceof ApiError) throw new Refused(err)
          throw err
        }
        await writeItem(tx, { ...current, state: 'reading', agentJobId: job.id, error: null, findings: [], rights: { rules: 0, sources: [] }, unsaid: { rules: 0, named: [] } }, at())
        return 'started'
      },
      { name: 'specs.feature_rechecks.start_one' },
    )
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    const item = current!
    if (reason === 'job_running' && skip) {
      skip.add(item.id)
      return 'refused'
    }
    return env.db.withOrg(
      orgId,
      async (tx): Promise<Started> => {
        const run = await readRecheck(tx, recheckId, { lock: true })
        if (run?.state !== 'reading') return 'ended'
        if (reason !== 'job_running' && !OWN_REFUSALS.has(reason)) return stopped(tx, run, reason)
        await writeItem(tx, { ...item, state: 'failed', error: reason }, at())
        return 'refused'
      },
      { name: 'specs.feature_rechecks.refused' },
    )
  }
}

/** Starts as many jobs as may be at work at once. `busy`: what waits is being worked on by other agent jobs; with `last` nobody waits for them any more. */
export async function readNext(env: RecheckReadEnv, orgId: string, recheckId: string, last = false): Promise<'busy' | 'ok'> {
  const skip = last ? null : new Set<string>()
  for (;;) {
    const said = await startOne(env, orgId, recheckId, skip)
    if (said === 'busy') return 'busy'
    if (said === 'full' || said === 'ended') return 'ok'
  }
}

// ── the agent job ───────────────────────────────────────────────────────────

interface RecheckContext {
  itemId: string
  document: { id: string; title: string; markdown: string; approved: boolean }
  commits: RecheckItemRow['commits']
  /** `prepare` fills what depends on the difference. */
  rules: RecheckRule[]
  known: ReadonlyMap<number, KnownRule>
  files: RecheckFile[]
  /** Why the agent did not see all of the difference: it did not fit, or the repository keeps a file from it. */
  partly: 'cut' | 'hidden' | null
}

/**
 * The evidence as it was at the commit the feature is compared from. A rule that got its words of now after its lines had
 * changed says what the lines of now do: with the lines of then beside it, the agent would turn it round once more. Lines
 * that were gone by then say nothing of this change.
 */
export const sinceLastRight = (pieces: readonly RulePiece[]): RulePiece[] =>
  pieces.flatMap((p) => {
    if (!p.lostBefore) return [p]
    return p.state === 'changed' ? [{ ...p, state: 'checked' as const, path: p.nowPath!, lineFrom: p.nowFrom!, lineTo: p.nowTo!, lines: p.nowLines ?? '' }] : []
  })

const evidenceOf = (p: RulePiece): RecheckEvidence => ({
  path: p.path,
  from: p.lineFrom,
  to: p.lineTo,
  text: p.lines,
  state: p.state === 'checked' ? 'here' : p.state,
  now: p.state === 'changed' ? { path: p.nowPath!, from: p.nowFrom!, to: p.nowTo!, text: p.nowLines ?? '' } : null,
})

/** The difference of a feature's files, with credentials masked, by repository. `hidden`: the repository keeps one of them from the agent, so it is not all of the difference. */
async function differencesIn(env: RecheckReadEnv, { orgId, userId }: { orgId: string; userId: string }, repositories: readonly ProjectRepository[], item: RecheckItemRow): Promise<{ files: RecheckFile[]; hidden: boolean }> {
  const out: RecheckFile[] = []
  let hidden = false
  for (const compared of item.commits) {
    const pairs = item.pairs.filter((p) => p.repositoryId === compared.repositoryId)
    if (pairs.length === 0 || compared.from === null) continue
    const repo = repositories.find((r) => r.id === compared.repositoryId)
    if (!repo || unreadable(env, orgId, repo)) throw new AgentJobTargetGone('repository_gone', 'no_repository')
    // BRN-4: the agent reads for a person what they may open themselves
    if (env.evidence.access && (await repositoryNotRead(env.evidence.access, { orgId, userId, repositoryId: repo.gitRepositoryId }))) throw new AgentJobTargetGone('no_access', 'no_repository')
    const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
    const host = env.host(orgId, repo)
    const read = (which: typeof pairs) => readPairs(host, ref, repo, { from: compared.from!, to: compared.to }, which.map(({ path, previousPath }) => ({ path, previousPath })))
    let changed: Difference[]
    try {
      const hides = (await env.evidence.hidden?.(host, ref, repo)) ?? (() => false)
      const open = pairs.filter((p) => ![p.path, p.previousPath].some((path) => path !== null && hides(path)))
      hidden ||= pairs.some((p) => !p.other && !open.includes(p))
      changed = differencesOf(await read(open.filter((p) => !p.other)), await read(open.filter((p) => p.other))).changed
    } catch (err) {
      // a host that answers later is asked again; one that never will ends the job
      if (hostFailure(err, env.now()) === 'no') throw new AgentJobTargetGone('host_refused', 'no_repository')
      throw err
    }
    const mask = (line: string) => line[0]! + redactSecretsInText(line.slice(1))
    for (const { hunks, ...file } of changed) out.push({ repository: repo.fullName, ...file, hunks: hunks.map((h) => ({ from: h.from, lines: h.lines.map(mask) })) })
  }
  return { files: out, hidden }
}

/** A rule has to be judged when its evidence is other lines now or is in a file that changed, or when nothing says where it is in the code. */
export function isTouched(pieces: readonly RulePiece[], files: readonly Pick<RecheckFile, 'path'>[]): boolean {
  const changed = new Set(files.map((f) => f.path))
  return pieces.length === 0 || pieces.some((p) => p.state !== 'checked' || changed.has(p.path))
}

export function featureRecheckKind(envOf: () => RecheckReadEnv | null): AgentJobKind {
  return {
    kind: FEATURE_RECHECK_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'workItemIds', 'sources', 'driftCheckId'])
      // only `readNext` creates it (SAG-01's create route does not list the kind)
      if (input.source !== 'automation' || !input.recheckId || !input.documentId) throw invalid('body.kind', 'is not a kind of agent job')
      const [doc] = await tx.named('specs.feature_rechecks.document')<{ id: string; revision: number }>`
        select id, revision::float8 as revision from spec_documents
        where org_id = ${tx.orgId} and id = ${input.documentId} and project_id = ${input.projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null`
      if (!doc) throw invalidTarget('not_feature_document', 'documentId is not a feature document of this project.')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
      return { specId: null, documentId: doc.id, target: null, baseVersions: [{ documentId: doc.id, revision: doc.revision }], result: { kind: FEATURE_RECHECK_KIND, counts: {} } }
    },

    async buildRequest(tx, job) {
      const env = envOf()
      if (!env) throw new AgentJobTargetGone('rechecks_unconfigured', 'turn_failed')
      if (!env.flagEnabled(FEATURE_RECHECKS_FLAG, { orgId: job.orgId })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const { requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const item = await itemOfJob(tx, job.id)
      if (!item || item.state !== 'reading') throw new AgentJobTargetGone('recheck_gone')
      const synced = await syncFeatureRules(tx, item.documentId, new Date(env.now()))
      const [doc] = await tx.named('specs.feature_rechecks.document_text')<{ name: string; title: string; markdown: string; approved: boolean }>`
        select coalesce(name, 'feature') as name, title, markdown, lock = 'approved' as approved from spec_documents where org_id = ${tx.orgId} and id = ${item.documentId} and deleted_at is null`
      if (!synced || !doc) throw new AgentJobTargetGone('document_deleted')
      const { rules, left } = recheckRulesOf(doc.markdown)
      const known = await knownRules(tx, item.documentId, rules)
      const repositories = await projectRepositories(tx, job.projectId)
      const others = await titlesOfSameFiles(tx, item)
      const context: RecheckContext = { itemId: item.id, document: { id: item.documentId, title: doc.title, markdown: doc.markdown, approved: doc.approved }, commits: item.commits, rules: [], known, files: [], partly: null }
      return {
        prompt: '',
        context,
        noFiles: true,
        prepare: async () => {
          const { files, hidden } = await differencesIn(env, { orgId: job.orgId, userId: requestedBy }, repositories, item)
          context.files = files
          context.rules = rules.map((rule) => {
            const pieces = sinceLastRight(known.get(rule.line)!.pieces)
            return { rule, touched: isTouched(pieces, context.files), evidence: pieces.map(evidenceOf) }
          })
          const built = buildRecheckPrompt({ feature: { name: doc.name, title: doc.title }, rules: context.rules, files: context.files, others })
          context.partly = built.cut || left > 0 ? 'cut' : hidden ? 'hidden' : null
          return built.prompt
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const c = raw as RecheckContext
      const reading = parseRecheckReply(result.reply, c)
      if (!reading) return { error: 'no_verdict', detail: 'no_feature_recheck_block' }
      if (!env || !env.flagEnabled(FEATURE_RECHECKS_FLAG, { orgId: job.orgId })) return { error: 'feature_disabled', status: 'canceled' }
      const { requestedBy } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      await reportJobWeaknesses(env.weaknesses, job, requestedBy, reading.weaknesses)
      const right = reading.right.map((i) => c.known.get(c.rules[i]!.rule.line))
      const waiting = c.document.approved
        ? undefined
        : await takeBackEarlier(env, job, c.document.id, [
            ...reading.findings.flatMap((f) => (f.verdict === 'new' ? [] : [{ rule: c.known.get(f.rule.line), before: mask(f.rule.text), after: f.verdict === 'gone' ? null : mask(rewordedRule(f.rule.text, f.text)) }])),
            ...reading.right.map((i, n) => ({ rule: right[n], before: mask(c.rules[i]!.rule.text), after: undefined })),
          ].flatMap(({ rule, ...x }) => (rule ? [{ rule, ...x }] : [])))
      const { findings, made, error } = await writeFindings(env, {
        job,
        requestedBy,
        model: result.usage.model,
        document: c.document,
        rules: c.known,
        findings: reading.findings,
        commits: new Map(c.commits.map((x) => [x.repository, x.to])),
        ...(waiting ? { waiting } : {}),
      })
      const unsaid = {
        rules: reading.unsaid.length,
        named: reading.unsaid.slice(0, RECHECK_LIMITS.unsaidNamed).map((i) => {
          const { ref, text } = c.rules[i]!.rule
          return { ref, text: cutText(redactSecretsInText(text), UNSAID_CHARS) }
        }),
      }
      const at = new Date(env.now())
      await saveReport(jobs, job, (r) => ({ ...r, counts: { findings: findings.length, suggestions: made, right: right.length } }))
      await env.db.withOrg(
        job.orgId,
        async (tx) => {
          const before = await itemOfJob(tx, job.id)
          const run = before && (await readRecheck(tx, before.recheckId, { lock: true }))
          const item = run && (await itemOfJob(tx, job.id))
          if (!item || item.state !== 'reading') return
          const whole = !c.partly && unsaid.rules === 0 && findings.every((f) => f.suggestionId !== null || f.decided !== undefined)
          // a repository that could not be compared stays where it was
          await writeItem(tx, { ...item, state: 'done', error: c.partly ?? error, findings, rights: { rules: right.length, sources: right.flatMap(sourcesOf) }, unsaid, settled: whole && item.reason === null }, at)
          if (whole) await writeCommits(tx, job.projectId, commitsOf({ ...item, commits: item.commits.filter((x) => !x.skipped) }), run!.lookedAt ?? at)
        },
        { name: 'specs.feature_rechecks.read' },
      )
      return { suggestionCount: made, skippedCount: findings.length - made }
    },
  }
}

/** A job that ended: one without an answer says why on its feature; what it cost is kept, and the next one starts. */
export async function onRecheckJobFinished(env: RecheckReadEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string; error_code?: string }
  if (data.kind !== FEATURE_RECHECK_KIND || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const found = await itemOfJob(tx, jobId)
      if (!found) return
      await readRecheck(tx, found.recheckId, { lock: true })
      const item = (await itemOfJob(tx, jobId))!
      // of all its jobs since the look: one that failed and was started again cost something too; delivered twice, each is counted once
      const [jobs] = await tx.named('specs.feature_rechecks.job_end')<{ costUsd: number }>`
        select coalesce(sum(j.cost_usd), 0)::float8 as "costUsd" from agent_jobs j join feature_recheck_items i on i.org_id = j.org_id and i.id = ${item.id}
        where j.org_id = ${tx.orgId} and j.project_id = i.project_id and j.document_id = i.document_id and j.kind = ${FEATURE_RECHECK_KIND} and j.created_at >= i.created_at`
      const failed = item.state === 'reading'
      await writeItem(tx, { ...item, costUsd: jobs?.costUsd ?? 0, ...(failed ? { state: 'failed' as const, error: data.error_code ?? 'no_verdict' } : {}) }, new Date(env.now()))
      await queueReading(tx, found.recheckId)
    },
    { name: 'specs.feature_rechecks.job_finished' },
  )
}

/** The agent job's kind and its subscriber (API and worker roles). Returns the function that removes them. */
export function startFeatureRechecks(envOf: () => RecheckReadEnv): () => void {
  const offKind = registerAgentJobKind(featureRecheckKind(envOf))
  const offFinished = onSpecsActivity(RECHECK_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onRecheckJobFinished(envOf(), entry))
  return () => {
    offKind()
    offFinished()
  }
}

export function registerRecheckReading(registry: JobRegistry, envOf: () => RecheckReadEnv): void {
  if (registry.has(RECHECK_READ_JOB)) return
  registry.register(RECHECK_READ_JOB, {
    samplePayload: { recheckId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: RECHECK_READ_ATTEMPTS,
    async handler(payload, ctx) {
      if (!ctx.orgId || typeof payload.recheckId !== 'string') return
      const env = envOf()
      if ((await readNext(env, ctx.orgId, payload.recheckId, ctx.attempt >= ctx.maxAttempts)) === 'busy') throw new RetryJobAt(new Date(env.now() + BUSY_WAIT_MS), 'another agent job works on what waits')
    },
  })
}
