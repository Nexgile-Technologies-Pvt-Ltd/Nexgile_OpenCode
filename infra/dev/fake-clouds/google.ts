/**
 * Made-up Google Cloud (MCH-13): the exchange of somebody else's token, the token of a service account, and a bucket; and keys (CTL-9).
 *
 *   https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-other-providers
 *   https://docs.cloud.google.com/iam/docs/reference/sts/rest/v1/TopLevel/token
 *   https://docs.cloud.google.com/iam/docs/reference/credentials/rest/v1/projects.serviceAccounts/generateAccessToken
 *   https://docs.cloud.google.com/iam/docs/workload-identity-federation#mapping (the subject has at most 127 bytes)
 *   https://docs.cloud.google.com/storage/docs/json_api/v1/objects/insert
 *   https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys/encrypt and …/decrypt
 *   https://docs.cloud.google.com/kms/docs/data-integrity-guidelines (the checksums)
 */
import { type CloudAnswer, type CloudCall, type Files, formOf, type Issuers, jsonOf, random, TokenRefused } from './core.ts'
import { type Keys, keysNamed } from './keys.ts'

export interface GoogleProject {
  number: string
  pools: Array<{
    pool: string
    provider: string
    issuer: string
    /** Left out: the full name of the provider, with `https:` in front and without. */
    audiences?: string[]
    /** `google.subject` and `attribute.<name>`: a claim, `assertion.<name>`. */
    mapping: Record<string, string>
    /** Such as `assertion.a == "b" && "c" in assertion.d`; `holds` below says how much of the language it knows. */
    condition?: string
  }>
  /** Which principals get a token of the service account (`roles/iam.workloadIdentityUser`). */
  accounts: Array<{ email: string; users: string[] }>
  /** Who may read and write files: principals, and `serviceAccount:<email>`. */
  buckets: Array<{ name: string; members: string[] }>
  /** Who may encrypt and decrypt with a key (`roles/cloudkms.cryptoKeyEncrypterDecrypter`); `name`: `projects/…/locations/…/keyRings/…/cryptoKeys/…`. */
  keys?: Array<{ name: string; members: string[] }>
}

const EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'
const ACCESS = 'urn:ietf:params:oauth:token-type:access_token'
const json = (status: number, body: object): CloudAnswer => ({ status, body })
const oauth = (error: string, said: string, status = 400) => json(status, { error, error_description: said })
const api = (status: number, name: string, message: string) => json(status, { error: { code: status, message, status: name } })

export class FakeGoogle {
  private readonly tokens = new Map<string, { principals: string[]; until: number }>()
  readonly files: Files = new Map()
  readonly keys: Keys
  constructor(readonly project: GoogleProject, private readonly issuers: Issuers) {
    this.keys = keysNamed((project.keys ?? []).map(({ name }) => name), 'aes')
  }

  handles = (host: string): boolean => ['sts.googleapis.com', 'iamcredentials.googleapis.com', 'storage.googleapis.com', 'cloudkms.googleapis.com'].includes(host)

  isFor = (call: CloudCall): boolean => this.whose(call) !== null || (call.host === 'sts.googleapis.com' && decodeURIComponent(new TextDecoder().decode(call.body)).includes(`//iam.googleapis.com/projects/${this.project.number}/`))

