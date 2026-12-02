/**
 * The web host's provider sign-ins (WEB-06 step 5): Claude Pro or Max, ChatGPT and GitHub Copilot, which the desktop
 * preload answers with the system browser and a callback server on the person's computer. Each is shown only while
 * RUN-11's policy lists it in `enabledSignIns` (the screens ask `providerAvailability`); while it is not, the runner
 * refuses its channels with `NOT_OFFERED_IN_CLOUD`, which a sign-in that was open shows as `web.flags.disabled`.
 *
 * - **Claude:** a popup is opened on `about:blank` before anything is awaited (a browser allows `window.open` only
 *   within the person's click), then `onboarding:startClaudeOAuth` gives the address it goes to. The person pastes the
 *   code the page shows into the code field, which `exchangeClaudeCode` sends as on the desktop (a refusal in the
 *   person's words).
 * - **ChatGPT:** its sign-in must end on the registered `http://localhost:1455/auth/callback`, which a browser in the
 *   cloud cannot serve (RUN-11 step 6). The popup goes to `chatgpt:startOAuth`'s address; the answer says the address
 *   is to be pasted (`pastedAddress`), and `completeChatGptOAuthFromUrl` sends the address the popup ended on, as the
 *   person pasted it, with the flow's id. The runner checks the flow, its client and the state.
 * - **GitHub Copilot:** `copilot:startOAuth` pushes the device code to this tab (`onCopilotDeviceCode`, shown with
 *   Copy code and a link to GitHub's page) and answers when the person entered it; since that can outlast a request's
 *   timeout, the tab also asks `copilot:getAuthStatus` until the connection is signed in.
 *
 * A popup the browser blocked becomes a notice with a "Continue sign-in" button that opens the page from that click.
 * Nothing reads `popup.closed`: a provider's page can move the popup to another browsing context group.
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { i18n } from '@nexgile/shared/i18n'
import type { HostToast } from './methods/types'
import type { SignInPopup } from './source-oauth'

/** The notice shown when the browser blocked the sign-in window (one at a time). */
export const PROVIDER_SIGN_IN_TOAST_ID = 'provider-sign-in-link'
/** How long the tab waits for a Copilot device sign-in (GitHub's device codes last 15 minutes). */
export const COPILOT_SIGN_IN_TIMEOUT_MS = 15 * 60_000
/** How often the tab asks whether the Copilot connection is signed in. */
export const COPILOT_STATUS_INTERVAL_MS = 3_000
/** RUN-11's refusal of a sign-in the cloud does not offer (terms review, or OPS-16's `cloud.signin` off). */
export const NOT_OFFERED_IN_CLOUD = 'NOT_OFFERED_IN_CLOUD'

type SignInResult = { success: boolean; error?: string }

export interface ProviderSignInDeps {
  invoke(channel: string, ...args: unknown[]): Promise<any>
  /** `window.open('about:blank', …)` within the click; null when the browser blocked it */
  openPopup(): SignInPopup | null
  toast(toast: HostToast): void
  /** Opens an address in a new tab with no opener (the notice's button, within the person's click) */
  openTab(url: string): void
  log(message: string, detail?: unknown): void
  /** Waits (tests pass a fake clock) */
  sleep?(ms: number): Promise<void>
  now?(): number
  copilotTimeoutMs?: number
  copilotStatusIntervalMs?: number
}

export interface ProviderSignIns {
  startClaudeOAuth(): Promise<{ success: boolean; authUrl?: string; error?: string }>
  exchangeClaudeCode(code: string, connectionSlug: string): Promise<{ success: boolean; token?: string; error?: string }>
  startChatGptOAuth(connectionSlug: string): Promise<{ success: boolean; error?: string; pastedAddress?: { flowId: string } }>
  completeChatGptOAuthFromUrl(flowId: string, pastedUrl: string): Promise<SignInResult>
  startCopilotOAuth(connectionSlug: string): Promise<SignInResult>
}

/** The error's code (`FORBIDDEN_ROLE`, `NOT_OFFERED_IN_CLOUD`…) when the runner refused with one. */
function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : undefined
}

/** A failed sign-in in the person's words: a switched-off sign-in, a role the runner refused, or its message. */
export function signInError(error: unknown, fallbackKey = 'cloud.ai.signIn.failed'): string {
  const code = errorCode(error)
  if (code === NOT_OFFERED_IN_CLOUD) return i18n.t('web.flags.disabled')
  if (code === 'FORBIDDEN_ROLE') return i18n.t('cloud.ai.ownerManages')
  return error instanceof Error && error.message ? error.message : i18n.t(fallbackKey)
}

