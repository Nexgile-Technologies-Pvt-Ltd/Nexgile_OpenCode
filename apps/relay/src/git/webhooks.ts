/**
 * RPO-9 (#983): the webhooks of the Git servers in the network. A server cannot call Nexgile from there, so it calls the relay, which
 * passes on what happened without what nobody reads (apps/platform-api/src/relay/git-events.ts). This is the only thing that
 * anybody can ask of the relay, and only when its file says `webhooks`: without it the relay opens no port.
 *
 * - **Who calls** proves it with the webhook's secret: GitLab sends it (`X-Gitlab-Token`), Bitbucket signs with it (`X-Hub-Signature`).
 * - **An event of a repository that the relay's file does not list** is answered with a yes and goes nowhere: GitLab turns off a
 *   webhook that hears a no too often, and one of a group has the events of all its repositories.
 * - **The server waits ten seconds.** What Nexgile did not hear by then is sent for ten minutes more. After that it is lost, and Nexgile
 *   finds the push when it looks at the repository the next time.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { RELAY_LIMITS, type RelayEventBody } from '@nexgile/platform-client/schemas/relay'
import { bitbucketPassed, gitlabPassed } from '../../../platform-api/src/relay/git-events.ts'
import { ConfigProblem, secretOf, type GitServerConfig, type WebhooksConfig } from '../config.ts'
import type { Identity } from '../identity.ts'
import { errorWords, type Log } from '../log.ts'
import type { Server } from '../server.ts'
import type { GitServer } from './server.ts'

/** A push of twenty commits with thousands of files each. */
const LONGEST_BYTES = 25 * 1024 * 1024
const HEARD_WITHIN_MS = 8_000
const SEND_FOR_MS = 10 * 60_000
/** Events that wait for Nexgile at the same time. */
const WAITING_MAX = 1_000
const ID = /^[0-9A-Za-z_.:-]{1,60}$/
export const WEBHOOK_PATH = '/webhooks/'

export interface WebhookServer {
  config: GitServerConfig
  /** Null: the relay's file does not list its host. */
  server: Pick<GitServer, 'lists'> | null
}

export interface WebhooksDeps {
  servers: readonly WebhookServer[]
  nexgile: Pick<Server, 'event'>
  identity(): Identity | null
  log: Log
  send(once: () => Promise<void>, forMs: number): Promise<void>
}

const answer = (status: number, message: string) => Response.json({ message }, { status })
const isSame = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

function isSigned(kind: GitServerConfig['kind'], headers: Headers, body: Uint8Array, secret: string): boolean {
  if (kind === 'gitlab') return isSame(headers.get('x-gitlab-token') ?? '', secret)
  const given = /^sha256=([0-9a-f]{64})$/i.exec(headers.get('x-hub-signature')?.trim() ?? '')?.[1]
  return given !== undefined && isSame(given.toLowerCase(), createHmac('sha256', secret).update(body).digest('hex'))
}

/** An event with more than fits goes without the names of its files, which are then looked up at the server. */
function fitting(event: RelayEventBody): RelayEventBody {
  if (Buffer.byteLength(JSON.stringify(event)) <= RELAY_LIMITS.eventBytes) return event
  const { commits, ...content } = event.content
  return { ...event, content: { ...content, ...(Array.isArray(commits) ? { commits: [] } : {}) } }
}