  async handle(call: CloudCall): Promise<CloudAnswer> {
    if (call.host === 'sts.googleapis.com') return call.method === 'POST' && call.path === '/v1/token' ? this.exchange(call) : api(404, 'NOT_FOUND', 'Method not found.')
    const who = this.whose(call)
    if (!who) return api(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.')
    if (call.host === 'cloudkms.googleapis.com') return this.kms(call, who)
    return call.host === 'storage.googleapis.com' ? this.storage(call, who) : this.account(call, who)
  }

  private whose(call: CloudCall): string[] | null {
    const token = this.tokens.get(/^Bearer (.+)$/.exec(call.headers.authorization ?? '')?.[1] ?? '')
    return token && token.until > call.now ? token.principals : null
  }

  private async exchange(call: CloudCall): Promise<CloudAnswer> {
    const isForm = (call.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded')
    const raw = isForm ? formOf(call) : jsonOf(call)
    // the form has the names of RFC 8693, JSON those of the API
    const of = (name: string): string => String(raw[isForm ? name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) : name] ?? '')
    if (of('grantType') !== EXCHANGE) return oauth('unsupported_grant_type', 'Invalid grant_type')
    if (of('requestedTokenType') !== ACCESS) return oauth('invalid_request', 'Invalid requested_token_type')
    if (!['urn:ietf:params:oauth:token-type:jwt', 'urn:ietf:params:oauth:token-type:id_token'].includes(of('subjectTokenType'))) return oauth('invalid_request', 'Invalid subject_token_type')
    const said = /^\/\/iam\.googleapis\.com\/projects\/(\d+)\/locations\/global\/workloadIdentityPools\/([a-z0-9-]+)\/providers\/([a-z0-9-]+)$/.exec(of('audience'))
    const provider = said && said[1] === this.project.number ? this.project.pools.find((one) => one.pool === said[2] && one.provider === said[3]) : undefined
    if (!provider) return oauth('invalid_target', 'The target service indicated by the "audience" parameters is invalid. This might either be because the pool or provider is disabled or deleted or because it doesn\'t exist.')
    let claims: Record<string, any>
    try {
      const audiences = provider.audiences ?? [`https:${of('audience')}`, of('audience')]
      claims = await this.issuers.believe(of('subjectToken'), (issuer) => (issuer === provider.issuer ? { issuer, audiences } : null), call.now)
    } catch (error) {
      if (!(error instanceof TokenRefused)) throw error
      const words: Partial<Record<TokenRefused['fault'], string>> = {
        issuer: `The issuer in ID Token ${String(error.claims.iss)} does not match the expected ones: ${provider.issuer}.`,
        audience: `The audience in ID Token [${String(error.claims.aud)}] does not match the expected audience.`,
        expired: `ID Token issued at ${String(error.claims.iat)} is stale to sign-in.`,
        long: 'The ID Token has a lifetime of more than 24 hours.',
        keys: 'Error connecting to the given credential\'s issuer.',
      }
      return oauth('invalid_grant', words[error.fault] ?? 'Error verifying the signature of the given ID Token: ' + error.message)
    }
    const attributes = Object.fromEntries(Object.entries(provider.mapping).map(([to, from]) => [to, claims[from.replace(/^assertion\./, '')] as unknown]))
    const subject = attributes['google.subject']
    if (typeof subject !== 'string' || subject === '') return oauth('invalid_grant', 'The mapped attribute google.subject must be a string that is not empty.')
    if (new TextEncoder().encode(subject).length > 127) return oauth('invalid_grant', 'The size of mapped attribute google.subject exceeds the 127 bytes limit. Either modify your attribute mapping or the incoming assertion to produce a mapped attribute that is less than 127 bytes.')
    if (provider.condition && !holds(provider.condition, claims)) return oauth('unauthorized_client', 'The given credential is rejected by the attribute condition.')
    const pool = `iam.googleapis.com/projects/${this.project.number}/locations/global/workloadIdentityPools/${provider.pool}`
    const principals = [`principal://${pool}/subject/${subject}`, `principalSet://${pool}/*`, ...Object.entries(attributes).flatMap(([name, value]) => (name.startsWith('attribute.') && value !== undefined ? [`principalSet://${pool}/${name}/${String(value)}`] : []))]
    return json(200, { access_token: this.give(principals, call.now, 3600), issued_token_type: ACCESS, token_type: 'Bearer', expires_in: 3600 })
  }

  private give(principals: string[], now: number, seconds: number): string {
    const token = `ya29.${random(60)}`
    this.tokens.set(token, { principals, until: now + seconds * 1000 })
    return token
  }

  private account(call: CloudCall, who: string[]): CloudAnswer {
    const email = /^\/v1\/projects\/-\/serviceAccounts\/([^/:]+):generateAccessToken$/.exec(decodeURIComponent(call.path))?.[1]
    if (call.method !== 'POST' || !email) return api(404, 'NOT_FOUND', 'Method not found.')
    if (!this.project.accounts.find((one) => one.email === email)?.users.some((user) => who.includes(user))) return api(403, 'PERMISSION_DENIED', "Permission 'iam.serviceAccounts.getAccessToken' denied on resource (or it may not exist).")
    const { scope, lifetime = '3600s' } = jsonOf(call)
    const seconds = Number(/^(\d+)s$/.exec(String(lifetime))?.[1] ?? NaN)
    if (!Array.isArray(scope) || scope.length === 0 || !(seconds > 0 && seconds <= 3600)) return api(400, 'INVALID_ARGUMENT', 'Request contains an invalid argument.')
    return json(200, { accessToken: this.give([`serviceAccount:${email}`], call.now, seconds), expireTime: new Date(call.now + seconds * 1000).toISOString().replace(/\.\d+/, '') })
  }

  private async kms(call: CloudCall, who: string[]): Promise<CloudAnswer> {
    const [, name = '', verb] = /^\/v1\/(projects\/[^:]+\/cryptoKeys\/[^:/]+):(encrypt|decrypt)$/.exec(decodeURIComponent(call.path)) ?? []
    if (call.method !== 'POST' || !verb) return api(404, 'NOT_FOUND', 'Method not found.')
    const use = verb === 'encrypt' ? 'wrap' : 'unwrap'
    const key = this.keys.get(name)
    const body = jsonOf(call)
    const beside = String(body.additionalAuthenticatedData ?? '')
    const no = (status: number, code: string, message: string) => {
      key?.write(use, who[0]!, Buffer.from(beside, 'base64').toString(), code, call.now)
      return api(status, code, message)
    }
    const permission = `cloudkms.cryptoKeyVersions.useTo${use === 'wrap' ? 'Encrypt' : 'Decrypt'}`
    if (!this.project.keys?.find((one) => one.name === name)?.members.some((member) => who.includes(member))) return no(403, 'PERMISSION_DENIED', `Permission '${permission}' denied on resource '${name}' (or it may not exist).`)
    if (!key || key.standing === 'gone') return no(404, 'NOT_FOUND', `CryptoKey ${name} not found.`)
    const failing = await key.trouble()
    if (failing) return no(failing, failing === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', failing === 429 ? "Quota exceeded for quota metric 'Cryptographic requests'" : 'The service is currently unavailable.')
    for (const [field, value] of [['additionalAuthenticatedData', beside], ['plaintext', body.plaintext], ['ciphertext', body.ciphertext]] as const) {
      const sum = body[`${field}Crc32c`]
      if (sum !== undefined && Number(sum) !== crc32c(Buffer.from(String(value ?? ''), 'base64'))) return no(400, 'INVALID_ARGUMENT', `The checksum in field ${field}_crc32c did not match the data in field ${field}.`)
    }
    const isOff = (version: { id: string; isOn: boolean }) => (key.standing !== 'on' || !version.isOn ? no(400, 'FAILED_PRECONDITION', `${name}/cryptoKeyVersions/${version.id} is not enabled, current state is: ${key.standing === 'leaving' ? 'DESTROY_SCHEDULED' : 'DISABLED'}.`) : null)
    if (use === 'wrap') {
      const off = isOff(key.now)
      if (off) return off
      const closed = key.close(Buffer.from(String(body.plaintext ?? ''), 'base64'), beside)
      key.write(use, who[0]!, Buffer.from(beside, 'base64').toString(), null, call.now)
      return json(200, { name: `${name}/cryptoKeyVersions/${key.now.id}`, ciphertext: Buffer.from(closed).toString('base64'), ciphertextCrc32c: String(crc32c(closed)), verifiedPlaintextCrc32c: body.plaintextCrc32c !== undefined, verifiedAdditionalAuthenticatedDataCrc32c: body.additionalAuthenticatedDataCrc32c !== undefined, protectionLevel: 'SOFTWARE' })
    }
    const opened = key.open(Buffer.from(String(body.ciphertext ?? ''), 'base64'), beside)
    const off = isOff(opened?.version ?? key.now)
    if (off) return off
    if (!opened) return no(400, 'INVALID_ARGUMENT', 'Decryption failed: verify that \'name\' refers to the correct CryptoKey.')
    key.write(use, who[0]!, Buffer.from(beside, 'base64').toString(), null, call.now)
    return json(200, { plaintext: Buffer.from(opened.plain).toString('base64'), plaintextCrc32c: String(crc32c(opened.plain)), usedPrimary: opened.version === key.now, protectionLevel: 'SOFTWARE' })
  }

  private storage(call: CloudCall, who: string[]): CloudAnswer {
    const [, upload, name, rest = ''] = /^(\/upload)?\/(?:storage\/v1|download\/storage\/v1)\/b\/([^/]+)\/o(?:\/(.+))?$/.exec(call.path) ?? []
    const bucket = this.project.buckets.find((one) => one.name === name)
    if (!name || !bucket) return api(404, 'NOT_FOUND', 'The specified bucket does not exist.')
    if (!bucket.members.some((member) => who.includes(member))) return api(403, 'PERMISSION_DENIED', `Permission 'storage.objects.${call.method === 'GET' ? 'get' : 'create'}' denied on resource (or it may not exist).`)
    const file = (key: string) => ({ kind: 'storage#object', name: key, bucket: name, size: String(this.files.get(`${name}/${key}`)?.length ?? 0) })
    if (call.method === 'POST' && upload) {
      if (call.query.get('uploadType') === 'media') {
        this.files.set(`${name}/${call.query.get('name') ?? ''}`, call.body)
        return json(200, file(call.query.get('name') ?? ''))
      }
      const [key, body] = multipart(call)
      this.files.set(`${name}/${key}`, body)
      return json(200, file(key))
    }
    if (call.method !== 'GET') return api(405, 'UNIMPLEMENTED', 'The made-up storage does not do that.')
    if (rest === '') return json(200, { kind: 'storage#objects', items: [...this.files.keys()].filter((key) => key.startsWith(`${name}/`)).map((key) => file(key.slice(name.length + 1))) })
    const key = decodeURIComponent(rest)
    const body = this.files.get(`${name}/${key}`)
    if (!body) return api(404, 'NOT_FOUND', `No such object: ${name}/${key}`)
    return call.query.get('alt') === 'media' ? { status: 200, body, headers: { 'content-type': 'application/octet-stream' } } : json(200, file(key))
  }
}

/** CRC-32 with Castagnoli's polynomial, which Google's services check a text with. */
function crc32c(data: Uint8Array): number {
  let sum = 0xffffffff
  for (const byte of data) {
    sum ^= byte
    for (let bit = 0; bit < 8; bit++) sum = sum & 1 ? (sum >>> 1) ^ 0x82f63b78 : sum >>> 1
  }
  return (sum ^ 0xffffffff) >>> 0
}

/** The name and the bytes of an upload in one piece with its description. */
function multipart(call: CloudCall): [string, Uint8Array] {
  const boundary = /boundary="?([^";]+)"?/.exec(call.headers['content-type'] ?? '')?.[1] ?? ''
  const whole = Buffer.from(call.body).toString('latin1')
  const [, about = '', data = ''] = whole.split(`--${boundary}`)
  const body = (part: string) => part.slice(part.search(/\r?\n\r?\n/)).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '')
  return [String((JSON.parse(Buffer.from(body(about), 'latin1').toString()) as { name?: string }).name ?? call.query.get('name') ?? ''), new Uint8Array(Buffer.from(body(data), 'latin1'))]
}

