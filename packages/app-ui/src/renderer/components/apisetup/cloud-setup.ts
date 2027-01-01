/**
 * The provider screens in the cloud (WEB-06): what a hosted runner can use, asked of RUN-11's
 * `providerAvailability` and `checkCloudEndpointUrl` (this file keeps no copy of their rules), the policy the
 * runner answers at run time, and the form's own checks of RUN-11's limits.
 *
 * On the desktop (`providerHost` `'desktop'`) every helper here answers "available" and "no problem", so the
 * desktop's lists and forms do not change.
 */
import { useEffect, useState } from 'react'
import {
  providerAvailability,
  providerAvailabilityOfSetup,
  signInOfSlug,
  type CloudProviderPolicy,
  type CloudSignInKind,
  type ProviderAvailability,
  type ProviderAvailabilityInput,
  type ProviderHostKind,
} from '@config/provider-availability'
import { checkCloudEndpointUrl, CLOUD_ENDPOINT_URL_MAX_LENGTH, type CloudEndpointUrlReason } from '@config/cloud-endpoint-url'
import { bedrockAuthMethodOf, type BedrockProviderOptions } from '@config/provider-options'
import { isOrgConnectionSlug } from '@config/org-ai-connections'

/** RUN-11's runner channel; offered by a cloud runner only. */
export const PROVIDER_POLICY_CHANNEL = 'cloud-workspace:get-provider-policy'

/** What the screens assume before the runner answered, and on a runner that has no policy channel. */
export const DEFAULT_PROVIDER_POLICY: Readonly<CloudProviderPolicy> = Object.freeze({
  enabledSignIns: [],
  allowWorkspaceConnections: true,
  orgConnectionSlugs: [],
  aiSettingsVersion: 0,
})

/**
 * RUN-11's limits as the form checks them before sending, with the runner's numbers (`PROVIDER_LIMITS`,
 * apps/cloud-runner/src/providers/setup-checks.ts; a test compares the two), so a file pasted by mistake never
 * travels to the runner. The runner's own refusal still wins.
 */
export const CLOUD_FORM_LIMITS = Object.freeze({
  /** An API key, token or access key, in UTF-8 bytes. */
  credentialBytes: 4 * 1024,
  /** A pasted Vertex AI service-account JSON, in UTF-8 bytes. */
  serviceAccountJsonBytes: 64 * 1024,
  /** A connection's name, in characters. */
  nameChars: 100,
})

/** The key a value over one of {@link CLOUD_FORM_LIMITS} shows. */
export const TOO_LONG_KEY = 'cloud.ai.error.tooLong'

/** The key a base URL over {@link CLOUD_ENDPOINT_URL_MAX_LENGTH} characters shows. */
export const URL_TOO_LONG_KEY = 'cloud.ai.url.tooLong'

/** The hint under a base URL the cloud refuses. */
export const URL_HINT_KEY = 'cloud.ai.url.hint'

const encoder = new TextEncoder()

/** The length of `text` in UTF-8 bytes. */
export function utf8Length(text: string): number {
  return encoder.encode(text).length
}

/** Whether a credential (key, token, access key) is over the cloud's limit; never on the desktop. */
export function credentialTooLong(value: string | undefined, host: ProviderHostKind): boolean {
  return host === 'cloud' && !!value && utf8Length(value.trim()) > CLOUD_FORM_LIMITS.credentialBytes
}

/** Whether a pasted service-account JSON is over the cloud's limit; never on the desktop. */
export function serviceAccountJsonTooLong(value: string | undefined, host: ProviderHostKind): boolean {
  return host === 'cloud' && !!value && utf8Length(value.trim()) > CLOUD_FORM_LIMITS.serviceAccountJsonBytes
}

/** Whether a connection's name is over the cloud's limit; never on the desktop. */
export function connectionNameTooLong(value: string | undefined, host: ProviderHostKind): boolean {
  return host === 'cloud' && !!value && value.trim().length > CLOUD_FORM_LIMITS.nameChars
}

export type CloudUrlProblem = CloudEndpointUrlReason | typeof URL_TOO_LONG_KEY

/**
 * Why a hosted runner cannot use `url` (the key to show under the field), or null: RUN-11's
 * `checkCloudEndpointUrl`, with the local stack's model addresses accepted in development builds (`allowHosts`), and
 * `cloud.ai.url.tooLong` first for an address over 2,048 characters. Null on the desktop and for an empty address
 * (a required address is the form's own check).
 */
export function cloudUrlProblem(url: string, host: ProviderHostKind, allowHosts: readonly string[] = []): CloudUrlProblem | null {
  if (host !== 'cloud') return null
  const value = url.trim()
  if (!value) return null
  if (value.length > CLOUD_ENDPOINT_URL_MAX_LENGTH) return URL_TOO_LONG_KEY
  const check = checkCloudEndpointUrl(value, { allowHosts })
  return check.ok ? null : check.reasonKey
}

