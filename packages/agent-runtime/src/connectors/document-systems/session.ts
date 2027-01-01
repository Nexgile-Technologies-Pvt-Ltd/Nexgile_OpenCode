/**
 * A signed-in connection to a document system, as the readers of `@nexgile/document-systems` use one: every call goes to a host that belongs to the
 * system, signed for that host alone, and what goes wrong is a word of ours. The answer of the system stands in no message.
 */
import { ATLASSIAN_API_HOST, GOOGLE_ADMIN_HOST, GRAPH_HOST } from '@nexgile/document-systems/hosts'
import { googleReasonOf } from '@nexgile/document-systems/google-drives'
import { BusyProblem } from '@nexgile/document-systems/problems'
import type { SignedFor, SystemAnswer, SystemConfig, SystemPlace, SystemRequest, SystemSession } from '@nexgile/document-systems/session'
import type { Fetch } from '../../http/index.ts'
import { networkFailure } from '../failure.ts'
import { SystemProblem, type SystemProblemCode, SYSTEMS, type SystemName, TOO_LARGE } from '../../knowledge-sources/document-system.ts'
import { baseOfConfluence, type DocumentSystemSettings, wayIntoSystem } from './settings.ts'
import { GOOGLE_SCOPES, GRAPH, ORGANISATION, type SystemSignIn } from './sign-in.ts'

const GOOGLE_API_HOST = 'www.googleapis.com'
const NOTION_API_HOST = 'api.notion.com'
/** Files of Confluence in the cloud lie there. The address that leads to one carries its right. */
const ATLASSIAN_MEDIA_HOST = 'api.media.atlassian.com'
/** The version that the readers were written for: https://developers.notion.com/reference/versioning */
const NOTION_VERSION = '2026-03-11'
const ANSWER_WITHIN_MS = 30_000
const MOST_BYTES = 8 * 1024 * 1024
const MOST_REDIRECTS = 5
/** `ISV|<company>|<app>` is the form that Microsoft asks for, and it is as good for the others. It says nothing about the customer. */
const AGENT = 'ISV|Nexgile|AgentRuntime/1'

/** What the package calls each system. */
export const KINDS = { sharepoint: 'sharepoint', google_drive: 'google_drive', confluence: 'confluence_cloud', confluence_data_center: 'confluence_datacenter', notion: 'notion' } as const satisfies Record<SystemName, string>

export interface SessionParts {
  settings: DocumentSystemSettings
  signIn: SystemSignIn
  /** Whether a key of the organisation at Atlassian was given. */
  hasOrganisationKey: boolean
  /** Of a Confluence in the cloud: the address of its gateway, once somebody has asked for it. The id of a site never changes. */
  gateway: { address: string | null }
  fetch: Fetch
  now(): Date
  /** Of SharePoint: the sites that the settings name, as somebody has found them. */
  places: readonly SystemPlace[]
  signal?: AbortSignal
}

