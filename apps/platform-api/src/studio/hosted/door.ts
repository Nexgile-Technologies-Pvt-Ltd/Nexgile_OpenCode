/**
 * The way into a trial (HST-1, docs/agents/trial-runtime.md): `https://<label>.trials.example.com` leads here, and from here to the machine, which has no address of its own that
 * anybody else reaches.
 *
 * - A browser comes in with a pass, which Studio gives to a person who may use the trial: a code in the address that works once, for a minute, and then a cookie of this address
 *   alone. The pass holds as long as the person's session in Studio, their place in the organisation and the switch: each is asked again within `KNOWN_MS`.
 * - Without a pass, every address below the trials' answers the same, also one that no trial has. So nobody finds out whom they belong to.
 * - The machine gets the key of the door and who the person is with each request, and never the pass. What a browser sends in these names is thrown away.
 * - It wakes a trial that sleeps. Whoever only listens to it (an event stream) does not: a tab that somebody forgot shall not cost money.
 */
import { writeAddress } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import type { AppDeps } from '../../http/deps.ts'
import { type CameFrom, comesFrom, fromRequest } from '../../modules/address-lists/came-from.ts'
import { readCookie } from '../../modules/identity/cookie.ts'
import { nextIdleExpiry, type SessionTimes, sessionState, shouldTouch } from '../../modules/identity/session-expiry.ts'
import { type Calls, DOOR_KEY_HEADER, PERSON_HEADER, TRIAL_PATHS, wayTo } from './call.ts'
import { openKeys } from './keys.ts'
import { trialEnvOf } from './routes.ts'
import { hashOfPass, newPass, wakeTrial } from './service.ts'
import { labelOf, type TrialsConfig } from './settings.ts'
import { readTrial } from './store.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

/** So long an answer about a pass is taken as it was. */
const KNOWN_MS = 5_000
const MOST_KNOWN = 10_000
/** An open stream is asked about again, too. */
const STREAM_MS = 30_000
/** Somebody uses it: written down no more often than this. */
const USED_MS = 30_000
/** An answer of the machine begins within this time. */
const ANSWER_MS = 120_000
export const TRIAL_REQUESTS = { limit: 1_200, windowSeconds: 60 }
/** One path below ours that a browser may come to beside `enter`: the sign-in of the machine. */
const SIGN_IN = `${TRIAL_PATHS}/sign-in/authorize`

export interface Visitor {
  orgId: string
  trialId: string
  person: { id: string; name: string; leads: boolean }
  state: string
  /** Null: there is no machine that answers. */
  machine: { url: string; key: string } | null
  usedAt: number
  session: Pick<SessionTimes, 'lastSeenAt' | 'absoluteExpiresAt'> & { id: string; provider: string | null }
}

export interface DoorMeta {
  requestId: string
  clientIp: string
  /** A connection may stay without a byte for so many seconds. */
  allowSilence(seconds: number): void
}

export interface DoorOf {
  deps: Pick<AppDeps, 'addressLists' | 'authorizer' | 'auditSink' | 'config' | 'db' | 'keys' | 'logger' | 'now' | 'rateLimitStore'>
  trials: TrialsConfig
  calls: Calls
  isOn(orgId: string): boolean
  /** How often it asks whether somebody may still listen; tests do not wait so long. */
  streamMs?: number
}

/** Those of one connection, and what only this door says. */
const NOT_ON = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'forwarded']
const NOT_BACK = ['connection', 'keep-alive', 'transfer-encoding', 'proxy-authenticate']

/** What is known of a pass counts for the address it was shown from. */
const keyOf = (label: string, pass: string, { address }: CameFrom): string => `${label}:${pass}:${address ? writeAddress(address) : ''}`

export class TrialDoor {
  private readonly known = new Map<string, { at: number; visitor: Promise<Visitor | null> }>()
  private readonly isSecure: boolean
  private readonly cookie: string