/** Answers the calls of the servers. */
export function webhookHandler({ servers, nexgile, identity, log, send }: WebhooksDeps): (req: Request) => Promise<Response> {
  const byRef = new Map(servers.filter((s) => s.config.webhook).map((s) => [s.config.ref, s]))
  let waiting = 0
  return async (req) => {
    const { pathname } = new URL(req.url)
    const found = pathname.startsWith(WEBHOOK_PATH) ? byRef.get(pathname.slice(WEBHOOK_PATH.length)) : undefined
    if (!found) return answer(404, 'No Git server of the relay has its webhook here.')
    if (req.method !== 'POST') return answer(405, 'A webhook is sent with POST.')
    const { ref, kind, webhook } = found.config
    const body = new Uint8Array(await req.arrayBuffer())
    let secret: string
    try {
      secret = secretOf(webhook!.secret)
    } catch {
      log.warn('webhook.no_secret', { source: ref })
      return answer(503, 'The relay cannot read the secret of this webhook.')
    }
    if (!isSigned(kind, req.headers, body, secret)) {
      log.warn('webhook.refused', { source: ref })
      return answer(401, 'The secret of this webhook is not the one in the file of the relay.')
    }
    const [event, given] = kind === 'gitlab' ? [req.headers.get('x-gitlab-event'), req.headers.get('webhook-id') ?? req.headers.get('idempotency-key') ?? req.headers.get('x-gitlab-event-uuid')] : [req.headers.get('x-event-key'), req.headers.get('x-request-id')]
    let value: unknown
    try {
      value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
    } catch {
      // the server's page has a button that sends a test without a message
      return event === 'diagnostics:ping' ? answer(200, 'The relay hears this webhook.') : answer(400, 'The message is not JSON.')
    }
    const passed = event && typeof value === 'object' && value !== null ? (kind === 'gitlab' ? gitlabPassed : bitbucketPassed)(event, value as Record<string, unknown>) : null
    if (!passed) return answer(200, 'The relay hears this webhook, and passes on no such event.')
    if (!found.server?.lists(passed.repository)) return answer(200, 'The file of the relay does not list this repository, so nothing is passed on.')
    const me = identity()
    if (!me) return answer(503, 'The relay is not paired.')
    if (waiting >= WAITING_MAX) return answer(503, 'Too many events wait for Nexgile.')
    // the same message has the same id, whoever counts it
    const id = given && ID.test(given) ? given : createHash('sha256').update(body).digest('hex').slice(0, 60)
    const sent = fitting({ source: ref, id, event: passed.event, content: passed.content })
    waiting++
    const heard = send(() => nexgile.event(me, sent), SEND_FOR_MS)
      .then(() => {
        log.info('webhook.passed_on', { source: ref, about: passed.event })
        return true
      })
      .catch((err: unknown) => {
        log.warn('webhook.lost', { source: ref, about: passed.event, ...errorWords(err) })
        return false
      })
      .finally(() => waiting--)
    const within = await Promise.race([heard, sleep(HEARD_WITHIN_MS, null)])
    if (within === false) return answer(502, 'Nexgile did not take this event.')
    return within ? answer(200, 'Passed on.') : answer(202, 'Nexgile does not answer now. The relay goes on trying.')
  }
}

/** Opens the port. Throws a `ConfigProblem` when it cannot. */
export function listenForWebhooks(config: WebhooksConfig, deps: WebhooksDeps): { port: number; stop(): Promise<void> } {
  const { host, port, tls } = config
  let cert: string | undefined
  let key: string | undefined
  try {
    if (tls) [cert, key] = [readFileSync(tls.certificate, 'utf8'), readFileSync(tls.key, 'utf8')]
  } catch (err) {
    throw new ConfigProblem(`webhooks: the certificate or its key cannot be read (${(err as NodeJS.ErrnoException).code ?? 'unknown'}).`)
  }
  const handle = webhookHandler(deps)
  try {
    const server = Bun.serve({
      ...(host ? { hostname: host } : {}),
      port,
      ...(cert && key ? { tls: { cert, key } } : {}),
      maxRequestBodySize: LONGEST_BYTES,
      idleTimeout: 60,
      development: false,
      // or a second relay at this port gets some of the events, and nobody hears of it
      reusePort: false,
      fetch: (req) => handle(req),
      error: (err) => {
        deps.log.warn('webhook.error', errorWords(err))
        return answer(500, 'The relay could not do this.')
      },
    })
    deps.log.info('webhooks.listening', { port: server.port ?? port, encrypted: Boolean(cert) })
    return { port: server.port ?? port, stop: () => server.stop(true) }
  } catch (err) {
    throw new ConfigProblem(`webhooks: port ${port} cannot be opened (${(err as NodeJS.ErrnoException).code ?? 'unknown'}).`)
  }
}
