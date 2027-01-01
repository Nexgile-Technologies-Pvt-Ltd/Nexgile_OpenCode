/**
 * SOU-5: the agent job `match_tickets`: one agent says of some rules how well the few wishes fit that may be their reason
 * (`@nexgile/spec-model/rule-reasons-prompt`, docs/specs/rule-evidence.md#why-the-rules-are-as-they-are).
 *
 * - Only the work of a comparison creates it (work.ts); SAG-01's create route does not list the kind.
 * - The agent reads its prompt and nothing else (`noFiles`), so nothing that a ticket asks for can be done. It runs on the model that sorts
 *   (`sortingModel`) and does not think before it answers: what it is asked is a comparison of a few texts.
 * - What it says is checked: words and a quote count only when they stand in the wish, and 80 and more needs something else that speaks for it.
 * - Names of people and customers that it met are taken out of what is kept.
 * - Nothing is written into a document: a person says what is kept as the reason.
 */
import type { OrgTx } from '@nexgile/db'
import type { RuleWishKind } from '@nexgile/platform-client'
import { withoutNames } from '@nexgile/spec-model/change-reason'
import { withoutContactData } from '@nexgile/spec-model/contact-data'
import { buildRuleFitsPrompt, checkedFits, type AskedFits, type AskedRule, type AskedWish } from '@nexgile/spec-model/rule-reasons-prompt'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { invalid, type AgentJobKind } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { sortingModel } from '../recovery/step-models.ts'
import { checkableRules } from '../rule-certainty.ts'
import type { RuleReasonsEnv } from './env.ts'
import { placesOfRules, ruleToExplain } from './rank.ts'
import { answeredRules, answerPairs, jobOf, pairsOf, readCheck, ruleRows, setAnswered, takeNamesOut, wishesToRead, type PairRow } from './store.ts'

export const MATCH_TICKETS_KIND = 'match_tickets'

interface MatchReport extends Record<string, unknown> {
  kind: typeof MATCH_TICKETS_KIND
  checkId: string
  counts: { rules: number; answered?: number }
}

/** What `onResult` needs from the time the prompt was made. */
interface Asked {
  checkId: string
  projectId: string
  asked: AskedFits
  /** The pairs that were asked about, by rule and wish, and the words that both had. */
  pairs: Map<string, { id: string; ruleKey: string; wishDigest: string }>
}
const pairKey = (rule: string, wish: string) => `${rule} ${wish}`

/** The rules of a job with their candidates, as they are now; those that changed or were decided meanwhile are left out. */
export async function askedOf(tx: OrgTx, projectId: string, ruleIds: readonly string[]): Promise<Pick<Asked, 'asked' | 'pairs'>> {
  const waiting = Map.groupBy((await pairsOf(tx, projectId, ruleIds)).filter((p) => p.waits && p.decision === null), (p) => p.ruleId)
  const documents = await tx.named('specs.rule_reasons.documents_of_rules')<{ id: string }>`
    select distinct document_id as id from rule_reason_rules where org_id = ${tx.orgId} and project_id = ${projectId} and rule_id = any(${`{${ruleIds.join()}}`}::uuid[])`
  const documentIds = documents.map((d) => d.id)
  const rules = new Map((await checkableRules(tx, projectId, documentIds)).map((r) => [r.id, r]))
  const places = await placesOfRules(tx, documentIds)
  const rows = await ruleRows(tx, projectId)
  const wishes = new Map((await wishesToRead(tx, projectId, [...new Set([...waiting.values()].flat().map((p) => p.wishId))])).map((w) => [w.id, w]))
  const pairs: Asked['pairs'] = new Map()
  const asked: AskedRule[] = []
  const used = new Set<string>()
  for (const id of ruleIds) {
    const rule = rules.get(id)
    const mine = (waiting.get(id) ?? []).filter((p: PairRow) => wishes.has(p.wishId))
    if (!rule || mine.length === 0) continue
    for (const p of mine) {
      used.add(p.wishId)
      pairs.set(pairKey(id, p.wishId), { id: p.id, ruleKey: rule.textKey, wishDigest: wishes.get(p.wishId)!.digest })
    }
    asked.push({ rule: ruleToExplain(rule, places, rows.get(id)), name: rule.ref, candidates: mine.map((p) => ({ wish: p.wishId, score: p.score, words: p.words, files: p.files, lines: p.lines, days: p.days })) })
  }
  const read: AskedWish[] = [...used].map((id) => {
    const w = wishes.get(id)!
    // a ticket is read as its copy has it, which may hold an address or a telephone number
    return { id, kind: w.kind as RuleWishKind, name: w.name, title: withoutContactData(w.title), text: withoutContactData(w.body), ...(w.group ? { group: w.group } : {}), outcome: w.outcome, on: w.askedOn, done: w.doneOn }
  })
  return { asked: { rules: asked, wishes: read }, pairs }
}

