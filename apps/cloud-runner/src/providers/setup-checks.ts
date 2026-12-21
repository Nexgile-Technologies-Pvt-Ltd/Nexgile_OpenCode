/**
 * What the runner checks in a provider setup request before core's handler runs (RUN-11 step 4), for the four
 * channels that take an address (`settings:setupLlmConnection`, `settings:testLlmConnectionSetup`,
 * `LLM_Connection:save`, `LLM_Connection:listProviderModels`) and `LLM_Connection:duplicate`:
 *
 * - sizes: a key or other credential at most 4 KiB, a Vertex service-account JSON at most 64 KiB, a connection name
 *   at most 100 characters ("This value is too long."), at most 100 connections ("This workspace has the most
 *   connections it can hold.");
 * - files on the server: `vertex.keyFile` ("Paste the service account JSON instead.", before the path is read) and
 *   Qwen Code's `credentialsPath`;
 * - the provider row: `providerAvailabilityOfSetup(…, 'cloud', enabledSignIns)`, the function WEB-06 hides with, so
 *   AWS profiles and Entra ID from the environment, a local default address, a sign-in the cloud does not offer and an
 *   unknown provider are refused here as they are hidden there;
 * - region names that become part of a host (`awsRegion`, Bedrock's and Vertex AI's `region`) and Foundry's
 *   resource name;
 * - every address field (`baseUrl`, Anthropic's base URL, Codestral's, Bedrock's VPC endpoint, Foundry's
 *   endpoint), each with `endpointRefusal`.
 *
 * Each refusal answers `{ success: false, error, reasonKey? }` and stores nothing.
 */
import { providerAvailabilityOfSetup, type CloudSignInKind, type ProviderAvailabilityReason, type ProviderSetupShape } from '@nexgile/shared/config/provider-availability'
import { endpointRefusal, type EndpointCheckOptions, type EndpointRefusal } from './endpoint-check.ts'
import { SIGNIN_NOT_OFFERED_MESSAGE } from './signin-policy.ts'

/** RUN-11's input limits. */
export const PROVIDER_LIMITS = Object.freeze({
  /** An API key, token or access key, in UTF-8 bytes. */
  credentialBytes: 4 * 1024,
  /** A pasted Vertex AI service-account JSON, in UTF-8 bytes. */
  serviceAccountJsonBytes: 64 * 1024,
  /** A connection's name, in characters. */
  nameChars: 100,
  /** Connections in one workspace. */
  connections: 100,
})

export const TOO_LONG_MESSAGE = 'This value is too long.'
export const TOO_MANY_CONNECTIONS_MESSAGE = 'This workspace has the most connections it can hold.'
export const KEY_FILE_MESSAGE = 'Paste the service account JSON instead.'
export const ENVIRONMENT_AUTH_MESSAGE = 'Not available in the cloud; use an API key or access keys.'
export const LOCAL_CREDENTIAL_FILE_MESSAGE = 'Not available in the cloud: this provider signs in with a file on your own computer.'
export const LOCAL_DEFAULT_MESSAGE = 'This provider\'s default address is on your own computer: enter its public https:// address.'
export const NOT_IN_EDITION_MESSAGE = 'This provider is not available in this edition.'
export const UNKNOWN_PROVIDER_MESSAGE = 'This provider is not available in the cloud.'
export const AWS_REGION_MESSAGE = 'Enter an AWS region such as us-east-1.'
export const VERTEX_REGION_MESSAGE = 'Enter a Google Cloud region such as us-central1, or global, us or eu.'
export const FOUNDRY_RESOURCE_MESSAGE = 'Enter the Foundry resource name or its https:// address.'

export interface ProviderRefusal {
  /** The log and metric code (`too_long`, `key_file`, `environment_auth`, an address reason, …). */
  reason: string
  message: string
  /** The `cloud.*` key WEB-06 words it with, when there is one. */
  reasonKey?: string
  /** The field it is about (`credential`, `baseUrl`, `vertex.keyFile`, …), for the log line. */
  field?: string
  /** An address refusal's host. */
  host?: string | null
}

