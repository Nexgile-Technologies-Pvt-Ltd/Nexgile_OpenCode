/**
 * The password for a while that AWS gives to one of its own roles, so that no password of a database is kept anywhere. A cluster has one service for
 * it and Redshift Serverless another: https://docs.aws.amazon.com/redshift/latest/APIReference/API_GetClusterCredentialsWithIAM.html and
 * https://docs.aws.amazon.com/redshift-serverless/latest/APIReference/API_GetCredentials.html (read on 28 December 2026).
 */
import { childrenOf, readXml, type XmlElement } from '@nexgile/agent-spec/xml'
import type { Json } from '../../../contracts/index.ts'
import { signedForAws } from '../../../http/aws.ts'
import { networkFailure } from '../../failure.ts'
import { AwsIdentities, isNoToAwsKey } from '../../http/sign-ins/aws.ts'
import { Kept } from '../../http/tokens.ts'
import { textOf } from '../../json.ts'
import type { Around } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import type { DatabaseSecret } from '../secret.ts'
import { placeInAws, type SettingsOf } from '../settings.ts'
import { growing, signInFailure } from './caller.ts'
import { waited } from './pause.ts'

type Settings = SettingsOf<'redshift'>

export interface Lent {
  user: string
  password: string
  renewAt: number
}

/** AWS lets it hold for an hour at the most. A line that is open goes on after that. */
const HOLDS_S = 3_600
const BEFORE_END_MS = 2 * 60_000
const ASK_WITHIN_MS = 15_000
const MOST_BYTES = 200_000
const MOST_TRIES = 5
const TITLE = 'the service of AWS that gives the password for Redshift'
/** What passes by itself, by the word of AWS for it. */
const PASSES = /^(?:Throttl|TooManyRequests|RequestLimitExceeded|ServiceUnavailable|InternalFailure|InternalServer)/

/** `isRefused`: Redshift did not take the one of before. */
export function lentByAws(settings: Settings, secret: DatabaseSecret, around: Around, refused: Lent | null): Promise<Lent> {
  const { kept, now } = around
  const lent = (kept.get('lent') as Kept<Lent> | undefined) ?? new Kept<Lent>(now)
  kept.set('lent', lent)
  return lent.of('password', () => ask(settings, secret, around), (one) => one !== refused)
}

async function ask(settings: Settings, { access = {} }: DatabaseSecret, { fetch, now, kept }: Around): Promise<Lent> {
  const { region, cluster, workgroup } = placeInAws(settings)
  const { database, sign_in: way, role, external_id, sts_url, credentials_url: address = addressOf(region!, workgroup !== undefined) } = settings
  const identities = (kept.get('aws') as AwsIdentities | undefined) ?? new AwsIdentities(fetch, now)
  kept.set('aws', identities)
  const service = workgroup === undefined ? 'redshift' : 'redshift-serverless'
  const { host, pathname, origin } = new URL(address)
  const [type, body, target] = workgroup === undefined
    ? ['application/x-www-form-urlencoded; charset=utf-8', new URLSearchParams({ Action: 'GetClusterCredentialsWithIAM', Version: '2012-12-01', ClusterIdentifier: cluster!, DbName: database, DurationSeconds: String(HOLDS_S) }).toString()]
    : ['application/x-amz-json-1.1', JSON.stringify({ workgroupName: workgroup, dbName: database, durationSeconds: HOLDS_S }), 'RedshiftServerless.GetCredentials']
  const signal = AbortSignal.timeout(ASK_WITHIN_MS)
  for (let attempt = 1; ; attempt++) {
    const who = await identities.of({ service, region: region!, access: way === 'machine' ? 'machine' : 'keys', ...(role !== undefined && { role }), ...(external_id !== undefined && { external_id }), ...(sts_url !== undefined && { sts_url }) }, access, 'Redshift').catch((error: unknown) => { throw signInFailure(error) })
    const at = now()
    const { host: _, ...headers } = signedForAws({ method: 'POST', host, path: pathname, headers: { 'content-type': type!, ...(target !== undefined && { 'x-amz-target': target }) }, body: body! }, who, { service, region: region!, now: at })
    let failure: SqlFailure
    try {
      const response = await fetch(`${origin}${pathname}`, { method: 'POST', headers, body: body!, redirect: 'manual', signal })
      let text = ''
      for await (const part of textOf(response.body, { maxBytes: MOST_BYTES, system: TITLE })) text += part
      const read = workgroup === undefined ? ofCluster(response, text) : ofWorkgroup(response, text)
      if (response.status === 200 && read.user && read.password) return { user: read.user, password: read.password, renewAt: (Number.isNaN(read.end) ? at.getTime() + 900_000 : read.end) - BEFORE_END_MS }
      failure = failureOf(response.status, read, settings)
    } catch (error) {
      if (signal.aborted) throw new SqlFailure('not_sent', 'not_reachable', `${TITLE} did not answer within ${ASK_WITHIN_MS / 1000} seconds.`, true)
      const { code, message } = networkFailure(error, TITLE)
      // nothing is done twice when somebody asks for a password again
      failure = new SqlFailure('not_sent', code, message, code !== 'not_trusted')
    }
    if (!failure.mayPass || attempt === MOST_TRIES) throw failure
    await waited(growing(attempt, 200, 3_000), signal).catch(() => { throw failure })
  }
}

