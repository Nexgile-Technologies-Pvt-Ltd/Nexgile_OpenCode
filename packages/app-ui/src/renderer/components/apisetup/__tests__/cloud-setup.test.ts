/**
 * The provider form's own checks in the cloud (WEB-06 steps 2 to 4, `cloud-setup.ts`): Save waits for a key and a
 * required address, refuses an address a hosted runner cannot use (RUN-11's `checkCloudEndpointUrl`, with the local
 * stack's addresses in development builds) and values over RUN-11's limits; a saved connection that cannot work from
 * a hosted runner says why; the runner's policy is read when it has the channel. On the desktop nothing changes.
 */
import { describe, expect, test } from 'bun:test'
import {
  CLOUD_FORM_LIMITS,
  cloudFormCheck,
  cloudUrlProblem,
  connectionCloudProblem,
  connectionNameTooLong,
  credentialTooLong,
  DEFAULT_PROVIDER_POLICY,
  isOrgManagedConnection,
  normalisePolicy,
  PROVIDER_POLICY_CHANNEL,
  readCloudProviderPolicy,
  serviceAccountJsonTooLong,
  URL_TOO_LONG_KEY,
  utf8Length,
  type CloudFormInput,
} from '../cloud-setup'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'

const DEV_HOSTS = ['127.0.0.1:4120', 'host.docker.internal:4120']

function form(overrides: Partial<CloudFormInput> = {}): CloudFormInput {
  return {
    host: 'cloud',
    allowHosts: [],
    baseUrlShown: false,
    needsAddress: false,
    baseUrl: '',
    keyRequired: true,
    keyMasked: false,
    apiKey: 'sk-test',
    ...overrides,
  }
}

describe('cloudUrlProblem', () => {
  test('the addresses a hosted runner cannot use are named with RUN-11\'s reason keys', () => {
    expect(cloudUrlProblem('http://localhost:1234/v1', 'cloud')).toBe('cloud.ai.url.localAddress')
    expect(cloudUrlProblem('http://127.0.0.1:11434', 'cloud')).toBe('cloud.ai.url.localAddress')
    expect(cloudUrlProblem('https://10.0.0.4/v1', 'cloud')).toBe('cloud.ai.url.privateAddress')
    expect(cloudUrlProblem('https://192.168.1.20/v1', 'cloud')).toBe('cloud.ai.url.privateAddress')
    expect(cloudUrlProblem('http://api.example.com/v1', 'cloud')).toBe('cloud.ai.url.notHttps')
    expect(cloudUrlProblem('not a url', 'cloud')).toBe('cloud.ai.url.invalid')
    expect(cloudUrlProblem('https://api.deepseek.com', 'cloud')).toBeNull()
  })

  test('an address over 2,048 characters says so before anything else', () => {
    const long = `https://api.example.com/${'a'.repeat(2048)}`
    expect(cloudUrlProblem(long, 'cloud')).toBe(URL_TOO_LONG_KEY)
    expect(cloudUrlProblem(`https://api.example.com/${'a'.repeat(2048 - 'https://api.example.com/'.length)}`, 'cloud')).toBeNull()
  })

  test('development builds accept the local stack\'s model addresses, and only those', () => {
    expect(cloudUrlProblem('http://127.0.0.1:4120/v1', 'cloud', DEV_HOSTS)).toBeNull()
    expect(cloudUrlProblem('http://host.docker.internal:4120/v1', 'cloud', DEV_HOSTS)).toBeNull()
    expect(cloudUrlProblem('http://127.0.0.1:4121/v1', 'cloud', DEV_HOSTS)).toBe('cloud.ai.url.localAddress')
    expect(cloudUrlProblem('http://127.0.0.1:4120/v1', 'cloud')).toBe('cloud.ai.url.localAddress')
  })

  test('nothing on the desktop or for an empty address', () => {
    expect(cloudUrlProblem('http://localhost:1234/v1', 'desktop')).toBeNull()
    expect(cloudUrlProblem('   ', 'cloud')).toBeNull()
  })
})