const AVAILABILITY_MESSAGES: Record<ProviderAvailabilityReason, string> = {
  'cloud.ai.localAddress': LOCAL_DEFAULT_MESSAGE,
  'cloud.ai.environmentAuth': ENVIRONMENT_AUTH_MESSAGE,
  'cloud.ai.localCredentialFile': LOCAL_CREDENTIAL_FILE_MESSAGE,
  'cloud.ai.signInNotOffered': SIGNIN_NOT_OFFERED_MESSAGE,
  'cloud.ai.notInEdition': NOT_IN_EDITION_MESSAGE,
  'cloud.ai.unknownProvider': UNKNOWN_PROVIDER_MESSAGE,
}

const AVAILABILITY_CODES: Record<ProviderAvailabilityReason, string> = {
  'cloud.ai.localAddress': 'local_default',
  'cloud.ai.environmentAuth': 'environment_auth',
  'cloud.ai.localCredentialFile': 'local_credential_file',
  'cloud.ai.signInNotOffered': 'signin_not_offered',
  'cloud.ai.notInEdition': 'not_in_edition',
  'cloud.ai.unknownProvider': 'unknown_provider',
}

/** AWS region names (`us-east-1`, `us-gov-west-1`, `ap-southeast-4`). */
const AWS_REGION = /^[a-z]{2}(?:-gov|-iso[a-z]?)?-[a-z]+-\d{1,2}$/
/** Google Cloud region names (`us-central1`, `northamerica-northeast2`), `global`, and the multi-regions `us` and `eu`. */
const VERTEX_REGION = /^(?:global|us|eu|[a-z]+-[a-z]+\d{1,2})$/
/** A Foundry resource name, as Azure allows it (`provider-catalog.ts`'s own rule). */
const FOUNDRY_RESOURCE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?$/

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
const bytes = (value: string) => Buffer.byteLength(value, 'utf8')

/** What the checks ask about the workspace and the runner. */
export interface SetupCheckContext {
  /** The stored connection of a slug, or null. */
  connection(slug: string): Record<string, unknown> | null
  /** How many connections the workspace has. */
  connectionCount(): number
  /** The sign-ins offered now (`enabledSignIns()`). */
  enabledSignIns(): ReadonlySet<CloudSignInKind>
  endpoint: EndpointCheckOptions
}

function tooLong(field: string): ProviderRefusal {
  return { reason: 'too_long', message: TOO_LONG_MESSAGE, field }
}

/** A credential field over 4 KiB (or a JSON over 64 KiB), or null. */
function sizeRefusal(fields: Array<[string, unknown, number]>): ProviderRefusal | null {
  for (const [field, value, max] of fields) {
    if (value === undefined || value === null) continue
    if (typeof value !== 'string' || bytes(value) > max) return tooLong(field)
  }
  return null
}

/** The address fields of a setup, a test or a connection, by name. */
export function addressFields(input: Record<string, unknown>): Array<[string, string]> {
  const options = record(input.providerOptions)
  const out: Array<[string, string]> = []
  const add = (field: string, value: unknown) => {
    const url = text(value)
    if (url !== undefined) out.push([field, url])
  }
  add('baseUrl', input.baseUrl)
  add('providerOptions.anthropic.baseUrl', record(options.anthropic).baseUrl)
  add('providerOptions.mistral.codestralBaseUrl', record(options.mistral).codestralBaseUrl)
  add('providerOptions.bedrock.vpcEndpoint', record(options.bedrock).vpcEndpoint)
  add('foundry.baseUrl', record(input.foundry).baseUrl)
  return out
}

function addressRefusal(field: string, refusal: EndpointRefusal): ProviderRefusal {
  return { reason: refusal.reason, message: refusal.message, reasonKey: refusal.reasonKey, field, host: refusal.host }
}

