/**
 * DSI-2: the company's standards as they are stored (`design_standards`, `design_standard_rules`): which knowledge
 * files of the organisation hold rules, the numbered rules read from them, and who owns each.
 *
 * - A rule keeps its row, and with it its level, kinds of project, owner, results and exceptions, while its words are in
 *   the file, whatever number they have there: a list that is numbered again never hands an exception to another rule
 *   (`matchRules`). A number that keeps its place and gets new words is the same rule with a higher `revision`, which
 *   puts the results of the old words out of date; case, spacing and emphasis are not new words. A rule that went out of
 *   the file is retired, and counts again with what it had when its words come back.
 * - A file that cannot be read any more (refused, failed, or a version without one numbered rule) keeps the rules read
 *   before and says so: an upload that went wrong never switches a company's standards off.
 * - Only live files of the organisation itself count (`FROM_RULES`): one that was deleted or moved into a project takes
 *   its rules with it.
 * - A rule's owner is its own, else its file's; somebody who left the organisation owns nothing, and the
 *   organisation's Owners and Admins decide then.
 */
import type { OrgTx } from '@nexgile/db'
import { parseStandards, ruleWords, sameRuleText, type ParsedStandardRule, type StandardLevel } from '@nexgile/spec-model/standards'
import type { StandardPerson, StandardRuleRef, StandardsFileProblem } from '@nexgile/platform-client'
import { joinLongParagraphs } from '../knowledge/chunker.ts'
import { knowledgeFileSections } from '../knowledge/text.ts'
import { ApiError } from '../http/errors.ts'

export const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** Rules of live standards files: `r` the rule, `s` its standards file, `f` the knowledge file, `ow` who owns it. */
export const FROM_RULES = (tx: OrgTx) => tx.fragment`
  design_standard_rules r
  join design_standards s on s.org_id = r.org_id and s.id = r.standard_id
  join knowledge_files f on f.org_id = s.org_id and f.id = s.file_id and f.project_id is null and f.status <> 'deleted'
  left join memberships rm on rm.org_id = r.org_id and rm.user_id = r.owner_id
  left join memberships sm on sm.org_id = r.org_id and sm.user_id = s.owner_id
  left join users ow on ow.id = case when rm.user_id is null then sm.user_id else rm.user_id end`

export const RULE_COLUMNS = (tx: OrgTx) => tx.fragment`
  r.id as "ruleId", f.name as "standard", r.number, r.text, r.level, ow.id as "ownerId", ow.display_name as "ownerName"`

/** Whether a rule is for the project `p` (its kinds, or every project). */
export const FOR_PROJECT = (tx: OrgTx) => tx.fragment`(r.retired_at is null and (cardinality(r.kinds) = 0 or r.kinds && p.standards_kinds))`

/** The title of the design `d`, with its spec `ds` where it has one: every spec's design is called "Design". */
export const DESIGN_TITLE = (tx: OrgTx) => tx.fragment`left(case when ds.title is null then d.title else ds.title || ': ' || d.title end, 300)`

/** The order of rules on every page: file by file, as the file has them. */
export const RULE_ORDER = (tx: OrgTx) => tx.fragment`f.name, s.id, r.position, r.id`

export interface RuleColumns {
  ruleId: string
  standard: string
  number: string
  text: string
  level: StandardLevel
  ownerId: string | null
  ownerName: string | null
}

export const person = (id: string | null, name: string | null): StandardPerson | null => (id ? { userId: id, displayName: name } : null)

export const ruleRef = (r: RuleColumns): StandardRuleRef => ({ id: r.ruleId, standard: r.standard, number: r.number, text: r.text, level: r.level, owner: person(r.ownerId, r.ownerName) })

export interface StandardsSettingsRow {
  enabled: boolean
  enabledAt: Date | null
  dailyCostUsd: number
  kinds: string[]
  version: number
}

/** The organisation's settings; what a new organisation has when there is no row. */
export async function standardsSettings(tx: OrgTx): Promise<StandardsSettingsRow> {
  const [row] = await tx.named('standards.settings')<StandardsSettingsRow>`
    select enabled, enabled_at as "enabledAt", daily_cost_usd::float8 as "dailyCostUsd", kinds, version from design_standard_settings where org_id = ${tx.orgId}`
  return row ?? { enabled: false, enabledAt: null, dailyCostUsd: 5, kinds: [], version: 0 }
}

