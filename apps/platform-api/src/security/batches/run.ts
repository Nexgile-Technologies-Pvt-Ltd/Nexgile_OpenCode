/**
 * "Repair in groups" at work (SCN-3): somebody starts a group once, and its pull requests are made one after the other, at most so many open at once as the
 * organisation chose. Each one is a repair like any other (findings/repair.ts), with the rights that the person has when it begins, not when they pressed.
 *
 * A pull request takes its place in the same transaction in which its thread is made. So two copies of the platform make none twice and none too many, and one that
 * is killed leaves either both or neither.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { RepairGroups, StartRepairBatchBody } from '@nexgile/platform-client'
import { isQualityArea } from '@nexgile/shared/security-scan/quality-kinds'
import { isOpenOrg } from '../../authz/halted.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { OpenRepositories } from '../findings/access.ts'
import { titleOfKind } from '../findings/csv.ts'
import { entryLine, measuredTaskOf, NEXT_JOB, ONE_PULL_REQUEST, type RepairOfGroup, startRepair, type WeakRow, whatTheySay } from '../findings/repair.ts'
import { wordsOf } from '../findings/repair-words.ts'
import { REPAIRS_AT_ONCE, readSettings } from '../findings/store.ts'
import { byWhom, type FindingsEnv } from '../findings/take.ts'
import type { FindingActor } from '../findings/types.ts'
import { type Chosen, closesOf, type Group, type GroupPackage, groupsOf } from './groups.ts'
import { type BatchRow, followRepairs, groupable, heldBy, holdBatches, insertBatch, leaveOut, nextPiece, openBatchOf, openNow, type PieceRow } from './store.ts'

export const BATCH_LIMITS = {
  /** Groups that are shown, and packages in one. */
  groups: 50,
  packages: 200,
  /** Starts that are not over. */
  open: 20,
  /** Pull requests that one job begins, and until it looks again after a limit of the organisation. */
  begins: 20,
  againMs: 10 * 60_000,
} as const

export interface BatchesEnv {
  app: Pick<AppDeps, 'config' | 'db'>
  queue: JobQueue
  logger: Logger
  now: () => number
  findings: FindingsEnv
  /** Which of the repositories with findings they may open now. */
  openFor: (orgId: string, userId: string) => Promise<OpenRepositories>
  /** Whether they may let an agent repair something now: a member who may write, where threads start from outside. */
  mayRepair: (orgId: string, userId: string) => Promise<boolean>
}

const REASON = (error: unknown): unknown => (error instanceof ApiError ? (error.details as { reason?: unknown } | undefined)?.reason : null)

const packageJson = ({ findings, files, from, ...one }: GroupPackage) => ({ ...one, from: from.slice(0, 20), files, findings: findings.length })

export function groupsJson({ groups, noFix }: { groups: readonly Group[]; noFix: readonly GroupPackage[] }): Pick<RepairGroups, 'items' | 'noFix'> {
  return {
    items: groups.slice(0, BATCH_LIMITS.groups).map((group) => {
      const packages = group.pieces.flatMap((piece) => piece.packages)
      const files = new Set(group.findings.map(({ path, repository }) => `${repository.id}:${path ?? ''}`))
      const severities = { critical: 0, high: 0, medium: 0, low: 0 }
      for (const { severity } of group.findings) severities[severity]++
      return {
        key: group.key, what: group.what, area: group.area, kind: group.kind, rule: group.rule, worst: group.worst, findings: group.findings.length, closes: closesOf(group.findings).slice(0, 50),
        // the same package in three repositories is one package
        size: group.what === 'packages' ? new Set(packages.map((one) => `${one.ecosystem}:${one.name}`)).size : files.size,
        repositories: [...new Map(group.pieces.map(({ repository }) => [repository.id, repository])).values()].slice(0, 200), pullRequests: group.pieces.length, packages: packages.slice(0, BATCH_LIMITS.packages).map(packageJson), severities,
      }
    }),
    noFix: noFix.slice(0, BATCH_LIMITS.packages).map(packageJson),
  }
}

/** What could be started now. */
export async function offer(tx: OrgTx, open: OpenRepositories, { key, area, ...chosen }: Chosen & { key?: string | undefined; area?: string | undefined }, mayStart: boolean): Promise<RepairGroups> {
  const found = groupsOf(await groupable(tx, open, area), chosen)
  return { ...groupsJson({ ...found, groups: key === undefined ? found.groups : found.groups.filter((group) => group.key === key) }), atOnce: (await readSettings(tx)).repairsAtOnce ?? REPAIRS_AT_ONCE, openNow: await openNow(tx), mayStart }
}

/** The other searches' findings are grouped as `speed:query_in_loop` (findings/clean.ts); every other key is of what is about security. */
function areaOf(key: string): string | undefined {
  const [area] = key.split(':', 1)
  return isQualityArea(area!) ? area : undefined
}

