/**
 * The tab's platform client (WEB-03 step 1): one client in cookie mode for every
 * page of the web app (`@nexgile/platform-client`, PLT-13). Pages call `platform.call(id, input)`;
 * no file of `apps/web/src` calls `fetch` itself. It starts with the routes the shell calls (`api-routes.ts`)
 * and loads the others, with the schemas of their answers, at the first call that needs one (WEB-12's budget).
 *
 * - The session cookie is `HttpOnly` (PLT-03): no script reads it. The CSRF token comes from
 *   `GET /api/v1/me` (`session.ts` hands it to `setCsrfToken`) and lives in memory only; the client
 *   sends it as `X-CSRF-Token` on unsafe methods and fetches it again once after a 403 `csrf_invalid`.
 *   The client of a document's live connection begins with the same one (`tabCsrfToken`). A fresh token of somebody else,
 *   who has signed in in another tab, is not taken: the session loads the page anew for them (`isSamePerson`).
 * - A 401 goes to the session (`session.ts`), which signs the tab out. A 401 `reauth_required`
 *   (PLT-03's `requireRecentAuth`, for example deleting an organisation long after signing in) is
 *   told apart by its body: the tab then shows `web.signIn.reauthRequired` and goes to its
 *   `details.signInUrl` (`/api/v1/auth/sign-in?prompt=login&returnTo=<the page>`, or the way they signed in: our own
 *   page for a code by email, their organisation's provider), so the person signs in again and comes back to the same
 *   page.
 * - A 403 `org_suspended` (OPS-13: an operator suspended the organisation while the page was open) goes to the
 *   session too, which reads `GET /api/v1/me` again; the membership then says `suspended` and `OrgRoute` shows the
 *   suspension page.
 * - A 403 `legal_not_accepted` (OPS-14: the terms, acceptable use policy and privacy notice must be accepted first, at
 *   the first sign-in or after a version that asks for it) goes to the session, which shows the acceptance screen.
 * - A 403 `sso_required` (PLT-18: the organisation asks its members to sign in through its own identity provider)
 *   goes to the session with its `details.signInUrl` (`/api/v1/auth/sso/<slug>?returnTo=…`): the tab shows
 *   `web.signIn.ssoRequired`, then signs in there and comes back to the same page.
 * - A press whose answer got lost, because the network went or the server restarted, and that is made once more makes nothing
 *   twice (`samePress`), whether or not the page gives its request a key.
 * - Every other answer of 400 or more is the client's error handler's (OPS-09): its request id (the body's `requestId`,
 *   else the `X-Request-Id` header, as `PlatformApiError` reads it) becomes the tab's last one (`last-request-id.ts`),
 *   which the Help menu's "Report a problem" puts in its draft. A 401 keeps none: the session handles it.
 */
import { createClient, type PlatformClient, type Routes } from '@nexgile/platform-client'
import { waitingClient } from './before-call'
import { rememberRequestId } from './last-request-id'
import { rememberingClient } from './catching-up'
import { noteAnswer, noteAsked, noteDone, noteRefused, underWay } from './refused-request'
import { safeReturnTo } from './return-to'
import { SHELL_API_ROUTES } from './api-routes'
import { askingClient } from './restricted-ask'
import { withTraceparent } from './traceparent'
import { noticingClient } from './unread-answers'
import { noteServerDate } from '../server-clock'

/** The path a `details.signInUrl` of `reauth_required` has for a sign-in at the account server (PLT-03). */
const SIGN_IN_ROUTE = '/api/v1/auth/sign-in'
/** Our own page, which asks for a code by email also of somebody who is signed in, with `again=1` (ADR 0013). */
const SIGN_IN_PAGE = '/sign-in'
/** The path every `details.signInUrl` of `sso_required` starts with (PLT-18's `sso.auth.start`). */
const SSO_SIGN_IN_ROUTE = '/api/v1/auth/sso/'

/**
 * The `signInUrl` of a `reauth_required` answer when it is one of the platform's own ways to sign in again (at the
 * account server, by a code on our page, through an organisation's provider; on this origin, safe by the `returnTo`
 * rule), else null: an answer never sends the tab to another site.
 */
