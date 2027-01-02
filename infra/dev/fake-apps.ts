#!/usr/bin/env bun
/**
 * The made-up outside services of the agent stack (BAS-3, #1982; port 4154): chat platforms, sign-ins for apps, mail, calendars,
 * files and an agent of another company. Development and tests only: with NEXGILE_ENV set to staging or production it exits 1 at once.
 * It listens on 127.0.0.1 and calls only addresses of this machine.
 *
 *   /<the vendor's host>/…   the service that has this host: https://slack.com/api/chat.postMessage is http://127.0.0.1:4154/slack.com/api/chat.postMessage
 *   /_dev                    what there is, the made-up sign-ins, the messages and forms, as a page; for a program the same as JSON
 *
 * A service refuses what the real one refuses: the parts of `infra/dev/fake-apps/` name the documents. A test orders a fault for the
 * next calls or messages, lets a made-up person do something, and then compares what the agent said with what was really done:
 *
 *   POST   /_dev/<service>/<command>  a person does something, or a setting of the app: { "person": "mia", "text": "…" } for /_dev/slack/say
 *   POST   /_dev/faults         { "fault": "lost_answer", "times": 1, "service"?, "method"?, "path"?, "pattern"? } orders a fault (`FAULTS` in fake-apps/core.ts)
 *   GET    /_dev/faults         the orders that still wait
 *   DELETE /_dev/faults         takes every order back
 *   GET    /_dev/state          the true state of every service, or of one: /_dev/state?service=slack
 *   GET    /_dev/log            the last 500 calls of apps and messages to apps, never with a credential
 *   POST   /_dev/settle         does now what the services would do later, such as sending a message again
 *   POST   /_dev/clock          { "forward_ms": 3600000 } lets the time of the services go on, and does what falls into it
 *   POST   /_dev/limits         { "on": false } turns the limits of the vendors off, or on again
 *   POST   /_dev/reset          back to what it starts with
 *   POST   /_dev/worlds         makes a world: all services once more for one test, below an address of its own (`url`)
 *   GET    /_dev/worlds         the worlds that there are
 *   DELETE /_dev/worlds/<id>    takes one away
 *
 * Usage: bun infra/dev/fake-apps.ts [--port 4154] [--host 127.0.0.1] [--json]
 * With `--json` the first line it prints is `{"url":"http://127.0.0.1:<port>","pid":<pid>}`, for a test that starts it with `--port 0`.
 * A test in this repository's own process uses `startFakeApps({ port: 0 })`. `--write-guide` writes the part of `docs/agents/made-up-apps.md`
 * that says what each service follows and refuses.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { BadCommand, BadOrder, CALL_FAULTS, FAULTS, FaultQueue, formOf, isRecord, jsonOf, Limits, mediaType, PEOPLE, personOf, SEND_FAULTS, SERVICE_NAMES, wrongShape, type Answer, type AppCall, type AppService, type Around, type Entry, type FaultKind, type FaultOrder, type Send, type SentAnswer, type ServiceName, type Signed } from './fake-apps/core.ts'
import { createSignIn, escapeHtml } from './fake-apps/oauth.ts'
import { createA2a } from './fake-apps/a2a.ts'
import { createGoogle } from './fake-apps/google.ts'
import { createMicrosoft } from './fake-apps/microsoft.ts'
import { createSlack } from './fake-apps/slack.ts'
import { createTeams } from './fake-apps/teams.ts'
import { createTelegram } from './fake-apps/telegram.ts'
import { createDiscord } from './fake-apps/discord.ts'
import { createBox } from './fake-apps/box.ts'
import { createDropbox } from './fake-apps/dropbox.ts'
import { createDocusign } from './fake-apps/docusign.ts'
import { createCalendly } from './fake-apps/calendly.ts'
import { createGoogleMaps } from './fake-apps/google-maps.ts'
import { createLinkedIn } from './fake-apps/linkedin.ts'
import { createApollo } from './fake-apps/apollo.ts'
import { createJira, createJiraDataCenter } from './fake-apps/atlassian.ts'
import { createClickup } from './fake-apps/clickup.ts'
import { createConfluence, createConfluenceDataCenter } from './fake-apps/confluence.ts'
import { createGithub, createGithubServer } from './fake-apps/github.ts'
import { createLinear } from './fake-apps/linear.ts'
import { createAsana } from './fake-apps/asana.ts'
import { createTrello } from './fake-apps/trello.ts'
import { createDynamics } from './fake-apps/dynamics.ts'
import { createFreshdesk } from './fake-apps/freshdesk.ts'
import { createTodoist } from './fake-apps/todoist.ts'
import { createHubspot } from './fake-apps/hubspot.ts'
import { createIntercom } from './fake-apps/intercom.ts'
import { createNotion } from './fake-apps/notion.ts'
import { createSalesforce } from './fake-apps/salesforce.ts'
import { createSap } from './fake-apps/sap.ts'
import { createShopify } from './fake-apps/shopify.ts'
import { createStripe } from './fake-apps/stripe.ts'
import { createSuccessfactors } from './fake-apps/successfactors.ts'
import { createWorkday } from './fake-apps/workday.ts'
import { createZendesk } from './fake-apps/zendesk.ts'
import { createX } from './fake-apps/x.ts'
import { createInstagram } from './fake-apps/instagram.ts'
import { createInstantly } from './fake-apps/instantly.ts'
import { createArxiv } from './fake-apps/arxiv.ts'
import { createHackerNews } from './fake-apps/hacker-news.ts'
import { createN8n } from './fake-apps/n8n.ts'
import { createAlgolia } from './fake-apps/algolia.ts'
import { createContentful } from './fake-apps/contentful.ts'
import { callsWrittenDown, sendsWrittenDown } from './exchanges.ts'
import { refuseOutsideDevelopment } from './guard.ts'

const kept = <T>(make: (service: string) => T): ((service: string) => T) => {
  const made = new Map<string, T>()
  return (service) => {
    if (!made.has(service)) made.set(service, make(service))
    return made.get(service)!
  }
}
/** For `scripts/real-apis.ts`: what each service is asked, answers and sends, when somebody wants it written down. */
const pens = { calls: kept(callsWrittenDown), sends: kept(sendsWrittenDown) }

