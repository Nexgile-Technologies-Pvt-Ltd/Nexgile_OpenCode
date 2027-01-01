/**
 * RUL-3: rules sent to the people who know them, and their answers (docs/specs/rule-checks.md).
 *
 * - **Sending** (`sendRules`, who may edit the project's documents): the rules of features, by how far they can be relied
 *   on, or single ones, to people who may suggest there. A rule that is confirmed is left out. The same rule and person
 *   again adds nothing (store.ts `ask`).
 * - **Answering** (`answerCheck`): only the person who was asked, while they may suggest in the document, and only about
 *   the words the rule has now (409 `conflict`). "Not right" with what is right is a suggestion in their name through the
 *   normal service (`createWrittenSuggestion`, its limits and events), made before the answer is kept, so an answer that
 *   is kept never misses it; a changed answer takes the suggestion back that still waits. An answer that is given twice is
 *   the same answer.
 * - **The code is wrong too** (RUL-4, code-wrong.ts): the document says what the product does today, so it gets no
 *   suggestion; a point about the rule has what is right, for the sender to decide.
 * - **What the agent proposes for a confirmed rule** (RUL-7, `check.proposal`): "right" keeps the old words and rejects the
 *   agent's suggestion where the person may decide it; "wrong" with the proposed words stands behind that suggestion instead
 *   of making one; "wrong" without any says that the rule is gone.
 * - **Passing on**: "Not my area" with who knows, or the sender for somebody who left (`passOn`).
 * - **A correction that is the document's text** (`followCorrections`, after each new revision): it confirms the new
 *   words in the expert's name, once. Where two people have to confirm, who had said right of the old words is asked again.
 *
 * Events: `specs.rule_check.sent`, `.answered`, `.passed_on`, `.taken_back`: ids, codes and counts, never a rule's words.
 * Kill switches: `specs.rule_checks` and `specs.rule_certainty`.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { RULE_CHECK_LIMITS, type AnsweredRuleCheck, type AnswerRuleCheckBody, type PassedOnRuleChecks, type PassOnRuleChecksBody, type SendRuleChecksBody, type SentRuleChecks } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Principal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { documentActionsOf, findLiveProject, projectPeople, type ProjectPerson, type SpecsProjectRef } from '../authz.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from '../collab/materialize.ts'
import { syncFeatureRules, syncProjectRules } from '../feature-rules.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import type { OpenPointsEnv } from '../open-points/service.ts'
import { checkableRules, RULE_CERTAINTY_FLAG, wordingKey, type CheckableRule } from '../rule-certainty.ts'
import type { SpecsChangeActor } from '../store.ts'
import { createWrittenSuggestion, decideSuggestion, getSuggestion, suggestionsEnv, withdrawSuggestion, type SuggestionsEnv } from '../suggestions.ts'
import { correctRule, rightRule } from './correction.ts'
import { notifySent } from './notify.ts'
import { queueCounts, viewChecks } from './read.ts'
import { raiseCodeWrong, raisesPoints, takeCodeWrongBack } from './code-wrong.ts'
import { openDisagreement, settleRule } from './settle.ts'
import { ask, checksById, checksOfRules, handOn, lockChecks, lockRule, lockSending, mayAnswer, propose, release, setNeeded, waitingCounts, writeAnswer, type Asked, type CheckRow, type NewAnswer } from './store.ts'

export const RULE_CHECKS_FLAG = 'specs.rule_checks'
const L = RULE_CHECK_LIMITS
/** What pages that show checks hear of in the project's events, as they do of an answer. */
const CHANGED = 'rule_check.changed'

export interface RuleChecksEnv {
  db: Db
  now: () => number
  events: SpecsEventContext
  notifier: SpecsNotifier
  logger: Pick<Logger, 'warn'>
  suggestions: SuggestionsEnv
  openPoints: OpenPointsEnv
  flagEnabled: (who: { orgId: string; userId?: string }) => boolean
}

