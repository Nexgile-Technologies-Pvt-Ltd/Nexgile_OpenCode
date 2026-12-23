/**
 * The agent job `explain_rule`: "Why?" beside a rule (DBR-3.2, docs/specs/rule-evidence.md).
 *
 * - Only `askWhy` (service.ts) creates it; SAG-01's create route does not list the kind.
 * - Once the project's agent workspace runs, it is asked for the commits that changed the rule's lines (`codeHistory:lines`),
 *   the Git host for their pull requests, and the connected Jira or the host for the tickets they name (collect.ts). Then
 *   one turn without any tool says which of these texts gives a reason. Where there is nothing to ask the agent, no
 *   change or not a word about one, the job ends with that answer and no turn.
 * - A reason counts only when its words stand in the text it names (`checkedReason`); an invented one is none.
 * - What the person who asked may not have the agent read (BRN-4) is not read, also when that changed since they asked.
 */
import type { OrgTx } from '@nexgile/db'
import type { RuleWhyAnswer } from '@nexgile/platform-client'
import type { CodeHistoryAnswer, CodeHistoryRequest } from '@nexgile/shared/protocol'
import { buildChangeReasonPrompt, checkedReason, fittingTexts } from '@nexgile/spec-model/change-reason'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { AgentJobTargetGone, invalidTarget } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { agentJobsEnv, invalid, registerAgentJobKind, type AgentJobKind, type AgentJobsEnv, type RunnerQuestions } from '../agent-jobs/service.ts'
import type { AgentJobRow } from '../agent-jobs/store.ts'
import { authorizeSpecs } from '../authz.ts'
import type { CheckableRule } from '../rule-certainty.ts'
import { answerOf, collectChanges, RULE_WHY_LIMITS, type Collected, type CollectedText, type RuleCode } from './collect.ts'
import { historyAnswer } from './history-answer.ts'
import { codeOfRule, EXPLAIN_RULE_KIND, reportOf, RULE_WHY_FLAG, ruleInText, ticketsByKey, type ExplainRuleReport } from './store.ts'

/** Two fetches and one history (docs/cloud/code-history.md), behind another question. */
const HISTORY_CALL_MS = 240_000

const TURNED_OFF = { error: 'feature_disabled', status: 'canceled' } as const
/** The kill switches, which may have been turned since somebody asked. */
const isOn = (env: AgentJobsEnv, job: AgentJobRow) => ([RULE_WHY_FLAG, 'specs.rule_evidence'] as const).every((flag) => env.flagEnabled(flag, { orgId: job.orgId, ...(job.requestedBy ? { userId: job.requestedBy } : {}) }))

/** What `onResult` needs from the time the prompt was made. */
interface JobRule {
  rule: CheckableRule
  collected: Collected | null
  /** The texts of the prompt, in its order. */
  texts: CollectedText[]
}

/** The history of some lines from the runner; null when it cannot say: an older runner, or one that does not have the repository. */
async function historyOf(runner: RunnerQuestions, job: AgentJobRow, code: RuleCode): Promise<CodeHistoryAnswer | null> {
  const request: CodeHistoryRequest = { repository: code.repository.fullName, repositoryId: code.repository.gitRepositoryId, session: `job:${job.id}`, commit: code.commit, file: code.path, from: code.lineFrom, to: code.lineTo }
  try {
    return historyAnswer(await runner.ask('codeHistory:lines', request, HISTORY_CALL_MS))
  } catch (err) {
    if (err instanceof RunnerCallError && (err.reason === 'runner_error' || err.reason === 'timeout')) return null
    throw err
  }
}

async function collect(env: AgentJobsEnv, runner: RunnerQuestions, job: AgentJobRow, pieces: readonly RuleCode[]): Promise<Collected> {
  const scope = env.personScope && job.requestedBy ? await env.personScope({ orgId: job.orgId, projectId: job.projectId, userId: job.requestedBy }) : null
  const readable = pieces.filter((p) => !scope || scope.readable.has(p.repository.gitRepositoryId.toLowerCase())).slice(0, RULE_WHY_LIMITS.pieces)
  if (readable.length === 0) throw new AgentJobTargetGone('repository_not_read')
  const collected = await collectChanges(
    {
      history: (code) => historyOf(runner, job, code),
      host: (repository) => env.changeHost?.(job.orgId, repository) ?? null,
      tickets: (keys) => env.db.withOrg(job.orgId, (tx) => ticketsByKey(tx, job.projectId, keys), { name: 'specs.rule_why.tickets' }),
      orgId: job.orgId,
      logger: env.logger,
      now: env.now,
    },
    readable,
  )
  await saveReport(env, job, (r) => ({ ...r, repositories: [...new Set(readable.map((p) => p.repository.gitRepositoryId))], counts: { ...reportOf(r).counts, changes: collected.total, texts: collected.texts.length } }))
  return collected
}