/** Server files, region names and Foundry's resource: refusals that need no network. */
function shapeRefusal(input: Record<string, unknown>): ProviderRefusal | null {
  const vertex = record(input.vertex)
  if (text(vertex.keyFile) !== undefined) return { reason: 'key_file', message: KEY_FILE_MESSAGE, field: 'vertex.keyFile' }
  if (text(input.credentialsPath) !== undefined) {
    return { reason: 'local_credential_file', message: LOCAL_CREDENTIAL_FILE_MESSAGE, reasonKey: 'cloud.ai.localCredentialFile', field: 'credentialsPath' }
  }
  const regions: Array<[string, unknown, RegExp, string]> = [
    ['awsRegion', input.awsRegion, AWS_REGION, AWS_REGION_MESSAGE],
    ['providerOptions.bedrock.region', record(record(input.providerOptions).bedrock).region, AWS_REGION, AWS_REGION_MESSAGE],
    ['vertex.region', vertex.region, VERTEX_REGION, VERTEX_REGION_MESSAGE],
  ]
  for (const [field, value, pattern, message] of regions) {
    if (value === undefined || value === null || value === '') continue
    if (typeof value !== 'string' || !pattern.test(value.trim())) return { reason: 'invalid_region', message, field }
  }
  const resource = record(input.foundry).resource
  if (resource !== undefined && resource !== null && resource !== '' && (typeof resource !== 'string' || !FOUNDRY_RESOURCE.test(resource.trim()))) {
    return { reason: 'invalid_resource', message: FOUNDRY_RESOURCE_MESSAGE, field: 'foundry.resource' }
  }
  return null
}

async function addressesRefusal(input: Record<string, unknown>, ctx: SetupCheckContext): Promise<ProviderRefusal | null> {
  for (const [field, url] of addressFields(input)) {
    const refused = await endpointRefusal(url, ctx.endpoint)
    if (refused) return addressRefusal(field, refused)
  }
  return null
}

function availabilityRefusal(shape: ProviderSetupShape, signIns: ReadonlySet<CloudSignInKind>): ProviderRefusal | null {
  const availability = providerAvailabilityOfSetup(shape, 'cloud', signIns)
  if (availability.available) return null
  return { reason: AVAILABILITY_CODES[availability.reasonKey], message: AVAILABILITY_MESSAGES[availability.reasonKey], reasonKey: availability.reasonKey }
}

const ALL_SIGN_INS: ReadonlySet<CloudSignInKind> = new Set(['claude', 'chatgpt', 'copilot'])

/** The provider row's input from a setup request or a stored connection. */
export function setupShapeOf(input: Record<string, unknown>, stored: Record<string, unknown> | null): ProviderSetupShape {
  const foundry = record(input.foundry)
  const baseUrl = input.baseUrl !== undefined ? input.baseUrl : stored?.baseUrl
  const bedrockAuthMethod = text(input.bedrockAuthMethod) ?? (input.authType === 'environment' ? 'environment' : undefined)
  return {
    ...(typeof input.slug === 'string' ? { slug: input.slug } : {}),
    ...(text(input.providerPreset) ? { providerPreset: text(input.providerPreset)! } : {}),
    ...(text(input.piAuthProvider) ? { piAuthProvider: text(input.piAuthProvider)! } : {}),
    ...(typeof baseUrl === 'string' ? { baseUrl } : {}),
    ...(input.customEndpoint ? { customEndpoint: input.customEndpoint } : {}),
    ...(bedrockAuthMethod ? { bedrockAuthMethod } : {}),
    ...(typeof foundry.auth === 'string' ? { foundry: { auth: foundry.auth } } : {}),
    ...(text(input.credentialsPath) ? { credentialsPath: text(input.credentialsPath)! } : {}),
  }
}

/** Whether `slug` would add a connection the workspace has no room for. */
function noRoom(slug: unknown, ctx: SetupCheckContext): ProviderRefusal | null {
  if (typeof slug === 'string' && ctx.connection(slug)) return null
  return ctx.connectionCount() >= PROVIDER_LIMITS.connections ? { reason: 'too_many_connections', message: TOO_MANY_CONNECTIONS_MESSAGE } : null
}

/**
 * The sign-ins a request may name: those offered now, or every one when it changes a stored connection without a
 * new token (a connection that already holds tokens keeps working while a sign-in is off).
 */
function signInsFor(stored: Record<string, unknown> | null, newToken: boolean, ctx: SetupCheckContext): ReadonlySet<CloudSignInKind> {
  return stored && !newToken ? ALL_SIGN_INS : ctx.enabledSignIns()
}

