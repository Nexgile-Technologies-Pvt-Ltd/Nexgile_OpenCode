/**
 * The ways to sign in at Yardly that need more than a word in a header (CNX-13, #2021): a certificate on the line, a token that the caller has
 * signed, the signature of AWS, a signature over what is sent, and a name with a password inside of a SOAP message. Real systems differ in what
 * they let pass, so this one lets nothing pass: a clock that is wrong by more than its margin, another audience, a number that was used before,
 * one letter of the body that is another one.
 *
 * Every check is written from the document of its way and shares no code with the product. A mistake that both sides make would not show.
 */
import { createHash, createHmac, createPublicKey, generateKeyPairSync, randomBytes, timingSafeEqual, verify, constants, type KeyObject, X509Certificate } from 'node:crypto'
import { createCertificateDer, derToPem, newRsaKeyPair } from '../certificates.ts'
import type { Answer, Call } from './core.ts'
import { childOf, inXml, type XmlNode } from './xml.ts'

export const YARDLY_SIGN_INS = {
  /** What stands in a signed token: who sent it, and for whom it is. */
  token: { issuer: 'nexgile-agents', audience: 'https://yardly.example' },
  /** OAuth: `client_id`, and the address of the service below the one of Yardly. */
  oauth: { clientId: 'nexgile-agents', tokenPath: '/oauth/token', account: 'dispatch@yardly.test' },
  aws: { service: 'execute-api', region: 'eu-central-1', accessKeyId: 'MADEUPYARDLYKEY00001', secretAccessKey: 'made-up/yardly+secret+of+an+access+key', role: 'arn:aws:iam::123456789012:role/yardly-agents', externalId: 'made-up-yardly-7', stsPath: '/sts' },
  /** `X-Yardly-Signature: sha256=<hex>` over `time.number.METHOD.path?query.body`. */
  signedBody: { keyId: 'partner-17', key: 'made-up-yardly-key-for-signatures' },
  soap: { user: 'dispatch-agent', password: 'made-up-yardly-password' },
} as const

/** A clock may be wrong by so much. */
const MARGIN_S = 60
/** What is signed holds no longer than this. */
const LONGEST_S = 600
const TOKEN_LIFE_S = 300

const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex')
const isSame = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

// ── Keys and certificates ───────────────────────────────────────────────────────────────────────────────────────────

const RSA_KEY_ID = 'yardly-rsa-1'
const EC_KEY_ID = 'yardly-ec-1'
const DAY = 86_400_000

export interface YardlyKeys {
  /** The authority of Yardly: whoever calls trusts it, and it has signed every client that Yardly knows. */
  ca: string
  server: { certificate: string; key: string }
  /** The client certificate, with its key beside it. */
  client: { certificate: string; key: string }
  /** The keys whose public halves Yardly knows. The one of RSA belongs to the client certificate. */
  signing: { rsa: { id: string; pem: string }; ec: { id: string; pem: string } }
}

let made: (YardlyKeys & { issue(name: string, dates: { from: Date; until: Date }): { certificate: string; key: string } }) | null = null
/** Made anew for each process and never stored: nothing in the repository opens anything. */
export function yardlyKeys(): NonNullable<typeof made> {
  if (made) return made
  const authority = newRsaKeyPair()
  const issuer = { commonName: 'Yardly, a made-up authority', organization: 'Yardly', publicKey: authority.publicKey }
  const pemOf = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }) as string
  const around = { from: new Date(Date.now() - DAY), until: new Date(Date.now() + 365 * DAY) }
  const certified = (commonName: string, usage: 'server' | 'client', { from, until } = around) => {
    const pair = newRsaKeyPair()
    const certificate = derToPem(createCertificateDer({ commonName, organization: 'Yardly', publicKey: pair.publicKey, signingKey: authority.privateKey, issuer, notBefore: from, notAfter: until, isCa: false, usage, ...(usage === 'server' && { dnsNames: ['localhost'], ipAddresses: ['127.0.0.1'] }) }))
    return { certificate, key: pemOf(pair.privateKey) }
  }
  const client = certified('nexgile-agents', 'client')
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  made = {
    ca: derToPem(createCertificateDer({ ...issuer, signingKey: authority.privateKey, notBefore: around.from, notAfter: around.until, isCa: true })),
    server: certified('localhost', 'server'),
    client,
    signing: { rsa: { id: RSA_KEY_ID, pem: client.key }, ec: { id: EC_KEY_ID, pem: pemOf(ec.privateKey) } },
    issue: (name, dates) => certified(name, 'client', dates),
  }
  return made
}

