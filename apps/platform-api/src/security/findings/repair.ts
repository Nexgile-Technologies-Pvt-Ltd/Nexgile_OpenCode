/**
 * An agent repairs security findings (SCN-1): the button "Repair".
 *
 * It is a thread from outside like any other (DOR-1, cowork/threads): with the rights of the person who asked, in a workspace of theirs, under the limits
 * of the organisation, behind `cloud.start_outside`. It starts from the branch on which the findings are and offers its repair, with a test, as a pull
 * request into that branch. Nobody but a person merges.
 *
 * What was found comes along as text that asks for nothing: a scanner or a stranger may have written it.
 *
 * The findings follow the thread and its pull request by themselves:
 * - They are `in_repair` while the thread works, and after that while its pull request is open.
 * - Merged: they are repaired, and what still has them on another branch is open. Closed, or ended without one: they are open again.
 * - A thread that goes on after its end, or opens its pull request late, has them in repair again.
 * One repair at a time for a finding: who asks while one works gets that one.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { CODE_FINDING_LIMITS as L, COWORK_THREAD_LIMITS, type CodeAmount, type CodeFinding, type CodeFindingSeverity, type CodeFindingState, type CodeFindingRepair, type CoworkThread } from '@nexgile/platform-client'
import { IN_TX, onThreadChange, startThread, type DoorCaller } from '../../cowork/threads/service.ts'
import { hasEnded, linkOf, measuredMark, type ThreadRow } from '../../cowork/threads/store.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { placeFor } from '../../modules/runners/access.ts'
import type { OpenRepositories } from './access.ts'
import { titleOfKind } from './csv.ts'
import { type AreaWords, wordsOf } from './repair-words.ts'
import { amountText, openFindings, personOf, type PersonRef } from './rows.ts'
import { settle } from './settle.ts'
import { isOpen } from './states.ts'
import { byWhom, type FindingsEnv, holdRepository, newEvent, writeEvents } from './take.ts'
import type { Dependency, FindingActor } from './types.ts'

const DOOR = 'security'
export const REPAIR_OVER_JOB = 'security.repair_over'
export const NEXT_JOB = 'security.batch_next'
export const NAME_JOB = 'security.repair_names'
/** A thread says that it is done before the platform hears of its pull request: so long nothing is decided. */
export const PULL_REQUEST_LATE_MS = 60_000
const no = (reason: string, sentence: string, more: Record<string, unknown> = {}) => new ApiError('conflict', sentence, { details: { reason, ...more } })

export interface WeakRow {
  id: string
  version: number
  state: CodeFindingState
  repositoryId: string
  repositoryName: string
  defaultBranch: string | null
  orgSlug: string
  area: string
  kind: string
  cwe: number[]
  severity: CodeFindingSeverity
  title: string
  path: string | null
  startLine: number | null
  endLine: number | null
  code: { startLine: number; lines: string[] } | null
  description: string | null
  steps: string[]
  proposal: string | null
  dependency: Dependency | null
  amount: CodeAmount | null
  advisories: string[]
  branches: string[]
  /** What of other scanners it is, and still open there. */
  entries: Array<{ source: string; number: string | null; url: string | null }>
  /** The repair that has not ended. */
  repairId: string | null
}

/** Somebody starts several repairs with one press (batches): what the thread is told besides, and what is written with its beginning. */
export interface RepairOfGroup {
  title: string
  task: string
  /** Left out: each finding by itself. */
  context?: (rows: readonly WeakRow[]) => Array<{ title: string; text: string }>
  within: (tx: OrgTx, repairId: string) => Promise<void>
}

