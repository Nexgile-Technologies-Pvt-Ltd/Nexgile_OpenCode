/**
 * RPO-16 step 3: the agent job `compare_features` says which rules of two or three systems are about the same thing, and
 * whether they say the same (`@nexgile/spec-model/feature-comparison`).
 *
 * - Only `startComparison` creates it; SAG-01's create route does not list the kind. It belongs to one of the projects
 *   where the person may edit documents, and its cost counts there. The job itself holds counts only: who may read that
 *   project and not the others learns nothing of them.
 * - The agent reads its prompt and nothing else (`noFiles`). Its answer names rules by number, so it can put no words
 *   into a cell.
 * - The person's rights on every project are asked again when the prompt is made and when the answer comes. An answer for
 *   features that are not the ones of now is dropped, and so is one for a comparison that was started again.
 */
import type { OrgTx } from '@nexgile/db'
import { COMPARISON_LIMITS, isFinalAgentJobStatus } from '@nexgile/platform-client'
import { buildFeatureComparisonPrompt, comparisonFits, parseFeatureComparison, type ComparedSystem } from '@nexgile/spec-model/feature-comparison'
import { ApiError } from '../../http/errors.ts'
import { languageToWrite } from '../agent-language.ts'
import { agentReadiness } from '../agent-jobs/readiness.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { agentJobsEnv, createAgentJobWith, invalid, registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { projectWritingStandard } from '../templates.ts'
import { COMPARE_SYSTEMS_FLAG, requireChange } from './access.ts'
import { overviewOf } from './features.ts'
import { openComparison, refused, rulesOf, said, type OpenComparison } from './service.ts'
import * as store from './store.ts'

export const COMPARE_FEATURES_KIND = 'compare_features'

/** The job's own part of its report (`agent_jobs.result`). */
interface CompareReport {
  kind: typeof COMPARE_FEATURES_KIND
  comparisonId: string
  counts: Record<string, number>
}
const reportOf = (result: Record<string, unknown> | null): Partial<CompareReport> => (result ?? {}) as Partial<CompareReport>

/** What `onResult` needs from the time the prompt was made. */
interface Compared {
  comparisonId: string
  documents: string[]
  systems: ComparedSystem[]
  /** The key of each rule's words, by its id. */
  keys: Map<string, string>
}

async function systemsOf(tx: OrgTx, { members, systems }: OpenComparison, at: Date): Promise<Omit<Compared, 'comparisonId'>> {
  const rules = await rulesOf(tx, members, at)
  const texts = new Map((await store.textsOf(tx, members.map((m) => m.id))).map((t) => [t.id, t.markdown]))
  return {
    documents: members.map((m) => m.id).toSorted(),
    systems: systems.map((s) => ({
      id: s.id,
      name: s.name,
      features: members.filter((m) => m.projectId === s.id).map((m) => ({ title: m.title, overview: overviewOf(texts.get(m.id) ?? ''), rules: (rules.get(m.id) ?? []).map(({ id, ref, text }) => ({ id, ref, text })) })),
    })),
    keys: new Map([...rules.values()].flat().map((r) => [r.id, r.textKey])),
  }
}

const TURNED_OFF = { error: 'feature_disabled', status: 'canceled' } as const
const isOn = (env: AgentJobsEnv, orgId: string, userId: string | null) => env.flagEnabled(COMPARE_SYSTEMS_FLAG, { orgId, ...(userId ? { userId } : {}) })

/** The comparison as the person of the job may see it now; the job has nothing to do where they may not, or it is another job's. */
async function comparisonOf(tx: OrgTx, job: Pick<AgentJobRow, 'id' | 'requestedBy' | 'result'>, opts: { lock?: boolean } = {}): Promise<OpenComparison> {
  const { comparisonId } = reportOf(job.result)
  if (!comparisonId || !job.requestedBy) throw new AgentJobTargetGone('comparison_gone')
  const open = await openComparison(tx, job.requestedBy, comparisonId, opts).catch((err: unknown) => {
    throw err instanceof ApiError && err.code === 'not_found' ? new AgentJobTargetGone('comparison_gone') : err
  })
  if (open.row.jobId !== job.id) throw new AgentJobTargetGone('comparison_gone')
  return open
}

const hasRules = (systems: readonly ComparedSystem[]) => systems.filter((s) => s.features.some((f) => f.rules.length > 0)).length > 1

