/**
 * AUT-3: the looks at repositories that tasks listen to, as rows of `cowork_repository_looks`: one for each part of a repository (`shape.ts`). Every
 * statement runs inside its organisation; the sweep alone goes over all of them (SYSTEM_DB_USES.md) and reads ids.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { REPOSITORY_EVENT_TYPES, type RepositoryEventType } from '@nexgile/platform-client'
import { isOpenOrg } from '../../authz/halted.ts'
import { textArray } from '../../specs/requirement-sources.ts'
import { NO_HINTS, PART_OF, type NewsHints, type NewsPart } from './shape.ts'
import type { PullsSeen } from './news.ts'

export interface LookKey {
  repositoryId: string
  part: NewsPart
}
export const LOOK_PROBLEMS = ['refused', 'gone', 'away', 'limited'] as const
export type LookProblem = (typeof LOOK_PROBLEMS)[number]

export interface LookRow extends LookKey {
  /** When the last look that succeeded began; what was there before is no news. */
  lookedAt: Date
  heardAt: Date | null
  askedAt: Date | null
  seen: PullsSeen | null
  /** What the last look decided and this one reads again (`OVERLAP_MS`). */
  told: string[]
  hints: NewsHints
  failures: number
}

export const typesOf = (part: NewsPart): RepositoryEventType[] => REPOSITORY_EVENT_TYPES.filter((type) => PART_OF[type] === part)

/** Commits and numbers that are kept until the next look: more than that at once are looked for without a hint. */
const HINTS_MAX = 50
const joined = <T extends string | number>(a: readonly T[], b: readonly T[]): T[] => [...new Set([...a, ...b])].slice(-HINTS_MAX)

/** Somebody listens from now on: what happens after this moment is news. A look that is there goes on, and comes at once. */
export async function wantLook(tx: OrgTx, { repositoryId, part }: LookKey, now: Date): Promise<void> {
  await tx.named('cowork.repository_look_wanted')`
    insert into cowork_repository_looks as l (org_id, repository_id, part, looked_at, next_look_at, created_at, updated_at) values (${tx.orgId}, ${repositoryId}, ${part}, ${now}, ${now}, ${now}, ${now})
    on conflict (org_id, repository_id, part) do update set next_look_at = least(l.next_look_at, excluded.next_look_at), asked_at = excluded.updated_at, updated_at = excluded.updated_at`
}

/** The host told something about these parts of a repository. Returns those that anybody listens to: only they have a row. */
export async function heard(tx: OrgTx, repositoryId: string, parts: readonly NewsPart[], hints: NewsHints, now: Date): Promise<NewsPart[]> {
  if (parts.length === 0) return []
  const rows = await tx.named('cowork.repository_heard')<{ part: NewsPart; hints: NewsHints | null }>`
    select part, hints from cowork_repository_looks where org_id = ${tx.orgId} and repository_id = ${repositoryId} and part = any(${textArray(parts)}::text[]) order by part for no key update`
  for (const row of rows) {
    const known = row.hints ?? NO_HINTS
    const all: NewsHints = { commits: joined(known.commits, hints.commits), numbers: joined(known.numbers, hints.numbers) }
    await tx.named('cowork.repository_look_asked')`
      update cowork_repository_looks set heard_at = ${now}, asked_at = ${now}, next_look_at = least(next_look_at, ${now}), hints = ${all as never}::jsonb, updated_at = ${now}
      where org_id = ${tx.orgId} and repository_id = ${repositoryId} and part = ${row.part}`
  }
  return rows.map((r) => r.part)
}

/** Takes the look for this server; null: another one looks now, or nobody listens there any more. */
export async function takeLook(tx: OrgTx, { repositoryId, part }: LookKey, now: Date, until: Date): Promise<LookRow | null> {
  const [row] = await tx.named('cowork.repository_look_take')<Omit<LookRow, 'hints' | 'told'> & { hints: NewsHints | null; told: string[] | null }>`
    update cowork_repository_looks set leased_until = ${until}, updated_at = ${now}
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and part = ${part} and (leased_until is null or leased_until < ${now})
    returning repository_id as "repositoryId", part, coalesce(looked_at, created_at) as "lookedAt", heard_at as "heardAt", asked_at as "askedAt", seen, told, hints, failures`
  if (!row) return null
  const date = (at: Date | null): Date | null => at && new Date(at)
  return { ...row, lookedAt: new Date(row.lookedAt), heardAt: date(row.heardAt), askedAt: date(row.askedAt), told: row.told ?? [], hints: row.hints ?? NO_HINTS }
}