// ── The checks ──────────────────────────────────────────────────────────────────────────────────────────────────────

const NO_SUCH_KEY = 'nobody here knows its access key'
/** Why a call is not let in. */
class No extends Error {}
const no = (message: string): never => {
  throw new No(message)
}

const secondsOf = (now: Date): number => Math.floor(now.getTime() / 1000)

type Claims = Record<string, unknown>
function partsOf(token: string): { head: Claims; body: Claims; signed: string; signature: Buffer } {
  const parts = token.split('.')
  const [head, body, signature] = parts
  if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) return no('it is no signed token')
  try {
    const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Claims
    return { head: read(head!), body: read(body!), signed: `${head}.${body}`, signature: Buffer.from(signature!, 'base64url') }
  } catch {
    return no('it is no signed token')
  }
}

export interface YardlySignIns {
  /** Null when the call is let in. Undefined: it shows nothing of what stands here. */
  check(call: Call): Answer | null | undefined
  /** The answer for the sign-in of a message, or null: it is right. */
  checkMessage(security: XmlNode, now: Date): string | null
  /** The two services beside Yardly that give what it signs in with. */
  service(call: Call): Answer | null
  reset(): void
}

export function createYardlySignIns(): YardlySignIns {
  /** Each number and each signature that was used, for as long as somebody could send it again. */
  let used = new Map<string, number>()
  let tokens = new Map<string, { until: number; certificate: string | null }>()
  let roles = new Map<string, { secretAccessKey: string; token: string; until: number }>()

  const reset = (): void => {
    used = new Map()
    tokens = new Map()
    roles = new Map()
  }

  function once(what: string, number: string, now: Date): void {
    const at = secondsOf(now)
    for (const [key, until] of used) if (until < at) used.delete(key)
    const key = `${what} ${number}`
    if (used.has(key)) no('its number was used before')
    used.set(key, at + LONGEST_S + 2 * MARGIN_S)
  }

  const nearNow = (seconds: number, now: Date): boolean => Math.abs(seconds - secondsOf(now)) <= MARGIN_S

  /** RFC 7515 and 7519: the signature first, and then each word that has to stand in it. */
  function claimsOf(token: string, wanted: { audience: string }, now: Date): Claims {
    const { head, body, signed, signature } = partsOf(token)
    const { signing, client } = yardlyKeys()
    const certificate = new X509Certificate(client.certificate)
    const isOfRsa =
      head.kid === signing.rsa.id ||
      (head.kid === undefined && (head['x5t#S256'] === createHash('sha256').update(certificate.raw).digest('base64url') || head.x5t === createHash('sha1').update(certificate.raw).digest('base64url') || (Array.isArray(head.x5c) && head.x5c[0] === certificate.raw.toString('base64'))))
    if (!isOfRsa && head.kid !== signing.ec.id) no('nobody here knows its key')
    const key = createPublicKey(isOfRsa ? signing.rsa.pem : signing.ec.pem)
    const data = Buffer.from(signed)
    const isRight =
      head.alg === 'RS256' && isOfRsa ? verify('sha256', data, key, signature)
      : head.alg === 'PS256' && isOfRsa ? verify('sha256', data, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, signature)
      : head.alg === 'ES256' && !isOfRsa ? signature.length === 64 && verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, signature)
      : no(`"${String(head.alg)}" does not belong to its key`)
    if (!isRight) no('its signature is wrong')
    const { aud, exp, iat, nbf, jti } = body
    if (aud !== wanted.audience) no('it is for somebody else (aud)')
    if (typeof exp !== 'number' || typeof iat !== 'number' || (nbf !== undefined && typeof nbf !== 'number')) return no('it does not say how long it holds')
    if (iat > secondsOf(now) + MARGIN_S || (typeof nbf === 'number' && nbf > secondsOf(now) + MARGIN_S)) no('it does not hold yet: look at the clock')
    if (exp < secondsOf(now) - MARGIN_S) no('it is over: look at the clock')
    if (exp - iat > LONGEST_S) no(`it holds longer than ${LONGEST_S} seconds`)
    if (typeof jti !== 'string' || jti === '') return no('it has no number (jti)')
    once('token', jti, now)
    return body
  }

  /** https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html, read from the side that checks. */
  function checkAws(call: Call, service: string): void {
    const { aws } = YARDLY_SIGN_INS
    const said = /^AWS4-HMAC-SHA256 Credential=(\w+)\/(\d{8})\/([a-z0-9-]+)\/([a-z0-9-]+)\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(call.headers.authorization ?? '')
    if (!said) return no('its signature of AWS cannot be read')
    const [, id, day, region, forService, names, signature] = said as unknown as string[]
    const role = roles.get(id!)
    const secret = role?.secretAccessKey ?? (id === aws.accessKeyId ? aws.secretAccessKey : no(NO_SUCH_KEY))
    const session = call.headers['x-amz-security-token']
    if (role && (role.until < secondsOf(call.now) || role.token !== session)) no('its session is over, or another one')
    if (region !== aws.region || forService !== service) no(`it is signed for ${forService} in ${region}`)
    const time = call.headers['x-amz-date'] ?? ''
    const at = Date.parse(time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'))
    if (!time.startsWith(day!) || Number.isNaN(at) || !nearNow(at / 1000, call.now)) no('it is not of now: look at the clock')
    const signed = names!.split(';')
    for (const name of ['host', 'x-amz-date', ...['content-type', 'x-amz-security-token'].filter(one => call.headers[one] !== undefined)]) if (!signed.includes(name)) no(`"${name}" is not signed`)
    const quoted = (text: string) => Array.from(Buffer.from(text), byte => (/[A-Za-z0-9\-._~]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)).join('')
    const path = (new URL(call.base).pathname + call.path).split('/').map(quoted).join('/')
    const query = [...call.query].map(([name, value]) => [quoted(name), quoted(value)] as const).sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0])) || Buffer.compare(Buffer.from(a[1]), Buffer.from(b[1]))).map(pair => pair.join('=')).join('&')
    const canonical = [call.method, path, query, ...signed.map(name => `${name}:${(call.headers[name] ?? '').trim().replace(/ +/g, ' ')}`), '', signed.join(';'), sha256(call.body)].join('\n')
    const scope = `${day}/${region}/${service}/aws4_request`
    const mac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest()
    const key = mac(mac(mac(mac(`AWS4${secret}`, day!), region!), service), 'aws4_request')
    if (!isSame(mac(key, `AWS4-HMAC-SHA256\n${time}\n${scope}\n${sha256(canonical)}`).toString('hex'), signature!)) no('its signature is wrong')
  }

  function checkBody({ headers, method, path, query, body, now, base }: Call): void {
    const { signedBody } = YARDLY_SIGN_INS
    const { 'x-yardly-time': time = '', 'x-yardly-number': number = '', 'x-yardly-key': id, 'x-yardly-signature': given = '' } = headers
    if (id !== signedBody.keyId) no('nobody here knows its key')
    if (!/^\d{10}$/.test(time) || !nearNow(Number(time), now)) no('it is not of now: look at the clock')
    if (number.length < 8) no('it has no number')
    const search = query.toString()
    const right = createHmac('sha256', signedBody.key).update(`${time}.${number}.${method}.${new URL(base).pathname}${path}${search === '' ? '' : `?${search}`}.`).update(body).digest('hex')
    if (!isSame(`sha256=${right}`, given)) no('its signature is wrong')
    once('number', number, now)
  }

  const refused = (why: string): Answer => ({ status: 401, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: `Yardly does not take this sign-in: ${why}.` })
  const tried = (work: () => void, answer = refused): Answer | null => {
    try {
      work()
      return null
    } catch (error) {
      if (error instanceof No) return answer(error.message)
      throw error
    }
  }
  /** What stands in front of a service of AWS has no 401 (https://docs.aws.amazon.com/eks/latest/APIReference/CommonErrors.html, read on 28 December 2026). */
  const refusedByAws = (why: string): Answer => {
    const [type, message] = why === NO_SUCH_KEY ? ['UnrecognizedClientException', 'The security token included in the request is invalid.'] : ['InvalidSignatureException', `The request is not signed right: ${why}.`]
    return { status: 403, headers: { 'content-type': 'application/json', 'x-amzn-errortype': type! }, body: JSON.stringify({ message }) }
  }

  function check(call: Call): Answer | null | undefined {
    const { authorization = '' } = call.headers
    if (/^bearer /i.test(authorization)) {
      const token = authorization.slice(7)
      const kept = tokens.get(token)
      return tried(() => {
        if (!kept) {
          if (claimsOf(token, YARDLY_SIGN_INS.token, call.now).iss !== YARDLY_SIGN_INS.token.issuer) no('nobody here knows who sent it (iss)')
        } else if (kept.until < secondsOf(call.now)) no('the access is over')
        // RFC 8705, 3: what was given for a certificate is only taken from the line that shows it
        else if (kept.certificate !== null && kept.certificate !== call.certificate) no('the access belongs to another certificate')
      })
    }
    if (authorization.startsWith('AWS4-')) return tried(() => checkAws(call, YARDLY_SIGN_INS.aws.service), refusedByAws)
    if (call.headers['x-yardly-signature'] !== undefined) return tried(() => checkBody(call))
    return call.certificate === undefined || authorization !== '' ? undefined : null
  }

  /** WS-Security, UsernameToken 1.1.1: a digest, or the password itself, always with a number and a time. */
  function checkMessage(security: XmlNode, now: Date): string | null {
    const { soap } = YARDLY_SIGN_INS
    const base = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-'
    const [own, utility] = [`${base}wssecurity-secext-1.0.xsd`, `${base}wssecurity-utility-1.0.xsd`]
    try {
      const token = childOf(security, 'UsernameToken', own)
      if (security.ns !== own || !token) return 'it has no UsernameToken'
      const text = (name: string, space = own) => childOf(token, name, space)?.text ?? ''
      const at = (value: string) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value) ? Date.parse(value) / 1000 : Number.NaN)
      const [created, nonce] = [text('Created', utility), text('Nonce')]
      if (!nearNow(at(created), now)) no('it is not of now: look at the clock')
      const stamp = childOf(security, 'Timestamp', utility)
      if (stamp && !(at(childOf(stamp, 'Expires', utility)?.text ?? '') > secondsOf(now) - MARGIN_S)) no('the message is over')
      if (childOf(token, 'Nonce', own)?.attributes.EncodingType !== `${base}soap-message-security-1.0#Base64Binary` || Buffer.from(nonce, 'base64').length < 16) no('its number cannot be read')
      if (text('Username') !== soap.user) no('nobody here has this name')
      const type = childOf(token, 'Password', own)?.attributes.Type
      const right = type === `${base}username-token-profile-1.0#PasswordDigest` ? createHash('sha1').update(Buffer.concat([Buffer.from(nonce, 'base64'), Buffer.from(created + soap.password, 'utf8')])).digest('base64') : type === `${base}username-token-profile-1.0#PasswordText` ? soap.password : no('its password has no type')
      if (!isSame(right, text('Password'))) no('its password is wrong')
      once('nonce', nonce, now)
      return null
    } catch (error) {
      if (error instanceof No) return error.message
      throw error
    }
  }

  /** The service for access tokens: RFC 6749 with RFC 7523 (a signed token for the client, or as the grant) and RFC 8705 (the certificate of the line). */
  function giveToken(call: Call): Answer {
    const { oauth } = YARDLY_SIGN_INS
    const form = new URLSearchParams(Buffer.from(call.body).toString('utf8'))
    const wrong = (error: string, why: string): Answer => ({ status: error === 'invalid_client' ? 401 : 400, body: { error, error_description: why } })
    const audience = call.base + oauth.tokenPath
    const isSigned = form.has('client_assertion')
    const isGrant = form.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer'
    try {
      if (call.method !== 'POST' || !/^application\/x-www-form-urlencoded/i.test(call.headers['content-type'] ?? '')) return wrong('invalid_request', 'ask with a form and POST')
      for (const name of new Set(form.keys())) if (form.getAll(name).length > 1) return wrong('invalid_request', `${name} stands here twice`)
      if (isSigned) {
        if (form.get('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer') return wrong('invalid_client', 'the type of the assertion is wrong')
        const { iss, sub } = claimsOf(form.get('client_assertion')!, { audience }, call.now)
        if (iss !== oauth.clientId || sub !== oauth.clientId) return wrong('invalid_client', 'the assertion names another client')
      } else if (isGrant) {
        const { iss, sub } = claimsOf(form.get('assertion') ?? '', { audience }, call.now)
        if (iss !== oauth.clientId || sub !== oauth.account) return wrong('invalid_grant', 'the assertion names another account')
      } else if (call.certificate === undefined || form.get('client_id') !== oauth.clientId) return wrong('invalid_client', 'nobody here knows this client')
    } catch (error) {
      if (error instanceof No) return wrong(isGrant ? 'invalid_grant' : 'invalid_client', error.message)
      throw error
    }
    if (!isGrant && form.get('grant_type') !== 'client_credentials') return wrong('unsupported_grant_type', 'this service gives nothing for it')
    const token = `yardly-access-${randomBytes(18).toString('base64url')}`
    tokens.set(token, { until: secondsOf(call.now) + TOKEN_LIFE_S, certificate: isSigned || isGrant ? null : call.certificate! })
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { access_token: token, token_type: 'Bearer', expires_in: TOKEN_LIFE_S } }
  }

  /** The service that gives a role of AWS: AssumeRole of STS. */
  function giveRole(call: Call): Answer {
    const { aws } = YARDLY_SIGN_INS
    const say = (status: number, inside: string): Answer => ({ status, headers: { 'content-type': 'text/xml' }, body: inside })
    const wrong = (status: number, code: string, message: string) => say(status, `<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><Error><Type>Sender</Type><Code>${code}</Code><Message>${inXml(message)}</Message></Error><RequestId>made-up</RequestId></ErrorResponse>`)
    try {
      checkAws(call, 'sts')
    } catch (error) {
      if (error instanceof No) return wrong(403, error.message === NO_SUCH_KEY ? 'InvalidClientTokenId' : 'SignatureDoesNotMatch', error.message)
      throw error
    }
    const form = new URLSearchParams(Buffer.from(call.body).toString('utf8'))
    if (form.get('Action') !== 'AssumeRole' || form.get('Version') !== '2011-06-15' || !/^[\w+=,.@-]{2,64}$/.test(form.get('RoleSessionName') ?? '')) return wrong(400, 'ValidationError', 'This is no AssumeRole.')
    if (form.get('RoleArn') !== aws.role || form.get('ExternalId') !== aws.externalId) return wrong(403, 'AccessDenied', 'This role is not for you.')
    const seconds = Number(form.get('DurationSeconds') ?? 3600)
    const [id, secretAccessKey, token] = [`MADEUPROLE${randomBytes(5).toString('hex').toUpperCase()}`, randomBytes(30).toString('base64'), randomBytes(60).toString('base64')]
    roles.set(id, { secretAccessKey, token, until: secondsOf(call.now) + seconds })
    return say(200, `<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleResult><AssumedRoleUser><Arn>${aws.role}</Arn></AssumedRoleUser><Credentials><AccessKeyId>${id}</AccessKeyId><SecretAccessKey>${secretAccessKey}</SecretAccessKey><SessionToken>${token}</SessionToken><Expiration>${new Date(call.now.getTime() + seconds * 1000).toISOString()}</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>`)
  }

  function service(call: Call): Answer | null {
    if (call.path === YARDLY_SIGN_INS.oauth.tokenPath) return giveToken(call)
    return call.path === YARDLY_SIGN_INS.aws.stsPath ? giveRole(call) : null
  }

  return { check, checkMessage, service, reset }
}
