/**
 * RUL-5: what becomes of a sentence that the person read and said is right. The document's text changes only by what an
 * editor accepts:
 *
 * - **A rule is right as it is** (`same`): it is confirmed in the person's name (RUL-2); one that was sent for a check too,
 *   by the check's own rule (RUL-3, two people).
 * - **Why a rule is as it is** (`reason`): a source of the rule, "Said by <name> on <date>".
 * - **Another wording** (`change`): where the rule stands in the code, the code says something else than the person. That
 *   is an open point about the rule for who asked (RUL-4), not a correction, for the document says what the product does
 *   today. Otherwise a suggestion on the rule's own line, with the source.
 * - **A new rule** (`new`): a suggestion after the last rule of its section, with the next ID and the source.
 *
 * Words that an editor accepted are confirmed in the person's name with the document's next revision (`followStatements`).
 */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_RULE_LIMITS, SUGGESTION_LIMITS, type ExpertStatementProblem } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { ruleWords } from '@nexgile/spec-model/rule-values'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { ApiError } from '../../http/errors.ts'
import { findLiveProject } from '../authz.ts'
import { cutText, placeOfNewRule } from '../feature-rechecks/findings.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { insertSources, recordSourcesAdded, saidSource, type SuggestedSources } from '../requirement-sources.ts'
import { checkableRules, wordingKey, type CheckableRule } from '../rule-certainty.ts'
import { pointAgainstCode, raisesPoints, unlessRefused } from '../rule-checks/code-wrong.ts'
import { correctRule } from '../rule-checks/correction.ts'
import { settleRule } from '../rule-checks/settle.ts'
import { answerByConfirming, lockChecks, lockRule, type LockedRule } from '../rule-checks/store.ts'
import { writeConfirmation } from '../rule-confirmations.ts'
import { allocateRuleIds } from '../rule-ids.ts'
import type { SpecsChangeActor } from '../store.ts'
import { createBlockSuggestion, createWrittenSuggestion, getSuggestion } from '../suggestions.ts'
import type { ExpertInterviewsEnv } from './env.ts'
import type { InterviewRow, Outcome, QuestionRow, StatementRow } from './store.ts'

/** What the person said, in their own words. */
export const wordsOf = (q: Pick<QuestionRow, 'optionChosen' | 'answer'>): string => [q.optionChosen, q.answer].filter(Boolean).join('. ')

export interface Carried {
  interview: Pick<InterviewRow, 'projectId' | 'expertId' | 'expertName' | 'createdBy'>
  question: Pick<QuestionRow, 'optionChosen' | 'answer' | 'answeredAt'>
  statement: Pick<StatementRow, 'id' | 'what' | 'documentId' | 'ruleId' | 'section' | 'text'>
}

const problem = (problem: ExpertStatementProblem): Outcome => ({ problem })

/** The rule is right in a person's name, unless a check of it (RUL-3) needs more than their word. The document is locked by the caller. */
async function confirmAs(tx: OrgTx, env: Pick<ExpertInterviewsEnv, 'events'>, rule: LockedRule, personId: string, actor: SpecsChangeActor | null, now: Date): Promise<void> {
  await answerByConfirming(tx, rule.id, personId, now)
  if ((await lockChecks(tx, rule.id)).some((c) => c.expertId === personId)) await settleRule(tx, env.events, rule, { personId, actor }, now)
  else if (rule.confirmedKey !== rule.textKey) await writeConfirmation(tx, env.events, { id: rule.documentId, projectId: rule.projectId }, rule.id, personId, actor, now)
}

