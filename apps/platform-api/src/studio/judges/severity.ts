/**
 * How bad a finding of a judge is (EVA-2, docs/agents/judges.md#how-bad-a-finding-is): what the organisation says, and what a project may say.
 *
 * - **Of a judge that comes with the program** the program has values, and whoever may write the rules of the organisation can write others. A judge of the organisation has them in
 *   its own file.
 * - **The files of a project say what counts.** So a release judges as it was signed, and another value of the organisation changes none. A project may be stricter, never looser: a page
 *   refuses it, and because files also come out of the code view, Git and a program, the release asks once more (`releaseSeverities`).
 * - **Less bad than before, where an agent sees people, takes the right to write the rules.** Whoever builds the agent does not decide alone that a leaked name is a small thing.
 * - **A Runtime of before** refuses a package with a field that it does not know. As long as one is connected, nothing here writes the field by itself, and it goes on as it did.
 */
import { judgeOf, looserThan, READY_SEVERITIES, type SaysHowBad, severityScale, uselessIn } from '@nexgile/agent-spec/judges'
import { type JudgeSeverity, JudgeSeveritySchema, type PackageJudge, type ReadyJudgeId } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import type { StudioJudge } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { StudioEnv } from '../projects/service.ts'
import { listRuntimes, LINK_OF_SEVERITY } from '../runtimes/store.ts'
import { pathOf, readJudge } from './file.ts'
import { type Caller, conflict, fromLibrary, getJudge, record } from './library.ts'
import * as db from './store.ts'

/** What the organisation says of a judge. */
export interface OrganizationSays extends SaysHowBad {
  /** A person of the organisation wrote it: the values of the program alone hold no project of before. */
  isOwn: boolean
}

const saysOf = (file: PackageJudge): SaysHowBad | null => {
  const judge = judgeOf(file)
  return judge && { severity: file.severity, goodFrom: severityScale(judge).goodFrom }
}

/** What the organisation says of the judges in these files, by the names of the files. One that only the project has is not there. */
export async function organizationSays(tx: OrgTx, files: ReadonlyMap<string, PackageJudge>): Promise<Map<string, OrganizationSays>> {
  const own = await db.severities(tx)
  const says = new Map<string, OrganizationSays>()
  for (const [name, file] of files) {
    if (file.ready !== undefined) {
      const ready = judgeOf({ id: file.id, title: file.title, version: file.version ?? 1, ready: file.ready })
      if (ready) says.set(name, { severity: own.get(file.ready)?.severity ?? READY_SEVERITIES[file.ready], goodFrom: severityScale(ready).goodFrom, isOwn: own.has(file.ready) })
      continue
    }
    const theirs = (await fromLibrary(tx, name, file))?.theirs
    const said = theirs && saysOf(theirs)
    if (said?.severity) says.set(name, { ...said, isOwn: true })
  }
  return says
}

/**
 * The project says that a finding is less bad than the organisation does. A judge of before that says nothing goes on so, unless a person of the organisation wrote a value (`isOwn`) or the
 * last release had one (`had`), and no Runtime of before is connected that could not read it.
 */
export function isLooser(file: PackageJudge, says: OrganizationSays | undefined, { hasOlder = false, had = false }: { hasOlder?: boolean; had?: boolean } = {}): boolean {
  const mine = saysOf(file)
  if (!mine || !says) return false
  if (mine.severity === undefined && (hasOlder || !(says.isOwn || had))) return false
  return looserThan(mine, says, severityScale(judgeOf(file)!).least).length > 0
}

/** A finding is less bad than it was in the same judge before. */
export function isLowered(now: PackageJudge, before: PackageJudge): boolean {
  const [mine, theirs] = [saysOf(now), saysOf(before)]
  return mine !== null && theirs?.severity !== undefined && looserThan(mine, theirs, severityScale(judgeOf(now)!).least).length > 0
}

/** The names of the connected Runtimes that cannot read a package that says how bad a finding is. */
export async function olderRuntimes(tx: OrgTx): Promise<string[]> {
  return (await listRuntimes(tx)).flatMap(({ name, publicKey, link }) => (publicKey !== null && (link ?? 0) < LINK_OF_SEVERITY ? [name] : []))
}