/** Changes of one organisation's standards (a file read again, settings, marking) run one at a time. */
export async function lockStandards(tx: OrgTx): Promise<void> {
  await tx.named('standards.lock')`select pg_advisory_xact_lock(hashtextextended(${`design_standards:${tx.orgId}`}, 0))`
}

export interface ReadStandardsResult {
  status: 'reading' | 'ready' | 'unreadable'
  added: number
  changed: number
  retired: number
}

/**
 * A file's text for `parseStandards`. The index keeps a list of rules without blank lines between them as one long
 * paragraph in several pieces; put together again by a line break, no rule ends where a piece did.
 */
async function rulesTextOf(tx: OrgTx, fileId: string): Promise<string> {
  const read = await knowledgeFileSections(tx, fileId)
  return (read?.sections ?? []).flatMap((s) => [...s.headings.map((h) => `${'#'.repeat(Math.min(h.depth, 6))} ${h.text}`), joinLongParagraphs(s.text, '\n')]).join('\n\n')
}

/** Minutes without an edit before a note in the editor is read again: a rule is not read half written. */
export const NOTE_QUIET_MS = 5 * 60_000

interface StoredRule {
  id: string
  number: string
  position: number
  text: string
  level: StandardLevel
  levelSet: boolean
  retired: boolean
}

/**
 * Which stored rule each rule of the file is, in the file's order (undefined for a new one). A rule is its words first:
 * a rule taken out of a numbered list gives every rule behind it another number, and an exception, an owner or a level
 * has to follow the words it was given for. Only then its number: words nobody had before, at a number whose own rule is
 * nowhere else in the file, are that rule with new words. A retired rule comes back by its words alone.
 */
export function matchRules(found: readonly ParsedStandardRule[], stored: readonly StoredRule[]): Array<StoredRule | undefined> {
  const left = new Set(stored)
  const matched = new Map<ParsedStandardRule, StoredRule>()
  const match = (pick: (rule: ParsedStandardRule, position: number) => StoredRule | undefined) => {
    for (const [position, rule] of found.entries()) {
      const known = matched.has(rule) ? undefined : pick(rule, position)
      if (!known) continue
      left.delete(known)
      matched.set(rule, known)
    }
  }
  const byWords = new Map<string, StoredRule[]>()
  // those that count stand before retired ones
  for (const known of [...stored].sort((a, b) => Number(a.retired) - Number(b.retired))) byWords.set(ruleWords(known.text), [...(byWords.get(ruleWords(known.text)) ?? []), known])
  const sameWords = (rule: ParsedStandardRule) => (byWords.get(ruleWords(rule.text)) ?? []).filter((known) => left.has(known))
  match((rule) => sameWords(rule).find((known) => !known.retired && known.number === rule.number))
  // the same words more than once ("Not used."): the nearest place; a retired one only when no other is left
  match((rule, position) => {
    const same = sameWords(rule)
    const away = (known: StoredRule) => (known.number === rule.number ? -1 : Math.abs(known.position - position))
    return same.filter((known) => known.retired === same[0]!.retired).sort((a, b) => away(a) - away(b)).at(0)
  })
  match((rule) => [...left].find((known) => !known.retired && known.number === rule.number))
  return found.map((rule) => matched.get(rule))
}

/**
 * Reads a marked file's rules again (its text as the knowledge index has it) and brings the stored ones in step. A
 * file still being converted stays as it was. The caller holds `lockStandards`.
 */
