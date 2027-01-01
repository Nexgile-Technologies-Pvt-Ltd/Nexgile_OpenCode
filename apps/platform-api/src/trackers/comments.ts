/**
 * JSY-3 (#1092): the comments of the copied tickets (`tracker_comments`), and which of them are read.
 *
 * A comment that is not read is not stored, not even its author: the ticket keeps its number and why (`comments_out`), so
 * that a person or an agent who sees comments 1 to 13 and 15 knows that there is a fourteenth.
 *
 * - **Limited** ones, which Jira shows only to a group, a role or the team of a service desk, are left out unless an Owner or
 *   Admin wants them (`config.readComments`: `all`): everybody in the Specs project reads the copy. A file that such a comment
 *   shows, or that its author attached just before writing it, is not named either.
 * - **Programs** are left out: Jira's apps, and the names of a list that Owners and Admins change.
 * - **Pure status texts** ("Done", "Merged", "+1") are left out: they are noise in a list that is read for decisions. The
 *   rule is narrow on purpose: a "yes", an "ok" or an "approved" may be the answer to a question, and stays.
 * - **An agent's own** (DOR-7): what an agent wrote into the ticket that it works on is no news of the ticket. It is known by its id.
 * - Secrets and personal data: as a ticket's text (items.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_BOTS, TRACKER_COMMENT_LEFT_OUT, type KnowledgeFileStatus, type PersonalDataPolicy, type TrackerCommentLeftOut, type TrackerCommentReading } from '@nexgile/platform-client'
import type { FlagService } from '../flags/flags.ts'
import type { ReadComment, ReadFile, ReadTicket } from './client.ts'
import { PUT_RIGHT } from './send/rules.ts'

/** Kill switch: while off no comment is read, and what was read is not shown. */
export const TRACKER_COMMENTS_FLAG = 'specs.tracker_comments'
export const commentsOnOf = (deps: { flags: Pick<FlagService, 'isEnabled'> }) => (orgId: string): boolean => deps.flags.isEnabled(TRACKER_COMMENTS_FLAG, { orgId })

/** What a project's config says of comments. */
export interface CommentConfig {
  readComments?: TrackerCommentReading
  bots?: string[]
}
export const readingOf = (config: CommentConfig): TrackerCommentReading => config.readComments ?? 'open'
export const botsOf = (config: CommentConfig): readonly string[] => config.bots ?? TRACKER_BOTS

/** The numbers of the comments that are not here; of the older ones, how many they are. */
export type LeftOutComments = Partial<Record<Exclude<TrackerCommentLeftOut, 'older'>, number[]>> & { older?: number }

export interface CommentRow {
  external_id: string
  number: number
  author: string | null
  body: string
  limited: boolean
  created_on: string
  changed_on: string
}
export interface FileFacts {
  id: string
  name: string
  type: string
  size: number
  by: string | null
  at: string
}
/** What the copy keeps beside a ticket. */
export interface ReadAside {
  comments_total: number
  comments_out: LeftOutComments
  files: FileFacts[]
  comments: CommentRow[]
}

const STATUS_CHARS = 80
const STATUS_WORDS =
  'done|fixed|resolved|closed|closing|reopened|merged|deployed|released|shipped|started|starting|picked up|on it|in progress|in review|in testing|ready for (?:review|qa|testing|test)|moved to [\\p{L} ]{1,30}|assigned|reassigned|verified|tested|bump|ping|any (?:update|news)s?|up|thanks|thank you|thx|ty|erledigt|fertig|behoben|gel[oö]st|geschlossen|in arbeit|in pr[uü]fung|bereit zum testen|getestet|danke|vielen dank'
const STATUS_ONLY = new RegExp(`^(?:(?:this |it )?(?:is|was|has been|ist|wurde) )?(?:now |all |already |jetzt )?(?:${STATUS_WORDS})(?: (?:now|already|today|again|all|heute|to (?:dev|qa|test|testing|staging|production|prod|main|master|develop)|on (?:dev|qa|staging|production|prod)|in [0-9a-f]{7,40}|in v?\\d+(?:\\.\\d+){1,3}))*$`, 'iu')

