/**
 * TRC-9: texts that wait for the person they were written for (`spec_held_texts`), because they rest on restricted files.
 *
 * - **Wait.** `keepCall` keeps a tool's call of a chat, an automation or a connected program (hold-call.ts asks whether it has to),
 *   `keepReply` the answer of a job that drafts or improves a document. Only that person sees them: the policy `own_only` hides them
 *   from everybody else, whatever a query asks.
 * - **Decide.** `decideTexts`: **Send anyway** makes the call as the agent would have made it, and the document gets the mark
 *   (marks.ts). **Leave out** drops the text, and the chat or the job does not get the files any more. **Cancel** drops it.
 * - **End.** After `HELD_TEXT_DAYS` a text that nobody decided on goes (`forgetTexts`, daily).
 *
 * The words of a text go away with the decision. The audit log says who chose what and when, with numbers and without a name.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { HELD_TEXT_DAYS, HELD_TEXT_FILES_SHOWN, HELD_TEXT_NAMES_SHOWN, HELD_TEXTS_SHOWN, HELD_TEXTS_WAITING_MAX, type HeldText, type HeldTextDecideBody, type HeldTextOrigin, type HeldTextState } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { SpecsRequestMeta } from '../activity.ts'
import { refuseReadOnly } from '../authz.ts'
import { peopleOf, restrictedAmong, saidOf, strictestFirst, type RestrictedFile } from './files.ts'

const DAY_MS = 86_400_000
/** A text that is being sent for longer than this was lost with its server: it can be sent again. */
const SENDING_STALE_MS = 10 * 60_000
/** Decided texts are on the list for this long, so that a chat opened again still says what became of them. */
export const DECIDED_KEPT_MS = 90 * DAY_MS

/** What a tool answered to a call that was made after its decision. */
export interface HeldResult {
  /** `ok`, or the code of the refusal. */
  code: string
  text: string
}

/** What an id among the arguments of a call stands for. */
export type IdName = HeldText['names'][number]

/**
 * A call: its arguments without the `requestId`, and the names of ids that nothing in the project says later. A job: its answer with what
 * its kind needs, and the texts it suggests.
 */
export type HeldContent = { arguments: Record<string, unknown>; names?: IdName[] } | { reply: string; context: unknown; texts: string[] }

