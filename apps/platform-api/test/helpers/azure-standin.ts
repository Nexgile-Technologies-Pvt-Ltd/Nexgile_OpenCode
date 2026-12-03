/**
 * Stand-ins for the `azure-blob` driver's tests (PLT-19): Entra's token endpoint (it takes the federated token as a
 * client assertion and hands out tokens shaped as Entra's, which Azurite accepts too), and a small Blob service with
 * what Azurite lacks: blob versioning, deleted version by version. Its user delegation SAS check is written here from
 * Azure's documented layout, apart from `azure-sas.ts`. It also misbehaves on request (`behave`), and answers the
 * Azure Resource Manager reads of `storage.ts check` (`startArmStandIn`).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const STANDIN_TENANT = '7f3c1b8e-0d4a-4c2e-9a51-3e6b2f0c9d11'
export const STANDIN_CLIENT = '2b9e4f60-71ac-4d3b-8e05-c4a1d7f2e6b3'
export const STANDIN_OID = '5d0a8c2f-3b6e-4f19-a7d4-91e2c3b4a5f6'
/** The audiences of the two scopes the driver and the check ask for. */
const AUDIENCES: Record<string, string> = { 'https://storage.azure.com/.default': 'https://storage.azure.com', 'https://management.azure.com/.default': 'https://management.azure.com/' }

const b64u = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')

export interface EntraStandIn {
  origin: string
  /** The projected service account token the driver must present. */
  assertion: string
  /** Tokens handed out, with their audience (never printed: tests only compare them). */
  tokens: Map<string, string>
  /** Token requests answered, refusals included. */
  requests: number
  /** The next answer: a refusal (`status`, Entra `error` and code) or a lifetime in seconds. */
  nextToken: { status?: number; error?: string; code?: number; expiresIn?: number } | null
  stop(): void
}

/** Entra's `/<tenant>/oauth2/v2.0/token` for a client assertion (workload identity federation). */
export function startEntraStandIn(): EntraStandIn {
  const state: EntraStandIn = {
    origin: '',
    assertion: `${b64u({ alg: 'RS256' })}.${b64u({ iss: 'https://oidc.stand-in.example', sub: 'system:serviceaccount:nexgile:platform-api', aud: 'api://AzureADTokenExchange' })}.${b64u(randomBytes(16))}`,
    tokens: new Map(),
    requests: 0,
    nextToken: null,
    stop: () => server.stop(true),
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (req.method !== 'POST' || url.pathname !== `/${STANDIN_TENANT}/oauth2/v2.0/token`) return Response.json({ error: 'invalid_request', error_codes: [900023] }, { status: 400 })
      state.requests++
      const form = new URLSearchParams(await req.text())
      const next = state.nextToken
      state.nextToken = null
      if (next?.status) return Response.json({ error: next.error ?? 'invalid_client', error_description: 'AADSTS: stand-in refusal', error_codes: [next.code ?? 700016] }, { status: next.status })
      const audience = AUDIENCES[form.get('scope') ?? '']
      if (
        form.get('grant_type') !== 'client_credentials' ||
        form.get('client_id') !== STANDIN_CLIENT ||
        form.get('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' ||
        form.get('client_assertion') !== state.assertion ||
        !audience
      ) {
        return Response.json({ error: 'invalid_client', error_codes: [700213] }, { status: 401 })
      }
      const now = Math.floor(Date.now() / 1000)
      const expiresIn = next?.expiresIn ?? 3599
      const token = [
        b64u({ alg: 'RS256', typ: 'JWT', kid: 'stand-in' }),
        b64u({ iss: `https://sts.windows.net/${STANDIN_TENANT}/`, aud: audience, iat: now - 60, nbf: now - 60, exp: now + expiresIn, oid: STANDIN_OID, tid: STANDIN_TENANT, appid: STANDIN_CLIENT }),
        b64u(randomBytes(32)),
      ].join('.')
      state.tokens.set(token, audience)
      return Response.json({ token_type: 'Bearer', expires_in: expiresIn, ext_expires_in: expiresIn, access_token: token })
    },
  })
  state.origin = `http://127.0.0.1:${server.port}`
  return state
}

interface Version {
  versionId: string
  bytes: Uint8Array
  contentType: string
  etag: string
}