/** Only an https page of the provider is opened (the runner builds it; a wrong one is never followed). */
function providerPage(url: unknown): string | null {
  if (typeof url !== 'string') return null
  try {
    return new URL(url).protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

export function createProviderSignIns(deps: ProviderSignInDeps): ProviderSignIns {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const now = deps.now ?? Date.now

  const closeQuietly = (popup: SignInPopup | null) => {
    try {
      popup?.close()
    } catch {
      // Already gone, or in another browsing context group
    }
  }

  /** The popup goes to the provider's page, or the notice offers it from the person's next click. */
  const showPage = (popup: SignInPopup | null, url: string) => {
    if (popup) {
      try {
        popup.location.href = url
        return
      } catch (error) {
        deps.log('[web-host] the sign-in window could not be sent to the provider', error instanceof Error ? error.message : error)
      }
    }
    deps.toast({
      id: PROVIDER_SIGN_IN_TOAST_ID,
      message: i18n.t('cloud.ai.signIn.popupBlocked'),
      sticky: true,
      action: { label: i18n.t('cloud.ai.signIn.continue'), onClick: () => deps.openTab(url) },
    })
  }

  return {
    async startClaudeOAuth() {
      // Within the click, before any await
      const popup = deps.openPopup()
      try {
        const result = await deps.invoke(RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH) as { success: boolean; authUrl?: string; error?: string }
        const page = result?.success ? providerPage(result.authUrl) : null
        if (!page) {
          closeQuietly(popup)
          return { success: false, error: result?.error || i18n.t('cloud.ai.signIn.failed') }
        }
        showPage(popup, page)
        return { success: true, authUrl: page }
      } catch (error) {
        closeQuietly(popup)
        return { success: false, error: signInError(error) }
      }
    },

    async exchangeClaudeCode(code, connectionSlug) {
      try {
        return await deps.invoke(RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, code, connectionSlug)
      } catch (error) {
        // A sign-in that was open when `cloud.signin` went off answers NOT_OFFERED_IN_CLOUD
        return { success: false, error: signInError(error) }
      }
    },

    async startChatGptOAuth(connectionSlug) {
      const popup = deps.openPopup()
      try {
        const start = await deps.invoke(RPC_CHANNELS.chatgpt.START_OAUTH, connectionSlug) as { authUrl?: string; flowId?: string }
        const page = providerPage(start?.authUrl)
        if (!page || typeof start?.flowId !== 'string') {
          closeQuietly(popup)
          return { success: false, error: i18n.t('cloud.ai.signIn.failed') }
        }
        showPage(popup, page)
        return { success: true, pastedAddress: { flowId: start.flowId } }
      } catch (error) {
        closeQuietly(popup)
        return { success: false, error: signInError(error) }
      }
    },

    async completeChatGptOAuthFromUrl(flowId, pastedUrl) {
      try {
        // The address goes as the person pasted it: the runner reads the code and checks the state
        const result = await deps.invoke(RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, flowId, pastedUrl) as SignInResult
        return { success: !!result?.success, ...(result?.error ? { error: result.error } : {}) }
      } catch (error) {
        return { success: false, error: signInError(error) }
      }
    },

    async startCopilotOAuth(connectionSlug) {
      const status = async () => {
        try {
          const answer = await deps.invoke(RPC_CHANNELS.copilot.GET_AUTH_STATUS, connectionSlug) as { authenticated?: boolean }
          return answer?.authenticated === true
        } catch {
          return false
        }
      }
      // A connection signed in already (signing in again) cannot tell a new sign-in by its status: only the answer
      const signedInBefore = await status()
      // The runner's answer, once it came (a request that timed out goes on in the runner, which still stores the
      // tokens: then the status says when it is done)
      const answer: { result?: SignInResult } = {}
      const started = deps.invoke(RPC_CHANNELS.copilot.START_OAUTH, connectionSlug).then(
        (result: SignInResult) => { answer.result = { success: !!result?.success, ...(result?.error ? { error: result.error } : {}) } },
        (error: unknown) => {
          const code = errorCode(error)
          // The client's own request timeout, or the runner's handler timeout (its flow goes on either way)
          const timedOut = code !== NOT_OFFERED_IN_CLOUD && code !== 'FORBIDDEN_ROLE' && /timeout/i.test(error instanceof Error ? error.message : '')
          if (!timedOut) answer.result = { success: false, error: signInError(error) }
        },
      )
      const deadline = now() + (deps.copilotTimeoutMs ?? COPILOT_SIGN_IN_TIMEOUT_MS)
      const interval = deps.copilotStatusIntervalMs ?? COPILOT_STATUS_INTERVAL_MS
      while (now() < deadline) {
        await Promise.race([started, sleep(interval)])
        if (answer.result) return answer.result
        if (!signedInBefore && await status()) return { success: true }
      }
      deps.invoke(RPC_CHANNELS.copilot.CANCEL_OAUTH).catch(() => {})
      return { success: false, error: i18n.t('cloud.ai.signIn.timedOut') }
    },
  }
}
