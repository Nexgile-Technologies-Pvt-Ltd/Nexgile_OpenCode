/**
 * ACR-3 (#2458): the record of the questions over several sources, in the database of the platform (docs/cloud/questions-over-several-sources.md). Each question to a source stands in
 * `data_questions` as every other one, with the id of the whole and its part. Here are what was asked in the names of the map, the parts with their sums, and what became of it. No row, and
 * no key that went from one part to the next.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { CompanyMapKey, DataAcross, DataAcrossNumber, DataAcrossPart, DataAcrossReason, DataQuestionState } from '@nexgile/platform-client'
import { inSteps } from '../../data-connections/steps.ts'
import { textArray } from '../../modules/directory/store.ts'

/** A part, as it is kept. */
export interface PartRecord extends Omit<DataAcrossPart, 'connection' | 'title' | 'bytes' | 'by' | 'dayBytes' | 'places' | 'before'> {
  /** Not there in those of before the panel. */
  by?: string | null
  /** The same of before ACR-9. Whether it waits for its turn is not kept: that is how it is at the moment. */
  dayBytes?: number
  places?: DataAcrossPart['places']
  connectionId: string
  /** What people call the source, and what it was asked about. */
  name: string
  title: string
  statedBytes: number | null
  readBytes: number | null
  /** It read a table of which this person gets only some rows, so its numbers say something about the others. */
  ownRows: boolean
}
/** The part that gave no answer, of those that the answer is made of. What only counts who has no partner takes no answer away (ACR-6). */
export const partWithout = <T extends Pick<PartRecord, 'reason' | 'isExtra'>>(parts: readonly T[]): T | undefined => parts.find(({ reason, isExtra }) => reason !== null && !isExtra)
/** An entry of the map, and the connections over which it is asked: of a thing one of them is enough to see it. */
export interface UseRecord extends CompanyMapKey {
  title: string
  on: string[]
  /** When these words were approved (USE-1). Not there in those of before. */
  approvedAt?: string
  /** A table of a thing that stands here too. */
  isPart?: true
  /** Of a number: what it said then. */
  number?: DataAcrossNumber
}
export interface AcrossRow {
  id: string
  title: string
  question: string
  state: DataQuestionState
  reason: DataAcrossReason | null
  message: string | null
  person: { id: string | null; name: string | null }
  workspace: { id: string; name: string } | null
  sessionId: string | null
  mapVersionAt: Date | null
  uses: UseRecord[]
  parts: PartRecord[]
  together: { ms: number; bytes: number; memoryBytes: number } | null
  rows: number | null
  ms: number | null
  at: Date
}
export interface NewAcross {
  id: string
  userId: string
  workspaceId: string | null
  sessionId: string | null
  /** The chat for which this session worked, when that is another one. */
  chatId: string | null
  title: string
  question: string
  state: DataQuestionState
  reason?: DataAcrossReason
  message?: string
  mapVersionAt: string | null
  uses: readonly UseRecord[]
  parts: readonly PartRecord[]
  at: Date
}
const MESSAGE = 2_000

/** False: there is one with this id. */
export async function insertAcross(tx: OrgTx, row: NewAcross): Promise<boolean> {
  const rows = await tx.named('data_across.in')`
    insert into data_questions_across (org_id, id, user_id, workspace_id, session_id, chat_id, title, question, state, reason, message, map_version_at, uses, parts, asked_at, seen_at)
    values (${tx.orgId}, ${row.id}, ${row.userId}, ${row.workspaceId}, ${row.sessionId}, ${row.chatId}, ${row.title}, ${row.question}, ${row.state}, ${row.reason ?? null}, ${row.message?.slice(0, MESSAGE) ?? null}, ${row.mapVersionAt},
      ${JSON.stringify(row.uses)}::text::json, ${JSON.stringify(row.parts)}::text::json, ${row.at}, ${row.at}) on conflict do nothing returning 1`
  return rows.length > 0
}

