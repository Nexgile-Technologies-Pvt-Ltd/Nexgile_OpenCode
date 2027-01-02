/**
 * DOR-7 (#2312): the rows of the agents that people ask in a ticket (migration `ticket_agents`): the settings of each project, what a
 * webhook said, the runs, and the comments that they wrote. Nothing here calls a tracker or starts a thread.
 */
import type { OrgTx } from '@nexgile/db'
import type { AutomationStartedBy, CoworkThreadQuestion, TrackerConnectionKind } from '@nexgile/platform-client'
import { ofClosedProject } from '../../specs/authz.ts'
import { productOf } from '../../trackers/products.ts'
import type { TalkAccount, TicketNews } from '../../trackers/talk.ts'
import { textArray } from '../../testing/store.ts'
import { uuidArray } from '../store.ts'

// ── what the agent writes, for the whole organisation ───────────────────────

export interface TicketWriting {
  status: boolean
  questions: boolean
  report: boolean
  version: number
}

export async function writingOf(tx: OrgTx, opts: { lock?: boolean } = {}): Promise<TicketWriting> {
  const [row] = await tx.named('ticket_agents.writing')<TicketWriting>`
    select writes_status as status, writes_questions as questions, writes_report as report, version from ticket_agent_settings where org_id = ${tx.orgId} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? { status: true, questions: true, report: true, version: 0 }
}

/** False: somebody else changed it since `version`. */
export async function saveWriting(tx: OrgTx, to: Omit<TicketWriting, 'version'>, version: number, by: string, now: Date): Promise<boolean> {
  const rows = await tx.named('ticket_agents.save_writing')<{ version: number }>`
    insert into ticket_agent_settings (org_id, writes_status, writes_questions, writes_report, version, updated_by, updated_at)
    values (${tx.orgId}, ${to.status}, ${to.questions}, ${to.report}, 1, ${by}, ${now})
    on conflict (org_id) do update set writes_status = excluded.writes_status, writes_questions = excluded.writes_questions, writes_report = excluded.writes_report,
      version = ticket_agent_settings.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      where ticket_agent_settings.version = ${version}
    returning version`
  return rows.length > 0 && (version > 0 || rows[0]!.version === 1)
}

// ── the settings of a project ────────────────────────────────────────────────

export interface AgentProject {
  trackerId: string
  assigned: boolean
  mentioned: boolean
  startedBy: AutomationStartedBy
  repositoryId: string | null
  accounts: TalkAccount[]
  accountsAt: Date | null
  problem: string | null
  version: number
  /** When a person changed them last. */
  updatedAt: Date
}

const PROJECT = (tx: OrgTx) => tx.fragment`
  tracker_id as "trackerId", assigned, mentioned, started_by as "startedBy", repository_id as "repositoryId", accounts, accounts_at as "accountsAt", problem, version, updated_at as "updatedAt"`

/** The projects of Specs that follow this project of a tracker, the oldest first: one, or two when two connections see it. None that is archived, or that can only be read (RPL-9): nothing that is said in a ticket reaches it. */
export async function followersOf(tx: OrgTx, trackerIds: readonly string[]): Promise<string[]> {
  const rows = await tx.named('ticket_agents.followers')<{ id: string }>`
    select distinct p.id, p.created_at from tracker_projects p join tracker_projects q on q.org_id = p.org_id and q.address = p.address and q.external_id = p.external_id
    where p.org_id = ${tx.orgId} and q.id = any(${uuidArray(trackerIds)}::uuid[]) and p.state = 'active' and not ${ofClosedProject(tx, tx.fragment`p.org_id`, tx.fragment`p.project_id`)} order by p.created_at, p.id limit 20`
  return rows.map((r) => r.id)
}

export async function agentProject(tx: OrgTx, trackerId: string, opts: { lock?: boolean } = {}): Promise<AgentProject | null> {
  const [row] = await tx.named('ticket_agents.project')<AgentProject>`
    select ${PROJECT(tx)} from ticket_agent_projects where org_id = ${tx.orgId} and tracker_id = ${trackerId} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

/** The accounts to which a ticket is given so that an agent works on it. Who keeps work items and tickets in step takes none of them for a person, and takes no ticket away from them. */
export async function agentAccounts(tx: OrgTx, trackerId: string): Promise<ReadonlySet<string>> {
  const [row] = await tx.named('ticket_agents.assignees')<{ accounts: TalkAccount[] }>`select accounts from ticket_agent_projects where org_id = ${tx.orgId} and tracker_id = ${trackerId} and assigned`
  return new Set(row?.accounts.map((a) => a.id))
}

/** Makes the row, or changes it when it is at `version` still; null: somebody else changed it meanwhile. */
export async function saveAgentProject(tx: OrgTx, trackerId: string, to: Pick<AgentProject, 'assigned' | 'mentioned' | 'startedBy' | 'repositoryId'>, version: number, by: string, now: Date): Promise<AgentProject | null> {
  const rows = await tx.named('ticket_agents.save_project')<AgentProject>`
    insert into ticket_agent_projects (org_id, tracker_id, assigned, mentioned, started_by, repository_id, version, updated_by, updated_at)
    values (${tx.orgId}, ${trackerId}, ${to.assigned}, ${to.mentioned}, ${to.startedBy}::jsonb, ${to.repositoryId}, 1, ${by}, ${now})
    on conflict (org_id, tracker_id) do update set assigned = excluded.assigned, mentioned = excluded.mentioned, started_by = excluded.started_by, repository_id = excluded.repository_id,
      version = ticket_agent_projects.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      where ticket_agent_projects.version = ${version}
    returning ${PROJECT(tx)}`
  const row = rows[0]
  return row && (version > 0 || row.version === 1) ? row : null
}

/** Whose accounts the tokens are, as the tracker says it. */
export async function saveAccounts(tx: OrgTx, trackerId: string, accounts: readonly TalkAccount[], now: Date): Promise<void> {
  await tx.named('ticket_agents.accounts')`
    update ticket_agent_projects set accounts = (${{ all: accounts }}::jsonb)->'all', accounts_at = ${now} where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
}

/** Null: nothing is in the way any more. */
export async function noteProblem(tx: OrgTx, trackerId: string, problem: string | null, now: Date): Promise<void> {
  await tx.named('ticket_agents.problem')`
    update ticket_agent_projects set problem = ${problem}, problem_at = ${problem === null ? null : now} where org_id = ${tx.orgId} and tracker_id = ${trackerId} and problem is distinct from ${problem}`
}

/** When a token of the connection was given last: from then on it may be another account. */
export async function tokensSince(tx: OrgTx, trackerId: string): Promise<Date | null> {
  const [row] = await tx.named('ticket_agents.tokens_since')<{ at: Date | null }>`
    select greatest(c.updated_at, w.set_at) as at from tracker_projects p join knowledge_connections c on c.org_id = p.org_id and c.id = p.connection_id
      left join tracker_writers w on w.org_id = p.org_id and w.connection_id = p.connection_id where p.org_id = ${tx.orgId} and p.id = ${trackerId}`
  return row?.at ?? null
}

/** Below which address the ids of tickets are of one ticket each: where they are numbers in a project, that of the project. */
export const placeOf = (tracker: { kind: TrackerConnectionKind; address: string; externalId: string }): string => (productOf(tracker.kind).talk?.idsOfProject ? `${tracker.address}#${tracker.externalId}` : tracker.address)

export const isOwn = (accounts: readonly TalkAccount[], id: string | null | undefined): boolean => id !== null && id !== undefined && accounts.some((a) => a.id === id)
/** Whether a name in a text is one of them: the tracker writes the handle there, where it has one. */
export const isNamed = (accounts: readonly TalkAccount[], name: string): boolean => accounts.some((a) => (a.handle ?? a.id) === name)

// ── news ─────────────────────────────────────────────────────────────────────

export interface NewsRow {
  id: string
  trackerId: string
  kind: TicketNews['kind']
  changeId: string
  account: string | null
  accountName: string | null
  toAccount: string | null
  fromAccount: string | null
  toldAt: Date
}

/** Keeps what was said, once for each change; false: it is known. A comment that asked for nothing and was changed since is looked at again. */
export async function insertNews(tx: OrgTx, of: { trackerId: string; address: string }, news: TicketNews, now: Date): Promise<boolean> {
  const rows = await tx.named('ticket_agents.insert_news')<{ id: string }>`
    insert into ticket_agent_news (id, org_id, tracker_id, address, ticket_id, kind, change_id, account, account_name, to_account, from_account, told_at, heard_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${of.trackerId}, ${of.address}, ${news.ticket}, ${news.kind}, ${news.change}, ${news.by?.id ?? null}, ${news.by?.name ?? null},
            ${news.kind === 'assignee' ? news.to : null}, ${news.kind === 'assignee' ? news.from : null}, ${news.at}, ${now})
    on conflict (org_id, address, kind, change_id) do update set done_at = null, result = null, heard_at = excluded.heard_at, tracker_id = excluded.tracker_id
      where ticket_agent_news.kind = 'comment' and ticket_agent_news.result = 'not_for_it'
    returning id`
  return rows.length > 0
}

/** Of these tickets, the comments that a webhook told of, by the ids that the copy has for them. */
export async function commentsTold(tx: OrgTx, address: string, ticketIds: readonly string[], copyId: (id: string) => string): Promise<ReadonlySet<string>> {
  const rows = await tx.named('ticket_agents.comments_told')<{ id: string }>`
    select change_id as id from ticket_agent_news where org_id = ${tx.orgId} and address = ${address} and ticket_id = any(${textArray(ticketIds)}::text[]) and kind = 'comment'`
  return new Set(rows.map((r) => copyId(r.id)))
}
/** Whether it is known what the tracker's own list of changes says: a webhook may have told it with another id and a moment sooner. */
export async function toldAlready(tx: OrgTx, address: string, news: TicketNews, withinMs: number): Promise<boolean> {
  const [to, from] = news.kind === 'assignee' ? [news.to, news.from] : [null, null]
  const rows = await tx.named('ticket_agents.told_already')<{ one: number }>`
    select 1 as one from ticket_agent_news where org_id = ${tx.orgId} and address = ${address} and ticket_id = ${news.ticket} and kind = ${news.kind}
      and (change_id = ${news.change} or (kind <> 'comment' and to_account is not distinct from ${to} and from_account is not distinct from ${from} and told_at >= ${new Date(news.at.getTime() - withinMs)})) limit 1`
  return rows.length > 0
}

const HOLD_MS = 3 * 60_000

/** The news of a ticket that nobody looked at yet, held for `holder`; `busy`: somebody else looks at that ticket now. */
export async function takeNews(tx: OrgTx, address: string, ticketId: string, holder: string, now: Date): Promise<NewsRow[] | 'busy'> {
  await tx.named('ticket_agents.ticket_lock')`select pg_advisory_xact_lock(hashtextextended(${`ticket-agents:${tx.orgId}:${address}:${ticketId}`}, 0))`
  const [held] = await tx.named('ticket_agents.news_held')<{ one: number }>`
    select 1 as one from ticket_agent_news where org_id = ${tx.orgId} and address = ${address} and ticket_id = ${ticketId} and done_at is null and held_until > ${now} and held_by <> ${holder} limit 1`
  if (held) return 'busy'
  const rows = await tx.named('ticket_agents.take_news')<NewsRow>`
    update ticket_agent_news set held_by = ${holder}, held_until = ${new Date(now.getTime() + HOLD_MS)}
    where org_id = ${tx.orgId} and address = ${address} and ticket_id = ${ticketId} and done_at is null
    returning id, tracker_id as "trackerId", kind, change_id as "changeId", account, account_name as "accountName", to_account as "toAccount", from_account as "fromAccount", told_at as "toldAt"`
  return rows.sort((a, b) => a.toldAt.getTime() - b.toldAt.getTime() || (a.id < b.id ? -1 : 1))
}

export async function newsDone(tx: OrgTx, holder: string, results: ReadonlyArray<{ id: string; result: string }>, now: Date): Promise<void> {
  if (results.length === 0) return
  await tx.named('ticket_agents.news_done')`
    update ticket_agent_news n set done_at = ${now}, result = r.result, held_by = null, held_until = null
    from jsonb_to_recordset((${{ rows: results }}::jsonb)->'rows') as r(id uuid, result text) where n.org_id = ${tx.orgId} and n.id = r.id and n.held_by = ${holder}`
}

export async function letNewsGo(tx: OrgTx, holder: string): Promise<void> {
  await tx.named('ticket_agents.let_news_go')`update ticket_agent_news set held_by = null, held_until = null where org_id = ${tx.orgId} and held_by = ${holder} and done_at is null`
}

// ── the runs ─────────────────────────────────────────────────────────────────

/** Somebody who said something to the agent and may not start work: they are told in the comment that changes. Or another place in the ticket where the agent was called, which waits for a word. */
export type Aside = { account: TalkAccount } | { calls: string }
export interface AgentRun {
  id: string
  trackerId: string
  address: string
  kind: TrackerConnectionKind
  ticketId: string
  ticketKey: string
  itemId: string | null
  threadId: string
  how: 'assigned' | 'mentioned'
  askedBy: string | null
  askedByName: string | null
  round: number
  state: 'working' | 'ended'
  /** `system_off`, `archived`: what became of the project that follows the ticket (with-project.ts). */
  endedAs: 'taken_away' | 'closed' | 'gone' | 'told_to' | 'system_off' | 'archived' | null
  endedBy: string | null
  textDigest: string
  textToldAt: Date | null
  textWaits: boolean
  followsStatus: boolean
  asides: Aside[]
  writeFailures: number
  roundAt: Date
  createdAt: Date
}

const RUN = (tx: OrgTx) => tx.fragment`
  r.id, r.tracker_id as "trackerId", r.address, p.kind, r.ticket_id as "ticketId", r.ticket_key as "ticketKey", r.item_id as "itemId", r.thread_id as "threadId", r.how, r.asked_by as "askedBy", u.display_name as "askedByName",
  r.round, r.state, r.ended_as as "endedAs", r.ended_by as "endedBy", r.text_digest as "textDigest", r.text_told_at as "textToldAt", r.text_waits as "textWaits", r.follows_status as "followsStatus", r.asides,
  r.write_failures as "writeFailures", r.round_at as "roundAt", r.created_at as "createdAt"`
const RUN_FROM = (tx: OrgTx) => tx.fragment`ticket_agent_runs r join tracker_projects p on p.org_id = r.org_id and p.id = r.tracker_id left join users u on u.id = r.asked_by`

export async function insertRun(tx: OrgTx, r: Pick<AgentRun, 'id' | 'trackerId' | 'address' | 'ticketId' | 'ticketKey' | 'itemId' | 'threadId' | 'how' | 'askedBy' | 'textDigest'>, now: Date): Promise<void> {
  await tx.named('ticket_agents.insert_run')`
    insert into ticket_agent_runs (id, org_id, tracker_id, address, ticket_id, ticket_key, item_id, thread_id, how, asked_by, text_digest, round_at, created_at, updated_at)
    values (${r.id}, ${tx.orgId}, ${r.trackerId}, ${r.address}, ${r.ticketId}, ${r.ticketKey}, ${r.itemId}, ${r.threadId}, ${r.how}, ${r.askedBy}, ${r.textDigest}, ${now}, ${now}, ${now})`
}

/** The newest run of a ticket. */
export async function runOfTicket(tx: OrgTx, address: string, ticketId: string): Promise<AgentRun | null> {
  const [row] = await tx.named('ticket_agents.run_of_ticket')<AgentRun>`
    select ${RUN(tx)} from ${RUN_FROM(tx)} where r.org_id = ${tx.orgId} and r.address = ${address} and r.ticket_id = ${ticketId} order by (r.state = 'working') desc, r.created_at desc limit 1`
  return row ?? null
}

/** The same for some tickets, as far as it is needed to see whether one of them holds something new. */
export async function newestRuns(tx: OrgTx, address: string, ticketIds: readonly string[]): Promise<Map<string, Pick<AgentRun, 'state' | 'how' | 'roundAt' | 'textDigest'>>> {
  const rows = await tx.named('ticket_agents.newest_runs')<Pick<AgentRun, 'ticketId' | 'state' | 'how' | 'roundAt' | 'textDigest'>>`
    select distinct on (ticket_id) ticket_id as "ticketId", state, how, round_at as "roundAt", text_digest as "textDigest" from ticket_agent_runs
    where org_id = ${tx.orgId} and address = ${address} and ticket_id = any(${textArray(ticketIds)}::text[]) order by ticket_id, (state = 'working') desc, created_at desc`
  return new Map(rows.map((r) => [r.ticketId, r]))
}

export async function readRun(tx: OrgTx, by: { id: string } | { threadId: string }, opts: { lock?: boolean } = {}): Promise<AgentRun | null> {
  const which = 'id' in by ? tx.fragment`r.id = ${by.id}` : tx.fragment`r.thread_id = ${by.threadId}`
  const [row] = await tx.named('ticket_agents.run')<AgentRun>`select ${RUN(tx)} from ${RUN_FROM(tx)} where r.org_id = ${tx.orgId} and ${which} ${opts.lock ? tx.fragment`for no key update of r` : tx.fragment``}`
  return row ?? null
}

export type RunPatch = Partial<Pick<AgentRun, 'state' | 'round' | 'endedAs' | 'endedBy' | 'textDigest' | 'textToldAt' | 'textWaits' | 'followsStatus' | 'asides' | 'roundAt' | 'writeFailures' | 'itemId'>>

export async function saveRun(tx: OrgTx, before: AgentRun, patch: RunPatch, now: Date): Promise<AgentRun> {
  const r = { ...before, ...patch }
  await tx.named('ticket_agents.save_run')`
    update ticket_agent_runs set state = ${r.state}, round = ${r.round}, ended_as = ${r.endedAs}, ended_by = ${r.endedBy}, text_digest = ${r.textDigest}, text_told_at = ${r.textToldAt}, text_waits = ${r.textWaits},
      follows_status = ${r.followsStatus}, asides = (${{ all: r.asides }}::jsonb)->'all', round_at = ${r.roundAt}, write_failures = ${r.writeFailures}, item_id = ${r.itemId}, updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${before.id}`
  return r
}

/** The tickets with an agent at work which the tracker does not show in this project any more. */
export async function goneAtWork(tx: OrgTx, trackerId: string): Promise<Array<{ address: string; ticketId: string }>> {
  return tx.named('ticket_agents.gone_at_work')<{ address: string; ticketId: string }>`
    select r.address, r.ticket_id as "ticketId" from ticket_agent_runs r join tracker_items i on i.org_id = r.org_id and i.tracker_id = r.tracker_id and i.external_id::text = r.ticket_id and i.state = 'gone'
    where r.org_id = ${tx.orgId} and r.tracker_id = ${trackerId} and r.state = 'working'`
}

/** The tickets of this project with an agent at work, the ones that began first. */
export async function ticketsAtWork(tx: OrgTx, trackerId: string, limit: number): Promise<string[]> {
  const rows = await tx.named('ticket_agents.tickets_at_work')<{ id: string }>`
    select ticket_id as id from ticket_agent_runs where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'working' order by created_at, id limit ${limit}`
  return rows.map((r) => r.id)
}

/** The runs at work on the tickets that a project of Specs follows, the ones that began first. */
export const runsOfProject = (tx: OrgTx, projectId: string): Promise<Array<Pick<AgentRun, 'id' | 'threadId'>>> =>
  tx.named('ticket_agents.at_work_in_project')<Pick<AgentRun, 'id' | 'threadId'>>`
    select r.id, r.thread_id as "threadId" from ticket_agent_runs r join tracker_projects p on p.org_id = r.org_id and p.id = r.tracker_id
    where r.org_id = ${tx.orgId} and p.project_id = ${projectId} and r.state = 'working' order by r.created_at, r.id`

/** Whether another run is at work on the ticket. */
export async function otherAtWork(tx: OrgTx, run: Pick<AgentRun, 'id' | 'address' | 'ticketId'>): Promise<boolean> {
  const rows = await tx.named('ticket_agents.other_at_work')<{ one: number }>`
    select 1 as one from ticket_agent_runs where org_id = ${tx.orgId} and address = ${run.address} and ticket_id = ${run.ticketId} and state = 'working' and id <> ${run.id} limit 1`
  return rows.length > 0
}

/** The work item that is paired with the ticket in the tracker's project. */
export async function itemOfTicket(tx: OrgTx, trackerId: string, ticketId: string): Promise<{ id: string; projectId: string; specId: string | null } | null> {
  const [row] = await tx.named('ticket_agents.item_of_ticket')<{ id: string; projectId: string; specId: string | null }>`
    select i.id, i.project_id as "projectId", i.spec_id as "specId" from tracker_links l join work_items i on i.org_id = l.org_id and i.id = l.item_id
    where l.org_id = ${tx.orgId} and l.tracker_id = ${trackerId} and l.external_id = ${ticketId} and l.state = 'linked' limit 1`
  return row ?? null
}

// ── the comments ─────────────────────────────────────────────────────────────

export type CommentKind = 'status' | 'question' | 'report' | 'refusal'
export interface CommentWords {
  question?: CoworkThreadQuestion
  /** Of a refusal: why, as a sentence. */
  why?: string
  account?: TalkAccount
}
export interface AgentComment {
  id: string
  trackerId: string
  address: string
  ticketId: string
  runId: string | null
  round: number
  kind: CommentKind
  n: number
  account: string | null
  words: CommentWords | null
  answered: 'ticket' | 'app' | null
  externalId: string | null
  state: 'wanted' | 'there' | 'gone' | 'refused'
  digest: string | null
  said: string | null
  triedAt: Date | null
  writtenAt: Date | null
  createdAt: Date
}

const COMMENT = (tx: OrgTx) => tx.fragment`
  id, tracker_id as "trackerId", address, ticket_id as "ticketId", run_id as "runId", round, kind, n, account, words, answered, external_id as "externalId", state, digest, said, tried_at as "triedAt", written_at as "writtenAt", created_at as "createdAt"`

export async function commentsOfRound(tx: OrgTx, run: Pick<AgentRun, 'id' | 'round'>): Promise<AgentComment[]> {
  return tx.named('ticket_agents.comments')<AgentComment>`select ${COMMENT(tx)} from ticket_agent_comments where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} order by created_at, id`
}

export async function readComment(tx: OrgTx, id: string): Promise<AgentComment | null> {
  const [row] = await tx.named('ticket_agents.comment')<AgentComment>`select ${COMMENT(tx)} from ticket_agent_comments where org_id = ${tx.orgId} and id = ${id}`
  return row ?? null
}

/** Makes the row of a comment that is to be written; null: it is there already. */
export async function wantComment(tx: OrgTx, run: Pick<AgentRun, 'id' | 'trackerId' | 'address' | 'ticketId' | 'round'>, kind: Exclude<CommentKind, 'refusal'>, n: number, words: CommentWords | null, now: Date): Promise<AgentComment | null> {
  const [row] = await tx.named('ticket_agents.want_comment')<AgentComment>`
    insert into ticket_agent_comments (id, org_id, tracker_id, address, ticket_id, run_id, round, kind, n, words, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${run.trackerId}, ${run.address}, ${run.ticketId}, ${run.id}, ${run.round}, ${kind}, ${n}, ${words}::jsonb, ${now})
    on conflict do nothing returning ${COMMENT(tx)}`
  return row ?? null
}

/** An answer to somebody: once for each person and ticket, with other words when the reason is another one; `eachTime`: every time, because the tracker shows each question in a place of its own. Answers its id when there is something to write. */
export async function wantRefusal(tx: OrgTx, of: { trackerId: string; address: string; ticketId: string; account: TalkAccount; why: string; eachTime?: boolean }, now: Date): Promise<string | null> {
  const [row] = await tx.named('ticket_agents.want_refusal')<{ id: string }>`
    insert into ticket_agent_comments (id, org_id, tracker_id, address, ticket_id, kind, account, account_name, words, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${of.trackerId}, ${of.address}, ${of.ticketId}, 'refusal', ${of.account.id}, ${of.account.name}, ${{ why: of.why, account: of.account }}::jsonb, ${now})
    on conflict (org_id, address, ticket_id, account) where run_id is null do update set words = excluded.words, tracker_id = excluded.tracker_id
      ${of.eachTime ? tx.fragment`, id = excluded.id, state = 'wanted', external_id = null, digest = null, said = null, tried_at = null, written_at = null, created_at = excluded.created_at` : tx.fragment`where ticket_agent_comments.words->>'why' is distinct from excluded.words->>'why'`}
    returning id`
  return row?.id ?? null
}

export type CommentPatch = Partial<Pick<AgentComment, 'answered' | 'externalId' | 'state' | 'digest' | 'said' | 'triedAt' | 'writtenAt'>>
export async function saveComment(tx: OrgTx, before: AgentComment, patch: CommentPatch): Promise<AgentComment> {
  const c = { ...before, ...patch }
  await tx.named('ticket_agents.save_comment')`
    update ticket_agent_comments set answered = ${c.answered}, external_id = ${c.externalId}, state = ${c.state}, digest = ${c.digest}, said = ${c.said}, tried_at = ${c.triedAt}, written_at = ${c.writtenAt} where org_id = ${tx.orgId} and id = ${before.id}`
  return c
}

/** The question that waits was answered. What it asked stays until the round is over. */
export async function questionAnswered(tx: OrgTx, run: Pick<AgentRun, 'id' | 'round'>, where: 'ticket' | 'app'): Promise<void> {
  await tx.named('ticket_agents.question_answered')`
    update ticket_agent_comments set answered = ${where} where org_id = ${tx.orgId} and run_id = ${run.id} and round = ${run.round} and kind = 'question' and answered is null`
}

/** Of these ids of comments, those that the agent wrote. */
export async function ownAmong(tx: OrgTx, address: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('ticket_agents.own_comments')<{ id: string }>`
    select external_id as id from ticket_agent_comments where org_id = ${tx.orgId} and address = ${address} and external_id = any(${textArray(ids)}::text[])`
  return new Set(rows.map((r) => r.id))
}

/** `taken`: the caller writes the comments of the run, until `until`. `held`: somebody else does now. `waits`: the tracker is asked again later, and a job is there for that. */
export async function takeWriting(tx: OrgTx, runId: string, now: Date, until: Date): Promise<'taken' | 'held' | 'waits' | 'gone'> {
  const rows = await tx.named('ticket_agents.take_writing')<{ id: string }>`
    update ticket_agent_runs set write_at = ${until}, write_waits = false where org_id = ${tx.orgId} and id = ${runId} and (write_at is null or write_at <= ${now}) returning id`
  if (rows.length > 0) return 'taken'
  const [row] = await tx.named('ticket_agents.writing_held')<{ waits: boolean }>`select write_waits as waits from ticket_agent_runs where org_id = ${tx.orgId} and id = ${runId}`
  return row ? (row.waits ? 'waits' : 'held') : 'gone'
}
/** `waitsUntil`: nothing is written before. */
export async function endWriting(tx: OrgTx, runId: string, failures: number, waitsUntil: Date | null): Promise<void> {
  await tx.named('ticket_agents.end_writing')`
    update ticket_agent_runs set write_at = ${waitsUntil}, write_waits = ${waitsUntil !== null}, write_failures = ${failures} where org_id = ${tx.orgId} and id = ${runId}`
}
