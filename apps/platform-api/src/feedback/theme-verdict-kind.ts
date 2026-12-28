/**
 * FDB-1: the `theme_verdict` agent job (SAG-01's pipeline, `registerAgentJobKind`): the agent says what one theme is.
 *
 * - It is asked by `lookAtTheme` (verdict-work.ts), by a person or for the project's automation Triage feedback; never with
 *   a body of `specs.agentJobs.create`. The kill switches, the person's rate, the day's cost and the quota of agent jobs
 *   hold as for every job, and one job costs at most `THEME_VERDICT_MAX_USD`.
 * - The prompt (`buildVerdictPrompt`) holds the theme, its newest 20 reports by their title and first characters, and the
 *   requirements and work items that may be about it. Never who sent a report, the application's data with it, or a file.
 *   It needs no repository and no tool. It runs on the quick model of the project's connection, when there is one.
 * - The answer (`parseVerdictReply`) names only what the prompt gave. No usable answer: the job ends `no_verdict` and the
 *   verdict that was there stays. When the dates decide meanwhile (it was released, and reported again), they win.
 * - Nothing but the verdict is written: no requirement, no work item, no state.
 */
import { isFinalAgentJobStatus } from '@nexgile/platform-client'
import { buildVerdictPrompt, parseVerdictReply, ruleVerdict, verdictRulesOf, VERDICT_PROMPT_LIMITS, workItemState, type VerdictRefId } from '@nexgile/spec-model/feedback-verdict'
import type { OrgTx } from '@nexgile/db'
import { projectSkillNamed } from '../automations/actions/run.ts'
import { ApiError } from '../http/errors.ts'
import { quickModelOf } from '../specs/agent-chat/models.ts'
import { AgentJobTargetGone } from '../specs/agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../specs/agent-jobs/kinds/report.ts'
import { configuredAgentJobsEnv, invalid, registerAgentJobKind, type AgentJobKind } from '../specs/agent-jobs/service.ts'
import { languageToWrite } from '../specs/agent-language.ts'
import { recordJobUses } from '../specs/skill-uses/record.ts'
import { shippedSkills } from '../specs/builtin-skills.ts'
import { projectWritingStandard } from '../specs/templates.ts'
import { feedbackActionsOn } from './authz.ts'
import { readTheme } from './store.ts'
import { verdictCandidates } from './verdict-candidates.ts'
import { themeFacts, type ThemeFacts } from './verdict-facts.ts'
import { queueThemeVerdicts } from './verdict-queue.ts'
import { storeVerdict, THEME_VERDICT_KIND } from './verdicts.ts'

/** What one look at a theme may cost: with the quick model it is under a cent. */
export const THEME_VERDICT_MAX_USD = 0.1
const SKILL = 'triage-feedback'

/** What `onResult` needs from the time the prompt was made. */
interface VerdictContext {
  known: Pick<ThemeFacts, 'base' | 'links'>
  read: { items: number; itemsGiven: number; requirements: number; workItems: number }
  requirements: Array<[string, VerdictRefId & { kind: 'requirement' }]>
  workItems: Array<[string, { id: string; status: string; priority: string; type: string }]>
}

/** What a bug and what a wish is: the project's own copy of the skill when it says so, else the one that ships. */
export async function verdictRules(tx: OrgTx, projectId: string): Promise<{ rules: string; skillId: string | null }> {
  const copy = await projectSkillNamed(tx, projectId, SKILL)
  const own = verdictRulesOf(copy?.body ?? null)
  if (copy && own) return { rules: own, skillId: copy.id }
  const shipped = verdictRulesOf(shippedSkills().find((s) => s.name === SKILL)?.markdown ?? null)
  if (!shipped) throw new Error('theme_verdict: the skill Triage feedback has no section "What a theme is"')
  return { rules: shipped, skillId: null }
}

