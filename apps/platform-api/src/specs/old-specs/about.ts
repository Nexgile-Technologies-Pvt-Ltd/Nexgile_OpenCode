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
import { uuidArray } from '../work-items/rules.ts'
import { bugRef, decisionsOf, differencesOf, documentsOf, FILE_FROM, handbookSide, personJson, sha256, shown, type PassageRow } from './differences.ts'
import { isWaiting } from './known.ts'

const L = OLD_SPEC_DIFFERENCE_LIMITS

/** What the old files of every comparison of the project say about a rule. */
export async function ofRule(tx: OrgTx, projectId: string, ruleId: string, at: Date): Promise<OldSpecsOfRule> {
  const said = (await ofRules(tx, projectId, [ruleId], at)).get(ruleId)
  if (!said) throw new ApiError('not_found')
  return said
}

/** The same of several rules at once; a rule that is not in the project (any more) is left out. */
export async function ofRules(tx: OrgTx, projectId: string, ruleIds: readonly string[], at: Date): Promise<Map<string, OldSpecsOfRule>> {
  await syncProjectRules(tx, projectId, at)
  const here = await tx.named('specs.old_specs.rules_here')<{ id: string }>`
    select id from feature_rules where org_id = ${tx.orgId} and id = any(${uuidArray(ruleIds)}::uuid[]) and project_id = ${projectId} and gone_at is null`
  const keys = new Map([...(await rulesOfNow(tx, here.map((r) => r.id)))].map(([id, r]) => [id, r.textKey]))
  if (keys.size === 0) return new Map()
  const ids = uuidArray([...keys.keys()])
  // what was said of a rule holds for the words it had
  const ofNow = <R extends { ruleId: string; textKey: string }>(rows: readonly R[]) => rows.filter((r) => keys.get(r.ruleId) === r.textKey)
  const looked = new Set(
    ofNow(await tx.named('specs.old_specs.rules_looked')<{ ruleId: string; textKey: string }>`
      select distinct rule_id as "ruleId", text_key as "textKey" from old_spec_rules where org_id = ${tx.orgId} and rule_id = any(${ids}::uuid[]) and state in ('same', 'differs', 'only_code')`).map((r) => r.ruleId),
  )
  const same = Map.groupBy(
    ofNow(await tx.named('specs.old_specs.rules_same')<PassageRow & { ruleId: string; textKey: string }>`
      select k.rule_id as "ruleId", k.text_key as "textKey", k.quote, null as silent, k.page, k.heading_path as "headingPath", f.id as "fileId", f.name as "fileName", ${FILE_FROM(tx)} as "from"
      from old_spec_rules k join old_spec_files o on o.org_id = k.org_id and o.id = k.plan_file_id join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
        join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      where k.org_id = ${tx.orgId} and k.rule_id = any(${ids}::uuid[]) and k.state = 'same' order by k.id`),
    (r) => r.ruleId,
  )
  const plans = await tx.named('specs.old_specs.rule_plans')<{ id: string }>`
    select id from old_spec_plans p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and (
      exists (select 1 from old_spec_findings x where x.org_id = p.org_id and x.plan_id = p.id and x.rule_id = any(${ids}::uuid[]))
      or exists (select 1 from old_spec_rules k where k.org_id = p.org_id and k.plan_id = p.id and k.rule_id = any(${ids}::uuid[]) and k.state = 'only_code')) order by p.created_at desc, p.id desc`
  const differences = new Map([...keys.keys()].map((id): [string, OldSpecsOfRule['differences']] => [id, []]))
  for (const plan of plans) {
    const about = (await differencesOf(tx, { id: plan.id, projectId }, at)).all.filter((d) => d.ruleId !== null && keys.has(d.ruleId))
    const ruleOf = new Map(about.map((d) => [d.id, d.ruleId!]))
    for (const difference of await shown(tx, projectId, about)) differences.get(ruleOf.get(difference.id)!)!.push({ planId: plan.id, difference })
  }
  return new Map([...differences].map(([id, mine]) => [id, { looked: looked.has(id) || mine.length > 0, same: (same.get(id) ?? []).slice(0, 50).map((s) => handbookSide([s])), differences: mine.slice(0, 100) }]))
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
