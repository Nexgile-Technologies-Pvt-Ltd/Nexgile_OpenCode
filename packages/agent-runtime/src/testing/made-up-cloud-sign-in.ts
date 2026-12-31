/**
 * How three clouds ask who is there, for the made-up services that stand in them: with a role of the machine and with a key, as strict as the real ones.
 * - Amazon: https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
 * - Microsoft: https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/how-to-use-vm-token
 * - Google: https://developers.google.com/identity/protocols/oauth2/service-account
 */
import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto'
import { signedForAws } from '../http/aws.ts'
import type { Fetch } from '../http/index.ts'
import { type Asked, MadeUpService } from './key-services.ts'
import { Refused, refuseUnless } from './made-up-sessions.ts'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What an answer has beside its body. */
export interface Answered {
  status?: number
  headers?: Record<string, string>
  body: unknown
}
export const answered = (body: unknown, more: Omit<Answered, 'body'>): WithMore => new WithMore({ ...more, body })
export class WithMore {
  constructor(readonly of: Answered) {}
}
export interface Faults {
  /** The next so many requests are answered with this. */
  next: Array<{ status: number; headers?: Record<string, string> }>
}

/** Answers with JSON, and with what it refuses in the way of the cloud. */
export function serve(does: Faults, answer: (asked: Asked, url: URL, body: Json) => unknown, asError: (refused: { status: number; word: string; message: string }) => { body: unknown; headers?: Record<string, string> }): MadeUpService {
  return new MadeUpService((asked) => {
    const url = new URL(asked.path, 'http://made-up')
    const isSignIn = /token$/.test(url.pathname)
    const fault = isSignIn ? undefined : does.next.shift()
    if (fault) return { ...fault, ...asError({ status: fault.status, word: 'MadeUp', message: 'Made up' }) }
    try {
      const isForm = asked.headers['content-type']?.startsWith('application/x-www-form-urlencoded') ?? false
      const body: unknown = isForm ? Object.fromEntries(new URLSearchParams(asked.body)) : asked.body === '' ? {} : JSON.parse(asked.body)
      refuseUnless(isObject(body), 400, 'ValidationException', 'Not an object')
      const given = answer(asked, url, body as Json)
      return given instanceof WithMore ? { status: 200, ...given.of } : { status: 200, body: given }
    } catch (error) {
      if (error instanceof Refused) return { status: error.status, ...asError({ status: error.status, word: error.word, message: error.message }) }
      throw error
    }
  })
}

const CLOUD_HOSTS = /(\.amazonaws\.com|\.googleapis\.com|\.services\.ai\.azure\.com|\.cognitiveservices\.azure\.com|^login\.microsoftonline\.com|^metadata\.google\.internal|^169\.254\.169\.254)$/
/** The name that somebody has asked for stands in a header, because a signature of AWS holds it. */
export const leadsTo = (service: MadeUpService, others: ReadonlySet<string> = new Set()): Fetch => (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.origin === service.url) return fetch(url, init)
  if (!CLOUD_HOSTS.test(url.hostname) && !others.has(url.hostname)) return Promise.reject(new TypeError(`Nobody leads to ${url.hostname}`))
  const headers = new Headers(init.headers)
  headers.delete('host')
  headers.set('x-made-up-host', url.host)
  return fetch(`${service.url}${url.pathname}${url.search}`, { ...init, headers })
}
/** Where somebody was, in their own words: the name in the cloud, and not that of this machine. */
export const hostAsked = ({ headers }: Pick<Asked, 'headers'>): string => headers['x-made-up-host'] ?? headers.host!

interface SignInOfCloud {
  /** The answer to a question of who the machine is, or to a sign-in. Undefined: it was asked for something else. */
  signsIn(asked: Asked, url: URL, body: Json): unknown
  /** Refuses whoever has not signed in. */
  check(asked: Asked, url: URL): void
  /** The key that somebody gives. */
  key: string
  /** What a machine of the cloud has in its environment. */
  env(serviceUrl: string): Record<string, string>
  /** What holds now is taken back, so everybody has to sign in again. */
  takeBack(): void
}

export function madeUpAws({ service, region }: { service: string; region: string }): SignInOfCloud {
  const keys = new Map([['MADEUPKEY', { secretAccessKey: 'made-up/secret+key', sessionToken: undefined as string | undefined }], ['MADEUPROLE', { secretAccessKey: 'made-up-of-the-role', sessionToken: 'made-up-session' }]])
  let last = 0
  return {
    key: 'MADEUPKEY:made-up/secret+key',
    env: (url) => ({ AWS_CONTAINER_CREDENTIALS_FULL_URI: `${url}/role`, AWS_EC2_METADATA_DISABLED: 'true' }),
    signsIn: (_asked, url) => (url.pathname === '/role' ? { AccessKeyId: 'MADEUPROLE', SecretAccessKey: keys.get('MADEUPROLE')!.secretAccessKey, Token: keys.get('MADEUPROLE')!.sessionToken, Expiration: new Date(Date.now() + 3_600_000).toISOString() } : undefined),
    check(asked, url) {
      const { method, headers, body } = asked
      const [, id, ofRegion, ofService, names] = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/\d{8}\/([^/]+)\/([^/]+)\/aws4_request,\s*SignedHeaders=([^,]+),\s*Signature=[0-9a-f]{64}$/.exec(headers.authorization ?? '') ?? []
      refuseUnless(id !== undefined, 403, 'MissingAuthenticationTokenException', 'Missing Authentication Token')
      const known = keys.get(id!)
      refuseUnless(known !== undefined && headers['x-amz-security-token'] === known.sessionToken, 403, 'UnrecognizedClientException', 'The security token included in the request is invalid.')
      refuseUnless(ofService === service && ofRegion === region, 403, 'InvalidSignatureException', 'Credential should be scoped to a valid region and service.')
      const time = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(headers['x-amz-date'] ?? '')
      refuseUnless(time !== null, 403, 'InvalidSignatureException', 'x-amz-date')
      const signed = names!.split(';')
      // each header of AWS has to be a part of the signature
      refuseUnless(Object.keys(headers).every((name) => !name.startsWith('x-amz-') || signed.includes(name)), 403, 'InvalidSignatureException', 'There were headers present in the request which were not signed.')
      const at = new Date(Date.UTC(+time![1]!, +time![2]! - 1, +time![3]!, +time![4]!, +time![5]!, +time![6]!))
      const own = Object.fromEntries(signed.filter((name) => !['host', 'x-amz-date', 'x-amz-security-token'].includes(name)).map((name) => [name, headers[name]!]))
      const right = signedForAws({ method, host: hostAsked(asked), path: url.pathname, query: [...url.searchParams], headers: own, body }, { accessKeyId: id!, secretAccessKey: known!.secretAccessKey, ...(known!.sessionToken !== undefined && { sessionToken: known!.sessionToken }) }, { service, region, now: at })
      refuseUnless(right.authorization!.replaceAll(', ', ',') === headers.authorization!.replaceAll(', ', ','), 403, 'InvalidSignatureException', 'The request signature we calculated does not match the signature you provided.')
    },
    takeBack: () => void keys.set('MADEUPROLE', { secretAccessKey: `made-up-${++last}`, sessionToken: `made-up-session-${last}` }),
  }
}

