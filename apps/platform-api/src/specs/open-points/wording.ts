/**
 * RUL-4: what follows a rule that is to be fixed (docs/specs/open-points.md, A rule that looks wrong):
 *
 * - **File the bug** (`fileBugOfPoint`) where the decision has none: bugs were switched off then, or it was deleted.
 * - **Suggest the new wording** (`suggestWording`) once the bug is resolved and the rule's lines of code are other ones: the
 *   words that were decided as right, as a suggestion on the rule's own line (`correctRule`) in the name of the person who
 *   asked for it, with the decision as its source. Until then the feature keeps saying what the product does. Nothing is
 *   suggested by itself: a person looks at the code first.
 *
 * IMP-7: an oddity has a bug as well, but no wording: nothing says it. **Hold it with a test** (`holdPoint`) is for what is kept.
 */
import type { OrgTx } from '@nexgile/db'
import { openPointKey, type OpenPointDetail, type SuggestedWording } from '@nexgile/platform-client'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { documentActionsOf } from '../authz.ts'
import { lockProject } from '../project-docs.ts'
import type { SourceReader } from '../requirement-sources.ts'
import { correctRule, rightWords } from '../rule-checks/correction.ts'
import { checkableRules } from '../rule-certainty.ts'
import { touchProject, type SpecsChangeActor } from '../store.ts'
import { createWrittenSuggestion, withdrawSuggestion, type SuggestionsEnv } from '../suggestions.ts'
import type { WorkItemsContext } from '../work-items/service.ts'
import { bugsOf, stageOf } from './behaviour-rows.ts'
import { bugText, fileNewBug, mayFileBugs, noteBug, requireRuleDecisions, ruleConflict, ruleWithCode, type BugText, type RuleWithCode } from './behaviour.ts'
import { makeTestItem, oddityBugText, requireOddities } from './oddities.ts'
import { lockedPoint, nextUpdate, pointDetail, record, requireOpenPoints, rightsOn, statementOf, type OpenPointsEnv } from './service.ts'
import { insertEvent, readPoint, type OpenPointRow } from './store.ts'

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const notAFix = () => invalid('params.number', 'the point is not a rule that is to be fixed')

const TOO_EARLY = {
  bug_open: 'The bug of this rule is not resolved yet.',
  code_unchanged: 'The lines of code of this rule are as they were.',
  overlap: 'Another suggestion changes these words already.',
} as const
const tooEarly = (reason: keyof typeof TOO_EARLY) => new ApiError('conflict', TOO_EARLY[reason], { details: { reason } })