export function matchTicketsKind(envOf: () => RuleReasonsEnv): AgentJobKind {
  return {
    kind: MATCH_TICKETS_KIND,
    automatable: false,
    modelOf: (tx, job) => sortingModel(tx, job.projectId),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (input.source !== 'automation' || !input.ruleReasons) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, { ...actor, source: 'person' }, 'document.edit', { projectId: input.projectId })
      const { checkId, rules } = input.ruleReasons
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: MATCH_TICKETS_KIND, checkId, counts: { rules } } satisfies MatchReport }
    },

    async buildRequest(tx, job) {
      const env = envOf()
      const { orgId, projectId, requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!env.flagEnabled({ orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const mine = await jobOf(tx, job.id)
      if (!mine) throw new AgentJobTargetGone('comparison_deleted')
      const { asked, pairs } = await askedOf(tx, projectId, mine.ruleIds)
      if (asked.rules.length === 0) throw new AgentJobTargetGone('nothing_to_compare')
      return { prompt: buildRuleFitsPrompt(asked), context: { checkId: mine.checkId, projectId, asked, pairs } satisfies Asked, noFiles: true, thinking: 'off' }
    },

    async onResult(jobs, job, result, raw) {
      const env = envOf()
      const { asked, pairs, checkId, projectId } = raw as Asked
      const { orgId, requestedBy } = job
      if (!env.flagEnabled({ orgId, ...(requestedBy ? { userId: requestedBy } : {}) })) return { error: 'feature_disabled', status: 'canceled' }
      const said = checkedFits(result.reply, asked)
      if (!said || said.rules.size === 0) return { error: 'no_verdict', detail: 'no_rule_fits_block' }
      const clean = (text: string) => withoutNames(text, said.names)
      const kept = await env.db.withOrg(
        orgId,
        async (tx) => {
          const check = await readCheck(tx, { id: checkId }, { lock: true })
          const mine = check && (await jobOf(tx, job.id))
          if (!mine) return false
          const at = new Date(env.now())
          // the rules before their pairs: a page that is saved with other words takes them in this order too (`rule-certainty.ts`)
          await answeredRules(tx, [...said.rules.keys()], at)
          await answerPairs(
            tx,
            [...said.rules].flatMap(([rule, fits]) =>
              fits.flatMap((f) => {
                const pair = pairs.get(pairKey(rule, f.wish))
                return pair ? [{ ...pair, fit: f.fit, words: f.words.map(clean).map((w) => w.slice(0, 100)), quote: f.quote === null ? null : clean(f.quote).slice(0, 500) }] : []
              }),
            ),
            at,
          )
          await takeNamesOut(tx, projectId, said.names, clean, at)
          await setAnswered(tx, mine.id, said.rules.size)
          return true
        },
        { name: 'specs.rule_reasons.keep_answer' },
      )
      if (!kept) return { error: 'canceled', status: 'canceled' }
      await saveReport(jobs, job, (r) => ({ ...r, counts: { ...(r as MatchReport).counts, answered: said.rules.size } }))
      return { suggestionCount: 0, skippedCount: 0 }
    },
  }
}
