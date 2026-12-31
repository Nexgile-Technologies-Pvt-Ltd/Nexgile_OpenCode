/**
 * Ask the agent and personal data (SAG-09 step 11, OPS-07). A chat belongs to one person: nobody else reads it, so
 *
 * - the daily `agent_chat.purge` job removes a deleted chat 24 hours after Delete chat, and a chat not updated for
 *   SPECS_AGENT_CHAT_RETENTION_DAYS (180): the organisations are found with `Db.system('retention.sweep')` (ids only,
 *   in batches) and each is changed in its own `withOrg`, where the dates are checked again;
 * - the deletion step `agent_chat.person` removes every chat of a person whose account is deleted (every organisation);
 * - AGT-4.2: the files attached to a chat's questions (`spec_agent_chat_attachments`) go with it: their objects are
 *   deleted in the same transaction (PLT-17's delete) and their rows by cascade; the daily sweep of
 *   specs/agent-chat/attachments.ts deletes any object of the class left without a row;
 * - the person's export holds `agent-chats.json` (part `agent_chats`): their chats that are not deleted, with every
 *   message, each question with the files it sent (`attachments`), each answer with the agent's to-do list and its steps (LIV-1:
 *   what each was about by its id, or the path of a file of the code) and its helpers with what they told it (LIV-3), and the chats' files themselves under
 *   `agent-chat-files/<chat id>/<file id>-<name>` (with `agent-chat-files.json`, every file's row); the organisation
 *   export holds none. The columns are `EXPORTED_COLUMNS.personal.spec_agent_chats`, `.spec_agent_chat_messages`,
 *   `.spec_agent_chat_steps`, `.spec_agent_chat_helpers`, `.several_answers` and `.spec_agent_chat_attachments` (privacy/export-tables.ts).
 */
import type { Db } from '@nexgile/db'
import type { AgentChatProposal } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { registerDeletionStep } from '../../privacy/deletion-job.ts'
import { registerExportPart, type ExportPartContext } from '../../privacy/export-job.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { safeAssetName } from '../attachment-names.ts'
import { shownLists } from '../taken/lists.ts'
import { takenOf } from '../taken/store.ts'
import { deleteFilesOfChats } from './attachments.ts'
import { forgetTakenPages } from '../page-takes/store.ts'
import { shownProposals } from './store.ts'
import { pagesJson, pagesOf } from './written-pages.ts'

/** PLT-17's objects, for the files of the chats that go (AGT-4.2); absent in tests of the rows alone. */
type ChatFileObjects = Pick<ObjectsService, 'delete'>

export const AGENT_CHAT_PURGE_JOB = 'agent_chat.purge'
export const AGENT_CHAT_DELETION_STEP = 'agent_chat.person'
export const AGENT_CHAT_EXPORT_PART = 'agent_chats'
/** A deleted chat is kept this long (its messages go with it). */
export const DELETED_CHAT_GRACE_MS = 24 * 3_600_000
/** Organisations a round of the purge looks at, and chats one statement removes. */
export const AGENT_CHAT_PURGE_BATCH = 500

const iso = (v: Date | string | null | undefined): string | null => (v ? new Date(v).toISOString() : null)

// ---- retention ----

/**
 * Removes the chats deleted more than 24 hours before `nowMs`, and those not updated for `retentionDays`, with the files
 * of their questions when `objects` is given. Returns how many chats.
 */
export async function purgeAgentChats(db: Db, nowMs: number, retentionDays: number, objects?: ChatFileObjects): Promise<number> {
  const deletedBefore = new Date(nowMs - DELETED_CHAT_GRACE_MS)
  const unusedBefore = new Date(nowMs - retentionDays * 86_400_000)
  let removed = 0
  for (;;) {
    const orgs = await db.system(
      'retention.sweep',
      (tx) => tx.named('specs.agent_chat.purge_due')<{ org_id: string }>`
        select distinct org_id from spec_agent_chats
        where deleted_at < ${deletedBefore} or updated_at < ${unusedBefore}
        limit ${AGENT_CHAT_PURGE_BATCH}`,
      { name: 'specs.agent_chat.purge_due' },
    )
    if (orgs.length === 0) return removed
    let round = 0
    for (const { org_id } of orgs) {
      for (;;) {
        const rows = await db.withOrg(
          org_id,
          async (tx) => {
            const due = await tx.named('specs.agent_chat.purge_ids')<{ id: string }>`
              select id from spec_agent_chats
              where org_id = ${org_id} and (deleted_at < ${deletedBefore} or updated_at < ${unusedBefore})
              order by id limit ${AGENT_CHAT_PURGE_BATCH}
              for update`
            if (due.length === 0) return []
            const ids = due.map((d) => d.id)
            if (objects) await deleteFilesOfChats(tx, objects, ids)
            const gone = await tx.named('specs.agent_chat.purge')<{ id: string }>`
              delete from spec_agent_chats where org_id = ${org_id} and id = any(${uuidArray(ids)}::uuid[]) returning id`
            await forgetTakenPages(tx)
            return gone
          },
          { name: 'specs.agent_chat.purge' },
        )
        round += rows.length
        if (rows.length < AGENT_CHAT_PURGE_BATCH) break
      }
    }
    removed += round
    if (round === 0) return removed
  }
}

