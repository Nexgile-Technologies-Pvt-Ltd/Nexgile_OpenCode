/**
 * RPO-15 step 3: the agent reads what is different in a feature or a folder of a fork, `FORK_LIMITS.atOnce` at a time for all
 * forks of a project, each in an agent job of the kind `fork_difference` as the person who pressed Start.
 *
 * - `specs.forks.read` starts the next jobs. It runs when a person starts the reading and after each job. A limit of the
 *   organisation, a switch that is off or a person who may no longer edit stops the reading of that fork with the reason;
 *   what waits goes on when somebody starts it again.
 * - The prompt holds the feature's rules and the lines that differ, read from both hosts again while the prompt is made: no
 *   code is kept with the comparison. The agent reads nothing else, and changes nothing.
 * - What it answers is kept with the lines of both sides. When it says nothing, the fork does what the base does.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { FORK_LIMITS, PROJECT_REPOSITORIES_MAX, type ForkCause } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { buildForkPrompt, parseForkReply, type ForkCode, type ForkDifference, type ForkDifferenceFile, type ForkDifferencesInput } from '@nexgile/spec-model/fork-differences'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { PersonAccessDeps } from '../../modules/git/person-access.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { configuredAgentJobsEnv, createAgentJobWith, invalid, registerAgentJobKind, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { projectRepositories, unreadable, type CoverageEnv } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { differencesWith } from '../feature-rechecks/differences.ts'
import { reasonOfRefusal } from '../feature-updates.ts'
import { hostFailure, type CodeCheckEnv } from '../rule-evidence/check.ts'
import { changesOf, nearestFolder, type ReadBefore, type ReadPair, type StoredPair, type StoredSide } from './cells.ts'
import { causeOfLines } from './changers.ts'
import { PRODUCT_FORKS_FLAG, said, type ForkEvents } from './events.ts'
import { signOfRules, toldRules } from './fitting.ts'
import { beforeReader, pairReader, sideAt } from './look.ts'
import { lockForks, readCell, readCells, readComparison, readComparisons, readForks, writeCell, writeComparison, type CellRow, type ComparisonRow, type StoredFinding, type WholeCell } from './store.ts'
import { usesOfChanged } from './uses.ts'

export const FORK_DIFFERENCE_KIND = 'fork_difference'
export const FORK_READ_JOB = 'specs.forks.read'
export const FORK_FINISHED_SUBSCRIBER = 'product_forks.job_finished'

export interface ForkReadEnv extends CoverageEnv, ForkEvents {
  flagEnabled: (key: typeof PRODUCT_FORKS_FLAG, who: { orgId: string; userId?: string }) => boolean
  /** BRN-4: what a person may open on the Git hosts themselves. */
  access: PersonAccessDeps | null
  /** What a repository's `.nexgileignore` keeps from the agent. */
  hidden?: CodeCheckEnv['hidden']
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the reading of what differs is queued in the transaction of the change only')
    },
  }),
)

/** Queues the start of the next agent jobs. */
export async function queueReading(tx: OrgTx, projectId: string): Promise<void> {
  await IN_TX.enqueue({ kind: FORK_READ_JOB, payload: { projectId } }, tx)
}

// ── starting ────────────────────────────────────────────────────────────────

class Refused extends Error {
  constructor(readonly refusal: ApiError) {
    super(`a fork is not read: ${refusal.code}`)
  }
}

/** Refusals that are about one feature: the others go on. */
const OWN_REFUSALS: ReadonlySet<string> = new Set(['target_gone', 'document_too_large'])

