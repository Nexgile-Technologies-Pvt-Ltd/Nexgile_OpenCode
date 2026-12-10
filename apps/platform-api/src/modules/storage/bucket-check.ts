/**
 * The bucket settings the code expects, and their check (PLT-17 step 10; `scripts/storage.ts check`, which OPS-03
 * runs after each staging and production deploy). One line per setting and bucket, `ok`, `warning` or `error`:
 *
 * - `exists`: the bucket answers.
 * - `versioning`: on for `objects` (OPS-06), off for `exports`.
 * - `public_access_block`: all four settings on; `anonymous_access`: an anonymous listing and read get 403.
 * - `encryption`: a default encryption rule (OPS-02 sets the environment's data key).
 * - `lifecycle`: incomplete multipart uploads aborted after 1 day (both); `objects`: non-current versions expire
 *   after 35 days; `exports`: objects expire after 8 days (a backstop behind the 7-day sweep).
 * - `cors`: `objects` allows PUT, and nothing else, from PLATFORM_PUBLIC_URL's origin with the `content-type` header
 *   createUpload signs; `exports` allows PUT and GET from that origin (WEB-14).
 *
 * The local S3-compatible server (OPS-01) has no encryption key and may refuse lifecycle rules, so in `development`
 * those two are warnings; everywhere else every problem is an error. The check reads settings only.
 *
 * `checkGcsBuckets` (PLT-19) reads the same rows of a Google Cloud Storage bucket from its JSON API metadata:
 * `public_access_block` is public access prevention `enforced` with uniform bucket-level access; `encryption` a default
 * Cloud KMS key; `lifecycle` the `gcs` driver's rule for what multipart uploads leave under `.uploads/` (Delete at age
 * 1), with non-current versions deleted after 35 days (`objects`) or every object at age 8 (`exports`); `cors` also
 * allows the `x-goog-content-length-range` header the driver's signed PUT carries. Reading bucket metadata needs
 * `storage.buckets.get` on both buckets (docs/cloud/object-storage.md).
 */
import {
  GetBucketCorsCommand,
  GetBucketEncryptionCommand,
  GetBucketLifecycleConfigurationCommand,
  GetBucketVersioningCommand,
  GetPublicAccessBlockCommand,
  HeadBucketCommand,
  type S3Client,
} from '@aws-sdk/client-s3'
import type { NexgileEnv } from '../../config.ts'
import type { BucketName } from './object-store.ts'

export type CheckLevel = 'ok' | 'warning' | 'error'

export interface CheckLine {
  level: CheckLevel
  bucket: string
  /** `replication`: OPS-06's copy of `objects` in the backup region (replication-check.ts, `check --replication`). */
  setting: 'exists' | 'versioning' | 'public_access_block' | 'anonymous_access' | 'encryption' | 'lifecycle' | 'cors' | 'replication'
  detail: string
}

export interface BucketCheckOptions {
  client: S3Client
  buckets: Readonly<Record<BucketName, string>>
  /** The endpoint anonymous requests go to (path style): the public one browsers reach. */
  endpoint: string | null
  /** PLATFORM_PUBLIC_URL's origin. */
  publicOrigin: string
  env: NexgileEnv
  fetch?: typeof fetch
}

interface AwsError {
  name?: string
  Code?: string
  $metadata?: { httpStatusCode?: number }
}

