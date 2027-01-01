/**
 * What an attack test showed, in the list of security findings (SCN-6): each hole is a finding of the repository that the address was built from, with the
 * request that shows it. They are taken in once, when the run ends, however it ends: what was shown before a stop is there too. A run never closes a finding:
 * an agent that did not find a way in has not shown that there is none. Only a run that tries a repaired weakness again closes one, and only when the very request
 * that had shown it was sent once more, was answered, and showed nothing.
 *
 * A target without a repository keeps its holes on the page of the run alone.
 */
import type { OrgTx } from '@nexgile/db'
import type { AttackTestCheck } from '@nexgile/platform-client'
import { weaknessKind } from '@nexgile/shared/security-scan/weakness-kinds'
import { addFindings, type FindingsEnv, type IncomingFinding } from '../findings/index.ts'
import { holeKey } from './hole-key.ts'
import { type AgainRow, type HoleRow, holesOf, type JudgedRow, linkHole, listRequests, type RunRow, shownBefore } from './store.ts'

const BY_ATTACK_TEST = { type: 'system' as const, id: 'attack-test' }

/** What a check looks for, where the title of a hole does not say it. */
const CWE_OF: Readonly<Record<AttackTestCheck, number | null>> = {
  rights_between_accounts: 639, rights_between_orgs: 639, sign_in: 287, injection: null, addresses: 918, files: 552, limits: 770,
}

export function findingOf(hole: HoleRow): IncomingFinding {
  const { request } = hole
  const cwe = weaknessKind({ title: hole.title }) === 'other' ? CWE_OF[hole.checkKind] : null
  return {
    area: 'security',
    severity: hole.severity,
    // somebody got in this way
    confidence: 'sure',
    title: hole.title,
    description: hole.detail,
    cwe: cwe === null ? [] : [cwe],
    ...(request && { key: holeKey(hole, request), steps: [`${request.method} https://${request.host}${request.path}${request.status === null ? '' : ` → ${request.status}`}`, request.purpose] }),
  }
}

/** Of a weakness that was to be tried again: nobody gets in there any more, somebody still does, or nobody tried the same once more. */
export type TriedAgain = 'gone' | 'still_there' | 'not_tried'

/** The same request, word for word, with an answer that somebody looked at. An error of the app or a "too often" says nothing about the weakness. */
const isSame = (was: AgainRow, now: JudgedRow): boolean =>
  now.allowed && now.isJudged && now.status !== null && now.status < 500 && now.status !== 429 && now.method === was.method && now.host.toLowerCase() === was.host.toLowerCase() && now.path === was.path

/** The holes of a run go into the list, those that are not there yet. Answers what became of the ones that it was to try again. */
export async function takeHoles(tx: OrgTx, findings: FindingsEnv, run: Pick<RunRow, 'id' | 'targetId' | 'createdBy' | 'recheckFindings'>, now: Date): Promise<Array<{ title: string; now: TriedAgain }>> {
  const [place] = await tx.named('attack_test.holes_place')<{ repositoryId: string; branch: string }>`
    select r.id as "repositoryId", r.default_branch as branch from attack_test_targets t join repositories r on r.org_id = t.org_id and r.id = t.repository_id and r.removed_at is null
    where t.org_id = ${tx.orgId} and t.id = ${run.targetId}`
  if (!place || !findings.isOn(tx.orgId)) return []
  const holes = (await holesOf(tx, run.id)).filter((hole) => hole.findingId === null && !hole.isTrap)
  const before = run.recheckFindings.length > 0 ? await shownBefore(tx, run) : []
  const sent = before.length > 0 ? await listRequests(tx, run.id, { afterSeq: null, limit: 1_000 }) : []
  const tried = before.filter((was) => sent.some((one) => isSame(was, one))).map(({ findingId }) => findingId)
  // an ordinary run never closes one
  const recheck = tried.length > 0 ? { areas: ['security'], only: tried } : null
  if (holes.length === 0 && recheck === null) return before.map(({ title }) => ({ title, now: 'not_tried' }))
  const taken = await addFindings(tx, findings, { userId: null, audit: BY_ATTACK_TEST }, {
    repositoryId: place.repositoryId, branch: place.branch, commit: null, seenAt: holes.at(-1)?.foundAt ?? now, source: { kind: 'attack_test', name: '' }, findings: holes.map(findingOf), whole: recheck,
  })
  for (const [i, hole] of holes.entries()) await linkHole(tx, run.id, hole.id, taken.findings[i]!.id)
  const there = new Set((await holesOf(tx, run.id)).flatMap(({ findingId }) => findingId ?? []))
  return before.map(({ findingId, title }) => ({ title, now: there.has(findingId) ? 'still_there' : tried.includes(findingId) ? 'gone' : 'not_tried' }))
}
