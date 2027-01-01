/**
 * RUL-4: an expert who says that the rule is not right and that the code does it wrong too. The document says what the
 * product does today, so it is not corrected: a point about the rule (`behaviour`, open-points/behaviour.ts) has the
 * expert's words on its other side, for the person who sent the rule to decide: it stays, it is to be fixed, or nobody
 * knows yet. A rule that has such a point already gets the expert's words there as a comment.
 *
 * Written after the answer, in a transaction of its own: the answer stays when there can be no point (the project has as
 * many as it may, or the organisation refuses personal data in what is written).
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, REQUIREMENT_SOURCE_LIMITS } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject, type SpecsProjectRef } from '../authz.ts'
import { ruleDecisionsOn } from '../open-points/behaviour.ts'
import { commentPoint, createPoint, OpenPointExists, openPointsOn, type OpenPointsEnv } from '../open-points/service.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { AnsweredState, CheckRow } from './store.ts'

const cut = (text: string, max: number) => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('')}…`)

/** Whether "the code does it wrong" becomes a point instead of a correction of the document. */
export const raisesPoints = (env: OpenPointsEnv, orgId: string, userId: string): boolean => openPointsOn(env, orgId, userId) && ruleDecisionsOn(env, orgId, userId)

interface Wrong {
  projectId: string
  documentId: string
  ruleId: string
  ref: string | null
  /** The rule's words as the expert read them, and what they say is right. */
  text: string
  right: string
  sentBy: string | null
  /** Who says so and where, when it is not the person who writes it (EAS-6). */
  source?: string | undefined
}

/** Null when there can be no point: a limit, a switch, a refused text. */
export async function unlessRefused<T>(write: () => Promise<T>): Promise<T | null> {
  try {
    return await write()
  } catch (err) {
    if (err instanceof ApiError && ['limit_reached', 'personal_data_refused', 'forbidden', 'validation_failed', 'feature_disabled', 'not_found'].includes(err.code)) return null
    throw err
  }
}

/**
 * The number of the point about a rule that the code has and that somebody who knows says is not right: a new one with
 * `right` on its other side, or the one that waits already, with a comment. `from`: who asked them, to decide it.
 */
export async function pointAgainstCode(tx: OrgTx, env: OpenPointsEnv, actor: SpecsChangeActor, project: SpecsProjectRef, rule: Pick<Wrong, 'ruleId' | 'ref' | 'text' | 'right' | 'source'>, from: string | null): Promise<number> {
  const reader = { userId: actor.userId }
  const ownerId = from && (await allowedSpecsActions(tx, { userId: from }, project)).role ? from : null
  try {
    const point = await createPoint(tx, env, reader, actor, project, {
      body: {
        kind: 'behaviour',
        title: cut(`Is the code wrong here? ${rule.ref ?? rule.text}`, OPEN_POINT_LIMITS.titleChars),
        ruleId: rule.ruleId,
        sides: [{ target: { kind: 'statement', statement: cut(rule.right, REQUIREMENT_SOURCE_LIMITS.quoteChars) } }],
        ...(rule.source ? { note: cut(rule.source, OPEN_POINT_LIMITS.noteChars) } : {}),
        ownerId,
      },
      links: [],
      state: 'open',
    })
    return point.number
  } catch (err) {
    // found before anything was written
    if (!(err instanceof OpenPointExists)) throw err
    await commentPoint(tx, env, reader, actor, project.id, err.point.number, cut(`The code does it wrong. This is right: ${rule.right}${rule.source ? `\n${rule.source}` : ''}`, OPEN_POINT_LIMITS.commentChars))
    return err.point.number
  }
}

/** The point about the rule, new or there already, for this answer. */
export async function raiseCodeWrong(env: OpenPointsEnv, actor: SpecsChangeActor, orgId: string, checkId: string, wrong: Wrong): Promise<void> {
  await unlessRefused(() =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const project = await findLiveProject(tx, wrong.projectId)
        if (!project) return
        const number = await pointAgainstCode(tx, env, actor, project, wrong, wrong.sentBy)
        await tx.named('specs.rule_checks.code_wrong')`
          update rule_checks set open_point_id = (select id from open_points where org_id = ${tx.orgId} and project_id = ${wrong.projectId} and number = ${number}) where org_id = ${tx.orgId} and id = ${checkId}`
      },
      { userId: actor.userId, name: 'specs.rule_checks.code_wrong' },
    ),
  )
}

const INSTEAD: Readonly<Record<AnsweredState, string>> = {
  confirmed: 'The rule is right as it is.',
  corrected: 'The document says it wrong, not the code.',
  rejected: 'The rule is not right, and I do not know what is.',
  unknown: 'I do not know.',
  not_mine: 'Somebody else knows this.',
}

/** The person, or with `source` the one they vouch for (EAS-6), said something else since: the point that waits because of what they said before hears of it. */
export async function takeCodeWrongBack(env: OpenPointsEnv, actor: SpecsChangeActor, orgId: string, projectId: string, before: Pick<CheckRow, 'openPointId' | 'openPoint' | 'openPointWaits' | 'codeWrong'>, now: AnsweredState, source?: string): Promise<void> {
  if (!before.openPointId || before.openPoint === null || !before.openPointWaits || !before.codeWrong) return
  const number = before.openPoint
  await unlessRefused(() =>
    env.db.withOrg(
      orgId,
      async (tx: OrgTx) => {
        const [point] = await tx.named('specs.rule_checks.point_kind')<{ kind: string }>`select kind from open_points where org_id = ${tx.orgId} and id = ${before.openPointId}`
        if (point?.kind === 'behaviour') await commentPoint(tx, env, { userId: actor.userId }, actor, projectId, number, source ? `${source} It is another answer than before: “${INSTEAD[now]}”` : `I changed my answer. ${INSTEAD[now]}`)
      },
      { userId: actor.userId, name: 'specs.rule_checks.code_right' },
    ),
  )
}
