/**
 * A stand-in for OCI's Object Storage API (PLT-19's OCI bucket check): `GetBucket` and `GetObjectLifecyclePolicy`
 * for requests signed with an API key (the signature is checked against the public key of a key pair made for this
 * process), anonymous reads answered as OCI does (a private bucket is "not found"), and the S3 Compatibility
 * endpoint's answer to a browser's preflight. Its settings are changed by the tests.
 */
import { createPublicKey, generateKeyPairSync, verify as rsaVerify, type KeyObject } from 'node:crypto'

export interface OciBucketSettings {
  versioning: string
  publicAccessType: string
  kmsKeyId: string | null
  /** null: no lifecycle policy (404). */
  lifecycle: Array<Record<string, unknown>> | null
}

export interface OciStandIn {
  origin: string
  namespace: string
  tenancy: string
  user: string
  fingerprint: string
  /** The private key in PEM (tests write it to a key file, as the OCI CLI keeps one). */
  privatePem: string
  buckets: Map<string, OciBucketSettings>
  /** What the S3 Compatibility endpoint answers a preflight from an origin: allowed methods, or null (no CORS). */
  preflight: { origin: string; methods: string[] } | null
  /** Signed requests that failed the signature check. */
  refused: number
  stop(): void
}

export function goodOciBucket(versioned: boolean): OciBucketSettings {
  return {
    versioning: versioned ? 'Enabled' : 'Disabled',
    publicAccessType: 'NoPublicAccess',
    kmsKeyId: 'ocid1.key.oc1.iad.standin',
    lifecycle: [
      { name: 'abort-uploads', action: 'ABORT', target: 'multipart-uploads', timeAmount: 1, timeUnit: 'DAYS', isEnabled: true, objectNameFilter: null },
      versioned
        ? { name: 'old-versions', action: 'DELETE', target: 'previous-object-versions', timeAmount: 35, timeUnit: 'DAYS', isEnabled: true, objectNameFilter: null }
        : { name: 'expire', action: 'DELETE', target: 'objects', timeAmount: 8, timeUnit: 'DAYS', isEnabled: true, objectNameFilter: null },
    ],
  }
}

export function startOciStandIn(opts: { buckets: Record<string, OciBucketSettings> }): OciStandIn {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const verifyKey: KeyObject = createPublicKey(publicKey.export({ type: 'spki', format: 'pem' }))
  const state: OciStandIn = {
    origin: '',
    namespace: 'nexgilestandin',
    tenancy: 'ocid1.tenancy.oc1..standin',
    user: 'ocid1.user.oc1..standin',
    fingerprint: '12:34:56:78:9a:bc:de:f0:12:34:56:78:9a:bc:de:f0',
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    buckets: new Map(Object.entries(opts.buckets)),
    preflight: null,
    refused: 0,
    stop: () => server.stop(true),
  }
  const answer = (status: number, code: string) => Response.json({ code, message: 'stand-in' }, { status })
  const signedBy = (req: Request, url: URL): boolean => {
    const auth = req.headers.get('authorization') ?? ''
    const m = /^Signature version="1",keyId="([^"]+)",algorithm="rsa-sha256",headers="date \(request-target\) host",signature="([^"]+)"$/.exec(auth)
    if (!m || m[1] !== `${state.tenancy}/${state.user}/${state.fingerprint}`) return false
    const date = req.headers.get('date') ?? ''
    if (Math.abs(Date.parse(date) - Date.now()) > 5 * 60_000) return false
    const signing = [`date: ${date}`, `(request-target): ${req.method.toLowerCase()} ${url.pathname}${url.search}`, `host: ${req.headers.get('host')}`].join('\n')
    return rsaVerify('sha256', Buffer.from(signing), verifyKey, Buffer.from(m[2] as string, 'base64'))
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const url = new URL(req.url)
      // The S3 Compatibility endpoint: a browser's preflight.
      if (req.method === 'OPTIONS') {
        const p = state.preflight
        const method = req.headers.get('access-control-request-method') ?? ''
        if (!p || req.headers.get('origin') !== p.origin || !p.methods.includes(method)) return new Response('<Error><Code>AccessForbidden</Code></Error>', { status: 403 })
        return new Response(null, { status: 200, headers: { 'access-control-allow-origin': p.origin, 'access-control-allow-methods': p.methods.join(','), 'access-control-allow-headers': 'content-type' } })
      }
      const m = /^\/n\/([^/]+)\/b\/([^/]+)(\/l|\/o(?:\/.*)?)?$/.exec(url.pathname)
      if (!m || m[1] !== state.namespace) return answer(404, 'NamespaceNotFound')
      const bucket = state.buckets.get(decodeURIComponent(m[2] as string))
      if (!req.headers.get('authorization')) {
        // OCI does not tell a stranger whether a private bucket exists.
        if (!bucket || bucket.publicAccessType === 'NoPublicAccess') return answer(404, 'BucketNotFound')
        return m[3] === '/o' ? Response.json({ objects: [] }) : answer(404, 'ObjectNotFound')
      }
      if (!signedBy(req, url)) {
        state.refused++
        return answer(401, 'NotAuthenticated')
      }
      if (!bucket) return answer(404, 'BucketNotFound')
      if (m[3] === '/l') return bucket.lifecycle ? Response.json({ timeCreated: '2026-12-01T00:00:00Z', items: bucket.lifecycle }) : answer(404, 'LifecyclePolicyNotFound')
      if (m[3]) return answer(400, 'InvalidParameter')
      return Response.json({ namespace: state.namespace, name: m[2], versioning: bucket.versioning, publicAccessType: bucket.publicAccessType, kmsKeyId: bucket.kmsKeyId })
    },
  })
  state.origin = `http://127.0.0.1:${server.port}`
  return state
}
