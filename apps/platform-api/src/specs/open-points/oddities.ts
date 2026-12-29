/**
 * IMP-7: oddities that somebody relies on (docs/specs/oddities.md).
 *
 * An open point of the kind `oddity` is something the product does that looks wrong and that no rule of a feature says:
 * columns in a strange order, an unusual rounding, a case for one customer number, a misspelled value that leaves the
 * system. Its title says what the product does, its note why it looks wrong, `relied_on_by` who relies on it, and up to ten
 * files, whole or by their lines, say where it is. A rule that looks wrong (RUL-4, behaviour.ts) has the last two as well:
 * who relies on it, and its own lines of code. The page **Oddities** lists both kinds.
 *
 * A person who may edit the project's documents decides it as RUL-4's rules are decided:
 * - **Keep**: the title is the decision. The work item that asks for a test that holds it can be made once (`holdPoint`).
 * - **Fix**: a bug is filed with what is right, and the oddity is done once that bug is resolved.
 * - **Unknown**: the point stays open, with an owner and a date.
 *
 * Who changes the code later is told (impact/oddities.ts, oddity-brief.ts). Nobody searches for who relies on it.
 *
 * The files are read from their host when somebody names them (`readPlaces`, outside of the transaction that writes): a
 * file or lines that are not there refuse the point (422 `source_refused`, `details.places`), a host that does not answer
 * does not.
 *
 * **Not twice** (`oddityThere`): the same title, or the same lines of the same file, whatever became of the point.
 *
 * Kill switch `specs.oddities`, and `specs.open_points` with it.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, openPointKey, openQuestionKey, workItemKey, type OpenPointCodeBody, type OpenPointState, type RequirementSourceProblem } from '@nexgile/platform-client'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { holdOddityItem, type HeldOddity } from '@nexgile/spec-model/hold-behavior'
import { readersOfLess } from '../../drift/differences/repositories.ts'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { PROBLEM_TEXT } from '../requirement-sources.ts'
import { checkCodeSources, codeRepositories, type CodeCheckEnv, type CodeRefusal } from '../rule-evidence/check.ts'
import { storedLines } from '../rule-evidence/rows.ts'
import type { SpecsChangeActor } from '../store.ts'
import { createWorkItem, type WorkItemsContext } from '../work-items/service.ts'
import { bugOfFix, cutBug, plain, placeLine, projectAddress, reliedLines, ruleWithCode, whereLines, type BugText, type DecidedFix, type RuleDecisionBody, type RuleDecisionsEnv } from './behaviour.ts'
import { linesNamed, placeJson, placesOfPoints, testsOfPoints, type OddityPlace } from './oddity-rows.ts'
import { insertEvent, type NewEvent, type OpenPointRow } from './store.ts'

export const ODDITIES_FLAG = 'specs.oddities'
const L = OPEN_POINT_LIMITS

/** What oddities need besides an open point's own (`OpenPointsEnv`). */
export interface OdditiesEnv {
  odditiesEnabled?: (who: { orgId: string; userId?: string }) => boolean
  /** Reads the files that are named; without it (a test) nothing of them is read. */
  code?: CodeCheckEnv
}

export const odditiesOn = (env: Pick<OdditiesEnv, 'odditiesEnabled'>, orgId: string, userId?: string): boolean => env.odditiesEnabled?.({ orgId, ...(userId ? { userId } : {}) }) ?? true

export function requireOddities(env: Pick<OdditiesEnv, 'odditiesEnabled'>, orgId: string, userId?: string): void {
  if (!odditiesOn(env, orgId, userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: ODDITIES_FLAG } })
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

// ── the files ───────────────────────────────────────────────────────────────

/** 422 `source_refused` for the files of an oddity: `details.places` says which, by their place in the list. */
export class PlacesRefused extends ApiError {
  constructor(readonly refused: ReadonlyArray<CodeRefusal & { index: number }>) {
    super('source_refused', PROBLEM_TEXT[refused[0]!.problem], { details: { problem: refused[0]!.problem, places: refused.map((r) => ({ index: r.index, problem: r.problem })) } })
  }
}

/** Of a whole file these say only that it has no lines to show: an oddity can be in a picture or a very long file as well. */
const NO_LINES: readonly RequirementSourceProblem[] = ['no_text', 'file_too_large']

