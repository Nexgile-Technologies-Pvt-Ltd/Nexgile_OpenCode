/** The rows of attack tests (SCN-6, migration "attack_tests"). Every function works in a transaction of the organisation. */
import type { OrgTx } from '@nexgile/db'
import type { AttackTestCheck, AttackTestOwnership, AttackTestProof, AttackTestReason, AttackTestRefusal, AttackTestStatus, CodeFindingSeverity } from '@nexgile/platform-client'

import type { Spent } from './engine.ts'

export const RUN_JOB = 'attack_test.run'
export const RUN_MAX_ATTEMPTS = 5

export interface TargetRow {
  orgId: string
  id: string
  address: string
  proof: AttackTestProof
  proofAt: string
  ownership: AttackTestOwnership
  refusal: AttackTestRefusal | null
  repositoryId: string | null
  /** Null: no repository, or none that is there and that whoever asks may see. */
  repositoryName: string | null
  checkedAt: Date | null
  version: number
  createdBy: string | null
  createdAt: Date
  changedAt: Date
  hasAgreement: boolean
}

export interface AgreementRow {
  orgId: string
  targetId: string
  addresses: string[]
  windowDays: number[]
  windowFromHour: number
  windowToHour: number
  windowTimeZone: string
  ratePerSecond: number
  accounts: string[]
  contact: string
  version: number
  acceptedBy: string | null
  acceptedByName: string | null
  acceptedAt: Date | null
}

export interface RunRow {
  orgId: string
  id: string
  targetId: string
  address: string
  status: AttackTestStatus
  reason: AttackTestReason | null
  checks: AttackTestCheck[]
  allowedAddresses: string[]
  accounts: string[]
  ratePerSecond: number
  windowDays: number[]
  windowFromHour: number
  windowToHour: number
  windowTimeZone: string
  requests: number
  refused: number
  findings: number
  trapsTouched: number
  calls: number
  tokensIn: number
  tokensOut: number
  usd: string | null
  threadId: string | null
  report: string | null
  limitUsd: string
  recheckFindings: string[]
  startedAt: Date | null
  endedAt: Date | null
  stoppedBy: string | null
  createdBy: string | null
  createdAt: Date
  changedAt: Date
}

const targetCols = (tx: OrgTx) => tx.fragment`
  t.org_id as "orgId", t.id, t.address, t.proof, t.proof_at as "proofAt", t.ownership, t.refusal, t.repository_id as "repositoryId",
  (select r.full_name from repositories r where r.org_id = t.org_id and r.id = t.repository_id and r.removed_at is null) as "repositoryName",
  t.checked_at as "checkedAt", t.version, t.created_by as "createdBy", t.created_at as "createdAt", t.changed_at as "changedAt",
  exists (select 1 from attack_test_agreements a where a.org_id = t.org_id and a.target_id = t.id and a.accepted_at is not null) as "hasAgreement"`

export function listTargets(tx: OrgTx): Promise<TargetRow[]> {
  return tx.named('attack_test.targets')<TargetRow>`
    select ${targetCols(tx)} from attack_test_targets t where t.org_id = ${tx.orgId} order by t.created_at desc, t.id desc`
}

