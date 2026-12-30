/**
 * What the check needs to know of each chat program (RDY-3): how somebody makes a bot for tests, with what it signs in, where its events come from, and
 * how what the bot has written goes away again. Everything else goes through the channel itself, as in a Runtime.
 *
 * Read on 30 December 2026: https://core.telegram.org/bots/api (getUpdates, deleteMessage), https://docs.slack.dev/reference/methods/chat.delete,
 * https://docs.slack.dev/reference/methods/files.delete, https://docs.slack.dev/reference/methods/views.publish and
 * https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference#delete-activity
 */
import { readFileSync } from 'node:fs'
import { type AtOnce, type Channel, ChannelProblem, type RawEvent, type Read } from '../../../packages/agent-runtime/src/channels/index.ts'
import { addressOf, answerIn, askFor, type Json, objectIn, readObject, wordIn } from '../../../packages/agent-runtime/src/channels/calls.ts'
import { makeAppAddress, MEANS, type SlackApp, SlackChannel } from '../../../packages/agent-runtime/src/channels/slack/index.ts'
import { appFile, TeamsChannel } from '../../../packages/agent-runtime/src/channels/teams/index.ts'
import { TeamsService, type TeamsSettings } from '../../../packages/agent-runtime/src/channels/teams/service.ts'
import { TelegramChannel } from '../../../packages/agent-runtime/src/channels/telegram/index.ts'
import type { Fetch, OpenSocket } from '../../../packages/agent-runtime/src/http/index.ts'
import type { Door } from './door.ts'
import { type Hears, watchedFetch, watchedSocket } from './watched.ts'

/** Everything that a check can try. Each chat program has those that it can do. */
export const PARTS = ['message-in', 'first-word', 'is-typing', 'answer-out', 'answer-grows', 'answer-long', 'found-again', 'approval', 'file-in', 'file-out', 'command', 'home-page', 'in-channel', 'thread-before', 'known-person', 'message-changed', 'message-deleted'] as const
export type Part = (typeof PARTS)[number]

export interface Field {
  name: string
  title: string
  isSecret?: true
  /** What stands behind the question when the answer cannot be right. */
  problem?(value: string): string | null
  mayBeEmpty?: true
}
type Given = Readonly<Record<string, string>>

export interface BotWorld {
  fetch: Fetch
  socket: OpenSocket
  now: () => Date
  /** The address of a made-up service. */
  madeUp?: string
  /** `https://…`: where the chat program brings its events, and what stands behind it on this machine. Null: the bot fetches them itself. */
  address: string | null
  door: Door | null
  /** Addresses that a check of before has entered, when it ended without a word. */
  before: readonly string[]
  hears: Hears
}
export type Take = (read: Read) => Promise<AtOnce | null>
export interface Bot {
  channel: Channel
  /** The bot itself, whatever its name is today. */
  id: string
  about(): Promise<{ bot: string; place: string | null }>
  /** Begins to hear, and comes back when it does. */
  hear(take: Take, signal: AbortSignal): Promise<void>
  removeMessage(place: string, id: string): Promise<void>
  removeFile?(id: string): Promise<void>
  /** Takes everything off the page that the bot has for this person. */
  emptyHome?(personId: string): Promise<void>
  /** The chat program is to know nothing of this check any more. */
  leave?(): Promise<void>
}
export interface ChatProgram {
  name: string
  /** What to do before there is a bot. `at`: where its events are to go. */
  setUp(how: { address: string | null }): { words: string }
  /** It brings its events only to an address. */
  needsAddress?: true
  fields(how: { address: string | null }): Field[]
  parts: readonly Part[]
  /** The bot can take away what a person has written to it. */
  removesTheirs?: true
  open(given: Given, world: BotWorld): Promise<Bot>
}

const MOST_OF_A_FILE = 1_000_000
const SECOND = 1000
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const begins = (begin: string) => (value: string) => (new RegExp(`^${begin}[\\w.-]{8,}$`).test(value) ? null : `It begins with "${begin}".`)
const OK: AtOnce = { body: '', type: 'text/plain' }
const NO: AtOnce = { body: '', type: 'text/plain', status: 401 }

