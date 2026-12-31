/**
 * The few reads and writes of the MCP endpoint itself (HND-01), each as the token's person (`Db.withUser`): the MCP
 * client's name and version on the grant, `whoami`, and the person's organisations (where the tools look keys up).
 * The tools' work items, projects and documents go through the SPC services.
 *
 * A personal API token (HND-04) keeps its client on `api_tokens.last_client_info`, in its organisation's transaction,
 * and sees only that organisation (`onlyOrgId`). An Ask the agent turn's token knows its turn (AGT-2, `agentTurn`), a test
 * agent turn's its agent run and execution (TST-4, `testTurn`).
 */
import type { Db, Tx } from '@nexgile/db'
import type { AgentPromptToolPolicy } from '@nexgile/platform-client'
import { acrossTheirOrganisations, standingAcross } from '../authz/own-roles.ts'
import { type Standing } from '../authz/policy.ts'
import { coworkWorkspaceOfToken } from '../modules/oauth/cowork.ts'
import type { ApiTokenPrincipal, OAuthPrincipal } from '../http/context.ts'
import { findSession } from '../specs/lost-programs/store.ts'
import { agentChatTurnOfToken, agentJobOfToken, testAgentTurnOfToken } from '../modules/oauth/store.ts'
import { hashCredential, isCredential } from '../modules/oauth/tokens.ts'
import type { McpClientInfo, McpPrincipal } from './actor.ts'
import type { AgentTurnRef, AutomationTurnRef } from './agent-turn.ts'
import type { ProgramTurnRef } from './program-turn.ts'
import type { StudioTurnRef } from './studio-turn.ts'
import type { TestTurnRef } from './test-turn.ts'
import { heldCallMessage, holdAutomationCall } from '../automations/pending-calls.ts'
import { recoveryTurnOf } from '../specs/recovery/work-store.ts'
import type { AgentJobRef, HeldCallAnswer } from './tools/define.ts'

/**
 * The key of `oauth_grants.last_client_info` (HND-06 keeps `userAgent` there too) and of
 * `api_tokens.last_client_info` that holds the MCP client's `{ name, version }`.
 */
export const MCP_CLIENT_INFO_KEY = 'mcpClient'

export interface WhoamiRow {
  user: { id: string; email: string | null; name: string | null }
  organisations: Array<{ id: string; slug: string; name: string }>
}

/** One organisation of the person, with who they are there (the tools look keys up in each). */
export interface McpOrganisation {
  id: string
  slug: string
  name: string
  /** A Viewer, the lowest, where the person is only a guest of projects (SGN-10): `inOrg` of tools/lookup.ts decides what that is. */
  standing: Standing
}

/** Where a person has something: the organisations they are a member of, and those with a project they have a role on as a guest. */
const ORGS_OF = (tx: Tx, userId: string) => tx.fragment`(
  select m.org_id, m.role from memberships m where m.user_id = ${userId} and (m.ends_at is null or m.ends_at > now())
  union all
  select distinct g.org_id, 'viewer' from guest_role_projects() g where not exists (select 1 from memberships m where m.org_id = g.org_id and m.user_id = ${userId}))`

/** What the endpoint reads and writes besides the SPC services; tests pass their own. */
export interface McpStore {
  /** The MCP client the grant's last `initialize` named, or null. */
  clientInfo(principal: OAuthPrincipal): Promise<McpClientInfo | null>
  /** A personal API token's name and the MCP client its last `initialize` named, or null when the token is gone. */
  tokenDetails(principal: ApiTokenPrincipal): Promise<{ name: string; client: McpClientInfo | null } | null>
  /** Keep `initialize`'s client on the grant or the token (only when it changed). */
  recordClientInfo(principal: McpPrincipal, info: McpClientInfo): Promise<void>
  /**
   * The person and their organisations (at most `limit`, by name; only `onlyOrgId` when given), or null when the
   * account is gone.
   */
  whoami(userId: string, limit: number, onlyOrgId?: string | null): Promise<WhoamiRow | null>
  /** The person's organisations that are not deleted (at most `limit`, by name; only `onlyOrgId` when given), with their role in each. */
  organisations(userId: string, limit: number, onlyOrgId?: string | null): Promise<McpOrganisation[]>
  /** AGT-2: the Ask the agent turn a `nexgile-specs-agent` access token was issued for, or null (absent: none). */
  agentTurn?(accessToken: string): Promise<AgentTurnRef | null>
  /**
   * TST-4: the test agent turn a `nexgile-specs-agent` access token was issued for (its agent run, test run, project and
   * execution), or null (absent: none). A token whose agent run is gone has none.
   */
  testTurn?(accessToken: string): Promise<TestTurnRef | null>
  /** DBR-10: the session through a program whose source is lost that the token was issued for, or null. */
  programTurn?(accessToken: string): Promise<ProgramTurnRef | null>
  /** STU-3: the answer of Studio's assistant that the token was issued for, or null. */
  studioTurn?(accessToken: string): Promise<StudioTurnRef | null>
  /** TRC-8: the agent job a `nexgile-specs-agent` access token was issued for, or null (absent: none). */
  agentJob?(accessToken: string): Promise<AgentJobRef | null>
  /** CWK-1: the Cowork workspace that a `nexgile-cowork` access token was made for, or null (absent: none). */
  coworkWorkspace?(accessToken: string): Promise<{ orgId: string; workspaceId: string } | null>
  /**
   * GRN-7: whether an Ask the agent turn is a Plan first one (its answer's `plan_only`): read only when such a turn's
   * read-only token calls a write tool, to answer `insufficient_scope` (absent: never).
   */
  turnPlanOnly?(turn: AgentTurnRef): Promise<boolean>
  /**
   * AUTO-1.2: keeps an automation turn's call of a Confirm tool as a pending call of its run (absent: such a call is
   * refused).
   */
  holdAutomationCall?(turn: AgentTurnRef & { automation: AutomationTurnRef }, tool: string, input: Record<string, unknown>, nowMs: number): Promise<HeldCallAnswer>
}