const weakOnes = (tx: OrgTx, open: OpenRepositories, ids: readonly string[]) => tx.named('security.repair_findings')<WeakRow>`
  select f.id, f.version, f.state, f.repository_id as "repositoryId", r.full_name as "repositoryName", r.default_branch as "defaultBranch", (select o.slug from organizations o where o.id = f.org_id) as "orgSlug",
    f.area, f.kind, to_jsonb(f.cwe) as cwe, f.severity, f.title, f.path, f.start_line as "startLine", f.end_line as "endLine", f.code, f.description, to_jsonb(f.steps) as steps, f.proposal, f.dependency, f.amount, to_jsonb(f.advisories) as advisories,
    (select coalesce(jsonb_agg(distinct p.branch), '[]') from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and p.gone_at is null) as branches,
    (select coalesce(jsonb_agg(jsonb_build_object('source', s.name, 'number', e.number, 'url', e.url) order by s.name, e.key), '[]') from security_source_entries e
      join security_source_projects p on p.org_id = e.org_id and p.id = e.project_id join security_sources s on s.org_id = p.org_id and s.id = p.source_id
      where e.org_id = f.org_id and e.finding_id = f.id and e.state = 'open') as entries,
    (select s.id from security_repair_findings l join security_repairs s on s.org_id = l.org_id and s.id = l.repair_id where l.org_id = f.org_id and l.finding_id = f.id and s.ended_at is null order by s.asked_at desc limit 1) as "repairId"
  from ${openFindings(tx, open)} and f.id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) order by f.severity_rank, f.path, f.start_line, f.id`

export interface AskedRepair {
  findings: ReadonlyArray<{ id: string; version: number }>
  note?: string
}

/** The repair that works on all of these already, or the findings when one may begin. */
function checked(rows: readonly WeakRow[], asked: AskedRepair): string | null {
  if (rows.length !== asked.findings.length) throw new ApiError('not_found')
  if (new Set(rows.map((row) => row.repositoryId)).size > 1) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.findings', message: 'are of more than one repository' }] })
  if (new Set(rows.map(({ area }) => (wordsOf(area) ? area : ''))).size > 1) throw no('different_areas', 'These findings are of different kinds, and each kind is repaired in its own way. Let each be repaired by itself.')
  const [first] = rows
  if (first!.repairId !== null && rows.every((row) => row.state === 'in_repair' && row.repairId === first!.repairId)) return first!.repairId
  const versions = new Map(asked.findings.map(({ id, version }) => [id, version]))
  for (const { id, state, repairId, version } of rows) {
    if (repairId !== null) throw no('in_repair', 'A thread repairs this finding now.', { findingId: id })
    if (!isOpen(state)) throw no('not_open', 'Somebody closed this finding. Open it again first.', { findingId: id })
    if (version !== versions.get(id)) throw no('changed', 'Somebody else said something about this finding, or a search changed it. Look at it again.', { findingId: id, version })
  }
  return null
}

/** The branch on which all of them are, the default branch first. */
function branchOf(rows: readonly WeakRow[]): string {
  const shared = rows[0]!.branches.filter((branch) => rows.every((row) => row.branches.includes(branch))).sort()
  const branch = shared.find((one) => one === rows[0]!.defaultBranch) ?? shared[0]
  if (!branch) throw no('different_branches', 'These findings are on different branches. Let each branch be repaired by itself.')
  return branch
}