/** Starts the reading of one cell that waits; ends a comparison of which nothing waits or is read. */
async function startOne(env: ForkReadEnv, orgId: string, projectId: string): Promise<'started' | 'again' | 'over'> {
  const jobs = configuredAgentJobsEnv()
  if (!jobs) throw new Error(`${FORK_READ_JOB}: agent jobs are not configured in this process`)
  const at = () => new Date(env.now())
  let current: { cell: CellRow; comparison: ComparisonRow } | undefined
  const stop = async (tx: OrgTx, comparison: ComparisonRow, reason: string) => {
    await writeComparison(tx, { ...comparison, state: 'stopped', error: reason, errorSide: null }, at())
    await said(tx, env.events, null, comparison, 'stopped')
    return 'again' as const
  }
  try {
    return await env.db.withOrg(
      orgId,
      async (tx) => {
        await lockForks(tx, projectId)
        const position = new Map((await readForks(tx, projectId)).map((f) => [f.repositoryId, f.position]))
        // one that a person stopped ends as done too, when what the agent was at was the last of it
        const open = (await readComparisons(tx, projectId)).filter((c) => c.state === 'reading' || (c.state === 'stopped' && c.error === null && c.startedAt !== null)).sort((a, b) => position.get(a.repositoryId)! - position.get(b.repositoryId)!)
        const cells = Map.groupBy(await readCells(tx, open.map((c) => c.id)), (c) => c.comparisonId)
        const of = (c: ComparisonRow, state: CellRow['state']) => (cells.get(c.id) ?? []).filter((x) => x.state === state)
        for (const c of open) {
          if (of(c, 'waiting').length > 0 || of(c, 'reading').length > 0) continue
          await writeComparison(tx, { ...c, state: 'done', error: null, errorSide: null, endedAt: at() }, at())
          await said(tx, env.events, null, c, 'done', { cells: of(c, 'done').length, findings: of(c, 'done').reduce((n, x) => n + x.findings.length, 0) })
        }
        const reading = open.filter((c) => c.state === 'reading')
        if (reading.reduce((n, c) => n + of(c, 'reading').length, 0) >= FORK_LIMITS.atOnce) return 'over'
        const comparison = reading.find((c) => of(c, 'waiting').length > 0)
        if (!comparison) return 'over'
        current = { comparison, cell: of(comparison, 'waiting')[0]! }
        if (!env.flagEnabled(PRODUCT_FORKS_FLAG, { orgId })) return stop(tx, comparison, 'feature_disabled')
        if (!comparison.startedBy) return stop(tx, comparison, 'no_person')
        try {
          await (jobs.checkSpecs ?? authorizeSpecs)(tx, { userId: comparison.startedBy, source: 'person' }, 'document.edit', { projectId })
        } catch (err) {
          // whoever started it left, or may not edit any more: nothing is wrong with the code
          if (err instanceof ApiError) return stop(tx, comparison, 'forbidden')
          throw err
        }
        let job: { id: string }
        try {
          job = await createAgentJobWith(jobs, tx, { projectId, kind: FORK_DIFFERENCE_KIND, requestedBy: comparison.startedBy, source: 'automation', forkCellId: current.cell.id })
        } catch (err) {
          // the refusal may come after a write: roll back, and record the reason in a transaction of its own
          if (err instanceof ApiError) throw new Refused(err)
          throw err
        }
        await writeCell(tx, { ...current.cell, state: 'reading', agentJobId: job.id, error: null, findings: [], costBeforeUsd: current.cell.costUsd }, at())
        return 'started'
      },
      { name: 'specs.product_forks.start_one' },
    )
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    const reason = reasonOfRefusal(err.refusal)
    const { cell, comparison } = current!
    return env.db.withOrg(
      orgId,
      async (tx) => {
        await lockForks(tx, projectId)
        const now = await readComparison(tx, comparison.id)
        if (now?.state !== 'reading') return 'again'
        if (!OWN_REFUSALS.has(reason)) return stop(tx, now, reason)
        await writeCell(tx, { ...cell, state: 'failed', error: reason }, at())
        return 'again'
      },
      { name: 'specs.product_forks.refused' },
    )
  }
}

/** Starts as many jobs as may be at work at once. */
export async function readNext(env: ForkReadEnv, orgId: string, projectId: string): Promise<void> {
  while ((await startOne(env, orgId, projectId)) !== 'over');
}