const keepAnswer = (env: AgentJobsEnv, job: AgentJobRow, answer: RuleWhyAnswer, more: { connectionId?: string | null; refused?: boolean } = {}) =>
  saveReport(env, job, (r) => ({ ...r, answer, connectionId: more.connectionId ?? null, counts: { ...reportOf(r).counts, reasons: answer.outcome === 'reason' ? 1 : 0, ...(more.refused ? { refused: 1 } : {}) } }))

async function readAsked(tx: OrgTx, projectId: string, documentId: string, ruleId: string): Promise<{ rule: CheckableRule; pieces: RuleCode[] }> {
  const rule = await ruleInText(tx, projectId, documentId, ruleId)
  if (!rule) throw new AgentJobTargetGone('rule_not_in_text')
  const pieces = await codeOfRule(tx, rule)
  if (pieces.length === 0) throw new AgentJobTargetGone('no_code_evidence')
  return { rule, pieces }
}

export const explainRuleKind: AgentJobKind = {
  kind: EXPLAIN_RULE_KIND,
  automatable: false,

  async authorize(tx, actor, input, env) {
    refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
    if (!input.ruleWhy) throw invalid('body.kind', 'is not a kind of agent job')
    await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.suggest', { projectId: input.projectId })
    const { documentId, ruleId } = input.ruleWhy
    const { rule, pieces } = await readAsked(tx, input.projectId, documentId, ruleId).catch((err: unknown) => {
      throw err instanceof AgentJobTargetGone ? invalidTarget(err.detail ?? 'target_gone', 'No line of code is named for this rule.') : err
    })
    return {
      specId: null,
      documentId: null,
      target: null,
      baseVersions: [],
      result: { kind: EXPLAIN_RULE_KIND, documentId, ruleId, textKey: rule.textKey, evidenceKey: rule.evidenceKey, repositories: [...new Set(pieces.map((p) => p.repository.gitRepositoryId))], counts: {} } satisfies ExplainRuleReport,
    }
  },

  async buildRequest(tx, job) {
    const { documentId, ruleId } = reportOf(job.result)
    if (!documentId || !ruleId) throw new AgentJobTargetGone('rule_not_in_text')
    const { rule, pieces } = await readAsked(tx, job.projectId, documentId, ruleId)
    const context: JobRule = { rule, collected: null, texts: [] }
    return {
      prompt: '',
      context,
      noFiles: true,
      async collect(runner) {
        const env = agentJobsEnv()
        if (!isOn(env, job)) return TURNED_OFF
        const collected = await collect(env, runner, job, pieces)
        context.collected = collected
        context.texts = fittingTexts(collected.texts)
        if (collected.changes.length === 0 || context.texts.length === 0) {
          await keepAnswer(env, job, answerOf(collected, 0, null))
          return { suggestionCount: 0, skippedCount: 0 }
        }
        return buildChangeReasonPrompt({ rule: { id: rule.ref, text: rule.text }, changes: collected.changes, texts: context.texts })
      },
    }
  },

  async onResult(env, job, result, raw) {
    if (!isOn(env, job)) return TURNED_OFF
    const { collected, texts } = raw as JobRule
    const checked = collected && checkedReason(result.reply, { changes: collected.changes, texts }, collected.people)
    if (!checked) return { error: 'no_verdict', detail: 'no_change_reason_block' }
    const source = checked.reason ? texts[checked.reason.source]! : null
    const answer = answerOf(collected, checked.change, checked.reason && source ? { ...checked.reason, source } : null)
    await keepAnswer(env, job, answer, { connectionId: source?.code.repository.id ?? null, refused: checked.refused })
    return { suggestionCount: 0, skippedCount: 0 }
  },
}

let registered = false
/** Registers the kind (once per process). */
export function registerExplainRuleKind(): void {
  if (registered) return
  registered = true
  registerAgentJobKind(explainRuleKind)
}
