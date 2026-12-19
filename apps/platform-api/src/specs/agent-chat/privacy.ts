/**
 * Ask the agent and personal data (SAG-09 step 11, OPS-07). A chat belongs to one person: nobody else reads it, so
 *
 * - the daily `agent_chat.purge` job removes a deleted chat 24 hours after Delete chat, and a chat not updated for
 *   SPECS_AGENT_CHAT_RETENTION_DAYS (180): the organisations are found with `Db.system('retention.sweep')` (ids only,
 *   in batches) and each is changed in its own `withOrg`, where the dates are checked again;
 * - the deletion step `agent_chat.person` removes every chat of a person whose account is deleted (every organisation);
 * - the person's export holds `agent-chats.json` (part `agent_chats`): their chats that are not deleted, with every
 *   message; the organisation export holds none. The columns are `EXPORTED_COLUMNS.personal.spec_agent_chats` and
 *   `.spec_agent_chat_messages` (privacy/export-tables.ts).
 */
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../../jobs/registry.ts'
import { registerDeletionStep } from '../../privacy/deletion-job.ts'
import { registerExportPart, type ExportPartContext } from '../../privacy/export-job.ts'

export const AGENT_CHAT_PURGE_JOB = 'agent_chat.purge'
export const AGENT_CHAT_DELETION_STEP = 'agent_chat.person'
export const AGENT_CHAT_EXPORT_PART = 'agent_chats'
/** A deleted chat is kept this long (its messages go with it). */
export const DELETED_CHAT_GRACE_MS = 24 * 3_600_000
/** Organisations a round of the purge looks at, and chats one statement removes. */
export const AGENT_CHAT_PURGE_BATCH = 500

const iso = (v: Date | string | null | undefined): string | null => (v ? new Date(v).toISOString() : null)

// ---- retention ----

/** Removes the chats deleted more than 24 hours before `nowMs`, and those not updated for `retentionDays`. Returns how many. */
export async function purgeAgentChats(db: Db, nowMs: number, retentionDays: number): Promise<number> {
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
          (tx) => tx.named('specs.agent_chat.purge')<{ id: string }>`
            delete from spec_agent_chats
            where id in (
              select id from spec_agent_chats
              where org_id = ${org_id} and (deleted_at < ${deletedBefore} or updated_at < ${unusedBefore})
              limit ${AGENT_CHAT_PURGE_BATCH}
            )
            returning id`,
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
export function registerAgentChatJobs(registry: JobRegistry, opts: { retentionDays: number }): void {
  if (registry.has(AGENT_CHAT_PURGE_JOB)) return
  registry.register(AGENT_CHAT_PURGE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const removed = await purgeAgentChats(ctx.db, ctx.now().getTime(), opts.retentionDays)
      ctx.log.info('Ask the agent chats purged', { event: 'specs.agent_chat.purged', removed, retention_days: opts.retentionDays })
    },
  })
}

// ---- a person's account deleted ----

/** Removes every chat of the person, in every organisation (their messages go with them); returns how many. */
export async function deleteAgentChatsOf(db: Db, userId: string): Promise<number> {
  const rows = await db.system(
    'privacy.deletion',
    (tx) => tx.named('specs.agent_chat.person_delete')<{ id: string }>`delete from spec_agent_chats where user_id = ${userId} returning id`,
    { name: 'specs.agent_chat.person_delete' },
  )
  return rows.length
}

let deletionRegistered = false

/** Adds `agent_chat.person` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerAgentChatDeletionStep(): void {
  if (deletionRegistered) return
  registerDeletionStep(
    AGENT_CHAT_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      return { chats_deleted: await deleteAgentChatsOf(ctx.deps.db, ctx.request.subjectId) }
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
  created_at: Date
  updated_at: Date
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
  context: unknown
  refs: unknown
  questions: unknown
  answers: unknown
  created_at: Date
  finished_at: Date | null
}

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
  let messages = 0
  for (const { org_id } of orgs) {
    if (ctx.signal.aborted) return
    const part = await ctx.db.withOrg(
      org_id,
      async (tx) => {
        const chats = await tx.named('specs.agent_chat.export_chats')<ChatExportRow>`
          select id, org_id, project_id, user_id, title, context, created_at, updated_at
          from spec_agent_chats where org_id = ${tx.orgId} and user_id = ${ctx.userId} and deleted_at is null
          order by created_at, id`
        const rows = await tx.named('specs.agent_chat.export_messages')<MessageExportRow>`
          select m.id, m.org_id, m.chat_id, m.role, m.text, m.status, m.error_code, m.citations, m.proposals, m.tools_unreachable,
                 m.cost_usd::text as cost_usd, m.model, m.context, m.refs, m.questions, m.answers, m.created_at, m.finished_at
          from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
          where m.org_id = ${tx.orgId} and c.user_id = ${ctx.userId} and c.deleted_at is null
          order by m.created_at, m.id`
        return { chats, rows }
      },
      { name: 'specs.agent_chat.export', userId: ctx.userId },
    )
    const byChat = new Map<string, MessageExportRow[]>()
    for (const m of part.rows) byChat.set(m.chat_id, [...(byChat.get(m.chat_id) ?? []), m])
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
        createdAt: iso(c.created_at),
        updatedAt: iso(c.updated_at),
        messages: own.map((m) => ({
          id: m.id,
          orgId: m.org_id,
          chatId: m.chat_id,
          role: m.role,
          text: m.text,
          status: m.status,
          errorCode: m.error_code,
          citations: m.citations,
          proposals: m.proposals,
          toolsUnreachable: m.tools_unreachable,
          costUsd: m.cost_usd === null ? null : Number(m.cost_usd),
          model: m.model,
          // AGT-1: what a question was about (null for answers and for questions from before AGT-1)
          context: m.context ?? null,
          // AGT-4: what a question pointed the agent at, with the passages the person added (null: none)
          references: m.refs ?? null,
          // GRN-2: an answer's Questions card, and the answers a person gave to one (null on every other message)
          questions: m.questions ?? null,
          answers: m.answers ?? null,
          createdAt: iso(m.created_at),
          finishedAt: iso(m.finished_at),
        })),
      })
    }
  }
  ctx.archive.addRedactedJson('agent-chats.json', out)
  ctx.count('agentChats', out.length)
  ctx.count('agentChatMessages', messages)
}

let exportRegistered = false

/** Adds the `agent_chats` part to every personal export; once per process (main.ts, the worker role). */
export function registerAgentChatExportPart(): void {
  if (exportRegistered) return
  registerExportPart('personal', AGENT_CHAT_EXPORT_PART, agentChatsPersonalPart)
  exportRegistered = true
}
