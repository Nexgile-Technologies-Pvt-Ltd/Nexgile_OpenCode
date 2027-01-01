/**
 * Client side of source sign-in, shared by the Electron preload and the WebUI adapter.
 *
 * The server runs one OAuth flow per workspace and source (handlers/rpc/oauth.ts). A client
 * that asks while that flow is live gets `{ joined: true, flowId }` from oauth:start, opens no
 * browser, and waits here until the flow ends. One sign-in then answers every session waiting
 * on the source.
 */
import { isWebPage } from '@nexgile/shared/utils/url-safety'

export interface SourceOAuthArgs {
  sourceSlug: string
  sessionId?: string
  authRequestId?: string
  /** Replace the live sign-in for this source (its browser window was closed or lost) */
  restart?: boolean
  /**
   * The browser blocked the sign-in's window (the web app, WEB-16): the card that started the sign-in shows a
   * "Continue sign-in" link to this provider address, which opens it in a new tab from the person's click. The
   * desktop never calls it.
   */
  onSignInLink?: (authUrl: string) => void
}

export interface SourceOAuthResult {
  success: boolean
  error?: string
  email?: string
}

export type OAuthStartResult =
  | { joined: true; flowId: string; expiresInMs?: number }
  | { joined?: undefined; authUrl: string; state: string; flowId: string; expiresInMs?: number }

type Invoke = (channel: string, ...args: any[]) => Promise<any>

/** Flow lifetime when the server doesn't report one (its flow store keeps flows 5 minutes). */
export const DEFAULT_OAUTH_FLOW_TTL_MS = 5 * 60 * 1000
const POLL_INTERVAL_MS = 2_000

export const SIGN_IN_RESTARTED: SourceOAuthResult = { success: false, error: 'A new sign-in replaced this one.' }
export const SIGN_IN_TIMED_OUT: SourceOAuthResult = { success: false, error: 'The sign-in timed out. Try again.' }
export const NO_SIGN_IN_PAGE: SourceOAuthResult = { success: false, error: 'The source names no page of the web for its sign-in.' }

/**
 * One sign-in per card at a time: a repeat call for the same source and card (a double click)
 * shares the running one, and a restart abandons every sign-in this client runs for the source.
 * `run` starts synchronously, so a browser can still open a window within the click.
 */
export function createSignInRunner(
  run: (args: SourceOAuthArgs, signal: AbortSignal) => Promise<SourceOAuthResult>,
): (args: SourceOAuthArgs) => Promise<SourceOAuthResult> {
  const running = new Map<string, { sourceSlug: string; promise: Promise<SourceOAuthResult>; abort: () => void }>()
  return (args) => {
    const key = [args.sourceSlug, args.sessionId ?? '', args.authRequestId ?? ''].join('\u0000')
    const current = running.get(key)
    if (current && !args.restart) return current.promise
    if (args.restart) {
      for (const signIn of running.values()) {
        if (signIn.sourceSlug === args.sourceSlug) signIn.abort()
      }
    }
    const controller = new AbortController()
    const promise = run(args, controller.signal).finally(() => {
      if (running.get(key)?.promise === promise) running.delete(key)
    })
    running.set(key, { sourceSlug: args.sourceSlug, promise, abort: () => controller.abort() })
    return promise
  }
}

/**
 * Wait until a flow this client joined ends and report how it ended. Gives up when the flow's
 * lifetime runs out or `signal` aborts (the user restarted the sign-in).
 *
 * `nudge` subscribes to a hint that the flow may have ended (the web app's `/oauth/done` page,
 * WEB-16): the next status check then runs at once instead of after the interval. It returns
 * the unsubscribe.
 */
