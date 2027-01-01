/**
 * Made-up Amazon (MCH-13): the sign-in with somebody else's token, who one is, and a bucket; and keys (CTL-9).
 *
 *   https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRoleWithWebIdentity.html
 *   https://docs.aws.amazon.com/STS/latest/APIReference/API_GetCallerIdentity.html
 *   https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition_operators.html#Conditions_String
 *   https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html, read from the side that checks
 *   https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-streaming-trailers.html
 *   https://docs.aws.amazon.com/kms/latest/APIReference/API_Encrypt.html, API_Decrypt.html and API_DescribeKey.html
 *   https://docs.aws.amazon.com/kms/latest/developerguide/conditions-kms.html#conditions-kms-encryption-context
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { type CloudAnswer, type CloudCall, type Files, formOf, type Issuers, jsonOf, like, random, type TokenFault, TokenRefused } from './core.ts'
import { type FakeKey, type Keys, keysNamed } from './keys.ts'

export interface AwsAccount {
  account: string
  /** The identity providers of the account: `issuer` as it was typed, with `https://`. */
  providers: Array<{ issuer: string; audiences: string[] }>
  roles: Array<{
    name: string
    /** The trust policy, as the console holds it. */
    trust: { Statement: Array<{ Effect: string; Principal: { Federated: string }; Action: string; Condition?: Record<string, Record<string, string | string[]>> }> }
    /** `s3:PutObject` on `arn:aws:s3:::bucket/*`; `kms:Encrypt` on the name of a key, `context`: only with this beside it (`kms:EncryptionContext:<name>`, `StringLike`). */
    allow: Array<{ action: string; resource: string; context?: Record<string, string> }>
    mostSeconds?: number
  }>
  buckets: string[]
  /** The names of the keys, `arn:aws:kms:<region>:<account>:key/<id>`. Each says that the account's own policies decide who uses it. */
  keys?: string[]
}

interface Session {
  key: string
  secret: string
  token: string
  role: AwsAccount['roles'][number]
  name: string
  until: number
}

const xml = (status: number, body: string, headers: Record<string, string> = {}): CloudAnswer => ({ status, body, headers: { 'content-type': 'text/xml', ...headers } })
const esc = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const stsError = (status: number, code: string, message: string): CloudAnswer =>
  xml(status, `<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><Error><Type>Sender</Type><Code>${code}</Code><Message>${esc(message)}</Message></Error><RequestId>${crypto.randomUUID()}</RequestId></ErrorResponse>`)
const s3Error = (status: number, code: string, message: string): CloudAnswer => xml(status, `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${esc(message)}</Message></Error>`)

const hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string): Buffer => createHmac('sha256', key).update(data).digest()
const encode = (value: string): string => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

export class FakeAws {
  private readonly sessions: Session[] = []
  readonly files: Files = new Map()
  readonly keys: Keys
  /** The calls that a policy of a role let through or not, for tests. */
  constructor(readonly account: AwsAccount, private readonly issuers: Issuers) {
    this.keys = keysNamed(account.keys ?? [], 'aes')
  }

  handles(host: string): 'sts' | 's3' | 'kms' | null {
    if (/^kms\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) return 'kms'
    if (/^sts(\.[a-z0-9-]+)?\.amazonaws\.com$/.test(host)) return 'sts'
    if (/^([a-z0-9.-]+\.)?s3[.-]?([a-z0-9-]+)?\.amazonaws\.com$/.test(host)) return 's3'
    return null
  }

  /** Of all accounts, the one of the role that is asked for, or whose key signed the call. */
  isFor = (call: CloudCall): boolean =>
    (this.handles(call.host) === 'sts' && formOf(call).RoleArn?.split(':')[4] === this.account.account) || this.sessions.some(({ key }) => call.headers.authorization?.includes(`Credential=${key}/`))