export { BadCommand, BadOrder, FAULT_KINDS, FAULTS, madeUpAddress, PEOPLE, SERVICE_NAMES, type Entry, type FaultKind, type FaultOrder, type ServiceName } from './fake-apps/core.ts'
export { ELSEWHERE_HOST, FREIGHT_HOST, FREIGHT_KEYS, KEY_HEADER as FREIGHT_KEY_HEADER } from './fake-apps/a2a/card.ts'
export { DEV_GOOGLE, youtubeChannel } from './fake-apps/google.ts'
export { DEV_ENTRA, entraId } from './fake-apps/microsoft.ts'
export { DEV_SIGN_IN, SIGN_IN_HOST } from './fake-apps/oauth.ts'
export { DEV_SLACK_APP, slackSignature, slackUser } from './fake-apps/slack.ts'
export { cardProblem, DEV_TEAMS_BOT, teamsUser } from './fake-apps/teams.ts'
export { DEV_TELEGRAM_BOT, telegramUser } from './fake-apps/telegram.ts'
export { DEV_DISCORD_BOT, DISCORD_CHANNELS, discordUser } from './fake-apps/discord.ts'
export { boxToken, DEV_BOX } from './fake-apps/box.ts'
export { contentHash, DEV_DROPBOX, dropboxToken } from './fake-apps/dropbox.ts'
export { DEV_DOCUSIGN, docusignPerson, docusignSignature, docusignToken, docusignUser, pdfWith } from './fake-apps/docusign.ts'
export { calendlyToken, calendlyUser, DEV_CALENDLY } from './fake-apps/calendly.ts'
export { DEV_TODOIST, todoistSignature, todoistUser } from './fake-apps/todoist.ts'
export { DEV_JIRA, JIRA_FIELDS, jiraSignature, jiraToken } from './fake-apps/atlassian.ts'
export { DEV_NOTION, NOTION_HANDBOOK, notionSignature, notionToken } from './fake-apps/notion.ts'
export { CLICKUP_OTHER_WORKSPACE, CLICKUP_WORKSPACE, clickupSignature, clickupToken, DEV_CLICKUP } from './fake-apps/clickup.ts'
export { confluenceToken, DEV_CONFLUENCE } from './fake-apps/confluence.ts'
export { DEV_GITHUB, DEV_GITHUB_SERVER, githubSignature, githubToken } from './fake-apps/github.ts'
export { asanaToken, DEV_ASANA } from './fake-apps/asana.ts'
export { DEV_TRELLO, trelloToken } from './fake-apps/trello.ts'
export { DEV_LINEAR, linearKey, linearSignature } from './fake-apps/linear.ts'
export { DEV_FRESHDESK } from './fake-apps/freshdesk.ts'
export { DEV_GOOGLE_MAPS, googleMapsKey, idOfPlace } from './fake-apps/google-maps.ts'
export { APOLLO_PATHS, apolloId, apolloKey } from './fake-apps/apollo.ts'
export { algoliaKey, DEV_ALGOLIA } from './fake-apps/algolia.ts'
export { contentfulId, contentfulToken, DEV_CONTENTFUL } from './fake-apps/contentful.ts'
export { DEV_N8N, n8nKey, n8nPassphrase, n8nWorkflow } from './fake-apps/n8n.ts'
export { DEV_LINKEDIN, linkedInPage, linkedInPerson, linkedInToken } from './fake-apps/linkedin.ts'
export { DEV_HUBSPOT, hubspotSignature } from './fake-apps/hubspot.ts'
export { DEV_SHOPIFY, SHOPIFY_SCOPES, shopifySignature, shopifyToken } from './fake-apps/shopify.ts'
export { DEV_STRIPE, stripeKey, stripeSignature } from './fake-apps/stripe.ts'
export { DEV_SUCCESSFACTORS, successfactorsPerson } from './fake-apps/successfactors.ts'
export { DEV_WORKDAY, workdayPerson } from './fake-apps/workday.ts'
export { DEV_ZENDESK, zendeskField, zendeskMacro, zendeskSignature } from './fake-apps/zendesk.ts'
export { DEV_X, X_SCOPES, xAccount, xSigns, xToken } from './fake-apps/x.ts'
export { DEV_INSTAGRAM, INSTAGRAM_PEOPLE, INSTAGRAM_SCOPES, instagramAccount, instagramPerson, instagramToken, jpegOf } from './fake-apps/instagram.ts'
export { instantlyKey, instantlyId, INSTANTLY_SCOPES } from './fake-apps/instantly.ts'

export const FAKE_APPS_PORT = 4154
export const FAKE_APPS_PORT_VARIABLE = 'NEXGILE_DEV_APPS_PORT'

const LOG_KEPT = 20_000
const LOG_SHOWN = 500
/** Above the largest file that one of the services takes in one call (OneDrive: 250 MB), so that the service itself refuses it. */
const LARGEST_BODY = 256 * 1024 * 1024
const LARGEST_ANSWER = 1024 * 1024
export const MOST_WORLDS = 1000

const CREATE: Record<ServiceName, (around: Around) => AppService> = { sign_in: createSignIn, slack: createSlack, telegram: createTelegram, discord: createDiscord, teams: createTeams, microsoft: createMicrosoft, google: createGoogle, a2a: createA2a, todoist: createTodoist, zendesk: createZendesk, hubspot: createHubspot, freshdesk: createFreshdesk, intercom: createIntercom, salesforce: createSalesforce, sap: createSap, stripe: createStripe, shopify: createShopify, workday: createWorkday, successfactors: createSuccessfactors, dynamics: createDynamics, jira: createJira, jira_data_center: createJiraDataCenter, confluence: createConfluence, confluence_data_center: createConfluenceDataCenter, github: createGithub, github_enterprise_server: createGithubServer, linear: createLinear, asana: createAsana, trello: createTrello, clickup: createClickup, notion: createNotion, calendly: createCalendly, box: createBox, dropbox: createDropbox, docusign: createDocusign, google_maps: createGoogleMaps, linkedin: createLinkedIn, apollo: createApollo, x: createX, instagram: createInstagram, instantly: createInstantly, arxiv: createArxiv, hacker_news: createHackerNews, n8n: createN8n, contentful: createContentful, algolia: createAlgolia }

