/**
 * The runner's AI connection messages in the person's words (WEB-06 step 3, `ai-error-keys.ts`): RUN-11's messages
 * map to their keys by exact text (imported from the runner's own constants, so a change there fails here), its
 * reason keys are worded, any other text is shown as the runner sent it, and the web host applies this to every AI
 * connection answer. A refusal for the person's role on an AI channel says `cloud.ai.ownerManages`.
 */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { KEY_FILE_MESSAGE, TOO_LONG_MESSAGE, TOO_MANY_CONNECTIONS_MESSAGE, PROVIDER_LIMITS } from '../../../../cloud-runner/src/providers/setup-checks'
import { TOO_MANY_TESTS_MESSAGE } from '../../../../cloud-runner/src/providers/test-limiter'
import { SIGNIN_NOT_OFFERED_MESSAGE } from '../../../../cloud-runner/src/providers/signin-policy'
import { askAdminMessage } from '../../../../cloud-runner/src/providers/endpoint-check'
import { MANAGED_CONNECTION_MESSAGE, WORKSPACE_CONNECTIONS_OFF_MESSAGE } from '../../../../cloud-runner/src/providers/org-ai-settings'
import { CLOUD_FORM_LIMITS } from '@/components/apisetup/cloud-setup'
import { AI_RESULT_METHODS, aiErrorCode, aiErrorKey, aiFailureCode, aiRoleRefusalKey, isAiConnectionChannel, ORG_POLICY_MESSAGES, RUNNER_AI_MESSAGES, wordAiError, wordAiResult } from '../ai-error-keys'
import { createWebCrashReporter, type SentryInitOptions, type SentryLike } from '../crash'
import { VIEW_ONLY_TOAST_ID } from '../create-web-host'
import { FakePage, setupHost } from './fakes'

setupI18n()
const t = (key: string) => i18n.t(key)

describe('aiErrorKey', () => {
  test('RUN-11\'s messages map to their keys exactly', () => {
    expect(aiErrorKey(TOO_LONG_MESSAGE)).toBe('cloud.ai.error.tooLong')
    expect(aiErrorKey(TOO_MANY_CONNECTIONS_MESSAGE)).toBe('cloud.ai.error.connectionLimit')
    expect(aiErrorKey(TOO_MANY_TESTS_MESSAGE)).toBe('cloud.ai.error.tooManyTests')
    expect(aiErrorKey(KEY_FILE_MESSAGE)).toBe('cloud.ai.error.pasteServiceAccountJson')
    expect(aiErrorKey(SIGNIN_NOT_OFFERED_MESSAGE)).toBe('cloud.ai.signInNotOffered')
    // The table holds the runner's texts and nothing else
    expect(Object.keys(RUNNER_AI_MESSAGES).sort()).toEqual([TOO_LONG_MESSAGE, TOO_MANY_CONNECTIONS_MESSAGE, TOO_MANY_TESTS_MESSAGE, KEY_FILE_MESSAGE, SIGNIN_NOT_OFFERED_MESSAGE].sort())
  })

  test('only the exact text: a provider\'s own words that contain one are shown as they came', () => {
    expect(aiErrorKey(`${TOO_LONG_MESSAGE} `)).toBeNull()
    expect(aiErrorKey(`Provider said: ${TOO_LONG_MESSAGE}`)).toBeNull()
    expect(aiErrorKey('401 invalid api key')).toBeNull()
    expect(aiErrorKey(undefined)).toBeNull()
    expect(aiErrorKey({ message: TOO_LONG_MESSAGE })).toBeNull()
  })

  test('RUN-11\'s reason keys that need no value are worded; the allow-list refusal keeps the runner\'s words, which name the host', () => {
    expect(aiErrorKey('This address is not reachable from the cloud.', 'cloud.ai.url.privateAddress')).toBe('cloud.ai.url.privateAddress')
    expect(aiErrorKey('x', 'cloud.ai.environmentAuth')).toBe('cloud.ai.environmentAuth')
    const notAllowed = askAdminMessage('example.com')
    expect(notAllowed).toBe('Ask an organisation admin to allow example.com in Settings > Network access.')
    expect(aiErrorKey(notAllowed, 'cloud.ai.url.notAllowed')).toBeNull()
    expect(aiErrorKey('x', 'cloud.ai.somethingElse')).toBeNull()
  })

  test('a request RUN-09\'s gateway refused on the way out is cloud.ai.url.blockedByPolicy', () => {
    expect(aiErrorKey('Proxy response (403) !== 200 when HTTP Tunneling')).toBe('cloud.ai.url.blockedByPolicy')
    // Bun 1.4's fetch (the runner runs on Bun)
    expect(aiErrorKey('Proxy refused to open a tunnel: 403 Forbidden')).toBe('cloud.ai.url.blockedByPolicy')
    expect(aiErrorKey('Proxy refused to open a tunnel: 407 Proxy Authentication Required')).toBeNull()
    expect(aiErrorKey('HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: private_address')).toBe('cloud.ai.url.blockedByPolicy')
  })

  test('every key it gives has English words', () => {
    const keys = [...Object.values(RUNNER_AI_MESSAGES), 'cloud.ai.url.blockedByPolicy', 'cloud.ai.url.privateAddress', 'cloud.ai.url.invalid', 'cloud.ai.url.notHttps', 'cloud.ai.url.localAddress', 'cloud.ai.localAddress', 'cloud.ai.environmentAuth', 'cloud.ai.localCredentialFile', 'cloud.ai.notInEdition', 'cloud.ai.unknownProvider']
    for (const key of keys) expect(i18n.exists(key), key).toBe(true)
  })

  test('the form checks RUN-11\'s limits with the runner\'s numbers', () => {
    expect(CLOUD_FORM_LIMITS.credentialBytes).toBe(PROVIDER_LIMITS.credentialBytes)
    expect(CLOUD_FORM_LIMITS.serviceAccountJsonBytes).toBe(PROVIDER_LIMITS.serviceAccountJsonBytes)
    expect(CLOUD_FORM_LIMITS.nameChars).toBe(PROVIDER_LIMITS.nameChars)
  })
})

