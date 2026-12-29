/**
 * QAL-2: `codeToday` (read.ts) for the pages where a rule stands apart from its document: an open point about it, what an old handbook says
 * otherwise, and the tab Rules, where such a point is made (docs/specs/open-points.md, docs/specs/old-specs.md). They called the rule "what the
 * product does today" and "in the code" while the lines of code beside it said another number.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_TODAY_LIMITS as L, isOtherToday, type CodeToday, type OldSpecDifference, type OpenPoint } from '@nexgile/platform-client'
import { readersOfLess } from '../../drift/differences/repositories.ts'
import { actionsOf } from '../../drift/differences/rights.ts'
import { orgGitSettings } from '../../modules/git/git-settings.ts'
import { cutText } from '../cut-text.ts'
import { rulesOfNow } from '../rule-certainty.ts'
import { codeToday, placeKey, type CodeTodayReader } from './read.ts'

const cut = (text: string | null): string | null => (text === null ? null : cutText(text, L.textChars / 2))
const answered = (c: CodeToday): CodeToday => ({ ...c, does: cut(c.does), right: cut(c.right), differences: c.differences.slice(0, L.differences), work: c.work.slice(0, L.work) })

/** Where the organisation shows code only to who may open its repository, only the page of a difference says what it comes to: that one asks the Git host. */
const readableIn = async (tx: OrgTx): Promise<ReadonlySet<string> | null> => ((await orgGitSettings(tx)).agentReadsPersonAccess ? new Set() : null)

/**
 * By `placeKey`, for one reader. What the code comes to is not for somebody with a role on a part of the project only, nor for its guest: a
 * repository belongs to no part.
 */
export async function todayFor(tx: OrgTx, userId: string, projectId: string, documentIds: readonly string[], only: Pick<CodeTodayReader, 'onlyDecided'> = {}): Promise<Map<string, CodeToday[]>> {
  if (documentIds.length === 0) return new Map()
  const { isForParts, isGuest } = await actionsOf(tx, { userId, source: 'person' }, projectId)
  const readable = isForParts || isGuest ? new Set<string>() : await readableIn(tx)
  const today = await codeToday(tx, projectId, [...new Set(documentIds)], { readable, decisions: true, ...only })
  return new Map([...today].map(([key, known]) => [key, known.slice(0, L.reasons).map(answered)]))
}

/** What the code does today where these rules say something else, by the rule's id. */
export async function todayOfRules(tx: OrgTx, userId: string, projectId: string, ruleIds: readonly string[]): Promise<Map<string, CodeToday[]>> {
  const rules = [...(await rulesOfNow(tx, ruleIds)).values()].flatMap((r) => (r.anchor === null ? [] : [{ id: r.id, key: placeKey(r.documentId, r.anchor), documentId: r.documentId }]))
  const today = await todayFor(tx, userId, projectId, rules.map((r) => r.documentId))
  return new Map(rules.flatMap(({ id, key }) => {
    const known = (today.get(key) ?? []).filter(isOtherToday)
    return known.length === 0 ? [] : [[id, known] as const]
  }))
}

/** Writes it to the rules of these points. */
export async function sayTodayOfPoints(tx: OrgTx, userId: string, projectId: string, of: Iterable<Pick<OpenPoint, 'rule'>>): Promise<void> {
  const rules = [...of].flatMap(({ rule }) => (rule && rule.now !== null && rule.document !== null && rule.ref !== null ? [{ rule, documentId: rule.document.id, ref: rule.ref }] : []))
  const today = await todayFor(tx, userId, projectId, rules.map((r) => r.documentId))
  for (const { rule, documentId, ref } of rules) {
    const known = today.get(placeKey(documentId, ref))
    if (known) rule.codeToday = known
  }
}

/** Writes it to the side of today of these differences of old files, where that is a rule in the words that were compared. */
export async function sayTodayOfOldSpecs(tx: OrgTx, userId: string, projectId: string, differences: readonly OldSpecDifference[]): Promise<void> {
  const mine = differences.flatMap(({ today }) => (today.side === 'rule' && today.ruleId !== null && !today.changed ? [{ today, ruleId: today.ruleId }] : []))
  const rules = await rulesOfNow(tx, mine.map((m) => m.ruleId))
  const today = await todayFor(tx, userId, projectId, [...rules.values()].map((r) => r.documentId))
  for (const m of mine) {
    const rule = rules.get(m.ruleId)
    const known = rule?.anchor == null ? [] : (today.get(placeKey(rule.documentId, rule.anchor)) ?? []).filter(isOtherToday)
    if (known.length > 0) m.today.codeToday = known
  }
}

/**
 * Why the rule of a point is not what the code does today, whoever reads it; without what was decided at the point itself. What the code comes to
 * is left out while the project has a guest, or somebody with a role on a part of it.
 */
export async function otherThanRule(tx: OrgTx, projectId: string, rule: { documentId: string; ref: string | null }, point: number): Promise<CodeToday[]> {
  if (rule.ref === null) return []
  const less = await readersOfLess(tx, projectId)
  const known = (await codeToday(tx, projectId, [rule.documentId], { readable: less.guests || less.parts ? new Set() : await readableIn(tx), decisions: true })).get(placeKey(rule.documentId, rule.ref)) ?? []
  return known.filter((c) => isOtherToday(c) && !(c.openPoint === point && c.differences.length === 0))
}
