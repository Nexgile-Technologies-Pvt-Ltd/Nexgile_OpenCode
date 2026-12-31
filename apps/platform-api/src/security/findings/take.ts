/**
 * `addFindings` (SCN-1): the one way into the list, for every source. It compares what a source brings with what the repository has (match.ts),
 * joins doubles, opens again what is back, and closes what a look at the whole place does not find any more. It happens in one transaction and,
 * for one repository, one after the other: a search that breaks off changes nothing, and two at the same moment make one entry.
 *
 * Whoever calls it has checked that the person or the program may do it. docs/cloud/security-findings.md#for-developers has an example.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_FINDING_LIMITS, type CodeFindingSeverity, type CodeFindingSourceKind, type CodeFindingState } from '@nexgile/platform-client'
import { isQualityArea } from '@nexgile/shared/security-scan/quality-kinds'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { type CleanFinding, cleanFinding, withoutSecrets } from './clean.ts'
import { joinDoubles, type Known, type Look, matchFindings } from './match.ts'
import { isOpen, isQuiet, stateAfter } from './states.ts'
import type { ScannedRepository } from './code.ts'
import type { Dependency, FindingActor, Source, TakeIn, TakenFinding, TakenIn } from './types.ts'

export interface FindingsEnv {
  audit: AuditSink
  now: () => number
  /** `cloud.findings` for the organisation: while it is off, nothing comes into the list. */
  isOn: (orgId: string) => boolean
  /** Told of new ones, in the transaction of the take-in (tell.ts). */
  tell: (tx: OrgTx, news: NewFindings) => Promise<void>
  /** Somebody said where these stand, or accepted ones are over: other scanners hear of it (sources/said.ts), in the same transaction. */
  said?: (tx: OrgTx, ids: readonly string[]) => Promise<void>
}

export interface NewFindings {
  /** Somebody looked, or an accepted one is over. */
  why: 'taken' | 'accepted_over'
  /** Whoever brought them knows already. */
  by: string | null
  repository: { id: string; fullName: string }
  /** Seen for the first time, back after a repair, or not accepted any more. */
  findings: Array<{ id: string; severity: CodeFindingSeverity; area: string }>
}

export const FINDINGS_FLAG = 'cloud.findings' as const

/** Rows that one statement writes. */
const AT_ONCE = 1_000
/** Whoever reads the code itself knows better what is wrong than a scanner with a fixed text. */
const READS_CODE: ReadonlySet<CodeFindingSourceKind> = new Set(['own_scan', 'review', 'attack_test', 'agent', 'person'])
const RANK: Record<CodeFindingSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 }
export const sourceKey = (source: { kind: string; name: string }): string => `${source.kind}:${source.name}`

interface Place {
  kind: CodeFindingSourceKind
  name: string
  branch: string
  ref: string | null
  key: string | null
  rule: string | null
  path: string | null
  firstSeenAt: string
  lastSeenAt: string
  goneAt: string | null
  goneWhy: 'scan' | 'merged' | 'branch' | 'taken_out' | null
}

export interface KnownFinding extends Omit<Known, 'seenBy'> {
  severity: CodeFindingSeverity
  isSeveritySet: boolean
  description: string | null
  proposal: string | null
  hasSteps: boolean
  hasCode: boolean
  toldBy: string
  state: CodeFindingState
  openState: 'new' | 'confirmed'
  acceptedEndsAt: Date | null
  closedAt: Date | null
  places: Place[]
}

interface KnownRow {
  id: string
  area: string
  kind: string
  path: string | null
  startLine: number | null
  endLine: number | null
  printExact: string | null
  printAnchor: number[]
  printContext: number[]
  dependency: Dependency | null
  advisories: string[]
  severity: CodeFindingSeverity
  isSeveritySet: boolean
  hasDescription: boolean
  hasProposal: boolean
  hasSteps: boolean
  hasCode: boolean
  toldBy: string
  state: CodeFindingState
  openState: 'new' | 'confirmed'
  acceptedEndsAt: Date | null
  closedAt: Date | null
  places: Place[]
}

