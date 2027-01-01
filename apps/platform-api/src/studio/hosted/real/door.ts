/**
 * The way into a hosted Runtime for real work (RDY-6, docs/agents/hosted-runtime.md): `https://<label>.eu.hosted.example.com`, or an own name of the customer, leads here, and from here to the machine, which has
 * no address of its own that anybody else reaches.
 *
 * - The Runtime signs people and programs in itself, with the customer's sign-in service. The door lets everything through, adds the key that the machine knows, and throws away what others send in our names.
 * - While a Runtime gets another machine, whoever comes waits, and is not refused.
 * - It needs Studio's database only to hear of changes (`table.ts`): a Runtime goes on while Studio is away.
 * - An address that nobody has answers as one does that somebody had.
 */
import type { StudioHostedState } from '@nexgile/platform-client'
import type { RateLimitStore } from '../../../http/middleware/rate-limit.ts'
import type { Logger } from '../../../observability/logger.ts'
import { type Calls, DOOR_KEY_HEADER, wayTo } from '../call.ts'
import type { DoorMeta } from '../door.ts'
import { placeOf } from '../watch/places.ts'
import { exportPathOf, HOSTED_PATHS, isProof } from './call.ts'
import { addressIn, type HostedConfig, type HostedRegion, labelIn, regionOf, SIGN_IN_BACK } from './settings.ts'
import { besideOf, isForBeside, signsInBeside } from './copies/door.ts'
import type { HostedTable, Shown } from './table.ts'
import { networkOf } from '../../../http/middleware/client-ip.ts'

/** Whoever comes while the machine is changed waits for so long. */
export const HOLD_MS = 60_000
const LOOK_MS = 250
/** Waiting at once, for one Runtime: more of them are told to come again. */
const MOST_WAITING = 1_000
/** An answer of the machine begins within this time. */
const ANSWER_MS = 120_000
/** A small body is kept, so that it can be sent once more to a machine that never got it. */
const KEPT_BYTES = 256 * 1024
/** A connection without a byte for so long ends (Bun knows no more than 255). */
const SILENCE_SECONDS = 250
/** The job that looks at a Runtime is woken no more often than this. */
const WAKE_MS = 5_000
/** Of one address of the net: names that nobody has. */
export const HOSTED_STRANGERS = { limit: 120, windowSeconds: 60 }
const CHALLENGES = '/.well-known/acme-challenge/'
/** Whether the Runtime works, asked by the programs that measure (RDY-8). */
const CHECK_PATH = `${HOSTED_PATHS}/check`

export interface HostedDoorOf {
  config: Pick<HostedConfig, 'regions' | 'doors' | 'certificates' | 'watch'>
  table: HostedTable
  callsOf(region: HostedRegion): Calls
  limits: Pick<RateLimitStore, 'hit'>
  logger: Logger
  /** Somebody looks at this Runtime now: its machine does not answer, or its first administrator just signed in. */
  wake(one: Shown): Promise<void>
  /** What an authority of certificates looks for below a name. */
  challenge(name: string, token: string): Promise<string | null>
  now(): number
}

/** Those of one connection, and what only this door says. */
const NOT_ON = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'forwarded']
const NOT_BACK = ['connection', 'keep-alive', 'transfer-encoding', 'proxy-authenticate']

/** `isOwnTls`: it came to the listener for the own names of customers (`tls.ts`). */
export interface HostedMeta extends DoorMeta {
  isOwnTls?: boolean
}
type At = { machine: { url: string; key: string } } | { say: keyof typeof WORDS.en; status: number; again?: number }

export class HostedDoor {
  private readonly regions: readonly HostedRegion[]
  private readonly waiting = new Map<string, number>()
  private readonly woken = new Map<string, number>()

  constructor(private readonly o: HostedDoorOf) {
    this.regions = o.config.regions.filter(({ code }) => o.config.doors.includes(code))
  }

