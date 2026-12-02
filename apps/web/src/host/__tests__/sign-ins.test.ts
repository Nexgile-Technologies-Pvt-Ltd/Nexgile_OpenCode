/**
 * The provider sign-ins in the web app (WEB-06 step 5), with a fake runner client:
 *
 * - Claude Pro or Max: the popup is opened before the first await, goes to the runner's `authUrl`, and the pasted code
 *   goes to `onboarding:exchangeClaudeCode`; a blocked popup becomes a notice whose button opens the page;
 * - ChatGPT: the popup goes to `chatgpt:startOAuth`'s address, the answer asks for the pasted address with the flow's
 *   id, the address reaches `chatgpt:completeOAuthFromUrl` unchanged, and a wrong `state` shows RUN-11's refusal;
 * - GitHub Copilot, with `enabledSignIns: ['copilot']`: the device code the runner pushes shows with "Copy code" and a
 *   link to GitHub's page, and the flow ends when `copilot:getAuthStatus` answers signed in;
 * - with `cloud.signin` off (`enabledSignIns: []`) no sign-in is listed, and one that was open shows
 *   `web.flags.disabled`.
 *
 * RUN-11's `CLOUD_SIGNIN_POLICY` has every sign-in off, so these flows are tested here only; the e2e test
 * (apps/web/e2e/ai-connections.e2e.ts) checks that none is shown.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { availabilityFor, resetCloudProviderPolicyForTests } from '@/components/apisetup/cloud-setup'
import { CredentialsStep } from '@/components/onboarding/CredentialsStep'
import { providerList } from '@/components/onboarding/ProviderSelectStep'
import { installAppHost, resetAppHostForTests } from '@/host'
import { createConsoleLogger } from '@/host/console'
import { createTestHost } from '@/host/test'
import { METHOD_DISPOSITIONS } from '../method-dispositions'
import type { SignInPopup } from '../source-oauth'
import {
  COPILOT_SIGN_IN_TIMEOUT_MS,
  COPILOT_STATUS_INTERVAL_MS,
  createProviderSignIns,
  NOT_OFFERED_IN_CLOUD,
  PROVIDER_SIGN_IN_TOAST_ID,
  type ProviderSignInDeps,
} from '../sign-ins'
import { FakePage, setupHost } from './fakes'

// As host-consumers.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

const CLAUDE_AUTH_URL = 'https://claude.ai/oauth/authorize?code=true&client_id=c&state=claude-state'
const CHATGPT_AUTH_URL = 'https://auth.openai.com/oauth/authorize?client_id=app&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&state=s1'
/** The address ChatGPT's last page ended on, as the person copies it (encoded parts and all) */
const PASTED = 'http://localhost:1455/auth/callback?code=ac_Zx9%2B4q%2F7&scope=openid+profile+email&state=s1'
const RUN11_STATE_REFUSAL = 'ChatGPT OAuth state mismatch: this address belongs to another sign-in. Start again.'
const DEVICE_CODE = { userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device' }
const SLUG = 'github-copilot'

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window
const originalConsoleError = console.error
const originalConsoleWarn = console.warn

const text = (key: string) => i18n.t(key)
/** A string as the server render writes it in text */
const inHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const refusal = (code: string, message = 'This sign-in is not available in the cloud yet. Use an API key.') => Object.assign(new Error(message), { code })

class Popup implements SignInPopup {
  location = { href: 'about:blank' }
  closed = 0
  close() { this.closed += 1 }
}

/** The web host with a popup the test sees, and what happened in order (popup opened, runner asked). */
function signInHost(options: { blocked?: boolean; timing?: Pick<ProviderSignInDeps, 'sleep' | 'now'> } = {}) {
  const events: string[] = []
  const popups: Popup[] = []
  const page = new FakePage()
  const setup = setupHost({
    kind: 'cloud-runner',
    page,
    deps: {
      openSignInPopup: () => {
        events.push('popup')
        if (options.blocked) return null
        const popup = new Popup()
        popups.push(popup)
        return popup
      },
      ...(options.timing ? { providerSignInTiming: options.timing } : {}),
    },
  })
  const invoke = setup.client.invoke.bind(setup.client)
  setup.client.invoke = (async (channel: string, ...args: unknown[]) => {
    events.push(channel)
    return invoke(channel, ...args)
  }) as typeof setup.client.invoke
  return { ...setup, events, popups, page }
}

/**
 * A clock that moves only when the flow waits, so 15 minutes of status checks take no time. Each wait ends after the
 * answers already on their way (a macrotask), as a real 3 s wait would; `onWait` runs at the start of each.
 */
function fakeClock(onWait?: (count: number) => void) {
  let time = 1_000_000
  const waits: number[] = []
  return {
    waits,
    now: () => time,
    sleep: async (ms: number) => {
      waits.push(ms)
      time += ms
      onWait?.(waits.length)
      await new Promise(resolve => setTimeout(resolve, 0))
    },
  }
}

/** A promise that never settles: the runner's `copilot:startOAuth` while the person has not entered the code. */
const pending = () => new Promise<never>(() => {})

/** Installs the app host the screens read: the web host's (`'cloud'`) or the desktop's. */
function install(cloud: boolean) {
  resetAppHostForTests()
  const host = createTestHost({ logger: quiet, capabilities: { providerHost: cloud ? 'cloud' : 'desktop' }, ...(cloud ? { workspaceAccess: 'owner' as const } : {}) })
  // eslint-disable-next-line craft-agent/no-localstorage -- a stub of the window property, nothing is stored
  g.window = { electronAPI: host.api, localStorage: undefined }
  installAppHost(host)
}

function render(node: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(I18nextProvider, { i18n }, node))
}