/** What a test does with the services in its own process. */
export interface Apps {
  /** `http://127.0.0.1:<port>`, or the address of the world. */
  readonly url: string
  /** Where a host of a vendor is reached: `at('slack.com')` is `http://127.0.0.1:<port>/slack.com`. */
  at(host: string): string
  /** The last 20,000 calls and messages, in order. */
  readonly log: readonly Entry[]
  /** A made-up person does something, or a setting of an app, as `POST /_dev/<service>/<command>`. Throws `BadCommand`. */
  do(service: ServiceName, command: string, input?: Record<string, unknown>): Promise<any>
  /** Orders a fault, as `POST /_dev/faults`. Throws `BadOrder`. */
  fault(order: { fault: FaultKind; times?: number; service?: ServiceName; method?: string; path?: string; pattern?: string; says?: string; ms?: number; retry_after?: number; size?: number; as?: 'json' | 'text' | 'broken_json' }): FaultOrder
  waitingFaults(): FaultOrder[]
  clearFaults(): number
  state(service: ServiceName): any
  signIns(service: ServiceName): any
  /** Does now what waits for its time; the answer is how much that was. */
  settle(withinMs?: number): Promise<number>
  /** The time of the services goes on, and what falls into it is done. */
  forward(ms: number): Promise<number>
  limits(on: boolean): void
  reset(): void
}
export interface World extends Apps {
  readonly id: string
  /** Where each service of this world is reached: the host of the vendor comes behind it. It is what a connection of a test needs (docs/agents/tests.md). */
  readonly urls: Readonly<Record<string, string>>
  close(): void
}
export interface FakeApps extends Apps {
  readonly port: number
  /** `start`: what a service begins with, by its name, where it says that it can (`begin`). */
  openWorld(start?: Record<string, unknown>): World
  /** Nobody answers any more, as when a service is away. Nothing is lost. */
  pause(): Promise<void>
  resume(): Promise<void>
  stop(): Promise<void>
}
export interface FakeAppsOptions {
  /** 4154 when it is not given; 0 for a free one. */
  port?: number
  hostname?: string
  /** Where others reach it, when something stands in front of it, such as a certificate. The services give their addresses below it. */
  origin?: string
  /** Services that name their own addresses as the real ones do, `https://slack.com/…`: somebody reaches them so, through a proxy (`fake-document-company.ts`). */
  ownNames?: readonly ServiceName[]
  now?: () => Date
  log?: (line: string) => void
  /** With what a service of a new world begins when nobody says it: the records that a company keeps in its system for tests. */
  worldsBegin?: Record<string, unknown>
  /** The same for the services outside of every world, whose addresses stay the same after the next start. */
  begin?: Record<string, unknown>
}

async function bodyOf(request: IncomingMessage): Promise<Uint8Array | null> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request) {
    size += (part as Buffer).byteLength
    if (size > LARGEST_BODY) return null
    parts.push(part as Buffer)
  }
  return Buffer.concat(parts)
}

