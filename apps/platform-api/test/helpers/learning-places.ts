/**
 * LRN-4: a project whose people corrected its agents, for the tests of **Improve our skills** (src/specs/skill-learning/). Each function
 * writes one place as the app leaves it, so many days before the world's clock, and answers its id.
 */
import type { AgentRuns } from './agent-runs.ts'
import type { OrgsWorld, Person } from './two-orgs.ts'

const DAY_MS = 86_400_000

export interface Correction {
  by: Person
  /** Days before the clock of the world. */
  days: number
}

export function learningPlaces(w: OrgsWorld, orgId: string, runs: AgentRuns) {
  const sql = w.t.admin
  const at = (days: number) => new Date(w.clock.now - days * DAY_MS)
  const id = () => Bun.randomUUIDv7()
  let numbers = 1000

  const self = {
    at,
    async project(members: Parameters<AgentRuns['project']>[0]) {
      const p = await runs.project(members)
      return { ...p, itemId: await self.item(p.id, 'Refund a paid invoice') }
    },
    async item(projectId: string, title: string, status = 'backlog') {
      const item = id()
      await sql`insert into work_items (id, org_id, project_id, number, title, status) values (${item}, ${orgId}, ${projectId}, ${++numbers}, ${title}, ${status})`
      return item
    },
    /** A chat that its owner shared: what they wrote, each with an answer of the agent. */
    async shared(p: { id: string; itemId: string }, c: Correction & { said: string[]; title?: string; sharedDays?: number; itemId?: string; chatId?: string; skills?: string[] }) {
      const share = id()
      const message = (i: number, role: 'person' | 'agent', text: string, skills: string[] = []) => ({ role, text, status: 'done', citations: [], skills, createdAt: at(c.days - i / 1000).toISOString() })
      const messages = c.said.flatMap((text, i) => [message(i, 'person', text), message(i, 'agent', `Here is answer ${i + 1}.`, c.skills)])
      await sql`
        insert into spec_work_item_shared_chats (id, org_id, project_id, item_id, chat_id, title, message_count, messages, text_chars, shared_by, shared_at)
        values (${share}, ${orgId}, ${p.id}, ${c.itemId ?? p.itemId}, ${c.chatId ?? id()}, ${c.title ?? c.said[0]!.slice(0, 60)}, ${messages.length}, ${JSON.stringify(messages)}::text::jsonb, 100, ${c.by.userId}, ${at(c.sharedDays ?? c.days)})`
      return share
    },
    /** A chat that nobody shared. */
    async privateChat(p: { id: string }, c: Correction & { said: string[] }) {
      const chat = id()
      await sql`insert into spec_agent_chats (id, org_id, project_id, user_id, title, created_at, updated_at) values (${chat}, ${orgId}, ${p.id}, ${c.by.userId}, ${c.said[0]!.slice(0, 60)}, ${at(c.days)}, ${at(c.days)})`
      let seq = 0
      for (const text of c.said) await sql`insert into spec_agent_chat_messages (id, org_id, chat_id, seq, role, text, status, created_at) values (${id()}, ${orgId}, ${chat}, ${++seq}, 'person', ${text}, 'done', ${at(c.days)})`
      return chat
    },
    /** A comment thread that an agent began, resolved by a person: rated not useful, or called not a problem with a reason. */
    async thread(p: { id: string }, c: Correction & { documentId: string; body: string; why?: string; reply?: string; rating?: 'down' | 'up'; notAProblem?: boolean; source?: string; skillIds?: string[] }) {
      const thread = id()
      const why = c.why ? id() : null
      const rating = c.rating ?? (c.notAProblem ? null : 'down')
      await sql`
        insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, resolved_by, resolved_at, agent_rating, rated_by, rated_at, rated_skill_ids, created_at, updated_at)
        values (${thread}, ${orgId}, ${p.id}, ${c.documentId}, '{"type":"document"}'::jsonb, 'resolved', ${c.by.userId}, ${at(c.days)}, ${rating}, ${rating ? c.by.userId : null}, ${rating ? at(c.days) : null},
          ${`{${(c.skillIds ?? []).join(',')}}`}::uuid[], ${at(c.days)}, ${at(c.days)})`
      const say = (comment: string, source: string, body: string) =>
        sql`insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, created_at) values (${comment}, ${orgId}, ${thread}, ${source === 'person' ? c.by.userId : null}, ${source}, ${body}, ${at(c.days)})`
      await say(id(), c.source ?? 'automation', c.body)
      if (c.reply) await say(id(), 'person', c.reply)
      if (why) await say(why, 'person', c.why!)
      if (c.notAProblem) await sql`update spec_comment_threads set not_a_problem = ${why ?? id()} where id = ${thread}`
      return thread
    },
    /** A suggestion of an agent that a person decided. */
    async suggestion(p: { id: string }, c: Correction & { documentId: string; before?: string; after?: string; status?: 'accepted' | 'rejected'; why?: string; source?: string; at?: Date }) {
      const suggestion = id()
      const kind = c.before && c.after ? 'replace' : c.before ? 'delete' : 'insert'
      await sql`
        insert into spec_suggestions (id, org_id, project_id, document_id, source, source_key, kind, anchor, before_text, after_text, decision_note, status, decided_by, decided_at, created_at, updated_at)
        values (${suggestion}, ${orgId}, ${p.id}, ${c.documentId}, ${c.source ?? 'automation'}, 'automation:test', ${kind}, '{"type":"document"}'::jsonb, ${c.before ?? ''}, ${c.after ?? ''}, ${c.why ?? null},
          ${c.status ?? 'rejected'}, ${c.by.userId}, ${c.at ?? at(c.days)}, ${at(c.days)}, ${at(c.days)})`
      return suggestion
    },
    /** The words of a document, changed by a person so many days before the clock, with the version that keeps them. */
    async edited(p: { id: string }, documentId: string, days: number, markdown: string) {
      const hash = new Bun.CryptoHasher('sha256').update(markdown).digest('hex')
      await sql`update spec_documents set markdown = ${markdown}, updated_at = ${at(days)} where id = ${documentId}`
      await sql`insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_at) values (${id()}, ${orgId}, ${documentId}, ${p.id}, 'auto', ${markdown}, ${hash}, ${at(days)})`
    },
    /** Another automation of the project, that asks the agent. */
    async automation(p: { id: string }, by: Person, name: string) {
      const automation = id()
      await sql`
        insert into automations (id, org_id, project_id, name, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions, created_by)
        values (${automation}, ${orgId}, ${p.id}, ${name}, ${by.userId}, now(), '{"type":"schedule","cron":"0 9 * * *","timezone":"UTC"}'::jsonb, '{"type":"agent_prompt","instructions":"Look at it."}'::jsonb, '{}'::jsonb, '{}'::jsonb, ${by.userId})`
      return automation
    },
    /** A run of an automation that failed, or whose changes a person refused. */
    async run(automationId: string, c: { days: number; code?: string; test?: boolean; refused?: Array<{ by: Person; tool: string; args: Record<string, unknown>; why?: string }> }) {
      const run = id()
      await sql`
        insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, error_code, test, created_at, started_at, finished_at)
        values (${run}, ${orgId}, ${automationId}, '{"type":"schedule"}'::jsonb, '{}'::jsonb, ${c.refused ? 'succeeded' : 'failed'}, ${c.code ?? null}, ${c.test ?? false}, ${at(c.days)}, ${at(c.days)}, ${at(c.days)})`
      for (const call of c.refused ?? []) {
        await sql`
          insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, status, note, decided_by, created_at, expires_at, decided_at)
          values (${id()}, ${orgId}, ${run}, ${id()}, ${id()}, ${call.tool}, ${JSON.stringify(call.args)}::text::jsonb, 'rejected', ${call.why ?? null}, ${call.by.userId}, ${at(c.days)}, ${at(c.days - 1)}, ${at(c.days)})`
      }
      return run
    },
    /** A run in the cloud on a work item: it failed, or it finished and a person took the item out of review. */
    async cloudRun(p: { id: string }, c: { days: number; itemId: string; by: Person; failed?: string; message?: string; sentBack?: string; automationRunId?: string }) {
      const [run, workspace, repository] = [id(), id(), id()]
      await sql`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${workspace}, ${orgId}, ${`learn-${workspace.slice(-8)}`}, ${c.by.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`
        await tx`
          insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, error_code, error_message, automation_run_id, created_at, started_at, finished_at)
          values (${run}, ${orgId}, ${p.id}, ${c.itemId}, ${workspace}, ${repository}, ${c.by.userId}, 5, ${c.failed ? 'failed' : 'finished'}, ${c.failed ?? null}, ${c.message ?? null}, ${c.automationRunId ?? null}, ${at(c.days + 0.1)}, ${at(c.days + 0.1)}, ${at(c.days + 0.05)})`
      })
      if (c.sentBack) {
        await sql`insert into work_item_events (id, org_id, project_id, item_id, actor_user_id, source, field, old, new, at) values (${id()}, ${orgId}, ${p.id}, ${c.itemId}, ${c.by.userId}, 'person', 'status', '"in_review"'::jsonb, '"in_progress"'::jsonb, ${at(c.days)})`
        await sql`insert into work_item_comments (id, org_id, project_id, item_id, author_user_id, source, body, created_at) values (${id()}, ${orgId}, ${p.id}, ${c.itemId}, ${c.by.userId}, 'person', ${c.sentBack}, ${at(c.days)})`
      }
      return run
    },
  }
  return self
}
export type LearningPlaces = ReturnType<typeof learningPlaces>