/** How its parts are, and that somebody waits for it. False: it does not run any more, so nobody goes on with it. */
export async function acrossGoesOn(tx: OrgTx, id: string, parts: readonly PartRecord[], at: Date): Promise<boolean> {
  return (await tx.named('data_across.goes_on')`
    update data_questions_across set parts = ${JSON.stringify(parts)}::text::json, seen_at = greatest(seen_at, ${at}) where org_id = ${tx.orgId} and id = ${id} and state = 'running' returning 1`).length > 0
}

/** Only one that runs ends, and once. */
export async function endAcross(tx: OrgTx, id: string, to: Pick<AcrossRow, 'state' | 'reason' | 'message' | 'rows' | 'ms' | 'together'> & { parts: readonly PartRecord[] }): Promise<boolean> {
  return (await tx.named('data_across.ends')`
    update data_questions_across set state = ${to.state}, reason = ${to.reason}, message = ${to.message?.slice(0, MESSAGE) ?? null}, row_count = ${to.rows}, ms = ${to.ms}, parts = ${JSON.stringify(to.parts)}::text::json,
      together = ${to.together === null ? null : JSON.stringify(to.together)}::text::json
    where org_id = ${tx.orgId} and id = ${id} and state = 'running' returning 1`).length > 0
}

const columns = (tx: OrgTx): SqlFragment => tx.fragment`
  q.id, q.title, q.question, q.state, q.reason, q.message, jsonb_build_object('id', q.user_id, 'name', (select u.display_name from users u where u.id = q.user_id)) as person,
  (select jsonb_build_object('id', w.id, 'name', w.name) from workspaces w where w.org_id = q.org_id and w.id = q.workspace_id) as workspace, q.session_id as "sessionId", q.map_version_at as "mapVersionAt",
  q.uses, q.parts, q.together, q.row_count as rows, q.ms, q.asked_at as at`

export async function acrossById(tx: OrgTx, id: string): Promise<AcrossRow | null> {
  const [row] = await tx.named('data_across.one')<AcrossRow>`select ${columns(tx)} from data_questions_across q where q.org_id = ${tx.orgId} and q.id = ${id}`
  return row ? { ...row } : null
}