describe('the limits', () => {
  test('a credential over 4 KiB in UTF-8 bytes is too long in the cloud, never on the desktop', () => {
    const atLimit = 'k'.repeat(CLOUD_FORM_LIMITS.credentialBytes)
    expect(credentialTooLong(atLimit, 'cloud')).toBe(false)
    expect(credentialTooLong(`${atLimit}k`, 'cloud')).toBe(true)
    expect(credentialTooLong(`${atLimit}k`, 'desktop')).toBe(false)
    // Bytes, not characters: 2,049 two-byte characters are over
    expect(utf8Length('é')).toBe(2)
    expect(credentialTooLong('é'.repeat(2049), 'cloud')).toBe(true)
    // Spaces around a pasted key do not count
    expect(credentialTooLong(`  ${atLimit}\n`, 'cloud')).toBe(false)
  })

  test('a service account JSON over 64 KiB and a name over 100 characters are too long in the cloud', () => {
    expect(serviceAccountJsonTooLong('x'.repeat(CLOUD_FORM_LIMITS.serviceAccountJsonBytes), 'cloud')).toBe(false)
    expect(serviceAccountJsonTooLong('x'.repeat(CLOUD_FORM_LIMITS.serviceAccountJsonBytes + 1), 'cloud')).toBe(true)
    expect(serviceAccountJsonTooLong('x'.repeat(CLOUD_FORM_LIMITS.serviceAccountJsonBytes + 1), 'desktop')).toBe(false)
    expect(connectionNameTooLong('n'.repeat(100), 'cloud')).toBe(false)
    expect(connectionNameTooLong('n'.repeat(101), 'cloud')).toBe(true)
    expect(connectionNameTooLong('n'.repeat(101), 'desktop')).toBe(false)
  })
})

describe('cloudFormCheck', () => {
  test('a key and an address it can use: Save may send', () => {
    expect(cloudFormCheck(form())).toMatchObject({ canSubmit: true, urlProblem: null, keyMissing: false })
    expect(cloudFormCheck(form({ baseUrlShown: true, needsAddress: true, baseUrl: 'https://llm.example.com/v1' })).canSubmit).toBe(true)
  })

  test('an empty key or a required address left empty keeps Save disabled', () => {
    expect(cloudFormCheck(form({ apiKey: '  ' }))).toMatchObject({ canSubmit: false, keyMissing: true })
    expect(cloudFormCheck(form({ baseUrlShown: true, needsAddress: true, baseUrl: '' }))).toMatchObject({ canSubmit: false, addressMissing: true })
    // A provider whose key is optional (LiteLLM) and an edit that keeps the stored key
    expect(cloudFormCheck(form({ apiKey: '', keyRequired: false })).canSubmit).toBe(true)
    expect(cloudFormCheck(form({ apiKey: '', keyMasked: true })).canSubmit).toBe(true)
  })

  test('an address the cloud refuses keeps Save disabled with its reason', () => {
    const check = cloudFormCheck(form({ baseUrlShown: true, needsAddress: true, baseUrl: 'http://localhost:1234/v1' }))
    expect(check).toMatchObject({ canSubmit: false, urlProblem: 'cloud.ai.url.localAddress' })
    // The field off screen: its value is not checked
    expect(cloudFormCheck(form({ baseUrlShown: false, baseUrl: 'http://localhost:1234/v1' })).canSubmit).toBe(true)
    expect(cloudFormCheck(form({ baseUrlShown: true, baseUrl: 'http://127.0.0.1:4120/v1', allowHosts: DEV_HOSTS })).canSubmit).toBe(true)
  })

  test('a value over a limit keeps Save disabled; a masked key is not checked', () => {
    const tooLong = 'k'.repeat(CLOUD_FORM_LIMITS.credentialBytes + 1)
    expect(cloudFormCheck(form({ apiKey: tooLong }))).toMatchObject({ canSubmit: false, keyTooLong: true })
    expect(cloudFormCheck(form({ apiKey: tooLong, keyMasked: true }))).toMatchObject({ canSubmit: true, keyTooLong: false })
    expect(cloudFormCheck(form({ otherCredentials: ['AKIA', tooLong] }))).toMatchObject({ canSubmit: false, otherCredentialTooLong: true })
    expect(cloudFormCheck(form({ serviceAccountJson: 'x'.repeat(CLOUD_FORM_LIMITS.serviceAccountJsonBytes + 1) }))).toMatchObject({ canSubmit: false, serviceAccountJsonTooLong: true })
  })

  test('on the desktop every check passes, as before', () => {
    const check = cloudFormCheck(form({
      host: 'desktop',
      apiKey: '',
      baseUrlShown: true,
      needsAddress: true,
      baseUrl: 'http://localhost:1234/v1',
      otherCredentials: ['k'.repeat(10_000)],
    }))
    expect(check).toEqual({ canSubmit: true, urlProblem: null, keyMissing: false, addressMissing: false, keyTooLong: false, otherCredentialTooLong: false, serviceAccountJsonTooLong: false })
  })
})