export async function readTarget(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<TargetRow | null> {
  const [row] = await tx.named('attack_test.target')<TargetRow>`
    select ${targetCols(tx)} from attack_test_targets t where t.org_id = ${tx.orgId} and t.id = ${id} ${opts.lock ? tx.fragment`for update of t` : tx.fragment``}`
  return row ?? null
}

/** The targets of these addresses, in any order. An address without a target is not among them. */
export function targetsAt(tx: OrgTx, addresses: readonly string[]): Promise<TargetRow[]> {
  return tx.named('attack_test.targets_at')<TargetRow>`
    select ${targetCols(tx)} from attack_test_targets t
    where t.org_id = ${tx.orgId} and lower(t.address) = any(array(select jsonb_array_elements_text(${JSON.stringify(addresses)}::text::jsonb)))`
}

/** Holds the targets of these addresses until the transaction ends, always in one order, so that two starts with an address in common come one after the other. */
export async function holdTargets(tx: OrgTx, addresses: readonly string[]): Promise<void> {
  await tx.named('attack_test.targets_hold')`
    select id from attack_test_targets
    where org_id = ${tx.orgId} and lower(address) = any(array(select jsonb_array_elements_text(${JSON.stringify(addresses)}::text::jsonb))) order by id for update`
}

/** A run that is not over and may reach one of these addresses. */
export async function runAt(tx: OrgTx, addresses: readonly string[]): Promise<string | null> {
  const [row] = await tx.named('attack_test.run_at')<{ id: string }>`
    select id from attack_tests where org_id = ${tx.orgId} and status in ('queued', 'running', 'stopping')
      and allowed_addresses && array(select jsonb_array_elements_text(${JSON.stringify(addresses)}::text::jsonb)) limit 1`
  return row?.id ?? null
}

/** False: the organisation has a target at this address. */
export async function insertTarget(
  tx: OrgTx,
  row: { id: string; address: string; proof: AttackTestProof; proofAt: string; token: Uint8Array; repositoryId: string | null; createdBy: string | null; now: Date },
): Promise<boolean> {
  const rows = await tx.named('attack_test.target_insert')`
    insert into attack_test_targets (org_id, id, address, proof, proof_at, token, repository_id, created_by, created_at, changed_at)
    values (${tx.orgId}, ${row.id}, ${row.address}, ${row.proof}, ${row.proofAt}, ${row.token}, ${row.repositoryId}, ${row.createdBy}, ${row.now}, ${row.now})
    on conflict (org_id, lower(address)) do nothing returning id`
  return rows.length > 0
}

export async function setTargetProof(tx: OrgTx, id: string, ownership: AttackTestOwnership, refusal: AttackTestRefusal | null, now: Date): Promise<void> {
  await tx.named('attack_test.target_proof')`
    update attack_test_targets set ownership = ${ownership}, refusal = ${refusal}, checked_at = ${now}, changed_at = ${now}, version = version + 1
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function setTargetRepository(tx: OrgTx, id: string, repositoryId: string | null, now: Date): Promise<void> {
  await tx.named('attack_test.target_repository')`
    update attack_test_targets set repository_id = ${repositoryId}, changed_at = ${now}, version = version + 1 where org_id = ${tx.orgId} and id = ${id}`
}

export const isRepositoryThere = async (tx: OrgTx, id: string): Promise<boolean> =>
  (await tx.named('attack_test.repository')`select 1 from repositories where org_id = ${tx.orgId} and id = ${id} and removed_at is null`).length > 0

export async function removeTarget(tx: OrgTx, id: string): Promise<void> {
  await tx.named('attack_test.target_remove')`delete from attack_test_targets where org_id = ${tx.orgId} and id = ${id}`
}

export async function tokenOf(tx: OrgTx, id: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('attack_test.target_token')<{ token: Uint8Array | null }>`select token from attack_test_targets where org_id = ${tx.orgId} and id = ${id}`
  return row?.token ? new Uint8Array(row.token) : null
}

const agreementCols = (tx: OrgTx) => tx.fragment`
  org_id as "orgId", target_id as "targetId", addresses, array_to_json(window_days) as "windowDays", window_from_hour as "windowFromHour", window_to_hour as "windowToHour",
  window_time_zone as "windowTimeZone", rate_per_second as "ratePerSecond", accounts, contact, version, accepted_by as "acceptedBy",
  (select u.display_name from users u where u.id = accepted_by) as "acceptedByName", accepted_at as "acceptedAt"`

export async function readAgreement(tx: OrgTx, targetId: string, opts: { lock?: boolean } = {}): Promise<AgreementRow | null> {
  const [row] = await tx.named('attack_test.agreement')<AgreementRow>`
    select ${agreementCols(tx)} from attack_test_agreements where org_id = ${tx.orgId} and target_id = ${targetId} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function upsertAgreement(
  tx: OrgTx,
  row: {
    targetId: string
    addresses: string[]
    windowDays: number[]
    windowFromHour: number
    windowToHour: number
    windowTimeZone: string
    ratePerSecond: number
    accounts: string[]
    contact: string
    /** Org-key-wrapped credentials for the accounts (write-only). Null leaves none; it is resolved by the service, which keeps the old value when the accept carries no new one. */
    accountSecrets: Uint8Array | null
    acceptedBy: string | null
    now: Date
  },
): Promise<AgreementRow> {
  const [out] = await tx.named('attack_test.agreement_upsert')<AgreementRow>`
    insert into attack_test_agreements (org_id, target_id, addresses, window_days, window_from_hour, window_to_hour, window_time_zone, rate_per_second, accounts, contact, account_secrets, accepted_by, accepted_at, created_at, changed_at)
    values (${tx.orgId}, ${row.targetId}, ${row.addresses}, ${row.windowDays}, ${row.windowFromHour}, ${row.windowToHour}, ${row.windowTimeZone}, ${row.ratePerSecond}, ${row.accounts}, ${row.contact}, ${row.accountSecrets}, ${row.acceptedBy}, ${row.now}, ${row.now}, ${row.now})
    on conflict (org_id, target_id) do update set
      addresses = excluded.addresses, window_days = excluded.window_days, window_from_hour = excluded.window_from_hour, window_to_hour = excluded.window_to_hour,
      window_time_zone = excluded.window_time_zone, rate_per_second = excluded.rate_per_second, accounts = excluded.accounts, contact = excluded.contact,
      account_secrets = excluded.account_secrets, accepted_by = excluded.accepted_by, accepted_at = excluded.accepted_at, changed_at = excluded.changed_at, version = attack_test_agreements.version + 1
    returning ${agreementCols(tx)}`
  return out!
}

/** The org-key-wrapped account credentials of an agreement, for the run to decrypt. Write-only: read only here and by the run, never surfaced to a person. */
export async function agreementSecrets(tx: OrgTx, targetId: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('attack_test.agreement_secrets')<{ account_secrets: Uint8Array | null }>`
    select account_secrets from attack_test_agreements where org_id = ${tx.orgId} and target_id = ${targetId}`
  return row?.account_secrets ? new Uint8Array(row.account_secrets) : null
}

const runCols = (tx: OrgTx) => tx.fragment`
  r.org_id as "orgId", r.id, r.target_id as "targetId", t.address, r.status, r.reason, r.checks, r.allowed_addresses as "allowedAddresses", r.accounts, r.rate_per_second as "ratePerSecond",
  array_to_json(r.window_days) as "windowDays", r.window_from_hour as "windowFromHour", r.window_to_hour as "windowToHour", r.window_time_zone as "windowTimeZone",
  r.requests, r.refused, r.findings, r.traps_touched as "trapsTouched", r.calls, r.tokens_in as "tokensIn", r.tokens_out as "tokensOut", r.usd, r.thread_id as "threadId",
  r.report, r.limit_usd as "limitUsd", array_to_json(r.recheck_findings) as "recheckFindings", r.started_at as "startedAt", r.ended_at as "endedAt", r.stopped_by as "stoppedBy", r.created_by as "createdBy", r.created_at as "createdAt", r.changed_at as "changedAt"`

export interface RunPage {
  limit: number
  q: string | null
  status: AttackTestStatus | null
  targetId: string | null
  before: { at: Date; id: string } | null
}

export function listRuns(tx: OrgTx, page: RunPage): Promise<RunRow[]> {
  return tx.named('attack_test.runs')<RunRow>`
    select ${runCols(tx)} from attack_tests r join attack_test_targets t on t.org_id = r.org_id and t.id = r.target_id
    where r.org_id = ${tx.orgId}
      and (${page.q ?? null}::text is null or t.address ilike '%' || ${page.q ?? ''} || '%')
      and (${page.status ?? null}::text is null or r.status = ${page.status ?? null}::text)
      and (${page.targetId ?? null}::uuid is null or r.target_id = ${page.targetId ?? null}::uuid)
      and (${page.before === null} or (r.created_at, r.id) < (${page.before?.at ?? new Date(0)}::timestamptz, ${page.before?.id ?? '00000000-0000-0000-0000-000000000000'}::uuid))
    order by r.created_at desc, r.id desc limit ${page.limit}`
}

export async function readRun(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<RunRow | null> {
  const [row] = await tx.named('attack_test.run')<RunRow>`
    select ${runCols(tx)} from attack_tests r join attack_test_targets t on t.org_id = r.org_id and t.id = r.target_id
    where r.org_id = ${tx.orgId} and r.id = ${id} ${opts.lock ? tx.fragment`for update of r` : tx.fragment``}`
  return row ?? null
}

export async function insertRun(
  tx: OrgTx,
  row: {
    id: string
    targetId: string
    checks: AttackTestCheck[]
    allowedAddresses: string[]
    accounts: string[]
    ratePerSecond: number
    windowDays: number[]
    windowFromHour: number
    windowToHour: number
    windowTimeZone: string
    limitUsd: number
    recheckFindings?: string[]
    createdBy: string | null
    now: Date
  },
): Promise<void> {
  await tx.named('attack_test.run_insert')`
    insert into attack_tests (org_id, id, target_id, status, checks, allowed_addresses, accounts, rate_per_second, window_days, window_from_hour, window_to_hour, window_time_zone, limit_usd, recheck_findings, created_by, created_at, changed_at)
    values (${tx.orgId}, ${row.id}, ${row.targetId}, 'queued', ${row.checks}, ${row.allowedAddresses}, ${row.accounts}, ${row.ratePerSecond}, ${row.windowDays}, ${row.windowFromHour}, ${row.windowToHour}, ${row.windowTimeZone}, ${row.limitUsd}, ${row.recheckFindings ?? []}, ${row.createdBy}, ${row.now}, ${row.now})`
}

export async function setRunStatus(
  tx: OrgTx,
  id: string,
  patch: { status: AttackTestStatus; reason?: AttackTestReason | null; startedAt?: Date | null; endedAt?: Date | null; stoppedBy?: string | null; report?: string | null; threadId?: string | null; spent?: Spent; now: Date },
): Promise<void> {
  await tx.named('attack_test.run_status')`
    update attack_tests set status = ${patch.status},
      reason = ${patch.reason === undefined ? tx.fragment`reason` : tx.fragment`${patch.reason}`},
      ${patch.spent ? tx.fragment`usd = ${patch.spent.usd.toFixed(6)}::numeric, calls = ${patch.spent.calls}, tokens_in = ${patch.spent.tokensIn}, tokens_out = ${patch.spent.tokensOut},` : tx.fragment``}
      started_at = ${patch.startedAt === undefined ? tx.fragment`started_at` : tx.fragment`${patch.startedAt}`},
      ended_at = ${patch.endedAt === undefined ? tx.fragment`ended_at` : tx.fragment`${patch.endedAt}`},
      stopped_by = ${patch.stoppedBy === undefined ? tx.fragment`stopped_by` : tx.fragment`${patch.stoppedBy}`},
      report = ${patch.report === undefined ? tx.fragment`report` : tx.fragment`${patch.report}`},
      thread_id = ${patch.threadId === undefined ? tx.fragment`thread_id` : tx.fragment`${patch.threadId}`},
      changed_at = ${patch.now}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** Writes a request down before it leaves, with what the run has used until then. */
export async function addRequest(
  tx: OrgTx,
  row: { runId: string; seq: number; at: Date; method: string; host: string; path: string; purpose: string; allowed: boolean; refused: string | null; spent: Spent },
): Promise<boolean> {
  // the row of the run first: Stop now takes the same one, so either the request was written before the stop, or it is not written and does not leave
  const counted = await tx.named('attack_test.request_count')`
    update attack_tests set requests = requests + 1, refused = refused + ${row.allowed ? 0 : 1}, changed_at = ${row.at},
      usd = ${row.spent.usd.toFixed(6)}::numeric, calls = ${row.spent.calls}, tokens_in = ${row.spent.tokensIn}, tokens_out = ${row.spent.tokensOut}
    where org_id = ${tx.orgId} and id = ${row.runId} ${row.allowed ? tx.fragment`and status = 'running'` : tx.fragment``} returning id`
  if (counted.length === 0) return false
  await tx.named('attack_test.request_insert')`
    insert into attack_test_requests (org_id, run_id, seq, at, method, host, path, purpose, allowed, refused, status)
    values (${tx.orgId}, ${row.runId}, ${row.seq}, ${row.at}, ${row.method}, ${row.host}, ${row.path}, ${row.purpose}, ${row.allowed}, ${row.refused}, null)`
  return true
}

/** The status of an answer. When none came there is nothing to look at any more. */
export async function setAnswer(tx: OrgTx, runId: string, seq: number, status: number | null): Promise<void> {
  await tx.named('attack_test.request_answer')`update attack_test_requests set status = ${status}, is_judged = ${status === null} where org_id = ${tx.orgId} and run_id = ${runId} and seq = ${seq}`
}

/** Somebody looked at the answer. In one transaction with the hole that it shows. */
export async function setJudged(tx: OrgTx, runId: string, seq: number): Promise<void> {
  await tx.named('attack_test.request_judged')`update attack_test_requests set is_judged = true where org_id = ${tx.orgId} and run_id = ${runId} and seq = ${seq}`
}

export interface RequestRow {
  at: Date
  method: string
  host: string
  path: string
  purpose: string
  allowed: boolean
  refused: string | null
  status: number | null
  seq: number
}
/** `isJudged` false: the run was interrupted before anybody looked at the answer. */
export type JudgedRow = RequestRow & { isJudged: boolean }

export function listRequests(tx: OrgTx, runId: string, page: { afterSeq: number | null; limit: number }): Promise<JudgedRow[]> {
  return tx.named('attack_test.requests')<JudgedRow>`
    select at, method, host, path, purpose, allowed, refused, status, seq, is_judged as "isJudged" from attack_test_requests
    where org_id = ${tx.orgId} and run_id = ${runId} and (${page.afterSeq ?? -1}::int < 0 or seq > ${page.afterSeq ?? 0}) order by seq limit ${page.limit}`
}

export async function addRunFinding(
  tx: OrgTx,
  row: { runId: string; id: string; checkKind: AttackTestCheck; severity: string; title: string; detail: string; isTrap: boolean; requestSeq: number | null; findingId: string | null; now: Date },
): Promise<void> {
  await tx.named('attack_test.finding_insert')`
    insert into attack_test_findings (org_id, run_id, id, check_kind, severity, title, detail, is_trap, request_seq, finding_id, created_at)
    values (${tx.orgId}, ${row.runId}, ${row.id}, ${row.checkKind}, ${row.severity}, ${row.title}, ${row.detail}, ${row.isTrap}, ${row.requestSeq}, ${row.findingId}, ${row.now})`
  await tx.named('attack_test.finding_count')`
    update attack_tests set findings = findings + ${row.isTrap ? 0 : 1}, traps_touched = traps_touched + ${row.isTrap ? 1 : 0}, changed_at = ${row.now} where org_id = ${tx.orgId} and id = ${row.runId}`
}

export interface HoleRow {
  id: string
  checkKind: AttackTestCheck
  severity: CodeFindingSeverity
  title: string
  detail: string
  isTrap: boolean
  /** The finding in the list, when the target has a repository. */
  findingId: string | null
  /** The repository of that finding; null when it is not in the list any more. */
  listedIn: string | null
  foundAt: Date
  /** The request that shows it. */
  request: RequestRow | null
}

/** What a run showed, in the order it did. */
export async function holesOf(tx: OrgTx, runId: string): Promise<HoleRow[]> {
  const rows = await tx.named('attack_test.holes')<Omit<HoleRow, 'request'> & { [K in keyof RequestRow as `r_${K}`]: RequestRow[K] | null }>`
    select f.id, f.check_kind as "checkKind", f.severity, f.title, f.detail, f.is_trap as "isTrap", f.finding_id as "findingId",
      (select l.repository_id from security_findings l where l.org_id = f.org_id and l.id = f.finding_id) as "listedIn", f.created_at as "foundAt",
      q.at as r_at, q.method as r_method, q.host as r_host, q.path as r_path, q.purpose as r_purpose, q.allowed as r_allowed, q.refused as r_refused, q.status as r_status, q.seq as r_seq
    from attack_test_findings f left join attack_test_requests q on q.org_id = f.org_id and q.run_id = f.run_id and q.seq = f.request_seq
    where f.org_id = ${tx.orgId} and f.run_id = ${runId} order by f.created_at, f.request_seq nulls last, f.id limit 1000`
  return rows.map(({ r_at, r_method, r_host, r_path, r_purpose, r_allowed, r_refused, r_status, r_seq, ...hole }) => ({
    ...hole, request: r_seq === null ? null : { at: r_at!, method: r_method!, host: r_host!, path: r_path!, purpose: r_purpose!, allowed: r_allowed!, refused: r_refused, status: r_status, seq: r_seq },
  }))
}

/** A weakness that a run is to try again after a repair, with the request that showed it last. */
export interface AgainRow {
  findingId: string
  title: string
  detail: string
  method: string
  host: string
  path: string
  purpose: string
}
export function shownBefore(tx: OrgTx, run: Pick<RunRow, 'id' | 'recheckFindings'>): Promise<AgainRow[]> {
  return tx.named('attack_test.shown_before')<AgainRow>`
    select distinct on (f.finding_id) f.finding_id as "findingId", f.title, f.detail, q.method, q.host, q.path, q.purpose
    from attack_test_findings f join attack_test_requests q on q.org_id = f.org_id and q.run_id = f.run_id and q.seq = f.request_seq
    where f.org_id = ${tx.orgId} and f.run_id <> ${run.id} and f.finding_id = any(${run.recheckFindings}::uuid[]) order by f.finding_id, f.created_at desc`
}

export async function linkHole(tx: OrgTx, runId: string, id: string, findingId: string): Promise<void> {
  await tx.named('attack_test.hole_link')`update attack_test_findings set finding_id = ${findingId} where org_id = ${tx.orgId} and run_id = ${runId} and id = ${id}`
}