/** Whether a text only says that something moved, or nothing: a few words of a closed list, a vote, a sign. */
export function isStatusOnly(markdown: string): boolean {
  if (markdown.length > STATUS_CHARS * 4) return false
  const plain = markdown.replace(/[*_~`>#\\]/g, '').replace(/\s+/g, ' ').trim()
  if (plain === '') return true
  if (plain.length > STATUS_CHARS) return false
  if (/^[+-]1$/.test(plain) || !/[\p{L}\p{N}]/u.test(plain)) return true
  // each part between marks says such a thing: "Done, thanks!"
  const parts = plain.split(/(?:[;!/|–—-]|[.,:](?=\s|$))+/u).map((p) => p.replace(/[^\p{L}\p{N} .]/gu, '').trim()).filter(Boolean)
  return parts.length > 0 && parts.every((p) => STATUS_ONLY.test(p))
}

export interface CommentRule {
  limited: boolean
  /** Lower case. */
  bots: ReadonlySet<string>
}
/** Null: no comments are read. */
export function commentRuleOf(config: CommentConfig): CommentRule | null {
  const read = readingOf(config)
  return read === 'none' ? null : { limited: read === 'all', bots: new Set(botsOf(config).map((name) => name.trim().toLowerCase())) }
}

/** A comment and its files are sent one after the other: how long before it a file may have come. */
const WITH_IT_MS = 5 * 60_000
const cameWith = (file: ReadFile, comment: ReadComment) => {
  const before = comment.createdAt.getTime() - file.createdAt.getTime()
  return comment.files.includes(file.name) || (file.by !== null && file.by === comment.author && before >= -60_000 && before <= WITH_IT_MS)
}

/** What of a ticket's comments and files is kept; null while they were not asked for. `clean` says what may be stored of a text, or why nothing may. */
export function asideOf(ticket: Pick<ReadTicket, 'comments' | 'files'>, rule: CommentRule | null, clean: (text: string) => { text: string } | { leftOut: 'secret' | 'personal_data' }): ReadAside | null {
  if (!rule) return { comments_total: 0, comments_out: {}, files: [], comments: [] }
  if (!ticket.comments) return null
  const { total, read } = ticket.comments
  const out: LeftOutComments = total > read.length ? { older: total - read.length } : {}
  const comments: CommentRow[] = []
  for (const c of read) {
    const leave = (why: Exclude<TrackerCommentLeftOut, 'older'>) => void (out[why] ??= []).push(c.number)
    if (c.limited && !rule.limited) leave('limited')
    else if (c.app || c.body.startsWith(PUT_RIGHT) || rule.bots.has((c.author ?? '').toLowerCase())) leave('bot')
    else if (isStatusOnly(c.body)) leave('status')
    else {
      const may = clean(c.body)
      if ('leftOut' in may) leave(may.leftOut)
      else comments.push({ external_id: c.externalId, number: c.number, author: c.author, body: may.text, limited: c.limited, created_on: c.createdAt.toISOString(), changed_on: c.changedAt.toISOString() })
    }
  }
  const closed = rule.limited ? [] : read.filter((c) => c.limited)
  const files = (ticket.files ?? []).filter((f) => !closed.some((c) => cameWith(f, c)))
  return { comments_total: total, comments_out: out, comments, files: files.map((f) => ({ id: f.externalId, name: f.name, type: f.type, size: f.size, by: f.by, at: f.createdAt.toISOString() })) }
}

// ── rows ─────────────────────────────────────────────────────────────────────

/** Comments of one statement: some megabytes at most. */
const PER_STATEMENT = 200

/** Leaves out what our agents wrote there (`ticket_agent_comments`), as the comments of programs. */
async function withoutAgents<T extends { aside: ReadAside }>(tx: OrgTx, trackerId: string, tickets: readonly T[]): Promise<T[]> {
  const ids = tickets.flatMap(({ aside }) => aside.comments.map((c) => c.external_id))
  if (ids.length === 0) return [...tickets]
  const rows = await tx.named('trackers.agent_comments')<{ id: string }>`
    select a.external_id as id from ticket_agent_comments a join tracker_projects p on p.org_id = a.org_id and p.address = a.address
    where p.org_id = ${tx.orgId} and p.id = ${trackerId} and a.external_id = any(array(select jsonb_array_elements_text((${{ ids }}::jsonb) -> 'ids')))`
  if (rows.length === 0) return [...tickets]
  const own = new Set(rows.map((r) => r.id))
  return tickets.map((t) => {
    const numbers = t.aside.comments.filter((c) => own.has(c.external_id)).map((c) => c.number)
    if (numbers.length === 0) return t
    const bot = [...(t.aside.comments_out.bot ?? []), ...numbers].sort((a, b) => a - b)
    return { ...t, aside: { ...t.aside, comments_out: { ...t.aside.comments_out, bot }, comments: t.aside.comments.filter((c) => !own.has(c.external_id)) } }
  })
}

/** Writes what is kept beside these tickets over what was there; a comment keeps its row, so that a source still finds it. */
export async function storeAside(tx: OrgTx, trackerId: string, tickets: ReadonlyArray<{ itemId: string; aside: ReadAside }>): Promise<void> {
  if (tickets.length === 0) return
  tickets = await withoutAgents(tx, trackerId, tickets)
  const items = tickets.map(({ itemId, aside }) => ({ item_id: itemId, total: aside.comments_total, left_out: aside.comments_out, files: aside.files, ids: aside.comments.map((c) => c.external_id) }))
  await tx.named('trackers.aside')`
    with given as materialized (select * from jsonb_to_recordset((${{ items }}::jsonb) -> 'items') as g (item_id uuid, total integer, left_out jsonb, files jsonb, ids jsonb)),
    said as (
      update tracker_items i set comments_total = g.total, comments_out = g.left_out, files = g.files from given g where i.org_id = ${tx.orgId} and i.id = g.item_id
    )
    delete from tracker_comments c using given g where c.org_id = ${tx.orgId} and c.item_id = g.item_id and not (g.ids ? c.external_id::text)`
  const rows = tickets.flatMap(({ itemId, aside }) => aside.comments.map((c) => ({ ...c, id: Bun.randomUUIDv7(), item_id: itemId })))
  for (let i = 0; i < rows.length; i += PER_STATEMENT) {
    await tx.named('trackers.comments')`
      insert into tracker_comments as c (org_id, tracker_id, id, item_id, external_id, number, author, body, limited, created_on, changed_on)
      select ${tx.orgId}, ${trackerId}, id, item_id, external_id, number, author, body, limited, created_on, changed_on
      from jsonb_to_recordset((${{ rows: rows.slice(i, i + PER_STATEMENT) }}::jsonb) -> 'rows') as g (id uuid, item_id uuid, external_id bigint, number integer, author text, body text, limited boolean, created_on timestamptz, changed_on timestamptz)
      on conflict (org_id, item_id, external_id) do update set number = excluded.number, author = excluded.author, body = excluded.body, limited = excluded.limited, changed_on = excluded.changed_on
      where (c.number, c.author, c.body, c.limited, c.changed_on) is distinct from (excluded.number, excluded.author, excluded.body, excluded.limited, excluded.changed_on)`
  }
}

/** Takes comments away at once, and the names of the files with them: a person said that they are not to be read. The next run reads what may stay. */
export async function forgetComments(tx: OrgTx, trackerId: string): Promise<void> {
  await tx.named('trackers.comments_forget')`delete from tracker_comments where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  await tx.named('trackers.aside_forget')`
    update tracker_items set comments_total = 0, comments_out = '{}'::jsonb, files = '[]'::jsonb, aside_digest = null
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and (comments_total > 0 or files <> '[]'::jsonb)`
}

/** A comment as an agent or a person reads it. */
export interface CopiedComment {
  number: number
  externalId: string
  author: string | null
  body: string
  limited: boolean
  createdOn: Date
  changedOn: Date
}
export interface CopiedFile extends FileFacts {
  /** The knowledge file it became. */
  knowledge: { fileId: string; status: KnowledgeFileStatus } | null
}
/** What the copy knows beside a ticket's text. */
export interface TicketAside {
  itemId: string
  total: number
  leftOut: LeftOutComments
  files: CopiedFile[]
}

/** The files of a ticket that is there, and how many comments it has; null: there is no such ticket. */
export async function asideOfTicket(tx: OrgTx, trackerId: string, key: string): Promise<TicketAside | null> {
  const [row] = await tx.named('trackers.ticket_aside')<{ itemId: string; total: number; leftOut: LeftOutComments; files: FileFacts[] }>`
    select id as "itemId", comments_total as total, comments_out as "leftOut", files from tracker_items
    where org_id = ${tx.orgId} and tracker_id = ${trackerId} and upper(key) = upper(${key}) and state = 'here' order by external_id limit 1`
  if (!row) return null
  const known = row.files.length === 0 ? [] : await tx.named('trackers.ticket_files')<{ id: string; fileId: string; status: KnowledgeFileStatus }>`
    select t.external_id::text as id, f.id as "fileId", f.status from tracker_files t join knowledge_files f on f.org_id = t.org_id and f.id = t.file_id
    where t.org_id = ${tx.orgId} and t.tracker_id = ${trackerId} and t.external_id = any(${`{${row.files.map((f) => f.id).join(',')}}`}::bigint[]) and f.status <> 'deleted'`
  const became = new Map(known.map(({ id, ...file }) => [id, file]))
  return { ...row, files: row.files.map((f) => ({ ...f, knowledge: became.get(f.id) ?? null })) }
}

/** The newest comments of a ticket that are older than the one numbered `before`. */
export async function commentsBefore(tx: OrgTx, itemId: string, before: number | null, most: number): Promise<CopiedComment[]> {
  return tx.named('trackers.ticket_comments')<CopiedComment>`
    select number, external_id::text as "externalId", author, body, limited, created_on as "createdOn", changed_on as "changedOn" from tracker_comments
    where org_id = ${tx.orgId} and item_id = ${itemId} and (${before}::int is null or number < ${before}::int) order by number desc limit ${most}`
}

export interface CommentCounts {
  kept: number
  leftOut: Record<TrackerCommentLeftOut, number>
  files: number
}
export const noComments = (): CommentCounts => ({ kept: 0, files: 0, leftOut: Object.fromEntries(TRACKER_COMMENT_LEFT_OUT.map((why) => [why, 0])) as CommentCounts['leftOut'] })

export async function commentCounts(tx: OrgTx, trackerId: string): Promise<CommentCounts> {
  const [row] = await tx.named('trackers.comment_counts')<{ files: number; limited: number; bot: number; status: number; secret: number; personal_data: number; older: number }>`
    select coalesce(sum(jsonb_array_length(files)), 0)::int as files, coalesce(sum(jsonb_array_length(comments_out -> 'limited')), 0)::int as limited, coalesce(sum(jsonb_array_length(comments_out -> 'bot')), 0)::int as bot,
      coalesce(sum(jsonb_array_length(comments_out -> 'status')), 0)::int as status, coalesce(sum(jsonb_array_length(comments_out -> 'secret')), 0)::int as secret,
      coalesce(sum(jsonb_array_length(comments_out -> 'personal_data')), 0)::int as personal_data, coalesce(sum((comments_out ->> 'older')::int), 0)::int as older
    from tracker_items where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'here' and (comments_total > 0 or files <> '[]'::jsonb)`
  const [kept] = await tx.named('trackers.comments_kept')<{ n: number }>`
    select count(*)::int as n from tracker_comments c join tracker_items i on i.org_id = c.org_id and i.id = c.item_id
    where c.org_id = ${tx.orgId} and c.tracker_id = ${trackerId} and i.state = 'here'`
  if (!row) return noComments()
  const { files, ...leftOut } = row
  return { kept: kept?.n ?? 0, leftOut, files }
}
