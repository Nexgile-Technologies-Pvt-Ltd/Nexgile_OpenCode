/**
 * RUL-4: a rule that looks wrong, and what becomes of it (docs/specs/open-points.md, A rule that looks wrong).
 *
 * An open point of the kind `behaviour` has a rule of a feature document with its lines of code, which is what the product
 * does today, and one to five sides that say otherwise. A person who may edit the project's documents decides it:
 *
 * - **Keep**: this is how it stays. The rule's words are the decision, its reason stands beside the rule, and the point is
 *   the source of the rule from then on, as every decision is.
 * - **Fix**: the code is wrong. `right` is what the rule is to say. A bug is filed through the bugs' own service with the
 *   rule, its lines of code, what is right and a link back; one that is still open from an earlier decision is told in a
 *   comment instead. Without the right to write bugs, or while they are switched off, the decision stands and the bug can
 *   be filed later (`fileBug`). The document keeps saying what the product does today, and so do its sources: what is
 *   right never becomes the source of today's rule (service.ts, `isStatement`). A rule that says something else than the
 *   code does today (code-today/pages.ts) can be right as it stands: then `right` is its own words.
 * - **Unknown**: nobody can say yet. The point stays open, with an owner and a date.
 *
 * **Not twice** (`ruleThere`): a rule has one point that waits. One that was decided or dismissed is answered as long as
 * the rule's lines of code are as they were (behaviour-rows.ts, `isUnchanged`).
 *
 * What looks wrong and no rule says (IMP-7, `oddity`) is decided in oddities.ts, with the bug from here.
 *
 * Kill switch `specs.rule_decisions`, and `specs.open_points` with it.
 */
import type { OrgTx } from '@nexgile/db'
import { codeTodayWords, FEATURE_RULE_LIMITS, OPEN_POINT_LIMITS, openPointKey, TEST_BUG_LIMITS, TEST_LIMITS, type DecideOpenPointBody, type OpenPointBug, type OpenPointState, type RequirementSourceCode } from '@nexgile/platform-client'
import { isExportedPlace } from '@nexgile/shared/codebase-index/exported-place'
import { rightRule, rightWords } from '../rule-checks/correction.ts'
import { readersOfLess } from '../../drift/differences/repositories.ts'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { addTestBugComment, createTestBug } from '../../testing/bugs.ts'
import { mayOnTests } from '../../testing/authz.ts'
import type { TestsEnv } from '../../testing/service.ts'
import { otherThanRule } from '../code-today/pages.ts'
import { translator } from '../doc-files/words.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { checkableRules, rulesOfNow, wordingKey, type RuleOfNow } from '../rule-certainty.ts'
import type { SpecsChangeActor } from '../store.ts'
import { bugsOf, evidenceKeys, evidenceOf, isAheadOfCode, pointOfRule } from './behaviour-rows.ts'
import { insertEvent, pointDocuments, type NewEvent, type OpenPointRow } from './store.ts'

export const RULE_DECISIONS_FLAG = 'specs.rule_decisions'
const L = OPEN_POINT_LIMITS

/** What the decisions of rules need besides an open point's own (`OpenPointsEnv`). */
export interface RuleDecisionsEnv {
  now: () => number
  ruleDecisionsEnabled?: (who: { orgId: string; userId?: string }) => boolean
  /** Bugs (TST-5): without them no bug is filed. */
  bugs?: { env: () => TestsEnv; enabled: (who: { orgId: string; userId?: string }) => boolean }
}

export const ruleDecisionsOn = (env: Pick<RuleDecisionsEnv, 'ruleDecisionsEnabled'>, orgId: string, userId?: string): boolean => env.ruleDecisionsEnabled?.({ orgId, ...(userId ? { userId } : {}) }) ?? true