/** Who did it, for a row of the audit log. */
export const byWhom = ({ audit, meta }: FindingActor) => ({ actor: audit, requestId: meta?.requestId ?? null, ip: meta?.ip ?? null, userAgent: meta?.userAgent ?? null })

/** One after the other for a repository: take-ins, and what people say about its findings. */
export async function holdRepository(tx: OrgTx, repositoryId: string): Promise<void> {
  await tx.named('security.hold')`select pg_advisory_xact_lock(hashtextextended(${`security_findings:${tx.orgId}:${repositoryId}`}, 0))`
}

export async function repositoryOf(tx: OrgTx, repositoryId: string): Promise<ScannedRepository & { defaultBranch: string | null }> {
  const [repository] = await tx.named('security.repository')<ScannedRepository & { defaultBranch: string | null }>`
    select id, provider, installation_id as "installationId", full_name as "fullName", default_branch as "defaultBranch" from repositories
    where org_id = ${tx.orgId} and id = ${repositoryId} and removed_at is null and provider <> 'import'`
  if (!repository) throw new ApiError('not_found')
  return repository
}

async function knownIn(tx: OrgTx, repositoryId: string, areas: readonly string[]): Promise<KnownRow[]> {
  return tx.named('security.known')<KnownRow>`
    select f.id, f.area, f.kind, f.path, f.start_line as "startLine", f.end_line as "endLine", f.print_exact as "printExact", to_jsonb(f.print_anchor) as "printAnchor",
      to_jsonb(f.print_context) as "printContext", f.dependency, to_jsonb(f.advisories) as advisories, f.severity, f.is_severity_set as "isSeveritySet",
      f.description is not null as "hasDescription", f.proposal is not null as "hasProposal", f.steps <> '[]' as "hasSteps", f.code is not null as "hasCode", f.told_by as "toldBy",
      f.state, f.open_state as "openState", f.accepted_ends_at as "acceptedEndsAt", f.closed_at as "closedAt", p.places
    from security_findings f
      cross join lateral (
        select coalesce(jsonb_agg(jsonb_build_object('kind', p.source_kind, 'name', p.source_name, 'branch', p.branch, 'ref', p.source_ref, 'key', p.source_key, 'rule', p.source_rule, 'path', p.path,
          'firstSeenAt', p.first_seen_at, 'lastSeenAt', p.last_seen_at, 'goneAt', p.gone_at, 'goneWhy', p.gone_why)), '[]') as places
        from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id) p
    where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.area = any(array(select jsonb_array_elements_text(${JSON.stringify(areas)}::text::jsonb)))
    order by f.first_seen_at, f.id`
}