describe('wordAiResult and wordAiError', () => {
  test('a refusal\'s error is worded; its other fields stay; a success or another error is unchanged', () => {
    expect(wordAiResult({ success: false, error: TOO_MANY_TESTS_MESSAGE }, t)).toEqual({ success: false, error: 'Too many connection tests. Try again in a few minutes.' })
    expect(wordAiResult({ success: false, error: 'x', reasonKey: 'cloud.ai.url.privateAddress' }, t)).toEqual({ success: false, error: i18n.t('cloud.ai.url.privateAddress'), reasonKey: 'cloud.ai.url.privateAddress' })
    const provider = { success: false, error: '401 invalid api key' }
    expect(wordAiResult(provider, t)).toBe(provider)
    const ok = { success: true }
    expect(wordAiResult(ok, t)).toBe(ok)
    expect(wordAiResult(null, t)).toBeNull()
  })

  test('a thrown sign-in refusal keeps its code', () => {
    const thrown = Object.assign(new Error(SIGNIN_NOT_OFFERED_MESSAGE), { code: 'NOT_OFFERED_IN_CLOUD' })
    expect(wordAiError(thrown, t)).toMatchObject({ message: i18n.t('cloud.ai.signInNotOffered'), code: 'NOT_OFFERED_IN_CLOUD' })
    const other = new Error('Connection lost')
    expect(wordAiError(other, t)).toBe(other)
  })
})