/** What the key form holds, for {@link cloudFormCheck}. */
export interface CloudFormInput {
  host: ProviderHostKind
  allowHosts?: readonly string[]
  /** The base URL field is on screen */
  baseUrlShown: boolean
  /** The provider has no address the runner can use without one (LiteLLM, LM Studio, OpenAI compatible) */
  needsAddress: boolean
  baseUrl: string
  /** The provider needs a key (not LiteLLM's optional one, not a keyless one) */
  keyRequired: boolean
  /** Editing: the stored key shows masked and is kept */
  keyMasked: boolean
  apiKey: string
  /** Other credentials of the form (a Bedrock API key, AWS access keys) */
  otherCredentials?: readonly string[]
  /** A pasted Vertex AI service-account JSON */
  serviceAccountJson?: string
}

export interface CloudFormCheck {
  canSubmit: boolean
  /** The key to show under the base URL */
  urlProblem: CloudUrlProblem | null
  keyMissing: boolean
  addressMissing: boolean
  keyTooLong: boolean
  otherCredentialTooLong: boolean
  serviceAccountJsonTooLong: boolean
}

/**
 * The key form's checks in the cloud (WEB-06 steps 3 and 4): Save is disabled with an empty key or required address,
 * an address a hosted runner cannot use, or a value over RUN-11's limits. On the desktop it always may send.
 */
export function cloudFormCheck(input: CloudFormInput): CloudFormCheck {
  const cloud = input.host === 'cloud'
  const urlProblem = input.baseUrlShown ? cloudUrlProblem(input.baseUrl, input.host, input.allowHosts) : null
  const keyMissing = cloud && input.keyRequired && !input.keyMasked && !input.apiKey.trim()
  const addressMissing = cloud && input.needsAddress && !input.baseUrl.trim()
  const keyTooLong = !input.keyMasked && credentialTooLong(input.apiKey, input.host)
  const otherCredentialTooLong = (input.otherCredentials ?? []).some(value => credentialTooLong(value, input.host))
  const jsonTooLong = serviceAccountJsonTooLong(input.serviceAccountJson, input.host)
  return {
    canSubmit: !cloud || !(keyMissing || addressMissing || urlProblem || keyTooLong || otherCredentialTooLong || jsonTooLong),
    urlProblem,
    keyMissing,
    addressMissing,
    keyTooLong,
    otherCredentialTooLong,
    serviceAccountJsonTooLong: jsonTooLong,
  }
}

/** {@link providerAvailability} for this host and the sign-ins the runner offers now. */
export function availabilityFor(input: Omit<ProviderAvailabilityInput, 'host' | 'enabledSignIns'>, host: ProviderHostKind, enabledSignIns: ReadonlySet<CloudSignInKind>): ProviderAvailability {
  return providerAvailability({ ...input, host, enabledSignIns })
}

/** The fields of a saved connection that decide its provider row. */
export interface ConnectionShape {
  slug: string
  authType?: string
  providerPreset?: string
  piAuthProvider?: string
  baseUrl?: string | null
  customEndpoint?: unknown
  foundry?: { auth?: string } | null
  credentialsPath?: string
  providerOptions?: { bedrock?: BedrockProviderOptions } | null
}

/**
 * Why a saved connection does not work from a hosted runner (copied by a future import, WEB-06 step 2), as a key, or
 * null: its provider row (RUN-11's `providerAvailabilityOfSetup`), then its address (`checkCloudEndpointUrl`). A
 * sign-in that already holds tokens keeps working while the sign-in is not offered (RUN-11), so it is never flagged.
 * Null on the desktop.
 */
export function connectionCloudProblem(connection: ConnectionShape, host: ProviderHostKind, allowHosts: readonly string[] = []): string | null {
  if (host !== 'cloud' || signInOfSlug(connection.slug)) return null
  const bedrockAuth = connection.piAuthProvider === 'amazon-bedrock' ? bedrockAuthMethodOf(connection.authType, connection.providerOptions?.bedrock) : undefined
  const availability = providerAvailabilityOfSetup({
    slug: connection.slug,
    ...(connection.providerPreset ? { providerPreset: connection.providerPreset } : {}),
    ...(connection.piAuthProvider ? { piAuthProvider: connection.piAuthProvider } : {}),
    ...(connection.baseUrl ? { baseUrl: connection.baseUrl } : {}),
    ...(connection.customEndpoint ? { customEndpoint: connection.customEndpoint } : {}),
    ...(connection.foundry ? { foundry: connection.foundry } : {}),
    ...(connection.credentialsPath ? { credentialsPath: connection.credentialsPath } : {}),
    ...(bedrockAuth ? { bedrockAuthMethod: bedrockAuth } : {}),
  }, host)
  if (!availability.available) return availability.reasonKey
  return connection.baseUrl ? cloudUrlProblem(connection.baseUrl, host, allowHosts) : null
}

/** The policy as the screens read it: always a well-formed answer. */
export function normalisePolicy(value: unknown): CloudProviderPolicy {
  const record = value && typeof value === 'object' ? value as Partial<CloudProviderPolicy> : {}
  const signIns = Array.isArray(record.enabledSignIns)
    ? record.enabledSignIns.filter((kind): kind is CloudSignInKind => kind === 'claude' || kind === 'chatgpt' || kind === 'copilot')
    : []
  return {
    enabledSignIns: [...new Set(signIns)].sort(),
    allowWorkspaceConnections: record.allowWorkspaceConnections !== false,
    orgConnectionSlugs: Array.isArray(record.orgConnectionSlugs) ? record.orgConnectionSlugs.filter((slug): slug is string => typeof slug === 'string') : [],
    aiSettingsVersion: typeof record.aiSettingsVersion === 'number' ? record.aiSettingsVersion : 0,
  }
}