export function requireRuleDecisions(env: Pick<RuleDecisionsEnv, 'ruleDecisionsEnabled'>, orgId: string, userId?: string): void {
  if (!ruleDecisionsOn(env, orgId, userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: RULE_DECISIONS_FLAG } })
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
export const ruleConflict = (reason: 'not_in_text' | 'reworded'): ApiError =>
  new ApiError('conflict', reason === 'reworded' ? 'This rule has other words by now. Read them, then decide.' : 'This rule is no longer in the text of its document.', { details: { reason } })
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')
const textArray = (values: readonly string[]) => `{${values.map((v) => `"${v}"`).join(',')}}`

// ── the rule ────────────────────────────────────────────────────────────────

/** A rule in the text of a feature, with the lines of code it rests on now. */
export interface RuleWithCode extends RuleOfNow {
  evidence: RequirementSourceCode[]
  keys: string[]
}

/** The rule as its document has it now. Null when it is not a rule in the text of a live feature of the project. */
export async function ruleWithCode(tx: OrgTx, projectId: string, ruleId: string, at: Date): Promise<RuleWithCode | null> {
  const [of] = await tx.named('specs.open_points.rule_document')<{ documentId: string }>`
    select document_id as "documentId" from feature_rules where org_id = ${tx.orgId} and id = ${ruleId} and project_id = ${projectId}`
  if (!of || !(await syncFeatureRules(tx, of.documentId, at))) return null
  const rule = (await rulesOfNow(tx, [ruleId])).get(ruleId)
  if (!rule || rule.gone) return null
  const evidence = (await evidenceOf(tx, [rule])).get(rule.id) ?? []
  return { ...rule, evidence, keys: evidenceKeys(evidence) }
}

export type RuleNotFound = 'not_a_feature' | 'not_found' | 'repeated'

/** The rule an agent names: by its id (`REQ-BIL-014`), or by its words when it has none. */
export async function namedRule(tx: OrgTx, projectId: string, documentId: string, named: string, at: Date): Promise<{ id: string } | { problem: RuleNotFound }> {
  if (!(await syncFeatureRules(tx, documentId, at))) return { problem: 'not_a_feature' }
  return pickRule(await checkableRules(tx, projectId, [documentId]), named)
}

/** The one rule of a document that an agent's name means. */
export function pickRule<R extends { id: string; ref: string | null; textKey: string }>(rules: readonly R[], named: string): { id: string } | { problem: 'not_found' | 'repeated' } {
  const id = named.trim().replace(/[:.]$/, '').toUpperCase()
  const byId = rules.filter((r) => r.ref?.toUpperCase() === id)
  // the whole line, as the document has it, names the rule too
  const words = new Set([wordingKey(named), ...rules.flatMap((r) => (r.ref && wordingKey(rightWords(named, r.ref)) === r.textKey ? [r.textKey] : []))])
  const found = byId.length > 0 ? byId : rules.filter((r) => words.has(r.textKey))
  if (found.length === 0) return { problem: 'not_found' }
  return found.length > 1 ? { problem: 'repeated' } : { id: found[0]!.id }
}

/** The point there is about the rule, unless its code (or without any, its words) changed since it was settled. */
export async function ruleThere(tx: OrgTx, rule: RuleWithCode): Promise<{ number: number; state: OpenPointState } | null> {
  const point = await pointOfRule(tx, rule, rule.keys)
  if (!point) return null
  const waits = point.state === 'open' || point.state === 'proposed'
  return waits || point.asBefore ? { number: point.number, state: point.state } : null
}

/** What `open_points` keeps of the rule. */
export const ruleColumns = (rule: RuleWithCode) => ({ ruleId: rule.id, ref: rule.ref, text: cut(rule.text, FEATURE_RULE_LIMITS.ruleChars), key: rule.textKey, keys: textArray(rule.keys) })

// ── the decision ────────────────────────────────────────────────────────────

export type RuleDecisionBody = Extract<DecideOpenPointBody, { outcome: 'keep' | 'fix' }>