/** The daily `agent_chat.purge` job (the worker role). */
export function registerAgentChatJobs(registry: JobRegistry, opts: { retentionDays: number; objects?: ChatFileObjects }): void {
  if (registry.has(AGENT_CHAT_PURGE_JOB)) return
  registry.register(AGENT_CHAT_PURGE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const removed = await purgeAgentChats(ctx.db, ctx.now().getTime(), opts.retentionDays, opts.objects)
      ctx.log.info('Ask the agent chats purged', { event: 'specs.agent_chat.purged', removed, retention_days: opts.retentionDays })
    },
  })
}

// ---- a person's account deleted ----

/**
 * Removes every chat of the person, in every organisation (their messages go with them), and with `objects` the files
 * of their questions first, organisation by organisation; returns how many chats.
 */
export async function deleteAgentChatsOf(db: Db, userId: string, objects?: ChatFileObjects): Promise<number> {
  if (objects) {
    const chats = await db.system(
      'privacy.deletion',
      (tx) => tx.named('specs.agent_chat.person_chats')<{ orgId: string; id: string }>`
        select org_id as "orgId", id from spec_agent_chats where user_id = ${userId}`,
      { name: 'specs.agent_chat.person_chats' },
    )
    const byOrg = new Map<string, string[]>()
    for (const c of chats) byOrg.set(c.orgId, [...(byOrg.get(c.orgId) ?? []), c.id])
    for (const [orgId, ids] of byOrg) {
      await db.withOrg(orgId, (tx) => deleteFilesOfChats(tx, objects, ids), { name: 'specs.agent_chat.person_files' })
    }
  }
  const rows = await db.system(
    'privacy.deletion',
    (tx) => tx.named('specs.agent_chat.person_delete')<{ orgId: string }>`delete from spec_agent_chats where user_id = ${userId} returning org_id as "orgId"`,
    { name: 'specs.agent_chat.person_delete' },
  )
  for (const orgId of new Set(rows.map((r) => r.orgId))) await db.withOrg(orgId, forgetTakenPages, { name: 'specs.agent_chat.person_taken' })
  return rows.length
}

let deletionRegistered = false

/**
 * Adds `agent_chat.person` to the deletion job's steps for people; once per process (main.ts, the worker role). With
 * `objects`, the files of the person's chats go too (AGT-4.2).
 */
export function registerAgentChatDeletionStep(objects?: ChatFileObjects): void {
  if (deletionRegistered) return
  registerDeletionStep(
    AGENT_CHAT_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      return { chats_deleted: await deleteAgentChatsOf(ctx.deps.db, ctx.request.subjectId, objects) }
    },
    { subjects: ['user'] },
  )
  deletionRegistered = true
}

// ---- export ----

interface ChatExportRow {
  id: string
  org_id: string
  project_id: string
  user_id: string
  title: string
  context: Record<string, unknown>
  continued_from: string | null
  created_at: Date
  updated_at: Date
  pinned_at: Date | null
  archived_at: Date | null
  last_read_at: Date
  model_connection: string | null
  model_id: string | null
  model_word: string | null
}