/** `settings:setupLlmConnection`. */
export async function setupRefusal(setupArg: unknown, ctx: SetupCheckContext): Promise<ProviderRefusal | null> {
  const setup = record(setupArg)
  const iam = record(setup.iamCredentials)
  const size = sizeRefusal([
    ['credential', setup.credential, PROVIDER_LIMITS.credentialBytes],
    ['iamCredentials.accessKeyId', iam.accessKeyId, PROVIDER_LIMITS.credentialBytes],
    ['iamCredentials.secretAccessKey', iam.secretAccessKey, PROVIDER_LIMITS.credentialBytes],
    ['iamCredentials.sessionToken', iam.sessionToken, PROVIDER_LIMITS.credentialBytes],
    ['vertexCredentialsJson', setup.vertexCredentialsJson, PROVIDER_LIMITS.serviceAccountJsonBytes],
    ['foundryServicePrincipalJson', setup.foundryServicePrincipalJson, PROVIDER_LIMITS.serviceAccountJsonBytes],
  ])
  if (size) return size
  const shape = shapeRefusal(setup)
  if (shape) return shape
  const stored = typeof setup.slug === 'string' ? ctx.connection(setup.slug) : null
  const room = noRoom(setup.slug, ctx)
  if (room) return room
  const newToken = text(setup.credential) !== undefined
  const availability = availabilityRefusal(setupShapeOf(setup, stored), signInsFor(stored, newToken, ctx))
  if (availability) return availability
  return addressesRefusal(setup, ctx)
}

/** `settings:testLlmConnectionSetup`. */
export async function setupTestRefusal(paramsArg: unknown, ctx: SetupCheckContext): Promise<ProviderRefusal | null> {
  const params = record(paramsArg)
  const size = sizeRefusal([['apiKey', params.apiKey, PROVIDER_LIMITS.credentialBytes]])
  if (size) return size
  const shape = shapeRefusal(params)
  if (shape) return shape
  const stored = typeof params.connectionSlug === 'string' ? ctx.connection(params.connectionSlug) : null
  const availability = availabilityRefusal(setupShapeOf({ ...params, slug: params.connectionSlug }, stored), signInsFor(stored, false, ctx))
  if (availability) return availability
  return addressesRefusal(params, ctx)
}

/** `LLM_Connection:listProviderModels`. */
export async function listModelsRefusal(paramsArg: unknown, ctx: SetupCheckContext): Promise<ProviderRefusal | null> {
  const params = record(paramsArg)
  const size = sizeRefusal([['apiKey', params.apiKey, PROVIDER_LIMITS.credentialBytes]])
  if (size) return size
  const stored = typeof params.connectionSlug === 'string' ? ctx.connection(params.connectionSlug) : null
  const availability = availabilityRefusal(setupShapeOf({ providerPreset: params.providerPreset, baseUrl: params.baseUrl ?? '' }, null), stored ? ALL_SIGN_INS : ctx.enabledSignIns())
  if (availability) return availability
  return addressesRefusal({ baseUrl: params.baseUrl }, ctx)
}

/** `LLM_Connection:save`: a whole connection. */
export async function saveRefusal(connectionArg: unknown, ctx: SetupCheckContext): Promise<ProviderRefusal | null> {
  const connection = record(connectionArg)
  if (typeof connection.name === 'string' && connection.name.trim().length > PROVIDER_LIMITS.nameChars) return tooLong('name')
  const shape = shapeRefusal(connection)
  if (shape) return shape
  const stored = typeof connection.slug === 'string' ? ctx.connection(connection.slug) : null
  const room = noRoom(connection.slug, ctx)
  if (room) return room
  const availability = availabilityRefusal(setupShapeOf(connection, null), signInsFor(stored, false, ctx))
  if (availability) return availability
  return addressesRefusal(connection, ctx)
}

/** `LLM_Connection:duplicate`: a new connection with the source's sign-in. */
export function duplicateRefusal(name: unknown, ctx: SetupCheckContext): ProviderRefusal | null {
  if (typeof name === 'string' && name.trim().length > PROVIDER_LIMITS.nameChars) return tooLong('name')
  return noRoom(undefined, ctx)
}
