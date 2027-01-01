/** Secrets in AWS Secrets Manager, with the library of AWS: it finds the identity of the machine in each place where it can be. */
import { GetSecretValueCommand, PutSecretValueCommand, SecretsManagerClient, type SecretsManagerClientConfig } from '@aws-sdk/client-secrets-manager'
import { beginningOf } from '../http/beginning.ts'
import type { Fetch } from '../http/index.ts'
import type { SecretSource } from './local.ts'
import { type AwsSettings, splitReference } from './places.ts'
import { ASK_WITHIN_MS, codeOf, jsonOf, type KeyService } from './service.ts'
import { fieldOf, SecretUnreadable, textOfSecret, withField } from './unreadable.ts'
import { readOwn } from './vault.ts'

const SERVICE = 'AWS Secrets Manager'
/** What the service calls a failure that passes. */
const AWAY = /^(InternalServiceError|ServiceUnavailable\w*|Throttling\w*|ThrottledException|RequestTimeout\w*|TooManyRequestsException|LimitExceededException)$/

export function awsService(settings: AwsSettings, { fetch, own }: { fetch: Fetch; own: SecretSource }): KeyService {
  const { region, address, access } = settings
  const client = new SecretsManagerClient({
    region,
    ...(address === undefined ? {} : { endpoint: address }),
    requestHandler: throughNetwork(fetch),
    // the caller decides about another try
    maxAttempts: 1,
    ...(access === 'machine'
      ? {}
      : {
          credentials: async () => ({
            accessKeyId: await readOwn(own, access.accessKeyId),
            secretAccessKey: await readOwn(own, access.secretAccessKey),
            ...(access.sessionToken === undefined ? {} : { sessionToken: await readOwn(own, access.sessionToken) }),
            // read again now and then, so that a changed key works without a restart
            expiration: new Date(Date.now() + 6 * 60_000),
          }),
        }),
  })

  /** One question, within the limit of time. `does`: what the service would not let the Runtime do. */
  async function within<Answer>(path: string, does: 'read' | 'write', work: (abortSignal: AbortSignal) => Promise<Answer>, signal?: AbortSignal): Promise<Answer> {
    const limit = AbortSignal.timeout(ASK_WITHIN_MS)
    try {
      return await work(signal ? AbortSignal.any([signal, limit]) : limit)
    } catch (error) {
      signal?.throwIfAborted()
      throw failureOf(error, { place: `"${path}" in ${SERVICE}`, path, does, isLate: limit.aborted })
    }
  }
  async function whole(path: string, signal?: AbortSignal): Promise<string> {
    const { SecretString: text, SecretBinary: bytes } = await within(path, 'read', (abortSignal) => client.send(new GetSecretValueCommand({ SecretId: path }), { abortSignal }), signal)
    const value = text ?? (bytes ? textOfSecret(bytes, `"${path}" in ${SERVICE}`) : undefined)
    if (value === undefined) throw new SecretUnreadable('not_usable', `"${path}" in ${SERVICE} has no value.`)
    return value
  }

  return {
    async read(reference, signal) {
      const { path, field } = splitReference(reference)
      const place = `"${path}" in ${SERVICE}`
      const value = await whole(path, signal)
      if (field === null) return value
      const values = jsonOf(value)
      if (typeof values !== 'object' || values === null) throw new SecretUnreadable('not_usable', `${place} is no JSON, so it has no field "${field}".`)
      return fieldOf(values, field, place)
    },
    // the one before stays there as the version "AWSPREVIOUS"
    async write(reference, value, signal) {
      const { path, field } = splitReference(reference)
      const text = field === null ? value : withField(jsonOf(await whole(path, signal)), field, value, `"${path}" in ${SERVICE}`)
      await within(path, 'write', (abortSignal) => client.send(new PutSecretValueCommand({ SecretId: path, SecretString: text }), { abortSignal }), signal)
    },
  }
}