/** 400 with the field, unless this is something that the judge can find. */
export function requireSeverity(severity: JudgeSeverity, file: PackageJudge, path: string): void {
  const scale = severityScale(judgeOf(file)!)
  const issue = JudgeSeveritySchema.safeParse(severity).error?.issues[0]
  const useless = issue ? [] : uselessIn(severity, scale)
  const problem = issue
    ? { path: [path, ...issue.path].join('.'), message: issue.message }
    : useless[0] && { path: `${path}.${useless[0]}`, message: `This judge never gives a result that would be "${useless[0]}" here: a finding is ${scale.goodFrom - 1 === scale.least ? scale.least : `from ${scale.least} to ${scale.goodFrom - 1}`}.` }
  if (problem) throw new ApiError('validation_failed', problem.message, { details: [problem] })
}

/** The files of the judges of a project that somebody can read, by their names. */
export const judgeFiles = (files: ReadonlyArray<readonly [path: string, content: string]>): Map<string, PackageJudge> =>
  new Map(files.flatMap(([path, content]) => {
    const name = path.slice('judges/'.length, -'.yaml'.length)
    const judge = pathOf(name) === path ? readJudge(name, content) : null
    return judge ? [[name, judge] as const] : []
  }))

// ── what the organisation says ───────────────────────────────────────────────

/** For whoever may write the rules of the organisation: the route asks for that right. */
export async function writeSeverity(env: StudioEnv, tx: OrgTx, by: Caller, id: ReadyJudgeId, { severity, was }: { severity: JudgeSeverity | null; was: JudgeSeverity }): Promise<StudioJudge> {
  const ready = READY_SEVERITIES[id]
  await db.lockSeverities(tx)
  const now = (await db.severities(tx)).get(id)?.severity ?? ready
  const next = severity ?? ready
  // also a second click
  if (Bun.deepEquals(next, now)) return getJudge(tx, by, id)
  if (!Bun.deepEquals(was, now)) throw conflict('newer_severity', 'Somebody changed how bad the findings of this judge are meanwhile.', { now })
  requireSeverity(next, (await getJudge(tx, by, id)).file as PackageJudge, 'severity')
  if (Bun.deepEquals(next, ready)) await db.forgetSeverity(tx, id)
  else await db.setSeverity(tx, id, next, { userId: by.userId, at: new Date(env.now()) })
  await record(env, tx, by, 'studio.judge.severity_changed', id, { critical: next.critical ?? null, high: next.high ?? null, medium: next.medium ?? null, low: next.low ?? null, isOwn: !Bun.deepEquals(next, ready) })
  return getJudge(tx, by, id)
}

// ── a release ────────────────────────────────────────────────────────────────

export interface ReleaseSeverities {
  /** Judges that say that a finding is less bad than the organisation does, by their titles. */
  looser: string[]
  /** The judges that say it, or of which the organisation wrote it. */
  total: number
  /** Judges that say so less than in the last release, in a project whose agents see people. Somebody who may write the rules has to approve that. */
  lowered: string[]
}
/** What a release has to answer for. `before`: the judges of the last one, or null. Null: nobody says how bad a finding is here. */
export async function releaseSeverities(tx: OrgTx, files: ReadonlyMap<string, PackageJudge>, before: ReadonlyMap<string, PackageJudge> | null, seesPeople: boolean): Promise<ReleaseSeverities | null> {
  const says = await organizationSays(tx, files)
  const hasOlder = (await olderRuntimes(tx)).length > 0
  const some = (fits: (name: string, file: PackageJudge) => boolean) => [...files].flatMap(([name, file]) => (fits(name, file) ? [file.title] : []))
  const was = (name: string): PackageJudge | undefined => before?.get(name)
  const total = some((name, file) => file.severity !== undefined || was(name)?.severity !== undefined || (says.get(name)?.isOwn === true && !hasOlder)).length
  return total === 0 ? null : {
    total,
    looser: some((name, file) => isLooser(file, says.get(name), { hasOlder, had: was(name)?.severity !== undefined })),
    lowered: seesPeople ? some((name, file) => was(name) !== undefined && isLowered(file, was(name)!)) : [],
  }
}