// ── the agent job ───────────────────────────────────────────────────────────

interface ForkContext {
  cellId: string
  comparisonId: string
  feature: ForkDifferencesInput['feature']
  /** `prepare` fills what depends on the difference: the files as the prompt lists them, and the pair of each. */
  files: ForkDifferenceFile[]
  pairs: StoredPair[]
  cut: boolean
}

/** What is different in the files of a cell, with credentials masked, read again at the commits that were compared. */
async function readDifferences(env: ForkReadEnv, { orgId, userId }: { orgId: string; userId: string }, comparison: ComparisonRow, repositories: { base: ProjectRepository; fork: ProjectRepository }, cell: WholeCell): Promise<Pick<ForkContext, 'files' | 'pairs' | 'cut'>> {
  for (const repo of [repositories.base, repositories.fork]) {
    if (unreadable(env, orgId, repo)) throw new AgentJobTargetGone('repository_gone', 'no_repository')
    // BRN-4: the agent reads for a person what they may open themselves
    if (env.access && (await repositoryNotRead(env.access, { orgId, userId, repositoryId: repo.gitRepositoryId }))) throw new AgentJobTargetGone('no_access', 'no_repository')
  }
  const [base, fork] = [sideAt(env, orgId, repositories.base, comparison.baseCommit!), sideAt(env, orgId, repositories.fork, comparison.forkCommit!)]
  const read = pairReader(base, fork)
  try {
    const [hidesBase, hidesFork] = [await env.hidden?.(base.host, base.ref, base.repo), await env.hidden?.(fork.host, fork.ref, fork.repo)]
    // what is hidden differs too: it counts as not read (`cut`)
    const pairs = await read(cell.pairs.filter((p) => !(p.base !== null && hidesBase?.(p.base)) && !(p.fork !== null && hidesFork?.(p.fork))))
    return await differencesOfCell(pairs, cell, beforeReader(base, comparison.ancestor))
  } catch (err) {
    // a host that answers later is asked again; one that never will ends the job
    if (hostFailure(err, env.now()) === 'no') throw new AgentJobTargetGone('host_refused', 'no_repository')
    throw err
  }
}

/** What the agent reads of the files of a cell; `cut`: a file without text, or one that is too long to read, differs too. */
export async function differencesOfCell(pairs: readonly ReadPair[], cell: Pick<WholeCell, 'files'>, before: ReadBefore | null): Promise<Pick<ForkContext, 'files' | 'pairs' | 'cut'>> {
  const readable = pairs.filter((p) => !p.unread)
  const different = differencesWith(readable.filter((p) => !p.file.other), readable.filter((p) => p.file.other)).changed
  const changed = await changesOf(different, before, readable.length)
  const mask = (line: string) => line[0]! + redactSecretsInText(line.slice(1))
  return {
    files: changed.map(({ file, difference, changers }, at) => {
      const { pair } = different[at]!
      const uses = pair.before && pair.after ? usesOfChanged(pair.before, pair.after, difference.hunks) : []
      return {
        base: file.base,
        fork: file.fork,
        cause: file.cause,
        hunks: difference.hunks.map((h, i) => ({ lines: h.lines.map(mask), numbers: h.numbers, ...(changers ? { changers: changers[i]! } : {}) })),
        ...(uses.length > 0 ? { uses: uses.map((u) => ({ ...u, line: redactSecretsInText(u.line) })) } : {}),
      }
    }),
    pairs: changed.map((c) => c.file),
    cut: cell.files.changed + cell.files.missing + cell.files.only > changed.filter((c) => !c.file.other).length,
  }
}