  constructor(private readonly o: DoorOf) {
    this.isSecure = o.trials.address.protocol === 'https:'
    this.cookie = `${this.isSecure ? '__Host-' : ''}nexgile_trial`
  }

  /** Null: this request is for another address. */
  answer(request: Request, meta: DoorMeta): Promise<Response> | null {
    const url = new URL(request.url)
    const label = labelOf(this.o.trials, request.headers.get('host') ?? url.host)
    return label === null ? null : this.of(request, url, label, meta)
  }

  private async of(request: Request, url: URL, label: string, meta: DoorMeta): Promise<Response> {
    const { deps } = this.o
    const { allowed, resetAt } = await deps.rateLimitStore.hit(`trials:${networkOf(meta.clientIp)}`, TRIAL_REQUESTS.limit, TRIAL_REQUESTS.windowSeconds)
    if (!allowed) return this.page(request, 429, { title: 'Too many requests', text: 'Wait a minute, then try again.' }, { 'retry-after': String(Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))) })
    const from = fromRequest(request, meta.clientIp, deps.config.trustProxyHops)
    const pass = readCookie(request.headers.get('cookie'), this.cookie)
    if (label === '') return this.noPass(request)
    if (url.pathname === `${TRIAL_PATHS}/enter` && request.method === 'GET') return this.enter(request, url, label, pass, from)
    const visitor = pass === null ? null : await this.visitor(label, pass, from)
    if (!visitor || ((url.pathname === TRIAL_PATHS || url.pathname.startsWith(`${TRIAL_PATHS}/`)) && url.pathname !== SIGN_IN)) return this.noPass(request)
    const listens = request.headers.get('accept')?.includes('text/event-stream') ?? false
    if (!listens) await this.use(visitor, meta, request)
    if (visitor.state === 'ending' || visitor.state === 'ended') return this.noPass(request)
    if (!visitor.machine || visitor.state === 'sleeping' || visitor.state === 'waking') return this.wait(request, label, pass!, from)
    return this.pass(request, url, { label, pass: pass!, from, visitor, machine: visitor.machine, listens }, meta)
  }

  // ── who it is ──────────────────────────────────────────────────────────────

  /** A code for a pass. Whoever has a pass already keeps it when the code was used, such as after "Back". */
  private async enter(request: Request, url: URL, label: string, pass: string | null, from: CameFrom): Promise<Response> {
    const to = pathIn(url.searchParams.get('to'))
    const next = newPass()
    const at = new Date(this.o.deps.now())
    const lasts = await this.o.deps.db.system(
      'studio.trials',
      async (tx) => {
        const [code] = await tx.named('studio.trials.use_code')<{ orgId: string; trialId: string; userId: string; sessionId: string; endsAt: Date }>`
          delete from studio_trial_passes p using studio_trials t where p.hash = ${hashOfPass(url.searchParams.get('code') ?? '')} and p.kind = 'code' and p.expires_at > ${at} and t.org_id = p.org_id and t.id = p.trial_id and t.label = ${label}
          returning p.org_id as "orgId", p.trial_id as "trialId", p.user_id as "userId", p.session_id as "sessionId", t.ends_at as "endsAt"`
        if (!code) return null
        await tx.named('studio.trials.give_pass')`
          insert into studio_trial_passes (org_id, trial_id, hash, kind, user_id, session_id, created_at, expires_at)
          values (${code.orgId}, ${code.trialId}, ${hashOfPass(next)}, 'pass', ${code.userId}, ${code.sessionId}, ${at}, ${code.endsAt})`
        return code.endsAt.getTime() - at.getTime()
      },
      { name: 'studio.trials.enter' },
    )
    if (lasts === null && !(pass !== null && (await this.visitor(label, pass, from)))) return this.noPass(request)
    // the machine signs the person in without a question, and goes on to the page
    const headers = new Headers({ location: lasts === null ? to : `/sign-in?${new URLSearchParams({ to })}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    if (lasts !== null) {
      headers.append('set-cookie', this.cookieLine(this.cookie, next, lasts / 1000))
      // it can be somebody else than the last time: their session in the Runtime ends in this browser
      for (const name of namesOfCookies(request.headers.get('cookie'))) if (name !== this.cookie) headers.append('set-cookie', this.cookieLine(name, '', 0))
    }
    return new Response(null, { status: 303, headers })
  }

  private cookieLine = (name: string, value: string, seconds: number): string => [`${name}=${value}`, 'Path=/', `Max-Age=${Math.floor(seconds)}`, 'HttpOnly', 'SameSite=Lax', ...(this.isSecure ? ['Secure'] : [])].join('; ')

  /** Null: this pass opens nothing (any more), or nothing from there: the organisation may have a list of its addresses (CTL-4), which may have changed a moment ago. */
  private async visitor(label: string, pass: string, from: CameFrom): Promise<Visitor | null> {
    const found = await this.seen(label, pass, from)
    if (!found) return null
    const { orgId, person, session } = found
    return this.o.deps.addressLists.outside(comesFrom({ kind: 'user', userId: person.id, sessionId: session.id, identityProviderId: session.provider }, from), orgId) ? null : found
  }

  private seen(label: string, pass: string, from: CameFrom): Promise<Visitor | null> {
    const at = this.o.deps.now()
    const key = keyOf(label, pass, from)
    const before = this.known.get(key)
    if (before && at - before.at < KNOWN_MS && at >= before.at) return before.visitor
    if (this.known.size >= MOST_KNOWN) this.known.clear()
    const visitor = this.lookUp(label, pass, from)
    this.known.set(key, { at, visitor })
    visitor.then((found) => found?.state === 'ready' || this.known.delete(key), () => this.known.delete(key))
    return visitor
  }

  private async lookUp(label: string, pass: string, from: CameFrom): Promise<Visitor | null> {
    const { deps, isOn } = this.o
    const at = deps.now()
    const [row] = await deps.db.system(
      'studio.trials',
      (tx) => tx.named('studio.trials.pass')<SessionTimes & { orgId: string; trialId: string; userId: string; name: string | null; sessionId: string; provider: string | null }>`
        select p.org_id as "orgId", p.trial_id as "trialId", p.user_id as "userId", u.display_name as name, s.id as "sessionId", s.identity_provider_id as provider, s.revoked_at as "revokedAt", s.last_seen_at as "lastSeenAt",
          s.idle_expires_at as "idleExpiresAt", s.absolute_expires_at as "absoluteExpiresAt", coalesce(u.disabled_at, u.suspended_at) as "userDisabledAt", u.deleted_at as "userDeletedAt"
        from studio_trial_passes p join studio_trials t on t.org_id = p.org_id and t.id = p.trial_id join user_sessions s on s.id = p.session_id and s.user_id = p.user_id join users u on u.id = p.user_id
        where p.hash = ${hashOfPass(pass)} and p.kind = 'pass' and p.expires_at > ${new Date(at)} and t.label = ${label}`,
      { name: 'studio.trials.pass' },
    )
    if (!row || sessionState(row, at) !== 'active' || !isOn(row.orgId)) return null
    const person = comesFrom({ kind: 'user', userId: row.userId, sessionId: row.sessionId, identityProviderId: row.provider } as const, from)
    const answer = await deps.authorizer.inOrg(
      person,
      'studio.project.create',
      { orgId: row.orgId },
      async ({ tx, standing }) => {
        const trial = await readTrial(tx, row.trialId)
        const key = trial?.machineId && trial.keys ? (await openKeys(deps.keys, tx, trial.machineId, trial.keys)).door : null
        return trial && { state: trial.state, machine: trial.machineUrl && key ? { url: trial.machineUrl, key } : null, usedAt: trial.lastUsedAt?.getTime() ?? 0, leads: memberAllows(standing, 'studio.runtime.manage') }
      },
      { name: 'studio.trials.door' },
    )
    if (!answer.allowed || !answer.value) return null
    const { leads, ...trial } = answer.value
    const { lastSeenAt, absoluteExpiresAt } = row
    return { orgId: row.orgId, trialId: row.trialId, person: { id: row.userId, name: row.name?.trim().slice(0, 300) || 'Somebody', leads }, ...trial, session: { id: row.sessionId, provider: row.provider, lastSeenAt, absoluteExpiresAt } }
  }

  /** Somebody works with it: it does not fall asleep, and wakes up. It is use of their session in Studio, too. */
  private async use(visitor: Visitor, meta: DoorMeta, request: Request): Promise<void> {
    const { deps } = this.o
    const at = deps.now()
    if (visitor.state !== 'sleeping' && at - visitor.usedAt < USED_MS) return
    visitor.usedAt = at
    const { session, person } = visitor
    if (shouldTouch(session.lastSeenAt, at)) {
      session.lastSeenAt = new Date(at)
      const idle = nextIdleExpiry(deps.config.identity, session.absoluteExpiresAt, at)
      await deps.db.withUser(person.id, (tx) => tx.named('studio.trials.touch')`update user_sessions set last_seen_at = ${session.lastSeenAt}, idle_expires_at = ${idle} where id = ${session.id} and revoked_at is null`, { name: 'studio.trials.touch' })
    }
    await deps.db.withOrg(
      visitor.orgId,
      async (tx) => {
        await tx.named('studio.trials.used')`update studio_trials set last_used_at = greatest(last_used_at, ${new Date(at)}) where org_id = ${tx.orgId} and id = ${visitor.trialId} and state <> 'ended'`
        if (visitor.state !== 'sleeping') return
        await wakeTrial(trialEnvOf(deps), tx, { userId: person.id, audit: { type: 'user', id: person.id }, meta: { requestId: meta.requestId, ip: meta.clientIp, userAgent: request.headers.get('user-agent')?.slice(0, 512) ?? null } })
      },
      { name: 'studio.trials.used', userId: person.id },
    )
  }

  // ── through ────────────────────────────────────────────────────────────────

  private async pass(request: Request, url: URL, of: { label: string; pass: string; from: CameFrom; visitor: Visitor; machine: { url: string; key: string }; listens: boolean }, meta: DoorMeta): Promise<Response> {
    const { visitor, machine, listens } = of
    const headers = new Headers(request.headers)
    for (const name of [...headers.keys()]) if (NOT_ON.includes(name) || name.startsWith('x-nexgile-') || name.startsWith('x-forwarded-')) headers.delete(name)
    const cookies = (headers.get('cookie') ?? '').split(';').map((one) => one.trim()).filter((one) => one !== '' && !one.startsWith(`${this.cookie}=`))
    if (cookies.length > 0) headers.set('cookie', cookies.join('; '))
    else headers.delete('cookie')
    headers.set(DOOR_KEY_HEADER, machine.key)
    // the log of the Runtime has it beside its own
    headers.set('x-request-id', meta.requestId)
    headers.set(PERSON_HEADER, Buffer.from(JSON.stringify(visitor.person)).toString('base64url'))
    const ending = new AbortController()
    const late = setTimeout(() => ending.abort(), ANSWER_MS)
    let answer: Response
    try {
      answer = await fetch(`${machine.url}${url.pathname}${url.search}`, {
        method: request.method, headers, body: request.body, redirect: 'manual', decompress: false, signal: AbortSignal.any([request.signal, ending.signal]), ...wayTo(this.o.calls, machine.url),
      } as RequestInit)
    } catch (err) {
      if (request.signal.aborted) return new Response(null, { status: 499 })
      this.o.deps.logger.warn('The machine of a trial did not answer', { event: 'studio_trial_no_answer', request_id: meta.requestId, trial_id: visitor.trialId, org_id: visitor.orgId, err })
      return this.wait(request, of.label, of.pass, of.from)
    } finally {
      clearTimeout(late)
    }
    const back = new Headers(answer.headers)
    for (const name of NOT_BACK) back.delete(name)
    // a cookie of a trial counts at its own address alone, and none of them is our pass
    const theirs = back.getSetCookie().filter((one) => !one.startsWith(`${this.cookie}=`))
    back.delete('set-cookie')
    for (const one of theirs) back.append('set-cookie', one.replace(/;\s*domain=[^;]*/gi, ''))
    if (listens && answer.headers.get('content-type')?.startsWith('text/event-stream')) {
      meta.allowSilence(120)
      const look = setInterval(() => {
        this.visitor(of.label, of.pass, of.from).then((still) => still?.machine?.url === machine.url || ending.abort(), () => {})
      }, this.o.streamMs ?? STREAM_MS)
      const stop = () => clearInterval(look)
      ending.signal.addEventListener('abort', stop, { once: true })
      request.signal.addEventListener('abort', stop, { once: true })
    }
    return new Response(answer.body, { status: answer.status, headers: back })
  }

  // ── what it says itself ────────────────────────────────────────────────────

  /** The same words for a trial that is not there, and for one that this browser may not open. */
  private noPass = (request: Request): Response =>
    this.page(request, isPage(request) ? 404 : 401, { title: 'Open the trial in Studio', text: 'This address opens only from Studio, for the people of its organisation. You were signed out, or the trial is over.' })

  private wait(request: Request, label: string, pass: string, from: CameFrom): Response {
    this.known.delete(keyOf(label, pass, from))
    return this.page(request, 503, { title: 'Your trial wakes up', text: 'It slept because nobody used it. This page opens by itself in a few seconds.' }, { 'retry-after': '2', ...(isPage(request) && { refresh: '2' }) })
  }

  private page(request: Request, status: number, { title, text }: { title: string; text: string }, more: Record<string, string> = {}): Response {
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', ...more }
    // as the Runtime says it, so that its pages tell the person in their own words
    if (!isPage(request)) return Response.json({ error: { code: status === 401 ? 'not_signed_in' : status === 429 ? 'too_many_requests' : 'unavailable', message: `${title}. ${text}` } }, { status, headers })
    const studio = new URL('/studio/runtimes/trial', this.o.deps.config.publicOrigin)
    return new Response(
      `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Nexgile</title><style>${STYLE}</style></head>
<body><main><h1>${title}</h1><p role="status">${text}</p><p><a href="${studio}">Open Studio</a></p></main></body>
</html>
`,
      { status, headers: { ...headers, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'" } },
    )
  }
}

const STYLE = ':root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}main{max-width:34rem;padding:2rem}h1{font-size:1.375rem;line-height:1.3;margin:0 0 .5rem}p{margin:0 0 1rem}'

const isPage = ({ method, headers }: Request): boolean => method === 'GET' && (headers.get('sec-fetch-dest') === 'document' || (!headers.has('sec-fetch-dest') && (headers.get('accept') ?? '').includes('text/html')))

const namesOfCookies = (header: string | null): string[] => [...new Set((header ?? '').split(';').map((one) => one.slice(0, Math.max(0, one.indexOf('='))).trim()).filter((name) => /^[A-Za-z0-9_-]{1,100}$/.test(name)))]

/** A page of the trial, and never another address. */
export function pathIn(to: string | null): string {
  if (to === null || !to.startsWith('/') || to.length > 2_000) return '/'
  const url = URL.parse(to, 'https://trial.invalid')
  return url?.origin === 'https://trial.invalid' && !url.pathname.startsWith('//') && !url.pathname.startsWith(TRIAL_PATHS) ? `${url.pathname}${url.search}${url.hash}` : '/'
}