  /** Null: this request is for another address. */
  answer(request: Request, meta: HostedMeta): Promise<Response> | null {
    const url = new URL(request.url)
    const host = (request.headers.get('host') ?? url.host).toLowerCase()
    for (const region of this.regions) {
      const label = labelIn(region, host)
      if (label !== null) return this.ofLabel(request, url, region, label, meta)
    }
    if (!this.o.config.certificates) return null
    const name = host.replace(/:\d+$/, '')
    if (meta.isOwnTls) return this.ofName(request, url, name, meta)
    // over http, on the way to the platform: the proof for a certificate, else the address of the same page over https
    if (url.pathname.startsWith(CHALLENGES)) return this.proof(name, url.pathname.slice(CHALLENGES.length))
    return this.o.table.hasName(name) ? Promise.resolve(new Response(null, { status: 308, headers: { location: `https://${name}${url.pathname}${url.search}` } })) : null
  }

  private async proof(name: string, token: string): Promise<Response> {
    const answer = await this.o.challenge(name, token)
    return answer === null ? new Response('Not found', { status: 404 }) : new Response(answer, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } })
  }

  private async ofLabel(request: Request, url: URL, region: HostedRegion, label: string, meta: HostedMeta): Promise<Response> {
    const one = label === '' ? null : await this.o.table.byLabel(label)
    if (!one || one.region !== region.code) return this.nobody(request, meta)
    // people come by the own name now. A program that knows the address of before goes on
    if (one.domainState === 'used' && isPage(request)) return new Response(null, { status: 307, headers: { location: `https://${one.domain}${url.pathname}${url.search}`, 'cache-control': 'no-store' } })
    return this.through(request, url, region, one, meta)
  }

  private async ofName(request: Request, url: URL, name: string, meta: HostedMeta): Promise<Response> {
    const one = await this.o.table.byName(name)
    const region = one && regionOf(this.o.config, one.region)
    if (!one || !region) return this.nobody(request, meta)
    // it is ready, and nobody said yet that people come by it: the sign-in service does not know it
    if (one.domainState !== 'used') return new Response(null, { status: 307, headers: { location: `${addressIn(region, one.label)}${url.pathname}${url.search}`, 'cache-control': 'no-store' } })
    return this.through(request, url, region, one, meta)
  }

  private async nobody(request: Request, meta: HostedMeta): Promise<Response> {
    const { allowed, resetAt } = await this.o.limits.hit(`hosted:${networkOf(meta.clientIp)}`, HOSTED_STRANGERS.limit, HOSTED_STRANGERS.windowSeconds).catch(() => ({ allowed: true, resetAt: 0 }))
    if (!allowed) return page(request, 429, 'often', { 'retry-after': String(Math.max(1, Math.ceil((resetAt - this.o.now()) / 1000))) })
    return page(request, 404, 'nobody')
  }

  // ── through ────────────────────────────────────────────────────────────────

  private async through(request: Request, url: URL, region: HostedRegion, one: Shown, meta: HostedMeta): Promise<Response> {
    meta.allowSilence(SILENCE_SECONDS)
    const isExport = await this.isExport(request, url, region, one)
    // the programs that measure ask for the small run, each with the key of its place
    const isCheck = url.pathname === CHECK_PATH && request.method === 'GET' && placeOf(this.o.config.watch, request.headers.get('authorization')) !== null
    // somebody who signs in to look at a copy: the sign-in service knows the address of the Runtime alone
    const beside = one.isCopy ? null : besideOf(url)
    const copy = beside && (await this.o.table.byLabel(beside.label))
    if (beside && copy && isForBeside(copy, one)) return new Response(null, { status: 303, headers: { location: `${addressIn(region, copy.label)}${beside.path}`, 'cache-control': 'no-store' } })
    if (!isExport && !isCheck && (url.pathname === HOSTED_PATHS || url.pathname.startsWith(`${HOSTED_PATHS}/`))) return page(request, 404, 'nobody')
    const until = performance.now() + HOLD_MS
    const headers = new Headers(request.headers)
    for (const name of [...headers.keys()]) if (NOT_ON.includes(name) || name.startsWith('x-nexgile-') || name.startsWith('x-forwarded-')) headers.delete(name)
    if (isCheck) headers.delete('authorization')
    const isSmall = request.body !== null && Number(request.headers.get('content-length') ?? Number.NaN) <= KEPT_BYTES
    const kept = isSmall ? new Uint8Array(await request.arrayBuffer()) : null
    /** Whether the same request can be sent once more: nobody got it, or it changes nothing. */
    const canRepeat = (err: unknown): boolean => (request.body === null || kept !== null) && (isRefused(err) || request.method === 'GET' || request.method === 'HEAD')
    for (;;) {
      const at = isExport ? await this.machineOf(one) : await this.wait(request, one, until)
      if ('say' in at) return page(request, at.status, at.say, at.again === undefined ? {} : { 'retry-after': String(at.again), ...(isPage(request) && { refresh: String(at.again) }) })
      headers.set(DOOR_KEY_HEADER, at.machine.key)
      const ending = new AbortController()
      const late = setTimeout(() => ending.abort(), ANSWER_MS)
      try {
        const answer = await fetch(`${at.machine.url}${url.pathname}${isExport ? '' : url.search}`, {
          method: request.method, headers, body: kept ?? request.body, redirect: 'manual', decompress: false, signal: AbortSignal.any([request.signal, ending.signal]), ...wayTo(this.o.callsOf(region), at.machine.url),
        } as RequestInit)
        if (url.pathname.endsWith(SIGN_IN_BACK) && !one.hasAdministrator && answer.status < 400) void this.wakeUp(one)
        return this.back(answer, isExport, one)
      } catch (err) {
        if (request.signal.aborted) return new Response(null, { status: 499 })
        this.o.logger.warn('The machine of a hosted Runtime did not answer', { event: 'studio_hosted_no_answer', hosted_id: one.id, org_id: one.orgId, method: request.method, err })
        void this.wakeUp(one)
        if (!canRepeat(err) || performance.now() > until || ending.signal.aborted) return page(request, 503, 'changing', { 'retry-after': '2', ...(isPage(request) && { refresh: '2' }) })
        await Bun.sleep(LOOK_MS)
      } finally {
        clearTimeout(late)
      }
    }
  }

  private back(answer: Response, isExport: boolean, one: Shown): Response {
    const back = new Headers(answer.headers)
    for (const name of NOT_BACK) back.delete(name)
    // below the address of a region are Runtimes of others: a cookie counts at its own address alone
    const theirs = back.getSetCookie()
    back.delete('set-cookie')
    for (const one of theirs) back.append('set-cookie', one.replace(/;\s*domain=[^;]*/gi, ''))
    if (one.isCopy) signsInBeside(back, one.label)
    if (isExport) back.set('content-disposition', `attachment; filename="runtime-export-${one.label}.tar"`)
    return new Response(answer.body, { status: answer.status, headers: back })
  }

  private async machineOf(one: Shown): Promise<At> {
    const key = one.machineUrl ? await this.o.table.doorKey(one).catch(() => null) : null
    return key ? { machine: { url: one.machineUrl!, key } } : { say: 'changing', status: 503, again: 2 }
  }

  /** The machine of now. While there is another one on its way, this waits. */
  private async wait(request: Request, before: Shown, until: number): Promise<At> {
    let isCounted = false
    try {
      for (;;) {
        const one = await this.o.table.byLabel(before.label)
        if (!one) return { say: 'nobody', status: 404 }
        const says = SAYS[one.state]
        if (says) return says
        const at = one.state === 'ready' ? await this.machineOf(one) : null
        if (at && 'machine' in at) return at
        if (request.signal.aborted || performance.now() > until) return { say: 'changing', status: 503, again: 5 }
        if (!isCounted) {
          const n = this.waiting.get(one.id) ?? 0
          if (n >= MOST_WAITING) return { say: 'changing', status: 503, again: 10 }
          this.waiting.set(one.id, n + 1)
          isCounted = true
        }
        await Bun.sleep(LOOK_MS)
      }
    } finally {
      if (isCounted) {
        const n = this.waiting.get(before.id)! - 1
        if (n > 0) this.waiting.set(before.id, n)
        else this.waiting.delete(before.id)
      }
    }
  }

  private async wakeUp(one: Shown): Promise<void> {
    const at = performance.now()
    if (at - (this.woken.get(one.id) ?? Number.NEGATIVE_INFINITY) < WAKE_MS) return
    if (this.woken.size > 10_000) this.woken.clear()
    this.woken.set(one.id, at)
    await this.o.wake(one).catch((err: unknown) => this.o.logger.warn('Nobody could be told to look at a hosted Runtime', { event: 'studio_hosted_not_woken', hosted_id: one.id, org_id: one.orgId, err }))
  }

  /** Where there are no buckets, the file of an export comes from the machine: to whoever has the address that an Owner got in Studio. */
  private async isExport(request: Request, url: URL, region: HostedRegion, one: Shown): Promise<boolean> {
    const [, id] = /^\/\.nexgile\/exports\/([\da-f-]{36})$/.exec(url.pathname) ?? []
    if (!id || region.buckets || (one.state !== 'leaving' && one.state !== 'ready') || one.isCopy || request.method !== 'GET' || url.pathname !== exportPathOf(id)) return false
    const key = await this.o.table.doorKey(one).catch(() => null)
    return key !== null && isProof(key, id, Number(url.searchParams.get('until')), url.searchParams.get('proof') ?? '', this.o.now())
  }
}