/** Starts the thread, or finds the one that works on these findings already; answers the id of the repair. What is refused is an `ApiError` whose sentence a person can read. */
export async function startRepair(
  deps: Pick<AppDeps, 'config' | 'db'>,
  env: FindingsEnv,
  open: OpenRepositories,
  who: { orgId: string; userId: string; actor: FindingActor; request: DoorCaller['request'] },
  asked: AskedRepair,
  group?: RepairOfGroup,
): Promise<string> {
  const { orgId, userId, actor } = who
  const ids = asked.findings.map(({ id }) => id)
  if (new Set(ids).size !== ids.length) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.findings', message: 'names one finding twice' }] })
  const rows = await deps.db.withOrg(orgId, (tx) => weakOnes(tx, open, ids), { userId, name: 'security.repair_look' })
  const known = checked(rows, asked)
  if (known) return known
  const { repositoryId, repositoryName, orgSlug } = rows[0]!
  const branch = branchOf(rows)
  const { area } = rows[0]!
  const words = wordsOf(area)
  const caller: DoorCaller = {
    orgId, userId, door: DOOR, fromName: repositoryName, fromUrl: `${deps.config.publicOrigin}/o/${encodeURIComponent(orgSlug)}/agents/security${rows.length === 1 ? `/${rows[0]!.id}` : words ? `?area=${area}` : ''}`,
    ...(who.request ? { request: who.request } : {}),
  }
  const start = () =>
    startThread(
      caller,
      {
        // whoever asks for the same at the same moment gets the same thread; a finding that was in repair has another version after it
        key: createHash('sha256').update(asked.findings.map(({ id, version }) => `${id}:${version}`).sort().join(' ')).digest('hex'),
        // the agent reads the title too, so what a scanner wrote is not in it
        title: group ? group.title : rows.length === 1 ? `Repair: ${titleOfKind(rows[0]!.area, rows[0]!.kind)} in ${repositoryName}` : `Repair ${rows.length} findings in ${repositoryName}`,
        task: group?.task ?? (words ? measuredTaskOf(words, rows.length, asked.note) : taskOf(rows.length, asked.note)),
        context: group?.context?.(rows) ?? rows.map((row, n) => ({ title: `Finding ${n + 1} of ${rows.length}`, text: textOf(row, words?.way).slice(0, Math.floor(COWORK_THREAD_LIMITS.context / rows.length) - 200) })),
        repository: repositoryId,
        baseBranch: branch,
        openPullRequest: true,
        ...(words ? { tellsMeasured: true } : {}),
      },
      async (tx, started) => {
        await holdRepository(tx, repositoryId)
        const now = new Date(env.now())
        // somebody may have been faster since the first look
        if (checked(await weakOnes(tx, open, ids), asked) !== null) throw no('in_repair', 'A thread repairs this finding now.')
        const id = Bun.randomUUIDv7()
        await tx.named('security.repair_insert')`
          insert into security_repairs (org_id, id, repository_id, thread_id, branch, asked_by, asked_at) values (${tx.orgId}, ${id}, ${repositoryId}, ${started.id}, ${branch}, ${userId}, ${now})`
        await tx.named('security.repair_insert_findings')`
          insert into security_repair_findings (org_id, repair_id, finding_id, n)
          select ${tx.orgId}::uuid, ${id}::uuid, value::uuid, n from jsonb_array_elements_text(${JSON.stringify(rows.map((row) => row.id))}::text::jsonb) with ordinality as f(value, n)`
        await take(tx, now, ids, { repairId: id }, userId)
        await group?.within(tx, id)
        await env.audit.record({ action: 'security.repair_started', orgId, target: { type: 'repository', id: repositoryId }, outcome: 'success', details: { repairId: id, threadId: started.id, findings: ids.length }, ...byWhom(actor) }, tx)
      },
    )
  let thread: CoworkThread
  try {
    ;({ thread } = await start())
  } catch (error) {
    // somebody else asked at the same moment: theirs works on it
    if (!isTaken(error)) throw error
    const theirs = checked(await deps.db.withOrg(orgId, (tx) => weakOnes(tx, open, ids), { userId, name: 'security.repair_look' }), asked)
    if (theirs) return theirs
    throw error
  }
  const [repair] = await deps.db.withOrg(orgId, (tx) => tx.named('security.repair_of_thread')<{ id: string }>`select id from security_repairs where org_id = ${tx.orgId} and thread_id = ${thread.id}`, { userId, name: 'security.repair_started' })
  if (!repair) throw no('in_repair', 'A thread repairs this finding now.')
  return repair.id
}

/** The key of the thread is that of somebody else's, or their thread has the findings by now. */
function isTaken(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false
  const { reason } = (error.details ?? {}) as { reason?: unknown }
  return reason === 'key_in_use' || reason === 'in_repair' || reason === 'changed'
}

