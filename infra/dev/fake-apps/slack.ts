/**
 * A made-up Slack for an app with a bot (BAS-3, #1982): the Web API, the events and presses that Slack sends signed, socket mode,
 * slash commands, files, the Home tab, and the installation with OAuth. The workspace, its people and the app are made up.
 *
 * Sources: `guide` at the end of this file names each document of docs.slack.dev and when it was read. Where a document leaves
 * something open, the choice is marked `Not documented`.
 *
 * Not to be mixed up with `apps/platform-api/test/fakes/fake-slack.ts`, which plays the reading of threads for Specs.
 */
import { createHmac } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { appAddress, BadCommand, basicOf, bearerOf, filesIn, formOf, idOf, isRecord, jsonOf, mediaType, onlyFields, PEOPLE, partsOf, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type FileIn, type Input, type Person, type Send, type SentAnswer, type ShownMessage } from './core.ts'
import { appOfFile } from './slack-apps.ts'
import { agreedAs, agreePage, backTo, type Grant, Grants, html, isLoopback } from './oauth.ts'

export const DEV_SLACK_APP = {
  name: 'Nexgile Agents',
  appId: 'A0MADEUPAPP',
  clientId: '1000000000001.1000000000002',
  clientSecret: 'made-up-slack-client-secret',
  signingSecret: '5e0ff5e0ff5e0ff5e0ff5e0ff5e0ff01',
  /** The token of the bot. It has no end. A sign-in with OAuth gives tokens that end after 12 hours. */
  botToken: 'xoxb-made-up-agents-token',
  /** Opens the sockets of socket mode, and nothing else. */
  appToken: 'xapp-made-up-agents-token',
  /** The token of a person, with every right of `SLACK_USER_SCOPES`. What is done with it, this person has done. */
  userToken: (person: string): string => `xoxp-made-up-agents-token-of-${person}`,
  /** The deprecated verification token. It proves nothing. */
  verificationToken: 'made-up-verification-token',
} as const
/** What the app may do at the start. `POST /_dev/slack/app` changes it. */
export const SLACK_SCOPES = ['app_mentions:read', 'channels:history', 'channels:read', 'chat:write', 'commands', 'files:read', 'files:write', 'groups:history', 'groups:read', 'im:history', 'im:read', 'im:write', 'users:read', 'users:read.email'] as const
/** What the app may do in the name of a person. */
export const SLACK_USER_SCOPES = ['channels:history', 'channels:read', 'chat:write', 'files:read', 'files:write', 'groups:history', 'groups:read', 'im:history', 'im:read', 'im:write', 'search:read.private', 'search:read.public', 'users:read', 'users:read.email'] as const
export const SLACK_EVENTS = ['app_mention', 'message.im', 'app_home_opened'] as const
const TEAM = { id: 'T0MADEUPTM', domain: 'fabrikam', name: 'Fabrikam' } as const
/** A person of the workspace that a test adds: a guest of it, a program of somebody else, or somebody of another workspace of the same company. */
interface More extends Person { guest?: boolean; bot?: boolean; elsewhere?: boolean }
/** Another workspace of the company, when it has several of them (Enterprise Grid), and the company itself. */
const SECOND = { id: 'T0MADEUP22', domain: 'fabrikam-labs', name: 'Fabrikam Labs' } as const
const COMPANY = { id: 'E0MADEUPGR', name: 'Fabrikam' } as const
/** Another company, with which one channel is shared (Slack Connect). Its people write there, and to the bot. */
const PARTNER = { id: 'T0MADEUPNW', domain: 'northwind', name: 'Northwind' } as const
const teamOf = (person: More) => (person.outside ? PARTNER : person.elsewhere ? SECOND : TEAM)
const BOT = { user: 'U0MADEUPBOT', bot: 'B0MADEUPBOT' } as const
export const slackUser = (person: Person): string => idOf('U0', person.email)

const API = 'https://docs.slack.dev/reference/methods'
/** "Your app should respond to the event request with an HTTP 2xx within three seconds." */
const ANSWER_MS = 3000
/** "The first retry will be sent nearly immediately. The second after 1 minute. The third and final after 5 minutes." */
const AGAIN_MS = [0, 60_000, 300_000]
const TOKEN_LASTS = 43_200

interface SlackFile { id: string; name: string; type: string; size: number; bytes: Uint8Array | null; by: string; shared: boolean; at: number; deleted?: true }
interface Message {
  ts: string
  user: string
  bot: boolean
  text: string
  blocks: unknown[] | null
  thread: string | null
  files: string[]
  edited: string | null
  deleted: boolean
  /** How often it was changed. */
  changes: number
  /** Its blocks before each change: whoever has not got the newest yet still sees them. */
  before: unknown[][]
  /** Only this person sees it. */
  only: string | null
  streaming: boolean
  metadata: Record<string, unknown> | null
  /** The emoji on it, and who put them there. */
  reactions: Array<{ name: string; users: string[] }>
  /** Another program has written it, by its name. */
  program: { name: string; attachments: unknown[] | null } | null
}
interface Channel { id: string; name: string; type: 'channel' | 'group' | 'im' | 'mpim'; members: Set<string>; archived: boolean; shared: boolean; messages: Message[] }

class No extends Error {
  constructor(readonly error: string, readonly more: Record<string, unknown> = {}) {
    super(error)
  }
}

type Args = Record<string, unknown>
type Kind = 'bot' | 'app' | 'none'
interface Method {
  /** Whether it reads arguments from a JSON body: "Arguments sent in a JSON body are ignored by methods that don't list application/json". */
  json: boolean
  token: Kind
  /** The scopes of which one is needed. For a conversation, the one of its type. */
  scope?: string | ((channel: Channel) => string)
  /** Calls a minute, "50+ per minute" for tier 3. */
  tier: 2 | 3 | 4 | null
  needs: readonly string[]
  run(args: Args, call: AppCall): Record<string, unknown>
}
const PER_MINUTE = { 2: 20, 3: 50, 4: 100 } as const

const historyScope = (c: Channel) => ({ channel: 'channels:history', group: 'groups:history', im: 'im:history', mpim: 'mpim:history' })[c.type]
const readScope = (c: Channel) => ({ channel: 'channels:read', group: 'groups:read', im: 'im:read', mpim: 'mpim:read' })[c.type]
/** Slack writes these three in a text as entities: https://docs.slack.dev/messaging/formatting-message-text#escaping */
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// ── Blocks ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What Slack finds wrong with blocks, with the place, or null. https://docs.slack.dev/reference/block-kit/blocks */
export function blocksProblem(blocks: unknown, home = false): string | null {
  if (!Array.isArray(blocks)) return 'must provide an array [json-pointer:/blocks]'
  const most = home ? 100 : 50
  if (blocks.length > most) return `no more than ${most} items allowed [json-pointer:/blocks]`
  const at = (path: string, what: string) => `${what} [json-pointer:/blocks/${path}]`
  const text = (value: unknown, path: string, longest: number, plain: boolean): string | null => {
    if (!isRecord(value)) return at(path, 'missing required field: text')
    if (value.type !== 'plain_text' && (plain || value.type !== 'mrkdwn')) return at(`${path}/type`, plain ? 'must be plain_text' : 'must be one of plain_text, mrkdwn')
    if (typeof value.text !== 'string' || value.text.length < 1) return at(`${path}/text`, 'must be more than 0 characters')
    return value.text.length > longest ? at(`${path}/text`, `must be less than ${longest + 1} characters`) : null
  }
  const element = (value: unknown, path: string): string | null => {
    if (!isRecord(value) || typeof value.type !== 'string') return at(path, 'missing required field: type')
    if (typeof value.action_id === 'string' && value.action_id.length > 255) return at(`${path}/action_id`, 'must be less than 256 characters')
    if (value.type === 'button') {
      if (typeof value.value === 'string' && value.value.length > 2000) return at(`${path}/value`, 'must be less than 2001 characters')
      if (typeof value.url === 'string' && value.url.length > 3000) return at(`${path}/url`, 'must be less than 3001 characters')
      if (value.style !== undefined && value.style !== 'primary' && value.style !== 'danger') return at(`${path}/style`, 'must be one of primary, danger')
      return text(value.text, `${path}/text`, 75, true)
    }
    // https://docs.slack.dev/reference/block-kit/block-elements: checkboxes take ten, a menu takes a hundred
    const most = { static_select: 100, multi_static_select: 100, checkboxes: 10, radio_buttons: 10 }[value.type]
    if (most !== undefined && value.option_groups === undefined) {
      if (!Array.isArray(value.options) || value.options.length < 1 || value.options.length > most) return at(`${path}/options`, `must have 1 to ${most} items`)
      const values = new Set<unknown>()
      for (const [n, option] of value.options.entries()) {
        if (!isRecord(option) || typeof option.value !== 'string' || option.value === '' || option.value.length > 150) return at(`${path}/options/${n}/value`, 'must have 1 to 150 characters')
        if (values.has(option.value)) return at(`${path}/options/${n}/value`, 'must be unique')
        values.add(option.value)
        const wrong = text(option.text, `${path}/options/${n}/text`, 75, value.type.endsWith('select'))
        if (wrong) return wrong
      }
      const first = [value.initial_option, ...(Array.isArray(value.initial_options) ? value.initial_options : [])].filter((one) => one !== undefined)
      if (Array.isArray(value.initial_options) && value.initial_options.length === 0) return at(`${path}/initial_options`, 'must have at least 1 item')
      if (first.some((one) => !(value.options as unknown[]).some((option) => JSON.stringify(option) === JSON.stringify(one)))) return at(path, 'an initial option must exactly match one of the options')
    }
    if (value.type === 'plain_text_input') {
      if (value.max_length !== undefined && (!Number.isInteger(value.max_length) || Number(value.max_length) < 1 || Number(value.max_length) > 3000)) return at(`${path}/max_length`, 'must be 1 to 3000')
      if (value.initial_value !== undefined && (typeof value.initial_value !== 'string' || value.initial_value.length > Number(value.max_length ?? 3000))) return at(`${path}/initial_value`, 'must be a text that is not longer than max_length')
    }
    if (value.type === 'datepicker' && value.initial_date !== undefined && !/^\d{4}-\d\d-\d\d$/.test(String(value.initial_date))) return at(`${path}/initial_date`, 'must be a date such as 2030-12-31')
    if (value.type === 'timepicker' && value.initial_time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value.initial_time))) return at(`${path}/initial_time`, 'must be a time such as 14:30')
    return /^(static_select|multi_static_select|users_select|multi_users_select|conversations_select|channels_select|external_select|overflow|datepicker|timepicker|datetimepicker|checkboxes|radio_buttons|plain_text_input|email_text_input|url_text_input|number_input|rich_text_input|file_input|image|workflow_button|feedback_buttons|icon_button)$/.test(value.type) ? null : at(`${path}/type`, `unsupported type: ${value.type.slice(0, 40)}`)
  }
  let markdown = 0
  const ids = new Set<string>()
  for (const [i, block] of blocks.entries()) {
    if (!isRecord(block) || typeof block.type !== 'string') return at(`${i}`, 'missing required field: type')
    if (block.block_id !== undefined) {
      if (typeof block.block_id !== 'string' || block.block_id.length > 255) return at(`${i}/block_id`, 'must be less than 256 characters')
      if (ids.has(block.block_id)) return at(`${i}/block_id`, `\`block_id\` ${block.block_id} already exists`)
      ids.add(block.block_id)
    }
    let problem: string | null = null
    switch (block.type) {
      case 'section':
        if (block.text === undefined && block.fields === undefined) return at(`${i}`, 'missing required field: text or fields')
        if (block.text !== undefined) problem = text(block.text, `${i}/text`, 3000, false)
        if (block.fields !== undefined) {
          if (!Array.isArray(block.fields) || block.fields.length < 1 || block.fields.length > 10) return at(`${i}/fields`, 'must have 1 to 10 items')
          for (const [n, field] of block.fields.entries()) problem ??= text(field, `${i}/fields/${n}`, 2000, false)
        }
        if (block.accessory !== undefined) problem ??= element(block.accessory, `${i}/accessory`)
        break
      case 'header':
        problem = text(block.text, `${i}/text`, 150, true)
        break
      case 'context':
        if (!Array.isArray(block.elements) || block.elements.length < 1 || block.elements.length > 10) return at(`${i}/elements`, 'must have 1 to 10 items')
        for (const [n, e] of block.elements.entries()) problem ??= isRecord(e) && e.type === 'image' ? element(e, `${i}/elements/${n}`) : text(e, `${i}/elements/${n}`, 3000, false)
        break
      case 'actions': {
        if (!Array.isArray(block.elements) || block.elements.length < 1 || block.elements.length > 25) return at(`${i}/elements`, 'must have 1 to 25 items')
        const actions = new Set<unknown>()
        for (const [n, e] of block.elements.entries()) {
          problem ??= element(e, `${i}/elements/${n}`)
          const id = isRecord(e) ? e.action_id : undefined
          if (id !== undefined && actions.has(id)) return at(`${i}/elements/${n}/action_id`, `\`action_id\` ${String(id)} already exists`)
          actions.add(id)
        }
        break
      }
      case 'markdown':
        if (typeof block.text !== 'string' || block.text === '') return at(`${i}/text`, 'must be more than 0 characters')
        markdown += block.text.length
        // "The cumulative limit for all markdown blocks in a single payload is 12,000 characters."
        if (markdown > 12_000) return at(`${i}/text`, 'must be less than 12001 characters in all markdown blocks')
        break
      case 'data_visualization': {
        // https://docs.slack.dev/reference/block-kit/blocks/data-visualization-block/, read on 1 January 2027
        const named = (value: unknown, most: number): boolean => typeof value === 'string' && value !== '' && value.length <= most
        if (!named(block.title, 50)) return at(`${i}/title`, 'must have 1 to 50 characters')
        if (blocks.filter(other => isRecord(other) && other.type === 'data_visualization').length > 2) return at(`${i}`, 'only 2 data_visualization blocks are allowed in a message')
        const chart = block.chart
        if (!isRecord(chart) || !['pie', 'bar', 'area', 'line'].includes(String(chart.type))) return at(`${i}/chart/type`, 'must be one of pie, bar, area, line')
        if (chart.type === 'pie') {
          const isRight = Array.isArray(chart.segments) && chart.segments.length >= 1 && chart.segments.length <= 12 && chart.segments.every(one => isRecord(one) && named(one.label, 20) && Number(one.value) > 0)
          if (!isRight) return at(`${i}/chart/segments`, 'must have 1 to 12 items with a label and a value over 0')
          break
        }
        const categories = isRecord(chart.axis_config) ? chart.axis_config.categories : undefined
        if (!Array.isArray(categories) || categories.length < 1 || categories.length > 20 || !categories.every(one => named(one, 20)) || new Set(categories).size !== categories.length) return at(`${i}/chart/axis_config/categories`, 'must have 1 to 20 different items of 1 to 20 characters')
        if (!Array.isArray(chart.series) || chart.series.length < 1 || chart.series.length > 12) return at(`${i}/chart/series`, 'must have 1 to 12 items')
        if (new Set(chart.series.map(one => (isRecord(one) ? one.name : undefined))).size !== chart.series.length) return at(`${i}/chart/series`, 'names must be unique')
        for (const [n, one] of chart.series.entries()) {
          if (!isRecord(one) || !named(one.name, 20)) return at(`${i}/chart/series/${n}/name`, 'must have 1 to 20 characters')
          const isRight = Array.isArray(one.data) && one.data.length === categories.length && one.data.every(point => isRecord(point) && categories.includes(point.label) && typeof point.value === 'number') && new Set(one.data.map(point => (point as { label: unknown }).label)).size === categories.length
          if (!isRight) return at(`${i}/chart/series/${n}/data`, 'must have one point for each category')
        }
        break
      }
      case 'image':
        if (typeof block.alt_text !== 'string' || block.alt_text === '' || block.alt_text.length > 2000) return at(`${i}/alt_text`, 'must have 1 to 2000 characters')
        if (block.slack_file === undefined && (typeof block.image_url !== 'string' || block.image_url.length > 3000)) return at(`${i}/image_url`, 'missing required field: image_url')
        break
      case 'table':
        if (!Array.isArray(block.rows) || block.rows.length < 1 || block.rows.length > 100) return at(`${i}/rows`, 'must have 1 to 100 rows')
        for (const [n, row] of block.rows.entries()) {
          if (!Array.isArray(row) || row.length < 1 || row.length > 20) return at(`${i}/rows/${n}`, 'must have 1 to 20 cells')
          const wrong = row.findIndex(cell => !isRecord(cell) || !['raw_text', 'raw_number', 'rich_text'].includes(String(cell.type)))
          if (wrong >= 0) return at(`${i}/rows/${n}/${wrong}/type`, 'must be one of rich_text, raw_text, raw_number')
        }
        if (blocks.some((other, n) => n !== i && isRecord(other) && other.type === 'table')) return at(`${i}`, 'only one table block is allowed in a message')
        break
      case 'input':
        if (block.element === undefined || block.label === undefined) return at(`${i}`, 'missing required field: element or label')
        problem = text(block.label, `${i}/label`, 2000, true) ?? (block.hint === undefined ? null : text(block.hint, `${i}/hint`, 2000, true)) ?? element(block.element, `${i}/element`)
        if (isRecord(block.element) && block.element.type === 'button') problem ??= at(`${i}/element/type`, 'unsupported type: button')
        break
      case 'divider':
      case 'rich_text':
      case 'file':
      case 'video':
      case 'context_actions':
      case 'plan':
      case 'task_card':
        break
      default:
        return at(`${i}/type`, `unsupported type: ${block.type.slice(0, 40)}`)
    }
    if (problem !== null) return problem
  }
  return null
}

