/** SOU-5: the rows of the reasons of all rules (migration 0655_rule_reasons.sql). */
import type { OrgTx } from '@nexgile/db'
import type { RuleReasonCheckState, RuleReasonDecision, RuleReasonPause, RuleWishKind, RuleWishOutcome } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import type { CheckableRule } from '../rule-certainty.ts'

/** What is read next: the tickets, the change requests of Knowledge, the merged work, the history of the rules' lines; `over`: it is compared. */
export type Turn = 'tickets' | 'requests' | 'changes' | 'lines' | 'over'

export interface CheckRow {
  id: string
  projectId: string
  state: RuleReasonCheckState
  pause: RuleReasonPause | null
  error: string | null
  budgetUsd: number
  spentUsd: number
  failures: number
  follows: boolean
  readKey: string | null
  readAt: Date | null
  reading: number
  turn: Turn
  startedBy: string | null
  startedAt: Date
  endedAt: Date | null
}

const CHECK = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", state, pause, error, budget_usd::float8 as "budgetUsd", spent_usd::float8 as "spentUsd", failures, follows, read_key as "readKey", read_at as "readAt",
  reading, turn, started_by as "startedBy", started_at as "startedAt", ended_at as "endedAt"`

export async function readCheck(tx: OrgTx, by: { id: string } | { projectId: string }, { lock = false }: { lock?: boolean } = {}): Promise<CheckRow | null> {
  const [id, projectId] = 'id' in by ? [by.id, null] : [null, by.projectId]
  const [row] = await tx.named('specs.rule_reasons.check')<CheckRow>`
    select ${CHECK(tx)} from rule_reason_checks where org_id = ${tx.orgId} and (${id}::uuid is null or id = ${id}::uuid) and (${projectId}::uuid is null or project_id = ${projectId}::uuid)
    ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** Makes the check of a project, or answers the one that another press made. */