describe('connectionCloudProblem', () => {
  test('a connection a hosted runner cannot use says why; an ordinary key connection does not', () => {
    expect(connectionCloudProblem({ slug: 'deepseek', authType: 'api_key', providerPreset: 'deepseek', piAuthProvider: 'deepseek' }, 'cloud')).toBeNull()
    expect(connectionCloudProblem({ slug: 'lm', authType: 'api_key', providerPreset: 'lmstudio', baseUrl: 'http://localhost:1234/v1' }, 'cloud')).toBe('cloud.ai.url.localAddress')
    expect(connectionCloudProblem({ slug: 'qwen', authType: 'api_key', providerPreset: 'qwen-code', piAuthProvider: 'qwen-code' }, 'cloud')).toBe('cloud.ai.localCredentialFile')
    expect(connectionCloudProblem({ slug: 'inhouse', authType: 'api_key', providerPreset: 'custom', baseUrl: 'https://10.1.2.3/v1' }, 'cloud')).toBe('cloud.ai.url.privateAddress')
  })

  test('Bedrock with the machine\'s AWS profile is desktop only; with access keys it works', () => {
    expect(connectionCloudProblem({ slug: 'b1', authType: 'environment', piAuthProvider: 'amazon-bedrock' }, 'cloud')).toBe('cloud.ai.environmentAuth')
    expect(connectionCloudProblem({ slug: 'b2', authType: 'iam_credentials', piAuthProvider: 'amazon-bedrock' }, 'cloud')).toBeNull()
  })

  test('a sign-in never shows a problem (its tokens keep working), nor does anything on the desktop', () => {
    expect(connectionCloudProblem({ slug: 'claude-max', authType: 'oauth', providerPreset: 'claude-max' }, 'cloud')).toBeNull()
    expect(connectionCloudProblem({ slug: 'chatgpt-plus', authType: 'oauth' }, 'cloud')).toBeNull()
    expect(connectionCloudProblem({ slug: 'lm', authType: 'api_key', providerPreset: 'lmstudio', baseUrl: 'http://localhost:1234/v1' }, 'desktop')).toBeNull()
  })
})

describe('the runner\'s provider policy', () => {
  test('the channel name is RUN-11\'s', () => {
    expect(PROVIDER_POLICY_CHANNEL).toBe(RPC_CHANNELS.cloudWorkspace.GET_PROVIDER_POLICY)
  })

  test('read when the runner has the channel, normalised', async () => {
    const api = {
      isChannelAvailable: (channel: string) => channel === PROVIDER_POLICY_CHANNEL,
      getCloudProviderPolicy: async () => ({ enabledSignIns: ['copilot', 'claude', 'claude', 'other'], allowWorkspaceConnections: false, orgConnectionSlugs: ['org-1', 3], aiSettingsVersion: 4 }),
    }
    expect(await readCloudProviderPolicy(api)).toEqual({ enabledSignIns: ['claude', 'copilot'], allowWorkspaceConnections: false, orgConnectionSlugs: ['org-1'], aiSettingsVersion: 4 })
  })

  test('WEB-17: a connection the organisation shares is read only in the cloud, by the runner\'s list or its org- slug', () => {
    const policy = { orgConnectionSlugs: ['org-acme-openai'] }
    expect(isOrgManagedConnection('org-acme-openai', 'cloud', policy)).toBe(true)
    // Before the policy read answers, the prefix the runner keeps for them is enough
    expect(isOrgManagedConnection('org-acme-openai', 'cloud', { orgConnectionSlugs: [] })).toBe(true)
    expect(isOrgManagedConnection('mine', 'cloud', policy)).toBe(false)
    expect(isOrgManagedConnection('organic', 'cloud', policy)).toBe(false)
    // On the desktop a connection named "Org …" is the person's own
    expect(isOrgManagedConnection('org-acme-openai', 'desktop', policy)).toBe(false)
  })

  test('the default when the runner has no such channel, the read fails, or there is no client', async () => {
    let asked = false
    const without = { isChannelAvailable: () => false, getCloudProviderPolicy: async () => { asked = true; return {} } }
    expect(await readCloudProviderPolicy(without)).toEqual({ ...DEFAULT_PROVIDER_POLICY })
    expect(asked).toBe(false)
    const failing = { isChannelAvailable: () => true, getCloudProviderPolicy: async () => { throw new Error('Connection lost') } }
    expect(await readCloudProviderPolicy(failing)).toEqual({ ...DEFAULT_PROVIDER_POLICY })
    expect(await readCloudProviderPolicy(undefined)).toEqual({ ...DEFAULT_PROVIDER_POLICY })
    expect(normalisePolicy(null)).toEqual({ ...DEFAULT_PROVIDER_POLICY })
  })
})