  async handle(call: CloudCall): Promise<CloudAnswer> {
    if (this.handles(call.host) === 's3') return this.s3(call)
    if (this.handles(call.host) === 'kms') return this.kms(call)
    const form = call.method === 'POST' ? formOf(call) : Object.fromEntries(call.query)
    if (form.Version !== '2011-06-15') return stsError(400, 'InvalidAction', `Could not find operation ${form.Action} for version ${form.Version}`)
    if (form.Action === 'AssumeRoleWithWebIdentity') return this.assume(call, form)
    if (form.Action !== 'GetCallerIdentity') return stsError(400, 'InvalidAction', `Could not find operation ${form.Action} for version ${form.Version}`)
    const who = this.signedBy(call, 'sts')
    if ('status' in who) return stsError(who.status, who.code, who.message)
    const arn = `arn:aws:sts::${this.account.account}:assumed-role/${who.role.name}/${who.name}`
    return xml(200, `<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><GetCallerIdentityResult><Arn>${arn}</Arn><UserId>AROAEXAMPLE:${who.name}</UserId><Account>${this.account.account}</Account></GetCallerIdentityResult><ResponseMetadata><RequestId>${crypto.randomUUID()}</RequestId></ResponseMetadata></GetCallerIdentityResponse>`)
  }

  private async assume(call: CloudCall, form: Record<string, string>): Promise<CloudAnswer> {
    const invalid = (what: string) => stsError(400, 'ValidationError', `1 validation error detected: Value at '${what}' failed to satisfy constraint`)
    const { RoleArn = '', RoleSessionName = '', WebIdentityToken = '', DurationSeconds = '3600' } = form
    if (RoleArn.length < 20 || RoleArn.length > 2048) return invalid('roleArn')
    if (!/^[\w+=,.@-]{2,64}$/.test(RoleSessionName)) return invalid('roleSessionName')
    if (WebIdentityToken.length < 4 || WebIdentityToken.length > 20_000) return invalid('webIdentityToken')
    const seconds = Number(DurationSeconds)
    if (!Number.isInteger(seconds) || seconds < 900 || seconds > 43_200) return invalid('durationSeconds')
    let claims: Record<string, any>
    try {
      claims = await this.issuers.believe(WebIdentityToken, (issuer) => this.account.providers.find((one) => one.issuer === issuer) ?? null, call.now)
    } catch (error) {
      if (!(error instanceof TokenRefused)) throw error
      const said: Partial<Record<TokenFault, [string, string]>> = {
        issuer: ['InvalidIdentityToken', `No OpenIDConnect provider found in your account for ${String(error.claims.iss)}`],
        audience: ['InvalidIdentityToken', 'Incorrect token audience'],
        expired: ['ExpiredTokenException', `Token expired: current date/time ${Math.floor(call.now / 1000)} must be before the expiration date/time ${String(error.claims.exp)}`],
        keys: ['IDPCommunicationError', "Couldn't retrieve verification key from your identity provider"],
        key: ['InvalidIdentityToken', "Couldn't retrieve verification key from your identity provider,  please reference AssumeRoleWithWebIdentity documentation for requirements"],
      }
      return stsError(400, ...(said[error.fault] ?? ['InvalidIdentityToken', 'The ID Token provided is not a valid JWT. (You may see this error if you sent an Access Token)']))
    }
    const role = this.account.roles.find((one) => `arn:aws:iam::${this.account.account}:role/${one.name}` === RoleArn)
    // a role that is not there and one that does not trust the token look the same from outside
    if (!role || !this.trusts(role, claims)) return stsError(403, 'AccessDenied', 'Not authorized to perform sts:AssumeRoleWithWebIdentity')
    if (seconds > (role.mostSeconds ?? 3600)) return stsError(400, 'ValidationError', 'The requested DurationSeconds exceeds the MaxSessionDuration set for this role.')
    const made: Session = { key: `ASIA${random(16)}`, secret: random(40), token: random(200), role, name: RoleSessionName, until: call.now + seconds * 1000 }
    this.sessions.push(made)
    return xml(
      200,
      `<AssumeRoleWithWebIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleWithWebIdentityResult><Audience>${esc(claims.aud)}</Audience><AssumedRoleUser><AssumedRoleId>AROAEXAMPLE:${RoleSessionName}</AssumedRoleId><Arn>arn:aws:sts::${this.account.account}:assumed-role/${role.name}/${RoleSessionName}</Arn></AssumedRoleUser><Provider>${esc(claims.iss)}</Provider><Credentials><AccessKeyId>${made.key}</AccessKeyId><SecretAccessKey>${made.secret}</SecretAccessKey><SessionToken>${made.token}</SessionToken><Expiration>${new Date(made.until).toISOString().replace(/\.\d+Z/, 'Z')}</Expiration></Credentials><SubjectFromWebIdentityToken>${esc(claims.sub)}</SubjectFromWebIdentityToken></AssumeRoleWithWebIdentityResult><ResponseMetadata><RequestId>${crypto.randomUUID()}</RequestId></ResponseMetadata></AssumeRoleWithWebIdentityResponse>`,
    )
  }