export async function readStandardsFile(tx: OrgTx, standardId: string, at: Date): Promise<ReadStandardsResult | null> {
  const [file] = await tx.named('standards.read_file')<{ fileId: string; fileStatus: string; version: number; changedAt: string; status: ReadStandardsResult['status'] }>`
    select s.file_id as "fileId", f.status as "fileStatus", f.current_version as version, f.updated_at::text as "changedAt", s.status
    from design_standards s join knowledge_files f on f.org_id = s.org_id and f.id = s.file_id and f.project_id is null and f.status <> 'deleted'
    where s.org_id = ${tx.orgId} and s.id = ${standardId}`
  if (!file) return null
  const none = { added: 0, changed: 0, retired: 0 }
  // while a new version is read, or waits for a decision about its personal data, the rules of the one before it stay
  if (file.fileStatus === 'uploading' || file.fileStatus === 'processing' || file.fileStatus === 'held') return { status: file.status, ...none }
  const text = file.fileStatus === 'ready' ? await rulesTextOf(tx, file.fileId) : ''
  const parsed = text.trim() ? parseStandards(text) : null
  const problems: StandardsFileProblem[] = parsed ? parsed.problems : [{ code: 'no_text' }]
  const status = parsed && parsed.rules.length > 0 ? 'ready' : 'unreadable'
  const saveFile = () => tx.named('standards.read_done')`
    update design_standards set status = ${status}, file_version = ${file.version}, file_changed_at = ${file.changedAt}::text::timestamptz, problems = ${JSON.stringify(problems)}::text::jsonb, read_at = ${at}
    where org_id = ${tx.orgId} and id = ${standardId}`
  if (!parsed || status === 'unreadable') {
    await saveFile()
    return { status, ...none }
  }
  const stored = await tx.named('standards.rules_before')<StoredRule>`
    select id, number, position, text, level, level_set as "levelSet", retired_at is not null as retired from design_standard_rules
    where org_id = ${tx.orgId} and standard_id = ${standardId} for update`
  const matched = matchRules(parsed.rules, stored)
  const out = { ...none }
  const kept = new Set(matched)
  const gone = stored.filter((r) => !r.retired && !kept.has(r))
  // one rule that counts has a number: those that go or get another one give theirs up before anyone takes it
  const moving = parsed.rules.flatMap((rule, i) => (matched[i] && !matched[i].retired && matched[i].number !== rule.number ? [matched[i]] : []))
  if (gone.length + moving.length > 0) {
    await tx.named('standards.rules_retire')`
      update design_standard_rules set retired_at = ${at} where org_id = ${tx.orgId} and id = any(${`{${[...gone, ...moving].map((r) => r.id).join(',')}}`}::text::uuid[])`
    out.retired = gone.length
  }
  for (const [position, rule] of parsed.rules.entries()) {
    const known = matched[position]
    if (!known) {
      await tx.named('standards.rule_insert')`
        insert into design_standard_rules (id, org_id, standard_id, number, position, text, level, changed_at, created_at)
        values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${standardId}, ${rule.number}, ${position}, ${rule.text}, ${rule.level}, ${at}, ${at})`
      out.added++
      continue
    }
    const reworded = !sameRuleText(known.text, rule.text)
    // the words say the level until a person chose one
    const level = known.levelSet ? known.level : rule.level
    if (!reworded && !known.retired && known.number === rule.number && known.text === rule.text && known.position === position && known.level === level) continue
    await tx.named('standards.rule_update')`
      update design_standard_rules
      set number = ${rule.number}, position = ${position}, text = ${rule.text}, level = ${level}, retired_at = null,
          revision = revision + ${reworded ? 1 : 0}, changed_at = ${reworded || known.retired ? at : tx.fragment`changed_at`}
      where org_id = ${tx.orgId} and id = ${known.id}`
    if (reworded) out.changed++
    else if (known.retired) out.added++
  }
  await saveFile()
  return { status, ...out }
}

/** Marked files whose text changed since they were read, a note only once nobody edited it for five minutes. */
export async function changedStandardsFiles(tx: OrgTx, at: Date): Promise<string[]> {
  const rows = await tx.named('standards.files_changed')<{ id: string }>`
    select s.id from design_standards s join knowledge_files f on f.org_id = s.org_id and f.id = s.file_id and f.project_id is null
    where s.org_id = ${tx.orgId} and f.status in ('ready', 'refused', 'failed')
      and (s.read_at is null or f.current_version <> s.file_version or f.updated_at is distinct from s.file_changed_at)
      and (s.read_at is null or f.document_id is null or f.updated_at <= ${new Date(at.getTime() - NOTE_QUIET_MS)})
    order by s.created_at`
  return rows.map((r) => r.id)
}
