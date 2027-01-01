/** The signature of AWS on each request of a connection, with an access key, with the identity of the machine, or with a role that one of the two may take. */
import { childrenOf, readXml, type XmlElement } from '@nexgile/agent-spec/xml'
import type { Json } from '../../../contracts/index.ts'
import { encodedQuery, signedForAws, type AwsCredentials } from '../../../http/aws.ts'
import type { Fetch } from '../../../http/index.ts'
import { SecretUnreadable } from '../../../secrets/unreadable.ts'
import { CallFailure, clockWords, networkFailure, SIGN_IN_NEEDED } from '../../failure.ts'
import { textOf } from '../../json.ts'
import { FileBody } from '../file-body.ts'
import type { HttpRequest } from '../request.ts'
import { digestOf, Kept } from '../tokens.ts'
import type { Parts } from './secret.ts'
import type { AwsSignInSettings } from './settings.ts'

/** So long holds what comes with a role; AWS allows no more when a role takes another one. */
const ROLE_SECONDS = 3_600
const BEFORE_END_MS = 5 * 60_000
const ASK_WITHIN_MS = 15_000
const MOST_BYTES = 200_000
/**
 * What AWS calls a key that it does not know or that has ended, and a signature with the wrong one. It says so with 403, and some of its services with 400.
 * https://docs.aws.amazon.com/eks/latest/APIReference/CommonErrors.html, https://docs.aws.amazon.com/STS/latest/APIReference/CommonErrors.html and
 * https://docs.aws.amazon.com/AmazonS3/latest/API/ErrorResponses.html (read on 28 December 2026)
 */
const NO_TO_THE_KEY = /^(UnrecognizedClient|InvalidClientTokenId|InvalidAccessKeyId|InvalidSignature|SignatureDoesNotMatch|ExpiredToken)(Exception)?$/
/** By this name the owner of the role finds the Runtime in the record of AWS. */
const SESSION = 'nexgile-agents'

interface Role extends AwsCredentials {
  renewAt: number
}

/** Whether an answer refuses the key and not the call. Its word for that stands in a header, in "__type" of JSON or in "Code" of XML, and an address can stand around it. */
export function isNoToAwsKey({ status, headers }: Pick<Response, 'status' | 'headers'>, json: Json | undefined, root: XmlElement | null): boolean {
  if (status !== 403 && status !== 400) return false
  const inJson = typeof json === 'object' && json !== null && !Array.isArray(json) ? json.__type : undefined
  const inXml = root && [root, ...childrenOf(root, 'Error')].flatMap((element) => childrenOf(element, 'Code'))[0]?.text
  return [headers.get('x-amzn-errortype'), inJson, inXml].some((word) => typeof word === 'string' && NO_TO_THE_KEY.test(word.trim().split(':')[0]!.split('#').at(-1)!))
}

export class AwsIdentities {
  private readonly roles: Kept<Role>
  private readonly machines = new Map<string, () => Promise<AwsCredentials>>()

  constructor(
    private readonly fetch: Fetch,
    private readonly now: () => Date,
  ) {
    this.roles = new Kept(now)
  }

  /** Who signs now. */
  async of(settings: AwsSignInSettings, parts: Parts, system: string): Promise<AwsCredentials> {
    const own = settings.access === 'machine' ? await this.machine(settings.region, system) : keysOf(parts, system)
    const { role } = settings
    if (role === undefined) return own
    const who = settings.access === 'machine' ? 'machine' : own
    return this.roles.of(digestOf(settings, who), () => this.take(role, settings, own, system))
  }

  private async machine(region: string, system: string): Promise<AwsCredentials> {
    // the library that knows a machine is only loaded for one: the server of Nexgile has it not (`../../sql/alone/`)
    const { awsMachine } = await import('../../../secrets/aws.ts')
    let ask = this.machines.get(region)
    if (!ask) this.machines.set(region, (ask = awsMachine(region, this.fetch, 'access: machine')))
    try {
      return await ask()
    } catch (error) {
      if (!(error instanceof SecretUnreadable)) throw error
      throw new CallFailure('not_sent', 'sign_in_not_possible', `The connection to ${system} signs in as the machine of the Runtime: ${error.message}`, true)
    }
  }