async function send(response: ServerResponse, answer: Answer, head = false): Promise<void> {
  if (answer.stream && !head) {
    let left: () => void = () => {}
    const closed = new Promise<void>((resolve) => {
      left = resolve
    })
    response.on('close', left)
    response.writeHead(answer.status, { connection: 'close', 'content-type': 'text/event-stream', 'cache-control': 'no-store', ...answer.headers })
    await answer.stream({
      write(text) {
        if (!response.destroyed) response.write(text)
      },
      cut() {
        response.destroy()
      },
      closed,
    })
    response.end()
    return
  }
  const { body } = answer
  const bytes = body === undefined ? Buffer.alloc(0) : typeof body === 'string' ? Buffer.from(body) : body instanceof Uint8Array ? Buffer.from(body) : Buffer.from(JSON.stringify(body))
  const type: Record<string, string> = body === undefined ? {} : { 'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : body instanceof Uint8Array ? 'application/octet-stream' : 'application/json; charset=utf-8' }
  // A connection of its own for each call: a client sends a call again by itself when a connection that it used before is cut
  const headers: Record<string, string> = { connection: 'close', ...type, ...answer.headers }
  if (answer.status !== 204 && answer.status !== 304) headers['content-length'] = String(bytes.byteLength)
  response.writeHead(answer.status, headers)
  response.end(head ? undefined : bytes)
}

/** One message to an app, on a connection of its own (`agent: false`). A redirect is an answer like any other, and no proxy is used: it goes to this machine. */
function callApp(url: string, headers: Record<string, string>, body: string, timeoutMs: number): Promise<SentAnswer> {
  return new Promise((resolve) => {
    const none = (problem: 'timeout' | 'no_connection') => resolve({ status: 0, headers: {}, body: '', problem })
    const bytes = Buffer.from(body)
    const request = (url.startsWith('https:') ? httpsRequest : httpRequest)(url, { method: 'POST', agent: false, headers: { ...headers, 'content-length': String(bytes.byteLength), connection: 'close' } }, (answer) => {
      const parts: Buffer[] = []
      let size = 0
      answer.on('data', (part: Buffer) => {
        size += part.byteLength
        if (size <= LARGEST_ANSWER) parts.push(part)
      })
      answer.on('error', () => none('no_connection'))
      answer.on('end', () => {
        clearTimeout(timer)
        const given: Record<string, string> = {}
        for (const [key, value] of Object.entries(answer.headers)) given[key] = Array.isArray(value) ? value.join(', ') : (value ?? '')
        resolve({ status: answer.statusCode ?? 0, headers: given, body: Buffer.concat(parts).toString('utf8'), problem: null })
      })
    })
    const timer = setTimeout(() => {
      none('timeout')
      request.destroy()
    }, timeoutMs)
    request.on('error', () => {
      clearTimeout(timer)
      none('no_connection')
    })
    request.end(bytes)
  })
}

const headersOf = (incoming: IncomingMessage): Record<string, string> => Object.fromEntries(Object.entries(incoming.headers).map(([key, value]) => [key, Array.isArray(value) ? value.join(', ') : (value ?? '')]))
const signInOf = (headers: Record<string, string>): Entry['signIn'] => (/^bearer /i.test(headers.authorization ?? '') ? 'bearer' : /^basic /i.test(headers.authorization ?? '') ? 'basic' : headers.authorization ? 'other' : 'none')
/** The address without what opens something: the token of a bot, a code, a ticket, a signature. */
function shown(host: string, path: string, query: URLSearchParams): string {
  const fields = [...query].map(([key, value]) => `${key}=${/token|code|secret|ticket|sig|auth|key|state|verifier|assertion/i.test(key) ? '…' : value.slice(0, 200)}`)
  return `${host}${path.replace(/\/bot[^/]+\//, '/bot…/').slice(0, 500)}${fields.length > 0 ? `?${fields.join('&')}` : ''}`
}

interface Waiting { run(): unknown; at: number; timer: ReturnType<typeof setTimeout> }
interface Asked { method: string; path: string; query: URLSearchParams; search: string; headers: Record<string, string>; body: Uint8Array }

/** One set of all services. `base` is where it is reached. */
function createSet(options: FakeAppsOptions, base: () => string, more: Record<string, string> = {}) {
  let ahead = 0
  const clock = options.now ?? (() => new Date())
  const now = () => new Date(clock().getTime() + ahead)
  const faults = new FaultQueue()
  const limits = new Limits(now)
  const log: Entry[] = []
  const waiting = new Set<Waiting>()
  const running = new Set<Promise<unknown>>()
  const services = new Map<ServiceName, AppService>()
  const underOwnName = new Set<string>()
  let seq = 0
  let counted = 0
  /** Grows with each reset: what was under way before does not go on after it. */
  let life = 0

  function note(entry: Omit<Entry, 'seq' | 'at'>): Entry {
    const full = { seq: ++seq, at: now().toISOString(), ...entry }
    log.push(full)
    if (log.length > LOG_KEPT) log.splice(0, log.length - LOG_KEPT)
    return full
  }
  const later = (run: () => unknown, ms: number): void => wait(run, now().getTime() + ms)
  function wait(run: () => unknown, at: number): void {
    const entry: Waiting = { run, at, timer: setTimeout(() => {
      waiting.delete(entry)
      const work = Promise.resolve(run()).catch(failed).finally(() => running.delete(work))
      running.add(work)
    }, Math.max(0, at - now().getTime())) }
    waiting.add(entry)
  }
  const failed = (error: unknown) => options.log?.(`[fake-apps] failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)

  async function attempt(message: Send, number: number, why: string | null): Promise<SentAnswer> {
    const mine = life
    const fault = faults.take('send', { service: message.service, method: 'POST', path: message.kind })
    const signed: Signed = fault?.fault === 'wrong_signature' ? 'wrong' : fault?.fault === 'old_signature' ? 'old' : 'right'
    const headers = message.headers(signed, number, why)
    const body = message.bodyOf?.(signed) ?? message.body
    const once = async () => {
      const entry = note({ way: 'send', service: message.service, what: message.kind, attempt: number, fault: fault?.fault ?? null, status: 0 })
      const answer = message.over ? await message.over(body, number, why) : await callApp(message.url, headers, body, message.timeoutMs)
      entry.status = answer.status
      return answer
    }
    pens.sends(message.service)(message.kind, message.body)
    const answer = await once()
    if (fault?.fault === 'sent_twice') await once()
    const wait = message.again?.[number - 1]
    if (!(message.isGood?.(answer) ?? (answer.status >= 200 && answer.status <= 299)) && wait !== undefined && !message.stops?.(answer) && life === mine) later(() => attempt(message, number + 1, answer.problem === 'timeout' ? 'http_timeout' : answer.problem === 'no_connection' ? 'connection_failed' : 'http_error'), wait)
    return answer
  }

  const around: Around = {
    base,
    at: host => (underOwnName.has(host) ? `https://${host}` : `${base()}/${host}`),
    now,
    send: message => attempt(message, message.attempt ?? 1, null),
    later,
    service: <T>(name: ServiceName) => services.get(name) as T,
    limits,
    next: () => ++counted,
  }
  for (const name of SERVICE_NAMES) services.set(name, CREATE[name](around))
  for (const name of options.ownNames ?? []) for (const host of services.get(name)!.hosts) underOwnName.add(host)
  const byHost = Map.groupBy([...services.values()].flatMap(service => service.hosts.map(host => ({ host, service }))), ({ host }) => host)
  /** Two products of one vendor can stand at the same host: then the one that knows the call has it, or else the one that takes everything. */
  function at(host: string, call: Pick<AppCall, 'path' | 'query' | 'body'>): AppService | undefined {
    const all = (byHost.get(host) ?? []).map(({ service }) => service)
    return all.length < 2 ? all[0] : (all.find(service => service.takes?.({ host, ...call })) ?? all.find(service => !service.takes))
  }

  async function run(due: (entry: Waiting) => boolean): Promise<number> {
    const chosen = [...waiting].filter(due).sort((a, b) => a.at - b.at)
    for (const entry of chosen) {
      clearTimeout(entry.timer)
      waiting.delete(entry)
    }
    // What began by itself a moment ago ends too, so whoever asked sees all of it
    await Promise.all(running)
    for (const entry of chosen) await entry.run()
    return chosen.length
  }
  function settle(withinMs?: number): Promise<number> {
    const until = now().getTime() + (withinMs ?? Infinity)
    return run(entry => entry.at <= until)
  }
  async function forward(ms: number): Promise<number> {
    ahead += ms
    const until = now().getTime()
    const done = await run(entry => entry.at <= until)
    // What is still to come comes so much earlier
    for (const entry of [...waiting]) {
      clearTimeout(entry.timer)
      waiting.delete(entry)
      wait(entry.run, entry.at)
    }
    return done
  }
  function reset(): void {
    life++
    for (const entry of waiting) clearTimeout(entry.timer)
    waiting.clear()
    faults.clear()
    limits.clear()
    limits.on = true
    ahead = 0
    log.length = 0
    for (const service of services.values()) service.reset()
  }

  async function command(name: ServiceName, which: string, input: Record<string, unknown>): Promise<unknown> {
    const service = services.get(name)
    const found = service && Object.hasOwn(service.commands, which) ? service.commands[which] : undefined
    if (!found) throw new BadCommand(service ? `${name} has no command ${JSON.stringify(which.slice(0, 40))}: it has ${Object.keys(service.commands).join(', ')}` : `there is no service ${JSON.stringify(String(name).slice(0, 40))}: there is ${[...services.keys()].join(', ')}`)
    return (await found.run(input)) ?? { ok: true }
  }

  const COMMANDS: Record<string, string> = {
    'POST /_dev/<service>/<command>': 'a person does something, or a setting of the app: see the commands of each service',
    'POST /_dev/faults': '{ fault, times?, service?, method?, path?, pattern?, ms?, retry_after?, size?, as? } orders a fault for the next `times` calls or messages that match (1 when it is not given). `path` is a part of the address, `pattern` all of it with {…} for a part that can be anything',
    'GET /_dev/faults': 'the orders that still wait',
    'DELETE /_dev/faults': 'takes every order back',
    'GET /_dev/state': 'the true state of every service; ?service=slack for one',
    'GET /_dev/log': `the last ${LOG_SHOWN} calls of apps and messages to apps`,
    'POST /_dev/settle': '{ within_ms? } does now what the services would do later, such as sending a message again, or only what falls into this time',
    'POST /_dev/accounts': '{ system, account } gives the access of a person at a service, as its sign-in would, for a test that runs for this person',
    'POST /_dev/clock': '{ forward_ms } lets the time of the services go on, and does what falls into it',
    'POST /_dev/limits': '{ on } turns the limits of the vendors off, or on again',
    'POST /_dev/reset': 'back to what it starts with',
    ...more,
  }
  const help = () => ({
    what: 'Made-up outside services for tests of agents. Nothing here is a real company, person or account.',
    address: `the vendor's host is the first part of the path: ${base()}/<host>/…`,
    people: Object.fromEntries(PEOPLE.map(p => [p.key, `${p.name}, ${p.email}`])),
    services: Object.fromEntries([...services].map(([name, service]) => [name, { label: service.label, hosts: Object.fromEntries(service.hosts.map(host => [host, around.at(host)])), sign_ins: service.signIns(), commands: Object.fromEntries(Object.entries(service.commands).map(([key, value]) => [key, value.takes])), guide: service.guide }])),
    faults: FAULTS,
    commands: COMMANDS,
  })

  function page(note: string): Answer {
    const list = (items: string[]) => `<ul>${items.map(item => `<li>${item}</li>`).join('')}</ul>`
    const options = (of: readonly string[], names: readonly string[] = of) => of.map((value, i) => `<option value="${escapeHtml(value)}">${escapeHtml(names[i]!)}</option>`).join('')
    const people = `<label>Who <select name="person">${options(PEOPLE.map(p => p.key), PEOPLE.map(p => p.name))}</select></label>`
    const sections = [...services].map(([name, service]) => {
      const messages = (service.messages?.() ?? []).slice(-30)
      const say = service.commands.say
      return `<section aria-labelledby="${name}"><h2 id="${name}">${escapeHtml(service.label)}</h2>
${service.messages ? (messages.length > 0 ? `<table><caption>The last messages</caption><thead><tr><th scope="col">Time</th><th scope="col">From</th><th scope="col">Where</th><th scope="col">Text</th></tr></thead><tbody>${messages.map(m => `<tr><td><time datetime="${m.at}">${m.at.slice(11, 19)}</time></td><td>${escapeHtml(m.from)}</td><td>${escapeHtml(m.place)}</td><td><span class="text" dir="auto">${escapeHtml(m.text.length > 2000 ? `${m.text.slice(0, 2000)}…` : m.text)}</span>${m.more ? `<small>${escapeHtml(m.more)}</small>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p>No message yet.</p>') : ''}
${say ? `<form method="post" action="${base()}/_dev/${name}/say"><fieldset><legend>Say something as a person</legend>${people}<label>Text <textarea name="text" rows="2" required></textarea></label><button>Send</button></fieldset></form>` : ''}
<details><summary>Addresses, made-up sign-ins and commands</summary><h3>Addresses</h3>${list(service.hosts.map(host => `<code>https://${host}</code> is <code>${escapeHtml(around.at(host))}</code>`))}<h3>Made-up sign-ins</h3><pre>${escapeHtml(JSON.stringify(service.signIns(), null, 2))}</pre><h3>Commands</h3>${Object.entries(service.commands).map(([key, value]) => `<form method="post" action="${base()}/_dev/${name}/${key}"><fieldset><legend><code>${key}</code></legend><p>${escapeHtml(value.takes)}</p><label>Input (JSON) <textarea name="json" rows="2">{}</textarea></label><button>Do it</button></fieldset></form>`).join('')}</details>
<details><summary>What it refuses, and what it does not play</summary><h3>It refuses</h3>${list(service.guide.refusals.map(r => `${escapeHtml(r.what)}: <strong>${escapeHtml(r.answer)}</strong> (<a href="${escapeHtml(r.document)}">document</a>)`))}<h3>It does not play</h3>${list(service.guide.notPlayed.map(escapeHtml))}<p>Documents read on ${service.guide.read}: ${service.guide.follows.map(d => `<a href="${escapeHtml(d)}">${escapeHtml(d.replace('https://', ''))}</a>`).join(', ')}</p></details></section>`
    })
    const entries = log.slice(-40).reverse()
    const wait = faults.waiting()
    return {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      body: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Made-up outside services</title><style>
:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;margin:0 auto;max-width:72rem;padding:1rem}section{border-top:1px solid #8888;margin-top:2rem}table{border-collapse:collapse;width:100%;margin:1rem 0}caption{text-align:left;font-weight:600}th,td{text-align:left;vertical-align:top;padding:.3rem .6rem;border-bottom:1px solid #8884}.text{white-space:pre-wrap;overflow-wrap:anywhere;display:block}small{display:block;opacity:.75;overflow-wrap:anywhere}fieldset{border:1px solid #8886;border-radius:.4rem;margin:.6rem 0;display:flex;flex-wrap:wrap;gap:.6rem;align-items:end}fieldset p{flex-basis:100%;margin:0}label{display:grid;gap:.2rem;flex:1 1 9rem}textarea,select,input,button{font:inherit}pre{overflow:auto;border:1px solid #8886;padding:.6rem}code{overflow-wrap:anywhere}.done{border:2px solid;padding:.5rem .8rem;overflow-wrap:anywhere;white-space:pre-wrap}
</style></head><body><h1>Made-up outside services</h1><p>For tests of agents. Nothing here is a real company, person or account. A program gets this page as JSON. <a href="${base()}/_dev">Look again</a></p>${note ? `<p class="done" role="status">${escapeHtml(note)}</p>` : ''}
<nav aria-label="Services">${list([...services].map(([name, service]) => `<a href="#${name}">${escapeHtml(service.label)}</a>`))}</nav>
${sections.join('\n')}
<section aria-labelledby="faults"><h2 id="faults">Order a fault</h2>${wait.length > 0 ? `<p>Still to come:</p>${list(wait.map(o => `<code>${escapeHtml(JSON.stringify(o))}</code>`))}` : '<p>None is ordered.</p>'}
<form method="post" action="${base()}/_dev/faults"><fieldset><legend>The next calls or messages</legend><label>Fault <select name="fault"><optgroup label="An answer to the app">${options(CALL_FAULTS)}</optgroup><optgroup label="A message to the app">${options(SEND_FAULTS)}</optgroup></select></label><label>Service <select name="service"><option value="">any</option>${options([...services.keys()])}</select></label><label>How often <input name="times" type="number" min="1" max="100000" value="1"></label><label>Only where the address or the kind holds <input name="path"></label><button>Order it</button></fieldset></form>
<details><summary>What each fault does</summary>${list(Object.entries(FAULTS).map(([key, value]) => `<code>${key}</code> (${value.meets}): ${escapeHtml(value.what)}`))}</details></section>
<section aria-labelledby="log"><h2 id="log">The last calls and messages</h2>${entries.length > 0 ? `<table><thead><tr><th scope="col">Time</th><th scope="col">Way</th><th scope="col">What</th><th scope="col">Fault</th><th scope="col">Answer</th></tr></thead><tbody>${entries.map(e => `<tr><td>${e.at.slice(11, 19)}</td><td>${e.way === 'call' ? 'the app called' : 'sent to the app'}</td><td><code>${escapeHtml(e.what)}</code>${(e.attempt ?? 1) > 1 ? ` (attempt ${e.attempt})` : ''}</td><td>${e.fault ?? ''}</td><td>${e.status === 0 ? 'none' : e.status}</td></tr>`).join('')}</tbody></table>` : '<p>Nothing yet.</p>'}
<form method="post" action="${base()}/_dev/settle"><button>Do now what waits (${waiting.size})</button></form><form method="post" action="${base()}/_dev/reset"><button>Back to the start</button></form></section></body></html>`,
    }
  }

  /** The pages of the set itself; null for another path. */
  async function dev({ method, path, query, headers, body }: Asked): Promise<Answer | null> {
    if (path === '/healthz') return { status: 200, body: { ok: true, name: 'fake-apps', pid: process.pid } }
    if (path !== '/_dev' && !path.startsWith('/_dev/')) return null
    const isForm = mediaType(headers) === 'application/x-www-form-urlencoded'
    const no = (status: number, error: string, extra: Record<string, unknown> = {}): Answer => (isForm ? { ...page(error), status } : { status, body: { error, ...extra } })
    // The page of another site cannot order something here through the browser of a developer
    if (method !== 'GET' && headers['sec-fetch-site'] === 'cross-site') return no(403, 'a page of another site cannot give commands here')
    const takes = async (allowed: string[], work: () => Answer | Promise<Answer>): Promise<Answer> => (allowed.includes(method) ? work() : { status: 405, headers: { allow: allowed.join(', ') }, body: { error: `${path} takes ${allowed.join(', ')}` } })
    /** The body: JSON, or a form of the page. */
    const read = async (): Promise<Record<string, unknown>> => {
      if (body.byteLength === 0) return {}
      if (isForm) {
        const form = Object.fromEntries([...((await formOf({ headers, body })) ?? [])].filter(([, value]) => value !== ''))
        if (typeof form.json !== 'string') return { ...form, ...(form.times === undefined ? {} : { times: Number(form.times) }) }
        const given = jsonOf(Buffer.from(form.json))
        if (!isRecord(given)) throw new BadCommand('the input is a JSON object')
        return given
      }
      const given = jsonOf(body)
      if (!isRecord(given)) throw new BadCommand('the body is a JSON object')
      return given
    }
    // A form leads back to the page, so that a look at it again (F5) does not do the same a second time
    const done = (result: unknown, status = 200): Answer => (isForm ? { status: 303, headers: { location: `${base()}/_dev?${new URLSearchParams({ done: JSON.stringify(result).slice(0, 1000) })}` } } : { status, body: result })
    try {
      switch (path) {
        case '/_dev':
          return await takes(['GET', 'HEAD'], () => ((headers.accept ?? '').includes('text/html') ? page(query.has('done') ? `Done: ${query.get('done')}` : '') : { status: 200, body: help() }))
        case '/_dev/state':
          return await takes(['GET'], () => {
            const one = query.get('service')
            if (one !== null && !services.has(one as ServiceName)) return no(404, `there is no service ${JSON.stringify(one.slice(0, 40))}: there is ${[...services.keys()].join(', ')}`)
            return { status: 200, body: one === null ? { ...Object.fromEntries([...services].map(([name, service]) => [name, service.state()])), now: now().toISOString(), limits: limits.on, waiting: { faults: faults.waiting(), later: waiting.size } } : services.get(one as ServiceName)!.state() }
          })
        case '/_dev/log':
          return await takes(['GET'], () => ({ status: 200, body: { total: seq, log: log.slice(-LOG_SHOWN) } }))
        case '/_dev/faults':
          return await takes(['GET', 'POST', 'DELETE'], async () => {
            if (method === 'GET') return { status: 200, body: { waiting: faults.waiting() } }
            if (method === 'DELETE') return { status: 200, body: { cleared: faults.clear() } }
            return done({ ordered: faults.order(await read()), waiting: faults.waiting() }, 201)
          })
        case '/_dev/settle':
          return await takes(['POST'], async () => {
            const { within_ms: ms, ...rest } = await read()
            if ((ms !== undefined && !(typeof ms === 'number' && Number.isInteger(ms) && ms >= 0)) || Object.keys(rest).length > 0) throw new BadCommand('the body is { "within_ms": <a whole number of milliseconds> }, or nothing')
            const count = await settle(ms as number | undefined)
            return done({ done: count, waiting: waiting.size })
          })
        case '/_dev/accounts':
          return await takes(['POST'], async () => {
            const { system, account, ...rest } = await read()
            if (typeof system !== 'string' || typeof account !== 'string' || Object.keys(rest).length > 0) throw new BadCommand('the body is { "system": "todoist", "account": "mia" }')
            const service = services.get(system as ServiceName)
            if (!service?.account) throw new BadCommand(`${JSON.stringify(system.slice(0, 40))} gives no account here. These do: ${[...services.values()].filter(one => one.account).map(({ name }) => name).join(', ')}`)
            return { status: 200, headers: { 'cache-control': 'no-store' }, body: service.account(personOf(account)) }
          })
        case '/_dev/clock':
          return await takes(['POST'], async () => {
            const { forward_ms: ms, ...rest } = await read()
            if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 0 || ms > 400 * 86_400_000 || Object.keys(rest).length > 0) throw new BadCommand('the body is { "forward_ms": <a whole number of milliseconds, at most 400 days> }')
            const count = await forward(ms)
            return done({ now: now().toISOString(), done: count })
          })
        case '/_dev/limits':
          return await takes(['POST'], async () => {
            const { on, ...rest } = await read()
            if (typeof on !== 'boolean' || Object.keys(rest).length > 0) throw new BadCommand('the body is { "on": true } or { "on": false }')
            limits.on = on
            limits.clear()
            return done({ on })
          })
        case '/_dev/reset':
          return await takes(['POST'], () => {
            reset()
            return done({ ok: true })
          })
      }
      const [name, which, ...rest] = path.slice('/_dev/'.length).split('/')
      if (which !== undefined && rest.length === 0) return await takes(['POST'], async () => done(await command(name as ServiceName, which, await read())))
      return no(404, `not here: GET ${base()}/_dev lists the commands`)
    } catch (error) {
      if (error instanceof BadOrder) return no(400, error.message, { faults: FAULTS })
      if (error instanceof BadCommand) return no(400, error.message)
      throw error
    }
  }

  /** `path` stands below `base`. */
  async function answer(incoming: IncomingMessage, response: ServerResponse, asked: Asked): Promise<void> {
    const { method, path, query, search, headers, body } = asked
    const own = await dev(asked)
    if (own) return send(response, own, method === 'HEAD')
    const [, host = '', below = ''] = /^\/([^/]*)(.*)$/.exec(path) ?? []
    const service = at(host.toLowerCase(), { path: below || '/', query, body })
    if (!service) return send(response, { status: 404, body: { error: `nobody answers for the host ${JSON.stringify(host.slice(0, 100))}: there is ${[...byHost.keys()].join(', ')}, and GET ${base()}/_dev says more` } })

    const call: AppCall = { service: service.name, host: host.toLowerCase(), method, path: below || '/', query, search, headers, body, pageSize: null }
    const entry = note({ way: 'call', service: service.name, what: `${method} ${shown(call.host, call.path, query)}`, signIn: signInOf(headers), fault: null, worked: 0, status: 0 })
    const work = async (with_: Partial<AppCall> = {}): Promise<Answer> => {
      entry.worked!++
      const done = await service.handle({ ...call, ...with_ })
      pens.calls(service.name)?.({ ...call, ...with_ }, done)
      return done
    }
    const reply = async (result: Answer): Promise<void> => {
      if (response.destroyed) return
      entry.status = result.status
      await send(response, result, method === 'HEAD')
    }
    const fault = faults.take('call', { service: service.name, method, path: `${call.host}${call.path}`, fixed: service.fixed, body: call.body })
    entry.fault = fault?.fault ?? null
    if (fault) options.log?.(`[fake-apps] ${fault.fault} on ${entry.what}`)
    switch (fault?.fault) {
      case 'error_500':
      case 'limit_429':
      case 'token_ended':
        return reply(service.failure(fault.fault, call, fault.retry_after ?? 0))
      case 'lost_answer':
        await work()
        return void incoming.socket.destroy()
      case 'twice': {
        const first = await work()
        await work()
        return reply(first)
      }
      case 'slow': {
        const result = await work()
        await new Promise(resolve => setTimeout(resolve, fault.ms))
        return reply(result)
      }
      case 'small_pages':
        return reply(await work({ pageSize: fault.size! }))
      case 'wrong_shape': {
        await work()
        const odd = wrongShape(fault.as ?? 'json')
        return reply({ status: 200, headers: { 'content-type': odd.contentType }, body: odd.body })
      }
      default:
        return reply(await work())
    }
  }

  function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer, path: string, query: URLSearchParams): boolean {
    const [, host = '', below = ''] = /^\/([^/]*)(.*)$/.exec(path) ?? []
    return at(host, { path: below || '/', query, body: new Uint8Array() })?.upgrade?.(request, socket, head, below || '/', query) ?? false
  }

  const has = (name: ServiceName): AppService => {
    const service = services.get(name)
    if (!service) throw new BadCommand(`there is no service ${name}`)
    return service
  }
  const apps: Apps = {
    get url() {
      return base()
    },
    at: around.at,
    log,
    do: (service, which, input = {}) => command(service, which, input),
    fault: order => faults.order(order),
    waitingFaults: () => faults.waiting(),
    clearFaults: () => faults.clear(),
    state: name => has(name).state(),
    signIns: name => has(name).signIns(),
    settle,
    forward,
    limits(on) {
      limits.on = on
      limits.clear()
    },
    reset,
  }
  return { apps, answer, upgrade, services }
}

// ── The guide ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where `docs/agents/made-up-apps.md` holds what `servicesGuide` says. */
export const GUIDE_FILE = 'docs/agents/made-up-apps.md'
export const GUIDE_MARKS = ['<!-- services: written by `bun infra/dev/fake-apps.ts --write-guide` -->', '<!-- end of services -->'] as const

/** What the page of docs/agents says of each service: the documents it follows, what it refuses, what it does not play, and its commands. */
export function servicesGuide(): string {
  const { services } = createSet({}, () => `http://127.0.0.1:${FAKE_APPS_PORT}`)
  const cell = (text: string) => text.replaceAll('|', '\\|').replace(/<([a-z_ ]+)>/g, '`<$1>`')
  return [...services].map(([name, { label, hosts, guide, commands }]) => `### ${label}

\`${name}\`, at ${hosts.map(host => `\`/${host}\``).join(', ')}.

| It refuses | The answer | Document |
| --- | --- | --- |
${guide.refusals.map(r => `| ${cell(r.what)} | ${cell(r.answer)} | [${new URL(r.document).hostname}](${r.document}) |`).join('\n')}

It does not play: ${guide.notPlayed.join('; ')}.

It follows these documents, read on ${guide.read}: ${guide.follows.map(d => `[${d.replace(/^https:\/\//, '').replace(/\/$/, '')}](${d})`).join(', ')}.

| Command | What it takes and does |
| --- | --- |
${Object.entries(commands).map(([key, value]) => `| \`POST /_dev/${name}/${key}\` | ${value.takes.replaceAll('|', '\\|').replace(/^(\{.*?\}(?= [a-zA-Z]))/, '`$1`')} |`).join('\n')}
`).join('\n')
}

const WORLD_COMMANDS = {
  'POST /_dev/worlds': '{ start? } makes a world: a set of all services for one test, below an address of its own, with its own state, faults, log, time and commands',
  'GET /_dev/worlds': 'the worlds that there are',
  'DELETE /_dev/worlds/<id>': 'takes one away',
}

/** What people have done at a service before a test begins, as its commands say it: `{ "did": [{ "command": "mail", "to": "mia", … }] }`. For the services that hold no records of their own form. */
function hasDone({ name, commands }: AppService, start: unknown): void {
  const all = isRecord(start) && Object.keys(start).every(key => key === 'did') && Array.isArray(start.did) ? start.did : null
  if (!all?.every(one => isRecord(one) && typeof one.command === 'string')) throw new BadCommand(`${name} begins with { "did": [{ "command": "<one of its commands>", … }] }`)
  for (const { command, ...input } of all as Array<{ command: string } & Record<string, unknown>>) {
    const found = Object.hasOwn(commands, command) ? commands[command]! : null
    if (!found) throw new BadCommand(`${name} has no command ${JSON.stringify(command.slice(0, 40))}: it has ${Object.keys(commands).join(', ')}`)
    // a world is there at once, and nobody waits for it
    if (found.run(input) instanceof Promise) throw new BadCommand(`${name} needs time for ${command}, so it cannot stand at the beginning`)
  }
}

export async function startFakeApps(options: FakeAppsOptions = {}): Promise<FakeApps> {
  let origin = ''
  const main = createSet(options, () => origin, WORLD_COMMANDS)
  const worlds = new Map<string, { world: World; set: ReturnType<typeof createSet> }>()

  function beginWith({ services }: ReturnType<typeof createSet>, start: Record<string, unknown>): void {
    for (const [name, value] of Object.entries(start)) {
      const service = services.get(name as ServiceName)
      if (!service) throw new BadCommand(`there is no service ${JSON.stringify(name.slice(0, 40))}: there are ${[...services.keys()].join(', ')}`)
      if (service.begin) service.begin(value)
      else hasDone(service, value)
    }
  }
  beginWith(main, options.begin ?? {})

  function openWorld(start: Record<string, unknown> = {}): World {
    if (worlds.size >= MOST_WORLDS) throw new BadCommand(`there are ${MOST_WORLDS} worlds already: DELETE /_dev/worlds/<id> takes one away`)
    const id = crypto.randomUUID()
    const url = `${origin}/_worlds/${id}`
    const set = createSet(options, () => url)
    beginWith(set, { ...options.worldsBegin, ...start })
    const world: World = {
      ...set.apps,
      id,
      url,
      urls: Object.fromEntries([...set.services].map(([name, { leadsTo }]) => [name, leadsTo === undefined ? url : `${url}/${leadsTo}`])),
      close() {
        // What waits for its time is not done any more
        set.apps.reset()
        worlds.delete(id)
      },
    }
    worlds.set(id, { world, set })
    return world
  }

  function devWorlds({ method, path, headers, body }: Asked): Answer | null {
    if (path === '/_dev/worlds') {
      if (method === 'GET') return { status: 200, body: { worlds: [...worlds.values()].map(({ world }) => ({ id: world.id, url: world.url })) } }
      if (method !== 'POST') return { status: 405, headers: { allow: 'GET, POST' }, body: { error: `${path} takes GET, POST` } }
      if (headers['sec-fetch-site'] === 'cross-site') return { status: 403, body: { error: 'a page of another site cannot give commands here' } }
      try {
        const given = body.byteLength === 0 ? {} : jsonOf(body)
        if (!isRecord(given) || !isRecord(given.start ?? {}) || Object.keys(given).some(key => key !== 'start')) throw new BadCommand('the body is { "start": { "todoist": … } }, or nothing')
        const { id, url, urls } = openWorld((given.start ?? {}) as Record<string, unknown>)
        return { status: 201, body: { id, url, urls } }
      } catch (error) {
        if (!(error instanceof BadCommand)) throw error
        return { status: 400, body: { error: error.message } }
      }
    }
    const id = /^\/_dev\/worlds\/([^/]+)$/.exec(path)?.[1]
    if (id === undefined) return null
    if (method !== 'DELETE') return { status: 405, headers: { allow: 'DELETE' }, body: { error: `${path} takes DELETE` } }
    const found = worlds.get(id)
    found?.world.close()
    return found ? { status: 200, body: { ok: true } } : { status: 404, body: { error: 'there is no such world' } }
  }

  /** The set that an address belongs to, and the path below it. The path is taken as it was sent: `..` is not resolved, so a call cannot leave its world. */
  function placeOf(raw: string): { set: ReturnType<typeof createSet> | null; path: string; query: URLSearchParams; search: string } {
    const mark = raw.indexOf('?')
    const path = mark < 0 ? raw : raw.slice(0, mark)
    const search = mark < 0 ? '' : raw.slice(mark + 1)
    const query = new URLSearchParams(search)
    const inWorld = /^\/_worlds\/([^/]*)(.*)$/.exec(path)
    return inWorld ? { set: worlds.get(inWorld[1]!)?.set ?? null, path: inWorld[2] || '/', query, search } : { set: main, path, query, search }
  }

  async function answer(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const { set, path, query, search } = placeOf(incoming.url ?? '/')
    const body = await bodyOf(incoming)
    if (body === null) return send(response, { status: 413, body: { error: `a body has at most ${LARGEST_BODY} bytes` } })
    // A world that was taken away does no work any more, whoever still has its address
    if (!set) return send(response, { status: 404, body: { error: 'there is no such world: it was taken away, or never made' } })
    const asked: Asked = { method: (incoming.method ?? 'GET').toUpperCase(), path, query, search, headers: headersOf(incoming), body }
    const own = set === main ? devWorlds(asked) : null
    return own ? send(response, own) : set.answer(incoming, response, asked)
  }

  const server = createServer((incoming, response) => {
    answer(incoming, response).catch((error: unknown) => {
      if (response.destroyed) return
      options.log?.(`[fake-apps] failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json; charset=utf-8', connection: 'close' })
      response.end(JSON.stringify({ error: `the made-up service itself failed: ${error instanceof Error ? error.message : String(error)}` }))
    })
  })
  const sockets = new Set<Duplex>()
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const { set, path, query } = placeOf(request.url ?? '/')
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    if (!set?.upgrade(request, socket, head, path, query)) socket.end('HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n')
  })
  const hostname = options.hostname ?? '127.0.0.1'
  const listen = (at: number) =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(at, hostname, () => {
        server.off('error', reject)
        resolve()
      })
    })
  const unlisten = async (): Promise<void> => {
    const closed = new Promise<void>(resolve => server.close(() => resolve()))
    for (const socket of sockets) socket.destroy()
    server.closeAllConnections()
    await closed
  }
  await listen(options.port ?? FAKE_APPS_PORT)
  const port = (server.address() as AddressInfo).port
  const url = `http://${hostname.includes(':') ? `[${hostname}]` : hostname}:${port}`
  origin = options.origin ?? url

  return {
    ...main.apps,
    url,
    port,
    openWorld,
    pause: unlisten,
    resume: () => listen(port),
    async stop() {
      main.apps.reset()
      for (const { world } of [...worlds.values()]) world.close()
      if (server.listening) await unlisten()
    },
  }
}