export async function waitForJoinedOAuthFlow(
  invoke: Invoke,
  flowId: string,
  opts: { timeoutMs: number; signal?: AbortSignal; pollIntervalMs?: number; nudge?: (wake: () => void) => () => void },
): Promise<SourceOAuthResult> {
  const deadline = Date.now() + opts.timeoutMs
  const interval = opts.pollIntervalMs ?? POLL_INTERVAL_MS
  let woken = false
  let endNap: (() => void) | null = null
  const unsubscribe = opts.nudge?.(() => {
    woken = true
    endNap?.()
  })
  try {
    while (Date.now() < deadline) {
      if (!woken) {
        const nap = new AbortController()
        endNap = () => nap.abort()
        const onAbort = () => nap.abort()
        opts.signal?.addEventListener('abort', onAbort, { once: true })
        await sleep(Math.min(interval, deadline - Date.now()), nap.signal)
        opts.signal?.removeEventListener('abort', onAbort)
        endNap = null
      }
      woken = false
      if (opts.signal?.aborted) return SIGN_IN_RESTARTED
      try {
        const status = await invoke('oauth:status', { flowId })
        if (!status.live) return status.outcome ?? { success: false, error: 'The sign-in ended without completing.' }
      } catch {
        // Transport hiccup: keep waiting until the deadline
      }
    }
    return SIGN_IN_TIMED_OUT
  } finally {
    unsubscribe?.()
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<null> {
  return raceDeadline(new Promise<never>(() => {}), ms, signal)
}

/** Settle with `promise`'s value, or null once `timeoutMs` passes or `signal` aborts. */
export function raceDeadline<T>(promise: Promise<T>, timeoutMs: number, signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const settle = (finish: () => void) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      finish()
    }
    const onAbort = () => settle(() => resolve(null))
    const timer = setTimeout(onAbort, Math.max(0, timeoutMs))
    signal?.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => settle(() => resolve(value)),
      error => settle(() => reject(error)),
    )
  })
}

/** What a redirect carries: the code, the state it answers, or the provider's error. */
export interface OAuthRedirectQuery { query: Record<string, string> }

/**
 * Turn what someone pasted into the sign-in's code box (MCP-06, ported from the Coding Agent's
 * "Paste auth code") into the redirect's query. Some providers show the code on a page instead
 * of redirecting, and a redirect to this computer can fail to arrive: either the code alone or
 * the whole redirect address can be pasted. Null when nothing usable was pasted.
 */
export function parsePastedAuthCode(input: string): OAuthRedirectQuery | null {
  const text = input.trim()
  if (!text) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    let url: URL
    try { url = new URL(text) } catch { return null }
    const params = new URLSearchParams(url.search)
    // Some providers put the answer in the fragment
    if (!params.has('code') && !params.has('error') && url.hash) {
      for (const [key, value] of new URLSearchParams(url.hash.slice(1))) params.set(key, value)
    }
    const query: Record<string, string> = {}
    for (const key of ['code', 'state', 'error', 'error_description']) {
      const value = params.get(key)
      if (value) query[key] = value
    }
    return query.code || query.error ? { query } : null
  }
  return { query: { code: text } }
}

/**
 * Codes pasted in the app, one waiting sign-in per source. A sign-in waits on its source's
 * paste and on its loopback redirect together; whichever comes first completes it.
 */
export function createPastedCodeInbox() {
  const waiting = new Map<string, (redirect: OAuthRedirectQuery) => void>()
  return {
    /** Wait for a paste for `sourceSlug`; `cancel` stops waiting (the sign-in ended). */
    wait(sourceSlug: string): { promise: Promise<OAuthRedirectQuery>; cancel: () => void } {
      let deliver!: (redirect: OAuthRedirectQuery) => void
      const promise = new Promise<OAuthRedirectQuery>(resolve => { deliver = resolve })
      waiting.set(sourceSlug, deliver)
      return { promise, cancel: () => { if (waiting.get(sourceSlug) === deliver) waiting.delete(sourceSlug) } }
    },
    /** Hand a pasted code to the source's sign-in. False when none is waiting or nothing usable was pasted. */
    submit(sourceSlug: string, input: string): boolean {
      const deliver = waiting.get(sourceSlug)
      const redirect = parsePastedAuthCode(input)
      if (!deliver || !redirect) return false
      waiting.delete(sourceSlug)
      deliver(redirect)
      return true
    },
  }
}

/** Where a provider sends the browser back to, on the person's own computer. */
export interface RedirectListener {
  url: string
  promise: Promise<OAuthRedirectQuery>
  /** The state of the sign-in whose answer is awaited: any page can open the address, and only this answer is taken */
  expectState(state: string): Promise<void> | void
  close(): void
}

export interface LocalSignInPorts {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  /** Opens a page in the person's browser */
  openPage(url: string): Promise<void>
  createCallbackServer(): Promise<RedirectListener>
}