export async function fileBugOfPoint(tx: OrgTx, env: OpenPointsEnv, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, seen: string): Promise<OpenPointDetail> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  if (!(await rightsOn(tx, reader, projectId)).edit) throw new ApiError('forbidden')
  const point = await lockedPoint(tx, reader, projectId, number, seen)
  if (point.kind === 'oddity') requireOddities(env, tx.orgId, reader.userId)
  else requireRuleDecisions(env, tx.orgId, reader.userId)
  if (point.state !== 'decided' || point.verdict !== 'fix') throw notAFix()
  // there already: somebody else pressed first
  if (point.bugId && (await bugsOf(tx, [point.bugId])).size > 0) return pointDetail(tx, reader, point)
  if (!env.bugs?.enabled({ orgId: tx.orgId, userId: reader.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.tests' } })
  if (!(await mayFileBugs(tx, env, reader.userId, projectId))) throw new ApiError('forbidden')
  const now = new Date(env.now())
  await noteBug(tx, point, actor, await fileNewBug(tx, env.bugs.env(), actor, point, await textOfBug(tx, point, now)), now)
  await touch(tx, env, actor, point, 'bug', now)
  return pointDetail(tx, reader, (await readPoint(tx, projectId, number))!)
}

async function textOfBug(tx: OrgTx, point: OpenPointRow, now: Date): Promise<BugText> {
  if (point.kind === 'oddity') return oddityBugText(tx, point)
  const rule = point.ruleId ? await ruleWithCode(tx, point.projectId, point.ruleId, now) : null
  if (!rule) throw ruleConflict('not_in_text')
  return bugText(tx, point, rule)
}

/**
 * IMP-7: makes the work item that asks for a test of what is kept, once: a second press, and a rule that IMP-2 holds
 * already, make none. The route checked that the person may write work items.
 */
export async function holdPoint(tx: OrgTx, env: OpenPointsEnv, items: WorkItemsContext, reader: SourceReader, actor: SpecsChangeActor, projectId: string, number: number, seen: string): Promise<OpenPointDetail> {
  requireOpenPoints(env, tx.orgId, reader.userId)
  requireOddities(env, tx.orgId, reader.userId)
  await rightsOn(tx, reader, projectId)
  // the item takes its number from the project, which is held before the point's page (`holdPages`)
  await lockProject(tx, projectId)
  const point = await lockedPoint(tx, reader, projectId, number, seen)
  const now = new Date(env.now())
  if ((await makeTestItem(tx, items, actor, point, now)) === null) return pointDetail(tx, reader, point)
  await touch(tx, env, actor, point, 'test', now)
  return pointDetail(tx, reader, (await readPoint(tx, projectId, number))!)
}

async function touch(tx: OrgTx, env: OpenPointsEnv, actor: SpecsChangeActor, point: OpenPointRow, field: 'bug' | 'wording' | 'test', now: Date): Promise<void> {
  await tx.named('specs.open_points.touch')`update open_points set ${nextUpdate(tx, now)} where org_id = ${tx.orgId} and id = ${point.id}`
  await record(tx, env, actor, point, { verb: 'specs.open_point.updated', data: { fields: [field] } })
  await touchProject(tx, point.projectId, now)
}

interface Ready {
  point: OpenPointRow
  rule: RuleWithCode
  nth: number
  /** The suggestion that waits already. */
  there: string | null
}

/** The point and its rule, once the words may be suggested. 409 `conflict` with the reason until then. */
async function readyForWords(tx: OrgTx, principal: Principal, projectId: string, number: number, now: Date): Promise<Ready> {
  const point = await readPoint(tx, projectId, number)
  if (!point) throw new ApiError('not_found')
  if (point.state !== 'decided' || point.verdict !== 'fix') throw notAFix()
  const rule = point.ruleId ? await ruleWithCode(tx, projectId, point.ruleId, now) : null
  if (!rule) throw ruleConflict('not_in_text')
  const access = await documentActionsOf(tx, principal, rule.documentId)
  if (!access?.actions.has('specs.document.suggest')) throw new ApiError('forbidden')
  const bug = point.bugId ? ((await bugsOf(tx, [point.bugId])).get(point.bugId) ?? null) : null
  const stage = stageOf(point, rule, rule.keys, bug)
  if (stage === 'done') throw ruleConflict('reworded')
  if (stage === 'code') throw tooEarly('code_unchanged')
  if (stage !== 'wording' && stage !== 'suggested') throw tooEarly('bug_open')
  const same = (await checkableRules(tx, projectId, [rule.documentId])).filter((r) => r.ref === rule.ref && r.textKey === rule.textKey)
  return { point, rule, nth: Math.max(0, same.findIndex((r) => r.id === rule.id)), there: stage === 'suggested' ? point.wordingSuggestionId : null }
}

export async function suggestWording(env: OpenPointsEnv, suggestions: SuggestionsEnv, principal: Principal, reader: SourceReader, actor: SpecsChangeActor, orgId: string, projectId: string, number: number): Promise<SuggestedWording> {
  requireOpenPoints(env, orgId, reader.userId)
  requireRuleDecisions(env, orgId, reader.userId)
  const run = { userId: actor.userId, name: 'specs.open_points.wording' }
  const ready = await env.db.withOrg(orgId, async (tx) => {
    await rightsOn(tx, reader, projectId)
    return readyForWords(tx, principal, projectId, number, new Date(env.now()))
  }, run)
  const { point, rule, nth } = ready
  const answer = (suggestionId: string) =>
    env.db.withOrg(orgId, async (tx) => ({ point: await pointDetail(tx, reader, (await readPoint(tx, projectId, number))!), suggestionId, documentId: rule.documentId }), run)
  if (ready.there) return answer(ready.there)

  const right = rightWords(point.decision ?? '', rule.ref)
  const made = await createWrittenSuggestion(suggestions, actor, orgId, rule.documentId, {
    write: correctRule({ ref: rule.ref, key: rule.textKey, nth }, right),
    note: `${openPointKey(point.number)}`,
    ...(rule.ref ? { sources: { items: [{ anchor: rule.ref, checked: { ...statementOf(point), refId: point.id } }], strict: false } } : {}),
  })
  if ('skipped' in made) throw tooEarly('overlap')
  const suggestionId = made.row.id
  const kept = await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = await lockedPoint(tx, reader, projectId, number)
      // opened again, or suggested in another tab, meanwhile
      if (now.verdict !== 'fix') return null
      if (now.wordingStatus === 'pending') return now.wordingSuggestionId
      await tx.named('specs.open_points.wording')`update open_points set wording_suggestion_id = ${suggestionId}::uuid where org_id = ${tx.orgId} and id = ${now.id}`
      const at = new Date(env.now())
      await insertEvent(tx, now, { userId: actor.userId, source: actor.source }, { event: 'wording', body: right }, at)
      await touch(tx, env, actor, now, 'wording', at)
      return suggestionId
    },
    run,
  )
  if (kept !== suggestionId) await withdrawSuggestion(suggestions, actor, orgId, suggestionId).catch((err: unknown) => {
    if (!(err instanceof ApiError)) throw err
  })
  if (kept === null) throw notAFix()
  return answer(kept)
}