/**
 * Whether the organisation shares this connection with the workspace (WEB-17): listed in the runner's
 * `orgConnectionSlugs`, or named with the `org-` prefix the runner keeps for them (its guard refuses to change any
 * such slug, so the screen offers no change before the policy read answers). Never on the desktop.
 */
export function isOrgManagedConnection(slug: string, host: ProviderHostKind, policy: Pick<CloudProviderPolicy, 'orgConnectionSlugs'>): boolean {
  return host === 'cloud' && (policy.orgConnectionSlugs.includes(slug) || isOrgConnectionSlug(slug))
}

/**
 * Why nobody in front of this screen can add a connection to the workspace, as the text's key, or null when they can.
 * An organisation that keeps connections to its own (WEB-17) comes first: then the workspace's owner cannot add one
 * either, so nobody is sent to them. Always null on the desktop.
 */
export function cannotAddConnectionKey(
  host: ProviderHostKind,
  access: 'owner' | 'editor' | 'viewer',
  policy: Pick<CloudProviderPolicy, 'allowWorkspaceConnections'>,
  /** False for the workspace's owner whose own roles leave its settings out (CTL-3) */
  mayChangeSettings = true,
): 'cloud.ai.orgPolicy.workspaceConnectionsOff' | 'cloud.ai.ownerManages' | 'cloud.ai.rightMissing' | null {
  if (host !== 'cloud') return null
  if (!policy.allowWorkspaceConnections) return 'cloud.ai.orgPolicy.workspaceConnectionsOff'
  if (access !== 'owner') return 'cloud.ai.ownerManages'
  return mayChangeSettings ? null : 'cloud.ai.rightMissing'
}

interface PolicyApi {
  isChannelAvailable?: (channel: string) => boolean
  getCloudProviderPolicy?: () => Promise<unknown>
  onLlmConnectionsChanged?: (callback: () => void) => () => void
}

/** Reads the runner's policy; the default when this runner has no policy channel or the read fails. */
export async function readCloudProviderPolicy(api: PolicyApi | undefined): Promise<CloudProviderPolicy> {
  if (!api || typeof api.isChannelAvailable !== 'function' || !api.isChannelAvailable(PROVIDER_POLICY_CHANNEL) || typeof api.getCloudProviderPolicy !== 'function') {
    return { ...DEFAULT_PROVIDER_POLICY, enabledSignIns: [], orgConnectionSlugs: [] }
  }
  try {
    return normalisePolicy(await api.getCloudProviderPolicy())
  } catch {
    return { ...DEFAULT_PROVIDER_POLICY, enabledSignIns: [], orgConnectionSlugs: [] }
  }
}

/** The last policy read in this page: a screen that mounts again starts from it while it reads the policy again. */
let lastPolicy: CloudProviderPolicy = { ...DEFAULT_PROVIDER_POLICY, enabledSignIns: [], orgConnectionSlugs: [] }

/** Only for tests: forget the last policy read, or start the screens from `policy` (a static render runs no read). */
export function resetCloudProviderPolicyForTests(policy?: unknown): void {
  lastPolicy = policy === undefined ? { ...DEFAULT_PROVIDER_POLICY, enabledSignIns: [], orgConnectionSlugs: [] } : normalisePolicy(policy)
}

/**
 * RUN-11's provider policy, read from the runner each time a provider screen mounts in the cloud (so a sign-in that
 * OPS-16's `cloud.signin` switched off is hidden at the next screen), the last answer meanwhile. On the desktop the
 * default policy, never read.
 *
 * WEB-17: the runner announces the organisation's shared connections and policy with `LLM_Connection:changed` when
 * it applies them, so an open screen reads the policy again then (its `orgConnectionSlugs` and
 * `allowWorkspaceConnections` follow the organisation without a reload). A later read always wins over an earlier one.
 */
export function useCloudProviderPolicy(host: ProviderHostKind): CloudProviderPolicy {
  const [policy, setPolicy] = useState<CloudProviderPolicy>(() => (host === 'cloud' ? lastPolicy : DEFAULT_PROVIDER_POLICY))
  useEffect(() => {
    if (host !== 'cloud' || typeof window === 'undefined') return
    const api = (window as unknown as { electronAPI?: PolicyApi }).electronAPI
    let live = true
    let reads = 0
    const read = () => {
      const read = ++reads
      void readCloudProviderPolicy(api).then((next) => {
        if (read !== reads) return
        lastPolicy = next
        if (live) setPolicy(next)
      })
    }
    read()
    const unsubscribe = typeof api?.onLlmConnectionsChanged === 'function' ? api.onLlmConnectionsChanged(read) : undefined
    return () => {
      live = false
      unsubscribe?.()
    }
  }, [host])
  return policy
}
