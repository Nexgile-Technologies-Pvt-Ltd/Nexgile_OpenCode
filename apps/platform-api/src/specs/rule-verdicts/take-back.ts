/**
 * QAL-1: the words that the second agent wrote for a rule are right for the lines of code that it read. They wait in the document for
 * somebody to accept them, and until then the code can change again, or back to what it was. Then they are right no more: they are taken back,
 * in the name of the agent, and the rule says why. So nobody accepts words for code that is gone, and the words for the code of now are not in
 * the way of the ones before.
 *
 * - **After a push** that changed the lines of a rule (`RULE_CODE_CHANGED_JOB`, rule-evidence/pushes.ts).
 * - **Before newer words are written** for the same rule (place.ts).
 *
 * What a person chose, and words that somebody wrote by hand meanwhile, are left alone.
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { withdrawSuggestion } from '../suggestions.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { RuleVerdictsEnv } from './env.ts'
import { hasOtherCode, rulesWithCode } from './evidence.ts'
import { RULE_CODE_CHANGED_JOB } from './queue.ts'
import type { CodePlace } from './store.ts'

interface WaitingWords {
  id: string
  ruleId: string
  documentId: string
  beforeKey: string
  codeKey: string
  code: CodePlace[]
  createdAt: Date
  /** Its words were given up before, and their suggestion still has to go. */
  isGivenUp: boolean
  text: string
  wordingKey: string
  suggestionId: string
  authorId: string
}

/** The agent's words for rules of a project, or of some of its rules, that nobody accepted or turned down. */
const waitingWords = (tx: OrgTx, projectId: string, ruleIds: readonly string[] | null) => tx.named('specs.rule_verdicts.waiting_words')<WaitingWords>`
  select v.id, v.rule_id as "ruleId", v.document_id as "documentId", v.before_key as "beforeKey", v.code_key as "codeKey", v.code, v.created_at as "createdAt", v.state = 'skipped' as "isGivenUp", v.rule_text as text, v.wording_key as "wordingKey",
    s.id as "suggestionId", s.author_user_id as "authorId"
  from rule_verdicts v join spec_suggestions s on s.org_id = v.org_id and s.id = v.suggestion_id and s.status = 'pending' and s.source = 'agent'
  where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.rule_id is not null and (v.state = 'agrees' and v.wording_key <> v.before_key or v.state = 'skipped' and v.reason = 'code_changed')
    and (${ruleIds === null} or v.rule_id = any(${uuidArray([...(ruleIds ?? [])])}::uuid[]))
  order by v.id`

/** The rule keeps the words it has; answers those of which that was still to be said. */
async function giveUp(tx: OrgTx, words: readonly WaitingWords[], at: Date): Promise<WaitingWords[]> {
  const rows = await tx.named('specs.rule_verdicts.give_up')<{ id: string }>`
    update rule_verdicts set state = 'skipped', reason = 'code_changed', rule_text = versions -> 0 ->> 'text', wording_key = before_key, updated_at = ${at}
    where org_id = ${tx.orgId} and state = 'agrees' and id = any(${uuidArray(words.map((w) => w.id))}::uuid[]) returning id`
  return words.filter((w) => w.isGivenUp || rows.some((r) => r.id === w.id))
}

async function takeBack(env: RuleVerdictsEnv, orgId: string, words: readonly WaitingWords[]): Promise<number> {
  if (words.length === 0) return 0
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name: `specs.rule_verdicts.${name}` })
  let count = 0
  for (const w of await inOrg('give_up', (tx) => giveUp(tx, words, new Date(env.now())))) {
    try {
      await withdrawSuggestion(env.suggestions, { userId: w.authorId, source: 'agent', sourceRef: `rule-verdict:${w.id}` }, orgId, w.suggestionId)
      count++
    } catch (err) {
      if (!(err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code))) throw err
      // somebody was faster: what they decided about these words counts
      if (!w.isGivenUp) await inOrg('decided_first', (tx) => tx.named('specs.rule_verdicts.decided_first')`
        update rule_verdicts set state = 'agrees', reason = null, rule_text = ${w.text}, wording_key = ${w.wordingKey}, updated_at = ${new Date(env.now())}
        where org_id = ${tx.orgId} and id = ${w.id} and state = 'skipped' and reason = 'code_changed'`)
    }
  }
  if (count > 0) env.logger.info('New words of an agent for rules were taken back, their code changed', { event: 'specs.rule_verdicts.words_taken_back', org_id: orgId, count })
  return count
}

/** Takes back the words that wait for rules whose code says something else than when they were written. Answers how many. */
export async function takeBackOutdated(env: RuleVerdictsEnv, orgId: string, projectId: string): Promise<number> {
  const words = await env.db.withOrg(
    orgId,
    async (tx) => {
      const waiting = await waitingWords(tx, projectId, null)
      if (waiting.length === 0) return []
      const rules = new Map((await rulesWithCode(tx, projectId, [...new Set(waiting.map((w) => w.documentId))])).map((r) => [r.id, r]))
      return waiting.filter((w) => {
        const rule = rules.get(w.ruleId)
        return w.isGivenUp || (rule !== undefined && rule.textKey === w.beforeKey && hasOtherCode(rule, w))
      })
    },
    { name: 'specs.rule_verdicts.outdated_words' },
  )
  return takeBack(env, orgId, words)
}

/** Before newer words for these rules are written: takes back what the agent wrote for them before, of other checks than `verdictIds`. */
export async function takeBackEarlier(env: RuleVerdictsEnv, orgId: string, projectId: string, ruleIds: readonly string[], verdictIds: readonly string[]): Promise<number> {
  if (ruleIds.length === 0) return 0
  const words = await env.db.withOrg(orgId, (tx) => waitingWords(tx, projectId, ruleIds), { name: 'specs.rule_verdicts.earlier_words' })
  return takeBack(env, orgId, words.filter((w) => !verdictIds.includes(w.id)))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function registerRuleVerdictJobs(registry: JobRegistry, envOf: () => RuleVerdictsEnv): void {
  if (registry.has(RULE_CODE_CHANGED_JOB)) return
  registry.register(RULE_CODE_CHANGED_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (!ctx.orgId || typeof payload.projectId !== 'string' || !UUID.test(payload.projectId)) return
      const env = envOf()
      if (env.flagEnabled({ orgId: ctx.orgId })) await takeBackOutdated(env, ctx.orgId, payload.projectId)
    },
  })
}