export const themeVerdictKind: AgentJobKind = {
  kind: THEME_VERDICT_KIND,

  async authorize(tx, actor, input) {
    refuseOtherFields(input, ['target', 'specId', 'documentId', 'instruction', 'selection', 'workItemIds'])
    if (!input.themeId) throw invalid('body.kind', 'is not a kind of agent job')
    const actions = await feedbackActionsOn(tx, actor.userId, input.projectId)
    if (!actions) throw new ApiError('not_found')
    if (!actions.has('feedback.triage')) throw new ApiError('forbidden', 'Only people who may triage feedback can ask what a theme is.')
    const theme = await readTheme(tx, input.themeId)
    if (!theme || theme.projectId !== input.projectId) throw new ApiError('not_found')
    return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: THEME_VERDICT_KIND, themeId: theme.id, counts: { items: 0, requirements: 0, workItems: 0 } } }
  },

  async buildRequest(tx, job, build) {
    const theme = await readTheme(tx, String(job.result?.themeId ?? ''))
    if (!theme || theme.projectId !== job.projectId) throw new AgentJobTargetGone('theme_gone')
    const now = configuredAgentJobsEnv()?.now() ?? Date.now()
    const facts = await themeFacts(tx, theme, now)
    const words = [theme.title, theme.description ?? '', ...facts.newest.map((r) => `${r.title}\n${r.text}`)].join('\n')
    const found = await verdictCandidates(tx, theme.projectId, { words, workItems: facts.workItems, specs: facts.specs })
    const requirements = found.requirements.map((r, n) => ({ ref: `R${n + 1}`, ...r }))
    const { language } = await projectWritingStandard(tx, job.projectId)
    const agreed = requirements.map((r) => r.text).join('\n')
    const { rules, skillId } = await verdictRules(tx, theme.projectId)
    if (skillId) await recordJobUses(tx, job, [skillId])
    const prompt = buildVerdictPrompt({
      theme: { key: `THM-${theme.number}`, title: theme.title, description: theme.description },
      reports: facts.newest.map((r) => ({ key: r.key, title: r.title, text: r.text, day: new Date(r.at).toISOString().slice(0, 10), alarm: r.alarm })),
      total: facts.total,
      lastWeek: facts.lastWeek,
      requirements: requirements.map(({ ref, label, text, approved }) => ({ ref, label, text, approved })),
      workItems: found.workItems.map((w) => ({ key: w.key, title: w.title, state: workItemState(w, now), type: w.type, priority: w.priority, purpose: w.purpose, linked: w.linked })),
      rules,
      // the language of the project's own texts, whatever language the reports are in
      language: languageToWrite(agreed, language),
    })
    const context: VerdictContext = {
      known: { base: facts.base, links: facts.links },
      read: { items: facts.total, itemsGiven: Math.min(facts.newest.length, VERDICT_PROMPT_LIMITS.items), requirements: requirements.length, workItems: found.workItems.length },
      requirements: requirements.map((r) => [r.ref, { kind: 'requirement', documentId: r.documentId, anchor: r.anchor }]),
      workItems: found.workItems.map((w) => [w.key.toUpperCase(), { id: w.id, status: w.status, priority: w.priority, type: w.type }]),
    }
    const model = await quickModelOf(tx, theme.projectId, build.modelWords)
    return { prompt, context, noFiles: true, ...(model ? { model } : {}) }
  },

  async onResult(env, job, result, raw) {
    const context = raw as VerdictContext
    const decided = parseVerdictReply(result.reply ?? '', { requirements: new Map(context.requirements), workItems: new Map(context.workItems) })
    if (!decided) return { error: 'no_verdict', detail: 'no_verdict_block' }
    await env.db.withOrg(
      job.orgId,
      async (tx) => {
        const theme = await readTheme(tx, String(job.result?.themeId ?? ''), { forUpdate: true })
        if (!theme || theme.projectId !== job.projectId) return
        // an answer handled again, or one that came after somebody stopped the job
        const [current] = await tx.named('feedback.verdict.job_lock')<{ status: string }>`select status from agent_jobs where id = ${job.id} and org_id = ${tx.orgId} for update`
        if (!current || isFinalAgentJobStatus(current.status)) return
        const events = { audit: env.events.audit, now: env.now, log: env.logger, ...(env.events.onActivityJob ? { onActivityJob: env.events.onActivityJob } : {}) }
        const now = await themeFacts(tx, theme, env.now())
        const byDates = ruleVerdict({ workItems: now.workItems, reports: now.later })
        const askedBy = job.source === 'person' ? job.requestedBy : null
        if (byDates) {
          await storeVerdict(tx, events, theme, { decided: byDates, known: now, read: { items: now.total, itemsGiven: 0, requirements: 0, workItems: now.workItems.length }, source: 'rule', jobId: job.id, askedBy })
          return
        }
        await storeVerdict(tx, events, theme, { decided, known: context.known, read: context.read, source: 'agent', jobId: job.id, askedBy })
        // something changed while the agent worked: it is looked at again
        if (now.base !== context.known.base) await queueThemeVerdicts(tx, [theme.id], env.now())
      },
      { name: 'feedback.verdict.answer' },
    )
    await saveReport(env, job, (report) => ({ ...report, counts: { items: context.read.itemsGiven, requirements: context.read.requirements, workItems: context.read.workItems } }))
    return { suggestionCount: 0, skippedCount: 0 }
  },
}

let registered = false
/** Registers `theme_verdict` (once per process: the API creates jobs, the worker builds their requests). */
export function registerThemeVerdictKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(themeVerdictKind)
}