export interface HeldRow {
  id: string
  projectId: string
  personId: string
  origin: HeldTextOrigin
  chatId: string | null
  messageId: string | null
  jobId: string | null
  client: Record<string, unknown> | null
  tool: string | null
  documentId: string | null
  content: HeldContent | null
  fileIds: string[]
  state: HeldTextState
  result: HeldResult | null
  createdAt: Date
  expiresAt: Date
  decidedAt: Date | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`h.id, h.project_id as "projectId", h.person_id as "personId", h.origin, h.chat_id as "chatId", h.message_id as "messageId", h.job_id as "jobId", h.client, h.tool,
  h.document_id as "documentId", h.content, h.file_ids as "fileIds", h.state, h.result, h.created_at as "createdAt", h.expires_at as "expiresAt", h.decided_at as "decidedAt"`

export interface NewHeldText {
  projectId: string
  personId: string
  origin: HeldTextOrigin
  chatId?: string
  messageId?: string
  jobId?: string
  /** Of a program: the key of its connection. */
  caller?: string
  client?: Record<string, unknown>
  tool?: string
  documentId?: string | null
  content: HeldContent
  files: readonly RestrictedFile[]
}

/** Keeps a text for its person. The same one twice (an agent that calls again) is kept once; null: too many wait already (never for a job: its answer would be lost). */
export async function keepText(tx: OrgTx, text: NewHeldText, now: Date): Promise<{ id: string; expiresAt: Date } | null> {
  const content = JSON.stringify(text.content)
  const [same] = await tx.named('specs.restricted.held_same')<{ id: string; expiresAt: Date }>`
    select id, expires_at as "expiresAt" from spec_held_texts
    where org_id = ${tx.orgId} and person_id = ${text.personId} and project_id = ${text.projectId} and state = 'waiting' and origin = ${text.origin}
      and tool is not distinct from ${text.tool ?? null} and message_id is not distinct from ${text.messageId ?? null}::uuid and job_id is not distinct from ${text.jobId ?? null}::uuid
      and caller is not distinct from ${text.caller ?? null} and content = ${content}::text::jsonb limit 1`
  if (same) return same
  const [waiting] = await tx.named('specs.restricted.held_count')<{ n: number }>`
    select count(*)::int as n from spec_held_texts where org_id = ${tx.orgId} and person_id = ${text.personId} and project_id = ${text.projectId} and state = 'waiting' and expires_at > ${now}`
  if (text.origin !== 'job' && (waiting?.n ?? 0) >= HELD_TEXTS_WAITING_MAX) return null
  const id = Bun.randomUUIDv7()
  const expiresAt = new Date(now.getTime() + HELD_TEXT_DAYS * DAY_MS)
  await tx.named('specs.restricted.held_insert')`
    insert into spec_held_texts (id, org_id, project_id, person_id, origin, chat_id, message_id, job_id, caller, client, tool, document_id, content, file_ids, created_at, expires_at)
    values (${id}, ${tx.orgId}, ${text.projectId}, ${text.personId}, ${text.origin}, ${text.chatId ?? null}::uuid, ${text.messageId ?? null}::uuid, ${text.jobId ?? null}::uuid,
      ${text.caller ?? null}, ${text.client ? JSON.stringify(text.client) : null}::text::jsonb, ${text.tool ?? null}, ${text.documentId ?? null}::uuid, ${content}::text::jsonb,
      ${textArray(text.files.map((f) => f.id))}::uuid[], ${now}, ${expiresAt})`
  return { id, expiresAt }
}

// ── what the person sees ─────────────────────────────────────────────────────

const mayLeaveOut = (row: Pick<HeldRow, 'origin'>): boolean => row.origin === 'chat' || row.origin === 'job'

/** `expired` from the moment on, not from the daily job on. */
const stateAt = (row: HeldRow, now: Date): HeldTextState => (row.state === 'waiting' && row.expiresAt <= now ? 'expired' : row.state)

/**
 * Whether the person may not open one of the restricted files that the text rests on (any more): its words are not theirs to read or to
 * pass on then. A source that cannot say so just now (SRC-6.3) counts as no.
 */
const isClosedTo = (readable: ReadonlyMap<string, unknown>, files: readonly RestrictedFile[]): boolean => files.some((f) => f.readers !== null && !readable.has(f.id))

/** Of the files of these texts, those that the person may open in the project now. A source that is not shared with the project (any more) does not count there (SRC-8). */
const readableHere = (tx: OrgTx, userId: string, projectId: string, rows: readonly HeldRow[]) => readableKnowledgeFiles(tx, userId, rows.flatMap((r) => r.fileIds), { countingIn: projectId })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Every id among the values of what the agent wanted to send. */
function idsIn(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === 'string' && UUID.test(value)) found.add(value.toLowerCase())
  else if (typeof value === 'object' && value !== null) for (const part of Object.values(value)) idsIn(part, found)
  return found
}

/** A name is a line above or in the text, not the text itself. */
const NAME_CHARS = 500
const cutName = (name: string): string => {
  const chars = [...name]
  return chars.length <= NAME_CHARS ? name : `${chars.slice(0, NAME_CHARS - 1).join('')}…`
}

/**
 * What the ids in these texts stand for: a person cannot decide on "Difference: 01a2b0da-…". Everybody of the project reads the names on
 * its pages; who has a part of it (SGN-7) is told only of the documents of that part.
 */