  /** Only `<issuer>:aud` and `<issuer>:sub` can be used of a provider that is not one of the large ones; every other claim is unknown, and a condition with it fails. */
  private trusts(role: AwsAccount['roles'][number], claims: Record<string, any>): boolean {
    const provider = String(claims.iss).replace(/^https?:\/\//, '')
    const values: Record<string, string> = { [`${provider}:aud`]: claims.aud, [`${provider}:sub`]: claims.sub }
    return role.trust.Statement.some(({ Effect, Principal, Action, Condition = {} }) => {
      if (Effect !== 'Allow' || Action !== 'sts:AssumeRoleWithWebIdentity' || Principal.Federated !== `arn:aws:iam::${this.account.account}:oidc-provider/${provider}`) return false
      return Object.entries(Condition).every(([how, wanted]) =>
        Object.entries(wanted).every(([key, one]) => {
          const value = values[key]
          const list = Array.isArray(one) ? one : [one]
          if (value === undefined) return false
          if (how === 'StringEquals') return list.includes(value)
          if (how === 'StringLike') return list.some((pattern) => like(pattern, value))
          throw new Error(`the made-up Amazon does not know ${how}`)
        }),
      )
    })
  }

  private signedBy(call: CloudCall, service: 'sts' | 's3' | 'kms'): Session | { status: number; code: string; message: string } {
    const { headers } = call
    const no = (code: string, message: string, status = 403) => ({ status, code, message })
    const said = /^AWS4-HMAC-SHA256 Credential=(\w+)\/(\d{8})\/([a-z0-9-]+)\/([a-z0-9-]+)\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(headers.authorization ?? '')
    if (!said) return no('MissingAuthenticationToken', 'Request is missing Authentication Token')
    const [, id, day, region, forService, names, signature] = said as unknown as string[]
    const session = this.sessions.find(({ key }) => key === id)
    if (!session || headers['x-amz-security-token'] !== session.token) return no('InvalidClientTokenId', 'The security token included in the request is invalid')
    if (session.until <= call.now) return no('ExpiredToken', 'The security token included in the request is expired', service === 's3' ? 400 : 403)
    const time = headers['x-amz-date'] ?? ''
    const at = Date.parse(time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'))
    if (forService !== service || !time.startsWith(day!)) return no('SignatureDoesNotMatch', `Credential should be scoped to correct service: '${service}'.`)
    if (!(Math.abs(at - call.now) < 15 * 60_000)) return no('RequestTimeTooSkewed', 'The difference between the request time and the current time is too large.')
    const signed = names!.split(';')
    if (['host', 'x-amz-date', 'x-amz-security-token'].some((name) => !signed.includes(name))) return no('AccessDenied', 'There were headers present in the request which were not signed')
    const content = headers['x-amz-content-sha256'] ?? hex(call.body)
    if (/^[0-9a-f]{64}$/.test(content) && content !== hex(call.body)) return no('XAmzContentSHA256Mismatch', "The provided 'x-amz-content-sha256' header does not match what was computed.", 400)
    const query = [...call.query].map(([k, v]) => `${encode(k)}=${encode(v)}`).sort().join('&')
    // S3 takes the path as it came, every other service encodes it once more
    const path = service === 's3' ? call.signedPath : call.signedPath.split('/').map(encode).join('/')
    const canonical = [call.method, path, query, ...signed.map((name) => `${name}:${(headers[name] ?? '').trim().replace(/\s+/g, ' ')}`), '', names, content].join('\n')
    const own = hmac(hmac(hmac(hmac(`AWS4${session.secret}`, day!), region!), service), 'aws4_request')
    const wanted = createHmac('sha256', own).update(['AWS4-HMAC-SHA256', time, `${day}/${region}/${service}/aws4_request`, hex(canonical)].join('\n')).digest()
    if (!timingSafeEqual(wanted, Buffer.from(signature!, 'hex'))) return no('SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.')
    return session
  }

  /** The three calls of the key service that somebody else's program needs. The same answer, whether a key is not there or may not be used, as far as the real one gives it. */
  private async kms(call: CloudCall): Promise<CloudAnswer> {
    const use = { 'TrentService.Encrypt': 'wrap', 'TrentService.Decrypt': 'unwrap', 'TrentService.DescribeKey': 'describe' }[call.headers['x-amz-target'] ?? ''] as 'wrap' | 'unwrap' | 'describe' | undefined
    if (call.method !== 'POST' || !use) return kmsError(400, 'UnknownOperationException')
    const signed = this.signedBy(call, 'kms')
    if ('status' in signed) return kmsError(400, SIGNING[signed.code] ?? signed.code, signed.message)
    const body = jsonOf(call)
    const name = String(body.KeyId ?? '')
    const context = (body.EncryptionContext ?? {}) as Record<string, string>
    const action = { wrap: 'kms:Encrypt', unwrap: 'kms:Decrypt', describe: 'kms:DescribeKey' }[use]
    const who = `arn:aws:sts::${this.account.account}:assumed-role/${signed.role.name}/${signed.name}`
    const key: FakeKey | undefined = this.keys.get(name)
    const beside = JSON.stringify(Object.entries(context).sort(([a], [b]) => (a < b ? -1 : 1)))
    const no = (type: string, message?: string) => {
      key?.write(use, who, use === 'describe' ? null : beside, type, call.now)
      return kmsError(400, type, message)
    }
    if (key?.name.split(':')[3] !== undefined && key.name.split(':')[3] !== call.host.split('.')[1]) return no('NotFoundException', 'Invalid arn ' + call.host.split('.')[1])
    const may = signed.role.allow.some((one) => like(one.action, action) && like(one.resource, name) && Object.entries(one.context ?? {}).every(([at, wanted]) => context[at] !== undefined && like(wanted, context[at])))
    if (!may) return no('AccessDeniedException', `User: ${who} is not authorized to perform: ${action} on resource: ${name} because no identity-based policy allows the ${action} action`)
    if (!key || key.standing === 'gone') return no('NotFoundException', `Key '${name}' does not exist`)
    const failing = await key.trouble()
    if (failing) return failing === 429 ? no('ThrottlingException', 'Rate exceeded') : kmsError(failing, 'KMSInternalException', 'The service is not available')
    if (use === 'describe') return key.write(use, who, null, null, call.now), { status: 200, body: { KeyMetadata: { KeyId: name.split('/')[1], Arn: name, Enabled: key.standing === 'on', KeyState: { on: 'Enabled', off: 'Disabled', leaving: 'PendingDeletion' }[key.standing] } } }
    if (key.standing === 'off') return no('DisabledException', `${name} is disabled.`)
    if (key.standing === 'leaving') return no('KMSInvalidStateException', `${name} is pending deletion.`)
    const given = new Uint8Array(Buffer.from(String((use === 'wrap' ? body.Plaintext : body.CiphertextBlob) ?? ''), 'base64'))
    if (given.length === 0 || given.length > (use === 'wrap' ? 4_096 : 6_144)) return no('ValidationException', '1 validation error detected')
    const answer = use === 'wrap' ? key.close(given, beside) : key.open(given, beside)?.plain
    if (!answer) return no('InvalidCiphertextException')
    key.write(use, who, beside, null, call.now)
    return { status: 200, headers: { 'content-type': 'application/x-amz-json-1.1' }, body: { KeyId: name, EncryptionAlgorithm: 'SYMMETRIC_DEFAULT', [use === 'wrap' ? 'CiphertextBlob' : 'Plaintext']: Buffer.from(answer).toString('base64') } }
  }

  private s3(call: CloudCall): CloudAnswer {
    const who = this.signedBy(call, 's3')
    if ('status' in who) return s3Error(who.status, who.code, who.message)
    const own = /^([a-z0-9.-]+)\.s3[.-]/.exec(call.host)?.[1]
    const parts = decodeURIComponent(call.path).split('/').slice(1)
    const bucket = own ?? parts.shift() ?? ''
    const name = parts.join('/')
    const action = name === '' ? 's3:ListBucket' : call.method === 'PUT' ? 's3:PutObject' : call.method === 'GET' || call.method === 'HEAD' ? 's3:GetObject' : call.method === 'DELETE' ? 's3:DeleteObject' : `s3:${call.method}`
    const resource = `arn:aws:s3:::${bucket}${name === '' ? '' : `/${name}`}`
    if (!who.role.allow.some((one) => like(one.action, action) && like(one.resource, resource))) {
      return s3Error(403, 'AccessDenied', `User: arn:aws:sts::${this.account.account}:assumed-role/${who.role.name}/${who.name} is not authorized to perform: ${action} on resource: "${resource}" because no identity-based policy allows the ${action} action`)
    }
    if (!this.account.buckets.includes(bucket)) return s3Error(404, 'NoSuchBucket', 'The specified bucket does not exist')
    if (action === 's3:ListBucket') {
      const prefix = call.query.get('prefix') ?? ''
      const names = [...this.files.keys()].filter((key) => key.startsWith(`${bucket}/${prefix}`)).map((key) => key.slice(bucket.length + 1)).sort()
      return xml(200, `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${bucket}</Name><Prefix>${esc(prefix)}</Prefix><KeyCount>${names.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>false</IsTruncated>${names.map((one) => `<Contents><Key>${esc(one)}</Key><LastModified>2026-12-31T12:00:00.000Z</LastModified><Size>${this.files.get(`${bucket}/${one}`)!.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`).join('')}</ListBucketResult>`)
    }
    const key = `${bucket}/${name}`
    if (call.method === 'PUT') {
      const body = (call.headers['content-encoding'] ?? '').includes('aws-chunked') ? unchunked(call.body) : call.body
      this.files.set(key, body)
      return { status: 200, headers: { etag: `"${createHash('md5').update(body).digest('hex')}"` } }
    }
    if (call.method === 'DELETE') return this.files.delete(key), { status: 204 }
    const file = this.files.get(key)
    if (!file) return call.method === 'HEAD' ? { status: 404 } : s3Error(404, 'NoSuchKey', 'The specified key does not exist.')
    return { status: 200, body: file, headers: { 'content-type': 'binary/octet-stream', etag: `"${createHash('md5').update(file).digest('hex')}"`, 'last-modified': 'Thu, 31 Dec 2026 12:00:00 GMT', 'accept-ranges': 'bytes' } }
  }
}

const kmsError = (status: number, type: string, message?: string): CloudAnswer => ({ status, body: { __type: type, ...(message && { message }) }, headers: { 'content-type': 'application/x-amz-json-1.1' } })
/** What the service calls the faults of a signature. */
const SIGNING: Record<string, string> = { InvalidClientTokenId: 'UnrecognizedClientException', ExpiredToken: 'ExpiredTokenException', SignatureDoesNotMatch: 'InvalidSignatureException', MissingAuthenticationToken: 'MissingAuthenticationTokenException' }

/** `<hex size>[;…]\r\n<data>\r\n`, until a size of 0; what comes after it is the checksum. */
function unchunked(body: Uint8Array): Uint8Array {
  const from = Buffer.from(body)
  const out: Buffer[] = []
  for (let at = 0; ; ) {
    const end = from.indexOf('\r\n', at)
    const size = end < 0 ? 0 : parseInt(from.subarray(at, end).toString(), 16)
    if (!size) return new Uint8Array(Buffer.concat(out))
    out.push(from.subarray(end + 2, end + 2 + size))
    at = end + 2 + size + 2
  }
}