/** Events that somebody brings to the address. */
function atAddress(channel: Channel, { address, door, hears, madeUp, fetch }: BotWorld, lineOf: (body: RawEvent['body']) => { line: string; value: unknown } | null): Bot['hear'] {
  return async (take, signal) => {
    door!.take = async (raw) => {
      if ((await channel.check(raw)) !== 'right') return NO
      const found = lineOf(raw.body)
      if (found) hears.heard({ ...found, status: 200 })
      return (await take(channel.read(raw))) ?? OK
    }
    signal.addEventListener('abort', () => { door!.take = null }, { once: true })
    if (madeUp !== undefined) return
    // before a person writes to an address that leads nowhere
    const word = await fetch(address!, { signal: AbortSignal.timeout(10 * SECOND), redirect: 'follow' }).then((answer) => answer.text(), () => '')
    if (word.trim() !== door!.word) throw new ChannelProblem('refused', 'address_leads_elsewhere')
  }
}
const textOf = (body: Uint8Array): string => new TextDecoder().decode(body)

// ── Slack ────────────────────────────────────────────────────────────────

const slackApp = (address: string | null): SlackApp => ({ name: 'Nexgile check', command: '/nexgile-check', colour: '#00857a', address })
const SLACK_EVENTS = new Set(['message', 'message/file_share', 'message/message_changed', 'message/message_deleted', 'app_mention', 'app_home_opened'])
function slackLine(type: unknown, payload: Json): { line: string; value: unknown } | null {
  if (type === 'interactive') return payload.type === 'block_actions' ? { line: 'press block_actions', value: payload } : null
  if (type === 'slash_commands') return { line: 'command', value: payload }
  const said = objectIn(payload.event)
  // what the bot itself says comes back as an event too, and nobody reads it
  if (said.bot_id !== undefined || objectIn(said.message).bot_id !== undefined || objectIn(said.previous_message).bot_id !== undefined) return null
  const name = `${wordIn(said.type)}${typeof said.subtype === 'string' ? `/${said.subtype}` : ''}`
  return SLACK_EVENTS.has(name) ? { line: `event ${name}`, value: payload } : null
}

/** Over an address, a press and a command come as a form. */
function slackBody(body: Uint8Array): { line: string; value: unknown } | null {
  const text = textOf(body)
  if (text.startsWith('{')) return slackLine('events_api', readObject(text))
  const form = new URLSearchParams(text)
  const payload = form.get('payload')
  return payload === null ? slackLine('slash_commands', Object.fromEntries(form)) : slackLine('interactive', readObject(payload))
}