interface BlobEntry {
  /** Versions, oldest first; with versioning off there is at most one. */
  versions: Version[]
  /** The current version's id, or null when the blob was deleted and only previous versions are left. */
  current: string | null
  /** Uncommitted blocks by id. */
  blocks: Map<string, Uint8Array>
}

interface IssuedKey {
  oid: string
  tid: string
  start: string
  expiry: string
  value: string
}

export type AzureMisbehaviour =
  /** The next request answers 503 `ServerBusy`. */
  'server_busy'

export interface AzureStandIn {
  origin: string
  account: string
  /** `<origin>/<account>`: the blob endpoint, path style as Azurite's. */
  endpoint: string
  /** Container name → whether the account keeps versions for it (Azure versions a whole account; tests mix). */
  containers: Map<string, boolean>
  /** Requests seen: method, path and the query's names (never a SAS value). */
  log: Array<{ method: string; path: string; query: string[]; sas: boolean }>
  /** User delegation keys handed out. */
  keys: IssuedKey[]
  /** The stored blob, for tests that look past the API. */
  blob(container: string, name: string): BlobEntry | undefined
  behave(m: AzureMisbehaviour): void
  stop(): void
}

const xml = (body: string) => new Response(`<?xml version="1.0" encoding="utf-8"?>${body}`, { headers: { 'content-type': 'application/xml' } })
const error = (status: number, code: string) =>
  new Response(`<?xml version="1.0" encoding="utf-8"?><Error><Code>${code}</Code><Message>stand-in</Message></Error>`, { status, headers: { 'x-ms-error-code': code, 'content-type': 'application/xml' } })
const tag = (body: string, t: string) => new RegExp(`<${t}>([^<]*)</${t}>`).exec(body)?.[1]