export interface AcrossPage {
  workspaceId: string
  sessionId?: string
  after?: { at: Date; id: string }
  limit: number
  /** What somebody else asked is there only when each of its sources is open for them, and when it was asked: a refusal says something about what its person may see. */
  looksAt: LooksAt
}
export async function pageOfAcross(tx: OrgTx, { workspaceId, sessionId, after, limit, looksAt: { userId, manages, open } }: AcrossPage): Promise<AcrossRow[]> {
  const rows = await tx.named('data_across.page')<AcrossRow>`
    select ${columns(tx)} from data_questions_across q
    where q.org_id = ${tx.orgId} and q.workspace_id = ${workspaceId} and (${sessionId ?? null}::text is null or q.session_id = ${sessionId ?? null}::text or q.chat_id = ${sessionId ?? null}::text)
      and (${manages} or q.user_id = ${userId}::uuid or (json_array_length(q.parts) > 0 and not exists (select 1 from json_array_elements(q.parts) part where not part->>'connectionId' = any(${textArray([...open])}::text[]))))
      and (${after?.at ?? null}::timestamptz is null or (q.asked_at, q.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by q.asked_at desc, q.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

// ── those whose program was stopped, and those that are old ──────────────────

export const forgottenAcross = (tx: Tx, before: Date, limit: number) => tx.named('data_across.forgotten')<{ orgId: string; id: string }>`
  select org_id as "orgId", id from data_questions_across where state = 'running' and seen_at < ${before} order by seen_at limit ${limit}`
/** False: somebody waits for it after all, or ended it. */
export async function endForgottenAcross(tx: OrgTx, id: string, before: Date, message: string): Promise<boolean> {
  return (await tx.named('data_across.forgotten_ends')`
    update data_questions_across set state = 'stopped', reason = 'lost', message = ${message} where org_id = ${tx.orgId} and id = ${id} and state = 'running' and seen_at < ${before} returning 1`).length > 0
}
/** The questions of their parts go with them. */
export async function dropOldAcross(tx: Tx, before: Date, limit: number): Promise<number> {
  return (await tx.named('data_across.old')`delete from data_questions_across where (org_id, id) in (select org_id, id from data_questions_across where asked_at < ${before} order by asked_at limit ${limit}) returning 1`).length
}

// ── for whoever looks at it ──────────────────────────────────────────────────

export interface LooksAt {
  userId: string | null
  manages: boolean
  /** The connections that they may ask now. */
  open: ReadonlySet<string>
}
/** Whether somebody may know of it, when they are where it was asked (`pageOfAcross` says the same for many). */
export const mayKnow = ({ person, parts }: Pick<AcrossRow, 'person' | 'parts'>, { userId, manages, open }: LooksAt): boolean =>
  manages || (userId !== null && person.id === userId) || (parts.length > 0 && parts.every(({ connectionId }) => open.has(connectionId)))
/**
 * What a part reads, costs and gives is for its person and for whoever looks after the connections, where not everybody gets the same rows. `before`: of the parts that wait for their turn, how
 * many others come before them.
 */
export function acrossView(row: AcrossRow, { userId, manages, open }: LooksAt, before: ReadonlyMap<string, number> = NOBODY_WAITS): DataAcross {
  const { mapVersionAt, uses, parts, at, ...more } = row
  const isTheirs = manages || (userId !== null && row.person.id === userId)
  const mayLook = (connectionId: string): boolean => manages || open.has(connectionId)
  const hasOwnRows = parts.some(({ ownRows }) => ownRows)
  const isOpen = parts.every(({ connectionId }) => mayLook(connectionId))
  return {
    ...more, at: at.toISOString(),
    // a sentence about a source names it
    message: row.reason === 'rights' || (isOpen && (isTheirs || !hasOwnRows)) ? row.message : null, rows: isTheirs || !hasOwnRows ? row.rows : null,
    map: {
      version: mapVersionAt && { at: mapVersionAt.toISOString(), number: null },
      uses: uses.filter(({ kind, on }) => on.length === 0 || (kind === 'thing' ? on.some(mayLook) : on.every(mayLook))).map(({ on, ...use }) => ({ ...use, sources: on.filter(mayLook).length })),
    },
    parts: parts.map((part) => {
      const from = parts.find(({ id }) => id === part.waitsFor)
      // how many keys another source gave says something about that one
      return partView(from && !mayLook(from.connectionId) ? { ...part, keys: null, by: null } : part, { mayLook: mayLook(part.connectionId), isThere: open.has(part.connectionId), isTheirs, manages, isRunning: row.state === 'running', before: before.get(part.id) ?? null })
    }),
  }
}
const NOBODY_WAITS: ReadonlyMap<string, number> = new Map()
function partView({ connectionId, name, title, statedBytes, readBytes, ownRows, by = null, dayBytes, places = null, at, behind, ...part }: PartRecord, { mayLook, isThere, isTheirs, manages, isRunning, before }: { mayLook: boolean; /** Null for its id: it was taken out since. */ isThere: boolean; isTheirs: boolean; manages: boolean; isRunning: boolean; before: number | null }): DataAcrossPart {
  // whoever was in the middle of it is gone
  const state = part.state === 'running' && !isRunning ? 'stopped' : part.state
  if (!mayLook) return { ...part, state, connection: null, title: null, by: null, reason: null, message: null, rows: null, keys: null, questions: 0, bytes: null, usd: null, calls: null, ms: null, dayBytes: null, places: null, before: null }
  const shown = { ...part, state, connection: { id: isThere ? connectionId : null, name }, title, by, bytes: readBytes ?? statedBytes, dayBytes: isTheirs ? (dayBytes ?? null) : null, places, before: isRunning ? before : null }
  if (ownRows && !manages && !isTheirs) return { ...shown, message: null, rows: null, keys: null, questions: 0, bytes: null, usd: null, calls: null, ms: null, places: null }
  // when its rows came and how old they were, for whoever may know that there are some
  const of = { ...shown, ...(at !== undefined && { at }), ...(behind !== undefined && { behind }) }
  if (!ownRows || manages) return of
  const steps = (value: number | null): number | null => (value === null ? null : inSteps(value))
  return { ...of, bytes: steps(of.bytes), usd: steps(of.usd), calls: steps(of.calls) }
}