/** Without an entry: it works, or whoever comes waits. */
const SAYS: Partial<Record<StudioHostedState, At>> = {
  making: { say: 'making', status: 503, again: 5 }, stopped: { say: 'stopped', status: 503, again: 60 }, leaving: { say: 'ended', status: 410 }, ending: { say: 'ended', status: 410 }, ended: { say: 'ended', status: 410 },
}

/** Nobody took the connection, so nobody got the request. */
const isRefused = (err: unknown): boolean => /ConnectionRefused|ECONNREFUSED|FailedToOpenSocket/.test(String((err as { code?: unknown }).code ?? ''))
const isPage = ({ method, headers }: Request): boolean => method === 'GET' && (headers.get('sec-fetch-dest') === 'document' || (!headers.has('sec-fetch-dest') && (headers.get('accept') ?? '').includes('text/html')))

// ── what it says itself ──────────────────────────────────────────────────────

const WORDS = {
  en: {
    nobody: ['There is nothing at this address', 'Look at the address once more, or ask whoever gave it to you.'],
    often: ['Too many requests', 'Wait a minute, then try again.'],
    making: ['This Runtime is being made', 'It works in a few minutes. This page opens by itself.'],
    changing: ['One moment, please', 'This Runtime starts once more. This page opens by itself in a few seconds, and nothing is lost.'],
    stopped: ['This Runtime is stopped', 'Ask the administrators of your organisation. Nothing is lost.'],
    ended: ['This Runtime has ended', 'Your organisation ended it.'],
  },
  de: {
    nobody: ['Unter dieser Adresse ist nichts', 'Prüfen Sie die Adresse, oder fragen Sie, wer sie Ihnen gegeben hat.'],
    often: ['Zu viele Anfragen', 'Warten Sie eine Minute, und versuchen Sie es dann noch einmal.'],
    making: ['Diese Runtime wird gerade eingerichtet', 'In wenigen Minuten ist sie bereit. Diese Seite öffnet sich von selbst.'],
    changing: ['Einen Moment bitte', 'Diese Runtime startet neu. Diese Seite öffnet sich in wenigen Sekunden von selbst, und nichts geht verloren.'],
    stopped: ['Diese Runtime ist angehalten', 'Fragen Sie die Administratoren Ihrer Organisation. Nichts ist verloren.'],
    ended: ['Diese Runtime gibt es nicht mehr', 'Ihre Organisation hat sie beendet.'],
  },
} as const
const CODES = { nobody: 'not_found', often: 'too_many_requests', making: 'unavailable', changing: 'unavailable', stopped: 'unavailable', ended: 'gone' } as const
const STYLE = ':root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}main{max-width:34rem;padding:2rem}h1{font-size:1.375rem;line-height:1.3;margin:0 0 .5rem}p{margin:0}'

function page(request: Request, status: number, say: keyof typeof WORDS.en, more: Record<string, string> = {}): Response {
  const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', ...more }
  // as the Runtime says it, so that its pages tell the person in their own words
  if (!isPage(request)) return Response.json({ error: { code: CODES[say], message: WORDS.en[say].join('. ') } }, { status, headers })
  const lang = /^de\b/i.test(request.headers.get('accept-language') ?? '') ? 'de' : 'en'
  const [title, text] = WORDS[lang][say]
  return new Response(
    `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${STYLE}</style></head>
<body><main><h1>${title}</h1><p role="status">${text}</p></main></body>
</html>
`,
    { status, headers: { ...headers, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'" } },
  )
}