async function namesOf(tx: OrgTx, userId: string, projectId: string, people: readonly string[], contents: ReadonlyArray<HeldContent | null>): Promise<Map<string, string>> {
  const ids = [...new Set(contents.flatMap((c) => (c && 'arguments' in c ? [...idsIn(c.arguments)] : [])))]
  if (ids.length === 0) return new Map()
  const all = people.includes(userId)
  const rows = await tx.named('specs.restricted.held_names')<{ id: string; name: string }>`
    with asked as (select unnest(${textArray(ids)}::uuid[]) as id)
    select p.id, p.name from parity_plans p join asked using (id) where p.org_id = ${tx.orgId} and p.project_id = ${projectId}
    union all select g.id, g.field from parity_run_groups g join asked using (id) where g.org_id = ${tx.orgId} and g.project_id = ${projectId}
    union all select c.id, c.name from parity_closing_points c join asked using (id) where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
    union all select c.id, c.name from cutover_plans c join asked using (id) where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
    union all select s.id, s.name from cutover_steps s join asked using (id) where s.org_id = ${tx.orgId} and s.project_id = ${projectId}
    union all select m.id, m.name from product_merges m join asked using (id) where m.org_id = ${tx.orgId} and m.project_id = ${projectId}
    union all select r.id, r.name from product_merge_rows r join asked using (id) where r.org_id = ${tx.orgId} and r.project_id = ${projectId}
    union all select i.id, i.old_name from parity_items i join asked using (id) where i.org_id = ${tx.orgId} and i.project_id = ${projectId}
    union all select u.id, u.name from vendor_upgrades u join asked using (id) where u.org_id = ${tx.orgId} and u.project_id = ${projectId}
    union all select o.id, o.name from vendor_objects o join asked using (id) where o.org_id = ${tx.orgId} and o.project_id = ${projectId}
    union all select e.id, e.case_title from test_executions e join asked using (id) where ${all} and e.org_id = ${tx.orgId} and e.project_id = ${projectId}
    union all select s.id, s.title from specs s join asked using (id) where ${all} and s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null
    union all select d.id, concat_ws(': ', f.title, d.title) from spec_documents d join asked using (id) left join specs f on f.org_id = d.org_id and f.id = d.spec_id where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null
      and (${all} or d.id in (select document_id from area_documents_of(${userId})))
    union all select r.id, concat_ws(' ', r.ref, r.text) from feature_rules r join asked using (id) where r.org_id = ${tx.orgId} and r.project_id = ${projectId}
      and (${all} or r.document_id in (select document_id from area_documents_of(${userId})))`
  return new Map(rows.flatMap((r) => (r.name ? [[r.id, cutName(r.name)] as const] : [])))
}

/** The names kept with a call, and those that the project's pages have now. */
function namesIn({ arguments: args, names = [] }: Extract<HeldContent, { arguments: unknown }>, said: ReadonlyMap<string, string>): IdName[] {
  const kept = new Set(names.map((n) => n.id))
  return [...names.map(({ id, name }) => ({ id, name: cutName(name) })), ...[...idsIn(args)].flatMap((id) => (said.has(id) && !kept.has(id) ? { id, name: said.get(id)! } : []))]
}

/** Texts of one project, as their person sees them. */
export async function heldTextsJson(tx: OrgTx, userId: string, rows: readonly HeldRow[], now: Date): Promise<HeldText[]> {
  if (rows.length === 0) return []
  const documents = new Map(
    (
      await tx.named('specs.restricted.held_documents')<{ id: string; title: string; specSlug: string | null }>`
        select d.id, d.title, s.slug as "specSlug" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${tx.orgId} and d.deleted_at is null and d.id = any(${textArray(rows.flatMap((r) => r.documentId ?? []))}::uuid[])`
    ).map((d) => [d.id, d]),
  )
  const people = new Map<string, string[]>()
  const restricted = new Map<string, Map<string, RestrictedFile>>()
  for (const [projectId, ofIt] of Map.groupBy(rows, (r) => r.projectId)) {
    people.set(projectId, await peopleOf(tx, projectId))
    restricted.set(projectId, new Map((await restrictedAmong(tx, projectId, people.get(projectId)!, ofIt.flatMap((r) => r.fileIds))).map((f) => [f.id, f])))
  }
  const labels = await strictestFirst(tx, [...restricted.values()].flatMap((files) => [...files.values()].map((f) => f.labelId)))
  const names = await readableHere(tx, userId, rows[0]!.projectId, rows)
  const said = await namesOf(tx, userId, rows[0]!.projectId, people.get(rows[0]!.projectId)!, rows.map((r) => r.content))
  const out: HeldText[] = []
  for (const row of rows) {
    const inProject = people.get(row.projectId)!
    const files = [...new Set(row.fileIds)].flatMap((id) => restricted.get(row.projectId)!.get(id) ?? [])
    const state = stateAt(row, now)
    const kept = state === 'waiting' || state === 'sending' ? row.content : null
    const closed = kept !== null && isClosedTo(names, files)
    const content = closed ? null : kept
    out.push({
      id: row.id,
      origin: row.origin,
      chatId: row.chatId,
      messageId: row.messageId,
      jobId: row.jobId,
      by: typeof row.client?.name === 'string' ? row.client.name.slice(0, 200) : null,
      tool: kept ? row.tool : null,
      arguments: content && 'arguments' in content ? content.arguments : null,
      texts: content && 'texts' in content ? content.texts : [],
      document: row.documentId ? (documents.get(row.documentId) ?? null) : null,
      // opened to everybody since: nothing is restricted any more, and the person still decides
      sources: files.length > 0 ? await saidOf(tx, inProject, files, labels) : { files: row.fileIds.length, label: null, limited: false, readers: null, people: inProject.length },
      files: row.fileIds.flatMap((id) => names.get(id) ?? []).slice(0, HELD_TEXT_FILES_SHOWN).map(({ id, name }) => ({ id, name })),
      names: content && 'arguments' in content ? namesIn(content, said).slice(0, HELD_TEXT_NAMES_SHOWN) : [],
      closed,
      mayLeaveOut: mayLeaveOut(row),
      state,
      result: row.result ? { code: row.result.code, text: row.result.text.slice(0, 4000) } : null,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      decidedAt: row.decidedAt?.toISOString() ?? null,
    })
  }
  return out
}