/** These open findings are in repair now. */
async function take(tx: OrgTx, now: Date, ids: readonly string[], details: Record<string, unknown>, by: string | null): Promise<number> {
  const rows = await tx.named('security.repair_take')<{ id: string; from: CodeFindingState }>`
    update security_findings f set state = 'in_repair', state_at = ${now}, state_by = ${by}, state_reason = null, version = f.version + 1, changed_at = ${now}
    from (select id, state from security_findings where org_id = ${tx.orgId} and id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) and state in ('new', 'confirmed') order by id for update) w
    where f.org_id = ${tx.orgId} and f.id = w.id returning f.id, w.state as "from"`
  await writeEvents(tx, rows.map(({ id, from }) => (by ? newEvent(id, now, 'repair', details, { from, to: 'in_repair', by }) : newEvent(id, now, 'state', { ...details, because: 'repair_goes_on' }, { from, to: 'in_repair' }))))
  return rows.length
}

// ── what the agent is told ──────────────────────────────────────────────────

/** Nothing that a scanner or a stranger may have written stands here, not even the name of a file: that is all in the text that comes along. */
export const ONE_PULL_REQUEST =
  'Change nothing else, and do not switch a check off to get rid of a finding. Put everything into one pull request into the branch that you started from. Its text names each finding, what was wrong, how it is repaired, and the test for it, without a way to use the weakness that a reader could copy.'
export const whatTheySay = (note: string | null | undefined): string[] => (note?.trim() ? ['', 'The person who asked for it says:', note.trim().slice(0, L.repairNote)] : [])
/** `- Snyk SNYK-JS-LODASH-1040724: https://…` */
export const entryLine = ({ source, number, url }: WeakRow['entries'][number]): string => `- ${[source, number].filter(Boolean).join(' ')}${url ? `: ${url}` : ''}`

function taskOf(count: number, note: string | undefined): string {
  const it = count === 1 ? 'the security finding' : `the ${count} security findings`
  return [
    `Repair ${it} that came along below, each with its file and line. You start from the branch on which ${count === 1 ? 'it is' : 'they are'}.`,
    '',
    `${count === 1 ? '' : 'For each of them:\n'}1. Look into the code first, and check whether it holds: can somebody reach these lines with a value of their own, and what do they get?`,
    '2. If it holds, repair the cause with the smallest change that does, in the way in which this repository does it elsewhere. A proposed repair is only a proposal: take it when it is right. When the weakness is in a package, raise the package to the nearest version without it, and repair what that breaks.',
    '3. Add a test that fails without the repair, where the repository has tests. It shows the weakness with made-up values, never with a real address, key or name.',
    '4. Look for the same mistake in the lines around it that the same input reaches, and repair it there too.',
    '5. If it does not hold, or is repaired already, change nothing for it, and say why in your report.',
    '',
    ONE_PULL_REQUEST,
    ...whatTheySay(note),
  ].join('\n')
}

/** What is repaired is no weakness: what proves it is a number that a program counted before and after. */
export function measuredTaskOf(words: AreaWords, count: number, note: string | null | undefined): string {
  return [
    `Repair ${words.it(count)} that came along below, each with its file and line. You start from the branch on which ${count === 1 ? 'it is' : 'they are'}.`,
    '',
    ...(count === 1 ? [] : ['For each of them:']),
    ...words.steps.map((step, n) => `${n + 1}. ${step}`),
    '',
    words.ends,
    ...whatTheySay(note),
  ].join('\n')
}

