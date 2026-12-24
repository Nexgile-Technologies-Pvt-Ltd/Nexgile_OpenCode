/**
 * The web host's source sign-in (WEB-16 step 5): `performOAuth` and `submitOAuthCode`, which the desktop preload answers
 * with a callback server on the person's computer. In the browser the provider sends the person back to platform-api's
 * hosted callback (`/api/v1/oauth/source-callback`, the runner accepts no other), which hands the code to the runner;
 * this tab only starts the sign-in, opens the provider and waits for the runner to say how it ended.
 *
 * 1. A popup (`nexgile-source-sign-in`) is opened empty before anything is awaited: a browser allows a `window.open`
 *    only within the person's click (HTML, "Tracking user activation"). One that is still open is used again.
 * 2. `oauth:start` with the hosted callback on this tab's origin (`joinLive`: a sign-in already running for the source
 *    is joined, and a popup that was opened for it now closes again).
 * 3. The popup goes to the provider. Blocked (`window.open` gave nothing): the card that asked shows a "Continue
 *    sign-in" link to the provider (`onSignInLink`), or else a notice with that button.
 * 4. The tab waits with `oauth:status`, raced against a pasted code (`submitOAuthCode`, for a provider that shows the
 *    code instead of redirecting). `/oauth/done` posts on the `nexgile-source-oauth` channel: `ok` makes the next
 *    status check run at once, any other result ends the wait with its words (`web.sourceOAuth.done.<result>`).
 * 5. A pasted code goes to `oauth:complete` with the flow's state, as on the desktop; on a timeout, a restart or a
 *    refused paste the flow is cancelled (`oauth:cancel`).
 *
 * Nothing reads `popup.closed` or `window.opener`: a provider page with its own `Cross-Origin-Opener-Policy` moves the
 * popup to another browsing context group, which cuts both; the status check and the channel work either way.
 */
import {
  createPastedCodeInbox,
  createSignInRunner,
  DEFAULT_OAUTH_FLOW_TTL_MS,
  raceDeadline,
  SIGN_IN_RESTARTED,
  SIGN_IN_TIMED_OUT,
  waitForJoinedOAuthFlow,
  type OAuthRedirectQuery,
  type OAuthStartResult,
  type SourceOAuthArgs,
  type SourceOAuthResult,
} from '@nexgile/app-ui/transport/source-oauth'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { i18n } from '@nexgile/shared/i18n'
import type { BroadcastChannelLike, HostToast } from './methods/types'
import { OAUTH_DONE_TEXT_KEYS, readSourceOAuthDone, SOURCE_OAUTH_CHANNEL, type SourceOAuthDoneMessage } from './source-oauth-message'

/** platform-api's hosted callback (WEB-16 step 4), on the app's own origin. */
export const SOURCE_CALLBACK_PATH = '/api/v1/oauth/source-callback'
export const SIGN_IN_POPUP_NAME = 'nexgile-source-sign-in'
export const SIGN_IN_POPUP_FEATURES = 'popup,width=520,height=720'
/** The notice shown when a blocked popup has no card to show its link (one at a time). */
export const SIGN_IN_LINK_TOAST_ID = 'source-sign-in-link'

/** The part of a popup this file uses: where it goes, and closing it. */
export interface SignInPopup {
  location: { href: string }
  close(): void
  /** It was open before this click: the window of a sign-in that was started over, or that this page began before a reload */
  reused?: boolean
}

export interface SourceOAuthDeps {
  invoke(channel: string, ...args: unknown[]): Promise<any>
  /** `window.open('', name, features)`; null when the browser blocked it */
  openPopup(): SignInPopup | null
  /** The tab's origin (`location.origin`) */
  origin(): string
  broadcastChannel(name: string): BroadcastChannelLike | null
  toast(toast: HostToast): void
  dismissToast(id: string): void
  /** Opens an address in a new tab with no opener (the notice's button, within the person's click) */
  openTab(url: string): void
  log(message: string, detail?: unknown): void
  /** How often `oauth:status` is asked (default 2 s) */
  pollIntervalMs?: number
}