export interface FakeAppsArgs { port: number; hostname: string; json: boolean; writeGuide: boolean; ownNames: ServiceName[] }

/** `--port`, else the variable's, else 4154. */
export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): FakeAppsArgs {
  const args: FakeAppsArgs = { port: Number(env[FAKE_APPS_PORT_VARIABLE] || FAKE_APPS_PORT), hostname: '127.0.0.1', json: false, writeGuide: false, ownNames: [] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--json') args.json = true
    else if (arg === '--write-guide') args.writeGuide = true
    else if (arg === '--port') args.port = Number(argv[++i])
    else if (arg === '--host') args.hostname = String(argv[++i])
    else if (arg === '--own-names') args.ownNames = String(argv[++i]).split(',') as ServiceName[]
    else throw new Error(`unknown option ${String(arg).slice(0, 40)}: the options are --port, --host, --own-names, --json and --write-guide`)
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) throw new Error(`--port ${args.port} is not a port number`)
  const unknown = args.ownNames.find((name) => !SERVICE_NAMES.includes(name))
  if (unknown !== undefined) throw new Error(`--own-names ${unknown.slice(0, 40)}: there is no such service here. Name some of ${SERVICE_NAMES.join(', ')}, with a comma between them`)
  if (!['127.0.0.1', '::1', 'localhost'].includes(args.hostname)) throw new Error(`--host ${args.hostname.slice(0, 60)} is not this machine: the made-up services listen on 127.0.0.1 or ::1 only`)
  return args
}