const lockDocument = (tx: OrgTx, documentId: string) => tx.named('specs.expert_interviews.lock_document')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${documentId} for no key update`

interface Target {
  document: { id: string; title: string; markdown: string }
  what: StatementRow['what']
  rule: CheckableRule | null
  /** Which of the rules with the same ID and words it is. */
  nth: number
  /** The suggestion an earlier try wrote, and the ID for the next one. */
  made: { id: string; stands: boolean }
}

async function targetOf(tx: OrgTx, projectId: string, s: Carried['statement'], now: Date): Promise<Target | null> {
  if (!s.documentId || (await syncFeatureRules(tx, s.documentId, now))?.projectId !== projectId) return null
  const [document] = await tx.named('specs.expert_interviews.text')<Target['document']>`select id, title, markdown from spec_documents where org_id = ${tx.orgId} and id = ${s.documentId}`
  const rules = await checkableRules(tx, projectId, [s.documentId])
  const key = wordingKey(s.text)
  const named = s.what === 'new' ? undefined : rules.find((r) => r.id === s.ruleId)
  // somebody wrote it down meanwhile
  const there = s.what === 'reason' || s.what === 'same' ? undefined : rules.find((r) => r.textKey === key)
  const rule = there ?? named ?? null
  const before = await getSuggestion(tx, s.id)
  return {
    document: document!,
    what: there ? 'same' : s.what === 'change' && !named ? 'new' : s.what,
    rule,
    nth: rule ? rules.filter((r) => r.ref === rule.ref && r.textKey === rule.textKey && r.position < rule.position).length : 0,
    made: { id: before ? Bun.randomUUIDv7() : s.id, stands: before?.status === 'pending' || before?.status === 'accepted' },
  }
}

/** Carries a confirmed sentence into its feature in the name of `actor`: the person themself, or who asked them. */
export async function carry(env: ExpertInterviewsEnv, actor: SpecsChangeActor, orgId: string, { interview, question, statement }: Carried): Promise<Outcome> {
  const { projectId, expertId } = interview
  const now = new Date(env.now())
  const run = { userId: actor.userId }
  const target = await env.db.withOrg(orgId, (tx) => targetOf(tx, projectId, statement, now), { ...run, name: 'specs.expert_interviews.target' })
  if (!target) return problem('no_feature')
  const { document, what, rule } = target
  const said = { commentId: null, words: wordsOf(question), by: expertId, at: question.answeredAt ?? now }
  const doc = { id: document.id, projectId, specId: null }

  if (what === 'same' || what === 'reason') {
    if (!rule || (what === 'same' && rule.textKey !== wordingKey(statement.text))) return problem('reworded')
    if (what === 'reason' && !env.sourcesOn({ orgId, userId: actor.userId })) return problem('refused')
    return env.db.withOrg(
      orgId,
      async (tx): Promise<Outcome> => {
        await lockDocument(tx, document.id)
        const locked = await lockRule(tx, rule.id)
        if (!locked || locked.gone || locked.textKey !== rule.textKey) return problem('reworded')
        if (what === 'same') {
          if (!expertId) return problem('refused')
          await confirmAs(tx, env, locked, expertId, actor, now)
          return { written: true }
        }
        const anchor = rule.anchor === null ? undefined : sourceAnchorsOf(document.markdown, 'feature').find((a) => a.id === rule.anchor)
        if (!anchor) return problem('no_id')
        const checked = saidSource(said)
        const [made] = await insertSources(tx, actor, doc, [{ anchor, checked, suggestionId: null }], now)
        if (made && 'id' in made) await recordSourcesAdded(tx, env.events, actor, doc, [{ id: made.id, kind: checked.kind, proposed: false }])
        else if (made?.problem === 'limit') return problem('full')
        return { written: true }
      },
      { ...run, name: 'specs.expert_interviews.carry' },
    )
  }

  const text = cutText(redactSecretsInText(statement.text), FEATURE_RULE_LIMITS.ruleChars)
  if (rule && rule.pieces > 0 && raisesPoints(env.openPoints, orgId, actor.userId)) {
    const point = await unlessRefused(() =>
      env.db.withOrg(
        orgId,
        async (tx) => {
          const project = await findLiveProject(tx, projectId)
          return project && pointAgainstCode(tx, env.openPoints, actor, project, { ruleId: rule.id, ref: rule.ref, text: rule.text, right: text }, interview.createdBy)
        },
        { ...run, name: 'specs.expert_interviews.point' },
      ),
    )
    if (point !== null) return { point }
  }

  if (target.made.stands) return { suggestionId: statement.id }
  const ids = ruleIdsOf(document.markdown)
  const [fresh = null] = rule || !env.idsOn({ orgId, userId: actor.userId }) ? [] : await env.db.withOrg(orgId, (tx) => allocateRuleIds(tx, { projectId, title: document.title, documentId: document.id }, ids, 1), { ...run, name: 'specs.expert_interviews.rule_id' })
  const anchor = rule ? rule.anchor : fresh
  const sources: SuggestedSources | undefined = anchor && env.sourcesOn({ orgId, userId: actor.userId }) ? { items: [{ anchor, checked: saidSource(said) }], strict: false } : undefined
  const note = cutText(redactSecretsInText(`Said by ${interview.expertName ?? 'someone who has left'} on ${said.at.toISOString().slice(0, 10)}: “${said.words}”`), SUGGESTION_LIMITS.noteChars)
  const more = { id: target.made.id, note, sources }
  try {
    const place = rule ? null : placeOfNewRule(document.markdown, statement.section, `${fresh ? `${fresh}: ` : ''}${text}`)
    if (!rule && !place) return problem('overlap')
    const made = rule
      ? await createWrittenSuggestion(env.suggestions, actor, orgId, document.id, { ...more, write: correctRule({ ref: rule.ref, key: rule.textKey, nth: target.nth }, text) })
      : await createBlockSuggestion(env.suggestions, actor, orgId, document.id, { ...more, place: place! })
    return 'skipped' in made ? problem('overlap') : { suggestionId: made.row.id }
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    if (err.code === 'not_found') return problem('no_feature')
    if (err.code === 'limit_reached') return problem('full')
    if (['personal_data_refused', 'validation_failed', 'forbidden', 'feature_disabled', 'conflict'].includes(err.code)) return problem('refused')
    throw err
  }
}

export const EXPERT_INTERVIEWS_HANDLER = 'specs.expert_interviews.follow'

/** After a new revision of a feature: rules that read as a person confirmed them are confirmed in their name, once. Answers how many. */
export async function followStatements(tx: OrgTx, env: Pick<ExpertInterviewsEnv, 'events'>, documentId: string, now: Date): Promise<number> {
  const waiting = await tx.named('specs.expert_interviews.waiting')<{ id: string; projectId: string; ruleId: string | null; text: string; expertId: string }>`
    select s.id, s.project_id as "projectId", s.rule_id as "ruleId", s.text, i.expert_user_id as "expertId"
    from expert_statements s join expert_interviews i on i.org_id = s.org_id and i.id = s.interview_id
    where s.org_id = ${tx.orgId} and s.document_id = ${documentId} and s.state = 'confirmed' and s.suggestion_id is not null and s.landed_at is null and i.expert_user_id is not null
    order by s.position, s.id`
  if (waiting.length === 0 || !(await syncFeatureRules(tx, documentId, now))) return 0
  await lockDocument(tx, documentId)
  const rules = await checkableRules(tx, waiting[0]!.projectId, [documentId])
  let landed = 0
  for (const s of waiting) {
    const said = wordingKey(cutText(redactSecretsInText(s.text), FEATURE_RULE_LIMITS.ruleChars))
    // an expert says the words of a rule, not what a value in them is for each variant
    const same = rules.filter((r) => r.textKey === said || wordingKey(ruleWords(r.text)) === said)
    const rule = same.find((r) => r.id === s.ruleId) ?? same[0]
    const locked = rule && (await lockRule(tx, rule.id))
    if (!locked || locked.gone || locked.textKey !== rule.textKey) continue
    await confirmAs(tx, env, locked, s.expertId, null, now)
    await tx.named('specs.expert_interviews.landed')`update expert_statements set landed_at = ${now}, rule_id = ${rule.id}, updated_at = ${now} where org_id = ${tx.orgId} and id = ${s.id}`
    landed++
  }
  return landed
}