describe('the web host words every AI connection answer', () => {
  test('each AI method\'s refusal reaches the screen worded; other answers pass through', async () => {
    const { api, client } = setupHost({ kind: 'cloud-runner' })
    const answers: Record<string, unknown> = {
      [RPC_CHANNELS.settings.SETUP_LLM_CONNECTION]: { success: false, error: TOO_MANY_CONNECTIONS_MESSAGE },
      [RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP]: { success: false, error: TOO_MANY_TESTS_MESSAGE },
      [RPC_CHANNELS.llmConnections.SAVE]: { success: false, error: TOO_LONG_MESSAGE },
      [RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS]: { success: false, error: 'x', reasonKey: 'cloud.ai.url.localAddress' },
      [RPC_CHANNELS.llmConnections.TEST]: { success: false, error: '401 invalid api key' },
    }
    for (const [channel, answer] of Object.entries(answers)) client.answers.set(channel, answer)
    const a = api as unknown as Record<string, (...args: unknown[]) => Promise<{ error?: string }>>
    expect((await a.setupLlmConnection!({}))?.error).toBe(i18n.t('cloud.ai.error.connectionLimit'))
    expect((await a.testLlmConnectionSetup!({}))?.error).toBe(i18n.t('cloud.ai.error.tooManyTests'))
    expect((await a.saveLlmConnection!({}))?.error).toBe(i18n.t('cloud.ai.error.tooLong'))
    expect((await a.listProviderModels!({}))?.error).toBe(i18n.t('cloud.ai.url.localAddress'))
    expect((await a.testLlmConnection!('slug'))?.error).toBe('401 invalid api key')
    for (const method of AI_RESULT_METHODS) expect(typeof a[method], method).toBe('function')
  })

  test('a refusal for the person\'s role on an AI channel says only the owner changes AI connections; elsewhere the general words', async () => {
    const page = new FakePage()
    const { api, client } = setupHost({ kind: 'cloud-runner', page })
    client.invoke = (() => Promise.reject(Object.assign(new Error('Your workspace role cannot use this channel (it needs owner).'), { code: 'FORBIDDEN_ROLE' }))) as typeof client.invoke
    await expect(api.saveLlmConnection({} as never)).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts.at(-1)).toMatchObject({ id: VIEW_ONLY_TOAST_ID, kind: 'error', message: 'Only the workspace\'s owner can change AI connections.' })
    await expect(api.getLlmConnectionApiKey('slug')).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts.at(-1)?.message).toBe('Only the workspace\'s owner can change AI connections.')
    await expect(api.getWorkspaces()).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts.at(-1)?.message).toBe('Only the workspace\'s owner can change this, so that change was not made.')
  })

  test('WEB-17: the organisation\'s refusals say its rule, by the runner\'s exact text; any other role refusal the owner\'s words', async () => {
    expect(Object.keys(ORG_POLICY_MESSAGES).sort()).toEqual([MANAGED_CONNECTION_MESSAGE, WORKSPACE_CONNECTIONS_OFF_MESSAGE].sort())
    const refused = (message: string) => Object.assign(new Error(message), { code: 'FORBIDDEN_ROLE' })
    expect(aiRoleRefusalKey(refused(MANAGED_CONNECTION_MESSAGE))).toBe('cloud.ai.orgPolicy.managed')
    expect(aiRoleRefusalKey(refused(WORKSPACE_CONNECTIONS_OFF_MESSAGE))).toBe('cloud.ai.orgPolicy.workspaceConnectionsOff')
    expect(aiRoleRefusalKey(refused(`${MANAGED_CONNECTION_MESSAGE} `))).toBe('cloud.ai.ownerManages')
    expect(aiRoleRefusalKey(refused('Your workspace role cannot use this channel (it needs owner).'))).toBe('cloud.ai.ownerManages')
    expect(aiRoleRefusalKey(undefined)).toBe('cloud.ai.ownerManages')

    const page = new FakePage()
    const { api, client } = setupHost({ kind: 'cloud-runner', page })
    client.invoke = (() => Promise.reject(refused(MANAGED_CONNECTION_MESSAGE))) as typeof client.invoke
    await expect(api.deleteLlmConnection('org-acme-openai')).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts.at(-1)).toMatchObject({ id: VIEW_ONLY_TOAST_ID, kind: 'error', message: t('cloud.ai.orgPolicy.managed') })
    client.invoke = (() => Promise.reject(refused(WORKSPACE_CONNECTIONS_OFF_MESSAGE))) as typeof client.invoke
    await expect(api.setupLlmConnection({ slug: 'mine' } as never)).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts.at(-1)?.message).toBe(t('cloud.ai.orgPolicy.workspaceConnectionsOff'))
    // The same text on a channel that is not an AI connection's keeps the view-only words
    await expect(api.getWorkspaces()).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(page.toasts.at(-1)?.message).toBe(t('cloud.workspace.viewOnlyRefused'))
  })

  test('isAiConnectionChannel names the connection, setup and sign-in channels only', () => {
    for (const channel of [RPC_CHANNELS.llmConnections.SAVE, RPC_CHANNELS.llmConnections.DELETE, RPC_CHANNELS.llmConnections.GET_API_KEY, RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP, RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH, RPC_CHANNELS.chatgpt.START_OAUTH, RPC_CHANNELS.copilot.START_OAUTH]) {
      expect(isAiConnectionChannel(channel), channel).toBe(true)
    }
    for (const channel of ['workspaces:get', 'sessions:create', 'settings:setDefaultThinkingLevel', 'sources:delete']) expect(isAiConnectionChannel(channel), channel).toBe(false)
  })
})

/**
 * The web CrashReporter's test event (WEB-06: "the web CrashReporter's test event contains none"): the real reporter
 * with a stand-in Sentry that builds an event as `@sentry/react` does (the breadcrumbs kept so far, the hint's tags
 * and extra) and passes it through the reporter's `beforeSend`. A failed save and a refused test leave breadcrumbs
 * with their codes only; the event sent holds no part of the key and no address the person typed.
 */