export const compareFeaturesKind: AgentJobKind = {
  kind: COMPARE_FEATURES_KIND,
  automatable: false,

  async authorize(tx, actor, input) {
    refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
    if (!input.comparisonId) throw invalid('body.kind', 'is not a kind of agent job')
    const { row, systems } = await openComparison(tx, actor.userId, input.comparisonId)
    if (!systems.some((s) => s.id === input.projectId && s.edits)) throw new ApiError('forbidden')
    return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: COMPARE_FEATURES_KIND, comparisonId: row.id, counts: { systems: systems.length } } satisfies CompareReport }
  },

  async buildRequest(tx, job) {
    const env = agentJobsEnv()
    const open = await comparisonOf(tx, job)
    const compared = await systemsOf(tx, open, new Date(env.now()))
    if (!hasRules(compared.systems) || !comparisonFits(compared.systems)) throw new AgentJobTargetGone('nothing_to_compare')
    const { language } = await projectWritingStandard(tx, job.projectId)
    const context: Compared = { comparisonId: open.row.id, ...compared }
    const rules = compared.systems.flatMap((s) => s.features.flatMap((f) => f.rules.map((r) => r.text)))
    const prompt = buildFeatureComparisonPrompt({ systems: compared.systems, language: languageToWrite(rules.join('\n'), language) })
    // the switch may have been turned since somebody asked: then no turn is paid for
    return { prompt, context, noFiles: true, collect: async () => (isOn(env, job.orgId, job.requestedBy) ? prompt : TURNED_OFF) }
  },

  async onResult(env, job, result, raw) {
    if (!isOn(env, job.orgId, job.requestedBy)) return TURNED_OFF
    const c = raw as Compared
    const answer = parseFeatureComparison(result.reply, c.systems)
    if (!answer) return { error: 'no_verdict', detail: 'no_feature_comparison_block' }
    const different = answer.rows.filter((r) => r.result === 'different').length
    const isKept = await env.db.withOrg(
      job.orgId,
      async (tx) => {
        const open = await comparisonOf(tx, job, { lock: true })
        // a feature came or went while the agent worked: a table without it would say too much
        if (!Bun.deepEquals(open.members.map((m) => m.id).toSorted(), c.documents)) return false
        const rows = answer.rows.map((r) => ({ about: r.about, result: r.result, note: r.note, rules: Object.values(r.rules).flat().map((id) => ({ id, textKey: c.keys.get(id)! })) }))
        await store.replaceRows(tx, c.comparisonId, rows, job.requestedBy, new Date(env.now()))
        await said(tx, env.events, null, c.comparisonId, 'compared', { rows: rows.length, different })
        return true
      },
      { name: 'specs.comparisons.keep_table' },
    ).catch((err: unknown) => {
      if (err instanceof AgentJobTargetGone) return false
      throw err
    })
    if (!isKept) return { error: 'canceled', status: 'canceled' }
    await saveReport(env, job, (r) => ({ ...r, counts: { ...reportOf(r).counts, rows: answer.rows.length, different, left: answer.left.length } }))
    return { suggestionCount: 0, skippedCount: 0 }
  },
}

let registered = false
/** Registers the kind (once per process). */
export function registerCompareFeaturesKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(compareFeaturesKind)
}

/** Has the agent compare the rules. 409 `job_running` while it does. */
export async function startComparison(tx: OrgTx, ctx: SpecsContext, jobs: AgentJobsEnv, actor: SpecsChangeActor, comparisonId: string): Promise<OpenComparison> {
  const open = await openComparison(tx, actor.userId, comparisonId, { lock: true })
  requireChange(open.systems)
  const running = await store.jobOf(tx, open.row.jobId)
  if (running && !isFinalAgentJobStatus(running.status)) throw new ApiError('job_running', 'The agent compares these systems already.', { details: { jobId: running.id } })
  const { systems } = await systemsOf(tx, open, new Date(ctx.now()))
  if (!hasRules(systems)) throw refused('nothing_to_compare', 'At least two of the systems need a rule in the feature that is compared.')
  if (!comparisonFits(systems)) throw limitReached(ctx, 'rules_per_feature_comparison', COMPARISON_LIMITS.rules)
  // the first project of theirs whose agent can work; without one, the first says why it cannot
  const mine = open.systems.filter((s) => s.edits)
  let projectId = mine[0]!.id
  for (const s of mine) {
    if (!(await agentReadiness(tx, s.id, { flagOn: true, canFix: false, hosted: jobs.hostedModel ?? null })).ready) continue
    projectId = s.id
    break
  }
  const at = new Date(ctx.now())
  const job = await createAgentJobWith(jobs, tx, { projectId, kind: COMPARE_FEATURES_KIND, comparisonId, requestedBy: actor.userId, source: 'person', ...(actor.meta ? { meta: actor.meta } : {}) })
  await store.setJob(tx, comparisonId, job.id, at)
  await said(tx, ctx, actor, comparisonId, 'compare_started', { features: open.members.length })
  return openComparison(tx, actor.userId, comparisonId)
}