export interface WebSourceOAuth {
  performOAuth(args: SourceOAuthArgs): Promise<SourceOAuthResult>
  submitOAuthCode(args: { sourceSlug: string; code: string }): Promise<boolean>
}

/** An http(s) provider address, or null (the runner's answer is checked before the popup or a link gets it). */
function providerUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch {
    return null
  }
}

/** Whether a window shows a page: what it shows of another site cannot be read. */
function showsPage(popup: Window): boolean {
  try {
    return popup.location.href !== 'about:blank'
  } catch {
    return true
  }
}

/**
 * The browser's popup, opened at once (in the click). It is opened without an address, so that a window of its name that
 * is still open keeps its page until the provider's address comes. `about:blank` would take the app's
 * `Cross-Origin-Opener-Policy` with it, by which the browser cuts such a window off from this tab: the provider's
 * address never reached it, and it stayed empty after **Start over**.
 */
export function browserSignInPopup(): SignInPopup | null {
  try {
    const popup = window.open('', SIGN_IN_POPUP_NAME, SIGN_IN_POPUP_FEATURES)
    if (!popup) return null
    const reused = showsPage(popup)
    if (reused) popup.focus()
    return { location: popup.location, close: () => { popup.close() }, reused }
  } catch {
    return null
  }
}

type Outcome =
  | { kind: 'status'; result: SourceOAuthResult }
  | { kind: 'pasted'; redirect: OAuthRedirectQuery }
  | { kind: 'done'; message: SourceOAuthDoneMessage }