/** China has a cloud of its own. */
const addressOf = (region: string, isServerless: boolean): string => `https://redshift${isServerless ? '-serverless' : ''}.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}/`

interface Read {
  user?: string
  password?: string
  end: number
  code: string
  isNoToKey: boolean
}

function ofCluster(response: Response, text: string): Read {
  const read = readXml(text)
  const said = (...names: string[]) => names.reduce<XmlElement | undefined>((element, name) => element && childrenOf(element, name)[0], read.ok ? read.root : undefined)?.text.trim() ?? ''
  const given = (name: string) => said('GetClusterCredentialsWithIAMResult', name)
  return { user: given('DbUser'), password: given('DbPassword'), end: Date.parse(given('Expiration')), code: said('Error', 'Code'), isNoToKey: isNoToAwsKey(response, undefined, read.ok ? read.root : null) }
}

function ofWorkgroup(response: Response, text: string): Read {
  let read: Record<string, Json> = {}
  try {
    read = (JSON.parse(text) as typeof read | null) ?? {}
  } catch {
    // what came is no answer of AWS
  }
  const word = (value: Json | undefined) => (typeof value === 'string' ? value : '')
  return { user: word(read.dbUser), password: word(read.dbPassword), end: typeof read.expiration === 'number' ? read.expiration * 1000 : Number.NaN, code: word(read.__type).split('#').at(-1)!, isNoToKey: isNoToAwsKey(response, read, null) }
}

function failureOf(status: number, { code: said, isNoToKey }: Read, settings: Settings): SqlFailure {
  const { region, cluster, workgroup } = placeInAws(settings)
  const code = /^\w{1,60}/.exec(said)?.[0] ?? `HTTP ${status}`
  const no = (words: string) => new SqlFailure('refused', 'no_login', words)
  const what = workgroup === undefined ? `the cluster "${cluster}"` : `the workgroup "${workgroup}"`
  if (PASSES.test(code) || status === 429 || status >= 500) return new SqlFailure('not_sent', 'busy', `${TITLE} gives none at the moment (${code}).`, true)
  if (isNoToKey) return no(`AWS does not accept the access key of the connection (${code}).`)
  if (/^(?:ClusterNotFound|ResourceNotFound)/.test(code)) return no(`AWS knows ${what} not in ${region}.`)
  if (/^AccessDenied/.test(code)) return no(`The account of AWS may not ask for a password of ${what}. It needs the right "${workgroup === undefined ? 'redshift:GetClusterCredentialsWithIAM' : 'redshift-serverless:GetCredentials'}".`)
  return no(`${TITLE} gives none for ${what} (${code}).`)
}