  /** https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html (read on 28 December 2026) */
  private async take(role: string, { region, external_id: externalId, sts_url: address = stsOf(region) }: AwsSignInSettings, own: AwsCredentials, system: string): Promise<Role> {
    const service = `the service that gives the role of AWS for ${system}`
    const failed = (message: string, mayPass = false) => new CallFailure('not_sent', 'sign_in_not_possible', message, mayPass)
    const { host, pathname } = new URL(address)
    const body = new URLSearchParams({ Action: 'AssumeRole', Version: '2011-06-15', RoleArn: role, RoleSessionName: SESSION, DurationSeconds: String(ROLE_SECONDS), ...(externalId !== undefined && { ExternalId: externalId }) }).toString()
    const at = this.now()
    const { host: _, ...headers } = signedForAws({ method: 'POST', host, path: pathname, headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' }, body }, own, { service: 'sts', region, now: at })
    let response: Response
    let clock: string
    let text = ''
    try {
      response = await this.fetch(address, { method: 'POST', headers: { ...headers, accept: 'application/xml' }, body, redirect: 'manual', signal: AbortSignal.timeout(ASK_WITHIN_MS) })
      clock = clockWords(response.headers, at)
      for await (const part of textOf(response.body, { maxBytes: MOST_BYTES, system: service })) text += part
    } catch (error) {
      const failure = error instanceof CallFailure ? error : networkFailure(error, service)
      throw failure.kind === 'not_sent' ? failure : failed(failure.message, failure.mayPass)
    }
    const { status } = response
    const read = readXml(text)
    const said = (...names: string[]) => names.reduce<XmlElement | undefined>((element, name) => element && childrenOf(element, name)[0], read.ok ? read.root : undefined)?.text.trim() ?? ''
    if (status !== 200) {
      const code = /^\w{1,60}$/.exec(said('Error', 'Code'))?.[0]
      if (isNoToAwsKey(response, undefined, read.ok ? read.root : null)) throw new CallFailure('not_sent', SIGN_IN_NEEDED, `${service} does not accept the access key of the connection (HTTP ${status}, ${code}).${clock}`)
      throw failed(`${service} does not give "${role}" (HTTP ${status}${code === undefined ? '' : `, ${code}`}). The role has to trust the account that signs in, and "external_id" has to be the one of its owner.${clock}`, status >= 500 || status === 429)
    }
    const given = (name: string) => said('AssumeRoleResult', 'Credentials', name)
    const [accessKeyId, secretAccessKey, sessionToken, end] = [given('AccessKeyId'), given('SecretAccessKey'), given('SessionToken'), Date.parse(given('Expiration'))]
    if (accessKeyId === '' || secretAccessKey === '' || sessionToken === '') throw failed(`${service} gave an answer without a key that can be used.`)
    return { accessKeyId, secretAccessKey, sessionToken, renewAt: (Number.isNaN(end) ? at.getTime() + ROLE_SECONDS * 1000 : end) - BEFORE_END_MS }
  }
}

/** China has a cloud of its own. */
const stsOf = (region: string): string => `https://sts.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}/`

function keysOf({ access_key_id: accessKeyId, secret_access_key: secretAccessKey, session_token: sessionToken }: Parts, system: string): AwsCredentials {
  if (!/^\w{16,128}$/.test(accessKeyId!)) throw new CallFailure('not_sent', 'bad_secret', `"access_key_id" in the secret of the connection to ${system} is not the name of an access key.`)
  return { accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey!.trim(), ...(sessionToken !== undefined && { sessionToken: sessionToken.trim() }) }
}

/** The request as it leaves. What stands behind "?" is written in the way that AWS signs it, so that both read the same. */
export function signedByAws(request: HttpRequest, who: AwsCredentials, { service, region }: Pick<AwsSignInSettings, 'service' | 'region'>, now: Date): HttpRequest {
  const url = new URL(request.url)
  const query = [...url.searchParams]
  const type = request.headers.get('content-type')
  const { host: _, ...signed } = signedForAws({ method: request.method, host: url.host, path: url.pathname, query, ...(type !== null && { headers: { 'content-type': type } }), ...(request.body instanceof FileBody ? { bodyDigest: request.body.digest } : { body: request.body ?? '' }) }, who, { service, region, now })
  const headers = new Headers(request.headers)
  for (const [name, value] of Object.entries(signed)) headers.set(name, value)
  return { ...request, url: `${url.origin}${url.pathname}${query.length === 0 ? '' : `?${encodedQuery(query)}`}`, headers }
}
