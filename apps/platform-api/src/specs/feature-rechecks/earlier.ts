/**
 * QAL-1: what the agent found in an earlier reading waits in the document until somebody decides. When the feature is read again, the words
 * for a rule are right for code that may be gone: newer ones take their place, and where the code says again what the rule says, or a rule that
 * was gone is back, none are left. Without that nobody could accept the newer words, for the older ones stand on the same line.
 *
 * The same words are not written twice: the suggestion that waits is the one of this reading too, with its comments and with the people who were
 * asked. What a person wrote or chose is left alone, and so is a rule that the agent could not judge now, or did not know then.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { wordingKey } from '../rule-certainty.ts'
import { withdrawSuggestion, type SuggestionsEnv } from '../suggestions.ts'
import type { KnownRule } from './findings.ts'
import type { StoredFinding } from './store.ts'

/** What a reading says of a rule: `after` its new words, null when it is gone, undefined when it is right. `before`: its words as findings keep them. */
export interface SaidNow {
  rule: KnownRule
  before: string
  after: string | null | undefined
}

/** A suggestion of an earlier reading that waits, with the people who were asked. */
export interface WaitingSuggestion {
  suggestionId: string
  asked: string[]
}

interface EarlierRow extends WaitingSuggestion {
  ref: string | null
  before: string
  after: string | null
  jobId: string
  authorId: string
}

/** What earlier readings of a feature suggested for its rules, and nobody decided. */
const waitingOf = (tx: OrgTx, documentId: string, jobId: string) => tx.named('specs.feature_rechecks.waiting')<EarlierRow>`
  select s.id as "suggestionId", f.x -> 'asked' as asked, f.x ->> 'ref' as ref, f.x ->> 'before' as before, f.x ->> 'after' as after, i.agent_job_id as "jobId", s.author_user_id as "authorId"
  from feature_recheck_items i cross join lateral jsonb_array_elements(i.findings) f(x)
    join spec_suggestions s on s.org_id = i.org_id and s.document_id = i.document_id and s.id = (f.x ->> 'suggestionId')::uuid and s.status = 'pending' and s.source = 'agent'
  where i.org_id = ${tx.orgId} and i.document_id = ${documentId} and i.agent_job_id <> ${jobId} and f.x ->> 'verdict' in ('changed', 'gone')
  order by s.created_at desc, s.id desc`

const isAbout = (w: EarlierRow, { rule, before }: SaidNow) => (rule.ref !== null || w.ref !== null ? rule.ref === w.ref : before === w.before)
const isSame = (w: EarlierRow, { after }: SaidNow) => after === w.after || (typeof after === 'string' && w.after !== null && wordingKey(after) === wordingKey(w.after))

/** Takes back what earlier readings suggested for these rules; answers, by the rule's id, the suggestions that say what this one says. */
export async function takeBackEarlier(env: { db: Db; suggestions: SuggestionsEnv }, job: { id: string; orgId: string }, documentId: string, said: readonly SaidNow[]): Promise<Map<string, WaitingSuggestion>> {
  const kept = new Map<string, WaitingSuggestion>()
  if (said.length === 0) return kept
  for (const w of await env.db.withOrg(job.orgId, (tx) => waitingOf(tx, documentId, job.id), { name: 'specs.feature_rechecks.waiting' })) {
    const now = said.find((x) => isAbout(w, x))
    if (!now) continue
    if (isSame(w, now) && !kept.has(now.rule.ruleId)) {
      kept.set(now.rule.ruleId, { suggestionId: w.suggestionId, asked: w.asked })
      continue
    }
    try {
      await withdrawSuggestion(env.suggestions, { userId: w.authorId, source: 'agent', sourceRef: `agent-job:${w.jobId}` }, job.orgId, w.suggestionId)
    } catch (err) {
      // somebody was faster: what they decided counts
      if (!(err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found'].includes(err.code))) throw err
    }
  }
  return kept
}