type CredentialsProps = React.ComponentProps<typeof CredentialsStep>
function credentials(props: Partial<CredentialsProps> & Pick<CredentialsProps, 'apiSetupMethod'>): string {
  return render(React.createElement(CredentialsStep, { status: 'idle', onSubmit: () => {}, onBack: () => {}, ...props }))
}

beforeEach(() => {
  resetAppHostForTests()
  resetCloudProviderPolicyForTests()
  // A server render warns about useLayoutEffect: kept out of the output
  console.error = () => {}
  console.warn = () => {}
})
afterEach(() => {
  resetAppHostForTests()
  resetCloudProviderPolicyForTests()
  console.error = originalConsoleError
  console.warn = originalConsoleWarn
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('the sign-in methods go to the runner', () => {
  test('WEB-02\'s placeholders are gone: each is the runner\'s, and the web host answers it', () => {
    for (const method of ['startClaudeOAuth', 'exchangeClaudeCode', 'startChatGptOAuth', 'completeChatGptOAuthFromUrl', 'startCopilotOAuth', 'getCopilotAuthStatus', 'onCopilotDeviceCode'] as const) {
      expect(METHOD_DISPOSITIONS[method], method).toEqual({ kind: 'runner' })
    }
  })
})

describe('Claude Pro or Max', () => {
  test('the popup is opened before the runner is asked (within the click), then goes to authUrl', async () => {
    const { api, client, events, popups } = signInHost()
    client.answers.set(RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH, { success: true, authUrl: CLAUDE_AUTH_URL })
    const started = api.startClaudeOAuth()
    // Nothing was awaited yet: the browser still counts this as the person's click
    expect(events[0]).toBe('popup')
    expect(popups).toHaveLength(1)
    expect(await started).toEqual({ success: true, authUrl: CLAUDE_AUTH_URL })
    expect(events).toEqual(['popup', RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH])
    expect(popups[0]!.location.href).toBe(CLAUDE_AUTH_URL)
    expect(popups[0]!.closed).toBe(0)
  })

  test('the pasted code goes to onboarding:exchangeClaudeCode with the connection, as on the desktop', async () => {
    const { api, client } = signInHost()
    client.answers.set(RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, { success: true, token: 'stored-in-the-runner' })
    expect(await api.exchangeClaudeCode('pasted-code#claude-state', 'claude-max')).toMatchObject({ success: true })
    expect(client.invoked).toEqual([[RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, ['pasted-code#claude-state', 'claude-max']]])
  })

  test('a blocked popup: a notice whose button opens the page from the person\'s next click', async () => {
    const { api, client, page } = signInHost({ blocked: true })
    client.answers.set(RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH, { success: true, authUrl: CLAUDE_AUTH_URL })
    expect(await api.startClaudeOAuth()).toEqual({ success: true, authUrl: CLAUDE_AUTH_URL })
    const notice = page.current(PROVIDER_SIGN_IN_TOAST_ID)
    expect(notice).toMatchObject({ message: text('cloud.ai.signIn.popupBlocked'), sticky: true, action: { label: text('cloud.ai.signIn.continue') } })
    expect(page.tabs).toEqual([])
    notice!.action!.onClick()
    expect(page.tabs).toEqual([CLAUDE_AUTH_URL])
  })

  test('an answer without an https page is never followed: the popup closes and the sign-in fails', async () => {
    for (const authUrl of ['http://claude.ai/oauth/authorize', 'javascript:alert(1)', 'not an address', undefined]) {
      const { api, client, popups, page } = signInHost()
      client.answers.set(RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH, { success: true, authUrl })
      expect(await api.startClaudeOAuth(), String(authUrl)).toEqual({ success: false, error: text('cloud.ai.signIn.failed') })
      expect(popups[0]!.location.href).toBe('about:blank')
      expect(popups[0]!.closed).toBe(1)
      expect(page.toasts).toEqual([])
    }
  })

  test('the runner\'s own failure is shown with its words, and the popup closes', async () => {
    const { api, client, popups } = signInHost()
    client.answers.set(RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH, { success: false, error: 'Could not reach claude.ai' })
    expect(await api.startClaudeOAuth()).toEqual({ success: false, error: 'Could not reach claude.ai' })
    expect(popups[0]!.closed).toBe(1)
  })
})

describe('ChatGPT: the pasted address (RUN-11 step 6)', () => {
  test('the popup goes to chatgpt:startOAuth\'s address and the answer asks for the address with the flow\'s id', async () => {
    const { api, client, events, popups } = signInHost()
    client.answers.set(RPC_CHANNELS.chatgpt.START_OAUTH, { authUrl: CHATGPT_AUTH_URL, state: 's1', flowId: 'flow-1' })
    const started = api.startChatGptOAuth('chatgpt-plus')
    expect(events[0]).toBe('popup')
    expect(await started).toEqual({ success: true, pastedAddress: { flowId: 'flow-1' } })
    expect(client.invoked).toEqual([[RPC_CHANNELS.chatgpt.START_OAUTH, ['chatgpt-plus']]])
    expect(popups[0]!.location.href).toBe(CHATGPT_AUTH_URL)
  })

  test('an answer without a flow id or an https page fails and closes the popup', async () => {
    for (const answer of [{ authUrl: CHATGPT_AUTH_URL }, { authUrl: 'http://localhost:1455/x', flowId: 'flow-1' }, null]) {
      const { api, client, popups } = signInHost()
      client.answers.set(RPC_CHANNELS.chatgpt.START_OAUTH, answer)
      expect(await api.startChatGptOAuth('chatgpt-plus')).toEqual({ success: false, error: text('cloud.ai.signIn.failed') })
      expect(popups[0]!.closed).toBe(1)
    }
  })

  test('the pasted address reaches chatgpt:completeOAuthFromUrl unchanged, with the flow\'s id', async () => {
    const { api, client } = signInHost()
    client.answers.set(RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, { success: true })
    expect(await api.completeChatGptOAuthFromUrl('flow-1', PASTED)).toEqual({ success: true })
    expect(client.invoked).toEqual([[RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, ['flow-1', PASTED]]])
  })

  test('an address of another sign-in (another state) shows RUN-11\'s refusal', async () => {
    const { api, client } = signInHost()
    client.answers.set(RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, () => Promise.reject(Object.assign(new Error(RUN11_STATE_REFUSAL), { code: 'HANDLER_ERROR' })))
    expect(await api.completeChatGptOAuthFromUrl('flow-1', PASTED.replace('state=s1', 'state=s2'))).toEqual({ success: false, error: RUN11_STATE_REFUSAL })
  })

  test('an address without its code: the runner\'s explanation is shown as it came', async () => {
    const explanation = 'Paste the whole address from the browser\'s address bar: it starts with http://localhost:1455/auth/callback and holds a code.'
    const { api, client } = signInHost()
    client.answers.set(RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, { success: false, error: explanation })
    expect(await api.completeChatGptOAuthFromUrl('flow-1', 'http://localhost:1455/auth/callback')).toEqual({ success: false, error: explanation })
  })

  test('the screen: the three steps, the address field kept from autofill and spelling, Continue off while empty', () => {
    install(true)
    const html = credentials({ apiSetupMethod: 'pi_chatgpt_oauth', isWaitingForChatGptAddress: true, onSubmitChatGptAddress: () => {} })
    for (const key of ['cloud.ai.signIn.chatgpt.title', 'cloud.ai.signIn.chatgpt.stepSignIn', 'cloud.ai.signIn.chatgpt.stepPageFails', 'cloud.ai.signIn.chatgpt.stepCopy', 'cloud.ai.signIn.chatgpt.addressLabel']) {
      expect(html, key).toContain(inHtml(text(key)))
    }
    const field = html.match(/<input[^>]*id="chatgpt-address"[^>]*>/)?.[0] ?? ''
    expect(field).toMatch(/autocomplete="off"/i)
    expect(field).toMatch(/spellcheck="false"/i)
    expect(field).not.toContain('aria-invalid')
    expect(html.match(/<button(?=[^>]*data-testid="chatgpt-address-continue")[^>]*>/)?.[0]).toContain('disabled=""')
  })

  test('the screen with a refusal: the field is marked and points at the message', () => {
    install(true)
    const html = credentials({ apiSetupMethod: 'pi_chatgpt_oauth', isWaitingForChatGptAddress: true, status: 'error', errorMessage: RUN11_STATE_REFUSAL })
    const field = html.match(/<input[^>]*id="chatgpt-address"[^>]*>/)?.[0] ?? ''
    expect(field).toContain('aria-invalid="true"')
    expect(field).toContain('aria-describedby="chatgpt-address-error"')
    expect(html).toContain('id="chatgpt-address-error"')
    expect(html).toContain(RUN11_STATE_REFUSAL)
  })
})

describe('GitHub Copilot: the device code', () => {
  test('with enabledSignIns [copilot]: listed, the pushed code shows with Copy code and GitHub\'s page, and the flow ends when the status answers signed in', async () => {
    install(true)
    resetCloudProviderPolicyForTests({ enabledSignIns: ['copilot'], allowWorkspaceConnections: true, orgConnectionSlugs: [] })
    const listed = providerList(i18n.t, 'cloud', ['copilot'])
    expect(listed.entries.map(entry => entry.id)).toContain('copilot')
    expect(listed.desktopOnly.map(item => item.id).sort()).toEqual(['chatgpt', 'claude', 'key:qwen-code', 'local'])

    const clock = fakeClock()
    const { api, client } = signInHost({ timing: clock })
    const shown: Array<{ userCode: string; verificationUri: string }> = []
    const off = api.onCopilotDeviceCode(code => shown.push(code))
    const statusAnswers = [false, false, false, true]
    client.answers.set(RPC_CHANNELS.copilot.GET_AUTH_STATUS, () => ({ authenticated: statusAnswers.shift() ?? true }))
    // The runner pushes the code, then waits for the person (its answer comes only when GitHub's flow ends)
    client.answers.set(RPC_CHANNELS.copilot.START_OAUTH, () => {
      client.push(RPC_CHANNELS.copilot.DEVICE_CODE, DEVICE_CODE)
      return pending()
    })
    expect(await api.startCopilotOAuth(SLUG)).toEqual({ success: true })
    off()
    expect(shown).toEqual([DEVICE_CODE])
    // Asked before (signed in already?), then every 3 s until signed in
    expect(client.invoked.filter(([channel]) => channel === RPC_CHANNELS.copilot.GET_AUTH_STATUS)).toEqual(Array(4).fill([RPC_CHANNELS.copilot.GET_AUTH_STATUS, [SLUG]]))
    expect(clock.waits).toEqual([COPILOT_STATUS_INTERVAL_MS, COPILOT_STATUS_INTERVAL_MS, COPILOT_STATUS_INTERVAL_MS])
    expect(client.invoked.map(([channel]) => channel)).not.toContain(RPC_CHANNELS.copilot.CANCEL_OAUTH)

    const html = credentials({ apiSetupMethod: 'pi_copilot_oauth', status: 'validating', copilotDeviceCode: shown[0] })
    expect(html).toContain(DEVICE_CODE.userCode)
    expect(html).toMatch(/data-testid="copilot-copy-code"[^>]*>.*Copy code/)
    expect(html).toContain(text('cloud.ai.signIn.copilot.copyCode'))
    const link = html.match(/<a[^>]*data-testid="copilot-verification-link"[^>]*>/)?.[0] ?? ''
    expect(link).toContain(`href="${DEVICE_CODE.verificationUri}"`)
    expect(link).toContain('target="_blank"')
    expect(link).toContain('rel="noopener noreferrer"')
    expect(html).toContain(inHtml(text('cloud.ai.signIn.copilot.openPage')))
    expect(html).not.toContain(inHtml(text('onboarding.credentials.browserOpenedGitHub')))
  })

  test('the runner\'s answer ends it at once (the person entered the code)', async () => {
    const clock = fakeClock()
    const { api, client } = signInHost({ timing: clock })
    client.answers.set(RPC_CHANNELS.copilot.GET_AUTH_STATUS, { authenticated: false })
    client.answers.set(RPC_CHANNELS.copilot.START_OAUTH, { success: true })
    expect(await api.startCopilotOAuth(SLUG)).toEqual({ success: true })
    // The answer won the race with the first wait: no second status check
    expect(client.invoked.filter(([channel]) => channel === RPC_CHANNELS.copilot.GET_AUTH_STATUS)).toHaveLength(1)
  })

  test('GitHub\'s refusal (the person denied it) is shown in the runner\'s words', async () => {
    const { api, client } = signInHost({ timing: fakeClock() })
    client.answers.set(RPC_CHANNELS.copilot.GET_AUTH_STATUS, { authenticated: false })
    client.answers.set(RPC_CHANNELS.copilot.START_OAUTH, { success: false, error: 'access_denied: The user has denied your application access.' })
    expect(await api.startCopilotOAuth(SLUG)).toEqual({ success: false, error: 'access_denied: The user has denied your application access.' })
  })

  test('a request that timed out keeps the tab asking the status (the runner\'s flow goes on)', async () => {
    const clock = fakeClock()
    const { api, client } = signInHost({ timing: clock })
    const statusAnswers = [false, false, true]
    client.answers.set(RPC_CHANNELS.copilot.GET_AUTH_STATUS, () => ({ authenticated: statusAnswers.shift() ?? true }))
    client.answers.set(RPC_CHANNELS.copilot.START_OAUTH, () => Promise.reject(new Error('Request timeout: copilot:startOAuth')))
    expect(await api.startCopilotOAuth(SLUG)).toEqual({ success: true })
    expect(clock.waits.length).toBeGreaterThanOrEqual(1)
  })

  test('signing in again (signed in already): the status cannot tell, so only the runner\'s answer ends it', async () => {
    let answer!: (value: unknown) => void
    const clock = fakeClock(count => { if (count === 5) answer({ success: true }) })
    const { api, client } = signInHost({ timing: clock })
    client.answers.set(RPC_CHANNELS.copilot.GET_AUTH_STATUS, { authenticated: true })
    client.answers.set(RPC_CHANNELS.copilot.START_OAUTH, () => new Promise(resolve => { answer = resolve }))
    expect(await api.startCopilotOAuth(SLUG)).toEqual({ success: true })
    // Five waits passed although the status said signed in each time
    expect(clock.waits).toHaveLength(5)
    expect(client.invoked.filter(([channel]) => channel === RPC_CHANNELS.copilot.GET_AUTH_STATUS)).toHaveLength(1)
  })

  test('no code entered within 15 minutes: the runner\'s flow is cancelled and the tab says it timed out', async () => {
    const clock = fakeClock()
    const { api, client } = signInHost({ timing: clock })
    client.answers.set(RPC_CHANNELS.copilot.GET_AUTH_STATUS, { authenticated: false })
    client.answers.set(RPC_CHANNELS.copilot.START_OAUTH, () => pending())
    client.answers.set(RPC_CHANNELS.copilot.CANCEL_OAUTH, { success: true })
    expect(await api.startCopilotOAuth(SLUG)).toEqual({ success: false, error: text('cloud.ai.signIn.timedOut') })
    expect(clock.waits).toHaveLength(COPILOT_SIGN_IN_TIMEOUT_MS / COPILOT_STATUS_INTERVAL_MS)
    expect(client.invoked.at(-1)).toEqual([RPC_CHANNELS.copilot.CANCEL_OAUTH, []])
  })

  test('the desktop keeps its own words (the runner opens the browser there): no link, no Copy code button', () => {
    install(false)
    const html = credentials({ apiSetupMethod: 'pi_copilot_oauth', status: 'validating', copilotDeviceCode: DEVICE_CODE })
    expect(html).toContain(DEVICE_CODE.userCode)
    expect(html).toContain(inHtml(text('onboarding.credentials.browserOpenedGitHub')))
    expect(html).not.toContain('copilot-verification-link')
    expect(html).not.toContain('copilot-copy-code')
  })

  test('a verification page that is not https is not made a link', () => {
    install(true)
    const html = credentials({ apiSetupMethod: 'pi_copilot_oauth', status: 'validating', copilotDeviceCode: { userCode: 'ABCD-EFGH', verificationUri: 'javascript:alert(1)' } })
    expect(html).toContain('ABCD-EFGH')
    expect(html).toContain('copilot-copy-code')
    expect(html).not.toContain('copilot-verification-link')
    expect(html).not.toContain('javascript:')
  })

  test('createProviderSignIns on its own: the defaults are GitHub\'s 15 minutes and a check every 3 s', () => {
    expect(COPILOT_SIGN_IN_TIMEOUT_MS).toBe(15 * 60_000)
    expect(COPILOT_STATUS_INTERVAL_MS).toBe(3_000)
    const signIns = createProviderSignIns({ invoke: async () => ({}), openPopup: () => null, toast: () => {}, openTab: () => {}, log: () => {} })
    expect(Object.keys(signIns).sort()).toEqual(['completeChatGptOAuthFromUrl', 'exchangeClaudeCode', 'startChatGptOAuth', 'startClaudeOAuth', 'startCopilotOAuth'])
  })
})

describe('with cloud.signin off (enabledSignIns: [])', () => {
  test('no sign-in is listed: Claude and ChatGPT are under "Only in the desktop app", Copilot is not offered', () => {
    install(true)
    resetCloudProviderPolicyForTests({ enabledSignIns: [], allowWorkspaceConnections: true, orgConnectionSlugs: [] })
    const listed = providerList(i18n.t, 'cloud', [])
    const shown = listed.entries.map(entry => entry.id)
    for (const id of ['claude', 'chatgpt', 'copilot']) expect(shown, id).not.toContain(id)
    expect(listed.desktopOnly.filter(item => item.id === 'claude' || item.id === 'chatgpt').map(item => item.reasonKey)).toEqual(['cloud.ai.signInNotOffered', 'cloud.ai.signInNotOffered'])
    expect(availabilityFor({ preset: 'github-copilot' }, 'cloud', new Set()).available).toBe(false)
  })

  test('every sign-in offered: all three are listed, and only Qwen Code and the local model stay desktop only', () => {
    const listed = providerList(i18n.t, 'cloud', ['claude', 'chatgpt', 'copilot'])
    expect(listed.entries.slice(0, 3).map(entry => entry.id)).toEqual(['claude', 'chatgpt', 'copilot'])
    expect(listed.desktopOnly.map(item => item.id).sort()).toEqual(['key:qwen-code', 'local'])
    expect(availabilityFor({ preset: 'github-copilot' }, 'cloud', new Set(['copilot'])).available).toBe(true)
  })

  test('the desktop\'s list is unchanged: Claude and ChatGPT, no Copilot, nothing desktop only', () => {
    const listed = providerList(i18n.t, 'desktop', [])
    expect(listed.entries.slice(0, 2).map(entry => entry.id)).toEqual(['claude', 'chatgpt'])
    expect(listed.entries.map(entry => entry.id)).not.toContain('copilot')
    expect(listed.desktopOnly).toEqual([])
  })

  test('a sign-in that was open shows web.flags.disabled at its next step, and its popup closes', async () => {
    const { api, client, popups } = signInHost({ timing: fakeClock() })
    for (const channel of [
      RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH,
      RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE,
      RPC_CHANNELS.chatgpt.START_OAUTH,
      RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL,
      RPC_CHANNELS.copilot.START_OAUTH,
    ]) {
      client.answers.set(channel, () => Promise.reject(refusal(NOT_OFFERED_IN_CLOUD)))
    }
    client.answers.set(RPC_CHANNELS.copilot.GET_AUTH_STATUS, { authenticated: false })
    const disabled = { success: false, error: text('web.flags.disabled') }
    expect(await api.startClaudeOAuth()).toEqual(disabled)
    expect(await api.exchangeClaudeCode('pasted-code', 'claude-max')).toEqual(disabled)
    expect(await api.startChatGptOAuth('chatgpt-plus')).toEqual(disabled)
    expect(await api.completeChatGptOAuthFromUrl('flow-1', PASTED)).toEqual(disabled)
    // Ends at once: the refusal is not a timeout, so the tab does not wait for the status
    expect(await api.startCopilotOAuth(SLUG)).toEqual(disabled)
    expect(popups.map(popup => popup.closed)).toEqual([1, 1])
  })

  test('a role the runner refuses reads as the owner\'s note', async () => {
    const { api, client } = signInHost()
    client.answers.set(RPC_CHANNELS.chatgpt.START_OAUTH, () => Promise.reject(refusal('FORBIDDEN_ROLE', 'Your workspace role cannot use this channel (it needs owner).')))
    expect(await api.startChatGptOAuth('chatgpt-plus')).toEqual({ success: false, error: text('cloud.ai.ownerManages') })
  })
})