/** The person's own texts in a project, those of one chat or one job where asked: the newest first. */
export async function readTexts(tx: OrgTx, userId: string, projectId: string, of: { chatId?: string | undefined; jobId?: string | undefined; waiting?: boolean }, now: Date): Promise<HeldRow[]> {
  return tx.named('specs.restricted.held')<HeldRow>`
    select ${COLUMNS(tx)} from spec_held_texts h
    where h.org_id = ${tx.orgId} and h.person_id = ${userId} and h.project_id = ${projectId}
      and (${of.chatId ?? null}::uuid is null or h.chat_id = ${of.chatId ?? null}::uuid) and (${of.jobId ?? null}::uuid is null or h.job_id = ${of.jobId ?? null}::uuid)
      and (${of.waiting !== true} or (h.state in ('waiting', 'sending') and h.expires_at > ${now}))
    order by h.created_at desc, h.id desc limit ${HELD_TEXTS_SHOWN}`
}

// ── the decision ─────────────────────────────────────────────────────────────

export interface DecideEnv {
  db: Db
  audit: AuditSink
  now(): number
  /** Makes a call that was let through, as the agent would have made it (mcp/approved-call.ts). Never throws for a refusal. */
  makeCall(row: HeldRow, files: readonly RestrictedFile[]): Promise<HeldResult>
  /** Places the texts of a job that was let through (agent-jobs). */
  placeReply(row: HeldRow, files: readonly RestrictedFile[]): Promise<HeldResult>
  /** Starts a job again without these files; its id. */
  startAgain(row: HeldRow): Promise<string>
}

export interface DecidingPerson {
  orgId: string
  projectId: string
  userId: string
  meta?: SpecsRequestMeta | undefined
}

/** Refusals that pass: the text waits again, and the person can press once more. */
const PASSES = new Set(['unavailable', 'timeout', 'internal', 'rate_limited'])

/** Where a text came from, for its audit row. */
export interface TextFrom {
  projectId: string
  origin: HeldTextOrigin
  textId?: string
  tool?: string | null
  /** A card of a chat, which waits for nobody else (cards.ts). */
  card?: string
  documentId?: string | null
  chatId?: string | null
  jobId?: string | null
}

/** Who chose what, and when. Which files, by number only. */
export async function recordTextChoice(tx: OrgTx, audit: AuditSink, person: { userId: string; meta?: SpecsRequestMeta | undefined }, from: TextFrom, choice: HeldTextDecideBody['choice'], files: readonly RestrictedFile[], sources: number): Promise<void> {
  await audit.record(
    {
      action: 'specs.restricted.text_decided',
      orgId: tx.orgId,
      actor: { type: 'user', id: person.userId },
      target: { type: 'spec_project', id: from.projectId },
      outcome: 'success',
      details: {
        project_id: from.projectId,
        choice,
        origin: from.origin,
        sources,
        limited: files.some((f) => f.readers !== null),
        labelled: files.some((f) => f.labelId !== null),
        ...(from.textId ? { text_id: from.textId } : {}),
        ...(from.tool ? { tool: from.tool } : {}),
        ...(from.card ? { card: from.card } : {}),
        ...(from.documentId ? { document_id: from.documentId } : {}),
        ...(from.chatId ? { chat_id: from.chatId } : {}),
        ...(from.jobId ? { job_id: from.jobId } : {}),
      },
      requestId: person.meta?.requestId ?? null,
      ip: person.meta?.ip ?? null,
      userAgent: person.meta?.userAgent ?? null,
    },
    tx,
  )
}