interface MessageExportRow {
  id: string
  org_id: string
  chat_id: string
  role: string
  text: string
  status: string
  error_code: string | null
  citations: unknown
  proposals: unknown
  tools_unreachable: boolean
  cost_usd: string | null
  model: string | null
  model_fallback: boolean
  answer_model: unknown
  context: unknown
  refs: unknown
  questions: unknown
  taken: unknown
  answers: unknown
  attachments: unknown
  skill_ids: string[] | null
  delivery: string | null
  steered_into: string | null
  queued_at: Date | null
  plan_only: boolean
  todo: unknown
  written_pages: unknown
  step_count: number
  is_summary: boolean
  edited_at: Date | null
  created_at: Date
  finished_at: Date | null
}

interface StepExportRow {
  org_id: string
  message_id: string
  position: number
  kind: string
  tool: string
  target_kind: string | null
  target_id: string | null
  target_path: string | null
  target_line: number | null
  target_commit: string | null
  state: string
  helper: number | null
  started_at: Date
  ended_at: Date | null
}

interface HelperExportRow {
  org_id: string
  message_id: string
  position: number
  title: string
  state: string
  reason: string | null
  cost_usd: string
  result: string | null
  stopped_by: string | null
  started_at: Date | null
  ended_at: Date | null
}

interface SeveralExportRow {
  id: string
  org_id: string
  message_id: string
  state: string
  reason: string | null
  models: unknown
  cost_usd: string
  sources: unknown
  course: unknown
  created_at: Date
  ended_at: Date | null
}

interface AttachmentExportRow {
  id: string
  org_id: string
  chat_id: string
  user_id: string
  message_id: string | null
  object_id: string | null
  name: string
  content_type: string
  size_bytes: number
  sha256: string
  status: string
  width: number | null
  height: number | null
  created_at: Date
  ready_at: Date | null
}

const severalJson = (s: SeveralExportRow | undefined) =>
  s ? { id: s.id, orgId: s.org_id, state: s.state, reason: s.reason, models: s.models, costUsd: Number(s.cost_usd), sources: s.sources, course: s.course, createdAt: iso(s.created_at), endedAt: iso(s.ended_at) } : null

/** Where a chat file is in the archive. */
const exportedFileOf = (a: Pick<AttachmentExportRow, 'id' | 'chat_id' | 'name'>): string => `agent-chat-files/${a.chat_id}/${a.id}-${safeAssetName(a.name)}`