/** Who made a difference: who changed the lines that show it, or the lines around them, in a file that both changed. */
function causeOfFinding(d: ForkDifference, context: Pick<ForkContext, 'files' | 'pairs'>): ForkCause | null {
  const { hunks } = context.files[d.file]!
  const isShown = (numbers: readonly [number | null, number | null]) => [d.base.code, d.fork.code].some((code, side) => code !== null && code.from !== null && numbers[side] !== null && numbers[side]! >= code.from && numbers[side]! <= (code.to ?? code.from))
  const shown = hunks.map((h) => (h.changers ?? []).filter((_, i) => isShown(h.numbers[i]!)))
  return causeOfLines(shown.flat()) ?? causeOfLines(hunks.flatMap((h, i) => (shown[i]!.length > 0 ? h.changers! : []))) ?? context.pairs[d.file]!.cause
}

/** A difference as it is kept: the side without the file shows where it would be, which the comparison found. */
export function storedFinding(d: ForkDifference, context: Pick<ForkContext, 'feature' | 'files' | 'pairs'>, folderOf: (side: 'base' | 'fork', pair: StoredPair) => StoredSide): StoredFinding {
  const pair = context.pairs[d.file]!
  const rule = d.rule === null ? null : (context.feature?.rules[d.rule] ?? null)
  const side = (which: 'base' | 'fork', says: string | null, code: ForkCode | null) => ({ says: says === null ? null : redactSecretsInText(says), code: code ?? folderOf(which, pair) })
  return {
    kind: d.kind,
    cause: causeOfFinding(d, context),
    title: redactSecretsInText(d.title),
    ref: rule?.ref ?? null,
    rule: rule?.text ?? null,
    ruleText: d.ruleText === null ? null : redactSecretsInText(d.ruleText),
    valueName: d.valueName === null ? null : redactSecretsInText(d.valueName),
    suggestionId: null,
    ...(rule === null && context.feature ? { toldOf: signOfRules(context.feature.rules) } : {}),
    base: side('base', d.base.says, d.base.code),
    fork: side('fork', d.fork.says, d.fork.code),
  }
}

export function forkDifferenceKind(envOf: () => ForkReadEnv | null): AgentJobKind {
  return {
    kind: FORK_DIFFERENCE_KIND,
    automatable: false,

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources', 'driftCheckId'])
      // only `readNext` creates it (SAG-01's create route does not list the kind)
      if (input.source !== 'automation' || !input.forkCellId) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
      // no document: the same feature of several forks is read at the same time, and nobody else is kept from it
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: FORK_DIFFERENCE_KIND, counts: {} } }
    },

    async buildRequest(tx, job) {
      const env = envOf()
      if (!env) throw new AgentJobTargetGone('forks_unconfigured', 'turn_failed')
      if (!env.flagEnabled(PRODUCT_FORKS_FLAG, { orgId: job.orgId })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const { requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      const cell = await readCell(tx, { jobId: job.id })
      const comparison = cell && (await readComparison(tx, cell.comparisonId))
      if (!cell || cell.state !== 'reading' || !comparison) throw new AgentJobTargetGone('comparison_gone')
      let feature: ForkDifferencesInput['feature'] = null
      if (cell.documentId) {
        const [doc] = await tx.named('specs.product_forks.document')<{ name: string; title: string; markdown: string }>`
          select coalesce(name, 'feature') as name, title, markdown from spec_documents where org_id = ${tx.orgId} and id = ${cell.documentId} and deleted_at is null`
        if (!doc) throw new AgentJobTargetGone('document_deleted')
        feature = { name: doc.name, title: doc.title, rules: toldRules(doc.markdown) }
      }
      const named = (await readForks(tx, job.projectId)).find((f) => f.repositoryId === comparison.repositoryId)!
      const repositories = await projectRepositories(tx, job.projectId, PROJECT_REPOSITORIES_MAX)
      const [base, fork] = [repositories.find((r) => r.id === named.baseId)!, repositories.find((r) => r.id === named.repositoryId)!]
      const context: ForkContext = { cellId: cell.id, comparisonId: comparison.id, feature, files: [], pairs: [], cut: false }
      return {
        prompt: '',
        context,
        noFiles: true,
        prepare: async () => {
          Object.assign(context, await readDifferences(env, { orgId: job.orgId, userId: requestedBy }, comparison, { base, fork }, cell))
          const built = buildForkPrompt({ feature, behind: comparison.behind, files: context.files })
          context.cut ||= built.cut
          return built.prompt
        },
      }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const c = raw as ForkContext
      const found = parseForkReply(result.reply, c)
      if (!found) return { error: 'no_verdict', detail: 'no_fork_differences_block' }
      if (!env || !env.flagEnabled(PRODUCT_FORKS_FLAG, { orgId: job.orgId })) return { error: 'feature_disabled', status: 'canceled' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { findings: found.length } }))
      await env.db.withOrg(
        job.orgId,
        async (tx) => {
          await lockForks(tx, job.projectId)
          const cell = await readCell(tx, { jobId: job.id })
          if (!cell || cell.state !== 'reading') return
          const folderOf = foldersOf(cell)
          await writeCell(tx, { ...cell, state: 'done', error: c.cut ? 'cut' : null, findings: found.slice(0, FORK_LIMITS.findings).map((d) => storedFinding(d, c, folderOf)) }, new Date(env.now()))
        },
        { name: 'specs.product_forks.read' },
      )
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}

