/**
 * The papers that an assessor asks for (GRD-3, docs/agents/papers-for-an-assessor.md): the state that somebody gave each control of the standard, and the
 * files that show a point. How it stands with a point is in the content rules. Whoever may read the audit log reads all of it, and whoever writes the content
 * rules changes it: a state says where a system is weak, and a file can be the plan of its safety. papers-archive.ts makes the archive.
 */
import { answerOfPoint, answerTo, findLawSet, howItStands, howPointStands, type LawSet, type LawSetId, type PointOfSet, pointsOfSet, type PointStands, seenOutside, type SetAnswer, type WrittenRules, withSets } from '@nexgile/agent-spec/content-rules'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import {
  RULE_PAPERS_SETS, type RulePapersSet, STUDIO_RULE_PAPERS_LIMITS as L, type StudioControlState, type StudioControlStateChange, type StudioRulePaper, type StudioRulePapers, type StudioRulePapersConflict,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { nameOfFile } from '../documents/given-file.ts'
import { person } from '../projects/store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { type RulesActor, rulesOf, seal, unseal } from './env.ts'
import { STUDIO_RULE_PAPER_CLASS } from './papers-class.ts'
import * as db from './papers-store.ts'
import { areasSeen, projectsSeen } from './rule-sets.ts'
import { record } from './service.ts'
import { newestSigned, type RulesRow } from './store.ts'

const REASON_LABEL = 'studio-control-state'
const reasonId = (law: string, point: string): string => `${law}:${point}`
/** More than any standard has. */
const MOST_STATES = 5_000

type Seal = Pick<ReleaseEnv, 'decryptForOrg'>

const paperJson = ({ id, name, bytes, digest, points, revision, addedBy, addedByName, addedAt }: db.PaperRow): StudioRulePaper => ({
  id, name, type: mediaTypeOf(name), bytes, digest, points, revision, addedBy: person(addedBy, addedByName), addedAt: addedAt.toISOString(),
})

async function stateJson(env: Seal, tx: OrgTx, law: string, { sealed, changedBy, changedByName, changedAt, ...row }: db.StateRow): Promise<StudioControlState> {
  const reason = sealed ? new TextDecoder().decode(await unseal(env, tx, REASON_LABEL, reasonId(law, row.point), sealed)) : ''
  return { ...row, reason, changedBy: person(changedBy, changedByName), changedAt: changedAt.toISOString() }
}

/** One page of all states with their reasons, for the export of the organisation. */
export async function statesToExport(env: Seal, tx: OrgTx, after: { law: string; point: string } | null, limit: number) {
  const states: Array<{ at: { law: string; point: string }; line: Omit<StudioControlState, 'changedBy' | 'revision'> & { set: string } }> = []
  for (const { law, ...row } of await db.statesAfter(tx, after, limit)) {
    const { changedBy: _, revision: __, ...line } = await stateJson(env, tx, law, row)
    states.push({ at: { law, point: row.point }, line: { set: law, ...line } })
  }
  return states
}

export async function papersOf(env: Seal, tx: OrgTx, { mayWrite }: Pick<RulesActor, 'mayWrite'>, set: RulePapersSet): Promise<StudioRulePapers> {
  const law = RULE_PAPERS_SETS[set]
  const states: StudioControlState[] = []
  for (const row of await db.listStates(tx, law, MOST_STATES)) states.push(await stateJson(env, tx, law, row))
  return { states, files: (await db.listPapers(tx, set, L.files)).map(paperJson), mayChange: mayWrite }
}

const refuse = (message: string, now: Omit<StudioRulePapersConflict, 'reason'>) => new ApiError('conflict', message, { details: { reason: 'changed', ...now } satisfies StudioRulePapersConflict })
const noFile = () => new ApiError('not_found', 'There is no such file.')
const over = (limit: string, max: number, message: string) => new ApiError('limit_reached', message, { details: { limit, max } })

// ── the state of a control ───────────────────────────────────────────────────

const hasPoint = (id: LawSetId, point: string): boolean => findLawSet(id).points!.all.includes(point)

export async function setState(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, set: RulePapersSet, point: string, { state, evidence, reason, seen }: Required<StudioControlStateChange>): Promise<StudioControlState> {
  const law = RULE_PAPERS_SETS[set]
  const before = await db.findState(tx, law, point)
  // a control that a newer edition does not have any more keeps what somebody wrote about it
  if (!before && !hasPoint(law, point)) throw new ApiError('not_found', 'The standard has no such control.')
  const now = async () => (before ? stateJson(env, tx, law, before) : null)
  const changed = 'Somebody else has just changed the state of this control. Look at it, and say it once more.'
  const edition = findLawSet(law).points!.edition
  // also the same once more, after an answer that got lost
  if (before && before.state === state && before.evidence === evidence && before.edition === edition && (await now())!.reason === reason) return (await now())!
  if ((before?.revision ?? null) !== seen) throw refuse(changed, { state: await now() })
  const sealed = reason === '' ? null : await seal(env, tx, REASON_LABEL, reasonId(law, point), new TextEncoder().encode(reason))
  if (!(await db.writeState(tx, { law, point, state, evidence, sealed, edition, by: actor.userId, at: new Date(env.now()) }, seen))) throw refuse(changed, { state: await stateJson(env, tx, law, (await db.findState(tx, law, point))!) })
  await record(env, tx, actor, 'studio.rules.state_given', { set: law, point, state, evidence, before: before?.state ?? null })
  return stateJson(env, tx, law, (await db.findState(tx, law, point))!)
}

// ── files ────────────────────────────────────────────────────────────────────

/** `had`: a point that the file showed before may stay, also when a newer edition does not have it. */
function assertPoints(set: RulePapersSet, points: readonly string[], path: string, had: readonly string[] = []): void {
  const wrong = points.find((one) => {
    const [law, point] = [one.slice(0, one.indexOf(':')), one.slice(one.indexOf(':') + 1)]
    return !had.includes(one) && !((law === set || law === RULE_PAPERS_SETS[set]) && hasPoint(law as LawSetId, point))
  })
  if (wrong !== undefined) throw new ApiError('validation_failed', `There is no point ${wrong} here.`, { details: [{ path, message: `${wrong} is no point of this assessment` }] })
}

interface NewPaper { orgId: string; set: RulePapersSet; name: string; point: string; body: ReadableStream<Uint8Array> }
/** The bytes come between two transactions. The row is written in that of the object, so there is never one without the other. */
export async function addPaper(env: ReleaseEnv & { objects: ObjectsService }, actor: RulesActor, { orgId, set, name, point, body }: NewPaper): Promise<StudioRulePaper> {
  assertPoints(set, [point], 'point')
  let added: StudioRulePaper | undefined
  await env.objects.putFromServer({ orgId, class: STUDIO_RULE_PAPER_CLASS, fileName: nameOfFile(name), contentType: 'application/octet-stream', body, createdBy: actor.userId, ownerRef: `studio_rule_papers:${set}` }, async (tx, { id, sizeBytes }) => {
    if (sizeBytes === 0) throw new ApiError('validation_failed', 'This file is empty. Choose the file again.', { details: [{ path: 'body', message: 'is empty' }] })
    await db.insertPaper(tx, { id, law: set, points: [point], by: actor.userId, at: new Date(env.now()) })
    const used = await db.papersUsed(tx, set)
    if (used.files > L.files) throw over('studio_rule_papers', L.files, `There are at most ${L.files} files for an assessment. Delete those that nobody needs.`)
    if (used.bytes > L.bytes) throw over('studio_rule_paper_bytes', L.bytes, `The files for an assessment can have at most ${L.bytes / 1024 / 1024} MB together. Delete those that nobody needs.`)
    const row = (await db.findPaper(tx, set, id))!
    await record(env, tx, actor, 'studio.rules.paper_added', { set, file: id, bytes: row.bytes, digest: row.digest, points: 1 })
    added = paperJson(row)
  })
  return added!
}

export async function findPaper(tx: OrgTx, set: RulePapersSet, id: string): Promise<StudioRulePaper> {
  const row = await db.findPaper(tx, set, id)
  if (!row) throw noFile()
  return paperJson(row)
}

export async function setPoints(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, { set, id, points, seen }: { set: RulePapersSet; id: string; points: string[]; seen: number }): Promise<StudioRulePaper> {
  const before = await findPaper(tx, set, id)
  // also the same once more, after an answer that got lost
  if (points.length === before.points.length && new Set(points).size === points.length && points.every((point) => before.points.includes(point))) return before
  assertPoints(set, points, 'points', before.points)
  if (!(await db.writePoints(tx, { id, law: set, points }, seen))) throw refuse('Somebody else has just changed what this file is for. Look at it, and choose once more.', { file: await findPaper(tx, set, id) })
  await record(env, tx, actor, 'studio.rules.paper_changed', { set, file: id, points: points.length, before: before.points.length })
  return findPaper(tx, set, id)
}

export async function deletePaper(env: ReleaseEnv & { objects: ObjectsService }, tx: OrgTx, actor: RulesActor, set: RulePapersSet, id: string): Promise<void> {
  const { digest } = await findPaper(tx, set, id)
  if (!(await db.deletePaper(tx, set, id))) throw noFile()
  await env.objects.delete(tx, tx.orgId, id)
  await record(env, tx, actor, 'studio.rules.paper_deleted', { set, file: id, digest })
}

// ── how it stands with the points ────────────────────────────────────────────

export interface PointSaid {
  point: PointOfSet
  state: PointStands
  answer: SetAnswer | undefined
}
export interface SetSaid {
  law: LawSet
  /** The set is on in the version of the rules that holds. */
  isOn: boolean
  points: PointSaid[]
}
export interface RulesNow {
  row: RulesRow | null
  rules: WrittenRules
  said(id: LawSetId): SetSaid
}
/** What the newest signed version says, and what the Runtimes and the tests show, with the same code as the page. */
export async function rulesNow(env: ReleaseEnv, tx: OrgTx, actor: RulesActor): Promise<RulesNow> {
  const row = await newestSigned(tx)
  const rules = row ? await rulesOf(env, tx, row) : {}
  const seen = seenOutside({ now: new Date(env.now()).toISOString(), areas: await areasSeen(tx, env.now(), actor), projects: await projectsSeen(tx) })
  return {
    row, rules,
    said(id) {
      const law = findLawSet(id)
      const isOn = rules.sets?.[id] !== undefined
      const answers = rules.sets?.[id]?.answers
      const states = new Map(law.rules.map((rule) => [rule.id, howItStands(rule, withSets(rules), answers, seen).state]))
      return {
        law, isOn, points: pointsOfSet(law).map((point) => {
          const answer = point.rules.length === 0 ? answerTo(answers, answerOfPoint(point.id)) : answerTo(answers, point.rules.find((rule) => answerTo(answers, rule)) ?? '')
          return { point, answer, state: howPointStands(point, point.rules.map((rule) => states.get(rule)!), point.rules.length === 0 ? answer : undefined) }
        }),
      }
    },
  }
}