/**
 * A condition in the language of Google's conditions, as much of it as is needed here: `&&`, `||`, `!`, brackets, `==`, `!=`, `in`, `has(…)` and `startsWith`,
 * with claims (`assertion.a`) and texts. A claim that is not there is an error, which only the other side of `&&` or `||` can settle, and a condition that ends
 * with an error refuses the token: https://github.com/cel-expr/cel-spec/blob/master/doc/langdef.md#logical-operators
 */
export function holds(condition: string, claims: Record<string, any>): boolean {
  const FAULT = Symbol('error')
  const parts = condition.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|&&|\|\||==|!=|[!().[\],]|[A-Za-z_]\w*|\S/g) ?? []
  let at = 0
  const strange = () => new Error(`the made-up Google does not know the condition ${condition} at ${parts[at] ?? 'its end'}`)
  const take = (what: string): boolean => parts[at] === what && ++at > 0
  const need = (what: string): void => {
    if (!take(what)) throw strange()
  }
  const isText = (part: string | undefined): part is string => part !== undefined && /^["']/.test(part)
  const text = (): string => {
    const part = parts[at++]
    if (!isText(part)) throw strange()
    return part.slice(1, -1).replace(/\\(.)/g, '$1')
  }
  const claim = (): string => {
    need('assertion')
    need('.')
    return parts[at++]!
  }
  const either = (one: unknown, other: unknown, settles: boolean): unknown => (one === settles || other === settles ? settles : typeof one === 'boolean' && typeof other === 'boolean' ? !settles : FAULT)
  const any = (): unknown => {
    let value = all()
    while (take('||')) value = either(value, all(), true)
    return value
  }
  const all = (): unknown => {
    let value = compared()
    while (take('&&')) value = either(value, compared(), false)
    return value
  }
  const compared = (): unknown => {
    const one = single()
    for (const how of ['==', '!=', 'in']) {
      if (!take(how)) continue
      const other = single()
      if (one === FAULT || other === FAULT) return FAULT
      if (how === 'in') return Array.isArray(other) ? other.includes(one) : FAULT
      return typeof one !== typeof other ? FAULT : (one === other) === (how === '==')
    }
    return one
  }
  const single = (): unknown => {
    if (take('!')) {
      const value = single()
      return typeof value === 'boolean' ? !value : FAULT
    }
    if (take('(')) {
      const value = any()
      need(')')
      return value
    }
    if (take('has')) {
      need('(')
      const name = claim()
      need(')')
      return claims[name] !== undefined
    }
    if (isText(parts[at])) return text()
    const name = claim()
    const value = claims[name] === undefined ? FAULT : (claims[name] as unknown)
    if (!take('.')) return value
    need('startsWith')
    need('(')
    const start = text()
    need(')')
    return typeof value === 'string' ? value.startsWith(start) : FAULT
  }
  const value = any()
  if (at < parts.length) throw strange()
  return value === true
}
