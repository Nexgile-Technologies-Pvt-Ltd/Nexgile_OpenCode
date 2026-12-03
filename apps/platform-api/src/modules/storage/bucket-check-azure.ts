/**
 * `storage.ts check` for the `azure-blob` driver (PLT-19 step 5): PLT-17's rows for the two containers. Most of what
 * they read is the storage account's, through Azure Resource Manager (OBJECT_STORAGE_AZURE_RESOURCE_ID): the data
 * plane reports neither versioning, the account's public access, lifecycle rules nor the encryption key. The identity
 * needs `Reader` on the account (docs/cloud/object-storage.md).
 *
 * - `exists`: the container (Resource Manager).
 * - `versioning`: blob versioning on (Azure versions a whole account, so `exports` is versioned too, and its lifecycle
 *   rule deletes its versions after a day), and blob soft delete off: the driver deletes every version, and a delete
 *   must be final.
 * - `public_access_block`: the account forbids anonymous access (`allowBlobPublicAccess` false) and account keys
 *   (`allowSharedKeyAccess` false: only Entra identities reach the data), and the container is private.
 * - `anonymous_access`: an anonymous listing and read are refused (401 with a service version that has the bearer
 *   challenge, 409 or 403 otherwise).
 * - `encryption`: a customer-managed key in Key Vault (OPS-02 sets the environment's).
 * - `lifecycle`: the upload records under `.uploads/` deleted after 1 day (both); `objects`: previous versions deleted
 *   after 35 days; `exports`: blobs deleted after 8 days and, with versioning, their versions after 1 day.
 * - `cors`: the account's rules (Azure has no container-level CORS): PUT and GET from PLATFORM_PUBLIC_URL's origin
 *   with the `content-type` and `x-ms-blob-type` headers the driver's signed PUT carries, and no other origin.
 *
 * In `development` a missing key or lifecycle rule is a warning, as for the other clouds.
 */
import type { NexgileEnv } from '../../config.ts'
import { AZURE_STORAGE_VERSION } from './azure-sas.ts'
import type { CheckLevel, CheckLine } from './bucket-check.ts'
import { MARKER_KEY, type BucketName } from './object-store.ts'

export const AZURE_ARM_ENDPOINT = 'https://management.azure.com'
export const AZURE_ARM_SCOPE = 'https://management.azure.com/.default'
/** A stable Microsoft.Storage API version that has every field read here. */
export const AZURE_ARM_API_VERSION = '2023-05-01'

export interface AzureBucketCheckOptions {
  buckets: Readonly<Record<BucketName, string>>
  /** `/subscriptions/<id>/resourceGroups/<group>/providers/Microsoft.Storage/storageAccounts/<account>`; null: not set. */
  resourceId: string | null
  /** Resource Manager (default `AZURE_ARM_ENDPOINT`). */
  armEndpoint: string | null
  /** The blob endpoint anonymous requests go to (the public one browsers reach). */
  blobEndpoint: string
  /** PLATFORM_PUBLIC_URL's origin. */
  publicOrigin: string
  env: NexgileEnv
  /** A Resource Manager token for the driver's identity. */
  token(): Promise<string>
  fetch?: typeof fetch
}

interface ArmAccount {
  properties?: {
    allowBlobPublicAccess?: boolean | null
    allowSharedKeyAccess?: boolean | null
    encryption?: { keySource?: string; keyvaultproperties?: { keyvaulturi?: string; keyname?: string } }
  }
}
interface ArmBlobService {
  properties?: {
    isVersioningEnabled?: boolean
    deleteRetentionPolicy?: { enabled?: boolean; days?: number }
    cors?: { corsRules?: Array<{ allowedOrigins?: string[]; allowedMethods?: string[]; allowedHeaders?: string[] }> }
  }
}
interface LifecycleRule {
  enabled?: boolean
  type?: string
  definition?: {
    filters?: { prefixMatch?: string[]; blobTypes?: string[] }
    actions?: {
      baseBlob?: { delete?: { daysAfterModificationGreaterThan?: number; daysAfterCreationGreaterThan?: number } }
      version?: { delete?: { daysAfterCreationGreaterThan?: number } }
    }
  }
}
interface ArmPolicy {
  properties?: { policy?: { rules?: LifecycleRule[] } }
}
interface ArmContainer {
  properties?: { publicAccess?: string }
}

/** A Resource Manager read: the body, `missing` (404) or a short code (never a token). */
type ArmRead<T> = { ok: true; body: T } | { ok: false; code: string; missing: boolean }