export function createWebSourceOAuth(deps: SourceOAuthDeps): WebSourceOAuth {
  const pastedCodes = createPastedCodeInbox()
  const cancel = (flowId: string, state: string, error: string) =>
    deps.invoke(RPC_CHANNELS.oauth.CANCEL, { flowId, state, error }).catch(() => {})

  async function run(args: SourceOAuthArgs, signal: AbortSignal): Promise<SourceOAuthResult> {
    // 1. Within the click, before any await
    const popup = deps.openPopup()
    const closePopup = () => {
      try {
        popup?.close()
      } catch {
        // Already gone, or in another browsing context group
      }
    }
    const channel = deps.broadcastChannel(SOURCE_OAUTH_CHANNEL)
    let pasted: ReturnType<typeof pastedCodes.wait> | null = null
    let flowId: string | undefined
    let state: string | undefined
    const waiting = new AbortController()
    const onAbort = () => waiting.abort()
    signal.addEventListener('abort', onAbort, { once: true })
    let showedToast = false
    try {
      // 2. The sign-in, sent back to the hosted callback on this origin
      const start: OAuthStartResult = await deps.invoke(RPC_CHANNELS.oauth.START, {
        sourceSlug: args.sourceSlug,
        callbackUrl: deps.origin() + SOURCE_CALLBACK_PATH,
        sessionId: args.sessionId,
        authRequestId: args.authRequestId,
        joinLive: true,
        restart: args.restart,
      })
      const timeoutMs = start.expiresInMs ?? DEFAULT_OAUTH_FLOW_TTL_MS
      if (start.joined) {
        // The window that was open already is the one this sign-in goes on in
        if (!popup?.reused) closePopup()
        if (signal.aborted) return SIGN_IN_RESTARTED
        return await waitForJoinedOAuthFlow(deps.invoke, start.flowId, { timeoutMs, signal, pollIntervalMs: deps.pollIntervalMs })
      }
      flowId = start.flowId
      state = start.state
      if (signal.aborted) {
        closePopup()
        void cancel(flowId, state, SIGN_IN_RESTARTED.error!)
        return SIGN_IN_RESTARTED
      }
      const authUrl = providerUrl(start.authUrl)
      if (!authUrl) {
        closePopup()
        const error = i18n.t('web.sourceOAuth.failed')
        void cancel(flowId, state, error)
        return { success: false, error }
      }

      // 3. The provider, in the popup or behind a link from the person's own click
      let opened = false
      if (popup) {
        try {
          popup.location.href = authUrl
          opened = true
        } catch (error) {
          deps.log('[web-host] the sign-in window could not be sent to the provider', error instanceof Error ? error.message : error)
        }
      }
      if (!opened) {
        if (args.onSignInLink) {
          args.onSignInLink(authUrl)
        } else {
          showedToast = true
          deps.toast({
            id: SIGN_IN_LINK_TOAST_ID,
            message: i18n.t('web.sourceOAuth.popupBlocked'),
            sticky: true,
            action: { label: i18n.t('web.sourceOAuth.continue'), onClick: () => deps.openTab(authUrl) },
          })
        }
      }

      // 4. The runner says how it ended (sooner when /oauth/done posts), unless a code is pasted first
      pasted = pastedCodes.wait(args.sourceSlug)
      let onDone: ((message: SourceOAuthDoneMessage) => void) | null = null
      const done = new Promise<Outcome>((resolve) => {
        onDone = message => resolve({ kind: 'done', message })
      })
      const nudge = (wake: () => void) => {
        if (!channel) return () => {}
        const listener = (event: MessageEvent) => {
          const message = readSourceOAuthDone(event.data)
          if (!message || (message.source && message.source !== args.sourceSlug)) return
          if (message.result === 'ok') wake()
          else onDone?.(message)
        }
        channel.addEventListener('message', listener)
        return () => channel.removeEventListener('message', listener)
      }
      const statusWait = waitForJoinedOAuthFlow(deps.invoke, flowId, { timeoutMs, signal: waiting.signal, pollIntervalMs: deps.pollIntervalMs, nudge })
        .then((result): Outcome => ({ kind: 'status', result }))
      const outcome = await raceDeadline(
        Promise.race([statusWait, pasted.promise.then((redirect): Outcome => ({ kind: 'pasted', redirect })), done]),
        timeoutMs + 1_000,
      )
      waiting.abort()

      if (!outcome || (outcome.kind === 'status' && outcome.result === SIGN_IN_TIMED_OUT)) {
        void cancel(flowId, state, SIGN_IN_TIMED_OUT.error!)
        return SIGN_IN_TIMED_OUT
      }
      if (outcome.kind === 'status') {
        if (outcome.result === SIGN_IN_RESTARTED) void cancel(flowId, state, SIGN_IN_RESTARTED.error!)
        return outcome.result
      }
      if (outcome.kind === 'done') {
        // The hosted callback refused or failed (signed out, another account, no longer an editor…): nothing will
        // complete this flow, so end it with the page's words
        const error = i18n.t(OAUTH_DONE_TEXT_KEYS[outcome.message.result])
        void cancel(flowId, state, error)
        return { success: false, error }
      }

      // 5. A pasted code or redirect address, completed from this tab as on the desktop
      const query = outcome.redirect.query
      if (query.error) {
        const error = query.error_description || query.error
        await cancel(flowId, state, error)
        return { success: false, error }
      }
      if (!query.code) {
        const error = 'No authorization code received'
        await cancel(flowId, state, error)
        return { success: false, error }
      }
      if (query.state && query.state !== state) {
        const error = 'This code is from a different sign-in. Start the sign-in again.'
        await cancel(flowId, state, error)
        return { success: false, error }
      }
      const result = await deps.invoke(RPC_CHANNELS.oauth.COMPLETE, { flowId, code: query.code, state })
      return { success: !!result?.success, error: result?.error, email: result?.email }
    } catch (err) {
      closePopup()
      const error = err instanceof Error ? err.message : i18n.t('web.sourceOAuth.failed')
      if (flowId && state) void cancel(flowId, state, error)
      return { success: false, error }
    } finally {
      waiting.abort()
      signal.removeEventListener('abort', onAbort)
      pasted?.cancel()
      channel?.close()
      if (showedToast) deps.dismissToast(SIGN_IN_LINK_TOAST_ID)
    }
  }

  return {
    performOAuth: createSignInRunner(run),
    submitOAuthCode: async (args) => pastedCodes.submit(args.sourceSlug, args.code),
  }
}