/** A person's export part: their chats that are not deleted, organisation by organisation, each with its messages. */
export async function agentChatsPersonalPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('specs.agent_chat.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null
      order by m.created_at, m.org_id`,
    { name: 'specs.agent_chat.export_orgs' },
  )
  const out: Array<Record<string, unknown>> = []
  const files: AttachmentExportRow[] = []
  let messages = 0
  for (const { org_id } of orgs) {
    if (ctx.signal.aborted) return
    const part = await ctx.db.withOrg(
      org_id,
      async (tx) => {
        const chats = await tx.named('specs.agent_chat.export_chats')<ChatExportRow>`
          select id, org_id, project_id, user_id, title, context, continued_from, created_at, updated_at, pinned_at, archived_at, last_read_at, model_connection, model_id, model_word
          from spec_agent_chats where org_id = ${tx.orgId} and user_id = ${ctx.userId} and deleted_at is null
          order by created_at, id`
        const rows = await tx.named('specs.agent_chat.export_messages')<MessageExportRow>`
          select m.id, m.org_id, m.chat_id, m.role, m.text, m.status, m.error_code, m.citations, m.proposals, m.tools_unreachable,
                 m.cost_usd::text as cost_usd, m.model, m.model_fallback, m.answer_model, m.context, m.refs, m.questions, m.taken, m.answers, m.attachments, m.skill_ids,
                 m.delivery, m.steered_into, m.queued_at, m.plan_only, m.todo, m.written_pages, m.step_count, m.is_summary, m.edited_at, m.created_at, m.finished_at
          from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
          where m.org_id = ${tx.orgId} and c.user_id = ${ctx.userId} and c.deleted_at is null
          order by m.created_at, m.id`
        const steps = await tx.named('specs.agent_chat.export_steps')<StepExportRow>`
          select s.org_id, s.message_id, s.position, s.kind, s.tool, s.target_kind, s.target_id, s.target_path, s.target_line, s.target_commit, s.state, s.helper, s.started_at, s.ended_at
          from spec_agent_chat_steps s join spec_agent_chat_messages m on m.org_id = s.org_id and m.id = s.message_id
          join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
          where s.org_id = ${tx.orgId} and c.user_id = ${ctx.userId} and c.deleted_at is null
          order by s.message_id, s.position`
        const helpers = await tx.named('specs.agent_chat.export_helpers')<HelperExportRow>`
          select h.org_id, h.message_id, h.position, h.title, h.state, h.reason, h.cost_usd::text as cost_usd, h.result, h.stopped_by, h.started_at, h.ended_at
          from spec_agent_chat_helpers h join spec_agent_chat_messages m on m.org_id = h.org_id and m.id = h.message_id
          join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
          where h.org_id = ${tx.orgId} and c.user_id = ${ctx.userId} and c.deleted_at is null
          order by h.message_id, h.position`
        const several = await tx.named('specs.agent_chat.export_several')<SeveralExportRow>`
          select s.id, s.org_id, s.message_id, s.state, s.reason, s.models, s.cost_usd::text as cost_usd, s.sources, s.course, s.created_at, s.ended_at
          from several_answers s join spec_agent_chat_messages m on m.org_id = s.org_id and m.id = s.message_id
          join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
          where s.org_id = ${tx.orgId} and c.user_id = ${ctx.userId} and c.deleted_at is null`
        // AGT-4.2: the files of those chats (the text they were converted to is not exported: the file itself is)
        const attachments = await tx.named('specs.agent_chat.export_attachments')<AttachmentExportRow>`
          select a.id, a.org_id, a.chat_id, a.user_id, a.message_id, a.object_id, a.name, a.content_type, a.size_bytes::int as size_bytes, a.sha256,
                 a.status, a.width, a.height, a.created_at, a.ready_at
          from spec_agent_chat_attachments a join spec_agent_chats c on c.org_id = a.org_id and c.id = a.chat_id
          where a.org_id = ${tx.orgId} and a.user_id = ${ctx.userId} and c.user_id = ${ctx.userId} and c.deleted_at is null
          order by a.created_at, a.id`
        return { chats, rows, steps, helpers, several, attachments }
      },
      { name: 'specs.agent_chat.export', userId: ctx.userId },
    )
    files.push(...part.attachments)
    const byChat = new Map<string, MessageExportRow[]>()
    for (const m of part.rows) byChat.set(m.chat_id, [...(byChat.get(m.chat_id) ?? []), m])
    const byMessage = Map.groupBy(part.steps, (s) => s.message_id)
    const helpersOf = Map.groupBy(part.helpers, (h) => h.message_id)
    const severalOf = new Map(part.several.map((s) => [s.message_id, s]))
    for (const c of part.chats) {
      const own = byChat.get(c.id) ?? []
      messages += own.length
      out.push({
        id: c.id,
        orgId: c.org_id,
        projectId: c.project_id,
        userId: c.user_id,
        title: c.title,
        context: c.context,
        // LIV-6: the chat it goes on from
        continuedFrom: c.continued_from,
        createdAt: iso(c.created_at),
        updatedAt: iso(c.updated_at),
        // AGT-5: the person's own order of their chats
        pinnedAt: c.pinned_at ? iso(c.pinned_at) : null,
        archivedAt: c.archived_at ? iso(c.archived_at) : null,
        lastReadAt: iso(c.last_read_at),
        // AGT-7: the model the person chose for the chat (null: the default)
        model: c.model_connection !== null && c.model_id !== null ? { connection: c.model_connection, model: c.model_id } : null,
        // TIM-2: or the word that they chose in place of one
        modelWord: c.model_word,
        messages: own.map((m) => ({
          id: m.id,
          orgId: m.org_id,
          chatId: m.chat_id,
          role: m.role,
          text: m.text,
          status: m.status,
          errorCode: m.error_code,
          citations: m.citations,
          proposals: Array.isArray(m.proposals) ? shownProposals(m.proposals as AgentChatProposal[]) : m.proposals,
          toolsUnreachable: m.tools_unreachable,
          costUsd: m.cost_usd === null ? null : Number(m.cost_usd),
          model: m.model,
          // AGT-7: the chat's model was no longer offered, and the default answered
          modelFallback: m.model_fallback,
          answerModel: m.answer_model,
          // AGT-1: what a question was about (null for answers and for questions from before AGT-1)
          context: m.context ?? null,
          // AGT-4: what a question pointed the agent at, with the passages the person added (null: none)
          references: m.refs ?? null,
          // GRN-2: an answer's Questions card, and the answers a person gave to one (null on every other message)
          questions: m.questions ?? null,
          // DPH-8: what the answer took from pictures and notes
          taken: takenOf(m.taken).length > 0 ? shownLists(takenOf(m.taken)) : null,
          answers: m.answers ?? null,
          // AGT-4.2: the files a question sent (their chips: id, name, type, size, pixels; null: none)
          attachments: m.attachments ?? null,
          // AGT-3: the skill a question chose, and the skills an answer used (ids; null: none)
          skillIds: m.skill_ids && m.skill_ids.length > 0 ? m.skill_ids : null,
          // AGT-9: a message sent while an answer streamed: queue or steer, the answer a steer went into, when it was sent
          delivery: m.delivery,
          steeredInto: m.steered_into,
          queuedAt: m.queued_at ? iso(m.queued_at) : null,
          // GRN-7: a question sent with Plan first, and its answer (that turn read only)
          planOnly: m.plan_only,
          // LIV-1: the agent's to-do list for an answer (null: none), and its steps
          todo: m.todo ?? null,
          stepCount: m.step_count,
          // TIM-1: the pages that a longer answer wrote, with the titles it planned (null: none)
          writtenPages: m.written_pages === null ? null : pagesJson(pagesOf(m.written_pages), []).map(({ proposalId: _card, ...page }) => page),
          // LIV-6: it belongs to the summary with which the chat begins, and when the person corrected that
          isSummary: m.is_summary,
          editedAt: m.edited_at ? iso(m.edited_at) : null,
          steps: (byMessage.get(m.id) ?? []).map((s) => ({
            position: s.position,
            kind: s.kind,
            tool: s.tool,
            target: s.target_kind === null ? null : { kind: s.target_kind, id: s.target_id, path: s.target_path, line: s.target_line, commit: s.target_commit },
            state: s.state,
            helper: s.helper,
            startedAt: iso(s.started_at),
            endedAt: iso(s.ended_at),
          })),
          // LIV-3: the answer's helpers: what each looked into, how it ended, and what it told the agent
          helpers: (helpersOf.get(m.id) ?? []).map((h) => ({
            position: h.position,
            title: h.title,
            state: h.state,
            reason: h.reason,
            costUsd: h.cost_usd,
            result: h.result,
            stoppedBy: h.stopped_by,
            startedAt: iso(h.started_at),
            endedAt: iso(h.ended_at),
          })),
          // NXT-2: what each of several models answered, how each judged, and what was left (null: one model answered)
          severalAnswers: severalJson(severalOf.get(m.id)),
          createdAt: iso(m.created_at),
          finishedAt: iso(m.finished_at),
        })),
      })
    }
  }
  ctx.archive.addRedactedJson('agent-chats.json', out)
  ctx.count('agentChats', out.length)
  ctx.count('agentChatMessages', messages)
  // AGT-4.2: the chats' files, and every file's row (a refused or failed one has no file)
  const stored = (a: AttachmentExportRow) => a.object_id !== null && a.status === 'ready'
  ctx.archive.addRedactedJson(
    'agent-chat-files.json',
    files.map((a) => ({
      id: a.id,
      orgId: a.org_id,
      chatId: a.chat_id,
      userId: a.user_id,
      messageId: a.message_id,
      name: a.name,
      contentType: a.content_type,
      sizeBytes: a.size_bytes,
      sha256: a.sha256,
      status: a.status,
      width: a.width,
      height: a.height,
      createdAt: iso(a.created_at),
      readyAt: iso(a.ready_at),
      file: stored(a) ? exportedFileOf(a) : null,
    })),
  )
  let written = 0
  for (const a of files) {
    if (!stored(a)) continue
    try {
      await ctx.archive.addStream(exportedFileOf(a), await ctx.deps.objects.read(a.org_id, a.object_id as string), ctx.signal)
      written++
    } catch (err) {
      if (ctx.signal.aborted) throw err
      ctx.note(AGENT_CHAT_EXPORT_PART, `The file ${a.id} of an Ask the agent chat could not be read; it is listed in agent-chat-files.json without it.`)
    }
  }
  ctx.count('agentChatFiles', written)
}

let exportRegistered = false

/** Adds the `agent_chats` part to every personal export; once per process (main.ts, the worker role). */
export function registerAgentChatExportPart(): void {
  if (exportRegistered) return
  registerExportPart('personal', AGENT_CHAT_EXPORT_PART, agentChatsPersonalPart)
  exportRegistered = true
}