/** A small Azure Blob service (`/<account>/<container>/<blob>`), bearer tokens from `entra`, SAS from its own keys. */
export function startAzureStandIn(entra: EntraStandIn, opts: { account?: string; containers: Record<string, boolean>; pageSize?: number }): AzureStandIn {
  const account = opts.account ?? 'nexgilestandin'
  const pageSize = opts.pageSize ?? 3
  const data = new Map<string, Map<string, BlobEntry>>()
  for (const name of Object.keys(opts.containers)) data.set(name, new Map())
  let misbehaviour: AzureMisbehaviour | null = null
  let tick = 0
  const nextVersionId = () => {
    // Azure's version ids are times with seven fractional digits; these stay unique and in order.
    tick++
    return new Date(Date.UTC(2026, 0, 1) + tick).toISOString().replace('Z', `${String(tick % 10_000).padStart(4, '0')}Z`)
  }
  const etagOf = () => `"0x${randomBytes(7).toString('hex').toUpperCase()}"`

  const state: AzureStandIn = {
    origin: '',
    account,
    endpoint: '',
    containers: new Map(Object.entries(opts.containers)),
    log: [],
    keys: [],
    blob: (c, n) => data.get(c)?.get(n),
    behave(m) {
      misbehaviour = m
    },
    stop: () => server.stop(true),
  }

  /** The user delegation SAS of a request: null when it is good for `need` on this blob, else the refusal. */
  function sasRefusal(url: URL, container: string, blob: string, need: 'r' | 'c' | 'w'): Response | null {
    const q = url.searchParams
    const key = state.keys.find((k) => k.oid === q.get('skoid') && k.tid === q.get('sktid') && k.start === q.get('skt') && k.expiry === q.get('ske'))
    if (!key || q.get('sks') !== 'b' || q.get('skv') !== '2025-11-05' || q.get('sv') !== '2023-11-03') return error(403, 'AuthenticationFailed')
    const sr = q.get('sr')
    const versionId = q.get('versionid') ?? ''
    if (sr !== 'b' && sr !== 'bv') return error(403, 'AuthenticationFailed')
    if (sr === 'bv' && versionId === '') return error(403, 'AuthenticationFailed')
    if (sr === 'b' && versionId !== '') return error(403, 'AuthenticationFailed')
    // The 2020-12-06 layout, written out field by field.
    const fields = [
      q.get('sp') ?? '',
      q.get('st') ?? '',
      q.get('se') ?? '',
      `/blob/${account}/${container}/${blob}`,
      q.get('skoid') ?? '',
      q.get('sktid') ?? '',
      q.get('skt') ?? '',
      q.get('ske') ?? '',
      q.get('sks') ?? '',
      q.get('skv') ?? '',
      q.get('saoid') ?? '',
      q.get('suoid') ?? '',
      q.get('scid') ?? '',
      q.get('sip') ?? '',
      q.get('spr') ?? '',
      q.get('sv') ?? '',
      sr,
      sr === 'bv' ? versionId : '',
      q.get('ses') ?? '',
      q.get('rscc') ?? '',
      q.get('rscd') ?? '',
      q.get('rsce') ?? '',
      q.get('rscl') ?? '',
      q.get('rsct') ?? '',
    ]
    const expected = createHmac('sha256', Buffer.from(key.value, 'base64')).update(fields.join('\n'), 'utf8').digest()
    const given = Buffer.from(q.get('sig') ?? '', 'base64')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return error(403, 'AuthenticationFailed')
    const se = Date.parse(q.get('se') ?? '')
    if (!Number.isFinite(se) || se <= Date.now() || se > Date.parse(key.expiry)) return error(403, 'AuthenticationFailed')
    if (q.get('spr') === 'https') return error(403, 'AuthorizationProtocolMismatch')
    const sp = q.get('sp') ?? ''
    if (!sp.includes(need)) return error(403, 'AuthorizationPermissionMismatch')
    return null
  }

  const versionHeaders = (container: string, v: Version) => ({
    'content-type': v.contentType,
    etag: v.etag,
    ...(state.containers.get(container) ? { 'x-ms-version-id': v.versionId } : {}),
  })

  function write(container: string, name: string, bytes: Uint8Array, contentType: string): Response {
    const blobs = data.get(container) as Map<string, BlobEntry>
    const entry: BlobEntry = blobs.get(name) ?? { versions: [], current: null, blocks: new Map() }
    const v: Version = { versionId: nextVersionId(), bytes, contentType, etag: etagOf() }
    if (state.containers.get(container)) entry.versions.push(v)
    else entry.versions = [v]
    entry.current = v.versionId
    entry.blocks = new Map()
    blobs.set(name, entry)
    return new Response(null, { status: 201, headers: { etag: v.etag, ...(state.containers.get(container) ? { 'x-ms-version-id': v.versionId } : {}) } })
  }

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const q = url.searchParams
      const sas = q.has('sig')
      state.log.push({ method: req.method, path: url.pathname, query: [...q.keys()], sas })
      if (misbehaviour === 'server_busy') {
        misbehaviour = null
        return error(503, 'ServerBusy')
      }
      const parts = url.pathname.split('/').slice(1).map(decodeURIComponent)
      if (parts[0] !== account) return error(400, 'InvalidUri')
      const bearer = req.headers.get('authorization')?.replace(/^Bearer /, '')
      const authorised = bearer !== undefined && entra.tokens.get(bearer) === 'https://storage.azure.com'
      // Azure answers an anonymous caller 401 (with a version that has the bearer challenge) or 409 (without one).
      if (!sas && !authorised) return bearer ? error(403, 'AuthenticationFailed') : req.headers.get('x-ms-version') ? error(401, 'NoAuthenticationInformation') : error(409, 'PublicAccessNotPermitted')
      if (!sas && req.headers.get('x-ms-version') !== '2023-11-03') return error(400, 'InvalidHeaderValue')

      // The service: user delegation keys.
      if (parts.length === 1 || (parts.length === 2 && parts[1] === '')) {
        if (sas) return error(403, 'AuthorizationFailure')
        if (req.method === 'POST' && q.get('restype') === 'service' && q.get('comp') === 'userdelegationkey') {
          const body = await req.text()
          const start = tag(body, 'Start') ?? ''
          const expiry = tag(body, 'Expiry') ?? ''
          // Azure takes a key of at most 7 days (from its own clock; here from the key's start, as tests move the driver's).
          if (!Number.isFinite(Date.parse(expiry)) || !Number.isFinite(Date.parse(start)) || Date.parse(expiry) - Date.parse(start) > 7 * 86_400_000) return error(400, 'InvalidXmlDocument')
          const key: IssuedKey = { oid: STANDIN_OID, tid: STANDIN_TENANT, start, expiry, value: randomBytes(32).toString('base64') }
          state.keys.push(key)
          return xml(
            `<UserDelegationKey><SignedOid>${key.oid}</SignedOid><SignedTid>${key.tid}</SignedTid><SignedStart>${start}</SignedStart><SignedExpiry>${expiry}</SignedExpiry><SignedService>b</SignedService><SignedVersion>2025-11-05</SignedVersion><Value>${key.value}</Value></UserDelegationKey>`,
          )
        }
        return error(400, 'UnsupportedQueryParameter')
      }

      const container = parts[1] as string
      const blobs = data.get(container)
      if (!blobs) return error(404, 'ContainerNotFound')
      const versioned = state.containers.get(container) === true

      // The container: properties and listings.
      if (parts.length === 2) {
        if (sas) return error(403, 'AuthorizationFailure')
        if (q.get('restype') !== 'container') return error(400, 'UnsupportedQueryParameter')
        if (q.get('comp') !== 'list') return new Response(null, { status: 200, headers: { etag: '"0x1"' } })
        const prefix = q.get('prefix') ?? ''
        const withVersions = (q.get('include') ?? '').split(',').includes('versions')
        const max = Math.min(pageSize, Number(q.get('maxresults') ?? 5000))
        const marker = q.get('marker') ?? ''
        const names = [...blobs.keys()].filter((n) => n.startsWith(prefix) && n >= marker).sort()
        const out: string[] = []
        let next = ''
        for (const name of names) {
          const e = blobs.get(name) as BlobEntry
          const rows = withVersions ? e.versions : e.versions.filter((v) => v.versionId === e.current)
          if (rows.length === 0) continue
          if (out.length >= max) {
            next = name
            break
          }
          for (const v of rows) {
            out.push(
              `<Blob><Name>${name}</Name>${withVersions && versioned ? `<VersionId>${v.versionId}</VersionId>${v.versionId === e.current ? '<IsCurrentVersion>true</IsCurrentVersion>' : ''}` : ''}<Properties><Content-Length>${v.bytes.byteLength}</Content-Length><Content-Type>${v.contentType}</Content-Type><Etag>${v.etag}</Etag><BlobType>BlockBlob</BlobType></Properties></Blob>`,
            )
          }
        }
        return xml(`<EnumerationResults ContainerName="${container}"><Prefix>${prefix}</Prefix><MaxResults>${max}</MaxResults><Blobs>${out.join('')}</Blobs><NextMarker>${next}</NextMarker></EnumerationResults>`)
      }

      // A blob.
      const name = parts.slice(2).join('/')
      const entry = blobs.get(name)
      const versionId = q.get('versionid')
      const comp = q.get('comp')
      if (sas) {
        const need = req.method === 'GET' || req.method === 'HEAD' ? 'r' : req.method === 'PUT' && !comp ? (entry?.current ? 'w' : 'c') : null
        if (!need) return error(403, 'AuthorizationPermissionMismatch')
        const refusal = sasRefusal(url, container, name, need)
        if (refusal) return refusal
      }

      if (req.method === 'PUT' && comp === 'block') {
        const id = q.get('blockid') ?? ''
        if (Buffer.from(id, 'base64').length > 64 || id === '') return error(400, 'InvalidQueryParameterValue')
        const e: BlobEntry = entry ?? { versions: [], current: null, blocks: new Map() }
        e.blocks.set(id, new Uint8Array(await req.arrayBuffer()))
        blobs.set(name, e)
        return new Response(null, { status: 201 })
      }
      if (req.method === 'PUT' && comp === 'blocklist') {
        const body = await req.text()
        const ids = [...body.matchAll(/<(Latest|Uncommitted)>([^<]*)<\/\1>/g)].map((m) => m[2] as string)
        if (!entry || ids.some((id) => !entry.blocks.has(id))) return error(400, 'InvalidBlockList')
        const chunks = ids.map((id) => entry.blocks.get(id) as Uint8Array)
        const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0))
        let at = 0
        for (const c of chunks) {
          bytes.set(c, at)
          at += c.byteLength
        }
        return write(container, name, bytes, req.headers.get('x-ms-blob-content-type') ?? 'application/octet-stream')
      }
      if (req.method === 'GET' && comp === 'blocklist') {
        if (!entry) return error(404, 'BlobNotFound')
        const blocks = [...entry.blocks].map(([id, b]) => `<Block><Name>${id}</Name><Size>${b.byteLength}</Size></Block>`).join('')
        return xml(`<BlockList><CommittedBlocks/><UncommittedBlocks>${blocks}</UncommittedBlocks></BlockList>`)
      }
      if (req.method === 'PUT' && !comp) {
        if (req.headers.get('x-ms-blob-type') !== 'BlockBlob') return error(400, 'MissingRequiredHeader')
        return write(container, name, new Uint8Array(await req.arrayBuffer()), req.headers.get('x-ms-blob-content-type') ?? req.headers.get('content-type') ?? 'application/octet-stream')
      }
      if (req.method === 'DELETE') {
        if (!entry) return error(404, 'BlobNotFound')
        if (versionId) {
          // Azure refuses the current version by its id: the blob is deleted first, then its versions.
          if (entry.current === versionId) return error(403, 'OperationNotAllowedOnRootBlob')
          const before = entry.versions.length
          entry.versions = entry.versions.filter((v) => v.versionId !== versionId)
          if (entry.versions.length === before) return error(404, 'BlobNotFound')
        } else {
          // A blob of uncommitted blocks only goes with its blocks (as Azurite does).
          if (!entry.current && entry.blocks.size === 0) return error(404, 'BlobNotFound')
          // With versions the current one stays as a previous version; without, the blob is gone.
          if (!versioned) entry.versions = []
          entry.current = null
          entry.blocks = new Map()
        }
        if (entry.versions.length === 0 && entry.blocks.size === 0) blobs.delete(name)
        return new Response(null, { status: 202 })
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        const v = entry?.versions.find((x) => x.versionId === (versionId ?? entry.current))
        if (!v) return error(404, 'BlobNotFound')
        const ifMatch = req.headers.get('if-match')
        if (ifMatch && ifMatch !== v.etag) return error(412, 'ConditionNotMet')
        const headers: Record<string, string> = { ...versionHeaders(container, v), 'accept-ranges': 'bytes' }
        if (sas && q.get('rscd')) headers['content-disposition'] = q.get('rscd') as string
        if (sas && q.get('rsct')) headers['content-type'] = q.get('rsct') as string
        const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.get('x-ms-range') ?? req.headers.get('range') ?? '')
        if (!range) return new Response(req.method === 'HEAD' ? null : v.bytes, { status: 200, headers: { ...headers, 'content-length': String(v.bytes.byteLength) } })
        const first = Number(range[1])
        const last = Math.min(Number(range[2]), v.bytes.byteLength - 1)
        if (first >= v.bytes.byteLength) return new Response(null, { status: 416, headers: { 'x-ms-error-code': 'InvalidRange', 'content-range': `bytes */${v.bytes.byteLength}` } })
        return new Response(v.bytes.slice(first, last + 1), { status: 206, headers: { ...headers, 'content-range': `bytes ${first}-${last}/${v.bytes.byteLength}` } })
      }
      return error(400, 'UnsupportedHttpVerb')
    },
  })
  state.origin = `http://127.0.0.1:${server.port}`
  state.endpoint = `${state.origin}/${account}`
  return state
}