function clientInfoOfValue(value: unknown): McpClientInfo | null {
  const info = value as { name?: unknown; version?: unknown } | null | undefined
  if (!info || typeof info.name !== 'string' || info.name === '') return null
  return { name: info.name, version: typeof info.version === 'string' ? info.version : '' }
}

interface AutomationTurnRow {
  automationId: string | null
  name: string | null
  runId: string | null
  runStatus: string | null
  chainDepth: number | null
  tools: Record<string, AgentPromptToolPolicy> | null
  test: boolean | null
  /** LRN-3: the automation writes its notes from its runs. */
  keepsNotes: boolean
  /** LRN-4: which answer of a run of **Improve our skills** it is. */
  learning: 'nothing' | 'reading' | 'proposing' | null
}

/**
 * AUTO-1: the automation run of a turn, when the turn is the one an `agent_prompt` run started in its chat
 * (`automation_message_id`); null for a person's turn. The run's tools, status and chain depth come with it; a run or
 * automation deleted meanwhile leaves `runStatus` null (the turn calls nothing). With it, whether the person of the chat
 * has a role on a part of its project only (SGN-7), or is a guest of the organisation (SGN-10); and for a person's turn in
 * the chat of a run, that run while its automation keeps notes (LRN-3).
 */
async function detailsOfTurn(db: Db, turn: AgentTurnRef): Promise<{ automation: AutomationTurnRef | null; afterRun: AgentTurnRef['afterRun'] | null; areas: boolean; leftOut: string[] }> {
  const rows = await db.withOrg(
    turn.orgId,
    (tx) => tx.named('mcp.agent_turn.automation')<AutomationTurnRow & { automated: boolean; areas: boolean; leftOut: string[] }>`
      select a.id as "automationId", a.name, r.id as "runId", r.status as "runStatus", r.chain_depth as "chainDepth",
             r.effective_permissions->'agentTools' as tools, r.test, (not coalesce(r.test, false) and coalesce(n.keeps, true)) as "keepsNotes", l.stage as learning,
             coalesce(c.automation_message_id = ${turn.messageId}, false) as automated, c.left_out_files as "leftOut",
             exists (select 1 from area_projects_of(c.user_id) p where p.project_id = c.project_id)
               or exists (select 1 from guest_projects(c.user_id) g where g.project_id = c.project_id) as areas
      from spec_agent_chats c
      left join automation_runs r on r.org_id = c.org_id and r.id = c.automation_run_id
      left join automations a on a.org_id = c.org_id and a.id = c.automation_id
      left join automation_notes n on n.org_id = c.org_id and n.automation_id = a.id
      left join skill_learning_runs l on l.org_id = c.org_id and l.run_id = r.id
      where c.org_id = ${tx.orgId} and c.id = ${turn.chatId}`,
    { name: 'mcp.agent_turn.automation' },
  )
  const r = rows[0]
  const areas = r?.areas === true
  const leftOut = r?.leftOut ?? []
  const live = Boolean(r?.automationId && r.runId && r.name !== null)
  if (!r?.automated) return { automation: null, afterRun: live && r?.keepsNotes ? { automationId: r.automationId as string, runId: r.runId as string } : null, areas, leftOut }
  const automation: AutomationTurnRef = {
    automationId: r.automationId ?? '',
    name: r.name ?? '',
    runId: r.runId ?? '',
    runStatus: live ? r.runStatus : null,
    chainDepth: r.chainDepth ?? 0,
    tools: r.tools && typeof r.tools === 'object' ? r.tools : {},
    ...(r.test ? { test: true } : {}),
    ...(live && r.keepsNotes ? { keepsNotes: true as const } : {}),
    ...(live && (r.learning === 'reading' || r.learning === 'proposing') ? { learning: r.learning } : {}),
  }
  return { automation, afterRun: null, areas, leftOut }
}

