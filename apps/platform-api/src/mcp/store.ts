/**
 * The few reads and writes of the MCP endpoint itself (HND-01), each as the token's person (`Db.withUser`): the MCP
 * client's name and version on the grant, `whoami`, and the person's organisations (where the tools look keys up).
 * The tools' work items, projects and documents go through the SPC services.
 */
import type { Db } from '@nexgile/db'
import type { OrgRole } from '@nexgile/platform-client'
import type { McpClientInfo } from './actor.ts'

/** The key of `oauth_grants.last_client_info` that holds the MCP client's `{ name, version }` (HND-06 keeps `userAgent`). */
export const MCP_CLIENT_INFO_KEY = 'mcpClient'

export interface WhoamiRow {
  user: { id: string; email: string | null; name: string | null }
  organisations: Array<{ id: string; slug: string; name: string }>
}

/** One organisation of the person, with their role there (the tools look keys up in each). */
export interface McpOrganisation {
  id: string
  slug: string
  name: string
  role: OrgRole
}

/** What the endpoint reads and writes besides the SPC services; tests pass their own. */
export interface McpStore {
  /** The MCP client the grant's last `initialize` named, or null. */
  clientInfo(userId: string, grantId: string): Promise<McpClientInfo | null>
  /** Keep `initialize`'s client on the grant (only when it changed). */
  recordClientInfo(userId: string, grantId: string, info: McpClientInfo): Promise<void>
  /** The person and their organisations (at most `limit`, by name), or null when the account is gone. */
  whoami(userId: string, limit: number): Promise<WhoamiRow | null>
  /** The person's organisations that are not deleted (at most `limit`, by name), with their role in each. */
  organisations(userId: string, limit: number): Promise<McpOrganisation[]>
}

export function dbMcpStore(db: Db): McpStore {
  return {
    async clientInfo(userId, grantId) {
      const rows = await db.withUser(
        userId,
        (tx) => tx.sql<{ info: unknown }>`select last_client_info -> ${MCP_CLIENT_INFO_KEY} as info from oauth_grants where id = ${grantId}`,
        { name: 'mcp.client_info' },
      )
      const info = rows[0]?.info as { name?: unknown; version?: unknown } | null | undefined
      if (!info || typeof info.name !== 'string' || info.name === '') return null
      return { name: info.name, version: typeof info.version === 'string' ? info.version : '' }
    },
    async recordClientInfo(userId, grantId, info) {
      const value = { name: info.name, version: info.version }
      await db.withUser(
        userId,
        (tx) => tx.sql`
          update oauth_grants
          set last_client_info = coalesce(last_client_info, '{}'::jsonb) || jsonb_build_object(${MCP_CLIENT_INFO_KEY}::text, ${value}::jsonb)
          where id = ${grantId} and revoked_at is null
            and (last_client_info -> ${MCP_CLIENT_INFO_KEY}) is distinct from ${value}::jsonb`,
        { name: 'mcp.client_info_record' },
      )
    },
    async whoami(userId, limit) {
      return db.withUser(
        userId,
        async (tx) => {
          const users = await tx.sql<{ id: string; email: string | null; name: string | null }>`
            select id, primary_email as email, display_name as name from users where id = ${userId} and deleted_at is null`
          const user = users[0]
          if (!user) return null
          const organisations = await tx.sql<{ id: string; slug: string; name: string }>`
            select o.id, o.slug, o.name
            from memberships m join organizations o on o.id = m.org_id
            where m.user_id = ${userId} and o.deleted_at is null
            order by o.name, o.id
            limit ${limit}`
          return { user: { id: user.id, email: user.email, name: user.name }, organisations: organisations.map((o) => ({ id: o.id, slug: o.slug, name: o.name })) }
        },
        { name: 'mcp.whoami' },
      )
    },
    async organisations(userId, limit) {
      const rows = await db.withUser(
        userId,
        (tx) => tx.sql<McpOrganisation>`
          select o.id, o.slug, o.name, m.role
          from memberships m join organizations o on o.id = m.org_id
          where m.user_id = ${userId} and o.deleted_at is null
          order by o.name, o.id
          limit ${limit}`,
        { name: 'mcp.organisations' },
      )
      return rows.map((o) => ({ id: o.id, slug: o.slug, name: o.name, role: o.role }))
    },
  }
}