/** The Resource Manager settings of a storage account, as `storage.ts check` reads them. */
export interface ArmSettings {
  account: { allowBlobPublicAccess?: boolean | null; allowSharedKeyAccess?: boolean | null; encryption?: { keySource: string; keyvaultproperties?: { keyvaulturi: string; keyname: string } } }
  service: {
    isVersioningEnabled?: boolean
    deleteRetentionPolicy?: { enabled: boolean; days?: number }
    cors?: { corsRules: Array<{ allowedOrigins: string[]; allowedMethods: string[]; allowedHeaders: string[]; exposedHeaders?: string[]; maxAgeInSeconds?: number }> }
  }
  /** null: the account has no lifecycle policy (404). */
  policy: { rules: Array<Record<string, unknown>> } | null
  /** Container name → its public access (`None` …). */
  containers: Map<string, string>
}

export interface ArmStandIn {
  origin: string
  resourceId: string
  settings: ArmSettings
  /** Paths read, with the api-version they asked for. */
  log: string[]
  stop(): void
}

/** Settings that pass every row of `checkAzureBuckets` for `objects` and `exports` from `origin`. */
export function goodArmSettings(containers: { objects: string; exports: string }, origin: string): ArmSettings {
  return {
    account: { allowBlobPublicAccess: false, allowSharedKeyAccess: false, encryption: { keySource: 'Microsoft.Keyvault', keyvaultproperties: { keyvaulturi: 'https://nexgile-prod-kv.vault.azure.net/', keyname: 'storage-cmk' } } },
    service: {
      isVersioningEnabled: true,
      deleteRetentionPolicy: { enabled: false },
      cors: { corsRules: [{ allowedOrigins: [origin], allowedMethods: ['PUT', 'GET'], allowedHeaders: ['content-type', 'x-ms-blob-type'], exposedHeaders: ['etag'], maxAgeInSeconds: 3600 }] },
    },
    policy: {
      rules: [
        { enabled: true, name: 'upload-records', type: 'Lifecycle', definition: { filters: { blobTypes: ['blockBlob'], prefixMatch: [`${containers.objects}/.uploads/`, `${containers.exports}/.uploads/`] }, actions: { baseBlob: { delete: { daysAfterModificationGreaterThan: 1 } } } } },
        { enabled: true, name: 'objects-versions', type: 'Lifecycle', definition: { filters: { blobTypes: ['blockBlob'], prefixMatch: [`${containers.objects}/`] }, actions: { version: { delete: { daysAfterCreationGreaterThan: 35 } } } } },
        {
          enabled: true,
          name: 'exports',
          type: 'Lifecycle',
          definition: { filters: { blobTypes: ['blockBlob'], prefixMatch: [`${containers.exports}/`] }, actions: { baseBlob: { delete: { daysAfterCreationGreaterThan: 8 } }, version: { delete: { daysAfterCreationGreaterThan: 1 } } } },
        },
      ],
    },
    containers: new Map([
      [containers.objects, 'None'],
      [containers.exports, 'None'],
    ]),
  }
}

