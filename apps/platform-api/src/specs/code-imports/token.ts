/**
 * The Git credential of a runner for the imports of its workspace (DBR-1.2): a short-lived token that the platform signs,
 * for one organisation and one workspace. It opens an import only while the import is in that workspace: `git-http.ts` looks
 * at the rows for each request, so taking a repository away or deleting it counts at once. The Git servers behind a relay
 * (RPO-9, `relay/workspace-git.ts`) are reached with the same token, by the same rule.
 */
import { createLocalJWKSet, jwtVerify } from 'jose'
import type { PlatformConfig } from '../../config.ts'
import type { KeyServices } from '../../modules/keys/index.ts'

const TYP = 'nexgile-import-fetch+jwt'
const AUDIENCE = 'nexgile-imports'
/** A runner asks for its credentials again after 15 minutes at the latest. */
export const IMPORT_TOKEN_SECONDS = 3600
/** What Git sends as the user name; it names nobody. */
export const IMPORT_TOKEN_USER = 'nexgile-runner'

/**
 * This service's API at the address where runners reach it (`SPECS_AGENT_MCP_URL`, whose host the network of every agent
 * workspace lets through already).
 */
export const runnersApiBase = (config: Pick<PlatformConfig, 'specsAgent'>): string => `${config.specsAgent.mcpUrl.replace(/\/+$/, '').replace(/\/mcp$/, '')}/api/v1`

/** Where a runner's Git finds the imports. */
export const importsBaseUrl = (config: Pick<PlatformConfig, 'specsAgent'>): string => `${runnersApiBase(config)}/git`

export const importCloneUrl = (config: Pick<PlatformConfig, 'specsAgent'>, fullName: string): string => `${importsBaseUrl(config)}/${fullName}.git`

export interface ImportTokenClaims {
  orgId: string
  workspaceId: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export async function signImportToken(keys: Pick<KeyServices, 'signWithPlatformKey'>, issuer: string, c: ImportTokenClaims, now: number): Promise<{ token: string; expiresAt: string }> {
  const iat = Math.floor(now / 1000)
  const exp = iat + IMPORT_TOKEN_SECONDS
  const token = await keys.signWithPlatformKey({ iss: issuer, aud: AUDIENCE, org: c.orgId, ws: c.workspaceId, iat, exp }, { typ: TYP, maxLifetimeSeconds: IMPORT_TOKEN_SECONDS })
  return { token, expiresAt: new Date(exp * 1000).toISOString() }
}

export async function readImportToken(keys: Pick<KeyServices, 'signing'>, issuer: string, token: string, now: number): Promise<ImportTokenClaims | null> {
  if (token.length > 2_048) return null
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(await keys.signing.jwks()), { issuer, audience: AUDIENCE, typ: TYP, algorithms: ['EdDSA'], currentDate: new Date(now) })
    const { org, ws } = payload
    return typeof org === 'string' && UUID.test(org) && typeof ws === 'string' && UUID.test(ws) ? { orgId: org, workspaceId: ws } : null
  } catch {
    return null
  }
}
