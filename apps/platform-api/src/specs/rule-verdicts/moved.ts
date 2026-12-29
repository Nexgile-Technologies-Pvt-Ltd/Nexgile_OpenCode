/**
 * What was said of a rule holds when a push only moves the lines it rests on (rule-evidence/pushes.ts): into another file or folder, or into
 * lines that a formatter broke otherwise. What an agent found (`rule_verdicts`), what experts said of a drawn rule (`rule_sample_rules`) and
 * what was decided at an open point (`open_points`) are each known by the code it was said of: by its files and what they say (`codeKey`),
 * or by what its lines say (`saysKey`). Those keys go along, and nobody checks, grades or decides again what is as it was.
 *
 * Asked in the transaction that writes the new places, before it does. A key is made anew of the moved lines alone: a rule of which another
 * line says something else by now is not taken for the one that was read, and is again as soon as that line is back. So the lines count as
 * their sources keep them; and where a line is another one now, also as it is now, for somebody may have read that one.
 */
import type { OrgTx } from '@nexgile/db'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { saysKey } from '../open-points/behaviour-rows.ts'
import { uuidArray } from '../work-items/rules.ts'
import { codeKey, decidingLines, rulesWithCode } from './evidence.ts'

export interface PlaceOfLines {
  repository: string
  path: string
  from: number
  to: number
  text: string
}
/** Lines of code that a source names, before a push and after it. */
export interface MovedLines {
  sourceId: string
  was: PlaceOfLines
  now: PlaceOfLines
  /**
   * `lines`: the ones that the source keeps, and they were in the code. `kept`: those as well, but they were changed, or gone, until this push.
   * `changed`: what stands in their place since an earlier push, and only moves with this one.
   */
  of: 'lines' | 'kept' | 'changed'
}

const isOther = ({ was, now }: MovedLines): boolean => was.path !== now.path || codeSigns(was.text) !== codeSigns(now.text)
const placeKey = (l: Omit<PlaceOfLines, 'text'>): string => JSON.stringify([l.repository.toLowerCase(), l.path, l.from, l.to])

/** Takes along what was said of the rules of a project whose lines only move. */
export async function keepWhatWasSaid(tx: OrgTx, projectId: string, moved: readonly MovedLines[]): Promise<void> {
  const others = moved.filter(isOther)
  if (others.length === 0) return
  const documents = await tx.named('specs.rule_verdicts.moved_documents')<{ id: string }>`
    select distinct document_id as id from requirement_sources where org_id = ${tx.orgId} and id = any(${uuidArray(others.map((m) => m.sourceId))}::uuid[])`
  const keys: Array<{ ruleId: string; textKey: string; was: string; now: string }> = []
  const says: Array<{ ruleId: string; was: string; now: string }> = []
  for (const asKept of [true, false]) {
    const byPlace = new Map(others.filter((m) => m.of === 'lines' || m.of === (asKept ? 'kept' : 'changed')).map((m) => [placeKey(m.was), m.now]))
    if (byPlace.size === 0) continue
    for (const rule of await rulesWithCode(tx, projectId, documents.map((d) => d.id), asKept)) {
      const lines = decidingLines(rule.evidence)
      const [was, now] = [codeKey(lines), codeKey(lines.map((l) => ({ ...l, ...byPlace.get(placeKey(l)) })))]
      if (was !== now && !keys.some((k) => k.ruleId === rule.id && k.was === was)) keys.push({ ruleId: rule.id, textKey: rule.textKey, was, now })
      for (const l of asKept ? rule.evidence : []) {
        const to = byPlace.get(placeKey(l))?.text
        if (l.text !== null && to !== undefined && codeSigns(l.text) !== codeSigns(to)) says.push({ ruleId: rule.id, was: saysKey(l.text), now: saysKey(to) })
      }
    }
  }
  if (keys.length > 0) {
    const list = tx.fragment`jsonb_to_recordset((${{ v: keys }}::jsonb) -> 'v') as k("ruleId" uuid, "textKey" text, was text, now text)`
    await tx.named('specs.rule_verdicts.moved')`
      update rule_verdicts v set code_key = k.now from ${list}
      where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.code_key = k.was and (v.wording_key = k."textKey" or v.before_key = k."textKey")`
    await tx.named('specs.rule_verdicts.moved_samples')`
      update rule_sample_rules s set code_key = k.now from ${list} where s.org_id = ${tx.orgId} and s.rule_id = k."ruleId" and s.code_key = k.was`
  }
  for (const k of says) {
    await tx.named('specs.rule_verdicts.moved_points')`
      update open_points set evidence_keys = array(select distinct unnest(array_replace(evidence_keys, ${k.was}, ${k.now})) order by 1)
      where org_id = ${tx.orgId} and project_id = ${projectId} and rule_id = ${k.ruleId} and ${k.was} = any(evidence_keys)`
  }
}