const slack: ChatProgram = {
  name: 'Slack',
  setUp: ({ address }) => ({
    words: `No bot for tests yet? Open this address, choose a workspace that is there for tests, and press "Create". Then "Install to workspace".\n\n  ${makeAppAddress(slackApp(address))}\n\n`
      + (address === null ? 'Its page "Basic Information" makes the token for the line under "App-Level Tokens", with the right "connections:write".' : 'Its page "Basic Information" shows the signing secret.'),
  }),
  fields: ({ address }) => [
    { name: 'botToken', title: 'Token of the bot, from "OAuth & Permissions"', isSecret: true, problem: begins('xoxb-') },
    address === null
      ? { name: 'appToken', title: 'Token for the line, from "Basic Information"', isSecret: true, problem: begins('xapp-') }
      : { name: 'signingSecret', title: 'Signing secret, from "Basic Information"', isSecret: true, problem: (value) => (/^[0-9a-f]{32}$/.test(value) ? null : 'It has 32 signs, only 0 to 9 and a to f.') },
  ],
  parts: ['message-in', 'first-word', 'answer-out', 'answer-grows', 'answer-long', 'found-again', 'approval', 'file-in', 'file-out', 'command', 'home-page', 'in-channel', 'thread-before', 'message-changed', 'message-deleted'],
  async open({ botToken = '', appToken = '', signingSecret = '' }, world) {
    const { now, madeUp: at, address, hears } = world
    const fetch = watchedFetch(world.fetch, (_, { pathname }) => /\/api\/([a-z]+(?:\.[A-Za-z]+)+)$/.exec(pathname)?.[1] ?? null, hears)
    const socket = watchedSocket(world.socket, (said) => {
      const { type, payload } = objectIn(said)
      return payload === undefined ? null : slackLine(type, objectIn(payload))
    }, hears)
    const deps = { fetch, socket, now, ...(at !== undefined && { at }) }
    const channel = new SlackChannel({ botToken: async () => botToken, appToken: async () => appToken || null, signingSecret: async () => signingSecret || null, isOverSocket: address === null, shared: [], mostOfAFile: MOST_OF_A_FILE }, deps)
    /** What the channel never does itself. */
    const call = async (method: string, values: Record<string, unknown>): Promise<Json> => {
      const answer = await askFor(world.fetch, `${addressOf('slack.com', at)}/api/${method}`, { method: 'POST', headers: { authorization: `Bearer ${botToken}`, 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(values), redirect: 'error', signal: AbortSignal.timeout(10 * SECOND) })
      const said = await answerIn(answer)
      if (answer.ok && said.ok === true) return said
      const word = wordIn(said.error) || `http_${answer.status}`
      const wait = Number(answer.headers.get('retry-after'))
      throw new ChannelProblem(answer.status === 429 ? 'busy' : answer.status >= 500 ? 'away' : ['message_not_found', 'file_not_found', 'file_deleted'].includes(word) ? 'gone' : MEANS[word] === 'login' ? 'login' : 'refused', word, wait > 0 ? wait * SECOND : null)
    }
    const own = await call('auth.test', {})
    return {
      channel, id: `${wordIn(own.team_id)}/${wordIn(own.user_id)}`,
      about: () => channel.about(),
      hear: address !== null
        ? atAddress(channel, world, slackBody)
        : async (take, signal) => {
          void channel.listen!({ take, changed: () => {} }, signal)
          for (let time = 0; time < 20; time++) {
            const stands = await channel.about().then(() => true, (error: unknown) => {
              if (error instanceof ChannelProblem && error.code !== 'away') throw error
              return false
            })
            if (stands || signal.aborted) return
            await Bun.sleep(500)
          }
          throw new ChannelProblem('away', 'no_line')
        },
      async removeMessage(place, id) {
        await call('chat.delete', { channel: place.split('/')[0], ts: id })
      },
      async removeFile(id) {
        await call('files.delete', { file: id })
      },
      async emptyHome(personId) {
        await call('views.publish', { user_id: personId.slice(personId.indexOf('/') + 1), view: { type: 'home', blocks: [] } })
      },
    }
  },
}

// ── Microsoft Teams ──────────────────────────────────────────────────────

const ACTIVITIES = new Set(['message', 'message/press', 'messageUpdate', 'messageDelete', 'invoke/fileConsent/invoke', 'invoke/signin/tokenExchange'])
function teamsLine(said: Json): { line: string; value: unknown } | null {
  const name = `${wordIn(said.type)}${said.type === 'invoke' ? `/${wordIn(said.name)}` : said.type === 'message' && said.value !== undefined ? '/press' : ''}`
  return ACTIVITIES.has(name) ? { line: `activity ${name}`, value: said } : null
}
/** `POST /v3/conversations/{conversation}/activities/{activity}` */
function connectorLine(method: string, { pathname }: URL): string | null {
  const found = /\/v3\/conversations(?:\/[^/]+(\/activities)?(\/[^/]+)?)?$/.exec(pathname)
  return found && `${method} /v3/conversations${/conversations$/.test(pathname) ? '' : `/{conversation}${found[1] ?? ''}${found[2] ? '/{activity}' : ''}`}`
}

const teams: ChatProgram = {
  name: 'Microsoft Teams',
  needsAddress: true,
  setUp: ({ address }) => ({
    words: `No bot for tests yet? Make an "Azure Bot" of one tenant in a tenant that is there for tests, enter ${address} as its messaging endpoint, and switch on the channel "Microsoft Teams". The steps with pictures of each page: docs/agents/teams-channel.md.`,
  }),
  fields: () => [
    { name: 'appId', title: 'Number of the app in Microsoft Entra ("Application (client) ID")', problem: (value) => (GUID.test(value) ? null : 'It looks like 00000000-0000-0000-0000-000000000000.') },
    { name: 'tenant', title: 'The tenant, by its number or its name, such as "fabrikam.onmicrosoft.com"' },
    { name: 'name', title: 'Name of the bot, as people see it in Teams' },
    { name: 'certificate', title: 'File with the certificate and its key (PEM). Enter alone: it has a secret, and then files do not open from March 2027 on', mayBeEmpty: true },
    { name: 'secret', title: 'Secret ("Value")', isSecret: true, problem: (value) => (GUID.test(value) ? 'That is the number of the secret. The secret itself stands under "Value".' : null) },
  ],
  parts: ['message-in', 'first-word', 'is-typing', 'answer-out', 'answer-grows', 'answer-long', 'approval', 'file-in', 'file-out', 'known-person', 'in-channel', 'message-changed', 'message-deleted'],
  async open({ appId = '', tenant = '', name = '', certificate = '', secret = '', knowsPeople = '' }, world) {
    const { now, madeUp: at } = world
    const fetch = watchedFetch(world.fetch, connectorLine, world.hears)
    const pem = certificate === '' ? null : readFileSync(certificate, 'utf8')
    const settings: TeamsSettings = { appId, tenant, secret: async () => secret || null, certificate: async () => pem }
    const channel = new TeamsChannel({ ...settings, name, knowsPeople: knowsPeople === 'yes', mostOfAFile: MOST_OF_A_FILE }, { fetch, now, ...(at !== undefined && { at }) })
    const service = new TeamsService(settings, { fetch: world.fetch, now, ...(at !== undefined && { at }) })
    return {
      channel, id: appId.toLowerCase(),
      about: () => channel.about(),
      hear: atAddress(channel, world, (body) => teamsLine(readObject(textOf(body)))),
      async removeMessage(place, id) {
        const [conversation, base] = JSON.parse(place) as [string, string]
        await service.call('DELETE', `${base}/v3/conversations/${encodeURIComponent(conversation)}/activities/${encodeURIComponent(id)}`)
      },
    }
  },
}
/** The app file with which people of the tenant find the bot in Teams. */
export const teamsAppFile = ({ appId = '', name = '', knowsPeople = '' }: Given, address: string, at: Date): Uint8Array => appFile({ appId, name, company: 'Nexgile check', colour: '#00857a', address: new URL(address).origin, knowsPeople: knowsPeople === 'yes', at })

// ── Telegram ─────────────────────────────────────────────────────────────

const UPDATES = ['message', 'edited_message', 'callback_query'] as const
const telegramLine = (said: Json): { line: string; value: unknown } | null => {
  const kind = UPDATES.find((one) => said[one] !== undefined)
  return kind ? { line: `update ${kind}`, value: said } : null
}
/** So long Telegram keeps the question for news open. */
const POLL_S = 25

const telegram: ChatProgram = {
  name: 'Telegram',
  setUp: () => ({ words: 'No bot for tests yet? Write "/newbot" to https://t.me/BotFather in Telegram, and choose a name and a username. It answers with the token.' }),
  fields: () => [{ name: 'token', title: 'Token of the bot, from BotFather', isSecret: true, problem: (value) => (/^\d{5,20}:[\w-]{20,100}$/.test(value) ? null : 'It is a number, a colon and many letters.') }],
  parts: ['message-in', 'first-word', 'is-typing', 'answer-out', 'answer-grows', 'answer-long', 'approval', 'file-in', 'file-out', 'message-changed'],
  removesTheirs: true,
  async open({ token = '' }, world) {
    const { madeUp: at, address, hears } = world
    const fetch = watchedFetch(world.fetch, (_, { pathname }) => /\/bot[^/]+\/([a-zA-Z]+)$/.exec(pathname)?.[1] ?? null, hears)
    const channel = new TelegramChannel({ token: async () => token, address: address ?? '', mostOfAFile: MOST_OF_A_FILE }, { fetch, ...(at !== undefined && { at }) })
    /** What the channel never does itself: it never asks for news, and takes nothing away. */
    const call = async (method: string, values: object = {}, { within = 10 * SECOND, signal }: { within?: number; signal?: AbortSignal } = {}): Promise<unknown> => {
      const ends = AbortSignal.timeout(within)
      const answer = await askFor(world.fetch, `${addressOf('api.telegram.org', at)}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(values), redirect: 'error', signal: signal ? AbortSignal.any([signal, ends]) : ends })
      const said = await answerIn(answer)
      if (answer.ok && said.ok === true) return said.result
      const wait = Number(objectIn(said.parameters).retry_after)
      const isGone = answer.status === 400 && /message to delete not found/i.test(wordIn(said.description))
      throw new ChannelProblem(answer.status === 429 ? 'busy' : answer.status >= 500 ? 'away' : answer.status === 401 || answer.status === 404 ? 'login' : isGone ? 'gone' : 'refused', `http_${answer.status}`, wait > 0 ? wait * SECOND : null)
    }
    const own = objectIn(await call('getMe'))
    const { url } = objectIn(await call('getWebhookInfo'))
    // whoever takes its address away would silence a bot with which people talk
    if (wordIn(url) !== '' && url !== address) {
      if (!world.before.includes(wordIn(url))) throw new ChannelProblem('refused', 'used_elsewhere')
      await call('deleteWebhook')
    }
    return {
      channel, id: String(own.id),
      // that of the channel tells Telegram the address, and nobody has said yes yet
      about: async () => ({ bot: wordIn(own.first_name), place: `@${wordIn(own.username)}` }),
      hear: address !== null
        ? async (take, signal) => {
          await atAddress(channel, world, (body) => telegramLine(readObject(textOf(body))))(take, signal)
          await channel.about()
        }
        : async (take, signal) => {
          channel.chatLink = `https://t.me/${wordIn(own.username)}`
          // what others have written before the check is not for it
          const [last] = (await call('getUpdates', { offset: -1 })) as Json[]
          let offset = last === undefined ? 0 : Number(last.update_id) + 1
          void (async () => {
            while (!signal.aborted) {
              try {
                const news = (await call('getUpdates', { offset, timeout: POLL_S, allowed_updates: UPDATES }, { within: (POLL_S + 10) * SECOND, signal })) as Json[]
                for (const one of news) {
                  offset = Number(one.update_id) + 1
                  const found = telegramLine(one)
                  if (found) hears.heard({ ...found, status: 200 })
                  const said = channel.read({ headers: new Headers(), body: new TextEncoder().encode(JSON.stringify(one)) })
                  const atOnce = await take(said)
                  // over an address it would be the answer to the event
                  if (atOnce && atOnce.body !== '') {
                    const { method, ...values } = readObject(atOnce.body)
                    await call(wordIn(method), values)
                  }
                }
                if (news.length === 0) await Bun.sleep(at === undefined ? 200 : 20)
              } catch (error) {
                if (!signal.aborted) await Bun.sleep(error instanceof ChannelProblem ? (error.retryAfterMs ?? 2 * SECOND) : 2 * SECOND)
              }
            }
            // so that Telegram does not bring the same news to whoever has the bot next
            await call('getUpdates', { offset }).catch(() => {})
          })()
        },
      async removeMessage(place, id) {
        await call('deleteMessage', { chat_id: place, message_id: Number(id) })
      },
      async leave() {
        await call('deleteWebhook', { drop_pending_updates: true })
      },
    }
  },
}

export const CHAT_PROGRAMS: Readonly<Record<string, ChatProgram>> = { 'slack-bot': slack, 'teams-bot': teams, 'telegram-bot': telegram }