/** A check ends in a rule that is confirmed: nothing without the states of the rules (RUL-2). */
export const ruleChecksOn = (deps: Pick<AppDeps, 'flags'>, who: { orgId: string; userId?: string }): boolean => deps.flags.isEnabled(RULE_CHECKS_FLAG, who) && deps.flags.isEnabled(RULE_CERTAINTY_FLAG, who)

export function ruleChecksEnv(deps: AppDeps): RuleChecksEnv {
  const suggestions = suggestionsEnv(deps)
  return {
    db: deps.db,
    now: deps.now,
    events: suggestions.events,
    notifier: createSpecsNotifier(deps.notifier),
    logger: deps.logger,
    suggestions,
    openPoints: openPointsEnv(deps),
    flagEnabled: (who) => ruleChecksOn(deps, who),
  }
}

export function requireRuleChecks(env: Pick<RuleChecksEnv, 'flagEnabled'>, orgId: string, userId: string): void {
  if (!env.flagEnabled({ orgId, userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: RULE_CHECKS_FLAG } })
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const conflict = (reason: 'not_in_text' | 'reworded') =>
  new ApiError('conflict', reason === 'reworded' ? 'This rule has other words by now. Read them, then answer.' : 'This rule is no longer in the text.', { details: { reason } })

export async function projectOf(tx: OrgTx, projectId: string): Promise<SpecsProjectRef> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  return project
}

// ── sending ─────────────────────────────────────────────────────────────────

/** 422 `limit_reached` when somebody would have more waiting rules than one person may; the caller holds `lockSending`. */
async function requireRoom(tx: OrgTx, people: ReadonlyMap<string, ProjectPerson>, adds: ReadonlyMap<string, number>): Promise<void> {
  const waiting = await waitingCounts(tx, [...adds.keys()])
  const over = [...adds].flatMap(([id, n]) => ((waiting.get(id) ?? 0) > L.waitingPerPerson && n > 0 ? [{ id, name: people.get(id)?.name ?? null, waiting: (waiting.get(id) ?? 0) - n }] : []))
  if (over.length === 0) return
  throw new ApiError('limit_reached', `At most ${L.waitingPerPerson} rules wait for one person. Send fewer, or to more people.`, { details: { limit: 'rule_checks_waiting', max: L.waitingPerPerson, people: over.slice(0, 20) } })
}

const countBy = <T>(rows: readonly T[], of: (row: T) => string): Map<string, number> => {
  const out = new Map<string, number>()
  for (const r of rows) out.set(of(r), (out.get(of(r)) ?? 0) + 1)
  return out
}

