/**
 * CTL-7: what the platform hears of the workspace's sources, so that an administrator can choose that each person signs in there with their
 * own account (docs/cloud/personal-sign-ins.md): the name, the address, and how one signs in. Never a secret, and nothing that may hold one.
 *
 * Not told: what nobody signs in to, what runs in the workspace itself, an address that is put together with a variable (which can be one
 * of the workspace's secrets), and an MCP server of the older kind (SSE), which keeps a connection open that is of nobody in particular.
 */
import { sourceAddress, type SourceAddressKind } from '@nexgile/platform-client/source-address'
import { ReportedSource, RUNNER_PERSON_SOURCES_MAX, type SourceWay } from '@nexgile/platform-client/internal'
import { isProductMcpServer } from '@nexgile/shared/managed-settings/own-servers'
import { getGoogleScopes, getMicrosoftScopes, getSlackScopes } from '@nexgile/shared/auth'
import { inferGoogleServiceFromUrl, inferMicrosoftServiceFromUrl, inferSlackServiceFromUrl, type FolderSourceConfig, type LoadedSource } from '@nexgile/shared/sources/types'

type Config = Pick<LoadedSource, 'config'>['config']

const TURNED_AROUND = /[\u202a-\u202e\u2066-\u2069]/g
const NAME_CHARS = 200

/** `mcp <address>` or `api <address>`: a source is the same one wherever it has the same. Null: nobody can sign in there themselves. */
export function placeOf(config: Config, isDevelopment: (url: URL) => boolean): { kind: SourceAddressKind; address: string } | null {
  const kind = config.type
  if (kind !== 'mcp' && kind !== 'api') return null
  const given = kind === 'mcp' ? (config.mcp?.transport ?? 'http') === 'http' && config.mcp?.url : config.api?.baseUrl
  if (!given || given.includes('${')) return null
  const address = sourceAddress(kind, given, isDevelopment)
  return address === null ? null : { kind, address }
}

function wayOfMcp({ authType, headerNames, scopes }: NonNullable<FolderSourceConfig['mcp']>): SourceWay | null {
  if (authType === 'oauth') return { by: 'oauth', ...(scopes?.length ? { scopes } : {}) }
  if (authType === 'bearer') return { by: 'bearer', scheme: 'Bearer' }
  return headerNames?.length ? { by: 'headers', names: headerNames } : null
}

/** A service whose pages the platform knows. Null: the source does not say what it signs in for. */
function wayOfService(service: string, api: NonNullable<FolderSourceConfig['api']>): SourceWay | null {
  if (service === 'google') {
    const at = api.googleService ?? inferGoogleServiceFromUrl(api.baseUrl)
    return at || api.googleScopes?.length ? { by: 'oauth', service, scopes: getGoogleScopes({ scopes: api.googleScopes, service: at }) } : null
  }
  if (service === 'slack') return { by: 'oauth', service, scopes: getSlackScopes({ userScopes: api.slackUserScopes, service: api.slackService ?? inferSlackServiceFromUrl(api.baseUrl) }) }
  const at = api.microsoftService ?? inferMicrosoftServiceFromUrl(api.baseUrl)
  if (!at && !api.microsoftScopes?.length) return null
  return { by: 'oauth', service: 'microsoft', scopes: getMicrosoftScopes({ scopes: api.microsoftScopes, service: at }), ...(api.microsoftTenantId ? { tenant: api.microsoftTenantId } : {}) }
}

function wayOfApi(provider: string, api: NonNullable<FolderSourceConfig['api']>): SourceWay | null {
  if (provider === 'google' || provider === 'microsoft' || provider === 'slack') return wayOfService(provider, api)
  switch (api.authType) {
    case 'bearer': return { by: 'bearer', scheme: api.authScheme ?? 'Bearer' }
    case 'header': return { by: 'headers', names: api.headerNames?.length ? api.headerNames : [api.headerName || 'x-api-key'] }
    case 'query': return { by: 'query', name: api.queryParam || 'api_key' }
    case 'basic': return { by: 'basic' }
    case 'oauth': break
    default: return null
  }
  const { oauth } = api
  if (!oauth) return { by: 'oauth' }
  const asks = { ...oauth.extraParams, ...(oauth.audience ? { audience: oauth.audience } : {}) }
  return {
    by: 'oauth',
    pages: { authorize: oauth.authorizationUrl, token: oauth.tokenUrl, ...(oauth.revocationUrl ? { revoke: oauth.revocationUrl } : {}) },
    ...(oauth.scopes?.length ? { scopes: oauth.scopes } : {}),
    // One with a secret is not known without it, and the secret stays here: an administrator types both
    ...(oauth.clientId && !oauth.clientSecret ? { clientId: oauth.clientId } : {}),
    ...(Object.keys(asks).length > 0 ? { asks } : {}),
    ...(oauth.resource ? { resource: oauth.resource } : {}),
  }
}

/** What answers whoever has a good key. Only a question, never something that is done there. */
function testOf(api: FolderSourceConfig['api']): string | undefined {
  const { method, path } = api?.testEndpoint ?? {}
  return method === 'GET' && path && !/^[a-z]+:/i.test(path) ? `/${path.replace(/^\/+/, '')}` : undefined
}

export function reportOf(config: Config, isDevelopment: (url: URL) => boolean): ReportedSource | null {
  const place = placeOf(config, isDevelopment)
  if (!place) return null
  let way: SourceWay | null
  try {
    way = config.type === 'mcp' ? wayOfMcp(config.mcp!) : wayOfApi(config.provider, config.api!)
  } catch {
    // a service that nobody knows
    return null
  }
  if (!way) return null
  const test = way.by === 'oauth' || config.type === 'mcp' ? undefined : testOf(config.api)
  const name = [...(config.name ?? '').replace(TURNED_AROUND, '').trim()].slice(0, NAME_CHARS).join('').slice(0, NAME_CHARS)
  const report = ReportedSource.safeParse({ slug: config.slug, name: name || config.slug, ...place, way, ...(test ? { test } : {}) })
  return report.success ? report.data : null
}

/** In the order of their names in the workspace, so that the same sources are the same words. Without the product's own servers. */
export const reportOn = (sources: ReadonlyArray<Pick<LoadedSource, 'config' | 'workspaceRootPath'>>, isDevelopment: (url: URL) => boolean): ReportedSource[] =>
  sources
    .filter(({ config, workspaceRootPath }) => !isProductMcpServer(workspaceRootPath, config.slug, config.mcp?.url))
    .flatMap(({ config }) => reportOf(config, isDevelopment) ?? [])
    .sort((a, b) => (a.slug < b.slug ? -1 : 1))
    .slice(0, RUNNER_PERSON_SOURCES_MAX)