export function reauthSignInUrl(details: unknown): string | null {
  const url = (details as { signInUrl?: unknown } | null | undefined)?.signInUrl
  if (typeof url !== 'string' || safeReturnTo(url) !== url) return null
  const [path, query] = [url.split('?', 1)[0]!, new URLSearchParams(url.split('?')[1])]
  // without `again` the page would send somebody who is signed in straight back
  if (path === SIGN_IN_ROUTE || (path === SIGN_IN_PAGE && query.get('again') === '1')) return url
  return ssoSignInUrl(details)
}

/**
 * The `signInUrl` of a `sso_required` answer when it is the platform's own start of a sign-in through an
 * organisation's provider (`/api/v1/auth/sso/<slug>…` on this origin, safe by the `returnTo` rule), else null.
 */
export function ssoSignInUrl(details: unknown): string | null {
  const url = (details as { signInUrl?: unknown } | null | undefined)?.signInUrl
  if (typeof url !== 'string' || safeReturnTo(url) !== url) return null
  return url.startsWith(SSO_SIGN_IN_ROUTE) && url.length > SSO_SIGN_IN_ROUTE.length ? url : null
}

/** The `error.code` and `error.details` of an answer's body (read from a copy), or null. */
async function errorOf(res: Response): Promise<{ code: string; details: unknown } | null> {
  try {
    const body = (await res.clone().json()) as { error?: { code?: unknown; details?: unknown } }
    return typeof body?.error?.code === 'string' ? { code: body.error.code, details: body.error.details } : null
  } catch {
    return null
  }
}

/** The request id of a failed answer: its body's `error.requestId` (read from a copy), else its `X-Request-Id`. */
async function requestIdOfAnswer(res: Response): Promise<string | null> {
  try {
    const body = (await res.clone().json()) as { error?: { requestId?: unknown } }
    const id = body?.error?.requestId
    if (typeof id === 'string' && id) return id
  } catch {
    // Not JSON (a proxy's error page): the header may still have it
  }
  return res.headers.get('x-request-id')
}

/** Reads a 401's error body (a copy of it) and returns the sign-in address of `reauth_required`. */
async function reauthOf(res: Response): Promise<string | null> {
  try {
    const body = (await res.clone().json()) as { error?: { code?: unknown; details?: unknown } }
    return body?.error?.code === 'reauth_required' ? reauthSignInUrl(body.error.details) : null
  } catch {
    return null
  }
}

/** The `fetch` the client calls (a URL string and its options). */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export interface WebPlatformClientOptions {
  /** Called on every 401: with the sign-in address for `reauth_required`, else with null. */
  onUnauthorized(reauthUrl: string | null): void
  /** Called on every 403 `org_suspended` (OPS-13). */
  onOrgSuspended?(): void
  /** Called on every 403 `sso_required` (PLT-18) with its checked sign-in address. */
  onSsoRequired?(signInUrl: string): void
  /** Called on every 403 `legal_not_accepted` (OPS-14). */
  onLegalNotAccepted?(): void
  /** Called on every 403 `address_refused` (CTL-4) with what it says and the address that was asked. */
  onAddressRefused?(details: unknown, url: string): void
  /** Called on every 403 `own_key_refused` (CTL-9): the organisation's own key was taken away or does not answer. */
  onOwnKeyRefused?(details: unknown, url: string): void
  /** Whether a fresh CSRF token is that of the person whose page this is; by default nobody asks. */
  isSamePerson?(me: unknown): boolean
  /** Tests pass their own. */
  fetch?: FetchLike
  /** The whole route table; by default a chunk of its own. Tests pass their own. */
  moreRoutes?: () => Promise<Routes>
}