/** Keeps the rule, or says what it is to be. The caller has the point's row locked and checked who may, and writes the history's lines. */
export async function decideRule(tx: OrgTx, env: RuleDecisionsEnv, actor: SpecsChangeActor, point: OpenPointRow, body: RuleDecisionBody, reason: string, now: Date): Promise<NewEvent[]> {
  const rule = point.ruleId ? await ruleWithCode(tx, point.projectId, point.ruleId, now) : null
  if (!rule) throw ruleConflict('not_in_text')
  if (body.rule === undefined) throw invalid('body.rule', 'must be the words of the rule you read')
  if (wordingKey(body.rule) !== rule.textKey) throw ruleConflict('reworded')
  const lines: NewEvent[] = []
  let decision = cut(rule.text, L.decisionChars)
  let bugId = point.bugId
  if (body.outcome === 'fix') {
    decision = cut(rightRule(await enforceText(tx, body.right, L.decisionChars), rule), L.decisionChars)
    if (!/[\p{L}\p{N}]/u.test(decision)) throw invalid('body.right', 'must say what is right')
    // words that the code does not do today can be right already
    if (wordingKey(decision) === rule.textKey && !isAheadOfCode(rule.evidence) && (await otherThanRule(tx, point.projectId, rule, point.number)).length === 0) throw invalid('body.right', 'says what the rule says already')
    lines.push({ event: 'fix', body: decision, reason })
    const fix = { ...point, decision, reason }
    const bug = await bugOfFix(tx, env, actor, fix, () => bugText(tx, fix, rule))
    bugId = bug?.id ?? null
    if (bug?.made) lines.push({ event: 'bug', body: bug.key })
  } else lines.push({ event: 'keep', body: decision, reason })
  const c = ruleColumns(rule)
  await tx.named('specs.open_points.decide_rule')`
    update open_points set state = 'decided', verdict = ${body.outcome}, decision = ${decision}, reason = ${reason}, decided_by = ${actor.userId}, decided_at = ${now},
      rule_ref = ${c.ref}, rule_text = ${c.text}, rule_key = ${c.key}, evidence_keys = ${c.keys}::text[], bug_id = ${bugId}::uuid, wording_suggestion_id = null
    where org_id = ${tx.orgId} and id = ${point.id}`
  return lines
}

/** The rule and its code as they are when the point is dismissed: until they change, it is not asked again. */
export async function keepRuleOfNow(tx: OrgTx, point: Pick<OpenPointRow, 'id' | 'projectId' | 'ruleId'>, now: Date): Promise<void> {
  const rule = point.ruleId ? await ruleWithCode(tx, point.projectId, point.ruleId, now) : null
  if (!rule) return
  const c = ruleColumns(rule)
  await tx.named('specs.open_points.rule_of_now')`
    update open_points set rule_ref = ${c.ref}, rule_text = ${c.text}, rule_key = ${c.key}, evidence_keys = ${c.keys}::text[] where org_id = ${tx.orgId} and id = ${point.id}`
}

// ── the bug ─────────────────────────────────────────────────────────────────