if (import.meta.main) {
  const main = async () => {
    refuseOutsideDevelopment('fake-apps')
    const args = parseArgs(process.argv.slice(2))
    if (args.writeGuide) {
      const file = join(import.meta.dir, '..', '..', GUIDE_FILE)
      const [head, rest] = readFileSync(file, 'utf8').split(GUIDE_MARKS[0])
      writeFileSync(file, `${head}${GUIDE_MARKS[0]}\n\n${servicesGuide()}\n${GUIDE_MARKS[1]}${rest!.split(GUIDE_MARKS[1])[1]}`)
      return
    }
    const apps = await startFakeApps({ port: args.port, hostname: args.hostname, ownNames: args.ownNames, log: line => console.log(line) })
    if (args.json) console.log(JSON.stringify({ url: apps.url, pid: process.pid }))
    console.log(`[fake-apps] listening on ${apps.url}: ${SERVICE_NAMES.filter(name => CREATE[name]).join(', ')}; what there is, the sign-ins, the messages and the faults: ${apps.url}/_dev`)
    const stop = async () => {
      await apps.stop()
      process.exit(0)
    }
    // (the cast: the type settings that check this file know no signal names)
    const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
    signals.on('SIGINT', () => void stop())
    signals.on('SIGTERM', () => void stop())
  }
  main().catch((error) => {
    console.error(`[fake-apps] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