const pathOf = (side: StoredSide): string | null => ('path' in side ? side.path : null)

/** Where a file would be on the side that does not have it: as the comparison found it, else the nearest folder that other files of the cell are in. */
function foldersOf(cell: WholeCell): (side: 'base' | 'fork', pair: StoredPair) => StoredSide {
  const key = (base: string | null, fork: string | null) => JSON.stringify([base, fork])
  const places = new Map(cell.places.map((p) => [key(pathOf(p.base), pathOf(p.fork)), p]))
  return (side, pair) => {
    const there = places.get(key(pair.base, pair.fork))?.[side]
    if (there && 'folder' in there) return there
    const folders = new Set(cell.pairs.flatMap((p) => (p[side] ?? '').split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))))
    return nearestFolder(pair[side === 'base' ? 'fork' : 'base'] ?? '', folders)
  }
}

/** A job that ended: one without an answer says why in its cell; what it cost is kept, and the next one starts. */
export async function onForkJobFinished(env: ForkReadEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string; error_code?: string }
  if (data.kind !== FORK_DIFFERENCE_KIND || !entry.objectId) return
  const jobId = entry.objectId
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const [job] = await tx.named('specs.product_forks.job_end')<{ projectId: string; costUsd: number }>`select project_id as "projectId", coalesce(cost_usd, 0)::float8 as "costUsd" from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`
      if (!job) return
      await lockForks(tx, job.projectId)
      const cell = await readCell(tx, { jobId })
      if (cell) {
        const failed = cell.state === 'reading'
        // delivered twice: what it cost is counted once, because the job is its cell's
        await writeCell(tx, { ...cell, costUsd: cell.costBeforeUsd + job.costUsd, ...(failed ? { state: 'failed' as const, error: data.error_code ?? 'no_verdict' } : {}) }, new Date(env.now()))
      }
      await queueReading(tx, job.projectId)
    },
    { name: 'specs.product_forks.job_finished' },
  )
}

/** The agent job's kind and its subscriber (API and worker roles). Returns the function that removes them. */
export function startForkReading(envOf: () => ForkReadEnv): () => void {
  const offKind = registerAgentJobKind(forkDifferenceKind(envOf))
  const offFinished = onSpecsActivity(FORK_FINISHED_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onForkJobFinished(envOf(), entry))
  return () => {
    offKind()
    offFinished()
  }
}

export function registerForkReading(registry: JobRegistry, envOf: () => ForkReadEnv): void {
  if (registry.has(FORK_READ_JOB)) return
  registry.register(FORK_READ_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001' },
    async handler(payload, ctx) {
      if (!ctx.orgId || typeof payload.projectId !== 'string') return
      await readNext(envOf(), ctx.orgId, payload.projectId)
    },
  })
}
