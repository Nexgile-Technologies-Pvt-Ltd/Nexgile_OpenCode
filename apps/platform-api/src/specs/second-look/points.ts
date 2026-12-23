/**
 * RUL-6: a rule and a second look at its code that do not say the same, as an open point about the rule (RUL-4,
 * open-points/behaviour.ts): what the second look read stands on its other side, with the lines. A rule that people
 * confirmed gets one by itself, for no run changes its words; of any other a person asks which of the two is right.
 *
 * A rule has one point that waits, and one that was settled is not asked again as long as the rule's code is as it was:
 * then that one is named.
 */
import { OPEN_POINT_LIMITS, REQUIREMENT_SOURCE_LIMITS } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { cutText } from '../feature-rechecks/findings.ts'
import { ruleWithCode } from '../open-points/behaviour.ts'
import { createPoint, OpenPointExists } from '../open-points/service.ts'
import { raisesPoints } from '../rule-checks/code-wrong.ts'
import type { SpecsChangeActor } from '../store.ts'
import type { SecondLookEnv } from './env.ts'
import { changePairs, type SecondLookReport, type SecondRule, type StoredPair } from './store.ts'

/** Differences that contradict the rule. The same lines in quite other words are only that. */
export const contradicts = (p: Pick<StoredPair, 'difference'>): boolean => p.difference !== null && p.difference !== 'words'

export interface Look {
  jobId: string
  orgId: string
  projectId: string
  repository: SecondLookReport['repository']
  commit: string
  /** The day it was made, `2026-12-23`. */
  day: string
}

const span = (c: { path: string; from: number; to: number }) => `${c.path}:${c.from}${c.to > c.from ? `-${c.to}` : ''}`

/** What the second look says of a rule, for the other side of a point. */
export function statementOf(look: Pick<Look, 'day' | 'repository' | 'commit'>, second: SecondRule, max: number = REQUIREMENT_SOURCE_LIMITS.quoteChars): string {
  const from = second.code.length > 0 ? `${cutText(second.code.map(span).join(', '), 400)} in ${cutText(look.repository.fullName, 100)}, commit ${look.commit.slice(0, 12)}` : second.concluded ? `concluded: ${cutText(second.concluded, 300)}` : `${cutText(look.repository.fullName, 100)}, commit ${look.commit.slice(0, 12)}`
  const [before, after] = [`A second look at the code on ${look.day} says: “`, `” (${from})`]
  return `${before}${cutText(second.text, max - before.length - after.length)}${after}`
}

/** Refusals that keep one point from being made, and nothing else. */
const OWN: ReadonlySet<string> = new Set(['limit_reached', 'personal_data_refused', 'forbidden', 'validation_failed', 'feature_disabled', 'not_found', 'conflict'])

/**
 * Makes the point about the pair in place `n`, or finds the one there is. Null when there can be none: the switches of
 * open points are off, the rule has other words by now, somebody made it already, or the project has as many as it may.
 */
export async function raisePoint(env: SecondLookEnv, look: Look, actor: SpecsChangeActor & { source: 'person' | 'agent' }, n: number): Promise<number | null> {
  if (!raisesPoints(env.points, look.orgId, actor.userId)) return null
  try {
    return await env.db.withOrg(
      look.orgId,
      (tx) =>
        changePairs(tx, look.jobId, async (pairs) => {
          const pair = pairs[n]
          if (!pair?.first || !pair.second || pair.difference === null || pair.point !== null) return null
          const project = await findLiveProject(tx, look.projectId)
          if (!project || !(await allowedSpecsActions(tx, { userId: actor.userId }, project)).allowed.includes('document.suggest')) return null
          const rule = await ruleWithCode(tx, project.id, pair.first.ruleId, new Date(env.now()))
          if (!rule || rule.textKey !== pair.first.key) return null
          try {
            const point = await createPoint(tx, env.points, { userId: actor.userId }, actor, project, {
              body: {
                kind: 'behaviour',
                title: cutText(`Does the code say something else? ${rule.ref ?? rule.text}`, OPEN_POINT_LIMITS.titleChars),
                ruleId: rule.id,
                sides: [{ target: { kind: 'statement', statement: statementOf(look, pair.second) } }],
              },
              links: [],
              // what an agent names waits for a person
              state: actor.source === 'agent' ? 'proposed' : 'open',
              ...(actor.source === 'agent' ? { sourceRef: { agentRunId: look.jobId } } : {}),
            })
            pair.point = point.number
          } catch (err) {
            // found before anything was written
            if (!(err instanceof OpenPointExists)) throw err
            pair.point = err.point.number
          }
          return pair.point
        }),
      { userId: actor.userId, name: 'specs.second_look.point' },
    )
  } catch (err) {
    if (err instanceof ApiError && OWN.has(err.code)) return null
    throw err
  }
}