/**
 * Decides on some of the person's texts at once. One that somebody decided on meanwhile (another tab) stays as it is and is answered
 * so. Sending is one after the other, in the order in which they were written, so that a second change finds the first.
 */
export async function decideTexts(env: DecideEnv, person: DecidingPerson, { ids, choice }: HeldTextDecideBody): Promise<{ texts: HeldText[]; jobIds: string[] }> {
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(person.orgId, fn, { userId: person.userId, areas: true, name })
  const read = (tx: OrgTx) => tx.named('specs.restricted.held_of')<HeldRow>`
    select ${COLUMNS(tx)} from spec_held_texts h where h.org_id = ${tx.orgId} and h.person_id = ${person.userId} and h.project_id = ${person.projectId} and h.id = any(${textArray(ids)}::uuid[]) order by h.created_at, h.id`
  const now = new Date(env.now())
  const jobIds: string[] = []
  const mine = await inOrg('specs.restricted.decide', async (tx) => {
    await tx.named('specs.restricted.held_lock')`select id from spec_held_texts where org_id = ${tx.orgId} and person_id = ${person.userId} and id = any(${textArray(ids)}::uuid[]) order by id for update`
    const rows = await read(tx)
    if (rows.length !== new Set(ids).size) throw new ApiError('not_found')
    // RPL-9: nothing is written into it any more; the texts wait, and can be thrown away
    if (choice !== 'cancel') await refuseReadOnly(tx, person.projectId)
    if (choice === 'leave_out' && rows.some((r) => !mayLeaveOut(r))) throw new ApiError('validation_failed', 'An automation or a program does not write again. Choose Cancel.', { details: { fields: { 'body.choice': 'is not possible for these texts' } } })
    const open = rows.filter((r) => stateAt(r, now) === 'waiting' || (r.state === 'sending' && r.decidedAt !== null && r.decidedAt.getTime() < now.getTime() - SENDING_STALE_MS))
    const people = await peopleOf(tx, person.projectId)
    const readable = await readableHere(tx, person.userId, person.projectId, choice === 'send' ? open : [])
    const out: Array<{ row: HeldRow; files: RestrictedFile[] }> = []
    for (const row of open) {
      const files = await restrictedAmong(tx, row.projectId, people, row.fileIds)
      // it waits as before, and the answer says that it is closed
      if (choice === 'send' && isClosedTo(readable, files)) continue
      await recordTextChoice(tx, env.audit, person, { ...row, textId: row.id }, choice, files, row.fileIds.length)
      out.push({ row, files })
    }
    const state: HeldTextState = choice === 'send' ? 'sending' : choice === 'leave_out' ? 'left_out' : 'canceled'
    await tx.named('specs.restricted.held_decide')`
      update spec_held_texts set state = ${state}, decided_at = ${now}, result = null, content = case when ${choice === 'send'} then content end, client = case when ${choice === 'send'} then client else client - 'principal' end
      where org_id = ${tx.orgId} and id = any(${textArray(out.map(({ row }) => row.id))}::uuid[])`
    if (choice === 'leave_out') {
      for (const chatId of new Set(open.flatMap((r) => r.chatId ?? []))) {
        await leaveOut(tx, chatId, open.filter((r) => r.chatId === chatId).flatMap((r) => r.fileIds), now)
      }
    }
    return out
  })
  if (choice === 'leave_out') {
    for (const { row } of mine) {
      if (!row.jobId) continue
      try {
        jobIds.push(await env.startAgain(row))
      } catch (err) {
        // no job took its place (no engine, a budget that is used up): the text waits as before, and the person reads why
        await inOrg('specs.restricted.back', (tx) => tx.named('specs.restricted.held_back')`
          update spec_held_texts set state = 'waiting', decided_at = null, content = ${JSON.stringify(row.content)}::text::jsonb where org_id = ${tx.orgId} and id = ${row.id} and state = 'left_out'`)
        throw err
      }
    }
  }
  if (choice === 'send') {
    for (const { row, files } of mine) {
      // restricted for nobody any more: it is written as any other text, without a mark
      const result = await (row.origin === 'job' ? env.placeReply(row, files) : env.makeCall(row, files))
      const waitsAgain = PASSES.has(result.code)
      const state: HeldTextState = result.code === 'ok' ? 'sent' : waitsAgain ? 'waiting' : 'failed'
      await inOrg('specs.restricted.sent', (tx) => tx.named('specs.restricted.held_sent')`
        update spec_held_texts set state = ${state}, result = ${JSON.stringify({ code: result.code.slice(0, 64), text: result.text.slice(0, 4000) })}::text::jsonb, decided_at = ${waitsAgain ? null : new Date(env.now())},
          content = case when ${waitsAgain} then content end, client = case when ${waitsAgain} then client else client - 'principal' end
        where org_id = ${tx.orgId} and id = ${row.id} and state = 'sending'`)
    }
  }
  const texts = await inOrg('specs.restricted.decided', async (tx) => heldTextsJson(tx, person.userId, await read(tx), new Date(env.now())))
  return { texts, jobIds }
}