export interface LookDone {
  lookedAt: Date
  seen: PullsSeen | null
  told: readonly string[]
  nextLookAt: Date
  /** A time that no look covers. */
  missed: { from: Date; to: Date } | null
}
/** Keeps what a look saw. True: somebody asked for another one while it ran. */
export async function keepLook(tx: OrgTx, { repositoryId, part }: LookKey, done: LookDone, now: Date): Promise<boolean> {
  const [row] = await tx.named('cowork.repository_look_kept')<{ again: boolean }>`
    update cowork_repository_looks set looked_at = ${done.lookedAt}, seen = ${done.seen as never}::jsonb, told = ${textArray(done.told)}::text[], leased_until = null, failures = 0, problem = null, problem_about = null, updated_at = ${now},
      hints = case when asked_at > ${done.lookedAt} then hints end,
      next_look_at = case when asked_at > ${done.lookedAt} then ${now}::timestamptz else ${done.nextLookAt}::timestamptz end
      ${done.missed ? tx.fragment`, missed_from = ${done.missed.from}, missed_to = ${done.missed.to}` : tx.fragment``}
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and part = ${part}
    returning coalesce(asked_at > ${done.lookedAt}, false) as again`
  return row?.again === true
}

/** Before a look starts tasks: what the next one compares with when this one ends here. One that took too long writes nothing over what another one saw. */
export async function keepFirst(tx: OrgTx, { repositoryId, part }: LookKey, { lookedAt, seen }: Pick<LookDone, 'lookedAt'> & { seen: PullsSeen }): Promise<void> {
  await tx.named('cowork.repository_look_first')`
    update cowork_repository_looks set seen = ${seen as never}::jsonb
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and part = ${part} and coalesce(looked_at, created_at) = ${lookedAt}`
}

/** The host did not answer, or may not: the next look begins where this one did. */
export async function keepFailure(tx: OrgTx, { repositoryId, part }: LookKey, f: { problem: LookProblem; about: string | null; nextLookAt: Date }, now: Date): Promise<void> {
  await tx.named('cowork.repository_look_failed')`
    update cowork_repository_looks set leased_until = null, failures = failures + 1, problem = ${f.problem}, problem_about = ${f.about?.slice(0, 100) ?? null}, next_look_at = ${f.nextLookAt}, updated_at = ${now}
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and part = ${part}`
}

/** Nobody listens now, because the tasks are off or wait for something: what happens until then is not news to them. */
export async function keepIdle(tx: OrgTx, { repositoryId, part }: LookKey, nextLookAt: Date, now: Date): Promise<void> {
  await tx.named('cowork.repository_look_idle')`
    update cowork_repository_looks set looked_at = ${now}, seen = null, told = null, hints = null, asked_at = null, leased_until = null, failures = 0, problem = null, problem_about = null, next_look_at = ${nextLookAt}, updated_at = ${now}
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and part = ${part}`
}

/** Ends the looks at a part that no trigger of any task names any more. True: it did. */
export async function dropLook(tx: OrgTx, { repositoryId, part }: LookKey): Promise<boolean> {
  const gone = await tx.named('cowork.repository_look_drop')<{ part: string }>`
    delete from cowork_repository_looks l where l.org_id = ${tx.orgId} and l.repository_id = ${repositoryId} and l.part = ${part}
      and not exists (select 1 from cowork_task_starts s where s.org_id = l.org_id and s.source_id = l.repository_id and s.event = any(${textArray(typesOf(part))}::text[]) and s.kind = 'trigger')
    returning part`
  return gone.length > 0
}

const SWEPT = 500
/** The looks whose time has come, of all organisations, those that wait longest first. */
export const dueLooks = (db: Db, now: Date): Promise<Array<LookKey & { orgId: string }>> =>
  db.system(
    'retention.sweep',
    async (tx) => await tx.named('cowork.repository_looks_due')<LookKey & { orgId: string }>`
      select l.org_id as "orgId", l.repository_id as "repositoryId", l.part from cowork_repository_looks l
      where next_look_at <= ${now} and (leased_until is null or leased_until < ${now}) and ${isOpenOrg(tx, tx.fragment`l.org_id`)} order by next_look_at limit ${SWEPT}`,
    { name: 'cowork.repository_looks_due' },
  )

/** What the page says of the looks behind a trigger. */
export interface LookState extends LookKey {
  lookedAt: Date | null
  problem: LookProblem | null
  about: string | null
  missedFrom: Date | null
  missedTo: Date | null
}
/** A time that was left out is told for so long. */
const TOLD_DAYS = 7
export async function looksOf(tx: OrgTx, repositoryIds: readonly string[], now: Date): Promise<LookState[]> {
  if (repositoryIds.length === 0) return []
  return await tx.named('cowork.repository_look_states')<LookState>`
    select repository_id as "repositoryId", part, looked_at as "lookedAt", case when failures >= 2 or problem in ('refused', 'gone') then problem end as problem, problem_about as about,
      case when missed_to > ${new Date(now.getTime() - TOLD_DAYS * 86_400_000)} then missed_from end as "missedFrom", missed_to as "missedTo"
    from cowork_repository_looks where org_id = ${tx.orgId} and repository_id = any(${textArray(repositoryIds)}::uuid[])`
}