export async function insertCheck(tx: OrgTx, c: Pick<CheckRow, 'id' | 'projectId' | 'budgetUsd' | 'follows' | 'startedBy'>, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.rule_reasons.check_insert')<{ id: string }>`
    insert into rule_reason_checks (id, org_id, project_id, state, budget_usd, follows, started_by, started_at, updated_at)
    values (${c.id}, ${tx.orgId}, ${c.projectId}, 'reading', ${c.budgetUsd}, ${c.follows}, ${c.startedBy}::uuid, ${at}, ${at}) on conflict (org_id, project_id) do nothing returning id`
  return rows.length > 0
}

export async function writeCheck(tx: OrgTx, c: CheckRow, at: Date): Promise<void> {
  await tx.named('specs.rule_reasons.check_write')`
    update rule_reason_checks set state = ${c.state}, pause = ${c.pause}, error = ${c.error}, budget_usd = ${c.budgetUsd}, spent_usd = ${c.spentUsd}, failures = ${c.failures}, follows = ${c.follows},
      read_key = ${c.readKey}, read_at = ${c.readAt}, reading = ${c.reading}, turn = ${c.turn}, started_by = ${c.startedBy}::uuid, started_at = ${c.startedAt}, ended_at = ${c.endedAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${c.id}`
}

/** What there is to compare, as one word: another one, and something is new. */
export async function compareKey(tx: OrgTx, projectId: string): Promise<string> {
  const [row] = await tx.named('specs.rule_reasons.compare_key')<{ key: string }>`
    select md5(concat_ws('|',
      (select concat(count(*), ':', max(i.changed_on), ':', count(*) filter (where i.state = 'gone')) from tracker_items i join tracker_projects t on t.org_id = i.org_id and t.id = i.tracker_id
        where i.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.state <> 'removing'),
      (select concat(count(*), ':', max(f.updated_at)) from knowledge_files f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.status = 'ready'),
      (select md5(string_agg(r.text_key, ',' order by r.id)) from feature_rules r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.gone_at is null and d.deleted_at is null and d.retired_at is null))) as key`
  return row!.key
}

// ---- repositories ----

export interface RepositoryRow {
  id: string
  projectId: string
  repositoryId: string
  /** `requests`: its merged work is read, the pull requests of it are not yet. */
  state: 'waiting' | 'reading' | 'requests' | 'read' | 'failed'
  error: string | null
  commitSha: string | null
  headSha: string | null
  cursorSha: string | null
  cursorSkip: number
  requestsCursor: string | null
  /** Who wrote the commits: only to take their names out of what is kept. */
  people: string[]
}

export async function repositoriesOf(tx: OrgTx, projectId: string): Promise<RepositoryRow[]> {
  return tx.named('specs.rule_reasons.repositories')<RepositoryRow>`
    select id, project_id as "projectId", repository_id as "repositoryId", state, error, commit_sha as "commitSha", head_sha as "headSha", cursor_sha as "cursorSha", cursor_skip as "cursorSkip",
      requests_cursor as "requestsCursor", people
    from rule_reason_repositories where org_id = ${tx.orgId} and project_id = ${projectId} order by id`
}

/** Has every connected repository read (again): what is known of it stays. */
export async function readRepositoriesAgain(tx: OrgTx, projectId: string, connections: readonly string[], at: Date): Promise<void> {
  if (connections.length === 0) return
  await tx.named('specs.rule_reasons.repositories_again')`
    insert into rule_reason_repositories (id, org_id, project_id, repository_id, state, updated_at)
    select n.id, ${tx.orgId}, ${projectId}, n.repository_id, 'waiting', ${at} from jsonb_to_recordset(${connections.map((c) => ({ id: Bun.randomUUIDv7(), repository_id: c }))}::jsonb) as n(id uuid, repository_id uuid)
    on conflict (org_id, repository_id) do update set state = 'waiting', error = null, head_sha = null, cursor_sha = null, cursor_skip = 0, requests_cursor = null, updated_at = excluded.updated_at`
}

export async function writeRepository(tx: OrgTx, r: RepositoryRow, at: Date): Promise<void> {
  await tx.named('specs.rule_reasons.repository_write')`
    update rule_reason_repositories set state = ${r.state}, error = ${r.error}, commit_sha = ${r.commitSha}, head_sha = ${r.headSha}, cursor_sha = ${r.cursorSha}, cursor_skip = ${r.cursorSkip},
      requests_cursor = ${r.requestsCursor}, people = ${r.people}::jsonb, read_at = case when ${r.state} = 'read' then ${at}::timestamptz else read_at end, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${r.id}`
}

// ---- wishes ----

export interface WishRow {
  id: string
  kind: RuleWishKind
  trackerItemId: string | null
  fileId: string | null
  repositoryId: string | null
  key: string
  name: string
  title: string
  body: string
  section: string | null
  outcome: RuleWishOutcome
  askedOn: string | null
  doneOn: string | null
  digest: string
  requestNumber: number | null
  url: string | null
  named: string[]
  files: string[]
}

const NEW_WISH = (tx: OrgTx) => tx.fragment`
  n(id uuid, kind text, "trackerItemId" uuid, "fileId" uuid, "repositoryId" uuid, key text, name text, title text, body text, section text, outcome text, "askedOn" date, "doneOn" date, digest text,
    "requestNumber" bigint, url text, named text[], files text[])`

/** Writes wishes that are there: new ones, and those whose words changed. A title that was cleaned of a customer's name stays while the words are the same. */
async function putWishes(tx: OrgTx, projectId: string, rows: readonly WishRow[], at: Date, target: ReturnType<OrgTx['fragment']>): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    await tx.named('specs.rule_reasons.wishes_put')`
      insert into rule_wishes as w (id, org_id, project_id, kind, tracker_item_id, file_id, repository_id, key, name, title, body, section, outcome, asked_on, done_on, digest, request_number, url, named, files, created_at, updated_at)
      select n.id, ${tx.orgId}, ${projectId}, n.kind, n."trackerItemId", n."fileId", n."repositoryId", n.key, n.name, n.title, n.body, n.section, n.outcome, n."askedOn", n."doneOn", n.digest, n."requestNumber", n.url,
        n.named, n.files, ${at}, ${at}
      from jsonb_to_recordset(${rows.slice(i, i + 500)}::jsonb) as ${NEW_WISH(tx)}
      on conflict ${target} do update set
        title = case when w.digest = excluded.digest then w.title else excluded.title end, body = case when w.digest = excluded.digest then w.body else excluded.body end,
        name = excluded.name, key = excluded.key, section = excluded.section, outcome = excluded.outcome, asked_on = excluded.asked_on, done_on = excluded.done_on, digest = excluded.digest,
        url = excluded.url, gone_at = null, updated_at = excluded.updated_at
      where (w.digest, w.name, w.key, w.outcome, w.asked_on, w.done_on, w.url, w.gone_at) is distinct from (excluded.digest, excluded.name, excluded.key, excluded.outcome, excluded.asked_on, excluded.done_on, excluded.url, null::timestamptz)`
  }
}
export const putTickets = (tx: OrgTx, projectId: string, rows: readonly WishRow[], at: Date) =>
  putWishes(tx, projectId, rows, at, tx.fragment`(org_id, project_id, tracker_item_id) where tracker_item_id is not null`)
export const putRequests = (tx: OrgTx, projectId: string, rows: readonly WishRow[], at: Date) =>
  putWishes(tx, projectId, rows, at, tx.fragment`(org_id, project_id, file_id, md5(key)) where file_id is not null`)

/** New merged work. What was read before stays as it is: a commit does not change. Answers how many were new. */
export async function putChanges(tx: OrgTx, projectId: string, rows: readonly WishRow[], at: Date): Promise<number> {
  if (rows.length === 0) return 0
  const made = await tx.named('specs.rule_reasons.changes_put')<{ id: string }>`
    insert into rule_wishes (id, org_id, project_id, kind, repository_id, key, name, title, body, outcome, asked_on, done_on, digest, request_number, url, named, files, created_at, updated_at)
    select n.id, ${tx.orgId}, ${projectId}, 'change', n."repositoryId", n.key, n.name, n.title, n.body, n.outcome, n."askedOn", n."doneOn", n.digest, n."requestNumber", n.url, n.named, n.files, ${at}, ${at}
    from jsonb_to_recordset(${[...rows]}::jsonb) as ${NEW_WISH(tx)}
    on conflict (org_id, repository_id, key) where repository_id is not null do nothing returning id`
  return made.length
}

/** The tickets whose words are not in the copy any more, and those of a copy that goes. `among`: only the entries of this file. */
export async function ticketsGone(tx: OrgTx, projectId: string, at: Date): Promise<void> {
  await tx.named('specs.rule_reasons.tickets_gone')`
    update rule_wishes w set gone_at = ${at}, updated_at = ${at} from tracker_items i join tracker_projects t on t.org_id = i.org_id and t.id = i.tracker_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.kind = 'ticket' and w.gone_at is null and i.org_id = w.org_id and i.id = w.tracker_item_id and (i.state = 'gone' or t.state = 'removing')`
}
export async function requestsGone(tx: OrgTx, projectId: string, here: readonly string[], at: Date): Promise<void> {
  await tx.named('specs.rule_reasons.requests_gone')`
    update rule_wishes set gone_at = ${at}, updated_at = ${at}
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'request' and gone_at is null and not (id = any(${uuidArray([...here])}::uuid[]))`
}
/** The ids of the entries of these files, by file and key. */
export async function requestIds(tx: OrgTx, projectId: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.rule_reasons.request_ids')<{ id: string; fileId: string; key: string }>`
    select id, file_id as "fileId", key from rule_wishes where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'request'`
  return new Map(rows.map((r) => [`${r.fileId}\n${r.key}`, r.id]))
}

export interface TicketRow {
  id: string
  trackerId: string
  key: string
  title: string
  digest: string
  statusId: string
  status: string
  category: 'todo' | 'doing' | 'done' | null
  resolution: string | null
  createdOn: string
  resolvedOn: string | null
  address: string
}
/** The copied tickets of the project, the newest first. The digest is of what they say, with their comments that everybody reads. */
export async function ticketRows(tx: OrgTx, projectId: string, limit: number): Promise<TicketRow[]> {
  return tx.named('specs.rule_reasons.tickets')<TicketRow>`
    select i.id, i.tracker_id as "trackerId", i.key, i.title, i.status_id as "statusId", i.status, i.category, i.facts->>'resolution' as resolution, t.address,
      to_char(i.created_on at time zone 'UTC', 'YYYY-MM-DD') as "createdOn", to_char(i.resolved_on at time zone 'UTC', 'YYYY-MM-DD') as "resolvedOn",
      md5(concat_ws(E'\\n', i.title, i.body, (select string_agg(c.body, E'\\n' order by c.number, c.id) from tracker_comments c where c.org_id = i.org_id and c.item_id = i.id and not c.limited))) as digest
    from tracker_items i join tracker_projects t on t.org_id = i.org_id and t.id = i.tracker_id
    where i.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.state <> 'removing' and i.state = 'here' order by i.created_on desc, i.id limit ${limit}`
}

/** A wish with everything that is compared. */
export interface WishToRead extends Omit<WishRow, 'section' | 'url'> {
  /** Of a ticket: its epic, labels and components. */
  group: string
  /** Another ticket has it as its parent: it is a plan of others. */
  isParent: boolean
  gone: boolean
}
const TEXT_CHARS = 20_000

/** All of them, or the ones with these ids: a ticket's words are those of the copy, its comments below, but none that only a group over there reads. */
export async function wishesToRead(tx: OrgTx, projectId: string, ids: readonly string[] | null = null): Promise<WishToRead[]> {
  return tx.named('specs.rule_reasons.wishes_read')<WishToRead>`
    select w.id, w.kind, w.tracker_item_id as "trackerItemId", w.file_id as "fileId", w.repository_id as "repositoryId", w.key, w.name,
      coalesce(i.title, w.title) as title, w.outcome, to_char(w.asked_on, 'YYYY-MM-DD') as "askedOn", to_char(w.done_on, 'YYYY-MM-DD') as "doneOn", w.digest, w.request_number::int as "requestNumber", w.named, w.files,
      case when i.id is null then w.body else left(concat_ws(E'\\n\\n', nullif(i.body, ''), (select string_agg(c.body, E'\\n\\n' order by c.number, c.id) from tracker_comments c where c.org_id = i.org_id and c.item_id = i.id and not c.limited)), ${TEXT_CHARS}) end as body,
      case when i.id is null then '' else concat_ws(', ', (select p.title from tracker_items p where p.org_id = i.org_id and p.tracker_id = i.tracker_id and p.key = i.parent_key limit 1),
        case when jsonb_typeof(i.facts->'labels') = 'array' then (select string_agg(l, ', ') from jsonb_array_elements_text(i.facts->'labels') l) end,
        case when jsonb_typeof(i.facts->'components') = 'array' then (select string_agg(l, ', ') from jsonb_array_elements_text(i.facts->'components') l) end) end as "group",
      i.id is not null and exists (select 1 from tracker_items c where c.org_id = i.org_id and c.tracker_id = i.tracker_id and c.parent_key = i.key) as "isParent", w.gone_at is not null as gone
    from rule_wishes w left join tracker_items i on i.org_id = w.org_id and i.id = w.tracker_item_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and (${ids === null} or w.id = any(${uuidArray([...(ids ?? [])])}::uuid[]))
    order by w.id`
}

/** Which merged work is part of a ticket, and so no wish of its own. */
export async function writeParts(tx: OrgTx, projectId: string, parts: readonly string[]): Promise<void> {
  await tx.named('specs.rule_reasons.parts')`
    update rule_wishes set is_part = (id = any(${uuidArray([...parts])}::uuid[]))
    where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'change' and is_part <> (id = any(${uuidArray([...parts])}::uuid[]))`
}

// ---- rules and pairs ----

export interface RuleRow {
  ruleId: string
  documentId: string
  textKey: string
  evidenceKey: string | null
  commits: string[] | null
  since: string | null
  tries: number
  rankedAt: Date | null
  lookedAt: Date | null
}
export async function ruleRows(tx: OrgTx, projectId: string): Promise<Map<string, RuleRow>> {
  const rows = await tx.named('specs.rule_reasons.rules')<RuleRow>`
    select rule_id as "ruleId", document_id as "documentId", text_key as "textKey", evidence_key as "evidenceKey", commits, to_char(since, 'YYYY-MM-DD') as since, tries, ranked_at as "rankedAt", looked_at as "lookedAt"
    from rule_reason_rules where org_id = ${tx.orgId} and project_id = ${projectId}`
  return new Map(rows.map((r) => [r.ruleId, r]))
}

/** Whether a rule rests on lines of code, and whether the history was not yet asked who wrote these. */
export const hasLines = (rule: Pick<CheckableRule, 'anchor' | 'pieces'>): boolean => rule.anchor !== null && rule.pieces > 0
export const asksForLines = (rule: Pick<CheckableRule, 'evidenceKey'>, row: Pick<RuleRow, 'commits' | 'evidenceKey'> | undefined): boolean => row?.commits == null || row.evidenceKey !== rule.evidenceKey

export async function writeRules(tx: OrgTx, projectId: string, rows: readonly RuleRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    // a rule or its document may be gone since it was read
    await tx.named('specs.rule_reasons.rules_write')`
      insert into rule_reason_rules (rule_id, org_id, project_id, document_id, text_key, evidence_key, commits, since, tries, ranked_at, looked_at)
      select n."ruleId", ${tx.orgId}, ${projectId}, f.document_id, n."textKey", n."evidenceKey", n.commits, n.since, n.tries, n."rankedAt", n."lookedAt"
      from jsonb_to_recordset(${rows.slice(i, i + 500)}::jsonb) as n("ruleId" uuid, "textKey" text, "evidenceKey" text, commits text[], since date, tries smallint, "rankedAt" timestamptz, "lookedAt" timestamptz)
        join feature_rules f on f.org_id = ${tx.orgId} and f.id = n."ruleId"
      on conflict (rule_id) do update set text_key = excluded.text_key, evidence_key = excluded.evidence_key, commits = excluded.commits, since = excluded.since, tries = excluded.tries,
        ranked_at = excluded.ranked_at, looked_at = excluded.looked_at`
  }
}

export interface PairRow {
  id: string
  ruleId: string
  wishId: string
  score: number
  fit: number | null
  waits: boolean
  words: string[]
  files: string[]
  lines: boolean
  days: number | null
  quote: string | null
  ruleKey: string
  wishDigest: string
  decision: RuleReasonDecision | null
  sourceId: string | null
}
export async function pairsOf(tx: OrgTx, projectId: string, ruleIds: readonly string[] | null = null): Promise<PairRow[]> {
  return tx.named('specs.rule_reasons.pairs')<PairRow>`
    select id, rule_id as "ruleId", wish_id as "wishId", score::float8 as score, fit, waits, words, files, lines, days, quote, rule_key as "ruleKey", wish_digest as "wishDigest", decision, source_id as "sourceId"
    from rule_reason_pairs where org_id = ${tx.orgId} and project_id = ${projectId} and (${ruleIds === null} or rule_id = any(${uuidArray([...(ruleIds ?? [])])}::uuid[]))
    order by rule_id, score desc, id`
}

/** Pairs that wait for an agent: new ones, and those of before that are looked at again. What a person said of one is not touched. */
export async function putPairs(tx: OrgTx, projectId: string, rows: ReadonlyArray<Pick<PairRow, 'ruleId' | 'wishId' | 'score' | 'words' | 'files' | 'lines' | 'days' | 'ruleKey' | 'wishDigest'>>, at: Date): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    await tx.named('specs.rule_reasons.pairs_put')`
      insert into rule_reason_pairs as p (id, org_id, project_id, document_id, rule_id, wish_id, score, words, files, lines, days, rule_key, wish_digest, created_at, updated_at)
      select n.id, ${tx.orgId}, ${projectId}, f.document_id, n."ruleId", n."wishId", n.score, n.words, n.files, n.lines, n.days, n."ruleKey", n."wishDigest", ${at}, ${at}
      from jsonb_to_recordset(${rows.slice(i, i + 500).map((r) => ({ ...r, id: Bun.randomUUIDv7() }))}::jsonb)
          as n(id uuid, "ruleId" uuid, "wishId" uuid, score real, words text[], files text[], lines boolean, days integer, "ruleKey" text, "wishDigest" text)
        join feature_rules f on f.org_id = ${tx.orgId} and f.id = n."ruleId" join rule_wishes w on w.org_id = ${tx.orgId} and w.id = n."wishId"
      on conflict (org_id, rule_id, wish_id) do update set score = excluded.score, files = excluded.files, lines = excluded.lines, days = excluded.days, waits = true,
        words = excluded.words, updated_at = excluded.updated_at
      where p.decision is null`
  }
}

/** Pairs that nobody said anything of and that are not asked about any more. */
export async function deletePairs(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.rule_reasons.pairs_delete')`delete from rule_reason_pairs where org_id = ${tx.orgId} and id = any(${uuidArray([...ids])}::uuid[]) and decision is null`
}

export interface AnsweredPair {
  id: string
  fit: number
  words: string[]
  quote: string | null
  ruleKey: string
  wishDigest: string
}
export async function answerPairs(tx: OrgTx, rows: readonly AnsweredPair[], at: Date): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.rule_reasons.pairs_answer')`
    update rule_reason_pairs p set fit = n.fit, words = n.words, quote = n.quote, rule_key = n."ruleKey", wish_digest = n."wishDigest", waits = false, updated_at = ${at}
    from jsonb_to_recordset(${[...rows]}::jsonb) as n(id uuid, fit smallint, words text[], quote text, "ruleKey" text, "wishDigest" text) where p.org_id = ${tx.orgId} and p.id = n.id and p.decision is null`
}

/** The rules with pairs that wait, those of one document together; `again`: those that an agent was asked about in vain. */
export async function waitingRules(tx: OrgTx, projectId: string, { tries, not, limit }: { tries: number; not: readonly string[]; limit: number }): Promise<Array<{ ruleId: string; tries: number; pairs: number }>> {
  return tx.named('specs.rule_reasons.rules_waiting')<{ ruleId: string; tries: number; pairs: number }>`
    select r.rule_id as "ruleId", r.tries, count(*)::int as pairs from rule_reason_rules r join rule_reason_pairs p on p.org_id = r.org_id and p.rule_id = r.rule_id and p.waits and p.decision is null
      join feature_rules f on f.org_id = r.org_id and f.id = r.rule_id and f.gone_at is null
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.tries < ${tries} and not (r.rule_id = any(${uuidArray([...not])}::uuid[]))
    group by r.rule_id, r.tries, r.document_id, f.position order by r.tries > 0, r.document_id, f.position, r.rule_id limit ${limit}`
}

/** An agent was asked about these rules and said nothing of them. After `most` tries they wait no longer. */
export async function askedInVain(tx: OrgTx, ruleIds: readonly string[], most: number, at: Date): Promise<void> {
  if (ruleIds.length === 0) return
  const ids = uuidArray([...ruleIds])
  await tx.named('specs.rule_reasons.asked_in_vain')`
    update rule_reason_rules set tries = tries + 1, looked_at = case when tries + 1 >= ${most} then ${at}::timestamptz else looked_at end where org_id = ${tx.orgId} and rule_id = any(${ids}::uuid[])`
}
/** What no agent answered is asked again when a person compares again. */
export async function askAgain(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.rule_reasons.ask_again')`update rule_reason_rules set tries = 0 where org_id = ${tx.orgId} and project_id = ${projectId} and tries > 0`
}
export async function answeredRules(tx: OrgTx, ruleIds: readonly string[], at: Date): Promise<void> {
  if (ruleIds.length === 0) return
  await tx.named('specs.rule_reasons.answered')`update rule_reason_rules set tries = 0, looked_at = ${at} where org_id = ${tx.orgId} and rule_id = any(${uuidArray([...ruleIds])}::uuid[])`
}

/** Titles and quotes without these names, which an agent met in them. `clean` answers a text without them. */
export async function takeNamesOut(tx: OrgTx, projectId: string, names: readonly string[], clean: (text: string) => string, at: Date): Promise<void> {
  if (names.length === 0) return
  const inText = (column: ReturnType<OrgTx['fragment']>) => tx.fragment`exists (select 1 from unnest(${textArray([...names])}::text[]) x where position(lower(x) in lower(${column})) > 0)`
  const titles = await tx.named('specs.rule_reasons.titles_with_names')<{ id: string; title: string }>`
    select id, title from rule_wishes where org_id = ${tx.orgId} and project_id = ${projectId} and ${inText(tx.fragment`title`)}`
  const changed = titles.flatMap((t) => (clean(t.title) === t.title ? [] : [{ id: t.id, title: clean(t.title).slice(0, 300) }]))
  if (changed.length > 0) {
    await tx.named('specs.rule_reasons.titles_clean')`
      update rule_wishes w set title = n.title, updated_at = ${at} from jsonb_to_recordset(${changed}::jsonb) as n(id uuid, title text) where w.org_id = ${tx.orgId} and w.id = n.id`
  }
}

// ---- jobs ----

export interface JobRow {
  id: string
  checkId: string
  agentJobId: string | null
  ruleIds: string[]
  chars: number
  maxCostUsd: number
  answered: number
}
const JOB = (tx: OrgTx) => tx.fragment`
  id, check_id as "checkId", agent_job_id as "agentJobId", rule_ids as "ruleIds", chars, max_cost_usd::float8 as "maxCostUsd", answered`

export async function insertJob(tx: OrgTx, check: Pick<CheckRow, 'id' | 'projectId'>, j: Omit<JobRow, 'checkId' | 'answered'>, at: Date): Promise<void> {
  await tx.named('specs.rule_reasons.job_insert')`
    insert into rule_reason_jobs (id, org_id, project_id, check_id, agent_job_id, rule_ids, chars, max_cost_usd, created_at)
    values (${j.id}, ${tx.orgId}, ${check.projectId}, ${check.id}, ${j.agentJobId}::uuid, ${uuidArray(j.ruleIds)}::uuid[], ${j.chars}, ${j.maxCostUsd}, ${at})`
}
export async function runningJobs(tx: OrgTx, checkId: string): Promise<JobRow[]> {
  return tx.named('specs.rule_reasons.jobs_running')<JobRow>`select ${JOB(tx)} from rule_reason_jobs where org_id = ${tx.orgId} and check_id = ${checkId} and ended_at is null order by id`
}
/** The job of a comparison that an agent job is; one that ended is none any more. */
export async function jobOf(tx: OrgTx, agentJobId: string): Promise<JobRow | null> {
  const [row] = await tx.named('specs.rule_reasons.job_of')<JobRow>`select ${JOB(tx)} from rule_reason_jobs where org_id = ${tx.orgId} and agent_job_id = ${agentJobId} and ended_at is null`
  return row ?? null
}
export async function setAnswered(tx: OrgTx, id: string, answered: number): Promise<void> {
  await tx.named('specs.rule_reasons.job_answered')`update rule_reason_jobs set answered = ${answered} where org_id = ${tx.orgId} and id = ${id}`
}
export async function endJob(tx: OrgTx, id: string, end: { costUsd: number; error: string | null }, at: Date): Promise<void> {
  await tx.named('specs.rule_reasons.job_end')`update rule_reason_jobs set cost_usd = ${end.costUsd}, error = ${end.error}, ended_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}
/** What the last jobs that ended with an answer cost, and for how many rules. */
export async function jobCosts(tx: OrgTx, checkId: string): Promise<Array<{ rules: number; costUsd: number }>> {
  return tx.named('specs.rule_reasons.job_costs')<{ rules: number; costUsd: number }>`
    select answered as rules, cost_usd::float8 as "costUsd" from rule_reason_jobs where org_id = ${tx.orgId} and check_id = ${checkId} and ended_at is not null and answered > 0 and cost_usd > 0 order by ended_at desc limit 50`
}
