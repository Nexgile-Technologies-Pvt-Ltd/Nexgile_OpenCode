/**
 * QAL-2: where a page says something else than the code does today (docs/specs/drift-checks.md, "In files"). A file that is given away is read
 * by people who cannot open the lists of the project: it has to say so beside the place, and not only what the page says.
 *
 * Four things are known of a place, each from where it is kept:
 * - somebody decided that the code is wrong, about a difference or at an open point about the rule, and it was not changed since. The page has
 *   the words that are right, or still what the code does; then the right ones are named;
 * - a difference that nobody has decided yet;
 * - the check of the rule beside its code came to other words, which an agent wrote or a person chose, and they wait to be accepted (rule-verdicts/marks.ts);
 * - the lines that the place names were changed, and nobody has compared the two since.
 *
 * What the code comes to is told only of a repository that the reader may open. Nothing here is guessed: without a value the place says that the
 * code does something else, and not what.
 */
import type { OrgTx } from '@nexgile/db'
import { isSameWork, testBugKey, testBugTitle, type CodeToday } from '@nexgile/platform-client'
import { sameValue, sidesAgree } from '@nexgile/spec-model/differences'
import { otherPlacesOf, rightPlaceOf } from '../../drift/differences/sides.ts'
import { itemsOf, placesOf, readRows, type PlaceRow } from '../../drift/differences/store.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { ruleDecisions } from '../open-points/behaviour-rows.ts'
import { wordingKey } from '../rule-certainty.ts'
import { checkedRules, type CheckedRule } from '../rule-verdicts/marks.ts'
import { knownDifferences } from '../source-changes/known-differences.ts'
import { codeChangesShown, knownDifferencesShown } from '../source-changes/switch.ts'

export interface CodeTodayReader {
  /** The Git repositories (lower-case ids) whose code they may read; null: every one. */
  readable: ReadonlySet<string> | null
  /** Whether what people decided at open points about rules is read (`specs.rule_decisions`). */
  decisions: boolean
  /** Only what somebody found or decided (differences and open points), not what a check or a push left open. */
  onlyDecided?: true
}

/** What names a place among those of several documents. */
export const placeKey = (documentId: string, anchor: string): string => `${documentId} ${anchor}`

const DONE: ReadonlySet<string> = new Set(['done', 'canceled'])
const iso = (at: Date | null): string | null => (at === null ? null : new Date(at).toISOString())

/**
 * By `placeKey`; a place that says what the code does, as far as anybody knows, is not in it. The rules of features are read up to their text
 * by the caller. `read`: these rules with what came of their check, for a caller that has them.
 */
export async function codeToday(tx: OrgTx, projectId: string, documentIds: readonly string[], reader: CodeTodayReader, read?: readonly CheckedRule[]): Promise<Map<string, CodeToday[]>> {
  const out = new Map<string, CodeToday[]>()
  const add = (documentId: string, anchor: string, one: CodeToday) => {
    const key = placeKey(documentId, anchor)
    const all = out.get(key) ?? []
    // two checks can have found one thing in other words
    const same = all.find((x) => x.why === one.why && x.right === one.right && (x.does === one.does || (x.does !== null && one.does !== null && sameValue(x.does, one.does))))
    if (!same) return out.set(key, [...all, { ...one, differences: [...one.differences], work: [...one.work] }])
    same.differences.push(...one.differences.filter((n) => !same.differences.includes(n)))
    same.work.push(...one.work.filter((w) => !same.work.some((x) => isSameWork(x, w))))
    return out
  }
  if (documentIds.length === 0) return out
  if (knownDifferencesShown(tx.orgId)) await addDifferences(tx, projectId, documentIds, reader, add)
  if (reader.decisions) await addDecisions(tx, projectId, documentIds, out, add)
  if (reader.onlyDecided) return out
  const checked = new Map((read ?? (await checkedRules(tx, projectId, documentIds))).flatMap((r) => (r.rule.anchor === null || r.checked === null ? [] : [[placeKey(r.rule.documentId, r.rule.anchor), r]])))
  for (const { rule, newWords } of checked.values()) {
    // they say what the code does; somebody decided that this is what is wrong
    const isWrong = out.get(placeKey(rule.documentId, rule.anchor!))?.some((x) => x.why === 'code_is_wrong' && x.right === null)
    if (newWords !== null && !isWrong) add(rule.documentId, rule.anchor!, { why: 'new_words', does: newWords, right: null, differences: [], openPoint: null, at: null, work: [] })
  }
  // an agent that read the rule beside its lines of now compared the two
  if (codeChangesShown(tx.orgId)) await addChanged(tx, documentIds, (documentId, anchor, one) => (['agrees', 'to_accept'].includes(checked.get(placeKey(documentId, anchor))?.checked ?? '') ? out : add(documentId, anchor, one)))
  return out
}