/** The sign-in to a source from a program on the person's computer: the desktop app and the program for the terminal. */
export function createLocalSourceSignIn({ invoke, openPage, createCallbackServer }: LocalSignInPorts) {
  const pastedCodes = createPastedCodeInbox()
  async function runSourceOAuth(args: SourceOAuthArgs, signal: AbortSignal): Promise<SourceOAuthResult> {
    let callbackServer: RedirectListener | null = null
    let pasted: ReturnType<typeof pastedCodes.wait> | null = null
    let flowId: string | undefined
    let state: string | undefined

    try {
      // 1. Start local callback server to receive OAuth redirect
      callbackServer = await createCallbackServer()
      const callbackUrl = `${callbackServer.url}/callback`

      // 2. Ask server to prepare the flow (PKCE, auth URL, store in flow store), or join the live one
      const startResult = await invoke('oauth:start', {
        sourceSlug: args.sourceSlug,
        callbackUrl,
        sessionId: args.sessionId,
        authRequestId: args.authRequestId,
        joinLive: true,
        restart: args.restart,
      }) as OAuthStartResult
      const timeoutMs = startResult.expiresInMs ?? DEFAULT_OAUTH_FLOW_TTL_MS
      if (startResult.joined) {
        callbackServer.close()
        callbackServer = null
        if (signal.aborted) return SIGN_IN_RESTARTED
        return await waitForJoinedOAuthFlow(invoke, startResult.flowId, { timeoutMs, signal })
      }
      flowId = startResult.flowId
      state = startResult.state
      // Restarted: end this flow (a no-op if the restart already replaced it) so nothing waits on
      // a flow whose callback server is gone
      const abandon = () => {
        invoke('oauth:cancel', { flowId, state, error: SIGN_IN_RESTARTED.error }).catch(() => {})
        return SIGN_IN_RESTARTED
      }
      if (signal.aborted) return abandon()

      // 3. Open browser for user consent (local — must open on the user's machine, not remote server)
      pasted = pastedCodes.wait(args.sourceSlug)
      // The source's own server names this address, and the system starts a program for one that is no page
      if (!isWebPage(startResult.authUrl)) {
        await invoke('oauth:cancel', { flowId, state, error: NO_SIGN_IN_PAGE.error })
        return NO_SIGN_IN_PAGE
      }
      await callbackServer.expectState(state)
      await openPage(startResult.authUrl)

      // 4. Wait for OAuth provider to redirect to our callback server (or for its code to be
      //    pasted), but not past the flow's lifetime (the server forgets it then) or a restart
      const callback = await raceDeadline(Promise.race([
        callbackServer.promise.then(({ query }) => ({ query, pasted: false })),
        pasted.promise.then(({ query }) => ({ query, pasted: true })),
      ]), timeoutMs, signal)
      if (!callback) {
        if (signal.aborted) return abandon()
        await invoke('oauth:cancel', { flowId, state, error: SIGN_IN_TIMED_OUT.error })
        return SIGN_IN_TIMED_OUT
      }

      // 5. Check for errors from the provider (the reason reaches clients that joined the flow)
      if (callback.query.error) {
        const error = callback.query.error_description || callback.query.error
        await invoke('oauth:cancel', { flowId, state, error })
        return { success: false, error }
      }

      const code = callback.query.code
      if (!code) {
        const error = 'No authorization code received'
        await invoke('oauth:cancel', { flowId, state, error })
        return { success: false, error }
      }
      // An answer of another sign-in. Only a code that the person pasted may come without a state: a redirect without one
      // is no answer to this sign-in, and would connect the source to the account of whoever made the address
      if (callback.query.state ? callback.query.state !== state : !callback.pasted) {
        const error = 'This code is from a different sign-in. Start the sign-in again.'
        await invoke('oauth:cancel', { flowId, state, error })
        return { success: false, error }
      }

      // 6. Send code to server for token exchange + credential storage
      const result = await invoke('oauth:complete', { flowId, code, state }) as SourceOAuthResult
      return { success: result.success, error: result.error, email: result.email }
    } catch (err) {
      const error = err instanceof Error ? err.message : 'OAuth flow failed'
      // Clean up server-side flow on error
      if (flowId && state) {
        invoke('oauth:cancel', { flowId, state, error }).catch(() => {})
      }
      return { success: false, error }
    } finally {
      callbackServer?.close()
      pasted?.cancel()
    }
  }
  return {
    performOAuth: createSignInRunner(runSourceOAuth),
    submitOAuthCode: async (args: { sourceSlug: string; code: string }): Promise<boolean> => pastedCodes.submit(args.sourceSlug, args.code),
  }
}