/** The files as they are now, read with the person's rights. The same place twice is one. Asks the host: never inside a transaction that writes. */
export async function readPlaces(env: OdditiesEnv, who: { orgId: string; projectId: string; userId: string; byAgent?: boolean }, named: readonly OpenPointCodeBody[]): Promise<OddityPlace[]> {
  if (named.length === 0) return []
  if (!env.code) throw new Error('oddities: nothing reads the files that were named')
  const wanted = new Map<string, { c: OpenPointCodeBody; index: number }>()
  for (const [index, c] of named.entries()) {
    const place = JSON.stringify([c.repository?.toLowerCase() ?? '', c.path, linesNamed(c)])
    if (!wanted.has(place)) wanted.set(place, { c, index })
  }
  const asked = [...wanted.values()]
  const outcomes = await checkCodeSources(
    env.code,
    who,
    asked.map(({ c }) => {
      const lines = linesNamed(c)
      return { repository: c.repository, path: c.path, lineFrom: lines?.from ?? 1, lineTo: lines?.to ?? 1, quote: lines ? (c.quote ?? null) : null, whole: lines === null }
    }),
  )
  const places: OddityPlace[] = []
  const refused: Array<CodeRefusal & { index: number }> = []
  for (const [i, outcome] of outcomes.entries()) {
    const { c, index } = asked[i]!
    const lines = linesNamed(c)
    if ('code' in outcome) {
      const { repositoryId, repository, path, commit, text } = outcome.code
      places.push({ repositoryId, repository, path, lineFrom: lines?.from ?? null, lineTo: lines?.to ?? null, commit, text: lines && text ? storedLines(text) || null : null })
    } else if (lines === null && NO_LINES.includes(outcome.refused.problem)) {
      const repository = await repositoryNamed(env.code, who, c.repository)
      if (repository) places.push({ repositoryId: repository.id, repository: repository.fullName, path: c.path, lineFrom: null, lineTo: null, commit: null, text: null })
      else refused.push({ index, problem: 'repository_not_connected' })
    } else refused.push({ ...outcome.refused, index })
  }
  if (refused.length > 0) throw new PlacesRefused(refused)
  return places
}

/** The connected repository a name means, as `checkCodeSources` takes it: the project's first one without a name. */
async function repositoryNamed(env: CodeCheckEnv, who: { orgId: string; projectId: string }, name: string | undefined): Promise<{ id: string; fullName: string } | undefined> {
  const connected = await env.db.withOrg(who.orgId, (tx) => codeRepositories(tx, who.projectId), { name: 'specs.oddities.repositories' })
  return name === undefined ? connected[0] : connected.find((r) => r.fullName.toLowerCase() === name.toLowerCase())
}

// ── not twice ───────────────────────────────────────────────────────────────

type PlaceSeen = Pick<OddityPlace, 'repository' | 'path' | 'lineFrom' | 'lineTo' | 'text'>

/** Lines that say the same, however they moved; of lines that nobody read, the numbers count. */
export function isSamePlace(a: PlaceSeen, b: PlaceSeen): boolean {
  // a whole file is in question for more than one reason
  if (a.lineFrom === null || b.lineFrom === null) return false
  if (a.path !== b.path || a.repository.toLowerCase() !== b.repository.toLowerCase()) return false
  const [x, y] = [codeSigns(a.text ?? ''), codeSigns(b.text ?? '')]
  if (x && y) return x.includes(y) || y.includes(x)
  return a.lineFrom <= (b.lineTo ?? b.lineFrom) && b.lineFrom <= (a.lineTo ?? a.lineFrom)
}

/** The project's oddity that says the same or is in the same lines, the newest of several; the project's points are locked by the caller. */
export async function oddityThere(tx: OrgTx, projectId: string, title: string, places: readonly OddityPlace[]): Promise<{ number: number; state: OpenPointState } | null> {
  const rows = await tx.named('specs.oddities.there')<{ id: string; number: number; state: OpenPointState; title: string }>`
    select id, number, state, title from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'oddity' order by number desc`
  if (rows.length === 0) return null
  const key = openQuestionKey(title)
  const near = await tx.named('specs.oddities.near')<{ id: string }>`
    select distinct x.point_id as id from open_point_code x where x.org_id = ${tx.orgId} and x.project_id = ${projectId}
      and x.path = any(array(select v from jsonb_array_elements_text((${{ v: places.map((p) => p.path) }}::jsonb) -> 'v') as v))`
  const theirs = await placesOfPoints(tx, near.map((n) => n.id))
  const found = rows.find((r) => openQuestionKey(r.title) === key || (theirs.get(r.id) ?? []).some((t) => places.some((p) => isSamePlace(p, t))))
  return found ? { number: found.number, state: found.state } : null
}

// ── the decision ────────────────────────────────────────────────────────────