export async function checkAzureBuckets(opts: AzureBucketCheckOptions): Promise<CheckLine[]> {
  const f = opts.fetch ?? fetch
  const lenient = opts.env === 'development'
  const devSoft: CheckLevel = lenient ? 'warning' : 'error'
  const arm = (opts.armEndpoint ?? AZURE_ARM_ENDPOINT).replace(/\/+$/, '')
  const lines: CheckLine[] = []
  const roles = ['objects', 'exports'] as const

  if (!opts.resourceId) {
    for (const role of roles) {
      lines.push({ level: 'error', bucket: opts.buckets[role], setting: 'exists', detail: 'OBJECT_STORAGE_AZURE_RESOURCE_ID is not set: the account settings are read through Azure Resource Manager' })
    }
    return lines
  }

  let token: string | null = null
  let tokenProblem = ''
  try {
    token = await opts.token()
  } catch (err) {
    const reason = (err as { reason?: unknown })?.reason
    tokenProblem = typeof reason === 'string' ? reason.replace(/[^A-Za-z0-9_]/g, '').slice(0, 80) : 'credentials_error'
  }
  const read = async <T>(path: string): Promise<ArmRead<T>> => {
    if (!token) return { ok: false, code: tokenProblem, missing: false }
    try {
      const res = await f(`${arm}${opts.resourceId}${path}${path.includes('?') ? '&' : '?'}api-version=${AZURE_ARM_API_VERSION}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
      if (res.status === 200) return { ok: true, body: (await res.json()) as T }
      const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null
      const code = typeof body?.error?.code === 'string' && /^[A-Za-z0-9_.]{1,64}$/.test(body.error.code) ? body.error.code : `status_${res.status}`
      return { ok: false, code, missing: res.status === 404 }
    } catch {
      return { ok: false, code: 'unreachable', missing: false }
    }
  }

  const [account, service, policy] = await Promise.all([read<ArmAccount>(''), read<ArmBlobService>('/blobServices/default'), read<ArmPolicy>('/managementPolicies/default')])
  const versioning = service.ok && service.body.properties?.isVersioningEnabled === true

  for (const role of roles) {
    const bucket = opts.buckets[role]
    const add = (setting: CheckLine['setting'], level: CheckLevel, detail: string) => lines.push({ level, bucket, setting, detail })

    const container = await read<ArmContainer>(`/blobServices/default/containers/${encodeURIComponent(bucket)}`)
    if (!container.ok) {
      add('exists', 'error', container.missing ? `the ${role} container does not exist` : `the ${role} container cannot be read (${container.code})`)
      continue
    }
    add('exists', 'ok', `the ${role} container exists`)

    if (!service.ok) add('versioning', 'error', `cannot be read (${service.code})`)
    else {
      const soft = service.body.properties?.deleteRetentionPolicy
      const problems: string[] = []
      if (!versioning && role === 'objects') problems.push('blob versioning must be on')
      if (soft?.enabled === true) problems.push(`blob soft delete must be off (it keeps deleted blobs ${soft.days ?? '?'} days; deletes must be final)`)
      const detail =
        problems.length > 0 ? problems.join('; ') : versioning ? (role === 'objects' ? 'blob versioning on, soft delete off' : 'versioned with the account (its lifecycle rule deletes versions after 1 day), soft delete off') : 'off, soft delete off'
      add('versioning', problems.length > 0 ? 'error' : 'ok', detail)
    }

    if (!account.ok) add('public_access_block', 'error', `cannot be read (${account.code})`)
    else {
      const p = account.body.properties ?? {}
      const problems: string[] = []
      // Resource Manager leaves both out when they were never set: anonymous access then defaults to off, account keys to on.
      if (p.allowBlobPublicAccess === true) problems.push('the account must not allow anonymous access (allowBlobPublicAccess)')
      if (p.allowSharedKeyAccess !== false) problems.push('the account must refuse account keys (allowSharedKeyAccess false)')
      const access = container.body.properties?.publicAccess ?? 'None'
      if (access !== 'None') problems.push(`the container must be private (public access is ${access})`)
      add('public_access_block', problems.length === 0 ? 'ok' : 'error', problems.length === 0 ? 'no anonymous access, no account keys, private container' : problems.join('; '))
    }

    const statuses: number[] = []
    const base = `${opts.blobEndpoint.replace(/\/+$/, '')}/${encodeURIComponent(bucket)}`
    for (const url of [`${base}?restype=container&comp=list`, `${base}/${MARKER_KEY}`]) {
      try {
        const res = await f(url, { headers: { 'x-ms-version': AZURE_STORAGE_VERSION }, signal: AbortSignal.timeout(10_000) })
        await res.arrayBuffer().catch(() => undefined)
        statuses.push(res.status)
      } catch {
        statuses.push(0)
      }
    }
    const open = statuses.filter((s) => s !== 401 && s !== 403 && s !== 409)
    add('anonymous_access', open.length === 0 ? 'ok' : 'error', open.length === 0 ? 'anonymous listing and read are refused' : `anonymous requests got ${statuses.join(' and ')}, expected 401, 403 or 409`)

    if (!account.ok) add('encryption', 'error', `cannot be read (${account.code})`)
    else {
      const e = account.body.properties?.encryption
      const cmk = e?.keySource === 'Microsoft.Keyvault' && e.keyvaultproperties?.keyname
      add('encryption', cmk ? 'ok' : devSoft, cmk ? `customer-managed key ${e?.keyvaultproperties?.keyname} in ${e?.keyvaultproperties?.keyvaulturi ?? 'Key Vault'}` : 'no customer-managed key (Microsoft-managed keys only)')
    }

    if (!policy.ok && !policy.missing) add('lifecycle', devSoft, `cannot be read (${policy.code})`)
    else {
      const rules = (policy.ok ? (policy.body.properties?.policy?.rules ?? []) : []).filter((r) => r.enabled !== false && (r.type ?? 'Lifecycle') === 'Lifecycle' && (r.definition?.filters?.blobTypes ?? ['blockBlob']).includes('blockBlob'))
      // A rule covers `path` when it has no prefix or one of its prefixes (container/blob prefix) starts it.
      const covers = (r: LifecycleRule, path: string) => {
        const prefixes = r.definition?.filters?.prefixMatch ?? []
        return prefixes.length === 0 || prefixes.some((p) => path.startsWith(p))
      }
      const baseDays = (r: LifecycleRule) => Math.min(r.definition?.actions?.baseBlob?.delete?.daysAfterModificationGreaterThan ?? Infinity, r.definition?.actions?.baseBlob?.delete?.daysAfterCreationGreaterThan ?? Infinity)
      const versionDays = (r: LifecycleRule) => r.definition?.actions?.version?.delete?.daysAfterCreationGreaterThan ?? Infinity
      const missing: string[] = []
      if (!rules.some((r) => covers(r, `${bucket}/.uploads/`) && baseDays(r) <= 1)) missing.push('delete the upload records under .uploads/ after 1 day')
      if (role === 'objects' && !rules.some((r) => covers(r, `${bucket}/`) && versionDays(r) <= 35)) missing.push('delete previous versions after 35 days')
      if (role === 'exports' && !rules.some((r) => covers(r, `${bucket}/`) && baseDays(r) <= 8)) missing.push('delete blobs after 8 days')
      if (role === 'exports' && versioning && !rules.some((r) => covers(r, `${bucket}/`) && versionDays(r) <= 1)) missing.push('delete previous versions after 1 day')
      add('lifecycle', missing.length === 0 ? 'ok' : devSoft, missing.length === 0 ? `${rules.length} rules enabled` : policy.ok ? `missing: ${missing.join('; ')}` : `no lifecycle policy (missing: ${missing.join('; ')})`)
    }

    if (!service.ok) add('cors', 'error', `cannot be read (${service.code})`)
    else {
      const cors = service.body.properties?.cors?.corsRules ?? []
      const forOrigin = cors.filter((r) => (r.allowedOrigins ?? []).includes(opts.publicOrigin))
      const others = [...new Set(cors.flatMap((r) => r.allowedOrigins ?? []).filter((o) => o !== opts.publicOrigin))]
      const methods = new Set(forOrigin.flatMap((r) => (r.allowedMethods ?? []).map((m) => m.toUpperCase())))
      const headers = new Set(forOrigin.flatMap((r) => (r.allowedHeaders ?? []).map((h) => h.toLowerCase())))
      const want = ['PUT', 'GET']
      const problems: string[] = []
      for (const m of want) if (!methods.has(m)) problems.push(`${m} from ${opts.publicOrigin} is not allowed`)
      for (const m of methods) if (!want.includes(m) && m !== 'OPTIONS') problems.push(`${m} must not be allowed from browsers`)
      for (const h of ['content-type', 'x-ms-blob-type']) if (!headers.has(h) && !headers.has('*')) problems.push(`the ${h} header is not allowed`)
      if (others.length > 0) problems.push(`other origins are allowed (${others.join(', ')})`)
      add('cors', problems.length === 0 ? 'ok' : 'error', problems.length === 0 ? `PUT and GET from ${opts.publicOrigin} (the account's rules serve both containers)` : problems.join('; '))
    }
  }
  return lines
}