/** What a page needs without the rest: the schemas of all routes take a browser nearly half a second. The bell is on every page. */
const studioRoutes = async () => (await import('@nexgile/platform-client/studio-routes')).STUDIO_AREA_ROUTES
const mapRoutes = async () => (await import('@nexgile/platform-client/company-map-routes')).COMPANY_MAP_AREA_ROUTES
const sourceRoutes = async () => (await import('@nexgile/platform-client/schemas/company-map-sources')).COMPANY_SOURCE_ROUTES
/** The sources of Settings, Data and what hangs on them: the map's page of one source asks for them. */
const dataRoutes = async () => {
  const [connections, notes, pages, rows, across] = await Promise.all([
    import('@nexgile/platform-client/schemas/data-connections'), import('@nexgile/platform-client/schemas/data-notes'),
    import('@nexgile/platform-client/schemas/data-pages'), import('@nexgile/platform-client/schemas/data-rows'), import('@nexgile/platform-client/schemas/data-across'),
  ])
  return { ...connections.DATA_CONNECTION_ROUTES, ...notes.DATA_NOTE_ROUTES, ...pages.DATA_PAGE_ROUTES, ...rows.DATA_ROWS_ROUTES, ...across.DATA_ACROSS_ROUTES }
}
const notificationRoutes = async () => (await import('@nexgile/platform-client/schemas/notifications')).NOTIFICATION_ROUTES
const skillRoutes = async () => (await import('@nexgile/platform-client/skills-library')).SKILLS_LIBRARY_ROUTES
const guestRoutes = async () => (await import('@nexgile/platform-client/schemas/guests')).GUEST_ROUTES
const ROUTES_OF: Record<string, () => Promise<Partial<Routes>>> = { 'guest.': guestRoutes, 'studio.': studioRoutes, 'studioLink.': studioRoutes, companyMap: mapRoutes, 'companySources.': sourceRoutes, 'data.': dataRoutes, 'me.notification': notificationRoutes, 'skills.library.': skillRoutes }

/**
 * An area says where its routes are as its code comes (`specs/route-parts.ts`, `studio/route-parts.ts`, `company-map/route-parts.ts`); until then a call of one loads the
 * whole table. They stand before what is there: the client takes the first beginning that fits, and `studio.` fits every route of Studio.
 */
export function addRouteParts(parts: Readonly<Record<string, () => Promise<Partial<Routes>>>>): void {
  const before = { ...ROUTES_OF }
  for (const start of Object.keys(before)) delete ROUTES_OF[start]
  Object.assign(ROUTES_OF, parts, { ...before, ...parts })
}

/** The web app's client: cookie mode, `X-Nexgile-Client: web`, the 401 handling above. */
export function createWebPlatformClient(options: WebPlatformClientOptions): PlatformClient {
  // Bound at creation: no file of apps/web/src calls the global fetch by name
  const baseFetch: FetchLike = options.fetch ?? globalThis.fetch.bind(globalThis)
  // The client calls onUnauthorized right after the response that answered 401, so the address
  // read from that response is the one this call hands on
  let reauth: string | null = null
  return createClient<Routes>({
    routes: SHELL_API_ROUTES,
    moreRoutes: options.moreRoutes ?? (async () => (await import('./all-routes')).allRoutes()),
    ...(!options.moreRoutes && { routesOf: ROUTES_OF, otherRoutesOf: async () => (await import('./route-parts')).ROUTE_PARTS }),
    baseUrl: '',
    auth: { type: 'cookie' },
    clientName: 'web',
    samePress: true,
    ...(options.isSamePerson && { isSamePerson: options.isSamePerson }),
    fetch: (async (url: string, init: RequestInit) => {
      // OPS-04: every call starts a trace that platform-api continues (traceparent.ts)
      const asked = noteAsked(init.method)
      const res = await baseFetch(url, withTraceparent(init)).catch((lost: unknown) => {
        if (asked) underWay.delete(asked)
        throw lost
      })
      noteServerDate(res.headers.get('date'))
      // Before the page sees the error, so "Report a problem" already carries its id
      if (res.status >= 400 && res.status !== 401) rememberRequestId(await requestIdOfAnswer(res))
      if (res.ok) noteDone(init.method, url)
      // What a form holds when it closes now was not sent (`closed-typing.ts`)
      noteAnswer(init.method, res.status, asked)
      if (res.status === 401) {
        reauth = await reauthOf(res)
        // so that the notice after the sign-in goes away once the same request went well (`refused-request.ts`)
        if (reauth !== null) noteRefused(init.method, url)
      }
      else if (res.status === 403 && (options.onOrgSuspended || options.onSsoRequired || options.onLegalNotAccepted || options.onAddressRefused || options.onOwnKeyRefused)) {
        const error = await errorOf(res)
        if (error?.code === 'org_suspended') options.onOrgSuspended?.()
        else if (error?.code === 'legal_not_accepted') options.onLegalNotAccepted?.()
        else if (error?.code === 'address_refused') options.onAddressRefused?.(error.details, url)
        else if (error?.code === 'own_key_refused') options.onOwnKeyRefused?.(error.details, url)
        else if (error?.code === 'sso_required') {
          const url = ssoSignInUrl(error.details)
          if (url) options.onSsoRequired?.(url)
        }
      }
      return res
    }) as typeof fetch,
    onUnauthorized: () => {
      const url = reauth
      reauth = null
      options.onUnauthorized(url)
    },
  })
}