/** The files that the agent of a chat does not get any more, and since when. */
export async function leftOutOf(tx: OrgTx, chatId: string): Promise<{ files: string[]; at: Date | null }> {
  const [row] = await tx.named('specs.restricted.left_out')<{ files: string[]; at: Date | null }>`select left_out_files as files, left_out_at as at from spec_agent_chats where org_id = ${tx.orgId} and id = ${chatId}`
  return row ?? { files: [], at: null }
}

/** From now on the agent of the chat does not get these files. */
export async function leaveOut(tx: OrgTx, chatId: string, fileIds: readonly string[], now: Date): Promise<void> {
  await tx.named('specs.restricted.leave_out')`
    update spec_agent_chats set left_out_files = array(select distinct unnest(left_out_files || ${textArray([...fileIds])}::uuid[])), left_out_at = ${now} where org_id = ${tx.orgId} and id = ${chatId}`
}

/** For the prompt of a chat's next answer: what was decided since the person's last question, and how many texts wait still. */
export async function decidedSince(tx: OrgTx, chatId: string, since: Date): Promise<{ decided: Array<{ tool: string; state: 'sent' | 'left_out' | 'canceled' | 'failed' | 'expired'; code: string | null }>; waiting: number }> {
  const rows = await tx.named('specs.restricted.decided_since')<{ tool: string; state: HeldTextState; code: string | null }>`
    select tool, state, result ->> 'code' as code from spec_held_texts
    where org_id = ${tx.orgId} and chat_id = ${chatId} and tool is not null and (state in ('waiting', 'sending') or decided_at > ${since}) order by created_at, id limit ${HELD_TEXTS_WAITING_MAX}`
  return { decided: rows.flatMap((r) => (r.state === 'waiting' || r.state === 'sending' ? [] : [{ ...r, state: r.state }])), waiting: rows.filter((r) => r.state === 'waiting' || r.state === 'sending').length }
}

/** What an agent wrote from a file whose contents go, and nobody has decided on yet, goes with it. For jobs: a person sees only their own texts. */
export async function dropTextsOf(tx: OrgTx, fileId: string, now: Date): Promise<void> {
  await tx.named('specs.restricted.drop_texts')`
    update spec_held_texts set state = 'expired', content = null, client = client - 'principal', decided_at = ${now}
    where org_id = ${tx.orgId} and ${fileId}::uuid = any (file_ids) and state in ('waiting', 'sending')`
}

/** What waited too long loses its words, and what was decided long ago goes. How many. */
export async function forgetTexts(db: Db, nowMs: number): Promise<{ expired: number; deleted: number; programs: number }> {
  const now = new Date(nowMs)
  return db.system(
    'retention.sweep',
    async (tx) => {
      const expired = await tx.named('specs.restricted.expire')<{ id: string }>`
        update spec_held_texts set state = 'expired', content = null, client = client - 'principal', decided_at = ${now} where state in ('waiting', 'sending') and expires_at <= ${now} returning id`
      const deleted = await tx.named('specs.restricted.forget')<{ id: string }>`delete from spec_held_texts where decided_at < ${new Date(nowMs - DECIDED_KEPT_MS)} returning id`
      const programs = await tx.named('specs.restricted.programs_forget')<{ id: string }>`delete from program_given_files where given_at < ${new Date(nowMs - PROGRAM_READS_MS)} returning file_id as id`
      return { expired: expired.length, deleted: deleted.length, programs: programs.length }
    },
    { name: 'specs.restricted.forget' },
  )
}

/** For this long after a program got words of a file, what it writes may rest on them. */
export const PROGRAM_READS_MS = DAY_MS