describe('the crash report after a failed connection save', () => {
  const KEY = 'sk-web06-' + 'Zq7RtY2wPx9LmN4vKs8bJd3h'
  const ADDRESS = 'https://models.example.com/v1'

  function stubSentry() {
    const sent: unknown[] = []
    const crumbs: unknown[] = []
    let options: SentryInitOptions | null = null
    const module: SentryLike = {
      init(init) { options = init },
      addBreadcrumb(crumb) {
        const kept = options ? options.beforeBreadcrumb(crumb) : crumb
        if (kept) crumbs.push(kept)
      },
      captureException(error, hint) {
        const event = {
          exception: { values: [{ type: 'Error', value: error instanceof Error ? error.message : String(error) }] },
          breadcrumbs: [...crumbs],
          tags: { ...hint?.tags },
          extra: { ...hint?.extra },
          request: { url: 'http://localhost:5180/o/acme/agents/w/0b6f6c1e-7f4e-4a8e-9a43-2f3c1d1e5a10?route=settings%2Fai' },
        }
        const out = options?.beforeSend(event)
        if (out) sent.push(out)
      },
    }
    return { module, sent }
  }

  test('breadcrumbs carry the code only; the test event holds no part of the key and not the address', async () => {
    const sentry = stubSentry()
    const reporter = createWebCrashReporter({
      dsn: 'https://public@o0.ingest.example/1',
      loadSentry: async () => sentry.module,
      consent: () => 'granted',
      location: () => ({ origin: 'http://localhost:5180', pathname: '/o/acme/agents/w/0b6f6c1e-7f4e-4a8e-9a43-2f3c1d1e5a10' }),
    })
    reporter.init({ beforeSend: event => event })
    await reporter.ready
    const { api, client } = setupHost({ kind: 'cloud-runner', deps: { crash: reporter } })
    client.answers.set(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, { success: false, error: askAdminMessage('models.example.com'), reasonKey: 'cloud.ai.url.notAllowed' })
    client.answers.set(RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP, () => Promise.reject(Object.assign(new Error('Your workspace role cannot use this channel (it needs owner).'), { code: 'FORBIDDEN_ROLE' })))
    client.answers.set(RPC_CHANNELS.llmConnections.TEST, { success: false, error: `401 invalid api key ${KEY.slice(0, 12)}` })
    const setup = { slug: 'pi-api-key', credential: KEY, baseUrl: ADDRESS, defaultModel: 'gpt-4o', piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' } }

    expect(await api.setupLlmConnection(setup as never)).toMatchObject({ success: false })
    await expect(api.testLlmConnectionSetup(setup as never)).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(await api.testLlmConnection('pi-api-key')).toMatchObject({ success: false })
    reporter.captureException(new Error('WEB-06 crash test event'), { tags: { area: 'settings' }, extra: { code: 'test' } })

    expect(sentry.sent).toHaveLength(1)
    const event = sentry.sent[0] as { breadcrumbs: Array<{ category: string; message: string; data: Record<string, string> }>; tags: Record<string, string> }
    expect(event.breadcrumbs.map(crumb => [crumb.category, crumb.message, crumb.data])).toEqual([
      ['settings', 'setupLlmConnection: cloud.ai.url.notAllowed', { area: 'settings', code: 'cloud.ai.url.notAllowed' }],
      ['settings', 'testLlmConnectionSetup: FORBIDDEN_ROLE', { area: 'settings', code: 'FORBIDDEN_ROLE' }],
      ['settings', 'testLlmConnection: failed', { area: 'settings', code: 'failed' }],
    ])
    expect(event.tags.area).toBe('settings')
    const text = JSON.stringify(event)
    // No five characters of the key in a row (its last four alone may show, as the masked key does)
    for (let i = 0; i + 5 <= KEY.length; i++) expect(text, KEY.slice(i, i + 5)).not.toContain(KEY.slice(i, i + 5))
    expect(text).not.toContain('models.example.com')
  })

  test('aiFailureCode and aiErrorCode give codes, never text', () => {
    expect(aiFailureCode({ success: true })).toBeNull()
    expect(aiFailureCode({ success: false, error: TOO_MANY_TESTS_MESSAGE })).toBe('cloud.ai.error.tooManyTests')
    expect(aiFailureCode({ success: false, error: 'HTTP 401: invalid api key' })).toBe('failed')
    expect(aiFailureCode({ success: false, error: 'x', reasonKey: 'cloud.ai.url.privateAddress' })).toBe('cloud.ai.url.privateAddress')
    expect(aiFailureCode({ success: false, reasonKey: 'a reason with spaces and sk-key' })).toBe('failed')
    expect(aiErrorCode(Object.assign(new Error('m'), { code: 'NOT_OFFERED_IN_CLOUD' }))).toBe('NOT_OFFERED_IN_CLOUD')
    expect(aiErrorCode(new Error('Connection lost'))).toBe('error')
    expect(aiErrorCode(Object.assign(new Error('m'), { code: 'sk key with spaces' }))).toBe('error')
  })
})