/** Keeps the oddity, or says what is right. The caller has the point's row locked and checked who may, and writes the history's lines. */
export async function decideOddity(tx: OrgTx, env: RuleDecisionsEnv, actor: SpecsChangeActor, point: OpenPointRow, body: RuleDecisionBody, reason: string, now: Date): Promise<NewEvent[]> {
  if (body.rule !== undefined) throw invalid('body.rule', 'belongs to a rule of a feature only')
  const lines: NewEvent[] = []
  let decision = point.title
  let bugId = point.bugId
  if (body.outcome === 'fix') {
    decision = await enforceText(tx, body.right, L.decisionChars)
    if (!/[\p{L}\p{N}]/u.test(decision)) throw invalid('body.right', 'must say what is right')
    if (openQuestionKey(decision) === openQuestionKey(point.title)) throw invalid('body.right', 'says what the product does already')
    lines.push({ event: 'fix', body: decision, reason })
    const fix = { ...point, decision, reason }
    const bug = await bugOfFix(tx, env, actor, fix, () => oddityBugText(tx, fix))
    bugId = bug?.id ?? null
    if (bug?.made) lines.push({ event: 'bug', body: bug.key })
  } else lines.push({ event: 'keep', body: decision, reason })
  await tx.named('specs.oddities.decide')`
    update open_points set state = 'decided', verdict = ${body.outcome}, decision = ${decision}, reason = ${reason}, decided_by = ${actor.userId}, decided_at = ${now}, bug_id = ${bugId}::uuid
    where org_id = ${tx.orgId} and id = ${point.id}`
  return lines
}

/** The bug of an oddity. */
export async function oddityBugText(tx: OrgTx, point: DecidedFix & Pick<OpenPointRow, 'id' | 'title' | 'note' | 'reliedOnBy'>): Promise<BugText> {
  const key = openPointKey(point.number)
  const link = `[${key}](${await projectAddress(tx, point.projectId)}/open-points/${key})`
  const places = ((await placesOfPoints(tx, [point.id])).get(point.id) ?? []).map((p) => placeLine(placeJson(p)))
  return cutBug(`${key} should be: ${point.decision ?? ''}`, [
    `Decided in ${link}: this looks wrong and is to be fixed.`,
    ...reliedLines(point.reliedOnBy, link),
    '',
    '## What the product does today',
    '',
    plain(point.title),
    ...(point.note ? ['', plain(point.note)] : []),
    '',
    ...(await whereLines(tx, point.projectId, places, 'No code is named for it.', link)),
    '## What is right',
    '',
    plain(point.decision ?? ''),
    '',
    '## Why',
    '',
    plain(point.reason ?? ''),
  ])
}

// ── the test ────────────────────────────────────────────────────────────────

/** What a kept point says today and where, for the item that asks for its test. */
async function heldOf(tx: OrgTx, point: OpenPointRow, now: Date): Promise<HeldOddity> {
  const key = openPointKey(point.number)
  if (point.kind === 'oddity') {
    const places = (await placesOfPoints(tx, [point.id])).get(point.id) ?? []
    return { key, what: point.title, reason: point.reason, places: places.map((p) => ({ repository: p.repository, path: p.path, from: p.lineFrom, to: p.lineTo })) }
  }
  const rule = point.ruleId ? await ruleWithCode(tx, point.projectId, point.ruleId, now) : null
  const places = (rule?.evidence ?? []).filter((c) => c.state !== 'gone').slice(0, L.codePlaces)
  return {
    key,
    what: `${rule?.ref ? `${rule.ref}: ` : ''}${rule?.text ?? point.ruleText ?? point.title}`,
    reason: point.reason,
    places: places.map((c) => ({ repository: c.repository, path: (c.now ?? c).path, from: (c.now ?? c).lineFrom, to: (c.now ?? c).lineTo })),
  }
}

/** Makes the work item that asks for the test of a kept point. Null when there is one already; the caller has the point's row locked. */
export async function makeTestItem(tx: OrgTx, items: WorkItemsContext, actor: SpecsChangeActor, point: OpenPointRow, now: Date): Promise<string | null> {
  if (point.state !== 'decided' || point.verdict !== 'keep') throw invalid('params.number', 'only what is kept on purpose is held by a test')
  if ((await testsOfPoints(tx, [point])).size > 0) return null
  // the guests of a project read its work items and no code
  const less = await readersOfLess(tx, point.projectId)
  const text = holdOddityItem({ ...(await heldOf(tx, point, now)), isHidden: less.guests || less.parts })
  const row = await createWorkItem(tx, items, actor, point.projectId, { title: text.title, type: 'test', description: { purpose: text.purpose, acceptance: text.acceptance } })
  const key = workItemKey(row.projectKey, row.number)
  await tx.named('specs.oddities.test_item')`update open_points set test_item_id = ${row.id}::uuid where org_id = ${tx.orgId} and id = ${point.id}`
  await insertEvent(tx, point, { userId: actor.userId, source: actor.source }, { event: 'test', body: key }, now)
  return key
}