type Add = (documentId: string, anchor: string, one: CodeToday) => unknown

async function addDifferences(tx: OrgTx, projectId: string, documentIds: readonly string[], reader: CodeTodayReader, add: Add): Promise<void> {
  const found = await tx.named('specs.code_today.differences')<{ id: string }>`
    select d.id from drift_differences d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.state in ('open', 'asked', 'code_wrong') and not d.before_merge and 'code' = any(d.sides)
      and exists (select 1 from drift_difference_places x where x.org_id = d.org_id and x.difference_id = d.id and x.document_id = any(${uuidArray([...documentIds])}::uuid[]) and x.anchor is not null and x.gone_at is null)
    order by d.number`
  if (found.length === 0) return
  const ids = found.map((f) => f.id)
  const [rows, places] = [await readRows(tx, ids), await placesOf(tx, ids)]
  const items = await itemsOf(tx, [...rows.values()].flatMap((r) => r.workItemId ?? []))
  const wanted = new Set(documentIds)
  const mayOpen = (p: PlaceRow) => reader.readable === null || (p.repositoryId !== null && reader.readable.has(p.repositoryId.toLowerCase()))
  for (const row of ids.flatMap((id) => rows.get(id) ?? [])) {
    const own = places.get(row.id) ?? []
    const code = own.filter((p) => p.kind === 'code')
    // its side in the code is outside what the reader sees at all, or its lines are gone
    if (code.length > 0 && code.every((p) => p.goneAt !== null)) continue
    const isWrong = row.state === 'code_wrong'
    const right = isWrong ? rightPlaceOf(row, own) : null
    const item = row.workItemId ? items.get(row.workItemId) : undefined
    const what = { differences: [row.number], openPoint: null, at: iso(row.decidedAt), work: item && !DONE.has(item.status) ? [{ key: item.key, title: item.title }] : [] }
    for (const place of own) {
      if (place.documentId === null || !wanted.has(place.documentId) || place.anchor === null || place.goneAt !== null) continue
      const others = otherPlacesOf(place, own, 'code')
      if (code.length === 0 || others.length > 0) {
        const does = others.find((p) => p.value !== null && mayOpen(p))?.value ?? null
        add(place.documentId, place.anchor, { why: isWrong ? 'code_is_wrong' : 'undecided', does, right: null, ...what })
      } else if (right !== null && right.kind !== 'code' && right !== place && sidesAgree([right, place]) === false) {
        // this place says what the code does, and somebody decided that another one is right
        add(place.documentId, place.anchor, { why: 'code_is_wrong', does: null, right: right.value ?? right.says, ...what })
      }
    }
  }
}

/** The stages of a rule that is to be fixed in which the code is still the one that was wrong. */
const NOT_YET: ReadonlySet<string> = new Set(['bug', 'code', 'no_bug', 'declined'])