/** Starts a group; answers the id of the start. Whoever presses twice, or at the same moment as somebody else, gets the one that is there. */
export async function startBatch(env: BatchesEnv, orgId: string, actor: FindingActor, open: OpenRepositories, body: StartRepairBatchBody): Promise<string> {
  const { key, from = 'low', most = 100, note } = body
  return startGroup(env, orgId, actor, note ?? null, async (tx) => {
    const group = groupsOf(await groupable(tx, open, areaOf(key)), { from, most }).groups.find((one) => one.key === key)
    if (group) return { group }
    const theirs = await openBatchOf(tx, key)
    return theirs ? { batchId: theirs } : null
  })
}

/** Starts what `choose` finds in the same transaction, in which nobody else starts something; or answers with the start that it found. */
export async function startGroup(env: BatchesEnv, orgId: string, actor: FindingActor, note: string | null, choose: (tx: OrgTx, now: Date) => Promise<{ group: Group } | { batchId: string } | null>): Promise<string> {
  return env.app.db.withOrg(
    orgId,
    async (tx) => {
      await holdBatches(tx)
      const now = new Date(env.now())
      await followRepairs(tx, now)
      const chosen = await choose(tx, now)
      if (!chosen) throw new ApiError('conflict', 'Nothing of this group is open any more, or somebody repairs it already.', { details: { reason: 'nothing_left' } })
      if ('batchId' in chosen) return chosen.batchId
      const { group } = chosen
      const [started] = await tx.named('security.batches_count')<{ n: number }>`select count(*)::int as n from security_batches where org_id = ${orgId} and ended_at is null`
      if (started!.n >= BATCH_LIMITS.open) throw new ApiError('limit_reached', `At most ${BATCH_LIMITS.open} groups are repaired at the same time.`, { details: { limit: 'repair_batches', max: BATCH_LIMITS.open } })
      const id = Bun.randomUUIDv7()
      await insertBatch(tx, { id, what: group.what, groupKey: group.key, area: group.area, kind: group.kind, rule: group.rule, note, askedBy: actor.userId }, group.pieces, now)
      await env.findings.audit.record(
        { action: 'security.batch_started', orgId, target: { type: 'organization', id: orgId }, outcome: 'success', details: { batchId: id, group: group.key.slice(0, 200), pullRequests: group.pieces.length, findings: group.findings.length }, ...byWhom(actor) },
        tx,
      )
      await env.queue.enqueue({ kind: NEXT_JOB, orgId, payload: {}, maxAttempts: 5, isSoon: true }, tx)
      return id
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'security.batch_start' },
  )
}

/** No further pull request of it begins. Those that are open stay: each has its thread, which somebody can stop there. */
export async function stopBatch(env: BatchesEnv, orgId: string, actor: FindingActor, id: string): Promise<void> {
  await env.app.db.withOrg(
    orgId,
    async (tx) => {
      await holdBatches(tx)
      const now = new Date(env.now())
      const [row] = await tx.named('security.batch_stop')<{ id: string }>`update security_batches set stopped_at = ${now}, stopped_by = ${actor.userId} where org_id = ${orgId} and id = ${id} and ended_at is null and stopped_at is null returning id`
      if (!row) return
      const left = await tx.named('security.batch_stop_waiting')<{ n: number }>`update security_batch_pieces set state = 'ended', outcome = 'left_out', why = 'stopped', changed_at = ${now} where org_id = ${orgId} and batch_id = ${id} and state = 'waiting' returning n`
      await followRepairs(tx, now)
      await env.findings.audit.record({ action: 'security.batch_stopped', orgId, target: { type: 'organization', id: orgId }, outcome: 'success', details: { batchId: id, leftOut: left.length }, ...byWhom(actor) }, tx)
    },
    { ...(actor.userId ? { userId: actor.userId } : {}), name: 'security.batch_stop' },
  )
}

/** The places are taken: another copy of the platform was faster. */
class NoPlace extends Error {
  override name = 'NoPlace'
}