export const slackSignature = (secret: string, time: string, body: string): string => `v0=${createHmac('sha256', secret).update(`v0:${time}:${body}`).digest('hex')}`

export function createSlack(around: Around): AppService {
  const { now, at } = around
  const limits = around.limits
  let grants: Grants
  let app: { scopes: string[]; events: string[]; requestUrl: string | null; interactivityUrl: string | null; commandsUrl: string | null; commands: string[]; socketMode: boolean; installed: boolean; name: string; shortcuts: string[]; redirectUrls: string[] | null; /** Tokens end after 12 hours, and are renewed. */ rotates: boolean; /** The company has several workspaces. */ grid: boolean }
  /** Which rights the calls, events and commands of the app have needed. */
  let used: Set<string>
  let more: More[]
  let channels: Map<string, Channel>
  let files: Map<string, SlackFile>
  let uploads: Map<string, string>
  let homes: Map<string, { view: Record<string, unknown>; hash: string }>
  let opened: Array<{ user: string; view: Record<string, unknown> }>
  let answerUrls: Map<string, { channel: Channel; user: string; message: Message | null; until: number; used: number; command: boolean }>
  let triggers: Map<string, { until: number; used: boolean; user: string }>
  let statuses: Map<string, string>
  let problems: string[]
  let outsideEmail: string | null
  let languages: Map<string, string>
  const sockets = new Set<{ send(text: string): void; close(): void; cut(): void }>()
  const tickets = new Set<string>()
  const waiting = new Map<string, (answer: SentAnswer) => void>()
  const doors = new WebSocketServer({ noServer: true })
  let last = 0

  const everybody = (): More[] => [...PEOPLE, ...more].filter(p => !p.outside)
  const partners = (): More[] => [...PEOPLE, ...more].filter(p => p.outside)
  const anybody = (value: unknown): More => more.find(p => p.key === value || p.name === value) ?? personOf(value)
  function reset(): void {
    grants = new Grants(now)
    app = { scopes: [...SLACK_SCOPES], events: [...SLACK_EVENTS], requestUrl: null, interactivityUrl: null, commandsUrl: null, commands: ['/agents'], socketMode: false, installed: true, name: DEV_SLACK_APP.name, shortcuts: [], redirectUrls: null, rotates: true, grid: false }
    used = new Set()
    more = []
    channels = new Map()
    files = new Map()
    uploads = new Map()
    homes = new Map()
    opened = []
    answerUrls = new Map()
    triggers = new Map()
    statuses = new Map()
    problems = []
    outsideEmail = null
    languages = new Map()
    for (const socket of sockets) socket.close()
    sockets.clear()
    tickets.clear()
    for (const done of waiting.values()) done({ status: 0, headers: {}, body: '', problem: 'no_connection' })
    waiting.clear()
    const all = everybody().map(slackUser)
    const open = (name: string, type: Channel['type'], members: string[], more: Partial<Channel> = {}) => channels.set(idOf('C0', name), { id: idOf('C0', name), name, type, members: new Set(members), archived: false, shared: false, messages: [], ...more })
    open('general', 'channel', [...all, BOT.user])
    open('finance', 'channel', [...all.slice(0, 5), BOT.user])
    // The bot is not in these: a public channel that it was not invited to, and a private one that it cannot see
    open('random', 'channel', all)
    open('board', 'group', all.slice(0, 2))
    open('old-project', 'channel', [...all, BOT.user], { archived: true })
    open('with-northwind', 'channel', [...all.slice(0, 5), ...partners().map(slackUser), BOT.user], { shared: true })
  }
  reset()

  // ── Small parts ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** A `ts` that is later than every one before: it is the id of a message in its channel. */
  function stamp(): string {
    last = Math.max(last + 1, now().getTime() * 1000)
    return `${Math.floor(last / 1_000_000)}.${String(last % 1_000_000).padStart(6, '0')}`
  }
  /** Somebody of the workspace, or of the company that shares a channel. */
  const userOf = (id: string): More | undefined => [...PEOPLE, ...more].find(p => slackUser(p) === id)
  function direct(user: string): Channel {
    const id = idOf('D0', me === null ? user : [user, me.user].sort().join(' '))
    const found = channels.get(id) ?? { id, name: '', type: 'im' as const, members: new Set([user, acting()]), archived: false, shared: userOf(user)?.outside === true, messages: [] }
    channels.set(id, found)
    return found
  }
  /** Who acts in this call: the bot, or the person whose token it is. A method runs at once, so no other call comes between. */
  let me: { user: string; scopes: readonly string[] } | null = null
  const acting = () => me?.user ?? BOT.user
  const wrote = () => ({ user: acting(), bot: me === null })
  /** A conversation that the account may know of. One it cannot see does not exist for it. */
  function seen(value: unknown): Channel {
    const found = channels.get(String(value)) ?? [...channels.values()].find(c => c.type === 'channel' && (c.name === value || `#${c.name}` === value))
    if (!found || (found.type !== 'channel' && !found.members.has(acting()))) throw new No('channel_not_found')
    return found
  }
  /** Where the bot writes. A person's id opens the direct messages with them. */
  function toWrite(value: unknown): Channel {
    if (typeof value === 'string' && userOf(value)) return direct(value)
    const channel = seen(value)
    if (channel.archived) throw new No('is_archived')
    if (!channel.members.has(acting()) && !(me === null && channel.type === 'channel' && app.scopes.includes('chat:write.public'))) throw new No('not_in_channel')
    return channel
  }
  const messageIn = (channel: Channel, ts: unknown) => channel.messages.find(m => m.ts === ts && !m.deleted)
  const list = (value: unknown): unknown => {
    if (typeof value !== 'string') return value
    try {
      return JSON.parse(value)
    } catch {
      return Symbol('not JSON')
    }
  }
  /** "Only messages after this Unix timestamp", and before the other one. Both are left out themselves, as long as `inclusive` is not asked for. */
  const rangeOf = (args: Args): [number, number] => {
    const [oldest, latest] = [args.oldest === undefined ? 0 : Number(args.oldest), args.latest === undefined ? Infinity : Number(args.latest)]
    if (Number.isNaN(oldest)) throw new No('invalid_ts_oldest')
    if (Number.isNaN(latest)) throw new No('invalid_ts_latest')
    // "Include messages with oldest or latest timestamps in results": half of the smallest step
    return String(args.inclusive) === 'true' ? [oldest - 5e-7, latest + 5e-7] : [oldest, latest]
  }
  const pageOf = <T>(all: readonly T[], args: Args, usual: number, call: AppCall): { page: T[]; next: string } => {
    const asked = args.limit === undefined ? usual : Number(args.limit)
    if (!Number.isInteger(asked) || asked < 1 || asked > 1000) throw new No('invalid_limit')
    const size = Math.min(asked, call.pageSize ?? Infinity)
    const cursor = args.cursor === undefined || args.cursor === '' ? 'offset:0' : Buffer.from(String(args.cursor), 'base64').toString()
    const from = Number(/^offset:(\d+)$/.exec(cursor)?.[1] ?? NaN)
    if (!Number.isInteger(from) || from > all.length) throw new No('invalid_cursor')
    const more = from + size < all.length
    return { page: all.slice(from, from + size), next: more ? Buffer.from(`offset:${from + size}`).toString('base64') : '' }
  }

  /** What is left of one that was deleted, in each message in which it stood. */
  const fileShown = (file: SlackFile) => (file.deleted ? { id: file.id, mode: 'tombstone' } : {
    id: file.id, created: Math.floor(file.at / 1000), timestamp: Math.floor(file.at / 1000), name: file.name, title: file.name, mimetype: file.type, filetype: /\.([^.]+)$/.exec(file.name)?.[1] ?? 'binary', user: file.by, size: file.size, mode: 'hosted', is_external: false, is_public: false,
    url_private: `${at('files.slack.com')}/files-pri/${TEAM.id}-${file.id}/${encodeURIComponent(file.name)}`, url_private_download: `${at('files.slack.com')}/files-pri/${TEAM.id}-${file.id}/download/${encodeURIComponent(file.name)}`, permalink: `${at('fabrikam.slack.com')}/files/${file.by}/${file.id}`, file_access: 'visible',
  })
  /** Where a file stands, by the numbers of the channels. https://docs.slack.dev/reference/objects/file-object */
  const placesOf = (file: SlackFile) => {
    const all = [...channels.values()].map(c => ({ c, messages: c.messages.filter(m => !m.deleted && m.files.includes(file.id)) })).filter(one => one.messages.length > 0)
    const ids = (type: Channel['type'][]) => all.filter(({ c }) => type.includes(c.type)).map(({ c }) => c.id)
    const shares = (isPublic: boolean) => {
      const some = all.filter(({ c }) => (c.type === 'channel') === isPublic)
      return some.length === 0 ? {} : { [isPublic ? 'public' : 'private']: Object.fromEntries(some.map(({ c, messages }) => [c.id, messages.map(m => ({ reply_users: [], reply_users_count: 0, reply_count: 0, ts: m.ts, ...(m.thread !== null && { thread_ts: m.thread }), channel_name: c.name, team_id: TEAM.id, share_user_id: m.user }))])) }
    }
    return { channels: ids(['channel']), groups: ids(['group', 'mpim']), ims: ids(['im']), shares: { ...shares(true), ...shares(false) } }
  }
  const messageShown = (m: Message, channel: Channel) => {
    const author = userOf(m.user)
    const replies = channel.messages.filter(r => r.thread === m.ts && r.ts !== m.ts && !r.deleted && r.only === null)
    return {
      type: 'message', user: m.user, ts: m.ts, text: m.text, team: author ? teamOf(author).id : TEAM.id, ...(author && channel.shared ? { user_team: teamOf(author).id, source_team: teamOf(author).id } : {}), ...(author?.bot ? { bot_id: idOf('B0', author.email) } : {}), ...(m.bot ? { bot_id: BOT.bot, app_id: DEV_SLACK_APP.appId } : {}), ...(m.blocks ? { blocks: m.blocks } : {}), ...(m.thread ? { thread_ts: m.thread } : replies.length > 0 ? { thread_ts: m.ts } : {}),
      ...(replies.length > 0 ? { reply_count: replies.length, reply_users: [...new Set(replies.map(r => r.user))], latest_reply: replies.at(-1)!.ts } : {}), ...(m.files.length > 0 ? { files: m.files.map(id => fileShown(files.get(id)!)) } : {}), ...(m.edited ? { edited: { user: m.user, ts: m.edited } } : {}),
      // https://docs.slack.dev/reference/events/message/bot_message: it has no `user`
      ...(m.program ? { subtype: 'bot_message', user: undefined, bot_id: idOf('B0', m.program.name), username: m.program.name, ...(m.program.attachments ? { attachments: m.program.attachments } : {}) } : {}),
      ...(m.reactions.length > 0 ? { reactions: m.reactions.map(({ name, users }) => ({ name, users: users.slice(0, MOST_USERS), count: users.length })) } : {}),
    }
  }

  /** "include_all_metadata": without it, nobody hears that there is any. https://docs.slack.dev/messaging/message-metadata */
  const withMetadata = (m: Message, channel: Channel, args: Args) => ({ ...messageShown(m, channel), ...(m.metadata !== null && String(args.include_all_metadata) === 'true' ? { metadata: m.metadata } : {}) })
  function metadataOf(value: unknown): Record<string, unknown> | null {
    if (value === undefined) return null
    const given = list(value)
    if (!isRecord(given)) throw new No('invalid_metadata_format')
    if (typeof given.event_type !== 'string' || !isRecord(given.event_payload)) throw new No('invalid_metadata_schema')
    return given
  }

  // ── What Slack sends ──────────────────────────────────────────────────────────────────────────────────────────────

  /** One message to the app, signed, over HTTP or over a socket that the app opened. */
  function post(kind: string, url: string | null, payload: Record<string, unknown>, form: string | null, type: 'events_api' | 'interactive' | 'slash_commands', again: readonly number[]): Promise<SentAnswer> | null {
    if (app.socketMode) {
      const envelope = crypto.randomUUID()
      const over = async (_body: string, attempt: number, why: string | null): Promise<SentAnswer> => {
        const socket = [...sockets][around.next() % Math.max(1, sockets.size)]
        if (!socket) return { status: 0, headers: {}, body: '', problem: 'no_connection' }
        const answer = new Promise<SentAnswer>((resolve) => {
          const timer = setTimeout(() => {
            waiting.delete(envelope)
            resolve({ status: 0, headers: {}, body: '', problem: 'timeout' })
          }, ANSWER_MS)
          waiting.set(envelope, (value) => {
            clearTimeout(timer)
            waiting.delete(envelope)
            resolve(value)
          })
        })
        socket.send(JSON.stringify({ envelope_id: envelope, type, payload, accepts_response_payload: type !== 'events_api', ...(type === 'events_api' ? { retry_attempt: attempt - 1, retry_reason: why === null ? '' : why } : {}) }))
        return answer
      }
      return around.send({ service: 'slack', kind, url: 'socket', body: JSON.stringify(payload), headers: () => ({}), timeoutMs: ANSWER_MS, again, over })
    }
    if (url === null) return null
    const body = form ?? JSON.stringify(payload)
    const send: Send = {
      service: 'slack', kind, url, body, timeoutMs: ANSWER_MS, again,
      stops: answer => answer.headers['x-slack-no-retry'] === '1',
      headers(signed, attempt, why) {
        const time = String(Math.floor(now().getTime() / 1000) - (signed === 'old' ? 600 : 0))
        return {
          'user-agent': 'Slackbot 1.0 (+https://api.slack.com/robots)', accept: '*/*', 'content-type': form === null ? 'application/json' : 'application/x-www-form-urlencoded',
          'x-slack-request-timestamp': time, 'x-slack-signature': slackSignature(signed === 'wrong' ? 'the secret of somebody else' : DEV_SLACK_APP.signingSecret, time, body),
          ...(attempt > 1 ? { 'x-slack-retry-num': String(attempt - 1), 'x-slack-retry-reason': why ?? 'unknown_error' } : {}),
        }
      },
    }
    return around.send(send)
  }

  /** "The users array … might not always contain all users that have reacted": https://docs.slack.dev/reference/methods/reactions.get. Not documented: how many it has. */
const MOST_USERS = 50
const EVENT_SCOPE: Record<string, string | null> = {
    app_mention: 'app_mentions:read', 'message.im': 'im:history', 'message.channels': 'channels:history', 'message.groups': 'groups:history', app_home_opened: null, app_uninstalled: null, tokens_revoked: null,
    // https://docs.slack.dev/reference/events: a private channel is a "group" there
    ...Object.fromEntries(['member_joined_channel', 'channel_left', 'channel_rename', 'channel_archive', 'channel_unarchive', 'channel_deleted', 'channel_shared', 'channel_unshared'].map(name => [name, 'channels:read'])),
    reaction_added: 'reactions:read',
    ...Object.fromEntries(['group_left', 'group_rename', 'group_archive', 'group_unarchive', 'group_deleted'].map(name => [name, 'groups:read'])),
  }
  /** Sends an event when the app asked for its kind and has the right that it needs. `named`: `message.im` for an event of the type `message`. */
  function event(named: string, inner: Record<string, unknown>, shared = false): Promise<SentAnswer> | null {
    const scope = EVENT_SCOPE[named]
    if (!app.installed || !app.events.includes(named) || (scope && !app.scopes.includes(scope))) return null
    if (scope) used.add(scope)
    const envelope = {
      token: DEV_SLACK_APP.verificationToken, team_id: TEAM.id, ...(app.grid && { enterprise_id: COMPANY.id, context_enterprise_id: COMPANY.id }), context_team_id: TEAM.id, api_app_id: DEV_SLACK_APP.appId, event: inner, type: 'event_callback', event_id: `Ev0${String(around.next()).padStart(8, '0')}`, event_time: Math.floor(now().getTime() / 1000),
      authorizations: [{ enterprise_id: app.grid ? COMPANY.id : null, team_id: TEAM.id, user_id: BOT.user, is_bot: true, is_enterprise_install: false }], is_ext_shared_channel: shared,
    }
    return post(`event_callback/${named}`, app.requestUrl, envelope, null, 'events_api', AGAIN_MS)
  }
  const kindOfMessage = (channel: Channel) => ({ im: 'message.im', channel: 'message.channels', group: 'message.groups', mpim: 'message.mpim' })[channel.type]
  /** What the app itself did in a conversation comes back to it as an event too, with its `bot_id`: an app that answers every message talks to itself. */
  function echo(channel: Channel, inner: Record<string, unknown>): void {
    around.later(() => event(kindOfMessage(channel), { ...inner, channel: channel.id, event_ts: stamp(), channel_type: channel.type }, channel.shared), 0)
  }
  /** `at`: one that was written before, and reaches the app only now. */
  function add(channel: Channel, of: Partial<Message> & Pick<Message, 'user' | 'text'>, at?: Date): Message {
    const ts = at === undefined ? stamp() : `${Math.floor(at.getTime() / 1000)}.${String((at.getTime() % 1000) * 1000 + (around.next() % 1000)).padStart(6, '0')}`
    const message: Message = { ts, changes: 0, before: [], bot: false, blocks: null, thread: null, files: [], edited: null, deleted: false, only: null, streaming: false, metadata: null, reactions: [], program: null, ...of }
    channel.messages.push(message)
    return message
  }
  function trigger(user: string): string {
    const id = `${around.next()}.${around.next()}.made-up-trigger-${crypto.randomUUID()}`
    triggers.set(id, { until: now().getTime() + 3000, used: false, user })
    return id
  }
  function answerUrl(kind: 'actions' | 'commands', channel: Channel, user: string, message: Message | null): string {
    const path = `/${kind}/${TEAM.id}/${around.next()}/${crypto.randomUUID().replaceAll('-', '')}`
    // "up to 5 times within 30 minutes"
    answerUrls.set(path, { channel, user, message, until: now().getTime() + 30 * 60_000, used: 0, command: kind === 'commands' })
    return `${at('hooks.slack.com')}${path}`
  }

  // ── The Web API ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** What a message of the app may be. https://docs.slack.dev/reference/methods/chat.postMessage */
  function content(args: Args, update: boolean): { text: string; blocks: unknown[] | null; cut: boolean } {
    const blocks = list(args.blocks)
    const markdown = args.markdown_text
    if (markdown !== undefined) {
      if (args.text !== undefined || args.blocks !== undefined) throw new No('markdown_text_conflict')
      if (typeof markdown !== 'string' || markdown.length > 12_000) throw new No('msg_too_long')
      if (markdown === '') throw new No('no_text')
      return { text: markdown, blocks: null, cut: false }
    }
    if (args.blocks !== undefined) {
      if (typeof blocks === 'symbol' || !Array.isArray(blocks)) throw new No('invalid_blocks_format')
      const problem = blocksProblem(blocks)
      if (problem !== null) throw new No('invalid_blocks', { errors: [problem], response_metadata: { messages: [`[ERROR] ${problem}`] } })
    }
    const text = args.text === undefined ? '' : String(args.text)
    if (text === '' && !(Array.isArray(blocks) && blocks.length > 0) && args.attachments === undefined) throw new No('no_text')
    // "The text field cannot exceed 4,000 characters": of an update, not of a new message
    if (update && text.length > 4000) throw new No('msg_too_long')
    const cut = text.length > 40_000
    return { text: cut ? text.slice(0, 40_000) : text, blocks: Array.isArray(blocks) ? withIds(blocks) : null, cut }
  }
  const withIds = (blocks: unknown[]) => blocks.map(block => ({ ...(block as Record<string, unknown>), block_id: (block as Record<string, unknown>).block_id ?? idOf('', String(around.next()), 5) }))
  /** "1 message per second to a specific channel", with "bursts over that limit for short periods". Not documented: a burst is 5 here. */
  function pace(channel: Channel): void {
    const wait = limits.take(`slack/post/${channel.id}`, 5, 1)
    if (wait !== null) throw new No('ratelimited', { wait })
  }
  function threadOf(channel: Channel, value: unknown): string | null {
    if (value === undefined || value === null || value === '') return null
    const parent = messageIn(channel, value)
    // Not documented: a thread_ts that names no message still makes a reply that nobody finds, and text that is no ts is refused with this word
    if (typeof value !== 'string' || !/^\d{10}\.\d{6}$/.test(value)) throw new No('invalid_thread_ts')
    return parent?.thread ?? value
  }
  const own = (channel: Channel, ts: unknown) => {
    const message = messageIn(channel, ts)
    if (!message || message.only !== null) throw new No('message_not_found')
    return message
  }
  const stream = (args: Args) => {
    const channel = toWrite(args.channel)
    const message = own(channel, args.ts)
    if (!message.bot) throw new No('message_not_owned_by_app')
    if (!message.streaming) throw new No('message_not_in_streaming_state')
    return { channel, message }
  }
  const piece = (args: Args): string => {
    if (args.markdown_text !== undefined && args.chunks !== undefined) throw new No('cannot_provide_both_markdown_text_and_chunks')
    const chunks = list(args.chunks)
    const text = args.chunks === undefined ? (args.markdown_text ?? '') : Array.isArray(chunks) ? chunks.map(c => (isRecord(c) && c.type === 'markdown_text' ? String(c.text ?? '') : '')).join('') : null
    if (typeof text !== 'string') throw new No('invalid_chunks')
    if (text.length > 12_000) throw new No('msg_too_long')
    return text
  }
  const shown = (person: More) => ({
    id: slackUser(person), team_id: teamOf(person).id, name: person.key, deleted: false, real_name: person.name, tz: 'Europe/Berlin', tz_label: 'Central European Time', tz_offset: 3600, ...(person.outside ? { is_stranger: false } : {}), is_admin: person.key === 'adam', is_owner: person.key === 'olivia', is_bot: person.bot === true, is_app_user: false, is_restricted: person.guest === true, is_ultra_restricted: false, ...(app.grid && !person.outside ? { enterprise_user: { id: slackUser(person), enterprise_id: COMPANY.id, enterprise_name: COMPANY.name, teams: [teamOf(person).id] } } : {}),
    // "users:read.email" is asked for beside "users:read": without it the address is missing, and nothing says so
    profile: { real_name: person.name, display_name: person.key, real_name_normalized: person.name, display_name_normalized: person.key, team: teamOf(person).id, ...(app.scopes.includes('users:read.email') ? { email: person.outside ? (outsideEmail ?? person.email) : person.email } : {}) },
  })
  const channelShown = (c: Channel) => ({ id: c.id, ...(c.type === 'im' ? { user: [...c.members].find(m => m !== BOT.user) } : { name: c.name, name_normalized: c.name }), is_channel: c.type === 'channel', is_group: c.type === 'group', is_im: c.type === 'im', is_mpim: c.type === 'mpim', is_private: c.type !== 'channel', is_archived: c.archived, is_member: c.members.has(BOT.user), created: 1_760_000_000, context_team_id: TEAM.id, is_shared: c.shared, is_ext_shared: c.shared, is_org_shared: false, is_pending_ext_shared: false, ...(c.shared ? { conversation_host_id: TEAM.id, shared_team_ids: [TEAM.id, PARTNER.id], connected_team_ids: [PARTNER.id] } : {}) })

  const METHODS: Record<string, Method> = {
    'auth.test': { json: true, token: 'bot', tier: null, needs: [], run: () => ({ url: 'https://fabrikam.slack.com/', team: TEAM.name, team_id: TEAM.id, ...(app.grid && { enterprise_id: COMPANY.id }), ...(me === null ? { user: 'nexgile_agents', user_id: BOT.user, bot_id: BOT.bot } : { user: userOf(me.user)!.key, user_id: me.user }), is_enterprise_install: false }) },
    'auth.revoke': {
      json: false, token: 'bot', tier: 3, needs: [],
      run(args, call) {
        if (args.test === 'true' || args.test === '1') return { revoked: false }
        const token = tokenOf(call, args)
        if (token === DEV_SLACK_APP.botToken) app.installed = false
        else {
          const ends = grants.look(token)
          grants.end(token)
          // "The app counts as uninstalled only after its final user and bot tokens are revoked"
          if (typeof ends !== 'string' && ends.grant.audience === 'slack') app.installed = false
        }
        return { revoked: true }
      },
    },
    'chat.postMessage': {
      json: true, token: 'bot', scope: 'chat:write', tier: null, needs: ['channel'],
      run(args) {
        const { text, blocks, cut } = content(args, false)
        const channel = toWrite(args.channel)
        const metadata = metadataOf(args.metadata)
        pace(channel)
        const message = add(channel, { ...wrote(), text, blocks, metadata, thread: threadOf(channel, args.thread_ts) })
        echo(channel, messageShown(message, channel))
        return { channel: channel.id, ts: message.ts, message: messageShown(message, channel), ...(cut ? { warning: 'message_truncated', response_metadata: { warnings: ['message_truncated'] } } : {}) }
      },
    },
    'chat.postEphemeral': {
      json: true, token: 'bot', scope: 'chat:write', tier: 4, needs: ['channel', 'user'],
      run(args) {
        const { text, blocks } = content(args, false)
        const channel = toWrite(args.channel)
        if (!channel.members.has(String(args.user))) throw new No('user_not_in_channel')
        return { message_ts: add(channel, { user: BOT.user, bot: true, text, blocks, thread: threadOf(channel, args.thread_ts), only: String(args.user) }).ts }
      },
    },
    'chat.update': {
      json: true, token: 'bot', scope: 'chat:write', tier: 3, needs: ['channel', 'ts'],
      run(args) {
        const { text, blocks } = content(args, true)
        const channel = toWrite(args.channel)
        const message = own(channel, args.ts)
        if (!message.bot) throw new No('cant_update_message')
        if (message.streaming) throw new No('streaming_state_conflict')
        const before = messageShown(message, channel)
        Object.assign(message, { text, blocks: args.blocks === undefined && args.text !== undefined && message.blocks ? message.blocks : blocks, edited: stamp(), changes: message.changes + 1, before: [...message.before, message.blocks ?? []].slice(-5) })
        echo(channel, { type: 'message', subtype: 'message_changed', hidden: true, message: messageShown(message, channel), previous_message: before, ts: stamp() })
        // the time and the thread stand beside the message or nowhere, not in it: https://docs.slack.dev/reference/methods/chat.update
        const inThread = { ts: undefined, thread_ts: undefined, reply_count: undefined, reply_users: undefined, latest_reply: undefined }
        return { channel: channel.id, ts: message.ts, text: message.text, message: { ...messageShown(message, channel), ...inThread } }
      },
    },
    'chat.delete': {
      json: true, token: 'bot', scope: 'chat:write', tier: 3, needs: ['channel', 'ts'],
      run(args) {
        const channel = toWrite(args.channel)
        const message = own(channel, args.ts)
        // "When used with a user token, this method may only delete messages that user themselves can delete in Slack": https://docs.slack.dev/reference/methods/chat.delete
        if (me === null ? !message.bot : message.user !== me.user) throw new No('cant_delete_message')
        message.deleted = true
        return { channel: channel.id, ts: message.ts }
      },
    },
    'chat.getPermalink': {
      json: false, token: 'bot', tier: null, needs: ['channel', 'message_ts'],
      run(args) {
        const channel = seen(args.channel)
        const message = own(channel, args.message_ts)
        return { channel: channel.id, permalink: `${at('fabrikam.slack.com')}/archives/${channel.id}/p${message.ts.replace('.', '')}` }
      },
    },
    'chat.startStream': {
      json: true, token: 'bot', scope: 'chat:write', tier: 2, needs: ['channel'],
      run(args) {
        const channel = toWrite(args.channel)
        // "Omit it to stream a top-level message": that is for channels that are one session, which nobody has here
        if (args.thread_ts === undefined) throw new No('invalid_thread_ts')
        // In a channel Slack has to know for whom the text appears
        if (channel.type !== 'im' && !args.recipient_user_id) throw new No('missing_recipient_user_id')
        if (channel.type !== 'im' && !args.recipient_team_id) throw new No('missing_recipient_team_id')
        const message = add(channel, { user: BOT.user, bot: true, text: piece(args), thread: threadOf(channel, args.thread_ts), streaming: true })
        return { channel: channel.id, ts: message.ts }
      },
    },
    'chat.appendStream': {
      json: true, token: 'bot', scope: 'chat:write', tier: 4, needs: ['channel', 'ts'],
      run(args) {
        const { channel, message } = stream(args)
        const text = piece(args)
        if (text === '') throw new No('markdown_text_or_chunks_required')
        message.text += text
        return { channel: channel.id, ts: message.ts }
      },
    },
    'chat.stopStream': {
      json: true, token: 'bot', scope: 'chat:write', tier: 2, needs: ['channel', 'ts'],
      run(args) {
        const { channel, message } = stream(args)
        const blocks = list(args.blocks)
        const problem = args.blocks === undefined ? null : blocksProblem(blocks)
        if (problem !== null) throw new No('invalid_blocks', { errors: [problem], response_metadata: { messages: [`[ERROR] ${problem}`] } })
        message.text += piece(args)
        message.streaming = false
        if (Array.isArray(blocks)) message.blocks = withIds(blocks)
        echo(channel, messageShown(message, channel))
        return { channel: channel.id, ts: message.ts, message: messageShown(message, channel) }
      },
    },
    'conversations.info': { json: false, token: 'bot', scope: readScope, tier: 3, needs: ['channel'], run: args => ({ channel: channelShown(seen(args.channel)) }) },
    'conversations.list': {
      json: false, token: 'bot', tier: 2, needs: [],
      run(args, call) {
        const types = String(args.types ?? 'public_channel').split(',').map(t => t.trim())
        const typeOf = { public_channel: 'channel', private_channel: 'group', im: 'im', mpim: 'mpim' } as const
        const asked = types.map(t => typeOf[t as keyof typeof typeOf])
        if (asked.includes(undefined as never)) throw new No('invalid_types')
        for (const type of asked) needScope(readScope({ type } as Channel))
        const all = [...channels.values()].filter(c => asked.includes(c.type) && (c.type === 'channel' || c.members.has(BOT.user)) && !(String(args.exclude_archived) === 'true' && c.archived))
        const { page, next } = pageOf(all, args, 100, call)
        return { channels: page.map(channelShown), response_metadata: { next_cursor: next } }
      },
    },
    // https://docs.slack.dev/reference/methods/users.conversations: "List conversations the calling user is a member of"
    'users.conversations': {
      json: false, token: 'bot', tier: 3, needs: [],
      run(args, call) {
        const typeOf: Record<string, Channel['type']> = { public_channel: 'channel', private_channel: 'group', im: 'im', mpim: 'mpim' }
        const asked = String(args.types ?? 'public_channel').split(',').map((t) => {
          const type = typeOf[t.trim()]
          if (type === undefined) throw new No('invalid_types')
          return type
        })
        for (const type of asked) needScope(readScope({ type } as Channel))
        if (args.user !== undefined && args.user !== acting() && !userOf(String(args.user))) throw new No('user_not_found')
        const whose = args.user === undefined ? acting() : String(args.user)
        // "Browse conversations by a specific user ID's membership. Non-public channels are restricted to those where the calling user shares membership"
        const all = [...channels.values()].filter(c => asked.includes(c.type) && c.members.has(whose) && (c.type === 'channel' || c.members.has(acting())) && !(String(args.exclude_archived) === 'true' && c.archived))
        const { page, next } = pageOf(all, args, 100, call)
        // "We omit the `is_member` and `num_members` fields in this method's response"
        return { channels: page.map(c => ({ ...channelShown(c), is_member: undefined })), response_metadata: { next_cursor: next } }
      },
    },
    'conversations.members': {
      json: false, token: 'bot', scope: readScope, tier: 4, needs: ['channel'],
      run(args, call) {
        const { page, next } = pageOf([...seen(args.channel).members], args, 100, call)
        return { members: page, response_metadata: { next_cursor: next } }
      },
    },
    'conversations.open': {
      json: true, token: 'bot', scope: 'im:write', tier: 3, needs: [],
      run(args) {
        if (args.channel !== undefined) return { channel: { id: seen(args.channel).id }, no_op: true, already_open: true }
        const users = String(args.users ?? '').split(',').filter(u => u !== '')
        if (users.length === 0) throw new No('users_list_not_supplied')
        if (users.some(u => !userOf(u))) throw new No('user_not_found')
        // Not played: a group of several people, which asks for mpim:write
        if (users.length > 1) needScope('mpim:write')
        return { channel: { id: direct(users[0]!).id } }
      },
    },
    'conversations.join': {
      json: true, token: 'bot', scope: 'channels:join', tier: 3, needs: ['channel'],
      run(args) {
        const channel = seen(args.channel)
        if (channel.type !== 'channel') throw new No('method_not_supported_for_channel_type')
        if (channel.archived) throw new No('is_archived')
        channel.members.add(BOT.user)
        return { channel: channelShown(channel) }
      },
    },
    'conversations.history': {
      json: true, token: 'bot', scope: historyScope, tier: 3, needs: ['channel'],
      run(args, call) {
        const channel = seen(args.channel)
        if (!channel.members.has(acting())) throw new No('not_in_channel')
        const [oldest, latest] = rangeOf(args)
        const all = channel.messages.filter(m => !m.deleted && m.only === null && (m.thread === null || m.thread === m.ts) && Number(m.ts) > oldest && Number(m.ts) < latest).reverse()
        const { page, next } = pageOf(all, args, 100, call)
        return { messages: page.map(m => withMetadata(m, channel, args)), has_more: next !== '', pin_count: 0, response_metadata: { next_cursor: next } }
      },
    },
    'conversations.replies': {
      json: false, token: 'bot', scope: historyScope, tier: 3, needs: ['channel', 'ts'],
      run(args, call) {
        const channel = seen(args.channel)
        if (!channel.members.has(acting())) throw new No('not_in_channel')
        const parent = messageIn(channel, args.ts)
        if (!parent) throw new No('thread_not_found')
        const [oldest, latest] = rangeOf(args)
        // The message with which the thread begins comes with every page, whatever the times are
        const all = [parent, ...channel.messages.filter(m => m.thread === parent.ts && m !== parent && !m.deleted && m.only === null && Number(m.ts) > oldest && Number(m.ts) < latest)]
        const { page, next } = pageOf(all, args, 1000, call)
        return { messages: page.map(m => withMetadata(m, channel, args)), has_more: next !== '', ...(next === '' ? {} : { response_metadata: { next_cursor: next } }) }
      },
    },
    'users.info': {
      json: false, token: 'bot', scope: 'users:read', tier: 4, needs: ['user'],
      run(args) {
        if (args.user === BOT.user) return { user: { id: BOT.user, team_id: TEAM.id, name: 'nexgile_agents', real_name: DEV_SLACK_APP.name, is_bot: true, deleted: false, profile: { real_name: DEV_SLACK_APP.name, bot_id: BOT.bot, api_app_id: DEV_SLACK_APP.appId } } }
        const person = userOf(String(args.user))
        if (!person) throw new No('user_not_found')
        // "Set this to true to receive the locale for this user"
        return { user: { ...shown(person), ...(String(args.include_locale) === 'true' ? { locale: languages.get(slackUser(person)) ?? 'en-US' } : {}) } }
      },
    },
    'users.list': {
      json: false, token: 'bot', scope: 'users:read', tier: 2, needs: [],
      run(args, call) {
        const { page, next } = pageOf(everybody(), args, 1000, call)
        return { members: page.map(shown), cache_ts: Math.floor(now().getTime() / 1000), response_metadata: { next_cursor: next } }
      },
    },
    'users.lookupByEmail': {
      json: false, token: 'bot', scope: 'users:read.email', tier: 3, needs: ['email'],
      run(args) {
        const person = everybody().find(p => p.email === String(args.email).toLowerCase())
        if (!person) throw new No('users_not_found')
        return { user: shown(person) }
      },
    },
    'assistant.search.context': {
      json: true, token: 'bot', scope: 'search:read.public', tier: 3, needs: ['query'],
      run(args, call) {
        // "All API calls made using a bot token require an action_token". None is given out here
        if (me === null) throw new No('invalid_action_token')
        const types = String(args.channel_types ?? 'public_channel').split(',')
        if (types.includes('private_channel')) needScope('search:read.private')
        const words = String(args.query).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
        const [after, before] = [Number(args.after ?? 0), Number(args.before ?? Infinity)]
        const limit = Number(args.limit ?? 20)
        if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new No('invalid_arguments')
        // Slack searches by the meaning too. Here a message is found by one of its words, and the one with the most of them comes first
        const score = (m: Message) => words.filter(word => m.text.toLowerCase().includes(word)).length
        const all = [...channels.values()].filter(c => (c.type === 'channel' && types.includes('public_channel')) || (c.type === 'group' && types.includes('private_channel') && c.members.has(me!.user)))
          .flatMap(c => c.messages.filter(m => !m.deleted && m.only === null && score(m) > 0 && Number(m.ts) > after && Number(m.ts) < before).map(m => ({ c, m })))
          .sort((a, b) => (args.sort === 'timestamp' ? 0 : score(b.m) - score(a.m)) || Number(b.m.ts) - Number(a.m.ts))
        const { page, next } = pageOf(all, { ...args, limit }, 20, call)
        return {
          results: {
            messages: page.map(({ c, m }) => ({
              author_name: userOf(m.user)?.name ?? DEV_SLACK_APP.name, author_user_id: m.user, team_id: TEAM.id, channel_id: c.id, channel_name: c.name, message_ts: m.ts, content: m.text, is_author_bot: m.bot,
              permalink: `https://${TEAM.domain}.slack.com/archives/${c.id}/p${m.ts.replace('.', '')}`,
            })),
          },
          response_metadata: { next_cursor: next },
        }
      },
    },
    'files.getUploadURLExternal': {
      json: false, token: 'bot', scope: 'files:write', tier: 4, needs: ['length', 'filename'],
      run(args) {
        const size = Number(args.length)
        if (!Number.isInteger(size) || size < 1) throw new No('invalid_arguments', { response_metadata: { messages: ['[ERROR] must be greater than 0 [json-pointer:/length]'] } })
        const file: SlackFile = { id: idOf('F0', String(around.next())), name: String(args.filename), type: 'application/octet-stream', size, bytes: null, by: acting(), shared: false, at: now().getTime() }
        files.set(file.id, file)
        const key = crypto.randomUUID().replaceAll('-', '')
        uploads.set(key, file.id)
        return { upload_url: `${at('files.slack.com')}/upload/v1/${key}`, file_id: file.id }
      },
    },
    'files.completeUploadExternal': {
      json: true, token: 'bot', scope: 'files:write', tier: 4, needs: ['files'],
      run(args) {
        const asked = list(args.files)
        if (!Array.isArray(asked) || asked.length === 0 || asked.some(f => !isRecord(f) || typeof f.id !== 'string')) throw new No('invalid_arguments')
        const found = asked.map((f: { id: string }) => files.get(f.id))
        if (found.some(f => !f || f.shared)) throw new No('file_not_found')
        // Nothing was sent to its address, or not as much as was said
        if (found.some(f => f!.bytes === null)) throw new No('file_update_failed')
        const blocks = args.blocks === undefined ? null : list(args.blocks)
        if (blocks !== null) {
          // "If the initial_comment field is provided, the blocks field is ignored"
          const problem = Array.isArray(blocks) ? blocksProblem(blocks) : 'must provide an array [json-pointer:/blocks]'
          if (problem !== null) throw new No('invalid_blocks', { errors: [problem] })
        }
        const targets = args.channels === undefined ? (args.channel_id === undefined ? [] : [args.channel_id]) : String(args.channels).split(',')
        const to = targets.map(toWrite)
        for (const file of found) file!.shared = true
        for (const channel of to) {
          const message = add(channel, { ...wrote(), text: String(args.initial_comment ?? ''), blocks: Array.isArray(blocks) && args.initial_comment === undefined ? withIds(blocks) : null, files: found.map(f => f!.id), thread: threadOf(channel, args.thread_ts) })
          echo(channel, { ...messageShown(message, channel), subtype: 'file_share' })
        }
        return { files: found.map((f, i) => ({ id: f!.id, title: (asked[i] as { title?: string }).title ?? f!.name })) }
      },
    },
    'files.info': {
      json: false, token: 'bot', scope: 'files:read', tier: 4, needs: ['file'],
      run(args) {
        const file = files.get(String(args.file))
        if (!file || !canSee(file)) throw new No('file_not_found')
        if (file.deleted) throw new No('file_deleted')
        return { file: { ...fileShown(file), ...placesOf(file) }, content: null }
      },
    },
    // https://docs.slack.dev/reference/methods/files.delete
    'files.delete': {
      json: true, token: 'bot', scope: 'files:write', tier: 3, needs: ['file'],
      run(args) {
        const file = files.get(String(args.file))
        if (!file || !canSee(file)) throw new No('file_not_found')
        if (file.deleted) throw new No('file_deleted')
        if (file.by !== acting()) throw new No('cant_delete_file')
        file.deleted = true
        return {}
      },
    },
    'reactions.add': {
      json: true, token: 'bot', scope: 'reactions:write', tier: 3, needs: ['channel', 'name', 'timestamp'],
      run(args) {
        if (!/^[a-z0-9_+'-]+$/.test(String(args.name))) throw new No('invalid_name')
        own(toWrite(args.channel), args.timestamp)
        return {}
      },
    },
    'assistant.threads.setStatus': {
      json: true, token: 'bot', scope: 'chat:write', tier: null, needs: ['channel_id', 'thread_ts', 'status'],
      run(args) {
        const channel = toWrite(args.channel_id)
        statuses.set(`${channel.id}/${String(args.thread_ts)}`, String(args.status))
        return {}
      },
    },
    'views.publish': {
      json: true, token: 'bot', tier: 4, needs: ['user_id', 'view'],
      run(args) {
        if (!everybody().some(p => slackUser(p) === args.user_id)) throw new No('user_not_found')
        const view = viewOf(args.view, 'home')
        const before = homes.get(String(args.user_id))
        if (args.hash !== undefined && args.hash !== before?.hash) throw new No('hash_conflict')
        const hash = `${stamp()}`
        homes.set(String(args.user_id), { view, hash })
        return { view: { id: idOf('V0', String(args.user_id)), team_id: TEAM.id, app_id: DEV_SLACK_APP.appId, bot_id: BOT.bot, hash, ...view } }
      },
    },
    'views.open': {
      json: true, token: 'bot', tier: 4, needs: ['trigger_id', 'view'],
      run(args) {
        const found = triggers.get(String(args.trigger_id))
        if (!found) throw new No('invalid_trigger_id')
        if (found.used) throw new No('exchanged_trigger_id')
        if (found.until < now().getTime()) throw new No('expired_trigger_id')
        const view = viewOf(args.view, 'modal')
        found.used = true
        opened.push({ user: found.user, view })
        return { view: { id: idOf('V0', String(around.next())), team_id: TEAM.id, app_id: DEV_SLACK_APP.appId, bot_id: BOT.bot, hash: stamp(), ...view } }
      },
    },
    'apps.connections.open': {
      json: true, token: 'app', tier: 3, needs: [],
      run() {
        if (!app.socketMode) throw new No('forbidden_team', { response_metadata: { messages: ['socket mode is off for this app'] } })
        const ticket = crypto.randomUUID()
        tickets.add(ticket)
        return { url: `${at('wss-primary.slack.com').replace(/^http/, 'ws')}/link/?ticket=${ticket}&app_id=${DEV_SLACK_APP.appId}` }
      },
    },
    'oauth.v2.user.access': {
      json: false, token: 'none', tier: null, needs: ['code'],
      run(args) {
        if (args.client_id !== DEV_SLACK_APP.clientId) throw new No('invalid_client_id')
        if (args.client_secret !== DEV_SLACK_APP.clientSecret) throw new No('bad_client_secret')
        const grant = grants.redeem(String(args.code), { clientId: DEV_SLACK_APP.clientId, redirectUri: String(args.redirect_uri ?? ''), verifier: args.code_verifier === undefined ? undefined : String(args.code_verifier) })
        if (typeof grant === 'string' || grant.audience !== 'slack-user') throw new No('invalid_code')
        return { ...userAccess(grant), app_id: DEV_SLACK_APP.appId, team: { id: TEAM.id, name: TEAM.name }, enterprise: null, is_enterprise_install: false }
      },
    },
    'oauth.v2.access': {
      json: false, token: 'none', tier: null, needs: [],
      run(args, call) {
        const basic = basicOf(call.headers.authorization)
        const [id, secret] = basic ? [basic.user, basic.password] : [args.client_id, args.client_secret]
        if (id !== DEV_SLACK_APP.clientId) throw new No('invalid_client_id')
        if (secret !== DEV_SLACK_APP.clientSecret) throw new No('bad_client_secret')
        let grant
        if (args.grant_type === 'refresh_token') {
          const old = grants.refresh.get(String(args.refresh_token))
          if (!old || old.replaced || old.grant.ended) throw new No('invalid_refresh_token')
          old.replaced = true
          grant = old.grant
        } else if (args.grant_type === undefined || args.grant_type === 'authorization_code') {
          if (args.code === undefined) throw new No('missing_argument', { arg: 'code' })
          const found = grants.redeem(String(args.code), { clientId: DEV_SLACK_APP.clientId, redirectUri: String(args.redirect_uri ?? ''), verifier: args.code_verifier === undefined ? undefined : String(args.code_verifier) })
          if (typeof found === 'string') throw new No({ unknown: 'invalid_code', used: 'invalid_code', other_client: 'invalid_code', expired: 'code_expired', other_redirect: 'bad_redirect_uri', bad_verifier: 'invalid_code_verifier' }[found])
          grant = found
          app.installed = true
          ended.clear()
          app.scopes = [...grant.scopes]
        } else throw new No('invalid_grant_type')
        if (grant.audience === 'slack-user') throw new No('invalid_code')
        const about = { app_id: DEV_SLACK_APP.appId, authed_user: { id: slackUser(grant.person!) }, scope: grant.scopes.join(','), token_type: 'bot', bot_user_id: BOT.user, team: { id: TEAM.id, name: TEAM.name }, enterprise: app.grid ? { id: COMPANY.id, name: COMPANY.name } : null, is_enterprise_install: false }
        // without token rotation a token has no end, and nothing says that there is one
        if (!app.rotates) return { ...about, access_token: grants.issue(`xoxb-made-up-${crypto.randomUUID()}`, grant, 10 * 365 * 86_400) }
        const token = grants.issue(`xoxe.xoxb-made-up-${crypto.randomUUID()}`, grant, TOKEN_LASTS)
        return { app_id: DEV_SLACK_APP.appId, authed_user: { id: slackUser(grant.person!) }, scope: grant.scopes.join(','), token_type: 'bot', access_token: token, refresh_token: grants.issueRefresh('xoxe-made-up-', grant), expires_in: TOKEN_LASTS, bot_user_id: BOT.user, team: { id: TEAM.id, name: TEAM.name }, enterprise: null, is_enterprise_install: false }
      },
    },
  }

  function viewOf(value: unknown, type: 'home' | 'modal'): Record<string, unknown> {
    const view = list(value)
    if (!isRecord(view) || view.type !== type) throw new No('invalid_arguments', { response_metadata: { messages: [`[ERROR] must be of type ${type} [json-pointer:/view/type]`] } })
    if (JSON.stringify(view).length > 250_000) throw new No('view_too_large')
    const problem = blocksProblem(view.blocks, true)
    if (problem !== null) throw new No('invalid_blocks', { response_metadata: { messages: [`[ERROR] ${problem}`] } })
    return { ...view, blocks: withIds(view.blocks as unknown[]) }
  }
  /** A file is seen by the bot when it was shared where the bot is, or is its own. */
  const canSee = (file: SlackFile) => file.by === acting() || [...channels.values()].some(c => c.members.has(acting()) && c.messages.some(m => m.files.includes(file.id) && !m.deleted))

  function needScope(needed: string): void {
    const scopes = me?.scopes ?? app.scopes
    if (me === null) used.add(needed)
    if (!scopes.includes(needed)) throw new No('missing_scope', { needed, provided: scopes.join(',') })
  }
  const tokenOf = (call: AppCall, args: Args): string | null => bearerOf(call.headers.authorization) ?? (typeof args.token === 'string' && mediaType(call.headers) !== 'application/json' ? args.token : null)
  function signedIn(token: string | null, kind: Kind): void {
    if (token === null) throw new No('not_authed')
    const owner = everybody().find(p => token === DEV_SLACK_APP.userToken(p.key))
    const given = grants.look(token)
    const agreed = typeof given !== 'string' && given.grant.audience === 'slack-user' ? given.grant : null
    if (owner || agreed) {
      if (kind !== 'bot') throw new No('not_allowed_token_type')
      if (ended.has(token)) throw new No('token_expired')
      me = { user: slackUser(owner ?? agreed!.person!), scopes: agreed?.scopes ?? SLACK_USER_SCOPES }
      return
    }
    if (token === DEV_SLACK_APP.appToken || token === DEV_SLACK_APP.botToken) {
      if ((token === DEV_SLACK_APP.appToken) !== (kind === 'app')) throw new No('not_allowed_token_type')
      if (kind === 'bot' && !app.installed) throw new No('token_revoked')
      if (ended.has(token)) throw new No('token_expired')
      return
    }
    const found = grants.look(token)
    if (found === 'expired') throw new No('token_expired')
    if (typeof found === 'string') throw new No('invalid_auth')
    if (kind === 'app') throw new No('not_allowed_token_type')
  }
  const ended = new Set<string>()

  async function api(call: AppCall, name: string): Promise<Answer> {
    const method = METHODS[name]
    const reply = (body: Record<string, unknown>, status = 200, headers: Record<string, string> = {}): Answer => ({ status, headers: { 'x-slack-req-id': crypto.randomUUID().replaceAll('-', ''), 'x-oauth-scopes': app.scopes.join(','), ...headers }, body })
    try {
      if (!method) throw new No('unknown_method', { req_method: name })
      const type = mediaType(call.headers)
      const json = type === 'application/json'
      const args: Args = Object.fromEntries(call.query)
      // "Tokens should be passed as an HTTP Authorization header or alternatively, as a POST parameter"
      delete args.token
      if (call.method === 'POST' && call.body.byteLength > 0) {
        if (json) {
          const body = jsonOf(call.body)
          if (!isRecord(body)) throw new No('invalid_json')
          if (method.json) Object.assign(args, body)
        } else {
          const form = await formOf(call)
          if (!form) throw new No(type === '' ? 'missing_post_type' : 'invalid_post_type')
          Object.assign(args, Object.fromEntries(form))
        }
      } else if (call.method !== 'GET' && call.method !== 'POST') throw new No('invalid_post_type')
      if (method.token !== 'none') signedIn(tokenOf(call, args), method.token)
      if (typeof method.scope === 'string') needScope(method.scope)
      const missing = method.needs.find(n => args[n] === undefined || args[n] === '')
      if (missing !== undefined) throw new No('missing_argument', { arg: missing, ...(json && !method.json ? { warning: 'missing_charset', response_metadata: { messages: [`[ERROR] missing required field: ${missing}`] } } : {}) })
      if (typeof method.scope === 'function') needScope(method.scope(seen(args.channel)))
      if (method.tier !== null) {
        const wait = limits.take(`slack/${name}`, PER_MINUTE[method.tier], PER_MINUTE[method.tier] / 60)
        if (wait !== null) throw new No('ratelimited', { wait })
      }
      return reply({ ok: true, ...method.run(args, call) })
    } catch (error) {
      if (!(error instanceof No)) throw error
      const { wait, ...more } = error.more
      if (error.error === 'ratelimited') return reply({ ok: false, error: 'ratelimited' }, 429, { 'retry-after': String(wait) })
      return reply({ ok: false, error: error.error, ...more })
    } finally {
      me = null
    }
  }

  // ── The other hosts ───────────────────────────────────────────────────────────────────────────────────────────────

  /** Without token rotation, the token of a person has no end. */
  const userAccess = (grant: Grant) => ({ access_token: grants.issue(`xoxp-made-up-${crypto.randomUUID()}`, grant, 10 * 365 * 86_400), token_type: 'Bearer', scope: grant.scopes.join(','), user_id: slackUser(grant.person!) })

  function authorize(call: AppCall, audience: 'slack' | 'slack-user'): Answer {
    const q = call.query
    const redirect = q.get('redirect_uri') ?? ''
    if (q.get('client_id') !== DEV_SLACK_APP.clientId) return html(400, 'Slack', '<h1>Something went wrong when authorizing this app</h1><p>invalid_client_id: the client_id is not one of an app.</p>')
    if (!isLoopback(redirect)) return html(400, 'Slack', '<h1>Something went wrong when authorizing this app</h1><p>bad_redirect_uri: redirect_uri did not match any configured URIs. An address of this machine is taken here.</p>')
    // "must match or be a subdirectory of a Redirect URL configured under App Management"
    if (app.redirectUrls && !app.redirectUrls.some(one => redirect === one || redirect.startsWith(`${one.replace(/\/$/, '')}/`))) return html(400, 'Slack', '<h1>Something went wrong when authorizing this app</h1><p>bad_redirect_uri: redirect_uri did not match any configured URIs.</p>')
    const scopes = (q.get('scope') ?? '').split(/[ ,]/).filter(s => s !== '')
    if (scopes.length === 0) return html(400, 'Slack', '<h1>Something went wrong when authorizing this app</h1><p>no_scopes: the app asks for nothing.</p>')
    if (scopes.some(s => !/^[a-z_]+(\.[a-z_]+)*(:[a-z_]+(\.[a-z_]+)*)?$/.test(s))) return html(400, 'Slack', '<h1>Something went wrong when authorizing this app</h1><p>invalid_scope</p>')
    const as = agreedAs(call)
    const state = q.get('state')
    if (as === null) return agreePage(call, 'Install the app in the made-up Slack', app.name, scopes, everybody())
    if (as === 'denied') return backTo(redirect, { error: 'access_denied', state })
    // "codes expire after 10 minutes"
    return backTo(redirect, { code: grants.code('made-up-slack-code-', grants.grant({ clientId: DEV_SLACK_APP.clientId, person: as, scopes, audience }), { redirectUri: redirect, challenge: q.get('code_challenge'), seconds: 600 }), state })
  }

  async function hosted(call: AppCall): Promise<Answer> {
    const upload = partsOf(call.path, '/upload/v1/{key}')
    if (upload) {
      const file = files.get(uploads.get(upload.key!) ?? '')
      if (!file || call.method !== 'POST') return { status: 404, body: 'Not Found' }
      const form = mediaType(call.headers) === 'multipart/form-data' ? await formOf(call) : null
      const given = form ? [...form.values()].find((v): v is FileIn => typeof v !== 'string') : null
      const bytes = given ? given.bytes : call.body
      // Not documented: what Slack says when the size is another one. The upload is not taken
      if (bytes.byteLength !== file.size) return { status: 400, body: `Bad Request - expected ${file.size} bytes, got ${bytes.byteLength}` }
      Object.assign(file, { bytes: new Uint8Array(bytes), type: given?.type || call.headers['content-type'] || file.type })
      return { status: 200, body: `OK - ${file.size}` }
    }
    const asked = partsOf(call.path, `/files-pri/${TEAM.id}-{file}/{+name}`)
    const file = files.get(asked?.file ?? '')
    if (!asked || call.method !== 'GET') return { status: 404, body: 'Not Found' }
    try {
      signedIn(bearerOf(call.headers.authorization), 'bot')
      needScope('files:read')
      if (!file || file.bytes === null || !canSee(file)) throw new No('file_not_found')
    } catch (error) {
      if (!(error instanceof No)) throw error
      // Without a right to the file Slack sends to its sign-in page: who follows gets 200 and a page in HTML, not the file
      return { status: 302, headers: { location: `${at('fabrikam.slack.com')}/?redir=${encodeURIComponent(call.path)}` } }
    }
    return { status: 200, headers: { 'content-type': file.type, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` }, body: file.bytes }
  }

  /**
   * An incoming webhook: an address that writes into one channel, whoever calls it. https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks
   * Every channel with a name has one here: its last part is the channel's name with `-made-up`.
   */
  const webhookOf = (name: string) => `/services/${TEAM.id}/${BOT.bot}/${name}-made-up`
  function incoming(call: AppCall): Answer {
    const name = /^\/services\/[A-Z0-9]+\/[A-Z0-9]+\/(.+)-made-up$/.exec(call.path)?.[1]
    if (!name || call.path !== webhookOf(name)) return { status: 404, body: 'no_service' }
    if (call.method !== 'POST') return { status: 405, body: 'Method Not Allowed' }
    const channel = [...channels.values()].find((c) => c.name === name)
    if (!channel) return { status: 404, body: 'channel_not_found' }
    if (channel.archived) return { status: 410, body: 'channel_is_archived' }
    const body = jsonOf(call.body)
    if (!isRecord(body)) return { status: 400, body: 'invalid_payload' }
    try {
      const { text, blocks } = content(body, false)
      if (text === '' && blocks === null) return { status: 400, body: 'no_text' }
      add(channel, { user: BOT.user, bot: true, text, blocks })
      return { status: 200, headers: { 'content-type': 'text/html' }, body: 'ok' }
    } catch (error) {
      if (!(error instanceof No)) throw error
      return { status: 400, body: error.error }
    }
  }

  function answered(call: AppCall): Answer {
    if (call.path.startsWith('/services/')) return incoming(call)
    const found = answerUrls.get(call.path)
    if (!found) return { status: 404, body: { ok: false, error: 'invalid_url' } }
    if (call.method !== 'POST') return { status: 405, body: 'Method Not Allowed' }
    if (found.until < now().getTime()) return { status: 404, body: { ok: false, error: 'expired_url' } }
    if (found.used >= 5) return { status: 404, body: { ok: false, error: 'used_url' } }
    const body = jsonOf(call.body)
    if (!isRecord(body)) return { status: 400, body: 'invalid_payload' }
    const flag = (value: unknown) => value === true || value === 'true'
    try {
      if (flag(body.delete_original)) {
        if (found.message) found.message.deleted = true
        found.used++
        return { status: 200, body: { ok: true } }
      }
      const { text, blocks } = content(body, false)
      found.used++
      if (flag(body.replace_original) && found.message && !found.command) Object.assign(found.message, { text, blocks, edited: stamp() })
      else add(found.channel, { user: BOT.user, bot: true, text, blocks, only: body.response_type === 'in_channel' ? null : found.user, thread: typeof body.thread_ts === 'string' ? body.thread_ts : (found.message?.thread ?? null) })
      return { status: 200, body: { ok: true } }
    } catch (error) {
      if (!(error instanceof No)) throw error
      return { status: 400, body: { ok: false, error: error.error } }
    }
  }

  // ── What a person does ────────────────────────────────────────────────────────────────────────────────────────────

  /** `channel`: `finance`, an id, or nothing for the direct messages with the app. */
  function place(input: Input, person: More): Channel {
    if (input.channel === undefined) return direct(slackUser(person))
    const found = [...channels.values()].find(c => c.id === input.channel || (c.name !== '' && (c.name === input.channel || `#${c.name}` === input.channel)))
    if (!found) throw new BadCommand(`there is no channel ${JSON.stringify(String(input.channel).slice(0, 60))}: there is ${[...channels.values()].filter(c => c.name).map(c => c.name).join(', ')}`)
    if (!found.members.has(slackUser(person))) throw new BadCommand(`${person.name} is not in ${found.name || found.id}`)
    return found
  }
  const inSlack = (value: unknown, what: string): More => {
    const person = anybody(value)
    if (person.outside) throw new BadCommand(`${person.name} is not in the workspace: ${what}`)
    return person
  }
  const outcome = (answer: SentAnswer | null) => (answer === null ? { sent: false, why: app.socketMode || app.requestUrl ? 'the app did not ask for this event, or lacks the right for it' : 'no address is entered: POST /_dev/slack/app { "request_url": … }' } : { sent: true, answer: { status: answer.status, problem: answer.problem, body: answer.body.slice(0, 2000) } })

  async function say(input: Input): Promise<unknown> {
    onlyFields(input, 'person', 'channel', 'text', 'thread_ts', 'files', 'mention', 'as_is', 'at')
    const person = anybody(input.person)
    const channel = place(input, person)
    const text = textIn(input, 'text', '')
    const given = filesIn(input)
    if (text === '' && given.length === 0) throw new BadCommand('say something: text or files')
    if (text.length > 40_000) throw new BadCommand('a person cannot send more than 40,000 characters')
    if (channel.archived) throw new BadCommand(`${channel.name} is archived: nobody can write there`)
    const mention = channel.type !== 'im' && input.mention !== false
    const thread = input.thread_ts === undefined ? null : textIn(input, 'thread_ts')
    if (thread !== null && !messageIn(channel, thread)) throw new BadCommand(`there is no message ${thread} in this conversation`)
    const shared = given.map((f) => {
      const file: SlackFile = { id: idOf('F0', String(around.next())), name: f.name, type: f.type, size: f.bytes.byteLength, bytes: f.bytes, by: slackUser(person), shared: true, at: now().getTime() }
      files.set(file.id, file)
      return file.id
    })
    const message = add(channel, { user: slackUser(person), text: `${mention ? `<@${BOT.user}> ` : ''}${input.as_is === true ? text : escaped(text)}`, files: shared, thread: messageIn(channel, thread)?.thread ?? thread }, input.at === undefined ? undefined : new Date(textIn(input, 'at')))
    const inner = { ...messageShown(message, channel), ...(shared.length > 0 ? { subtype: 'file_share' } : { client_msg_id: crypto.randomUUID() }), channel: channel.id, event_ts: message.ts }
    // A mention makes two events when the app asked for both kinds: one `app_mention` and one `message`, with two event ids
    const sent = [mention && channel.members.has(BOT.user) ? event('app_mention', { ...inner, type: 'app_mention', subtype: undefined }, channel.shared) : null, channel.members.has(BOT.user) ? event(kindOfMessage(channel), { ...inner, channel_type: channel.type }, channel.shared) : null].filter(s => s !== null)
    const answers = await Promise.all(sent)
    return { channel: channel.id, ts: message.ts, ...outcome(answers[0] ?? null) }
  }

  const mine = (input: Input): { person: More; channel: Channel; message: Message } => {
    const person = anybody(input.person)
    const channel = place(input, person)
    const message = messageIn(channel, textIn(input, 'ts'))
    if (!message || message.user !== slackUser(person)) throw new BadCommand(`${person.name} has no message ${String(input.ts)} here`)
    return { person, channel, message }
  }
  /** https://docs.slack.dev/reference/events/message/message_changed */
  async function edit(input: Input): Promise<unknown> {
    onlyFields(input, 'person', 'channel', 'ts', 'text', 'mention')
    const { channel, message } = mine(input)
    const names = `<@${BOT.user}> `
    const mention = channel.type !== 'im' && (input.mention === undefined ? message.text.startsWith(names) : input.mention === true)
    const before = messageShown(message, channel)
    Object.assign(message, { text: `${mention ? names : ''}${escaped(textIn(input, 'text'))}`, edited: stamp() })
    const ts = stamp()
    return outcome((await event(kindOfMessage(channel), { type: 'message', subtype: 'message_changed', message: messageShown(message, channel), previous_message: before, channel: channel.id, hidden: true, ts, event_ts: ts, channel_type: channel.type }, channel.shared)) ?? null)
  }
  /** https://docs.slack.dev/reference/events/message/message_deleted */
  async function remove(input: Input): Promise<unknown> {
    onlyFields(input, 'person', 'channel', 'ts')
    const { channel, message } = mine(input)
    const before = messageShown(message, channel)
    message.deleted = true
    const ts = stamp()
    return outcome((await event(kindOfMessage(channel), { type: 'message', subtype: 'message_deleted', previous_message: before, channel: channel.id, hidden: true, deleted_ts: message.ts, ts, event_ts: ts, channel_type: channel.type }, channel.shared)) ?? null)
  }

  /** https://docs.slack.dev/reference/events/reaction_added */
  async function react(input: Input): Promise<unknown> {
    onlyFields(input, 'person', 'channel', 'ts', 'reaction', 'remove')
    const person = anybody(input.person)
    const channel = place(input, person)
    const message = messageIn(channel, textIn(input, 'ts'))
    if (!message) throw new BadCommand(`there is no message ${String(input.ts)} in this conversation`)
    const name = textIn(input, 'reaction', 'eyes').replace(/^:|:$/g, '')
    const user = slackUser(person)
    const has = message.reactions.find((one) => one.name === name)
    if (input.remove === true) {
      message.reactions = message.reactions.flatMap((one) => (one !== has ? [one] : one.users.length > 1 ? [{ ...one, users: one.users.filter((id) => id !== user) }] : []))
      return { sent: false, why: 'the made-up Slack does not tell of a reaction that is taken back' }
    }
    if (has?.users.includes(user)) throw new BadCommand(`${person.name} has already reacted so`)
    if (has) has.users.push(user)
    else message.reactions.push({ name, users: [user] })
    if (!channel.members.has(BOT.user)) return outcome(null)
    return outcome(await event('reaction_added', { type: 'reaction_added', user, reaction: name, ...(message.program ? {} : { item_user: message.user }), item: { type: 'message', channel: channel.id, ts: message.ts }, event_ts: stamp() }, channel.shared))
  }
  /** What another program writes into a channel, such as one that tells of errors: https://docs.slack.dev/reference/events/message/bot_message */
  async function program(input: Input): Promise<unknown> {
    onlyFields(input, 'name', 'channel', 'text', 'blocks', 'attachments', 'thread_ts')
    const channel = [...channels.values()].find(c => c.name !== '' && (c.name === input.channel || c.id === input.channel))
    if (!channel) throw new BadCommand(`there is no channel ${JSON.stringify(String(input.channel).slice(0, 60))}`)
    const name = textIn(input, 'name')
    const listOf = (value: unknown): unknown[] | null => (Array.isArray(value) ? value : null)
    const message = add(channel, { user: '', text: textIn(input, 'text', ''), blocks: listOf(input.blocks), thread: input.thread_ts === undefined ? null : textIn(input, 'thread_ts'), program: { name, attachments: listOf(input.attachments) } })
    const answer = channel.members.has(BOT.user) ? await event(kindOfMessage(channel), { ...messageShown(message, channel), channel: channel.id, event_ts: message.ts, channel_type: channel.type }, channel.shared) : null
    return { channel: channel.id, ts: message.ts, ...outcome(answer) }
  }

  /**
   * What stands in the fields of a message when a button of it is pressed: `state.values` has every one, by its block and its action, also those that
   * nobody has touched. https://docs.slack.dev/reference/interaction-payloads/block_actions-payload
   */
  function valuesOf(blocks: ReadonlyArray<Record<string, unknown>>, typed: Args): Args {
    const values: Record<string, Args> = {}
    const left = new Set(Object.keys(typed))
    for (const { type, block_id: block, element } of blocks) {
      if (type !== 'input' || !isRecord(element) || typeof element.action_id !== 'string') continue
      const { action_id: id, type: kind } = element
      const has = left.delete(id)
      const given = typed[id]
      const options = (element.options ?? []) as Args[]
      const chosen = (one: unknown): Args => options.find(({ value }) => value === one) ?? (() => { throw new BadCommand(`the field ${id} has no choice ${String(one)}`) })()
      const now = kind === 'static_select' || kind === 'radio_buttons' ? { selected_option: has ? (given === null ? null : chosen(given)) : (element.initial_option ?? null) }
        : kind === 'multi_static_select' || kind === 'checkboxes' ? { selected_options: has ? (given as unknown[]).map(chosen) : (element.initial_options ?? []) }
        : kind === 'datepicker' ? { selected_date: has ? given : (element.initial_date ?? null) }
        : kind === 'timepicker' ? { selected_time: has ? given : (element.initial_time ?? null) }
        : { value: has ? given : (element.initial_value ?? null) }
      if (typeof given === 'string' && kind === 'plain_text_input' && given.length > Number(element.max_length ?? 3000)) throw new BadCommand(`the field ${id} takes ${String(element.max_length)} characters`)
      values[String(block)] = { [id]: { type: kind, ...now } }
    }
    if (left.size > 0) throw new BadCommand(`the message has no field ${[...left].join(', ')}`)
    return values
  }

  async function press(input: Input): Promise<unknown> {
    onlyFields(input, 'person', 'channel', 'ts', 'action_id', 'value', 'inputs', 'before')
    const person = anybody(input.person)
    const user = slackUser(person)
    const id = textIn(input, 'action_id')
    const onHome = input.ts === undefined
    const channel = onHome ? null : place(input, person)
    const message = channel ? channel.messages.find(m => m.ts === input.ts && !m.deleted && (m.only === null || m.only === user)) : null
    const view = homes.get(user)
    if (onHome ? !view : !message) throw new BadCommand(onHome ? `${person.name} sees nothing on the Home tab of the app` : 'there is no such message for this person')
    // the newest that has this button: the others are there only for somebody whose screen is behind
    const versions = [(onHome ? (view!.view.blocks as unknown[]) : (message!.blocks ?? [])), ...(input.before === true ? [...message!.before].reverse() : [])] as Array<Array<Record<string, unknown>>>
    const inside = (blocks: Array<Record<string, unknown>>) => blocks.flatMap(b => [...((b.elements as Array<Record<string, unknown>> | undefined) ?? []), b.accessory as Record<string, unknown> | undefined].filter(e => e?.action_id === id && (input.value === undefined || e.value === input.value)).map(e => ({ block: b, element: e! })))[0]
    const blocks = versions.find(one => inside(one)) ?? versions[0]!
    const found = inside(blocks)
    if (!found) throw new BadCommand(`nothing there has the action_id ${id}`)
    const payload = {
      type: 'block_actions', user: { id: user, username: person.key, name: person.key, team_id: teamOf(person).id }, api_app_id: DEV_SLACK_APP.appId, token: DEV_SLACK_APP.verificationToken, trigger_id: trigger(user), team: { id: TEAM.id, domain: TEAM.domain }, enterprise: null, is_enterprise_install: false,
      ...(message && channel
        ? { container: { type: 'message', message_ts: message.ts, channel_id: channel.id, is_ephemeral: message.only !== null, ...(message.thread ? { thread_ts: message.thread } : {}) }, channel: { id: channel.id, name: channel.name || 'directmessage' }, message: messageShown(message, channel), response_url: answerUrl('actions', channel, user, message) }
        : { container: { type: 'view', view_id: idOf('V0', user) }, view: { id: idOf('V0', user), team_id: TEAM.id, hash: view!.hash, ...view!.view } }),
      state: { values: valuesOf(blocks, isRecord(input.inputs) ? input.inputs : {}) }, actions: [{ action_id: id, block_id: found.block.block_id, text: found.element.text, value: found.element.value, type: found.element.type, action_ts: stamp() }],
    }
    const answer = await post('block_actions', app.interactivityUrl, payload, new URLSearchParams({ payload: JSON.stringify(payload) }).toString(), 'interactive', [])
    if (answer && (answer.status < 200 || answer.status > 299)) problems.push(`${person.name} pressed ${id} and saw: "This app responded with Status Code ${answer.status}"`)
    return { ...outcome(answer), ...(answer === null ? { why: 'no address is entered: POST /_dev/slack/app { "interactivity_url": … }' } : {}) }
  }

  async function command(input: Input): Promise<unknown> {
    onlyFields(input, 'person', 'channel', 'command', 'text')
    // "Slash commands are not shared", also not in a channel that is: https://docs.slack.dev/apis/slack-connect
    const person = inSlack(input.person, 'slash commands are not shared')
    const user = slackUser(person)
    const channel = place(input, person)
    const name = textIn(input, 'command')
    if (!app.commands.includes(name) || !app.scopes.includes('commands')) throw new BadCommand(`${name} is not a command of the app: there is ${app.commands.join(', ')}`)
    const payload = {
      token: DEV_SLACK_APP.verificationToken, team_id: TEAM.id, team_domain: TEAM.domain, channel_id: channel.id, channel_name: channel.name || 'directmessage', user_id: user, user_name: person.key, command: name, text: textIn(input, 'text', ''), api_app_id: DEV_SLACK_APP.appId, is_enterprise_install: 'false',
      response_url: answerUrl('commands', channel, user, null), trigger_id: trigger(user),
    }
    used.add('commands')
    const answer = await post(`command${name}`, app.commandsUrl, payload, new URLSearchParams(payload).toString(), 'slash_commands', [])
    if (answer && (answer.status < 200 || answer.status > 299)) problems.push(`${person.name} wrote ${name} and saw: "${name} failed with the error ${answer.problem === 'timeout' ? 'operation_timeout' : 'dispatch_failed'}"`)
    else if (answer && answer.body.trim() !== '') {
      const body = (jsonOf(Buffer.from(answer.body)) ?? { text: answer.body }) as Args
      try {
        const { text, blocks } = content(isRecord(body) ? body : { text: answer.body }, false)
        add(channel, { user: BOT.user, bot: true, text, blocks, only: body.response_type === 'in_channel' ? null : user })
      } catch (error) {
        problems.push(`the answer to ${name} cannot be shown: ${error instanceof No ? error.error : String(error)}`)
      }
    }
    return { ...outcome(answer), ...(answer === null ? { why: 'no address is entered: POST /_dev/slack/app { "commands_url": … }' } : {}) }
  }

  /** The menu of a message. https://docs.slack.dev/reference/interaction-payloads/shortcuts-interaction-payload */
  async function shortcut(input: Input): Promise<unknown> {
    onlyFields(input, 'person', 'channel', 'ts', 'callback_id')
    const person = inSlack(input.person, 'shortcuts are not shared')
    const user = slackUser(person)
    const channel = place(input, person)
    const id = textIn(input, 'callback_id')
    const message = channel.messages.find(m => m.ts === input.ts && !m.deleted)
    if (!app.shortcuts.includes(id) || !app.scopes.includes('commands')) throw new BadCommand(`${id} is not in the menu of a message: there is ${app.shortcuts.join(', ') || 'nothing'}`)
    // "They appear in the context menus of non-ephemeral messages"
    if (!message || message.only !== null) throw new BadCommand('there is no such message for this person')
    used.add('commands')
    const payload = {
      type: 'message_action', token: DEV_SLACK_APP.verificationToken, action_ts: stamp(), team: { id: TEAM.id, domain: TEAM.domain }, user: { id: user, username: person.key, team_id: teamOf(person).id, name: person.key }, channel: { id: channel.id, name: channel.name || 'directmessage' },
      is_enterprise_install: false, enterprise: null, callback_id: id, trigger_id: trigger(user), response_url: answerUrl('actions', channel, user, message), message_ts: message.ts, message: messageShown(message, channel), api_app_id: DEV_SLACK_APP.appId,
    }
    const answer = await post('message_action', app.interactivityUrl, payload, new URLSearchParams({ payload: JSON.stringify(payload) }).toString(), 'interactive', [])
    if (answer && (answer.status < 200 || answer.status > 299)) problems.push(`${person.name} chose ${id} and saw an error of the app (${answer.problem ?? answer.status})`)
    return outcome(answer)
  }

  /** A channel changes. A private one is a "group" in the names of the events: https://docs.slack.dev/reference/events */
  const ofRoom = (channel: Channel, what: string) => `${channel.type === 'group' ? 'group' : 'channel'}_${what}`
  const roomIn = (input: Input): Channel => {
    const found = [...channels.values()].find(c => c.id === input.channel || (c.name !== '' && c.name === input.channel))
    if (!found) throw new BadCommand('there is no such channel')
    return found
  }
  async function roomEvent(channel: Channel, name: string, more: Record<string, unknown>): Promise<unknown> {
    if (!channel.members.has(BOT.user) && !/_left$/.test(name)) return outcome(null)
    return outcome((await event(name, { type: name, channel: channel.id, event_ts: stamp(), ...more }, channel.shared)) ?? null)
  }

  /** The app is taken out of the workspace: "you should also receive tokens_revoked events", in no certain order. */
  async function uninstall(): Promise<unknown> {
    const sent = [event('tokens_revoked', { type: 'tokens_revoked', tokens: { oauth: [], bot: [BOT.user] }, event_ts: stamp() }), event('app_uninstalled', { type: 'app_uninstalled', event_ts: stamp() })]
    app.installed = false
    for (const channel of channels.values()) channel.members.delete(BOT.user)
    grants.endAll()
    const answers = await Promise.all(sent.filter(one => one !== null))
    return outcome(answers[0] ?? null)
  }

  /** Makes the app anew from a file, as the page does. Its address for events is asked for the challenge, and the page says when it does not answer. */
  async function fromFile(file: unknown): Promise<{ problem: string } | { verified: boolean }> {
    const made = appOfFile(file, EVENT_SCOPE)
    if (typeof made === 'string') return { problem: made }
    const { requestUrl, botName: _, ...rest } = made
    app = { ...app, ...rest, requestUrl: null, installed: false }
    if (requestUrl === null) return { verified: true }
    try {
      await settings({ request_url: requestUrl })
      return { verified: true }
    } catch {
      return { verified: false }
    }
  }

  const APP_PAGE = `/apps/${DEV_SLACK_APP.appId}`
  async function appPages(call: AppCall): Promise<Answer> {
    const escape = (text: string) => escaped(text).replaceAll('"', '&quot;')
    const row = (label: string, value: string) => `<p><label>${label}<br><input readonly size="60" aria-label="${label}" value="${escape(value)}"></label></p>`
    const to = (path: string) => ({ status: 303, headers: { location: `${at('api.slack.com')}${path}` } })
    const form = call.method === 'POST' ? await formOf(call) : null
    if (call.path === '/apps' && call.method === 'GET') {
      const file = call.query.get('manifest_json') ?? ''
      return html(200, 'Create an app from a manifest', `<h1>Create an app from a manifest</h1><p>This is a made-up Slack. The file asks for these things:</p><form method="post" action="${at('api.slack.com')}/apps"><textarea name="manifest_json" aria-label="Manifest" rows="16" cols="70">${escape(file)}</textarea><p><button>Create</button></p></form>`)
    }
    if (call.path === '/apps' && form) {
      const made = await fromFile(jsonOf(Buffer.from(String(form.get('manifest_json') ?? ''))))
      return 'problem' in made ? html(400, 'Create an app from a manifest', `<h1>The manifest is not right</h1><pre>${escape(made.problem)}</pre>`) : to(`${APP_PAGE}${made.verified ? '' : '?not_verified=1'}`)
    }
    if ((call.path === APP_PAGE || call.path === `${APP_PAGE}/oauth`) && call.method === 'GET')
      return html(200, `${app.name}: Basic information`, `<h1>${escape(app.name)}</h1>${call.query.has('not_verified') ? "<p>Your request URL didn't answer the challenge, so no event is sent there.</p>" : ''}<h2>App credentials</h2>${row('Client ID', DEV_SLACK_APP.clientId)}${row('Client Secret', DEV_SLACK_APP.clientSecret)}${row('Signing Secret', DEV_SLACK_APP.signingSecret)}<h2>Install the app</h2><form method="post" action="${at('api.slack.com')}${APP_PAGE}/install"><button>Install to ${TEAM.name}</button></form>${app.installed ? `${row('Bot User OAuth Token', DEV_SLACK_APP.botToken)}${row('App-Level Token', DEV_SLACK_APP.appToken)}` : ''}`)
    if (call.path === `${APP_PAGE}/install` && call.method === 'POST') {
      app.installed = true
      return to(APP_PAGE)
    }
    return { status: 404, body: 'Not Found' }
  }

  /** What the app's page in Slack holds. An address for events has to answer the challenge first. */
  async function settings(input: Input): Promise<unknown> {
    onlyFields(input, 'request_url', 'interactivity_url', 'commands_url', 'commands', 'scopes', 'events', 'socket_mode')
    for (const field of ['scopes', 'events', 'commands'] as const) {
      if (input[field] === undefined) continue
      const value = input[field]
      if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) throw new BadCommand(`${field} is a list of texts`)
      if (field === 'events' && value.some(v => !(v in EVENT_SCOPE))) throw new BadCommand(`events are ${Object.keys(EVENT_SCOPE).join(', ')}`)
      app[field] = value as string[]
    }
    if (input.socket_mode !== undefined) {
      app.socketMode = input.socket_mode === true
      if (!app.socketMode)
        for (const socket of sockets) {
          socket.send(JSON.stringify({ type: 'disconnect', reason: 'link_disabled', debug_info: { host: 'made-up' } }))
          socket.close()
        }
    }
    if (input.interactivity_url !== undefined) app.interactivityUrl = input.interactivity_url === null ? null : appAddress(input.interactivity_url, 'interactivity_url')
    if (input.commands_url !== undefined) app.commandsUrl = input.commands_url === null ? null : appAddress(input.commands_url, 'commands_url')
    if (input.request_url === null) app.requestUrl = null
    else if (input.request_url !== undefined) {
      const url = appAddress(input.request_url, 'request_url')
      const challenge = crypto.randomUUID().replaceAll('-', '')
      const socketMode = app.socketMode
      app.socketMode = false
      const answer = await post('url_verification', url, { token: DEV_SLACK_APP.verificationToken, challenge, type: 'url_verification' }, null, 'events_api', [])
      app.socketMode = socketMode
      const body = answer?.body.trim() ?? ''
      const given = body === challenge || (jsonOf(Buffer.from(body)) as { challenge?: unknown } | undefined)?.challenge === challenge
      if (answer?.status !== 200 || !given) throw new BadCommand(`Your URL didn't respond with the value of the challenge parameter (it answered ${answer?.problem ?? answer?.status}). The address was not taken.`)
      app.requestUrl = url
    }
    return { app: { ...app } }
  }

  const service: AppService = {
    name: 'slack',
    label: 'Slack: an app with a bot in the workspace Fabrikam',
    hosts: ['slack.com', 'api.slack.com', 'files.slack.com', 'hooks.slack.com', 'fabrikam.slack.com', 'wss-primary.slack.com'],
    handle(call) {
      if (call.host === 'files.slack.com') return hosted(call)
      if (call.host === 'api.slack.com') return appPages(call)
      if (call.host === 'hooks.slack.com') return answered(call)
      if (call.host === 'fabrikam.slack.com') return html(200, 'Sign in | Slack', '<h1>Sign in to Fabrikam</h1><p>This is the sign-in page of the made-up workspace. A program that wanted a file got here because it had no right to it.</p>')
      if (call.host === 'wss-primary.slack.com') return { status: 426, headers: { upgrade: 'websocket' }, body: 'Upgrade Required' }
      if (call.path === '/oauth/v2/authorize' && call.method === 'GET') return authorize(call, 'slack')
      if (call.path === '/oauth/v2_user/authorize' && call.method === 'GET') return authorize(call, 'slack-user')
      const name = /^\/api\/([A-Za-z.0-9]+)$/.exec(call.path)?.[1]
      return name ? api(call, name) : { status: 404, body: 'Not Found' }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return { status: 429, headers: { 'retry-after': String(retryAfter) }, body: { ok: false, error: 'ratelimited' } }
      if (kind === 'error_500') return { status: 500, body: { ok: false, error: 'fatal_error' } }
      const token = bearerOf(call.headers.authorization)
      if (token === DEV_SLACK_APP.botToken || token === DEV_SLACK_APP.appToken || everybody().some(p => token === DEV_SLACK_APP.userToken(p.key))) ended.add(token!)
      else grants.end(token)
      return { status: 200, body: { ok: false, error: token === null ? 'not_authed' : 'token_expired' } }
    },
    upgrade(request, socket, head, path, query) {
      const ticket = query.get('ticket') ?? ''
      // A ticket opens one socket, once; "up to 10 open WebSocket connections at the same time"
      if (path !== '/link/' || !tickets.delete(ticket) || sockets.size >= 10) return false
      doors.handleUpgrade(request, socket, head, (ws) => {
        const mine = { send: (text: string) => ws.send(text), close: () => ws.close(), cut: () => ws.terminate() }
        sockets.add(mine)
        ws.on('message', (data: { toString(): string }) => {
          const body = jsonOf(Buffer.from(data.toString()))
          if (isRecord(body) && typeof body.envelope_id === 'string') waiting.get(body.envelope_id)?.({ status: 200, headers: {}, body: body.payload === undefined ? '' : JSON.stringify(body.payload), problem: null })
        })
        ws.on('close', () => sockets.delete(mine))
        mine.send(JSON.stringify({ type: 'hello', num_connections: sockets.size, debug_info: { host: 'made-up', started: now().toISOString(), build_number: 1, approximate_connection_time: 3600 }, connection_info: { app_id: DEV_SLACK_APP.appId } }))
      })
      return true
    },
    state: () => ({
      app: { ...app }, sockets: sockets.size,
      channels: [...channels.values()].map(c => ({ id: c.id, name: c.name, type: c.type, members: [...c.members], archived: c.archived, shared: c.shared, messages: c.messages.map(({ before: _, ...m }) => ({ ...m, files: m.files.map(id => files.get(id)!.name) })) })),
      files: [...files.values()].map(f => ({ id: f.id, name: f.name, type: f.type, size: f.size, by: f.by, shared: f.shared, ...(f.deleted && { deleted: true }), ...(f.bytes && f.bytes.byteLength <= 4096 ? { text: Buffer.from(f.bytes).toString('utf8') } : {}) })),
      homes: Object.fromEntries([...homes].map(([user, home]) => [user, home.view])), opened, statuses: Object.fromEntries(statuses), problems, rights_used: [...used].sort(),
    }),
    signIns: () => ({ app: DEV_SLACK_APP, workspace: TEAM, other_workspace: PARTNER, bot_user: BOT, scopes: app.scopes, events: app.events, api: at('slack.com') + '/api/', authorize: `${at('slack.com')}/oauth/v2/authorize`, people: Object.fromEntries(PEOPLE.map(p => [p.key, slackUser(p)])), channels: Object.fromEntries([...channels.values()].filter(c => c.name).map(c => [c.name, c.id])), webhooks: Object.fromEntries([...channels.values()].filter(c => c.name).map(c => [c.name, `https://hooks.slack.com${webhookOf(c.name)}`])) }),
    guide: {
      follows: ['https://docs.slack.dev/apis/events-api/', 'https://docs.slack.dev/apis/slack-connect', 'https://docs.slack.dev/authentication/verifying-requests-from-slack', 'https://docs.slack.dev/apis/web-api/rate-limits', `${API}/chat.postMessage`, `${API}/chat.update`, `${API}/chat.startStream`, `${API}/conversations.replies`, `${API}/files.getUploadURLExternal`, `${API}/files.completeUploadExternal`, `${API}/views.publish`, `${API}/oauth.v2.access`, `${API}/oauth.v2.user.access`, `${API}/assistant.search.context`, 'https://docs.slack.dev/messaging/message-metadata', 'https://docs.slack.dev/authentication/using-token-rotation', 'https://docs.slack.dev/interactivity/handling-user-interaction', 'https://docs.slack.dev/interactivity/implementing-slash-commands', 'https://docs.slack.dev/apis/events-api/using-socket-mode', 'https://docs.slack.dev/reference/block-kit/blocks'],
      read: '2026-12-28',
      notPlayed: ['groups of several people (mpim)', 'of Enterprise Grid, an installation in the whole company', 'of Slack Connect, the invitations', 'the search by meaning: a message is found by one of its words', 'blocks of the types file, video, plan and task_card are taken as they are', 'the drawing of a message: what a person sees is not checked', 'more than one app', 'events that Slack holds back for an hour after three failed attempts (Delayed Events)'],
      refusals: [
        { what: 'A scope that the app does not have', answer: 'missing_scope, with needed and provided', document: `${API}/chat.postMessage` },
        { what: 'A channel that the bot was not invited to, or that is archived', answer: 'not_in_channel, is_archived', document: `${API}/chat.postMessage` },
        { what: 'A slash command of somebody from the company that shares a channel', answer: 'not sent: only the workspace of the app has it', document: 'https://docs.slack.dev/apis/slack-connect' },
        { what: 'The search with the token of the bot', answer: 'invalid_action_token', document: `${API}/assistant.search.context` },
        { what: 'A private channel without the bot', answer: 'channel_not_found, as if it did not exist', document: `${API}/conversations.info` },
        { what: 'An update with more than 4,000 characters, although a new message may have 40,000', answer: 'msg_too_long', document: `${API}/chat.update` },
        { what: 'A new message with more than 40,000 characters', answer: 'taken and cut, with the warning message_truncated', document: `${API}/chat.postMessage` },
        { what: 'More than 50 blocks, a section with more than 3,000 characters, a button with more than 75', answer: 'invalid_blocks, with the place', document: 'https://docs.slack.dev/reference/block-kit/blocks/section-block' },
        { what: 'More than one message a second in a channel, or more calls a minute than the tier of the method', answer: '429 ratelimited with Retry-After', document: 'https://docs.slack.dev/apis/web-api/rate-limits' },
        { what: 'Arguments in JSON for a method that takes only a form', answer: 'missing_argument', document: `${API}/files.getUploadURLExternal` },
        { what: 'A token that ran out after 12 hours, or a refresh token that was used', answer: 'token_expired, invalid_refresh_token', document: 'https://docs.slack.dev/authentication/using-token-rotation' },
        { what: 'A file without a right to it', answer: '302 to the sign-in page, which answers 200 with HTML', document: 'https://docs.slack.dev/reference/objects/file-object' },
        { what: 'An address for events that does not give the challenge back', answer: 'the address is not taken', document: 'https://docs.slack.dev/reference/events/url_verification' },
        { what: 'A file of an app with a longer name, an unknown right, or an event without its right', answer: 'no app is made, and the page names the field', document: 'https://docs.slack.dev/reference/app-manifest' },
        { what: 'An installation that leads back to another address than the ones of the app', answer: 'bad_redirect_uri', document: 'https://docs.slack.dev/authentication/installing-with-oauth' },
        { what: 'An incoming webhook that nobody made, or of an archived channel', answer: '404 no_service, 410 channel_is_archived, as plain text', document: 'https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks' },
        { what: 'A trigger_id after 3 seconds or a second time; a response_url after 30 minutes or a sixth time', answer: 'expired_trigger_id, exchanged_trigger_id; expired_url, used_url', document: 'https://docs.slack.dev/interactivity/handling-user-interaction' },
      ],
    },
    commands: {
      app: { takes: '{ request_url?, interactivity_url?, commands_url?, commands?, scopes?, events?, socket_mode? } is the page of the app in Slack. request_url has to answer the challenge', run: settings },
      say: { takes: '{ person, text, channel?, thread_ts?, files?, mention? } a person writes to the app: directly, or in a channel with a mention (mention: false leaves it out). otto is from another company, which shares the channel with-northwind', run: say },
      press: { takes: '{ person, action_id, channel?, ts?, value?, inputs? } a person presses a button of a message, or of the Home tab when ts is left out. inputs: what stands in the fields, by action_id. before: true presses one that the message had until it was changed, as somebody does whose screen is behind', run: press },
      command: { takes: '{ person, command, text?, channel? } a person writes a slash command', run: command },
      edit: { takes: '{ person, ts, text, channel? } a person changes a message of their own', run: edit },
      remove: { takes: '{ person, ts, channel? } a person deletes a message of their own', run: remove },
      react: { takes: '{ person, ts, reaction, channel?, remove? } a person puts an emoji on a message, such as "bug"', run: react },
      program: { takes: '{ name, channel, text?, blocks?, attachments?, thread_ts? } another program writes into a channel, such as one that tells of errors', run: program },
      language: {
        takes: '{ person, locale } the language in which a person uses Slack, such as de-DE',
        run(input) {
          onlyFields(input, 'person', 'locale')
          languages.set(slackUser(anybody(input.person)), textIn(input, 'locale'))
        },
      },
      open_home: {
        takes: '{ person } a person opens the Home tab of the app',
        async run(input) {
          onlyFields(input, 'person')
          const user = slackUser(inSlack(input.person, 'the app has no Home tab there'))
          const home = homes.get(user)
          return outcome((await event('app_home_opened', { type: 'app_home_opened', user, channel: direct(user).id, event_ts: stamp(), tab: 'home', ...(home ? { view: { id: idOf('V0', user), team_id: TEAM.id, hash: home.hash, ...home.view } } : {}) })) ?? null)
        },
      },
      invite: {
        takes: '{ person, channel } a person invites the app into a channel; { remove: true } takes it out',
        async run(input) {
          onlyFields(input, 'person', 'channel', 'remove')
          const person = inSlack(input.person, 'only its members invite an app of it')
          const channel = place(input, person)
          if (input.remove === true) channel.members.delete(BOT.user)
          else channel.members.add(BOT.user)
          if (input.remove === true) return roomEvent(channel, ofRoom(channel, 'left'), { actor_id: slackUser(person) })
          return outcome(await event('member_joined_channel', { type: 'member_joined_channel', user: BOT.user, channel: channel.id, channel_type: channel.type === 'group' ? 'G' : 'C', team: TEAM.id, inviter: slackUser(person), event_ts: stamp() }, channel.shared))
        },
      },
      person: {
        takes: '{ key, name, guest?, bot?, elsewhere?, outside? } somebody more is in the workspace: a guest, a program of somebody else, somebody of another workspace of the same company, or of another company',
        run(input) {
          onlyFields(input, 'key', 'name', 'guest', 'bot', 'elsewhere', 'outside')
          const key = textIn(input, 'key')
          if ([...PEOPLE, ...more].some(p => p.key === key)) throw new BadCommand(`${key} is there already`)
          const person: More = { key, name: textIn(input, 'name'), email: `${key.toLowerCase()}@${input.outside === true ? 'northwind' : 'acme'}.test`, outside: input.outside === true, guest: input.guest === true, bot: input.bot === true, elsewhere: input.elsewhere === true }
          more.push(person)
          return { id: slackUser(person) }
        },
      },
      channel: {
        takes: '{ name, private?, shared?, people? } a new channel, in which everybody of the workspace is, or the people that are named by their keys. The app is not in it until somebody invites it',
        run(input) {
          onlyFields(input, 'name', 'private', 'shared', 'people')
          const name = textIn(input, 'name')
          if ([...channels.values()].some(c => c.name === name)) throw new BadCommand(`${name} is there already`)
          const people = input.people === undefined ? [...everybody(), ...(input.shared === true ? partners() : [])] : (input.people as unknown[]).map(anybody)
          const channel: Channel = { id: idOf('C0', name), name, type: input.private === true ? 'group' : 'channel', members: new Set(people.map(slackUser)), archived: false, shared: input.shared === true, messages: [] }
          channels.set(channel.id, channel)
          return { id: channel.id }
        },
      },
      join: {
        takes: '{ person, channel, leave? } a person goes into a channel, or leaves it',
        run(input) {
          onlyFields(input, 'person', 'channel', 'leave')
          const user = slackUser(anybody(input.person))
          if (input.leave === true) roomIn(input).members.delete(user)
          else roomIn(input).members.add(user)
        },
      },
      rename: {
        takes: '{ channel, name } a channel gets another name',
        run(input) {
          onlyFields(input, 'channel', 'name')
          const channel = roomIn(input)
          channel.name = textIn(input, 'name')
          return roomEvent(channel, ofRoom(channel, 'rename'), { channel: { id: channel.id, name: channel.name, created: 1_760_000_000 } })
        },
      },
      archive: {
        takes: '{ channel, undo? } a channel is put away, or comes back',
        run(input) {
          onlyFields(input, 'channel', 'undo')
          const channel = roomIn(input)
          channel.archived = input.undo !== true
          return roomEvent(channel, ofRoom(channel, channel.archived ? 'archive' : 'unarchive'), { user: slackUser(everybody()[1]!) })
        },
      },
      open: {
        takes: '{ channel, undo? } a private channel becomes a public one, or private again. No event tells it: the next answer about the channel does',
        run(input) {
          onlyFields(input, 'channel', 'undo')
          roomIn(input).type = input.undo === true ? 'group' : 'channel'
        },
      },
      share: {
        takes: '{ channel, undo? } a channel is shared with another company, or no longer',
        run(input) {
          onlyFields(input, 'channel', 'undo')
          const channel = roomIn(input)
          channel.shared = input.undo !== true
          return channel.shared ? roomEvent(channel, 'channel_shared', { connected_team_id: PARTNER.id }) : roomEvent(channel, 'channel_unshared', { previously_connected_team_id: PARTNER.id, is_ext_shared: false })
        },
      },
      shortcut: { takes: '{ person, ts, callback_id, channel? } a person chooses an entry of the app in the menu of a message', run: shortcut },
      uninstall: { takes: 'nothing: an administrator of the workspace takes the app out of it', run: uninstall },
      grid: {
        takes: '{ on } the company has two workspaces (Enterprise Grid), or one',
        run(input) {
          onlyFields(input, 'on')
          app.grid = input.on === true
        },
      },
      file: {
        takes: '{ manifest } the page on which an app is made from a file',
        async run(input) {
          onlyFields(input, 'manifest')
          const made = await fromFile(input.manifest)
          if ('problem' in made) throw new BadCommand(made.problem)
          return made
        },
      },
      expire_tokens: { takes: 'nothing: every token that a sign-in with OAuth gave ends now', run: () => ({ ended: grants.endAll() }) },
      outside_email: {
        takes: '{ email } the address that the other company enters for Otto Outside, also one of ours: nobody here checks it',
        run(input) {
          onlyFields(input, 'email')
          outsideEmail = textIn(input, 'email')
        },
      },
      refresh_sockets: {
        takes: '{ cut?, warn_ms? } Slack asks the app to open its sockets anew, as it does every few hours, with a warning so many milliseconds before when warn_ms is there; with cut: true the sockets break without a word',
        run(input) {
          onlyFields(input, 'cut', 'warn_ms')
          const count = sockets.size
          // "You may receive a warning about 10 seconds before the disconnect"
          if (input.warn_ms !== undefined) {
            const all = [...sockets]
            const say = (reason: string) => all.forEach((socket) => socket.send(JSON.stringify({ type: 'disconnect', reason, debug_info: { host: 'made-up' } })))
            say('warning')
            setTimeout(() => {
              say('refresh_requested')
              for (const socket of all) socket.close()
            }, Number(input.warn_ms)).unref()
            return { asked: count }
          }
          for (const socket of [...sockets]) {
            if (input.cut === true) {
              sockets.delete(socket)
              socket.cut()
              continue
            }
            socket.send(JSON.stringify({ type: 'disconnect', reason: 'refresh_requested', debug_info: { host: 'made-up' } }))
            socket.close()
          }
          return { asked: count }
        },
      },
    },
    messages(): ShownMessage[] {
      return [...channels.values()].flatMap(c => c.messages.filter(m => !m.deleted).map(m => ({ at: new Date(Number(m.ts) * 1000).toISOString(), from: m.bot ? DEV_SLACK_APP.name : (userOf(m.user)?.name ?? m.user), place: c.name ? `#${c.name}` : `direct messages with ${userOf([...c.members].find(u => u !== BOT.user) ?? '')?.name}`, text: m.text || (m.blocks ? JSON.stringify(m.blocks) : ''), more: [`ts ${m.ts}`, m.thread ? `answer to ${m.thread}` : '', m.files.map(id => files.get(id)!.name).join(', '), m.only ? 'only for one person' : '', m.edited ? 'changed' : ''].filter(t => t !== '').join(' · ') }))).sort((a, b) => a.at.localeCompare(b.at))
    },
    account: person => userAccess(grants.grant({ clientId: DEV_SLACK_APP.clientId, person, scopes: [...SLACK_USER_SCOPES], audience: 'slack-user' })),
    reset() {
      ended.clear()
      reset()
    },
  }
  return service
}