const hostOf = (address: string): string => new URL(address).hostname.replace(/^\[|\]$/g, '')
const jsonIn = (answer: Pick<SystemAnswer, 'json'>): Record<string, unknown> => {
  try {
    const value = answer.json()
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
const retryAfterOf = ({ headers }: Pick<SystemAnswer, 'headers'>): string | null => headers.get('retry-after')?.slice(0, 40) ?? null
const busy = (message: string, answer: SystemAnswer): BusyProblem<SystemProblemCode> => new BusyProblem<SystemProblemCode>('too_many_requests', message, retryAfterOf(answer))
const notAllowed = (): SystemProblem => new SystemProblem('address_invalid', 'The system names an address that is none of its own, and the Runtime does not go there.')

export function openSession({ settings, signIn, hasOrganisationKey, gateway, fetch, now, places, signal: outer }: SessionParts): SystemSession {
  const { system } = settings
  const { title } = SYSTEMS[system]
  const isConfluence = system === 'confluence' || system === 'confluence_data_center'
  const own = isConfluence ? baseOfConfluence(settings) : null
  const config: SystemConfig = {
    places,
    // the status of a page is asked for only where somebody wants to know it
    ...(own !== null && { address: own, readsStates: false }),
    // the service of SharePoint itself takes a token of the machine as well as one that was got with a certificate
    ...(system === 'sharepoint' && { credential: wayIntoSystem(settings.sign_in) === 'secret' ? 'secret' : 'certificate' }),
  }
  const sites = new Set(places.map(({ ref }) => hostOf(ref)))
  const service = system === 'sharepoint' ? GRAPH : system === 'google_drive' ? GOOGLE_SCOPES.drive : ''
  /** Where a call may go at all, also when an answer leads there. */
  const mayCall = (host: string): boolean =>
    system === 'sharepoint' ? host === GRAPH_HOST || sites.has(host)
    : system === 'google_drive' ? host === GOOGLE_API_HOST || host === GOOGLE_ADMIN_HOST
    : system === 'notion' ? host === NOTION_API_HOST
    : host === hostOf(own!) || (system === 'confluence' && (host === ATLASSIAN_API_HOST || host === ATLASSIAN_MEDIA_HOST))
  /** Where the usual sign-in of the connection goes along. */
  const isSignedAt = (host: string): boolean =>
    system === 'sharepoint' ? host === GRAPH_HOST : system === 'google_drive' ? host === GOOGLE_API_HOST : system === 'confluence' ? host === ATLASSIAN_API_HOST : mayCall(host)

  async function send(address: string, { method = 'GET', headers, body, timeoutMs = ANSWER_WITHIN_MS, maxBytes = MOST_BYTES, readBody = true, stream = false, maxRedirects = 0, signal }: SystemRequest, signature: string | null): Promise<SystemAnswer> {
    const limit = new AbortController()
    const timer = setTimeout(() => limit.abort(), timeoutMs)
    const signals = AbortSignal.any([limit.signal, ...[outer, signal].filter((one) => one !== undefined)])
    try {
      let at = new URL(address)
      let head: Record<string, string> = {
        accept: 'application/json', ...headers, 'user-agent': AGENT, ...(system === 'notion' && { 'notion-version': NOTION_VERSION }), ...(signature !== null && { authorization: signature }),
      }
      for (let hop = 0; ; hop++) {
        if (!mayCall(at.hostname.replace(/^\[|\]$/g, '')) || (at.protocol !== 'https:' && !(own !== null && at.origin === new URL(own).origin))) throw notAllowed()
        const response = await fetch(at.href, { method, headers: head, redirect: 'manual', signal: signals, ...(body !== undefined && { body: body as NonNullable<RequestInit['body']> }), ...(settings.ca !== undefined && { tls: { ca: settings.ca } }) } as RequestInit)
        const { status } = response
        if (status >= 300 && status < 400) {
          await response.body?.cancel().catch(() => {})
          const leads = response.headers.get('location')
          // each of them is a page to sign in on, or an address that somebody has to write into the settings
          if (hop >= Math.min(maxRedirects, MOST_REDIRECTS) || leads === null || !URL.canParse(leads, at.href)) throw new SystemProblem('address_invalid', `${title} sends the Runtime on to another address (HTTP ${status}). Write the right one into the settings of the connection.`)
          const next = new URL(leads, at.href)
          if (next.origin !== at.origin) {
            const { authorization: _authorization, ...rest } = head
            head = rest
          }
          at = next
          continue
        }
        if (stream && status >= 200 && status < 300) return { status, headers: response.headers, body: new Uint8Array(), stream: response.body ?? new Blob([]).stream(), text: () => '', json: () => null }
        const bytes = readBody ? await bytesOf(response, maxBytes) : (await response.body?.cancel().catch(() => {}), new Uint8Array())
        const text = () => new TextDecoder().decode(bytes)
        return { status, headers: response.headers, body: bytes, text, json: () => JSON.parse(text()) as unknown }
      }
    } catch (error) {
      if (error instanceof SystemProblem) throw error
      signal?.throwIfAborted()
      outer?.throwIfAborted()
      if (limit.signal.aborted) throw new SystemProblem('unreachable', `${title} did not answer in time.`)
      const { code, message } = networkFailure(error, title)
      throw new SystemProblem(code === 'not_trusted' ? 'not_trusted' : 'unreachable', message)
    } finally {
      clearTimeout(timer)
    }
  }

  async function bytesOf(response: Response, most: number): Promise<Uint8Array> {
    const pieces: Uint8Array[] = []
    let size = 0
    for await (const piece of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
      size += piece.byteLength
      if (size > most) throw new SystemProblem('unreachable', `The answer of ${title} is too large.`, TOO_LARGE)
      pieces.push(piece)
    }
    return Buffer.concat(pieces)
  }

  const away = (answer: SystemAnswer): SystemProblem | BusyProblem<SystemProblemCode> => {
    const { status } = answer
    if (status === 429) return busy(`${title} asks the Runtime to wait.`, answer)
    const message = `${title} has a problem (HTTP ${status}).`
    // 529 is the word of Notion for the same: it has too much to do, and says when to come again
    return status === 503 || status === 529 ? new BusyProblem<SystemProblemCode>('unreachable', message, retryAfterOf(answer)) : new SystemProblem('unreachable', message)
  }
  const isAway = ({ status }: SystemAnswer): boolean => status === 429 || status >= 500

  /** The id of a site in the cloud, which anybody may ask the site for. A token with scopes works at the gateway only. */
  async function gatewayOf(): Promise<string> {
    if (gateway.address !== null) return gateway.address
    const answer = await send(`${new URL(own!).origin}/_edge/tenant_info`, {}, null)
    if (isAway(answer)) throw away(answer)
    const { cloudId } = jsonIn(answer)
    if (answer.status !== 200 || typeof cloudId !== 'string' || !/^[0-9a-f-]{36}$/i.test(cloudId)) throw new SystemProblem('not_confluence', 'There is no Confluence in the cloud at this address.')
    return (gateway.address = `https://${ATLASSIAN_API_HOST}/ex/confluence/${cloudId.toLowerCase()}/wiki`)
  }
  const base = async (): Promise<string> =>
    system === 'sharepoint' ? `${GRAPH}/v1.0` : system === 'google_drive' ? `https://${GOOGLE_API_HOST}/drive/v3` : system === 'notion' ? `https://${NOTION_API_HOST}` : system === 'confluence' ? gatewayOf() : own!

  /** What a no to the sign-in means: Confluence in the cloud says it also when the token is good, and may not do this. */
  const refused = (answer: SystemAnswer): SystemProblem =>
    system === 'confluence' && /scope does not match/i.test(answer.text().slice(0, 2000)) ? new SystemProblem('rights_missing', 'The token lacks a right that is needed.')
    : new SystemProblem('credential_refused', signIn.isRenewed ? `${title} does not take the sign-in of the connection.` : `${title} does not take the token of the connection.`)

  /** Google says with a 403 that somebody asks too often. */
  const googleBusy = (answer: SystemAnswer): BusyProblem<SystemProblemCode> | null => (GOOGLE_BUSY.has(googleReasonOf(answer) ?? '') ? busy('Google asks the Runtime to wait.', answer) : null)
  /** What a 403 says about the connection. Null: it is about the one thing that was asked for. */
  function refusal(answer: SystemAnswer): SystemProblem | BusyProblem<SystemProblemCode> | null {
    if (system === 'notion') return jsonIn(answer).code === 'restricted_resource' ? new SystemProblem('rights_missing', 'The connection of Notion lacks the capability "Read content".', undefined, ['Read content']) : null
    if (system !== 'google_drive') return null
    const reason = googleReasonOf(answer) ?? ''
    if (GOOGLE_OFF.has(reason)) return new SystemProblem('api_disabled', 'The Google Drive API is not turned on in the project of the service account.')
    if (reason === 'domainPolicy') return new SystemProblem('policy_blocked', 'A rule of the administrator of Google Workspace keeps programs out of Drive.')
    if (reason === 'insufficientPermissions' || reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') return new SystemProblem('rights_missing', 'The sign-in lacks the right to read Drive.', undefined, [GOOGLE_SCOPES.drive])
    return googleBusy(answer)
  }

  /** A call that is not one of the usual service. Without the right to it the connection works all the same, so what is refused is `rights_missing`. */
  async function askOther(address: string, signedFor: SignedFor, init: SystemRequest): Promise<SystemAnswer> {
    const host = hostOf(address)
    const other =
      signedFor === 'site' && system === 'sharepoint' && sites.has(host) ? `https://${host}`
      : (signedFor === 'members' || signedFor === 'users') && system === 'google_drive' && host === GOOGLE_ADMIN_HOST ? GOOGLE_SCOPES[signedFor]
      : signedFor === 'organisation' && hasOrganisationKey && host === ATLASSIAN_API_HOST ? ORGANISATION
      : null
    if (other === null) throw notAllowed()
    const missing = () => new SystemProblem('rights_missing', `The account of the connection may not ask that of ${title}.`)
    const signature = await signIn.header(other).catch((error: unknown) => {
      throw error instanceof SystemProblem && error.code !== 'unreachable' ? missing() : error
    })
    const answer = await send(address, init, signature)
    if (answer.status === 401) throw missing()
    const wait = system === 'google_drive' && answer.status === 403 ? googleBusy(answer) : null
    if (wait) throw wait
    if (isAway(answer)) throw away(answer)
    return answer
  }

  return {
    kind: KINDS[system],
    config,
    organisationKey: hasOrganisationKey,
    async request(path, { unsigned = false, signedFor, ...init } = {}) {
      if (signedFor) return askOther(path, signedFor, init)
      const address = path.startsWith('/') ? `${await base()}${path}` : path
      if (!URL.canParse(address)) throw notAllowed()
      if (unsigned) {
        const answer = await send(address, init, null)
        if (isAway(answer)) throw away(answer)
        return answer
      }
      // an address in an answer could lead anywhere, and the sign-in goes along
      if (!isSignedAt(hostOf(address))) throw notAllowed()
      const signature = await signIn.header(service)
      let answer = await send(address, init, signature)
      // a token can end before its time: when the secret is changed, or the rights of the app
      if (answer.status === 401 && signIn.isRenewed) answer = await send(address, init, await signIn.header(service, signature))
      // it says so of our address for its notices, and not of the sign-in
      if (answer.status === 401 && system === 'google_drive' && googleReasonOf(answer) === 'push.webhookUrlUnauthorized') return answer
      if (answer.status === 401) throw refused(answer)
      const problem = answer.status === 403 ? refusal(answer) : null
      if (problem) throw problem
      if (isAway(answer)) throw away(answer)
      return answer
    },
  }
}
const GOOGLE_BUSY: ReadonlySet<string> = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded', 'RATE_LIMIT_EXCEEDED'])
/** The service that was asked is not turned on in the project of the service account. */
const GOOGLE_OFF: ReadonlySet<string> = new Set(['accessNotConfigured', 'SERVICE_DISABLED'])
