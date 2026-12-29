/**
 * What the made-up services of AWS have in common: whose key signed a call, the role of the machine, and a role that somebody else lets us take.
 *
 *   https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html, read from the side that checks
 *   https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html
 */
import { createHash, createHmac } from 'node:crypto'
import { type Call, Refusal, type Reply } from './core.ts'

export interface AwsIdentity {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  /** The role of AWS whose key it is. */
  role: string
}
export interface AwsAccount<Key extends AwsIdentity> {
  region: string
  /** The machine has the first one. */
  keys: Key[]
  /** Which another account of AWS lets somebody take, with the word that its owner gave them. */
  roles: Array<{ arn: string; externalId: string; gives: Key }>
}

export const XML = { 'content-type': 'text/xml' }
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The key with which this call was signed, or a refusal that `no` puts into the form of the service. */
export function keyOf<Key extends AwsIdentity>({ region: ownRegion, keys }: AwsAccount<Key>, call: Call, service: string, no: (status: number, code: string, message: string) => Refusal): Key {
  const said = /^AWS4-HMAC-SHA256 Credential=(\w+)\/(\d{8})\/([a-z0-9-]+)\/([a-z0-9-]+)\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(call.headers.authorization ?? '')
  if (!said) throw no(403, 'MissingAuthenticationToken', 'Request is missing Authentication Token')
  const [, id, day, region, forService, names, signature] = said as unknown as string[]
  const key = keys.find(({ accessKeyId }) => accessKeyId === id)
  const time = String(call.headers['x-amz-date'] ?? '')
  if (!key || (key.sessionToken !== undefined && call.headers['x-amz-security-token'] !== key.sessionToken)) throw no(403, 'InvalidClientTokenId', 'The security token included in the request is invalid.')
  if (region !== ownRegion || forService !== service) throw no(403, 'SignatureDoesNotMatch', `Credential should be scoped to a valid region and to the service ${service}.`)
  const at = Date.parse(time.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'))
  if (!time.startsWith(day!) || !(Math.abs(at - Date.now()) < 5 * 60_000)) throw no(403, 'SignatureDoesNotMatch', 'Signature expired.')
  const signed = names!.split(';')
  if (['host', 'x-amz-date', 'content-type'].some((name) => !signed.includes(name))) throw no(403, 'SignatureDoesNotMatch', 'A header is not signed.')
  const canonical = [call.method, call.path, String(call.query), ...signed.map((name) => `${name}:${String(call.headers[name] ?? '').trim()}`), '', names, sha256(call.text)].join('\n')
  const own = [day!, region!, service, 'aws4_request'].reduce<string | Buffer>((secret, part) => createHmac('sha256', secret).update(part).digest(), `AWS4${key.secretAccessKey}`)
  if (createHmac('sha256', own).update(['AWS4-HMAC-SHA256', time, `${day}/${region}/${service}/aws4_request`, sha256(canonical)].join('\n')).digest('hex') !== signature) throw no(403, 'SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.')
  return key
}

/** `GET /machine`, which gives the role of the machine, and `POST /sts`. Null: another service answers this. */
export function identityReply<Key extends AwsIdentity>(account: AwsAccount<Key>, call: Call): Reply | null {
  const { keys, roles } = account
  if (call.method === 'GET' && call.path === '/machine') {
    const [key] = keys
    return { status: 200, body: { AccessKeyId: key!.accessKeyId, SecretAccessKey: key!.secretAccessKey, Token: key!.sessionToken, Expiration: new Date(Date.now() + 3_600_000).toISOString() } }
  }
  if (call.method !== 'POST' || call.path !== '/sts') return null
  const no = (status: number, code: string, message: string) => new Refusal(status, `<ErrorResponse><Error><Code>${code}</Code><Message>${message}</Message></Error></ErrorResponse>`, XML)
  keyOf(account, call, 'sts', no)
  const form = new URLSearchParams(call.text)
  const role = roles.find(({ arn, externalId }) => arn === form.get('RoleArn') && externalId === form.get('ExternalId'))
  if (form.get('Action') !== 'AssumeRole' || !role) throw no(403, 'AccessDenied', 'is not authorized to perform: sts:AssumeRole')
  if (!keys.includes(role.gives)) keys.push(role.gives)
  const { accessKeyId, secretAccessKey, sessionToken } = role.gives
  return { status: 200, headers: XML, body: `<AssumeRoleResponse><AssumeRoleResult><Credentials><AccessKeyId>${accessKeyId}</AccessKeyId><SecretAccessKey>${secretAccessKey}</SecretAccessKey><SessionToken>${sessionToken}</SessionToken><Expiration>${new Date(Date.now() + 3_600_000).toISOString()}</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>` }
}