/** Begins what may begin now; answers how many pull requests that were. */
export async function beginNext(env: BatchesEnv, orgId: string, signal?: AbortSignal): Promise<number> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.app.db.withOrg(orgId, work, { name })
  let begun = 0
  if (!env.findings.isOn(orgId)) return 0
  while (begun < BATCH_LIMITS.begins && !signal?.aborted) {
    const next = await inOrg('security.batch_look', async (tx) => {
      await holdBatches(tx)
      await followRepairs(tx, new Date(env.now()))
      const found = await nextPiece(tx)
      const isFull = found !== null && (await openNow(tx)) >= (await readSettings(tx)).repairsAtOnce
      await heldBy(tx, isFull ? 'open' : null)
      return isFull ? null : found
    })
    if (!next) return begun
    try {
      const why = await begin(env, orgId, next)
      if (why === null) begun++
      else await inOrg('security.batch_left_out', (tx) => leaveOut(tx, new Date(env.now()), next.piece, why))
    } catch (error) {
      if (error instanceof NoPlace) return begun
      if (!(error instanceof ApiError)) throw error
      // a limit of the organisation holds for the next one too; a person sees it, and it goes on by itself
      env.logger.info('A pull request of a group does not begin now', { event: 'security.batch.held', org_id: orgId, batch_id: next.batch.id, code: error.code })
      await inOrg('security.batch_held', async (tx) => {
        await heldBy(tx, error.status >= 500 ? 'refused' : 'limit')
        await env.queue.enqueue({ kind: NEXT_JOB, orgId, payload: {}, maxAttempts: 5, runAt: new Date(env.now() + BATCH_LIMITS.againMs) }, tx)
      })
      return begun
    }
  }
  return begun
}

/** Organisations in which something waits, and nothing holds it that was looked at a moment ago. */
export const orgsWithBatches = ({ app, now }: BatchesEnv): Promise<string[]> =>
  app.db.system(
    'security.findings',
    async (tx) =>
      (await tx.named('security.batches_due')<{ orgId: string }>`
        select b.org_id as "orgId" from security_batches b where ${isOpenOrg(tx, tx.fragment`b.org_id`)} and b.ended_at is null and (b.held_by is null or b.held_by = 'open' or b.asked_at < ${new Date(now() - BATCH_LIMITS.againMs)}) group by b.org_id order by b.org_id limit 1000`).map(({ orgId }) => orgId),
    { name: 'security.batches_due' },
  )

type LeftOut = 'no_right' | 'no_repository' | 'not_open' | 'refused'
/** Another moment may let it begin. */
const LATER: ReadonlySet<string> = new Set(['quota_exceeded', 'rate_limited', 'limit_reached', 'org_suspended', 'own_key_refused'])

/** One pull request begins. Answers why it never will, or null. */
async function begin(env: BatchesEnv, orgId: string, { batch, piece }: { batch: BatchRow; piece: PieceRow }): Promise<LeftOut | null> {
  const userId = batch.askedBy
  if (userId === null || !(await env.mayRepair(orgId, userId))) return 'no_right'
  const open = await env.openFor(orgId, userId)
  if (open.ids !== null && !open.ids.includes(piece.repositoryId)) return 'no_repository'
  const findings = await env.app.db.withOrg(
    orgId,
    (tx) => tx.named('security.batch_findings')<{ id: string; version: number }>`
      select id, version from security_findings where org_id = ${orgId} and repository_id = ${piece.repositoryId} and state in ('new', 'confirmed') and id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(piece.findings)}::text::jsonb))) order by id`,
    { userId, name: 'security.batch_findings' },
  )
  if (findings.length === 0) return 'not_open'
  const group = {
    ...(batch.what === 'packages' ? raising(piece, batch.note) : repairing(batch, findings.length)),
    async within(tx: OrgTx, repairId: string) {
      await holdBatches(tx)
      if ((await openNow(tx)) >= (await readSettings(tx)).repairsAtOnce) throw new NoPlace()
      const [mine] = await tx.named('security.batch_begin')<{ n: number }>`
        update security_batch_pieces set state = 'working', repair_id = ${repairId}, changed_at = ${new Date(env.now())} where org_id = ${orgId} and batch_id = ${piece.batchId} and n = ${piece.n} and state = 'waiting' returning n`
      if (!mine) throw new NoPlace()
    },
  }
  try {
    await startRepair(env.app, env.findings, open, { orgId, userId, actor: { userId, audit: { type: 'user', id: userId } }, request: undefined }, { findings, ...(batch.note ? { note: batch.note } : {}) }, group)
    return null
  } catch (error) {
    if (!(error instanceof ApiError) || error.status >= 500 || LATER.has(error.code)) throw error
    env.logger.info('A pull request of a group was left out', { event: 'security.batch.left_out', org_id: orgId, batch_id: batch.id, code: error.code, reason: String(REASON(error) ?? '') })
    return error.code === 'forbidden' || error.code === 'feature_disabled' ? 'no_right' : error.code === 'not_found' ? 'no_repository' : REASON(error) === 'not_open' || REASON(error) === 'in_repair' || REASON(error) === 'changed' ? 'not_open' : 'refused'
  }
}

// ── what the agent is told ──────────────────────────────────────────────────

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : `${n} ${many}`)