let unauthorizedHandler: (reauthUrl: string | null) => void = () => {}
let orgSuspendedHandler: () => void = () => {}
let ssoRequiredHandler: (signInUrl: string) => void = () => {}
let legalNotAcceptedHandler: () => void = () => {}
let addressRefusedHandler: (details: unknown, url: string) => void = () => {}
let ownKeyRefusedHandler: (details: unknown, url: string) => void = () => {}
let samePersonHandler: (me: unknown) => boolean = () => true

/** `session.ts` installs what a 401 does (one handler for the tab). */
export function setUnauthorizedHandler(handler: (reauthUrl: string | null) => void): void {
  unauthorizedHandler = handler
}

/** `session.ts` installs what a 403 `org_suspended` does (OPS-13). */
export function setOrgSuspendedHandler(handler: () => void): void {
  orgSuspendedHandler = handler
}

/** `session.ts` installs what a 403 `sso_required` does (PLT-18). */
export function setSsoRequiredHandler(handler: (signInUrl: string) => void): void {
  ssoRequiredHandler = handler
}

/** `session.ts` installs what a 403 `legal_not_accepted` does (OPS-14). */
export function setLegalNotAcceptedHandler(handler: () => void): void {
  legalNotAcceptedHandler = handler
}

/** `session.ts` installs what a 403 `address_refused` does (CTL-4). */
export function setAddressRefusedHandler(handler: (details: unknown, url: string) => void): void {
  addressRefusedHandler = handler
}

/** `session.ts` installs what a 403 `own_key_refused` does (CTL-9). */
export function setOwnKeyRefusedHandler(handler: (details: unknown, url: string) => void): void {
  ownKeyRefusedHandler = handler
}

/** `session.ts` installs whose page this is. */
export function setSamePersonHandler(handler: (me: unknown) => boolean): void {
  samePersonHandler = handler
}
/** Whether that answer of `GET /api/v1/me` is still that of the person whose page this is, for a client of the tab's own. */
export const isSamePerson = (me: unknown): boolean => samePersonHandler(me)

const tabClient = rememberingClient(waitingClient(askingClient(noticingClient(createWebPlatformClient({
  onUnauthorized: url => unauthorizedHandler(url),
  onOrgSuspended: () => orgSuspendedHandler(),
  onSsoRequired: url => ssoRequiredHandler(url),
  onLegalNotAccepted: () => legalNotAcceptedHandler(),
  onAddressRefused: (details, url) => addressRefusedHandler(details, url),
  onOwnKeyRefused: (details, url) => ownKeyRefusedHandler(details, url),
  isSamePerson,
})))))
let tabToken: string | null = null

/** The tab's client. It asks the person before a text that rests on restricted sources goes on (TRC-9), and before a setting that is kept in code is changed by hand (CLI-10), wherever that is. */
export const platform: PlatformClient = {
  ...tabClient,
  setCsrfToken(token) {
    tabClient.setCsrfToken(token)
    tabToken = token
  },
}

/**
 * The CSRF token that the session gave the tab's client (null before the first answer and once signed out), for a client
 * of the tab's own that handles a 401 in another way: it need not ask `GET /api/v1/me` again. In memory only, like there.
 */
export const tabCsrfToken = (): string | null => tabToken
