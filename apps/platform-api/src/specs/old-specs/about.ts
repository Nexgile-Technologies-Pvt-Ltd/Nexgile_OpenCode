/**
 * OLD-4: the same differences from the other end. What the old files say about one rule, beside its code; and what people decided
 * about the statements of one old file, on the page of that file: "the code is right" is of use to whoever reads the file next.
 */
import type { OrgTx } from '@nexgile/db'
import { OLD_SPEC_DIFFERENCE_LIMITS, type OldSpecFileDecision, type OldSpecFileDecisions, type OldSpecsOfRule } from '@nexgile/platform-client'
import { sentenceKey, sentencePieces } from '@nexgile/spec-model'
import { ApiError } from '../../http/errors.ts'
import { knowledgeReadScopes } from '../../knowledge/authz.ts'
import { inScopes } from '../../knowledge/shared/rule.ts'
import { knowledgeFilePassages } from '../../knowledge/text.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { peopleOf } from '../parity/reads.ts'
import { rulesOfNow } from '../rule-certainty.ts'
import { bugRef, decisionsOf, differencesOf, documentsOf, FILE_FROM, handbookSide, personJson, sha256, shown, type PassageRow } from './differences.ts'
import { isWaiting } from './known.ts'

const L = OLD_SPEC_DIFFERENCE_LIMITS

/** What the old files of every comparison of the project say about a rule. */
export async function ofRule(tx: OrgTx, projectId: string, ruleId: string, at: Date): Promise<OldSpecsOfRule> {
  await syncProjectRules(tx, projectId, at)
  const rule = (await rulesOfNow(tx, [ruleId])).get(ruleId)
  const [mine] = await tx.named('specs.old_specs.rule_here')<{ id: string }>`select id from feature_rules where org_id = ${tx.orgId} and id = ${ruleId} and project_id = ${projectId} and gone_at is null`
  if (!rule || !mine) throw new ApiError('not_found')
  const looked = await tx.named('specs.old_specs.rule_looked')<{ one: number }>`
    select 1 as one from old_spec_rules where org_id = ${tx.orgId} and rule_id = ${ruleId} and text_key = ${rule.textKey} and state in ('same', 'differs', 'only_code') limit 1`
  const same = await tx.named('specs.old_specs.rule_same')<PassageRow & { planId: string; hidden: boolean }>`
    select k.plan_id as "planId", k.quote, null as silent, k.page, k.heading_path as "headingPath", f.id as "fileId", f.name as "fileName", ${FILE_FROM(tx)} as "from"
    from old_spec_rules k join old_spec_files o on o.org_id = k.org_id and o.id = k.plan_file_id join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
      join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
    where k.org_id = ${tx.orgId} and k.rule_id = ${ruleId} and k.text_key = ${rule.textKey} and k.state = 'same' order by k.id limit 50`
  const plans = await tx.named('specs.old_specs.rule_plans')<{ id: string }>`
    select id from old_spec_plans p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and (
      exists (select 1 from old_spec_findings x where x.org_id = p.org_id and x.plan_id = p.id and x.rule_id = ${ruleId})
      or exists (select 1 from old_spec_rules k where k.org_id = p.org_id and k.plan_id = p.id and k.rule_id = ${ruleId} and k.state = 'only_code')) order by p.created_at desc, p.id desc`
  const differences: OldSpecsOfRule['differences'] = []
  for (const plan of plans) {
    const about = (await differencesOf(tx, { id: plan.id, projectId }, at)).all.filter((d) => d.ruleId === ruleId)
    differences.push(...(await shown(tx, projectId, about)).map((difference) => ({ planId: plan.id, difference })))
  }
  return { looked: looked.length > 0 || differences.length > 0, same: same.map((s) => handbookSide([s])), differences: differences.slice(0, 100) }
}

/** What was decided about statements of a file, in the order in which they stand in it. A statement that has other words by now has no decision. */
export async function ofFile(tx: OrgTx, userId: string, projectId: string, fileId: string): Promise<OldSpecFileDecisions> {
  const scopes = await knowledgeReadScopes(tx, userId, projectId)
  const [file] = await tx.named('specs.old_specs.file_here')<{ id: string }>`
    select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${fileId} and f.status <> 'deleted' and ${inScopes(tx, scopes, projectId)}`
  if (!file) throw new ApiError('not_found')
  const decided = (await decisionsOf(tx, projectId)).filter((d) => d.outcome !== 'expert' && d.oldKeys.length > 0 && (d.point === null || !isWaiting(d.point)) && !d.isOverruled)
  const text = decided.length === 0 ? null : await knowledgeFilePassages(tx, fileId)
  if (!text) return { decisions: [] }

  const wanted = new Set(decided.flatMap((d) => d.oldKeys))
  const sentences = new Map<string, { at: number; text: string; headingPath: readonly string[] }>()
  for (const passage of text.passages) {
    for (const piece of sentencePieces(passage.text)) {
      const key = sha256(sentenceKey(piece))
      if (wanted.has(key) && !sentences.has(key)) sentences.set(key, { at: sentences.size, text: piece.trim(), headingPath: passage.headingPath })
    }
  }
  const documents = await documentsOf(tx, decided.map((d) => d.documentId))
  const people = await peopleOf(tx, decided.map((d) => d.by))
  const seen = new Set<string>()
  const found = decided.flatMap((d): Array<{ at: number; decision: OldSpecFileDecision }> => {
    const said = d.oldKeys.map((k) => sentences.get(k))
    const statement = d.oldKeys.toSorted().join(' ') + d.nowKeys.toSorted().join(' ')
    // the newest of two about the same statement comes first
    if (said.some((s) => s === undefined) || seen.has(statement)) return []
    seen.add(statement)
    const parts = said.map((s) => s!).toSorted((a, b) => a.at - b.at)
    return [
      {
        at: parts[0]!.at,
        decision: {
          id: d.id,
          kind: d.kind,
          outcome: d.outcome as 'code' | 'handbook',
          quote: Array.from(parts.map((s) => s.text).join(' ')).slice(0, 1_000).join(''),
          headingPath: parts[0]!.headingPath.slice(0, 50).map((h) => h.slice(0, 1_000)),
          today: d.nowText,
          document: (d.documentId && documents.get(d.documentId)) || null,
          reason: d.reason ?? '',
          by: personJson(people, d.by),
          at: d.at.toISOString(),
          bug: bugRef(d.bug),
        },
      },
    ]
  })
  return { decisions: found.toSorted((a, b) => a.at - b.at).slice(0, L.ofFile).map((f) => f.decision) }
}