/** Names of packages and their versions come from scanners: they are in the text that comes along, which asks for nothing. */
function raising({ packages }: PieceRow, note: string | null): Omit<RepairOfGroup, 'within'> {
  const n = packages.length
  const [it, them] = n === 1 ? ['the package', 'it'] : [`the ${n} packages`, 'them']
  return {
    title: `Repair: raise ${plural(n, 'a package', 'packages')} with known weaknesses`,
    task: [
      `Raise ${it} in the list "Packages" that came along below, because the version that is there has known weaknesses. You start from the branch on which ${n === 1 ? 'it is' : 'they are'}.`,
      '',
      `1. Look first which version is there now, and where from: a package may be asked for by the program itself or by another package. Raise what the program asks for; when only another package brings ${them}, raise that one, or say the version as this ecosystem does it (overrides, resolutions, constraints).`,
      ...(packages.some(({ to }) => to !== null) ? ['2. Take the version of the list. It is the smallest one that repairs every entry. Take a higher one only when that one cannot be installed, and say so.'] : []),
      ...(packages.some(({ to }) => to === null) ? [`${packages.every(({ to }) => to === null) ? '2. ' : '   '}Where the list names no version, nobody knows one without the weakness. Look for a version that is not named there, newer or older; when there is none, take the package out and use something else that the repository has already, or say in your report what a person has to decide.`] : []),
      '3. Change the file that names the package and every lock file that belongs to it, with the tool of the ecosystem and never by hand. Use the registry that the repository is set up with, also when it is a private one.',
      '4. Read what changed between the two versions where the package says it, and look whether this program uses something of that. Repair what breaks.',
      '5. Run the build and the tests of the repository. Tests that failed before you began are not yours: say which ones they are.',
      `6. When a test fails because of the new version and you cannot repair it: leave the pull request a draft, and begin its text with the sentence that the tests fail, with which ones and why. Never offer it as finished.`,
      `7. When a package cannot be raised, because another one does not allow it, or the registry does not have the version: leave it as it is and say why in one sentence, in your report${n === 1 ? '' : ' and in the pull request'}.`,
      '',
      'Change nothing else, and do not switch a check off. Put everything into one pull request into the branch that you started from. Its text says for each package from which version to which it was raised, what else changed with it, which tests ran, and which entries of the list it closes.',
      ...whatTheySay(note),
    ].join('\n'),
    context: (rows) => listed(packages, rows),
  }
}

const MOST_LINES = 90_000
function listed(packages: PieceRow['packages'], rows: readonly WeakRow[]): Array<{ title: string; text: string }> {
  const of = (one: PieceRow['packages'][number]) => rows.filter(({ dependency: d }) => d?.ecosystem === one.ecosystem && d.name === one.name)
  const text = packages.filter((one) => of(one).length > 0).map((one) => {
    const mine = of(one)
    const entries = [...new Set(mine.flatMap((row) => row.entries.map(entryLine)))]
    const known = [...new Set(mine.flatMap((row) => row.advisories))]
    return [
      `${one.name} (${one.ecosystem}): from ${one.from.join(', ')} ${one.to === null ? 'to a version without the weakness, which nobody named' : `to ${one.to}`}`,
      ...(one.files.length > 0 ? [`Files: ${one.files.join(', ')}`] : []),
      ...(known.length > 0 ? [`Known as: ${known.slice(0, 40).join(', ')}`] : []),
      ...(entries.length > 0 ? ['Entries:', ...entries.slice(0, 40)] : []),
    ].join('\n')
  })
  return [{ title: 'Packages', text: text.join('\n\n').slice(0, MOST_LINES) }]
}

function repairing({ area, kind, note }: BatchRow, count: number): Omit<RepairOfGroup, 'within'> {
  const what = area && kind && kind !== 'other' ? titleOfKind(area, kind) : 'one rule'
  const words = area === null ? null : wordsOf(area)
  if (words) return { title: `Repair: ${what}, in ${plural(count, 'one place', 'places')}`, task: measuredTaskOf(words, count, note) }
  return {
    title: `Repair: ${what}, in ${plural(count, 'one place', 'places')}`,
    task: [
      `The same mistake stands in ${plural(count, 'one place', 'places')} of this repository. Each came along below, with its file and line. You start from the branch on which they are.`,
      '',
      '1. Look at some of them first, and decide on one way to repair this kind of mistake, the one that this repository uses elsewhere if there is one. Make a small helper when that is less to read than the same lines again and again.',
      '2. Go through all of them. Check for each whether it holds: can somebody reach these lines with a value of their own? If it holds, repair it in that way. If it does not, change nothing there, and say why in your report.',
      '3. Add a test that fails without the repair, where the repository has tests: one for the way itself, and one for each place that differs from the others. It uses made-up values, never a real address, key or name.',
      '4. Run the build and the tests. When a test fails because of your change and you cannot repair it: leave the pull request a draft, and begin its text with the sentence that the tests fail, with which ones and why. Never offer it as finished.',
      '',
      ONE_PULL_REQUEST,
      ...whatTheySay(note),
    ].join('\n'),
  }
}