/** Azure Resource Manager's reads of one storage account; tokens from `entra` with Resource Manager's audience. */
export function startArmStandIn(entra: EntraStandIn, opts: { account: string; settings: ArmSettings }): ArmStandIn {
  const resourceId = `/subscriptions/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/resourceGroups/nexgile-standin/providers/Microsoft.Storage/storageAccounts/${opts.account}`
  const state: ArmStandIn = { origin: '', resourceId, settings: opts.settings, log: [], stop: () => server.stop(true) }
  const notFound = (code: string) => Response.json({ error: { code, message: 'stand-in' } }, { status: 404 })
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const url = new URL(req.url)
      state.log.push(`${url.pathname}?api-version=${url.searchParams.get('api-version')}`)
      const bearer = req.headers.get('authorization')?.replace(/^Bearer /, '')
      if (!bearer || entra.tokens.get(bearer) !== 'https://management.azure.com/') return Response.json({ error: { code: 'InvalidAuthenticationToken' } }, { status: 401 })
      if (!url.searchParams.get('api-version')) return Response.json({ error: { code: 'MissingApiVersionParameter' } }, { status: 400 })
      const s = state.settings
      const path = url.pathname
      if (path === resourceId) return Response.json({ id: resourceId, name: opts.account, kind: 'StorageV2', properties: s.account })
      if (path === `${resourceId}/blobServices/default`) return Response.json({ id: `${resourceId}/blobServices/default`, name: 'default', properties: s.service })
      if (path === `${resourceId}/managementPolicies/default`) return s.policy ? Response.json({ id: `${resourceId}/managementPolicies/default`, name: 'DefaultManagementPolicy', properties: { policy: s.policy } }) : notFound('ManagementPolicyNotFound')
      const c = new RegExp(`^${resourceId.replace(/[.()]/g, '\\$&')}/blobServices/default/containers/([^/]+)$`).exec(path)
      if (c) {
        const access = s.containers.get(decodeURIComponent(c[1] as string))
        return access === undefined ? notFound('ContainerNotFound') : Response.json({ name: decodeURIComponent(c[1] as string), properties: { publicAccess: access } })
      }
      return notFound('ResourceNotFound')
    },
  })
  state.origin = `http://127.0.0.1:${server.port}`
  return state
}