export const AZURE_CLIENT = { tenant: 'made-up.example', client: '00000000-0000-4000-8000-000000000001', secret: 'made-up-client-secret', podToken: 'made-up-pod-token' }

const bearerOf = ({ headers }: Asked): string => (headers.authorization ?? '').replace(/^Bearer /, '')

/** `audience`: for what a token is asked. */
export function madeUpAzure({ audience }: { audience: string }): SignInOfCloud {
  const tokens = new Set<string>()
  let last = 0
  const newToken = (isRight: boolean): Json => {
    refuseUnless(isRight, 401, 'invalid_client', 'AADSTS7000215: Invalid client secret')
    const token = `made-up-azure-${++last}`
    tokens.add(token)
    return { access_token: token, expires_in: 3599, expires_on: String(Math.floor(Date.now() / 1000) + 3599), token_type: 'Bearer' }
  }
  return {
    key: AZURE_CLIENT.secret,
    env: (url) => ({ IDENTITY_ENDPOINT: `${url}/app/identity/token`, IDENTITY_HEADER: 'made-up-proof' }),
    signsIn({ method, headers }, url, body) {
      const resource = url.searchParams.get('resource') ?? ''
      if (url.pathname === '/metadata/identity/oauth2/token') return newToken(headers.metadata === 'true' && resource === audience && url.searchParams.get('api-version') === '2018-02-01')
      if (url.pathname === '/app/identity/token') return newToken(headers['x-identity-header'] === 'made-up-proof' && resource === audience)
      if (url.pathname !== `/${AZURE_CLIENT.tenant}/oauth2/v2.0/token`) return undefined
      const isPod = body.client_assertion_type === 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' && body.client_assertion === AZURE_CLIENT.podToken
      return newToken(method === 'POST' && body.client_id === AZURE_CLIENT.client && body.scope === `${audience}/.default` && (isPod || body.client_secret === AZURE_CLIENT.secret))
    },
    check: (asked) => refuseUnless(tokens.has(bearerOf(asked)), 401, 'unauthorized', 'The token is not valid for this resource.'),
    takeBack: () => tokens.clear(),
  }
}

/** `privateKey`: that of its service account. Without it, it makes one. */
export function madeUpGoogle({ project, privateKey }: { project: string; privateKey?: string | undefined }): SignInOfCloud {
  const tokens = new Set<string>()
  const ownKey = privateKey ?? generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }).privateKey
  const publicKey = createPublicKey(ownKey)
  const email = `agents@${project}.iam.gserviceaccount.com`
  let last = 0
  const newToken = (): Json => {
    const token = `made-up-google-${++last}`
    tokens.add(token)
    return { access_token: token, expires_in: 3599, token_type: 'Bearer' }
  }
  return {
    key: JSON.stringify({ type: 'service_account', project_id: project, private_key_id: 'made-up', private_key: ownKey, client_email: email, token_uri: 'https://oauth2.googleapis.com/token' }),
    env: (url) => ({ GCE_METADATA_HOST: new URL(url).host }),
    signsIn({ headers }, url, body) {
      if (url.pathname === '/computeMetadata/v1/instance/service-accounts/default/token') {
        refuseUnless(headers['metadata-flavor'] === 'Google', 403, 'PERMISSION_DENIED', 'Metadata-Flavor')
        return newToken()
      }
      if (url.pathname !== '/token') return undefined
      const [head, claims, signature] = String(body.assertion).split('.')
      const isRight = body.grant_type === 'urn:ietf:params:oauth:grant-type:jwt-bearer' && createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, signature!, 'base64url')
      refuseUnless(isRight && (JSON.parse(Buffer.from(claims!, 'base64url').toString()) as Json).iss === email, 400, 'invalid_grant', 'Invalid JWT Signature.')
      return newToken()
    },
    check: (asked) => refuseUnless(tokens.has(bearerOf(asked)), 401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.'),
    takeBack: () => tokens.clear(),
  }
}
export const googleError = ({ status, word, message }: { status: number; word: string; message: string }): { body: unknown } =>
  ({ body: word === 'invalid_grant' ? { error: word, error_description: message } : { error: { code: status, message, status: word } } })