export interface AwsIdentity {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}
/**
 * Who this machine, container or pod is in AWS, for the other services that are asked without the library. It asks again before the end of
 * what it knows. The client of the key service has the way to all the places where an identity can be; nothing is asked of that service.
 */
export function awsMachine(region: string, fetch: Fetch, setting: string): () => Promise<AwsIdentity> {
  const { config } = new SecretsManagerClient({ region, requestHandler: throughNetwork(fetch) })
  return async () => {
    try {
      const { accessKeyId, secretAccessKey, sessionToken } = await config.credentials()
      return { accessKeyId, secretAccessKey, ...(sessionToken === undefined ? {} : { sessionToken }) }
    } catch (error) {
      throw new SecretUnreadable('not_allowed', `this machine has no identity in AWS (${/^\w{1,60}$/.test((error as Error)?.name) ? (error as Error).name : 'unknown error'}). Look at "${setting}" in the settings.`)
    }
  }
}

interface AwsRequest {
  method: string
  protocol: string
  hostname: string
  port?: number
  path: string
  query?: Record<string, string | string[] | null>
  headers: Record<string, string>
  body?: string | Uint8Array<ArrayBuffer>
}
/** A secret there has 64 KB at the most, which JSON can make longer. */
const MOST_ANSWER_BYTES = 1024 * 1024
/** In Bun, the calls that the library makes by itself pass the customer's proxy by. It also takes this for the sign-in with a role. */
const throughNetwork = (fetch: Fetch): NonNullable<SecretsManagerClientConfig['requestHandler']> => ({
  async handle({ method, protocol, hostname, port, path, query = {}, headers, body }: AwsRequest, options?: { abortSignal?: unknown }) {
    const url = new URL(`${protocol}//${hostname}${port === undefined ? '' : `:${port}`}${path}`)
    for (const [name, values] of Object.entries(query)) for (const value of [values].flat()) url.searchParams.append(name, value ?? '')
    const response = await fetch(url, { method, headers, redirect: 'manual', signal: options?.abortSignal as AbortSignal | undefined, ...(body === undefined ? {} : { body }) })
    const { bytes, isWhole } = await beginningOf(response, MOST_ANSWER_BYTES)
    if (!isWhole) throw new SecretUnreadable('not_usable', `${SERVICE} gave an answer that is too long.`)
    return { response: { statusCode: response.status, headers: Object.fromEntries(response.headers), body: bytes } }
  },
})

function failureOf(error: unknown, { place, path, does, isLate }: { place: string; path: string; does: 'read' | 'write'; isLate: boolean }): SecretUnreadable {
  if (error instanceof SecretUnreadable) return error
  if (isLate) return new SecretUnreadable('away', `${SERVICE} did not answer within ${ASK_WITHIN_MS / 1000} seconds.`)
  const { name = '', $metadata } = (typeof error === 'object' && error !== null ? error : {}) as { name?: string; $metadata?: { httpStatusCode?: number } }
  const status = $metadata?.httpStatusCode
  if (name === 'ResourceNotFoundException') return new SecretUnreadable('not_there', `There is no ${place}.`)
  // one that is about to be deleted
  if (name === 'InvalidRequestException') return new SecretUnreadable('not_there', `${place} cannot be read now. It may be about to be deleted.`)
  if (name === 'CredentialsProviderError') return new SecretUnreadable('not_allowed', `The Runtime has no access to ${SERVICE}: this machine has no identity. Look at "secrets.aws.access" in the settings.`)
  if (status === undefined || status < 400) return new SecretUnreadable('away', `${SERVICE} cannot be reached (${codeOf(error)}).`)
  if (AWAY.test(name) || status >= 500 || status === 429) return new SecretUnreadable('away', `${SERVICE} has a problem (${name || `HTTP ${status}`}).`)
  return new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime ${does} "${path}" (${/^\w{1,60}$/.test(name) ? name : `HTTP ${status}`}).`)
}