/** One line of Markdown that shows these words as they are. */
export const plain = (text: string) => text.replace(/\s+/g, ' ').trim().replace(/([\\`*_[\]<>#|~])/g, '\\$1')
const asCode = (text: string) => `\`${text.replace(/`/g, "'")}\``

/** Where a piece of code is, for a person who opens the file: never the lines themselves, for a bug can go to a tracker outside. */
export function placeLine(at: { repository: string; path: string; lineFrom: number | null; lineTo: number | null; commit: string | null; url: string | null }, more: { isGone?: boolean; object?: string | null } = {}): string {
  const lines = at.lineFrom === null ? '' : at.lineTo !== null && at.lineTo > at.lineFrom ? `lines ${at.lineFrom} to ${at.lineTo}` : `line ${at.lineFrom}`
  const inside = more.object ?? lines
  const place = `${asCode(at.path)}${inside && `, ${inside}`}`
  return `- ${at.repository ? `${plain(at.repository)}: ` : ''}${at.url && !/[()\s<>]/.test(at.url) ? `[${place}](${at.url})` : place}${at.commit ? ` (commit ${asCode(at.commit.slice(0, 12))})` : ''}${more.isGone ? ', which a later change took away' : ''}`
}
// of a platform's export the object: the lines are those of its words (DBR-9)
const whereOf = (c: RequirementSourceCode): string => placeLine({ ...(c.now ?? c), repository: c.repository }, { isGone: c.state === 'gone', object: isExportedPlace(c.path, c.routine) ? plain(c.routine ?? '') : null })

export type DecidedFix = Pick<OpenPointRow, 'number' | 'projectId' | 'bugId' | 'decision' | 'reason'>
export interface BugText {
  title: string
  description: string
}

/** The address of the point's project in the web app, for a link in a bug. */
export async function projectAddress(tx: OrgTx, projectId: string): Promise<string> {
  const [at] = await tx.named('specs.open_points.bug_address')<{ slug: string; key: string }>`
    select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  return `/o/${encodeURIComponent(at?.slug ?? '')}/specs/${encodeURIComponent(at?.key ?? '')}`
}

/**
 * The part of a bug that says where it is in the code. A bug is read by everybody who sees the project's bugs: also by its
 * guests (SGN-10), who see no code. While the project has one, the bug leads to the point, which shows members where it is.
 */
export async function whereLines(tx: OrgTx, projectId: string, places: readonly string[], none: string, link: string): Promise<string[]> {
  if (places.length === 0) return [none, '']
  const less = await readersOfLess(tx, projectId)
  return less.guests || less.parts ? [`The place in the code is at ${link}.`, ''] : ['In the code:', '', ...places, '']
}

export const cutBug = (title: string, lines: readonly string[]): BugText => ({ title: cut(title.replace(/\s+/g, ' '), TEST_BUG_LIMITS.titleChars).trim(), description: cut(lines.join('\n'), TEST_BUG_LIMITS.descriptionChars) })

/** What a bug says when somebody relies on how it is today: never who, a bug can go to a tracker outside. `link` leads to the point. */
export const reliedLines = (reliedOnBy: string | null, link: string): string[] => (reliedOnBy ? ['', `**Somebody relies on how it is today.** ${link} says who: tell them before it changes.`] : [])

export async function bugText(tx: OrgTx, point: DecidedFix & Pick<OpenPointRow, 'reliedOnBy'>, rule: RuleWithCode): Promise<BugText> {
  const base = await projectAddress(tx, point.projectId)
  const document = (await pointDocuments(tx, [rule.documentId])).get(rule.documentId)
  const key = openPointKey(point.number)
  const feature = document?.name ? `[${plain(document.title)}](${base}/features/${encodeURIComponent(document.name)})` : plain(document?.title ?? '')
  const link = `[${key}](${base}/open-points/${key})`
  const isAhead = isAheadOfCode(rule.evidence)
  const others = isAhead ? [] : await otherThanRule(tx, point.projectId, rule, point.number)
  const t = translator()
  const parts = [
    // the rule can say already what is right
    `Decided in ${link}: ${point.decision !== null && wordingKey(point.decision) === rule.textKey ? `the code does not do what a rule of the feature ${feature} says` : `a rule of the feature ${feature} is not as it should be`}.`,
    ...reliedLines(point.reliedOnBy, link),
    '',
    ...(isAhead || others.length > 0
      ? ['## Which rule', '', `${rule.ref ? `${rule.ref}: ` : ''}${plain(rule.text)}`, '', ...(isAhead ? ['The rule was given these words after its lines of code were read: nothing shows that the code does what they say.'] : others.map((c) => plain(codeTodayWords(c, t, (at) => at.slice(0, 10))))), '']
      : ['## What the product does today', '', `${rule.ref ? `${rule.ref}: ` : ''}${plain(rule.text)}`, '']),
    ...(await whereLines(tx, point.projectId, rule.evidence.slice(0, L.ruleEvidence).map(whereOf), 'No lines of code are named for this rule.', link)),
    '## What is right',
    '',
    plain(point.decision ?? ''),
    '',
    '## Why',
    '',
    plain(point.reason ?? ''),
  ]
  return cutBug(`${rule.ref ?? 'A rule'} should be: ${point.decision ?? ''}`, parts)
}

/** Whether the person may have a bug filed now. */
export async function mayFileBugs(tx: OrgTx, env: RuleDecisionsEnv, userId: string, projectId: string): Promise<boolean> {
  return env.bugs !== undefined && env.bugs.enabled({ orgId: tx.orgId, userId }) && (await mayOnTests(tx, userId, projectId, 'tests.write'))
}

/** The bug of what is to be fixed: the one that is open already, told of the decision in a comment, or a new one. Null when there can be none now. */
export async function bugOfFix(tx: OrgTx, env: RuleDecisionsEnv, actor: SpecsChangeActor, point: DecidedFix, text: () => Promise<BugText>): Promise<{ id: string; key: string; made: boolean } | null> {
  const there: OpenPointBug | null = point.bugId ? ((await bugsOf(tx, [point.bugId])).get(point.bugId) ?? null) : null
  const open = there !== null && (there.status === 'unresolved' || there.status === 'planned')
  if (!(await mayFileBugs(tx, env, actor.userId, point.projectId))) return open ? { id: there.id, key: there.key, made: false } : null
  const tests = env.bugs!.env()
  if (open) {
    // one mistake of the code that several points are about: the bug of the first has what is said of the others too
    const [of] = await tx.named('specs.open_points.bug_of')<{ ref: string | null }>`select source_ref as ref from test_bugs where org_id = ${tx.orgId} and id = ${there.id}`
    const isOwn = !of?.ref?.startsWith('open-point:') || of.ref === `open-point:${openPointKey(point.number)}`
    const body = !isOwn ? cut(`${openPointKey(point.number)} is about this mistake too.\n\n${(await text()).description}`, TEST_LIMITS.commentChars) : [`${openPointKey(point.number)} was decided again.`, '', `**What is right:** ${plain(point.decision ?? '')}`, '', `**Why:** ${plain(point.reason ?? '')}`].join('\n')
    // a bug that takes no more comments, or a text that no comment may have, is the bug of the decision all the same
    await addTestBugComment(tx, tests, actor, there.id, { body }).catch((err: unknown) => {
      if (!(err instanceof ApiError)) throw err
    })
    return { id: there.id, key: there.key, made: false }
  }
  return fileNewBug(tx, tests, actor, point, await text()).catch((err: unknown) => {
    // the project has as many bugs as it may: found before anything of the bug was written
    if (err instanceof ApiError && err.code === 'limit_reached') return null
    throw err
  })
}

/** Files the bug of a decision, whatever the point had before. */
export async function fileNewBug(tx: OrgTx, tests: TestsEnv, actor: SpecsChangeActor, point: DecidedFix, text: BugText): Promise<{ id: string; key: string; made: true }> {
  const made = await createTestBug(tx, tests, actor, point.projectId, text, { sourceRef: `open-point:${openPointKey(point.number)}`, ownWords: true })
  return { id: made.id, key: `BUG-${made.number}`, made: true }
}

/** Writes the line of a bug that was filed after the decision. */
export async function noteBug(tx: OrgTx, point: Pick<OpenPointRow, 'id' | 'projectId'>, actor: SpecsChangeActor, bug: { id: string; key: string }, now: Date): Promise<void> {
  await tx.named('specs.open_points.bug')`update open_points set bug_id = ${bug.id}::uuid where org_id = ${tx.orgId} and id = ${point.id}`
  await insertEvent(tx, point, { userId: actor.userId, source: actor.source }, { event: 'bug', body: bug.key }, now)
}