/** A turn with what is known of it: its automation's run, the files its person left out, and whether they have a role on a part only. */
export async function boundTurn(db: Db, turn: AgentTurnRef): Promise<AgentTurnRef> {
  const { automation, afterRun, areas, leftOut } = await detailsOfTurn(db, turn)
  return { ...turn, ...(afterRun ? { afterRun } : {}), ...(areas ? { areas: true as const } : {}), ...(leftOut.length > 0 ? { leftOut } : {}), ...(automation ? { automation } : {}) }
}

export function dbMcpStore(db: Db): McpStore {
  return {
    async tokenDetails(principal) {
      const rows = await db.withOrg(
        principal.orgId,
        (tx) => tx.sql<{ name: string; info: unknown }>`
          select name, last_client_info -> ${MCP_CLIENT_INFO_KEY} as info from api_tokens where id = ${principal.tokenId} and revoked_at is null`,
        { userId: principal.userId, name: 'mcp.token_details' },
      )
      const row = rows[0]
      return row ? { name: row.name, client: clientInfoOfValue(row.info) } : null
    },
    async clientInfo(principal) {
      const rows = await db.withUser(
        principal.userId,
        (tx) => tx.sql<{ info: unknown }>`select last_client_info -> ${MCP_CLIENT_INFO_KEY} as info from oauth_grants where id = ${principal.grantId}`,
        { name: 'mcp.client_info' },
      )
      return clientInfoOfValue(rows[0]?.info)
    },
    async recordClientInfo(principal, info) {
      const value = { name: info.name, version: info.version }
      if (principal.kind === 'api_token') {
        await db.withOrg(
          principal.orgId,
          (tx) => tx.sql`
            update api_tokens
            set last_client_info = coalesce(last_client_info, '{}'::jsonb) || jsonb_build_object(${MCP_CLIENT_INFO_KEY}::text, ${value}::jsonb)
            where id = ${principal.tokenId} and revoked_at is null
              and (last_client_info -> ${MCP_CLIENT_INFO_KEY}) is distinct from ${value}::jsonb`,
          { userId: principal.userId, name: 'mcp.token_client_info_record' },
        )
        return
      }
      await db.withUser(
        principal.userId,
        (tx) => tx.sql`
          update oauth_grants
          set last_client_info = coalesce(last_client_info, '{}'::jsonb) || jsonb_build_object(${MCP_CLIENT_INFO_KEY}::text, ${value}::jsonb)
          where id = ${principal.grantId} and revoked_at is null
            and (last_client_info -> ${MCP_CLIENT_INFO_KEY}) is distinct from ${value}::jsonb`,
        { name: 'mcp.client_info_record' },
      )
    },
    async whoami(userId, limit, onlyOrgId = null) {
      return db.withUser(
        userId,
        async (tx) => {
          const users = await tx.sql<{ id: string; email: string | null; name: string | null }>`
            select id, primary_email as email, display_name as name from users where id = ${userId} and deleted_at is null`
          const user = users[0]
          if (!user) return null
          const organisations = await tx.sql<{ id: string; slug: string; name: string }>`
            select o.id, o.slug, o.name
            from ${ORGS_OF(tx, userId)} m join organizations o on o.id = m.org_id
            where o.deleted_at is null and (${onlyOrgId}::uuid is null or o.id = ${onlyOrgId}::uuid)
            order by o.name, o.id
            limit ${limit}`
          return { user: { id: user.id, email: user.email, name: user.name }, organisations: organisations.map((o) => ({ id: o.id, slug: o.slug, name: o.name })) }
        },
        { name: 'mcp.whoami' },
      )
    },
    async agentTurn(accessToken) {
      const turn = isCredential(accessToken, 'access') ? await agentChatTurnOfToken(db, hashCredential(accessToken)) : null
      if (!turn) return null
      const bound = await boundTurn(db, turn)
      if (bound.automation) return bound
      const recovery = await db.withOrg(turn.orgId, (tx) => recoveryTurnOf(tx, turn.messageId), { name: 'mcp.agent_turn.recovery' })
      return recovery ? { ...bound, recovery } : bound
    },
    async testTurn(accessToken) {
      const bound = isCredential(accessToken, 'access') ? await testAgentTurnOfToken(db, hashCredential(accessToken)) : null
      if (!bound) return null
      const row = await db.withOrg(
        bound.orgId,
        async (tx) => {
          const rows = await tx.named('mcp.test_turn')<{ projectId: string; runId: string }>`
            select project_id as "projectId", run_id as "runId" from test_agent_runs where org_id = ${tx.orgId} and id = ${bound.agentRunId}`
          return rows[0] ?? null
        },
        { name: 'mcp.test_turn' },
      )
      return row ? { orgId: bound.orgId, projectId: row.projectId, agentRunId: bound.agentRunId, testRunId: row.runId, executionId: bound.executionId } : null
    },
    async programTurn(accessToken) {
      // bound as a test agent turn is, with the session's id as the run's
      const bound = isCredential(accessToken, 'access') ? await testAgentTurnOfToken(db, hashCredential(accessToken)) : null
      const session = bound && (await db.withOrg(bound.orgId, (tx) => findSession(tx, bound.agentRunId), { name: 'mcp.program_turn' }))
      return session ? { orgId: session.orgId, projectId: session.projectId, programId: session.programId, sessionId: session.id } : null
    },
    async studioTurn(accessToken) {
      // bound as a test agent turn is, with the chat as the run and the answer as the execution
      const bound = isCredential(accessToken, 'access') ? await testAgentTurnOfToken(db, hashCredential(accessToken)) : null
      if (!bound) return null
      const [row] = await db.withOrg(
        bound.orgId,
        (tx) => tx.named('mcp.studio_turn')<{ projectId: string; userId: string }>`
          select c.project_id as "projectId", c.user_id as "userId" from studio_chats c
            join studio_chat_messages m on m.org_id = c.org_id and m.chat_id = c.id and m.id = ${bound.executionId}
            where c.org_id = ${tx.orgId} and c.id = ${bound.agentRunId} and c.deleted_at is null`,
        { name: 'mcp.studio_turn' },
      )
      return row ? { ...row, orgId: bound.orgId, chatId: bound.agentRunId, messageId: bound.executionId } : null
    },
    coworkWorkspace: (accessToken) => coworkWorkspaceOfToken(db, accessToken),
    async agentJob(accessToken) {
      const job = isCredential(accessToken, 'access') ? await agentJobOfToken(db, hashCredential(accessToken)) : null
      if (!job) return null
      const [row] = await db.withOrg(job.orgId, (tx) => tx.named('mcp.agent_job.left_out')<{ leftOut: string[] }>`select left_out_files as "leftOut" from agent_jobs where org_id = ${tx.orgId} and id = ${job.jobId}`, { name: 'mcp.agent_job.left_out' })
      return row && row.leftOut.length > 0 ? { ...job, leftOut: row.leftOut } : job
    },
    async turnPlanOnly(turn) {
      const rows = await db.withOrg(
        turn.orgId,
        (tx) => tx.named('mcp.agent_turn.plan_only')<{ planOnly: boolean }>`
          select plan_only as "planOnly" from spec_agent_chat_messages
          where org_id = ${tx.orgId} and chat_id = ${turn.chatId} and id = ${turn.messageId} and role = 'agent'`,
        { name: 'mcp.agent_turn.plan_only' },
      )
      return rows[0]?.planOnly === true
    },
    async holdAutomationCall(turn, tool, input, nowMs) {
      const held = await holdAutomationCall(db, nowMs, turn, tool, input)
      return held.kind === 'held' ? { ...held, message: heldCallMessage(turn.automation.name, tool, held.id) } : held
    },
    async organisations(userId, limit, onlyOrgId = null) {
      const rows = await db.withUser(
        userId,
        async (tx) => {
          await acrossTheirOrganisations(tx, userId)
          return tx.sql<Omit<McpOrganisation, 'standing'> & { standing: Standing | null }>`
            select o.id, o.slug, o.name, ${standingAcross(tx)} as standing
            from ${ORGS_OF(tx, userId)} mine join organizations o on o.id = mine.org_id left join memberships m on m.org_id = o.id and m.user_id = ${userId}
            where o.deleted_at is null and (${onlyOrgId}::uuid is null or o.id = ${onlyOrgId}::uuid)
            order by o.name, o.id
            limit ${limit}`
        },
        { name: 'mcp.organisations' },
      )
      return rows.map((o) => ({ id: o.id, slug: o.slug, name: o.name, standing: o.standing ?? { role: 'viewer' } }))
    },
  }
}