/** Sends rules of the project's features to people. */
export async function sendRules(tx: OrgTx, env: RuleChecksEnv, actor: SpecsChangeActor, projectId: string, body: z.output<typeof SendRuleChecksBody>): Promise<SentRuleChecks> {
  const now = new Date(env.now())
  const project = await projectOf(tx, projectId)
  // before the rules are read: whoever passes one on takes the locks in this order too
  await lockSending(tx)
  const people = await projectPeople(tx, project)
  for (const [i, area] of body.areas.entries()) {
    for (const [j, id] of area.personIds.entries()) if (!mayAnswer(people.get(id))) throw invalid(`body.areas.${i}.personIds.${j}`, 'must be a person who may suggest in this project')
  }
  await syncProjectRules(tx, projectId, now)
  const rules = await checkableRules(tx, projectId, body.areas.map((a) => a.documentId))
  const byDocument = new Map<string, CheckableRule[]>()
  for (const r of rules) byDocument.set(r.documentId, [...(byDocument.get(r.documentId) ?? []), r])
  const live = new Set((await tx.named('specs.rule_checks.features')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null`).map((d) => d.id))

  const states = new Set<string>(body.states)
  const asked: Asked[] = []
  const chosen = new Set<string>()
  for (const [i, area] of body.areas.entries()) {
    if (!live.has(area.documentId)) throw invalid(`body.areas.${i}.documentId`, 'must be a feature of this project')
    const here = byDocument.get(area.documentId) ?? []
    const named = area.ruleIds ? new Set(area.ruleIds) : null
    if (named) for (const [j, id] of area.ruleIds!.entries()) if (!here.some((r) => r.id === id)) throw invalid(`body.areas.${i}.ruleIds.${j}`, 'must be a rule in the text of this feature')
    for (const rule of here) {
      if (rule.state === 'confirmed' || (named ? !named.has(rule.id) : !states.has(rule.state))) continue
      chosen.add(rule.id)
      for (const personId of new Set(area.personIds)) asked.push({ ruleId: rule.id, personId, needed: body.needed, evidenceKey: rule.evidenceKey })
    }
  }
  if (chosen.size > L.rulesPerSend) throw new ApiError('limit_reached', `At most ${L.rulesPerSend} rules can be sent at once. Send fewer areas.`, { details: { limit: 'rule_checks_send', max: L.rulesPerSend, count: chosen.size } })
  if (asked.length === 0) return { rules: 0, sent: 0, there: 0, people: [] }

  const written = await ask(tx, asked, { sentBy: actor.userId }, now)
  if (body.needed > 1) await setNeeded(tx, [...chosen], body.needed, now)
  const byPerson = countBy(written, (w) => w.personId)
  await requireRoom(tx, people, byPerson)
  const rulesSent = new Set(written.map((w) => w.ruleId)).size
  if (written.length > 0) {
    await recordSpecsEvent(tx, env.events, {
      projectId,
      verb: 'specs.rule_check.sent',
      objectType: 'spec_project',
      objectId: projectId,
      eventType: CHANGED,
      data: { project_id: projectId, rules: rulesSent, checks: written.length, people: byPerson.size },
      ...eventActor(actor),
      meta: actor.meta,
    })
    await notifySent(tx, env, projectId, actor.userId, byPerson, now)
  }
  const sentTo = [...new Set(asked.map((a) => a.personId))]
  return { rules: rulesSent, sent: written.length, there: asked.length - written.length, people: sentTo.map((id) => ({ id, sent: byPerson.get(id) ?? 0 })) }
}

/** What waits for somebody waits for another person from now on, or for nobody. */
export async function passOn(tx: OrgTx, env: RuleChecksEnv, actor: SpecsChangeActor, projectId: string, body: PassOnRuleChecksBody): Promise<PassedOnRuleChecks> {
  const now = new Date(env.now())
  const project = await projectOf(tx, projectId)
  await lockSending(tx)
  const people = await projectPeople(tx, project)
  if (body.to !== null && !mayAnswer(people.get(body.to))) throw invalid('body.to', 'must be a person who may suggest in this project')
  await syncProjectRules(tx, projectId, now)
  const which = { from: body.from, documentId: body.documentId ?? null }
  const event = (verb: 'specs.rule_check.passed_on' | 'specs.rule_check.taken_back', rules: number) =>
    recordSpecsEvent(tx, env.events, { projectId, verb, objectType: 'spec_project', objectId: projectId, eventType: CHANGED, data: { project_id: projectId, rules }, ...eventActor(actor), meta: actor.meta })
  if (body.to === null) {
    const taken = await release(tx, projectId, which, now)
    if (taken.length > 0) await event('specs.rule_check.taken_back', taken.length)
    return { moved: taken.length, there: 0 }
  }
  const { rules, written } = await handOn(tx, projectId, which, body.to, actor.userId, now)
  if (rules === 0) return { moved: 0, there: 0 }
  const byPerson = new Map([[body.to, written]])
  await requireRoom(tx, people, byPerson)
  await event('specs.rule_check.passed_on', rules)
  await notifySent(tx, env, projectId, actor.userId, byPerson, now)
  return { moved: written, there: rules - written }
}

// ── answering ───────────────────────────────────────────────────────────────

type Answer = z.output<typeof AnswerRuleCheckBody>

/** The same id for the same correction as an answer of the same turn, so that a request that is repeated writes one suggestion. */
function suggestionIdOf(check: CheckRow, rule: Pick<CheckableRule, 'textKey'>, rightKey: string): string {
  const hex = new Bun.CryptoHasher('sha256').update(`rule-check\n${check.id}\n${check.answeredAt?.getTime() ?? 'waiting'}\n${rule.textKey}\n${rightKey}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

const STATE_OF = { right: 'confirmed', unknown: 'unknown', not_mine: 'not_mine' } as const

interface Seen {
  check: CheckRow
  rule: CheckableRule
  /** Which of the rules with the same id and words it is. */
  nth: number
}

/** Whose answer a person gives: their own; with `isOutside` that of somebody without an account, for whom they vouch. */
const answersFor = (check: Pick<CheckRow, 'expertId' | 'broughtBy'>, userId: string, isOutside: boolean): boolean => (isOutside ? check.broughtBy : check.expertId) === userId

/** The person's check with its rule as it is now. 404 for another person's. */
async function seenCheck(tx: OrgTx, projectId: string, checkId: string, userId: string, isOutside: boolean, now: Date): Promise<Seen> {
  const check = (await checksById(tx, [checkId])).get(checkId)
  if (!check || !answersFor(check, userId, isOutside)) throw new ApiError('not_found')
  if (!(await syncFeatureRules(tx, check.documentId, now))) throw conflict('not_in_text')
  const rules = await checkableRules(tx, projectId, [check.documentId])
  const rule = rules.find((r) => r.id === check.ruleId)
  if (!rule) {
    // another project's check, or a rule whose line is gone
    const [there] = await tx.named('specs.rule_checks.in_project')<{ one: number }>`select 1 as one from rule_checks where org_id = ${tx.orgId} and id = ${checkId} and project_id = ${projectId}`
    throw there ? conflict('not_in_text') : new ApiError('not_found')
  }
  return { check, rule, nth: rules.filter((r) => r.ref === rule.ref && r.textKey === rule.textKey && r.position < rule.position).length }
}

/** The expert without an account whose check this is (EAS-6). */
const outsideOf = (c: Pick<CheckRow, 'expertKey' | 'expertName'>) => (c.expertKey === null ? undefined : { key: c.expertKey, name: c.expertName! })

/** Whether the check says this already, about these words. */
const isSame = (check: CheckRow, rule: Pick<CheckableRule, 'textKey'>, a: Pick<NewAnswer, 'state' | 'rightKey' | 'codeWrong'>): boolean =>
  check.state === a.state && (check.wordingKey === rule.textKey || a.state === 'unknown' || a.state === 'not_mine') && check.rightKey === a.rightKey && check.codeWrong === a.codeWrong

/** `source`: the answer is that of somebody without an account (EAS-6), who gave it there: "Kim says so in verdicts.xlsx, row 12." */
export async function answerCheck(env: RuleChecksEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, projectId: string, checkId: string, body: Answer, source?: string): Promise<AnsweredRuleCheck> {
  const isOutside = source !== undefined
  const run = { userId: actor.userId }
  const now = () => new Date(env.now())
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const project = await projectOf(tx, projectId)
      const seen = await seenCheck(tx, projectId, checkId, actor.userId, isOutside, now())
      const access = await documentActionsOf(tx, principal, seen.check.documentId)
      if (!access) throw new ApiError('not_found')
      if (!access.actions.has('specs.document.suggest')) throw new ApiError('forbidden')
      if ('text' in body && wordingKey(body.text) !== seen.rule.textKey) throw conflict('reworded')
      let passTo: ProjectPerson | null = null
      if (body.answer === 'not_mine' && body.passTo) {
        const person = (await projectPeople(tx, project)).get(body.passTo)
        if (body.passTo === actor.userId || !mayAnswer(person)) throw invalid('body.passTo', 'must be another person who may suggest in this project')
        passTo = person
      }
      return { ...seen, passTo, mayDecide: access.actions.has('specs.suggestion.decide') }
    },
    { ...run, name: 'specs.rule_checks.answer_read' },
  )
  const { check, rule } = read
  const { proposal } = check
  const right = body.answer === 'wrong' && body.right ? rightRule(body.right, rule) : null
  const rightKey = right ? wordingKey(right) : null
  if (rightKey !== null && rightKey === rule.textKey) throw invalid('body.right', 'says what the rule says already')
  const answer: NewAnswer = {
    state: body.answer === 'wrong' ? (right ? 'corrected' : 'rejected') : STATE_OF[body.answer],
    wording: rule.text,
    wordingKey: rule.textKey,
    evidenceKey: rule.evidenceKey,
    rightText: right,
    rightKey,
    codeWrong: body.answer === 'wrong' ? (body.codeWrong ?? null) : null,
    suggestionId: null,
  }
  const same = !proposal && isSame(check, rule, answer)
  // RUL-4: what is right is not what the product does today, so the document stays as it is
  const raises = right !== null && answer.codeWrong === true && raisesPoints(env.openPoints, orgId, actor.userId)
  let notSuggested: AnsweredRuleCheck['notSuggested'] = raises ? 'code_wrong' : null
  // the correction's suggestion comes first: an answer that is kept has it
  const proposed = !raises && rightKey !== null && proposal?.text && wordingKey(proposal.text) === rightKey ? proposal.suggestionId : null
  const keeps = proposed ?? (!raises && check.state === 'corrected' && check.rightKey === rightKey && check.wordingKey === rule.textKey ? check.suggestionId : null)
  if (check.suggestionId && check.suggestionId !== keeps && check.suggestionStatus === 'pending') await takeSuggestionBack(env, actor, orgId, check.suggestionId, isOutside)
  let madeNow: string | null = null
  if (right && rightKey && !raises) {
    if (keeps) answer.suggestionId = keeps
    else {
      const made = await suggest(env, actor, orgId, read, right, rightKey, source)
      if ('id' in made) madeNow = answer.suggestionId = made.id
      else notSuggested = made.because
    }
  }

  try {
    if (!same || (answer.suggestionId !== null && check.suggestionId !== answer.suggestionId) || read.passTo) {
      await env.db.withOrg(
        orgId,
        async (tx) => {
          const at = now()
          const project = await projectOf(tx, projectId)
          if (read.passTo) await lockSending(tx)
          await tx.named('specs.rule_checks.lock_document')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${check.documentId} for no key update`
          const locked = await lockRule(tx, check.ruleId)
          if (!locked || locked.gone) throw conflict('not_in_text')
          if ('text' in body && locked.textKey !== rule.textKey) throw conflict('reworded')
          const mine = (await lockChecks(tx, check.ruleId)).find((c) => c.id === check.id)
          if (!mine || !answersFor(mine, actor.userId, isOutside)) throw new ApiError('not_found')
          // the same answer from another tab meanwhile
          if (mine.proposal || !isSame(mine, rule, answer)) {
            await writeAnswer(tx, { id: check.id, projectId }, actor.userId, answer, at)
            await recordSpecsEvent(tx, env.events, {
              projectId,
              verb: 'specs.rule_check.answered',
              objectType: 'rule_check',
              objectId: check.id,
              documentId: check.documentId,
              data: { project_id: projectId, document_id: check.documentId, answer: body.answer, corrected: right !== null, again: mine.state !== 'waiting' },
              ...eventActor(actor),
              meta: actor.meta,
            })
          } else if (answer.suggestionId && mine.suggestionId !== answer.suggestionId) {
            await tx.named('specs.rule_checks.suggestion')`update rule_checks set suggestion_id = ${answer.suggestionId}::uuid, updated_at = ${at} where org_id = ${tx.orgId} and id = ${check.id}`
          }
          await settleRule(tx, env.events, locked, { personId: actor.userId, expert: outsideOf(mine), actor }, at)
          if (read.passTo) {
            const asked = await ask(tx, [{ ruleId: check.ruleId, personId: read.passTo.id, needed: mine.needed, evidenceKey: rule.evidenceKey }], { sentBy: check.sentBy ?? actor.userId, passedBy: actor.userId }, at)
            const more = mine.proposal ? await propose(tx, [{ ruleId: check.ruleId, personId: read.passTo.id, ...mine.proposal }], check.sentBy, at) : []
            const written = asked.length > 0 ? asked : more
            const byPerson = countBy(written, (w) => w.personId)
            await requireRoom(tx, new Map([[read.passTo.id, read.passTo]]), byPerson)
            if (written.length > 0) {
              await recordSpecsEvent(tx, env.events, { projectId, verb: 'specs.rule_check.passed_on', objectType: 'spec_project', objectId: project.id, eventType: CHANGED, data: { project_id: projectId, rules: 1 }, ...eventActor(actor), meta: actor.meta })
              await notifySent(tx, env, projectId, actor.userId, byPerson, at)
            }
          }
        },
        { ...run, name: 'specs.rule_checks.answer' },
      )
    }
  } catch (err) {
    // no answer was kept: nor is its suggestion
    if (madeNow) await takeSuggestionBack(env, actor, orgId, madeNow)
    throw err
  }
  if (proposal && read.mayDecide && answer.state === 'confirmed') await rejectProposal(env, actor, orgId, proposal.suggestionId)
  if (!same) await takeCodeWrongBack(env.openPoints, actor, orgId, projectId, raises ? { ...check, codeWrong: null } : check, answer.state, source)
  if (raises && (!same || check.openPointId === null)) await raiseCodeWrong(env.openPoints, actor, orgId, check.id, { projectId, documentId: check.documentId, ruleId: check.ruleId, ref: rule.ref, text: rule.text, right: right!, sentBy: check.sentBy, source })
  if (answer.state !== 'unknown' && answer.state !== 'not_mine') await openDisagreement(env.openPoints, actor, orgId, check.documentId, check.ruleId)

  return env.db.withOrg(
    orgId,
    async (tx) => {
      const [view] = await viewChecks(tx, projectId, [check.id])
      if (!view) throw conflict('not_in_text')
      const [state] = await tx.named('specs.rule_checks.confirmed')<{ confirmed: boolean }>`select confirmed_key is not distinct from text_key as confirmed from feature_rules where org_id = ${tx.orgId} and id = ${check.ruleId}`
      return { check: view, counts: await queueCounts(tx, projectId, actor.userId), confirmed: state?.confirmed ?? false, passedTo: read.passTo ? { id: read.passTo.id, name: read.passTo.name } : null, notSuggested }
    },
    { ...run, name: 'specs.rule_checks.answered' },
  )
}

/** Writes the correction as a suggestion of the person's, or says why there is none. */
async function suggest(env: RuleChecksEnv, actor: SpecsChangeActor, orgId: string, { check, rule, nth }: Seen, right: string, rightKey: string, note: string | undefined): Promise<{ id: string } | { because: 'overlap' | 'full' }> {
  const made = suggestionIdOf(check, rule, rightKey)
  const there = () => env.db.withOrg(orgId, (tx) => getSuggestion(tx, made), { userId: actor.userId, name: 'specs.rule_checks.suggested' })
  const before = await there()
  if (before?.status === 'pending' || before?.status === 'accepted') return { id: made }
  const id = before ? Bun.randomUUIDv7() : made
  try {
    const written = await createWrittenSuggestion(env.suggestions, actor, orgId, check.documentId, { id, write: correctRule({ ref: rule.ref, key: rule.textKey, nth }, right), ...(note ? { note } : {}) })
    if (!('skipped' in written)) return { id: written.row.id }
  } catch (err) {
    if (err instanceof ApiError && err.code === 'limit_reached') return { because: 'full' }
    throw err
  }
  // the same request twice at once: the other one wrote it
  return (await there())?.status === 'pending' ? { id: made } : { because: 'overlap' }
}

/** What somebody decided meanwhile stays as it is, and so does what is not the person's. */
async function unlessDecided(change: () => Promise<unknown>): Promise<void> {
  try {
    await change()
  } catch (err) {
    if (err instanceof ApiError && ['already_decided', 'suggestion_outdated', 'not_found', 'forbidden'].includes(err.code)) return
    throw err
  }
}

/**
 * Takes the person's pending suggestion back; one of the agent's that they stood behind stays. That of an expert without an account may be in the name of
 * somebody else who brought their verdicts before (EAS-6): whoever may decide it rejects it.
 */
export const takeSuggestionBack = (env: RuleChecksEnv, actor: SpecsChangeActor, orgId: string, id: string, isOutside = false): Promise<void> =>
  unlessDecided(async () => {
    try {
      await withdrawSuggestion(env.suggestions, actor, orgId, id)
    } catch (err) {
      if (!isOutside || !(err instanceof ApiError && err.code === 'forbidden')) throw err
      await decideSuggestion(env.suggestions, actor, orgId, id, 'reject')
    }
  })

/** The old words are right: the agent's others go. */
const rejectProposal = (env: RuleChecksEnv, actor: SpecsChangeActor, orgId: string, id: string): Promise<void> => unlessDecided(() => decideSuggestion(env.suggestions, actor, orgId, id, 'reject'))

// ── corrections that become the text ────────────────────────────────────────

export const RULE_CHECKS_HANDLER = 'specs.rule_checks.follow'

/** After a new revision of a feature: corrections whose words are the rule's now confirm it. Answers how many. */
export async function followCorrections(tx: OrgTx, env: Pick<RuleChecksEnv, 'events'>, documentId: string, now: Date): Promise<number> {
  const waiting = await tx.named('specs.rule_checks.corrections')<{ ruleId: string }>`
    select distinct rule_id as "ruleId" from rule_checks where org_id = ${tx.orgId} and document_id = ${documentId} and state = 'corrected' and landed_at is null order by 1`
  if (waiting.length === 0 || !(await syncFeatureRules(tx, documentId, now))) return 0
  await tx.named('specs.rule_checks.lock_document')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${documentId} for no key update`
  let landed = 0
  for (const { ruleId } of waiting) {
    const rule = await lockRule(tx, ruleId)
    if (!rule || rule.gone) continue
    const checks = await lockChecks(tx, ruleId)
    const mine = checks.filter((c) => c.state === 'corrected' && c.landedAt === null && c.rightKey === rule.textKey)
    if (mine.length === 0) continue
    landed += mine.length
    await tx.named('specs.rule_checks.landed')`
      update rule_checks set landed_at = ${now}, updated_at = ${now} where org_id = ${tx.orgId} and rule_id = ${ruleId} and state = 'corrected' and landed_at is null and right_key = ${rule.textKey}`
    const by = mine.find((c) => c.expertId !== null || c.broughtBy !== null)
    const confirmed = by ? await settleRule(tx, env.events, rule, { personId: (by.expertId ?? by.broughtBy)!, expert: outsideOf(by), actor: null }, now) : false
    if (!confirmed) {
      // who said right of the old words is asked about the new ones
      await tx.named('specs.rule_checks.again')`
        update rule_checks c set state = 'waiting', answered_at = null, reminders = 0, sent_at = ${now}, open_point_id = null, updated_at = ${now}
        where c.org_id = ${tx.orgId} and c.rule_id = ${ruleId} and c.state = 'confirmed' and c.wording_key <> ${rule.textKey} and c.expert_user_id is not null`
    }
  }
  return landed
}

/** main.ts: registers `followCorrections`. Answers a function that removes it. */
export function startRuleChecks(env: Pick<RuleChecksEnv, 'db' | 'now' | 'events' | 'flagEnabled'>): () => void {
  onDocumentMaterialized(RULE_CHECKS_HANDLER, async (e) => {
    if (e.kind !== 'feature' || !env.flagEnabled({ orgId: e.orgId })) return
    await env.db.withOrg(e.orgId, (tx) => followCorrections(tx, env, e.documentId, new Date(env.now())), { name: 'specs.rule_checks.follow' })
  })
  return () => offDocumentMaterialized(RULE_CHECKS_HANDLER)
}