const isIn = (path: string | null, folders: readonly string[] | undefined): boolean =>
  folders === undefined || (path !== null && folders.some((folder) => folder === '' || path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`)))

export async function inParts<T>(rows: readonly T[], write: (json: string) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += AT_ONCE) await write(JSON.stringify(rows.slice(i, i + AT_ONCE)))
}

export interface EventRow {
  id: string
  finding_id: string
  at: string
  what: string
  from_state: string | null
  to_state: string | null
  details: Record<string, unknown>
  reason: string | null
  by_user: string | null
}

export async function writeEvents(tx: OrgTx, events: readonly EventRow[]): Promise<void> {
  await inParts(events, (json) => tx.named('security.events_insert')`
    insert into security_finding_events (org_id, id, finding_id, at, what, from_state, to_state, details, reason, by_user)
    select ${tx.orgId}::uuid, r.id, r.finding_id, r.at, r.what, r.from_state, r.to_state, r.details, r.reason, r.by_user
    from jsonb_to_recordset(${json}::text::jsonb) as r(id uuid, finding_id uuid, at timestamptz, what text, from_state text, to_state text, details jsonb, reason text, by_user uuid)`)
}

export const newEvent = (
  findingId: string,
  at: Date,
  what: 'opened' | 'seen_by' | 'moved' | 'state' | 'severity' | 'assignee' | 'repair',
  details: Record<string, unknown>,
  { from, to, by, reason }: { from?: string; to?: string; by?: string | null; reason?: string | null } = {},
): EventRow => ({
  id: Bun.randomUUIDv7(), finding_id: findingId, at: at.toISOString(), what, from_state: from ?? null, to_state: to ?? null, details, reason: reason ?? null, by_user: by ?? null,
})

interface PlaceRow {
  finding_id: string
  source_key: string | null
  source_rule: string | null
  source_url: string | null
  severity: CodeFindingSeverity
  path: string | null
  start_line: number | null
  end_line: number | null
  gone_at: string | null
  gone_why: string | null
}

interface ChangeRow {
  id: string
  state: CodeFindingState
  closed_at: string | null
  is_opened: boolean
  is_moved: boolean
  path: string | null
  start_line: number | null
  end_line: number | null
  code: unknown
  print_exact: string | null
  print_anchor: number[]
  print_context: number[]
  is_told: boolean
  title: string | null
  description: string | null
  steps: string[]
  proposal: string | null
  confidence: string | null
  told_by: string | null
  cwe: number[]
  severity: CodeFindingSeverity | null
  dependency: Dependency | null
  amount: unknown
  advisories: string[]
}

/** 422 for more findings than one take-in brings. */
export function assertNotTooMany(findings: number): void {
  const max = CODE_FINDING_LIMITS.perTake
  if (findings > max) throw new ApiError('limit_reached', `At most ${max} findings can be taken in at once.`, { details: { limit: 'findings_per_take', max } })
}

/** The area of a take-in that is not about security (SCN-5); null for every other. */
const aboutOneOf = (areas: readonly string[]): string | null => (areas.length === 1 && isQualityArea(areas[0]!) ? areas[0]! : null)

export async function addFindings(tx: OrgTx, env: FindingsEnv, actor: FindingActor, take: TakeIn): Promise<TakenIn> {
  if (!env.isOn(tx.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: FINDINGS_FLAG } })
  assertNotTooMany(take.findings.length)
  const repository = await repositoryOf(tx, take.repositoryId)
  await holdRepository(tx, repository.id)
  const now = new Date(env.now())
  const seenAt = take.seenAt > now ? now : take.seenAt
  const seen = seenAt.toISOString()
  const source = { kind: take.source.kind, name: withoutSecrets(take.source.name) || take.source.kind, ref: take.source.ref ? withoutSecrets(take.source.ref) : null }
  const told = sourceKey(source)
  const isMain = take.branch === repository.defaultBranch
  const folders = take.whole?.paths?.map((path) => path.replace(/^\/+|\/+$/g, ''))

  const joined = joinDoubles(take.findings.map((finding) => cleanFinding(finding, source.name)))
  const areas = new Set([...joined.map(({ finding }) => finding.area), ...(take.whole?.areas ?? [])])
  const known: KnownFinding[] = (areas.size === 0 ? [] : await knownIn(tx, repository.id, [...areas])).map((row) => ({
    ...row, description: null, proposal: null, print: row.printExact === null ? null : { exact: row.printExact, anchor: row.printAnchor, context: row.printContext },
  }))
  const rows = known as unknown as Array<KnownFinding & Pick<KnownRow, 'hasDescription' | 'hasProposal'>>
  const only = take.whole?.only ? new Set(take.whole.only) : null
  const onlyAt = only && new Set(known.filter((k) => only.has(k.id)).flatMap((k) => k.places.map((p) => p.path)))
  const look: Look = { ...source, branch: take.branch, covers: (path, area) => take.whole !== null && take.whole.areas.includes(area) && isIn(path, folders) && (onlyAt === null || onlyAt.has(path)), stands: new Set(take.stands) }
  const matches = matchFindings(
    known.map((k) => ({ ...k, seenBy: k.places.map((p) => ({ kind: p.kind, name: p.name, branch: p.branch, key: p.key, rule: p.rule, path: p.path, isGone: p.goneAt !== null })) })),
    joined.map(({ finding }) => finding),
    look,
  )

  const events: EventRow[] = []
  const inserts: Array<Record<string, unknown>> = []
  const places: PlaceRow[] = []
  const changes: ChangeRow[] = []
  const goneIds: string[] = []
  const taken = new Array<TakenFinding>(take.findings.length)
  const news: NewFindings['findings'] = []
  const isHere = (p: Place): boolean => p.kind === source.kind && p.name === source.name && p.branch === take.branch
  const where = { source: { kind: source.kind, name: source.name, ref: source.ref }, branch: take.branch, commit: take.commit ?? null }
  /** The newest look at any of these. */
  const lookedAt = (indexes: readonly number[]): Date =>
    new Date(Math.max(...indexes.map((at) => Math.min(seenAt.getTime(), Date.parse(take.findings[at]!.lookedAt ?? '') || seenAt.getTime()))))

  joined.forEach(({ finding, indexes }, i) => {
    const index = matches[i] ?? null
    const place = (id: string, gone: Pick<Place, 'goneAt' | 'goneWhy'> = { goneAt: null, goneWhy: null }): PlaceRow => ({
      finding_id: id, source_key: finding.key, source_rule: finding.rule, source_url: finding.url, severity: finding.severity, path: finding.path, start_line: finding.startLine, end_line: finding.endLine,
      gone_at: gone.goneAt, gone_why: gone.goneWhy,
    })
    if (index === null) {
      const id = Bun.randomUUIDv7()
      inserts.push(insertRow(id, finding, told, seen))
      places.push(place(id))
      events.push(newEvent(id, now, 'opened', { ...where, path: finding.path, line: finding.startLine }, { to: 'new' }))
      news.push({ id, severity: finding.severity, area: finding.area })
      for (const at of indexes) taken[at] = { id, isNew: true, isBack: false, state: 'new', isQuiet: false }
      return
    }
    const was = rows[index]!
    const here = was.places.find(isHere)
    // a look at older code than the one after which it was gone says nothing new
    const over = here?.goneAt ? { goneAt: here.goneAt, goneWhy: here.goneWhy } : was.closedAt ? { goneAt: was.closedAt.toISOString(), goneWhy: 'taken_out' as const } : null
    const isLate = over !== null && new Date(over.goneAt!) >= lookedAt(indexes)
    const isOlder = here !== undefined && new Date(here.lastSeenAt) > seenAt
    if (!isOlder) places.push(place(was.id, isLate ? over : undefined))
    const isThere = !isLate || was.places.some((p) => p.goneAt === null && !isHere(p))
    const state = stateAfter(was, isThere, now)
    if (!was.places.some((p) => p.kind === source.kind && p.name === source.name)) events.push(newEvent(was.id, now, 'seen_by', { ...where, path: finding.path, line: finding.startLine }))
    const isBack = was.state === 'repaired' && isOpen(state)
    if (state !== was.state) events.push(newEvent(was.id, now, 'state', { ...where, because: was.state === 'accepted' ? 'accepted_over' : 'seen' }, { from: was.state, to: state }))
    if (isBack) news.push({ id: was.id, severity: was.severity, area: was.area })
    const change = changeOf(was, finding, { state, now, isLate: isLate || isOlder, isMain, told, main: repository.defaultBranch })
    if (change.is_moved && was.path !== null && finding.path !== null && was.path !== finding.path) events.push(newEvent(was.id, now, 'moved', { ...where, fromPath: was.path, toPath: finding.path, line: finding.startLine }))
    changes.push(change)
    for (const at of indexes) taken[at] = { id: was.id, isNew: false, isBack, state, isQuiet: isQuiet(state) }
  })

  let gone = 0
  if (take.whole) {
    const found = new Set(matches.filter((k) => k !== null))
    rows.forEach((was, index) => {
      if (found.has(index) || (only && !only.has(was.id))) return
      const here = was.places.find((p) => isHere(p) && p.goneAt === null)
      if (!here || !look.covers(here.path, was.area) || new Date(here.lastSeenAt) > seenAt) return
      goneIds.push(was.id)
      const state = stateAfter(was, was.places.some((p) => p.goneAt === null && !isHere(p)), now)
      if (state === was.state) return
      if (isOpen(was.state)) gone++
      events.push(newEvent(was.id, now, 'state', { ...where, because: 'not_seen' }, { from: was.state, to: state }))
      changes.push({ ...sameAs(was), state, closed_at: state === 'repaired' ? now.toISOString() : null })
    })
  }

  await writeInserts(tx, repository.id, inserts, now)
  await writePlaces(tx, source, take, places, seen)
  await inParts(goneIds, (json) => tx.named('security.places_gone')`
    update security_finding_places set gone_at = ${seenAt}, gone_why = 'scan'
    where org_id = ${tx.orgId} and source_kind = ${source.kind} and source_name = ${source.name} and branch = ${take.branch} and gone_at is null
      and finding_id = any(array(select value::uuid from jsonb_array_elements_text(${json}::text::jsonb)))`)
  await writeChanges(tx, changes, now, seen)
  await writeEvents(tx, events)

  const result: TakenIn = {
    takeId: Bun.randomUUIDv7(), found: joined.length, added: inserts.length, back: news.length - inserts.length, gone, quiet: new Set(taken.filter((t) => t.isQuiet).map((t) => t.id)).size, findings: taken,
  }
  await tx.named('security.take_insert')`
    insert into security_takes (org_id, id, repository_id, source_kind, source_name, branch, commit_sha, is_whole, found, added, back, gone, seen_at, taken_at, taken_by, area)
    values (${tx.orgId}, ${result.takeId}, ${repository.id}, ${source.kind}, ${source.name}, ${take.branch}, ${take.commit ?? null}, ${take.whole !== null}, ${result.found}, ${result.added}, ${result.back}, ${result.gone},
      ${seenAt}, ${now}, ${actor.userId}, ${aboutOneOf([...areas])})`
  await env.audit.record(
    {
      action: 'security.findings_taken', orgId: tx.orgId, target: { type: 'repository', id: repository.id }, outcome: 'success', ...byWhom(actor),
      details: { source: told.slice(0, 140), branch: take.branch.slice(0, 200), whole: take.whole !== null, found: result.found, added: result.added, back: result.back, gone: result.gone },
    },
    tx,
  )
  if (news.length > 0) await env.tell(tx, { why: 'taken', by: actor.userId, repository: { id: repository.id, fullName: repository.fullName }, findings: news })
  return result
}

function insertRow(id: string, f: CleanFinding, told: string, seen: string): Record<string, unknown> {
  return {
    id, area: f.area, kind: f.kind, cwe: f.cwe, severity: f.severity, confidence: f.confidence, title: f.title, description: f.description, steps: f.steps, proposal: f.proposal, told_by: told,
    path: f.path, start_line: f.startLine, end_line: f.endLine, code: f.code, print_exact: f.print?.exact ?? null, print_anchor: f.print?.anchor ?? [], print_context: f.print?.context ?? [],
    dependency: f.dependency, amount: f.amount, advisories: f.advisories, group_key: f.groupKey, seen_at: seen,
  }
}

const sameAs = (was: KnownFinding): ChangeRow => ({
  id: was.id, state: was.state, closed_at: was.closedAt?.toISOString() ?? null, is_opened: false, is_moved: false, path: null, start_line: null, end_line: null, code: null, print_exact: null, print_anchor: [], print_context: [],
  is_told: false, title: null, description: null, steps: [], proposal: null, confidence: null, told_by: null, cwe: [], severity: null, dependency: null, amount: null, advisories: [],
})

/** What of a known finding is another one after a look: where it is now, and whose words say it best. */
function changeOf(
  was: KnownFinding & Pick<KnownRow, 'hasDescription' | 'hasProposal'>,
  f: CleanFinding,
  { state, now, isLate, isMain, told, main }: { state: CodeFindingState; now: Date; isLate: boolean; isMain: boolean; told: string; main: string | null },
): ChangeRow {
  const change = sameAs(was)
  change.state = state
  change.closed_at = state === 'repaired' ? (was.closedAt ?? now).toISOString() : null
  change.is_opened = was.state === 'repaired' && isOpen(state)
  if (isLate) return change
  // the list shows where it is on the default branch, and elsewhere only as long as it is not there
  const showsHere = isMain || !was.places.some((p) => p.branch === main && p.goneAt === null)
  if (showsHere && (f.code !== null || !was.hasCode || (f.path !== null && f.path !== was.path))) {
    Object.assign(change, { is_moved: true, path: f.path, start_line: f.startLine, end_line: f.endLine, code: f.code, print_exact: f.print?.exact ?? null, print_anchor: f.print?.anchor ?? [], print_context: f.print?.context ?? [] })
  }
  const [mine, theirs] = [READS_CODE.has(told.split(':')[0] as CodeFindingSourceKind), READS_CODE.has(was.toldBy.split(':')[0] as CodeFindingSourceKind)]
  const saysMore = mine && !theirs ? true : theirs && !mine ? false : told === was.toldBy || (!was.hasSteps && f.steps.length > 0) || (!was.hasDescription && f.description !== null)
  if (saysMore) Object.assign(change, { is_told: true, title: f.title, description: f.description, steps: f.steps, proposal: f.proposal, confidence: f.confidence, told_by: told, dependency: f.dependency, amount: f.amount })
  change.cwe = f.cwe
  change.advisories = f.advisories
  if (!was.isSeveritySet && f.severity !== was.severity && (saysMore || (mine === theirs && RANK[f.severity] < RANK[was.severity]))) change.severity = f.severity
  return change
}

async function writeInserts(tx: OrgTx, repositoryId: string, rows: ReadonlyArray<Record<string, unknown>>, now: Date): Promise<void> {
  await inParts(rows, (json) => tx.named('security.findings_insert')`
    insert into security_findings (org_id, id, repository_id, area, kind, cwe, severity, confidence, title, description, steps, proposal, told_by, path, start_line, end_line, code,
      print_exact, print_anchor, print_context, dependency, amount, advisories, group_key, state, state_at, first_seen_at, last_seen_at, opened_at, changed_at)
    select ${tx.orgId}::uuid, r.id, ${repositoryId}::uuid, r.area, r.kind, r.cwe, r.severity, r.confidence, r.title, r.description, r.steps, r.proposal, r.told_by, r.path, r.start_line, r.end_line, r.code,
      r.print_exact, r.print_anchor, r.print_context, r.dependency, nullif(r.amount, 'null'), r.advisories, r.group_key, 'new', ${now}::timestamptz, r.seen_at, r.seen_at, ${now}::timestamptz, ${now}::timestamptz
    from jsonb_to_recordset(${json}::text::jsonb) as r(id uuid, area text, kind text, cwe integer[], severity text, confidence text, title text, description text, steps jsonb, proposal text, told_by text,
      path text, start_line integer, end_line integer, code jsonb, print_exact text, print_anchor integer[], print_context integer[], dependency jsonb, amount jsonb, advisories text[], group_key text, seen_at timestamptz)`)
}

async function writePlaces(tx: OrgTx, source: Required<Source>, take: TakeIn, rows: readonly PlaceRow[], seen: string): Promise<void> {
  await inParts(rows, (json) => tx.named('security.places_put')`
    insert into security_finding_places (org_id, finding_id, source_kind, source_name, branch, source_ref, source_key, source_rule, source_url, severity, path, start_line, end_line, commit_sha,
      first_seen_at, last_seen_at, gone_at, gone_why)
    select ${tx.orgId}::uuid, r.finding_id, ${source.kind}, ${source.name}, ${take.branch}, ${source.ref}, r.source_key, r.source_rule, r.source_url, r.severity, r.path, r.start_line, r.end_line,
      ${take.commit ?? null}, ${seen}::timestamptz, ${seen}::timestamptz, r.gone_at, r.gone_why
    from jsonb_to_recordset(${json}::text::jsonb) as r(finding_id uuid, source_key text, source_rule text, source_url text, severity text, path text, start_line integer, end_line integer, gone_at timestamptz, gone_why text)
    on conflict (org_id, finding_id, source_kind, source_name, branch) do update set source_ref = excluded.source_ref, source_key = excluded.source_key, source_rule = excluded.source_rule,
      source_url = excluded.source_url, severity = excluded.severity, path = excluded.path, start_line = excluded.start_line, end_line = excluded.end_line, commit_sha = excluded.commit_sha,
      last_seen_at = excluded.last_seen_at, gone_at = excluded.gone_at, gone_why = excluded.gone_why`)
}

async function writeChanges(tx: OrgTx, rows: readonly ChangeRow[], now: Date, seen: string): Promise<void> {
  await inParts(rows, (json) => tx.named('security.findings_change')`
    update security_findings f set
      state = r.state, closed_at = r.closed_at, state_at = case when r.state <> f.state then ${now}::timestamptz else f.state_at end,
      state_by = case when r.state <> f.state then null else f.state_by end, state_reason = case when r.state <> f.state then null else f.state_reason end,
      accepted_until = case when r.state = 'accepted' then f.accepted_until end, accepted_ends_at = case when r.state = 'accepted' then f.accepted_ends_at end,
      opened_at = case when r.is_opened then ${now}::timestamptz else f.opened_at end,
      last_seen_at = greatest(f.last_seen_at, ${seen}::timestamptz),
      path = case when r.is_moved then r.path else f.path end, start_line = case when r.is_moved then r.start_line else f.start_line end, end_line = case when r.is_moved then r.end_line else f.end_line end,
      code = case when r.is_moved then nullif(r.code, 'null') else f.code end, print_exact = case when r.is_moved then r.print_exact else f.print_exact end,
      print_anchor = case when r.is_moved then r.print_anchor else f.print_anchor end, print_context = case when r.is_moved then r.print_context else f.print_context end,
      title = case when r.is_told then r.title else f.title end, description = case when r.is_told then coalesce(r.description, f.description) else f.description end,
      steps = case when r.is_told and r.steps <> '[]' then r.steps else f.steps end, proposal = case when r.is_told then coalesce(r.proposal, f.proposal) else f.proposal end,
      confidence = case when r.is_told then r.confidence else f.confidence end, told_by = case when r.is_told then r.told_by else f.told_by end,
      dependency = case when r.is_told then coalesce(nullif(r.dependency, 'null'), f.dependency) else f.dependency end,
      amount = case when r.is_told then coalesce(nullif(r.amount, 'null'), f.amount) else f.amount end,
      cwe = (select coalesce(array_agg(n order by n), '{}') from (select distinct unnest(f.cwe || r.cwe) as n limit 10) n),
      advisories = (select coalesce(array_agg(a order by a), '{}') from (select distinct unnest(f.advisories || r.advisories) as a limit 20) a),
      severity = coalesce(r.severity, f.severity),
      version = f.version + case when r.state <> f.state or (r.severity is not null and r.severity <> f.severity) then 1 else 0 end,
      changed_at = ${now}::timestamptz
    from jsonb_to_recordset(${json}::text::jsonb) as r(id uuid, state text, closed_at timestamptz, is_opened boolean, is_moved boolean, path text, start_line integer, end_line integer, code jsonb,
      print_exact text, print_anchor integer[], print_context integer[], is_told boolean, title text, description text, steps jsonb, proposal text, confidence text, told_by text, cwe integer[],
      severity text, dependency jsonb, amount jsonb, advisories text[])
    where f.org_id = ${tx.orgId} and f.id = r.id`)
}