const codeOf = (err: unknown) => {
  const e = err as AwsError
  return (e?.name ?? e?.Code ?? 'error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60)
}

export function formatCheckLine(l: CheckLine): string {
  return `${l.level} ${l.bucket} ${l.setting}: ${l.detail}`
}

export async function checkBuckets(opts: BucketCheckOptions): Promise<CheckLine[]> {
  const lenient = opts.env === 'development'
  const lines: CheckLine[] = []
  for (const role of ['objects', 'exports'] as const) {
    const bucket = opts.buckets[role]
    const add = (setting: CheckLine['setting'], level: CheckLevel, detail: string) => lines.push({ level, bucket, setting, detail })
    const devSoft: CheckLevel = lenient ? 'warning' : 'error'

    try {
      await opts.client.send(new HeadBucketCommand({ Bucket: bucket }))
      add('exists', 'ok', `the ${role} bucket answers`)
    } catch (err) {
      add('exists', 'error', `the ${role} bucket does not answer (${codeOf(err)})`)
      continue
    }

    try {
      const v = await opts.client.send(new GetBucketVersioningCommand({ Bucket: bucket }))
      const on = v.Status === 'Enabled'
      if (role === 'objects') add('versioning', on ? 'ok' : 'error', on ? 'Enabled' : `must be Enabled (is ${v.Status ?? 'off'})`)
      else add('versioning', on ? 'error' : 'ok', on ? 'must be off for short-lived objects (is Enabled)' : `off (${v.Status ?? 'never enabled'})`)
    } catch (err) {
      add('versioning', 'error', `cannot be read (${codeOf(err)})`)
    }

    try {
      const p = (await opts.client.send(new GetPublicAccessBlockCommand({ Bucket: bucket }))).PublicAccessBlockConfiguration ?? {}
      const off = (['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets'] as const).filter((k) => p[k] !== true)
      add('public_access_block', off.length === 0 ? 'ok' : 'error', off.length === 0 ? 'all four settings on' : `must be on: ${off.join(', ')}`)
    } catch (err) {
      add('public_access_block', 'error', `not set (${codeOf(err)})`)
    }

    if (opts.endpoint) {
      const f = opts.fetch ?? fetch
      const base = `${opts.endpoint.replace(/\/+$/, '')}/${bucket}`
      const statuses: number[] = []
      for (const url of [`${base}?list-type=2`, `${base}/.nexgile-marker`]) {
        try {
          const res = await f(url, { signal: AbortSignal.timeout(10_000) })
          await res.arrayBuffer().catch(() => undefined)
          statuses.push(res.status)
        } catch {
          statuses.push(0)
        }
      }
      const open = statuses.filter((s) => s !== 403)
      add('anonymous_access', open.length === 0 ? 'ok' : 'error', open.length === 0 ? 'anonymous listing and read get 403' : `anonymous requests got ${statuses.join(' and ')}, expected 403`)
    }

    try {
      const e = await opts.client.send(new GetBucketEncryptionCommand({ Bucket: bucket }))
      const algorithm = e.ServerSideEncryptionConfiguration?.Rules?.[0]?.ApplyServerSideEncryptionByDefault?.SSEAlgorithm
      add('encryption', algorithm ? 'ok' : devSoft, algorithm ? `default encryption ${algorithm}` : 'no default encryption rule')
    } catch (err) {
      add('encryption', devSoft, `no default encryption (${codeOf(err)})`)
    }

    try {
      const rules = (await opts.client.send(new GetBucketLifecycleConfigurationCommand({ Bucket: bucket }))).Rules ?? []
      const enabled = rules.filter((r) => r.Status === 'Enabled')
      const missing: string[] = []
      if (!enabled.some((r) => (r.AbortIncompleteMultipartUpload?.DaysAfterInitiation ?? Infinity) <= 1)) missing.push('abort incomplete multipart uploads after 1 day')
      if (role === 'objects' && !enabled.some((r) => (r.NoncurrentVersionExpiration?.NoncurrentDays ?? Infinity) <= 35)) missing.push('expire non-current versions after 35 days')
      if (role === 'exports' && !enabled.some((r) => (r.Expiration?.Days ?? Infinity) <= 8)) missing.push('expire objects after 8 days')
      add('lifecycle', missing.length === 0 ? 'ok' : devSoft, missing.length === 0 ? `${enabled.length} rules enabled` : `missing: ${missing.join('; ')}`)
    } catch (err) {
      add('lifecycle', devSoft, `no lifecycle rules (${codeOf(err)})`)
    }

    try {
      const rules = (await opts.client.send(new GetBucketCorsCommand({ Bucket: bucket }))).CORSRules ?? []
      const forOrigin = rules.filter((r) => (r.AllowedOrigins ?? []).includes(opts.publicOrigin))
      const others = rules.filter((r) => (r.AllowedOrigins ?? []).some((o) => o !== opts.publicOrigin))
      const methods = new Set(forOrigin.flatMap((r) => r.AllowedMethods ?? []))
      const headers = new Set(forOrigin.flatMap((r) => (r.AllowedHeaders ?? []).map((h) => h.toLowerCase())))
      const want = role === 'objects' ? ['PUT'] : ['PUT', 'GET']
      const problems: string[] = []
      for (const m of want) if (!methods.has(m)) problems.push(`${m} from ${opts.publicOrigin} is not allowed`)
      for (const m of methods) if (!want.includes(m)) problems.push(`${m} must not be allowed from browsers`)
      if (!headers.has('content-type') && !headers.has('*')) problems.push('the content-type header is not allowed')
      if (others.length > 0) problems.push(`other origins are allowed (${[...new Set(others.flatMap((r) => r.AllowedOrigins ?? []))].join(', ')})`)
      add('cors', problems.length === 0 ? 'ok' : 'error', problems.length === 0 ? `${want.join(' and ')} from ${opts.publicOrigin}` : problems.join('; '))
    } catch (err) {
      add('cors', 'error', `no CORS rules (${codeOf(err)})`)
    }
  }
  return lines
}

export interface GcsBucketCheckOptions {
  buckets: Readonly<Record<BucketName, string>>
  /** The JSON API origin (default https://storage.googleapis.com). */
  endpoint: string | null
  /** The origin anonymous requests go to (the public one browsers reach; default `endpoint`). */
  publicEndpoint: string | null
  /** PLATFORM_PUBLIC_URL's origin. */
  publicOrigin: string
  env: NexgileEnv
  /** The service's own access token (the `gcs` driver's credentials). */
  token(): Promise<string>
  fetch?: typeof fetch
}

/** The fields of a bucket resource the check reads. */
interface GcsBucketResource {
  versioning?: { enabled?: boolean }
  iamConfiguration?: { publicAccessPrevention?: string; uniformBucketLevelAccess?: { enabled?: boolean } }
  encryption?: { defaultKmsKeyName?: string }
  lifecycle?: { rule?: Array<{ action?: { type?: string }; condition?: { age?: number; daysSinceNoncurrentTime?: number; matchesPrefix?: string[]; matchesSuffix?: string[] } }> }
  cors?: Array<{ origin?: string[]; method?: string[]; responseHeader?: string[] }>
}

export async function checkGcsBuckets(opts: GcsBucketCheckOptions): Promise<CheckLine[]> {
  const f = opts.fetch ?? fetch
  const endpoint = (opts.endpoint ?? 'https://storage.googleapis.com').replace(/\/+$/, '')
  const anonymousBase = (opts.publicEndpoint ?? endpoint).replace(/\/+$/, '')
  const lenient = opts.env === 'development'
  const lines: CheckLine[] = []
  for (const role of ['objects', 'exports'] as const) {
    const bucket = opts.buckets[role]
    const add = (setting: CheckLine['setting'], level: CheckLevel, detail: string) => lines.push({ level, bucket, setting, detail })
    const devSoft: CheckLevel = lenient ? 'warning' : 'error'

    let b: GcsBucketResource
    try {
      const res = await f(`${endpoint}/storage/v1/b/${encodeURIComponent(bucket)}`, { headers: { authorization: `Bearer ${await opts.token()}` }, signal: AbortSignal.timeout(10_000) })
      if (res.status !== 200) {
        await res.arrayBuffer().catch(() => undefined)
        add('exists', 'error', `the ${role} bucket does not answer (status_${res.status})`)
        continue
      }
      b = (await res.json()) as GcsBucketResource
      add('exists', 'ok', `the ${role} bucket answers`)
    } catch (err) {
      const reason = (err as { reason?: unknown })?.reason
      add('exists', 'error', `the ${role} bucket does not answer (${typeof reason === 'string' ? reason.replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) : codeOf(err)})`)
      continue
    }

    const on = b.versioning?.enabled === true
    if (role === 'objects') add('versioning', on ? 'ok' : 'error', on ? 'Enabled' : 'must be Enabled (is off)')
    else add('versioning', on ? 'error' : 'ok', on ? 'must be off for short-lived objects (is Enabled)' : 'off')

    const prevention = b.iamConfiguration?.publicAccessPrevention ?? 'not set'
    const uniform = b.iamConfiguration?.uniformBucketLevelAccess?.enabled === true
    const publicProblems = [
      ...(prevention === 'enforced' ? [] : [`public access prevention must be enforced (is ${prevention})`]),
      ...(uniform ? [] : ['uniform bucket-level access must be on (no object ACLs)']),
    ]
    add('public_access_block', publicProblems.length === 0 ? 'ok' : 'error', publicProblems.length === 0 ? 'public access prevention enforced, uniform bucket-level access on' : publicProblems.join('; '))

    const statuses: number[] = []
    for (const url of [`${anonymousBase}/${bucket}`, `${anonymousBase}/${bucket}/.nexgile-marker`]) {
      try {
        const res = await f(url, { signal: AbortSignal.timeout(10_000) })
        await res.arrayBuffer().catch(() => undefined)
        statuses.push(res.status)
      } catch {
        statuses.push(0)
      }
    }
    // GCS answers an anonymous caller 401 or 403; anything else means it was let in (a 404 included).
    const open = statuses.filter((s) => s !== 401 && s !== 403)
    add('anonymous_access', open.length === 0 ? 'ok' : 'error', open.length === 0 ? 'anonymous listing and read are refused' : `anonymous requests got ${statuses.join(' and ')}, expected 401 or 403`)

    const kms = b.encryption?.defaultKmsKeyName
    add('encryption', kms ? 'ok' : devSoft, kms ? `default key ${kms}` : 'no default Cloud KMS key')

    const deletes = (b.lifecycle?.rule ?? []).filter((r) => r.action?.type === 'Delete')
    const everywhere = (r: (typeof deletes)[number]) => (r.condition?.matchesPrefix ?? []).length === 0 && (r.condition?.matchesSuffix ?? []).length === 0
    const missing: string[] = []
    if (!deletes.some((r) => (r.condition?.age ?? Infinity) <= 1 && ((r.condition?.matchesPrefix ?? []).includes('.uploads/') || everywhere(r)))) missing.push('delete what multipart uploads left under .uploads/ after 1 day')
    if (role === 'objects' && !deletes.some((r) => (r.condition?.daysSinceNoncurrentTime ?? Infinity) <= 35 && everywhere(r))) missing.push('delete non-current versions after 35 days')
    if (role === 'exports' && !deletes.some((r) => (r.condition?.age ?? Infinity) <= 8 && everywhere(r))) missing.push('delete objects after 8 days')
    add('lifecycle', missing.length === 0 ? 'ok' : devSoft, missing.length === 0 ? `${deletes.length} delete rules` : `missing: ${missing.join('; ')}`)

    const cors = b.cors ?? []
    if (cors.length === 0) {
      add('cors', 'error', 'no CORS rules')
      continue
    }
    const forOrigin = cors.filter((r) => (r.origin ?? []).includes(opts.publicOrigin))
    const others = cors.filter((r) => (r.origin ?? []).some((o) => o !== opts.publicOrigin))
    const methods = new Set(forOrigin.flatMap((r) => (r.method ?? []).map((m) => m.toUpperCase())))
    const headers = new Set(forOrigin.flatMap((r) => (r.responseHeader ?? []).map((h) => h.toLowerCase())))
    const want = role === 'objects' ? ['PUT'] : ['PUT', 'GET']
    const problems: string[] = []
    for (const m of want) if (!methods.has(m)) problems.push(`${m} from ${opts.publicOrigin} is not allowed`)
    for (const m of methods) if (!want.includes(m)) problems.push(`${m} must not be allowed from browsers`)
    for (const h of ['content-type', 'x-goog-content-length-range']) if (!headers.has(h) && !headers.has('*')) problems.push(`the ${h} header is not allowed`)
    if (others.length > 0) problems.push(`other origins are allowed (${[...new Set(others.flatMap((r) => r.origin ?? []))].filter((o) => o !== opts.publicOrigin).join(', ')})`)
    add('cors', problems.length === 0 ? 'ok' : 'error', problems.length === 0 ? `${want.join(' and ')} from ${opts.publicOrigin}` : problems.join('; '))
  }
  return lines
}