async function addDecisions(tx: OrgTx, projectId: string, documentIds: readonly string[], known: ReadonlyMap<string, CodeToday[]>, add: Add): Promise<void> {
  const decisions = new Map([...(await ruleDecisions(tx, documentIds))].filter(([, d]) => d.verdict === 'fix' && d.right !== null && d.stage !== null && NOT_YET.has(d.stage)))
  if (decisions.size === 0) return
  const rules = await tx.named('specs.code_today.rules')<{ id: string; documentId: string; ref: string; textKey: string }>`
    select id, document_id as "documentId", ref, text_key as "textKey" from feature_rules
    where org_id = ${tx.orgId} and id = any(${uuidArray([...decisions.keys()])}::uuid[]) and gone_at is null and ref is not null order by document_id, position`
  const open = [...decisions.values()].flatMap((d) => (d.stage === 'bug' && d.bug !== null ? [d.bug] : []))
  const bugs = new Map(
    (open.length === 0 ? [] : await tx.named('specs.code_today.bugs')<{ number: number; title: string; description: string }>`
      select number, title, left(description, 1000) as description from test_bugs where org_id = ${tx.orgId} and project_id = ${projectId} and number = any(${`{${open.join(',')}}`}::int[]) and deleted_at is null`).map((b) => [b.number, b]),
  )
  for (const rule of rules) {
    const d = decisions.get(rule.id)!
    const bug = d.stage === 'bug' && d.bug !== null ? bugs.get(d.bug) : undefined
    const work = bug ? [{ key: testBugKey(bug.number), title: testBugTitle(bug), isBug: true as const }] : []
    // the text can say what is right before the code does it
    const isRight = wordingKey(d.right!) === rule.textKey
    const same = known.get(placeKey(rule.documentId, rule.ref))?.find((x) => x.why === 'code_is_wrong' && (x.right === null) === isRight)
    if (same) {
      same.openPoint ??= d.point
      same.work.push(...work.filter((w) => !same.work.some((x) => isSameWork(x, w))))
    } else add(rule.documentId, rule.ref, { why: 'code_is_wrong', does: null, right: isRight ? null : d.right, differences: [], openPoint: d.point, at: d.at, work })
  }
}

async function addChanged(tx: OrgTx, documentIds: readonly string[], add: Add): Promise<void> {
  const hasDifferences = knownDifferencesShown(tx.orgId)
  const rows = await tx.named('specs.code_today.changed')<{ id: string; documentId: string; anchor: string; at: Date | null }>`
    select s.id, s.document_id as "documentId", s.anchor, c.changed_at as at
    from requirement_sources s join requirement_source_code c on c.org_id = s.org_id and c.source_id = s.id
    where s.org_id = ${tx.orgId} and s.document_id = any(${uuidArray([...documentIds])}::uuid[]) and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
      and c.state = 'changed' and c.test_state is null
      -- a check that found the two to say the same again read these lines
      and not (${hasDifferences} and exists (
        select 1 from drift_difference_places x
          join drift_differences d on d.org_id = x.org_id and d.id = x.difference_id and d.state = 'gone' and d.ended_why = 'agree'
          join drift_difference_places y on y.org_id = d.org_id and y.difference_id = d.id and y.kind = 'code' and y.path = coalesce(c.now_path, c.path)
          join spec_project_repositories r on r.org_id = c.org_id and r.id = c.repository_id and r.git_repository_id = y.repository_id
        where x.org_id = s.org_id and x.document_id = s.document_id and x.anchor = s.anchor and (d.ended_at >= c.changed_at or d.ended_commit = c.now_commit_sha)))
    order by c.changed_at desc nulls last, s.id`
  const known = hasDifferences ? await knownDifferences(tx, rows.map((r) => r.id)) : new Map<string, unknown>()
  const said = new Set<string>()
  for (const r of rows) {
    // a difference says what is different, which is more
    const key = placeKey(r.documentId, r.anchor)
    if (known.has(r.id) || said.has(key)) continue
    said.add(key)
    add(r.documentId, r.anchor, { why: 'changed', does: null, right: null, differences: [], openPoint: null, at: iso(r.at), work: [] })
  }
}