const fenced = (lines: readonly string[]): string => {
  const longest = Math.max(2, ...lines.flatMap((line) => [...line.matchAll(/`+/g)].map(([signs]) => signs.length)))
  return ['`'.repeat(longest + 1), ...lines, '`'.repeat(longest + 1)].join('\n')
}

function textOf(row: WeakRow, way = 'How somebody gets in'): string {
  const { path, startLine, endLine, code, dependency, amount } = row
  return [
    `${row.title}`,
    `Kind: ${titleOfKind(row.area, row.kind)}${row.cwe.length > 0 ? ` (${row.cwe.map((number) => `CWE-${number}`).join(', ')})` : ''}. Severity: ${row.severity}.`,
    ...(path ? [`File: ${path}${startLine === null ? '' : `, line ${startLine}${endLine !== null && endLine !== startLine ? ` to ${endLine}` : ''}`}`] : []),
    ...(dependency ? [`Package: ${dependency.name} ${dependency.version} (${dependency.ecosystem})${dependency.fixedIn ? `, repaired in ${dependency.fixedIn}` : ''}`] : []),
    ...(amount ? [`Counted: ${amountText(amount)}`] : []),
    ...(row.advisories.length > 0 ? [`Known as: ${row.advisories.join(', ')}`] : []),
    ...(row.entries.length > 0 ? [`In the lists of other scanners:\n${row.entries.slice(0, 20).map(entryLine).join('\n')}`] : []),
    ...(row.description ? [row.description] : []),
    ...(code ? [`The lines from ${code.startLine} on, when they were seen last:\n${fenced(code.lines)}`] : []),
    ...(row.steps.length > 0 ? [`${way}:\n${row.steps.map((step, n) => `${n + 1}. ${step}`).join('\n')}`] : []),
    ...(row.proposal ? [`Proposed repair:\n${row.proposal}`] : []),
  ].join('\n\n')
}

// ── how the thread and its pull request stand ───────────────────────────────

interface RepairRow {
  id: string
  repositoryId: string
  branch: string
  prNumber: number | null
  prUrl: string | null
  endedWhy: 'merged' | 'closed' | 'no_change' | null
}
const repairsWhere = (tx: OrgTx, where: ReturnType<OrgTx['fragment']>) => tx.named('security.repairs')<RepairRow>`
  select s.id, s.repository_id as "repositoryId", s.branch, s.pr_number as "prNumber", s.pr_url as "prUrl", s.ended_why as "endedWhy" from security_repairs s where s.org_id = ${tx.orgId} and ${where} order by s.id for update`
const findingsOf = async (tx: OrgTx, repairId: string): Promise<string[]> =>
  (await tx.named('security.repair_of')<{ id: string }>`select finding_id as id from security_repair_findings where org_id = ${tx.orgId} and repair_id = ${repairId} order by finding_id`).map(({ id }) => id)

/** Of several repairs that were started together, so many are open at once: this one makes room (batches/run.ts). */
async function letNextBegin(tx: OrgTx, repairId: string): Promise<void> {
  const [piece] = await tx.named('security.repair_of_batch')<{ n: number }>`select n from security_batch_pieces where org_id = ${tx.orgId} and repair_id = ${repairId} limit 1`
  if (piece) await IN_TX.enqueue({ kind: NEXT_JOB, payload: {}, maxAttempts: 5 }, tx)
}

/** A repair is over: what it repaired is not on `branches` any more when it was merged. Answers how many findings have another state now. */
async function end(tx: OrgTx, now: Date, repair: RepairRow, why: NonNullable<RepairRow['endedWhy']>, { branches = [repair.branch], commit = null }: { branches?: readonly string[]; commit?: string | null } = {}): Promise<number> {
  await tx.named('security.repair_end')`update security_repairs set ended_at = ${now}, ended_why = ${why} where org_id = ${tx.orgId} and id = ${repair.id}`
  await letNextBegin(tx, repair.id)
  const ids = await findingsOf(tx, repair.id)
  if (why !== 'merged') return settle(tx, now, await notInAnother(tx, repair.id, ids), { because: 'repair_ended' }, { endsRepair: true })
  await tx.named('security.repair_merged')`
    update security_finding_places set gone_at = ${now}, gone_why = 'merged' where org_id = ${tx.orgId} and gone_at is null and finding_id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))
      and branch = any(array(select value from jsonb_array_elements_text(${JSON.stringify(branches)}::text::jsonb)))`
  return settle(tx, now, ids, { because: 'merged', branch: branches[0]!, commit }, { endsRepair: true })
}

/** Those that no other repair works on. */
const notInAnother = async (tx: OrgTx, repairId: string, ids: readonly string[]): Promise<string[]> =>
  (await tx.named('security.repair_free')<{ id: string }>`
    select value as id from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb) where not exists (
      select 1 from security_repair_findings l join security_repairs s on s.org_id = l.org_id and s.id = l.repair_id
      where l.org_id = ${tx.orgId} and l.finding_id = value::uuid and s.id <> ${repairId} and s.ended_at is null)`).map(({ id }) => id)

/** The Git host says that a pull request was merged or closed: that of a repair takes its findings along. */
export async function endRepairsOf(tx: OrgTx, now: Date, repositoryId: string, pr: { number: number; branch: string | null; into: string | null; commit: string | null; isMerged: boolean }): Promise<number> {
  await holdRepository(tx, repositoryId)
  let changed = 0
  for (const repair of await repairsWhere(tx, tx.fragment`s.repository_id = ${repositoryId} and s.pr_number = ${pr.number}`)) {
    if (repair.endedWhy === 'merged' || (!pr.isMerged && repair.endedWhy !== null)) continue
    changed += await end(tx, now, repair, pr.isMerged ? 'merged' : 'closed', { branches: [pr.into ?? repair.branch, ...(pr.branch ? [pr.branch] : [])], commit: pr.commit })
  }
  return changed
}

const standing = (row: ThreadRow): string => JSON.stringify([hasEnded(row), row.pullRequest?.url, row.pullRequest?.state, row.measured ? measuredMark(row.measured) : null])

/** The thread of a repair changed. */
async function follow(tx: OrgTx, now: Date, thread: ThreadRow): Promise<void> {
  const [known] = await tx.named('security.repair_repository')<{ repositoryId: string }>`select repository_id as "repositoryId" from security_repairs where org_id = ${tx.orgId} and thread_id = ${thread.id}`
  if (!known) return
  await holdRepository(tx, known.repositoryId)
  const [repair] = await repairsWhere(tx, tx.fragment`s.thread_id = ${thread.id}`)
  if (!repair) return
  // what the runner says is shown as a link: only an address of the web is one
  const pr = thread.pullRequest && /^https?:\/\//i.test(thread.pullRequest.url) ? thread.pullRequest : null
  if (pr && (pr.number !== repair.prNumber || pr.url !== repair.prUrl)) {
    await tx.named('security.repair_pull_request')`update security_repairs set pr_number = ${pr.number}, pr_url = ${pr.url} where org_id = ${tx.orgId} and id = ${repair.id}`
    const [named] = await tx.named('security.repair_has_entries')<{ n: number }>`
      select 1 as n from security_repair_findings l join security_source_entries e on e.org_id = l.org_id and e.finding_id = l.finding_id where l.org_id = ${tx.orgId} and l.repair_id = ${repair.id} limit 1`
    if (named) await IN_TX.enqueue({ kind: NAME_JOB, payload: { repairId: repair.id }, maxAttempts: 6 }, tx)
  }
  // the numbers stay with the repair, also when the thread is deleted
  if (thread.measured?.length) await tx.named('security.repair_measured')`update security_repairs set measured = ${thread.measured}::jsonb where org_id = ${tx.orgId} and id = ${repair.id}`
  if (repair.endedWhy === 'merged') return
  if (pr?.state === 'merged') return void (await end(tx, now, repair, 'merged'))
  const isLive = !hasEnded(thread) || pr?.state === 'open' || pr?.state === 'draft'
  if (!isLive && repair.endedWhy === null && !pr && thread.state === 'finished') {
    return void (await IN_TX.enqueue({ kind: REPAIR_OVER_JOB, payload: { repairId: repair.id }, dedupeKey: `security-repair-over:${repair.id}:${thread.version}`, maxAttempts: 5, runAt: new Date(now.getTime() + PULL_REQUEST_LATE_MS) }, tx))
  }
  if (!isLive) return void (repair.endedWhy === null && (await end(tx, now, repair, pr ? 'closed' : 'no_change')))
  if (repair.endedWhy === null) return
  await tx.named('security.repair_again')`update security_repairs set ended_at = null, ended_why = null where org_id = ${tx.orgId} and id = ${repair.id}`
  await take(tx, now, await notInAnother(tx, repair.id, await findingsOf(tx, repair.id)), { repairId: repair.id }, null)
}

/** Once in each process that changes threads: the findings follow the thread that repairs them, in the transaction of its change. */
export function watchRepairs(now: () => number): () => void {
  return onThreadChange('security.repairs', async (tx, { before, after }) => {
    if (!before || after.door !== DOOR || standing(before) === standing(after)) return
    await follow(tx, new Date(now()), after)
  })
}

/** The thread of this repair said some time ago that it is done: without a pull request the repair is over. Answers how many findings have another state now. */
export async function endWithoutChange(tx: OrgTx, now: Date, repairId: string): Promise<number> {
  const [known] = await tx.named('security.repair_repository_of')<{ repositoryId: string }>`select repository_id as "repositoryId" from security_repairs where org_id = ${tx.orgId} and id = ${repairId}`
  if (!known) return 0
  await holdRepository(tx, known.repositoryId)
  const [repair] = await repairsWhere(tx, tx.fragment`s.id = ${repairId} and s.ended_at is null and s.pr_number is null and exists (select 1 from cowork_threads t where t.org_id = s.org_id and t.id = s.thread_id and t.state = 'finished')`)
  return repair ? end(tx, now, repair, 'no_change') : 0
}

/** Repairs whose thread was deleted before it opened a pull request: nobody works on them any more. */
export async function endLostRepairs(tx: OrgTx, now: Date): Promise<number> {
  const lost = await tx.named('security.repairs_lost')<{ repositoryId: string }>`select distinct repository_id as "repositoryId" from security_repairs where org_id = ${tx.orgId} and ended_at is null and thread_id is null and pr_number is null order by 1`
  let changed = 0
  for (const { repositoryId } of lost) {
    await holdRepository(tx, repositoryId)
    for (const repair of await repairsWhere(tx, tx.fragment`s.repository_id = ${repositoryId} and s.ended_at is null and s.thread_id is null and s.pr_number is null`)) changed += await end(tx, now, repair, 'no_change')
  }
  return changed
}

/** A person says that a finding in repair is open. That holds when its thread has ended or is gone: then its repair is over, whatever became of the pull request. */
export async function leaveRepair(tx: OrgTx, now: Date, findingId: string): Promise<void> {
  const [repair] = await tx.named('security.repair_leave')<{ id: string; isAtWork: boolean }>`
    select s.id, coalesce(t.state not in ('finished', 'failed', 'stopped'), false) as "isAtWork"
    from security_repair_findings l join security_repairs s on s.org_id = l.org_id and s.id = l.repair_id left join cowork_threads t on t.org_id = s.org_id and t.id = s.thread_id
    where l.org_id = ${tx.orgId} and l.finding_id = ${findingId} and s.ended_at is null order by s.asked_at desc limit 1`
  if (repair?.isAtWork) throw no('in_repair', 'A thread repairs this finding now.', { findingId })
  if (!repair) return
  const others = (await findingsOf(tx, repair.id)).filter((id) => id !== findingId)
  await tx.named('security.repair_end')`update security_repairs set ended_at = ${now}, ended_why = 'closed' where org_id = ${tx.orgId} and id = ${repair.id}`
  await letNextBegin(tx, repair.id)
  await settle(tx, now, await notInAnother(tx, repair.id, others), { because: 'repair_ended' }, { endsRepair: true })
}

interface ShownRow {
  id: string
  branch: string
  prNumber: number | null
  prUrl: string | null
  askedBy: PersonRef | null
  askedAt: Date
  ended: CodeFindingRepair['ended']
  findings: number
  threadId: string | null
  threadState: NonNullable<CodeFindingRepair['thread']>['state'] | null
  threadError: string | null
  isUnfinished: boolean
  measured: CodeFindingRepair['measured']
  orgSlug: string
  workspaceId: string | null
  runnerProjectSlug: string | null
  runnerThreadId: string | null
}

/** The newest repair of a finding, or one by its id. The link to the thread is there for whoever may open its workspace. */
export async function readRepair(tx: OrgTx, which: { findingId: string } | { id: string }, viewer: { userId: string | null; publicUrl: string }): Promise<CodeFinding['repair']> {
  const one = 'id' in which ? tx.fragment`s.id = ${which.id}` : tx.fragment`s.id = (
    select n.id from security_repair_findings l join security_repairs n on n.org_id = l.org_id and n.id = l.repair_id where l.org_id = ${tx.orgId} and l.finding_id = ${which.findingId} order by n.asked_at desc, n.id desc limit 1)`
  const [row] = await tx.named('security.repair_shown')<ShownRow>`
    select s.id, s.branch, s.pr_number as "prNumber", s.pr_url as "prUrl", ${personOf(tx, tx.fragment`s.asked_by`)} as "askedBy", s.asked_at as "askedAt", s.ended_why as ended,
      (select count(*)::integer from security_repair_findings l where l.org_id = s.org_id and l.repair_id = s.id) as findings,
      (select coalesce(jsonb_agg((m.one - 'finding') || jsonb_build_object('findingId', l.finding_id) order by m.at), '[]') from jsonb_array_elements(s.measured) with ordinality as m(one, at)
        left join security_repair_findings l on l.org_id = s.org_id and l.repair_id = s.id and l.n = (m.one ->> 'finding')::integer) as measured,
      t.id as "threadId", t.state as "threadState", t.error_message as "threadError", coalesce(t.state in ('finished', 'failed', 'stopped') and (t.pr_state = 'draft' or t.pr_checks = 'failing'), false) as "isUnfinished", (select o.slug from organizations o where o.id = s.org_id) as "orgSlug", t.workspace_id as "workspaceId", t.runner_project_slug as "runnerProjectSlug", t.runner_thread_id as "runnerThreadId"
    from security_repairs s left join cowork_threads t on t.org_id = s.org_id and t.id = s.thread_id where s.org_id = ${tx.orgId} and ${one}`
  if (!row) return null
  const { threadId, workspaceId } = row
  const mayOpen = threadId !== null && viewer.userId !== null && (await placeFor(tx, workspaceId!, viewer.userId)) !== null
  return {
    id: row.id,
    thread: threadId === null ? null : { id: threadId, state: row.threadState!, link: mayOpen ? linkOf({ state: row.threadState!, orgSlug: row.orgSlug, workspaceId: workspaceId!, runnerProjectSlug: row.runnerProjectSlug, runnerThreadId: row.runnerThreadId }, viewer.publicUrl) : null, error: mayOpen && row.threadState === 'failed' ? row.threadError?.slice(0, 2_000) || null : null },
    pullRequest: row.prNumber === null ? null : { number: row.prNumber, url: row.prUrl! },
    isUnfinished: row.ended === null && row.prNumber !== null && row.isUnfinished,
    branch: row.branch,
    askedBy: row.askedBy,
    askedAt: row.askedAt.toISOString(),
    ended: row.ended,
    findings: Math.max(1, row.findings),
    measured: row.measured,
  }
}
