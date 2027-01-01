/**
 * A made-up Microsoft Teams for a bot (BAS-3, #1982): the messages, presses and events that the Bot Connector sends with a signed
 * token, and the address (`serviceUrl`) at which the bot answers, changes and streams messages, reads who is there, and sends files.
 *
 * It speaks the protocol over plain HTTP, below every SDK: the Bot Framework SDK, the Microsoft 365 Agents SDK and the Teams SDK all
 * write these calls. The bot belongs to one tenant, as new ones do.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the choice is marked `Not documented`.
 */
import { createHash, randomUUID } from 'node:crypto'
import { appAddress, BadCommand, decoded, filesIn, isRecord, jsonOf, onlyFields, partsOf, PEOPLE, personOf, textIn, typeOf, uuidOf, type Answer, type AppCall, type AppService, type Around, type FileIn, type Input, type Person, type SentAnswer, type ShownMessage } from './core.ts'
import { jwkOf, jwtOf, keys, makeKey, type SigningKey } from './oauth.ts'
import { BOT_API, DEV_ENTRA, entraId, principalOf, tokenOf } from './microsoft/entra.ts'
import type { MicrosoftService } from './microsoft.ts'
import { readTeamsApp, type TeamsApp } from './teams-app.ts'

const SERVICE_HOST = 'smba.trafficmanager.net'
const METADATA_HOST = 'login.botframework.com'
const REGION = 'emea'
export const DEV_TEAMS_BOT = {
  name: 'Nexgile Agents',
  /** The id of the app and its secret are those of `DEV_ENTRA.bot`. */
  id: `28:${DEV_ENTRA.bot.clientId}`,
} as const

/** "The bot has 15 seconds": https://learn.microsoft.com/en-us/azure/bot-service/bot-builder-howto-long-operations-guidance */
const ANSWER_MS = 15_000
/** 100 KB in UTF-16, with everything but the image: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/format-your-bot-messages */
const LARGEST = 100 * 1024
/** Cards of a message that a person can still look at while the bot changes it. */
const EARLIER_KEPT = 20
const STREAM_MS = 10 * 60_000
const DAY = 86_400_000
const LONGEST_CARD_VERSION = 1.5

const CARD = {
  adaptive: 'application/vnd.microsoft.card.adaptive',
  oauth: 'application/vnd.microsoft.card.oauth',
  consent: 'application/vnd.microsoft.teams.card.file.consent',
  info: 'application/vnd.microsoft.teams.card.file.info',
  download: 'application/vnd.microsoft.teams.file.download.info',
} as const
const OTHER_CARDS = ['hero', 'thumbnail', 'signin', 'receipt', 'animation', 'audio', 'video'].map(name => `application/vnd.microsoft.card.${name}`)

type Scope = 'personal' | 'groupChat' | 'channel'
export interface Message {
  id: string
  /** A person, or null for the bot. */
  by: Person | null
  text: string
  attachments: Record<string, unknown>[]
  entities: Record<string, unknown>[]
  at: number
  edited: boolean
  deleted: boolean
  /** The first message of the thread in a channel; its own id for that one. */
  root: string
  replyTo: string | null
  /** Only this person and the bot see it. It is gone after a day. */
  only: Person | null
  /** What the client shows after an answer to a press. */
  note?: string
  /** The cards that stood there before the bot changed the message, the newest last. */
  earlier?: Record<string, unknown>[][]
  /** Of a message that came over Microsoft Graph: its HTML and its mentions, as they were written. */
  html?: string
  mentions?: Record<string, unknown>[]
  /** Those that somebody pasted into its text. They lie at Teams itself. */
  pictures?: { id: string; type: string; bytes: Uint8Array }[]
  subject?: string
  /** What stands below its text: the files and the pictures, as Teams writes them in its HTML. */
  tail?: string
  /** When it was last written, changed, deleted or reacted to. Without it: when it was written. */
  changedAt?: number
  reactions?: { type: string; by: Person; at: number }[]
  /** What Teams itself wrote: somebody came, a channel was made. */
  event?: Record<string, unknown>
}
export interface Place {
  id: string
  scope: Scope
  name: string
  /** The team of a channel. */
  team: Team | null
  members: Member[]
  installed: boolean
  messages: Message[]
  /** A chat of two people, which `name` does not name. */
  oneOnOne?: boolean
  /** Of a channel: who sees it. Without it everybody of the team. */
  kind?: 'private' | 'shared'
  about?: string | null
  madeAt?: number
  /** Of a chat: the rights in it that the app was given. */
  consents?: string[]
}
export interface Team {
  id: string
  groupId: string
  name: string
  channels: Place[]
  installed: boolean
  /** The rights in this team that an owner gave the app when it came in: resource-specific consent. */
  consents?: string[]
  /** Channels that somebody deleted, and can bring back for 30 days. */
  gone?: Place[]
  about?: string | null
  isPublic?: boolean
  isArchived?: boolean
  madeAt?: number
  /** What its owners allow, as Graph names it. */
  settings?: Record<string, Record<string, unknown>>
}
export interface Member {
  id: string
  name: string
  email: string
  oid: string
  person: Person | null
  guest: boolean
  owner?: boolean
  /** Somebody of another company, in a shared channel. */
  tenant?: string
}
/** Somebody whom a test makes up beyond the people of the company. */
interface Newcomer extends Person { kind: 'colleague' | 'guest' | 'other_company' }
interface Stream { id: string; sequence: number; text: string; at: number; closed: boolean; writing: boolean; place: string }

class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly more: Record<string, unknown> = {}) {
    super(message)
  }
}

export const teamsUser = (person: Person): string => `29:1${createHash('sha256').update(`teams/${person.email}`).digest('base64url')}${createHash('sha256').update(`teams/2/${person.email}`).digest('base64url').slice(0, 32)}`
const roomId = (of: string) => createHash('md5').update(`teams/${of}`).digest('hex')

/** What the client finds wrong with an Adaptive Card, with the place, or null. https://learn.microsoft.com/en-us/adaptive-cards/schema-explorer/adaptive-card */
export function cardProblem(card: unknown): string | null {
  if (!isRecord(card) || card.type !== 'AdaptiveCard') return 'the content is an object of the type AdaptiveCard'
  if (typeof card.version !== 'string' || !/^1\.\d$/.test(card.version)) return 'version is a text such as "1.5"'
  if (Number(card.version) > LONGEST_CARD_VERSION) return `version ${card.version}: Teams shows cards up to ${LONGEST_CARD_VERSION}`
  const version = Number(card.version)
  if (card.body !== undefined && !Array.isArray(card.body)) return 'body is a list'
  const ids = new Set<string>()
  const ELEMENTS = ['TextBlock', 'RichTextBlock', 'Image', 'ImageSet', 'Media', 'Container', 'ColumnSet', 'Column', 'FactSet', 'ActionSet', 'Table', 'TableRow', 'TableCell', 'Chart.VerticalBar.Grouped', 'Input.Text', 'Input.Number', 'Input.Date', 'Input.Time', 'Input.Toggle', 'Input.ChoiceSet', 'TextRun', 'CodeBlock', 'Icon', 'Badge', 'CompoundButton', 'Carousel', 'CarouselPage', 'ProgressBar', 'ProgressRing', 'Rating', 'Input.Rating']
  const ACTIONS = ['Action.Submit', 'Action.OpenUrl', 'Action.ShowCard', 'Action.ToggleVisibility', 'Action.Execute']
  const list = (value: unknown, place: string, check: (one: unknown, place: string) => string | null): string | null => {
    if (value === undefined) return null
    if (!Array.isArray(value)) return `${place} is a list`
    for (const [i, one] of value.entries()) {
      const problem = check(one, `${place}[${i}]`)
      if (problem !== null) return problem
    }
    return null
  }
  const action = (value: unknown, place: string): string | null => {
    if (!isRecord(value) || typeof value.type !== 'string' || !ACTIONS.includes(value.type)) return `${place}: type is one of ${ACTIONS.join(', ')}`
    if (value.type === 'Action.Execute' && version < 1.4) return `${place}: Action.Execute needs version 1.4`
    if (value.type === 'Action.OpenUrl' && (typeof value.url !== 'string' || !URL.canParse(value.url))) return `${place}: url is an address`
    if (value.type === 'Action.ToggleVisibility' && !Array.isArray(value.targetElements)) return `${place}: targetElements is a list`
    return value.type === 'Action.ShowCard' ? cardProblem(isRecord(value.card) ? { version: card.version, ...value.card } : value.card) : null
  }
  const element = (value: unknown, place: string): string | null => {
    if (!isRecord(value) || typeof value.type !== 'string' || !ELEMENTS.includes(value.type)) return `${place}: ${isRecord(value) ? JSON.stringify(value.type) : 'it'} is no element of a card`
    if (typeof value.id === 'string') {
      if (ids.has(value.id)) return `${place}: the id ${value.id} is there twice`
      ids.add(value.id)
    }
    if (value.type === 'TextBlock' && typeof value.text !== 'string') return `${place}: text is a text`
    if (value.type.startsWith('Input.') && (typeof value.id !== 'string' || value.id === '')) return `${place}: an input has an id`
    if (value.type === 'Image' && typeof value.url !== 'string') return `${place}: url is an address`
    if (value.type === 'FactSet' && (!Array.isArray(value.facts) || value.facts.some(f => !isRecord(f) || typeof f.title !== 'string' || typeof f.value !== 'string'))) return `${place}: facts is a list of { title, value }`
    // https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/charts-in-adaptive-cards, read on 1 January 2027
    if (value.type === 'Chart.VerticalBar.Grouped') {
      const isPoint = (one: unknown): boolean => isRecord(one) && typeof one.x === 'string' && typeof one.y === 'number'
      const isRight = Array.isArray(value.data) && value.data.every(one => isRecord(one) && (one.legend === undefined || typeof one.legend === 'string') && Array.isArray(one.values) && one.values.every(isPoint))
      return isRight ? null : `${place}: data is a list of { legend, values: [{ x, y }] }`
    }
    if (value.type === 'ImageSet') return list(value.images, `${place}.images`, element)
    if (value.type === 'ActionSet') return list(value.actions, `${place}.actions`, action)
    if (value.type === 'ColumnSet') return list(value.columns, `${place}.columns`, (one, at) => element(isRecord(one) ? { type: 'Column', ...one } : one, at))
    if (value.type === 'Table') return list(value.rows, `${place}.rows`, (one, at) => element(isRecord(one) ? { type: 'TableRow', ...one } : one, at))
    if (value.type === 'TableRow') return list(value.cells, `${place}.cells`, (one, at) => element(isRecord(one) ? { type: 'TableCell', ...one } : one, at))
    return ['Container', 'Column', 'TableCell', 'CarouselPage'].includes(value.type) ? list(value.items, `${place}.items`, element) : null
  }
  return list(card.body, 'body', element) ?? list(card.actions, 'actions', action)
}

/** The buttons of a card, those of its parts and of its cards within too. */
function actionsOf(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(actionsOf)
  if (!isRecord(value)) return []
  const own = typeof value.type === 'string' && value.type.startsWith('Action.') ? [value] : []
  return [...own, ...Object.entries(value).filter(([key]) => key !== 'data' && key !== 'fallback').flatMap(([, part]) => actionsOf(part))]
}
/** What the fields of a card hold before somebody writes in them. */
function inputsOf(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) return Object.assign({}, ...value.map(inputsOf))
  if (!isRecord(value)) return {}
  const own = typeof value.type === 'string' && value.type.startsWith('Input.') && typeof value.id === 'string' ? { [value.id]: value.value ?? (value.type === 'Input.Toggle' ? 'false' : '') } : {}
  return Object.assign(own, ...Object.entries(value).filter(([key]) => key !== 'data').map(([, part]) => inputsOf(part)))
}

/** `forged`: what is wrong with the message, although it looks right. */
const FORGED = ['other_bot', 'other_tenant', 'wrong_issuer', 'other_service_url', 'not_endorsed', 'ran_out', 'none', 'no_bearer'] as const
type Forged = (typeof FORGED)[number]

/** What a person writes over Microsoft Graph. */
export interface Written { content: string; html: boolean; mentions: Record<string, unknown>[]; attachments: Record<string, unknown>[]; parent: Message | null; toBot: boolean; subject?: string }
export interface TeamsService extends AppService {
  /** For Microsoft Graph: the same teams and chats, as the people have them. */
  readonly rooms: {
    teams(): readonly Team[]
    /** What the app may do in a team, or in a chat, because somebody there agreed to it. */
    consents(place: Place): readonly string[]
    /** The chats of people: not the ones with the bot. */
    chats(): Place[]
    chat(people: readonly Person[], topic: string | null): Place
    /** A new team with its first channel, whose owner is this person. */
    team(name: string, channel: string, owner: Person): Team
    /** `members`: null for everybody of the team. */
    channel(team: Team, name: string, kind: 'private' | 'shared' | null, members: Member[] | null): Place
    memberOf(person: Person): Member
    write(place: Place, person: Person, message: Written): Message
    /** What Teams itself writes, or a message of somebody at a certain time, as the commands of a test put it there. */
    add(place: Place, message: Partial<Message> & Pick<Message, 'by' | 'text'>): Message
  }
}

export function createTeams(around: Around): TeamsService {
  const { now, at } = around
  const microsoft = () => around.service<MicrosoftService>('microsoft')
  const serviceUrl = () => `${at(SERVICE_HOST)}/${REGION}/${DEV_ENTRA.tenantId}/`

  /** The key that came in place of the first one. */
  let signs: SigningKey | null = null
  let bot: { endpoint: string | null; allMessages: boolean; files: boolean; fileTokens: 'required' | 'not_yet'; sso: boolean; targeted: boolean; disabled: boolean; ownApps: boolean }
  /** What the file of the app says that somebody uploaded. Without one the app is there as `bot` says. */
  let app: TeamsApp | null
  /** People see the name that the file of the app says: https://learn.microsoft.com/en-us/microsoftteams/platform/resources/schema/manifest-schema */
  const botName = (): string => app?.name ?? DEV_TEAMS_BOT.name
  let newcomers: Map<string, Newcomer>
  let places: Map<string, Place>
  let teams: Team[]
  let streams: Map<string, Stream>
  let blocked: Set<string>
  let images: Map<string, FileIn>
  /** What bots put into the OneDrive of the people, by `uniqueId`. */
  let files: Map<string, FileIn>
  /** The names of the files in the folders of the channels. */
  let stored: Set<string>
  /** So many calls that write get 412. */
  let crowded: number
  let last = 0
  /** What a person was offered: a file that the bot wants to send, by the message that asks. */
  let offered: Map<string, { answered: boolean }>

  /** The time in milliseconds, and never the same twice: "id": "1485983408511" */
  function messageId(): string {
    last = Math.max(last + 1, now().getTime())
    return String(last)
  }
  const kindOf = (person: Person) => newcomers.get(person.key)?.kind
  const memberOf = (person: Person): Member => ({ id: teamsUser(person), name: person.name, email: person.email, oid: entraId(person), person, guest: person.outside && kindOf(person) !== 'other_company', ...(kindOf(person) === 'other_company' && { tenant: DEV_ENTRA.otherTenantId }) })
  const personHere = (value: unknown): Person => newcomers.get(typeof value === 'string' ? value.trim().toLowerCase() : '') ?? personOf(value)
  const people = (...names: string[]) => names.map(name => memberOf(personOf(name)))

  function start(): void {
    signs = null
    bot = { endpoint: null, allMessages: false, files: true, fileTokens: 'required', sso: true, targeted: true, disabled: false, ownApps: true }
    app = null
    newcomers = new Map()
    places = new Map()
    streams = new Map()
    blocked = new Set()
    images = new Map()
    offered = new Map()
    files = new Map()
    stored = new Set()
    crowded = 0
    last = 0
    const team = (name: string, installed: boolean, channels: string[], members: Member[]): Team => {
      const made: Team = { id: `19:${roomId(`${name}/General`)}@thread.tacv2`, groupId: uuidOf(`teams/${name}`), name, installed, channels: [] }
      made.channels = channels.map((channel) => {
        const place: Place = { id: `19:${roomId(`${name}/${channel}`)}@thread.tacv2`, scope: 'channel', name: channel, team: made, members, installed, messages: [] }
        places.set(place.id, place)
        return place
      })
      return made
    }
    const owned = (members: Member[]) => members.map((m, i) => (i < 2 ? { ...m, owner: true } : m))
    teams = [team('Finance', true, ['General', 'Invoices'], owned(people('olivia', 'adam', 'eddie', 'mia', 'victor'))), team('Everybody', false, ['General'], people('olivia', 'adam', 'eddie', 'mia', 'victor', 'grace', 'gus', 'gina', 'nora'))]
    const chat: Place = { id: `19:${roomId('group/refunds')}@thread.v2`, scope: 'groupChat', name: 'Refunds', team: null, members: people('olivia', 'eddie', 'mia', 'nora'), installed: true, messages: [] }
    places.set(chat.id, chat)
  }
  start()

  const personalId = (person: Person) => `a:1${createHash('sha256').update(`teams/personal/${person.email}`).digest('base64url')}${createHash('sha256').update(`teams/personal/2/${person.email}`).digest('base64url')}`
  function personal(person: Person): Place {
    const id = personalId(person)
    const found = places.get(id)
    if (found) return found
    const place: Place = { id, scope: 'personal', name: person.name, team: null, members: [memberOf(person)], installed: false, messages: [] }
    places.set(id, place)
    return place
  }

  // ── What Teams sends ──────────────────────────────────────────────────────────────────────────────────────────────

  const channelData = (place: Place, more: Record<string, unknown> = {}) => ({
    ...(place.team ? { teamsChannelId: place.id, teamsTeamId: place.team.id, channel: { id: place.id }, team: { id: place.team.id } } : {}),
    tenant: { id: DEV_ENTRA.tenantId },
    ...more,
  })
  /** What was agreed to there. "When a user installs an agent or app in a team, its channel-related RSC permissions … are automatically extended to all of the team's standard channels, but not its shared and private channels" */
  const consentsIn = (place: Place): readonly string[] => (!place.installed ? [] : (place.team ? place.team.consents : place.consents) ?? [])
  /** "By default, agents in group chats and channels only receive messages when they're directly @mentioned" */
  const hears = (place: Place, isForBot: boolean) => place.installed && (place.scope === 'personal' || isForBot || bot.allMessages || consentsIn(place).includes(place.team ? 'ChannelMessage.Read.Group' : 'ChatMessage.Read.Chat'))
  const conversationOf = (place: Place, root: string | null) => ({
    ...(place.scope === 'personal' ? {} : { isGroup: true }),
    conversationType: place.scope,
    tenantId: DEV_ENTRA.tenantId,
    id: place.scope === 'channel' && root !== null ? `${place.id};messageid=${root}` : place.id,
    ...(place.scope === 'groupChat' ? { name: place.name } : {}),
  })
  const fromOf = (person: Person) => ({ id: teamsUser(person), name: person.name, aadObjectId: entraId(person) })
  const stamps = () => {
    const time = now()
    // Everybody sits in Berlin
    const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 }).format(time).replace(' ', 'T').replace(',', '.')
    const offset = /GMT([+-]\d\d:\d\d)/.exec(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' }).format(time))?.[1] ?? '+00:00'
    return { timestamp: time.toISOString(), localTimestamp: `${local}${offset}`, localTimezone: 'Europe/Berlin' }
  }

  function tokenFor(forged: Forged | null, wrongKey: boolean, old: boolean): string | null {
    if (forged === 'none') return null
    const seconds = Math.floor(now().getTime() / 1000) - (old ? 2 * 3600 : 0)
    const claims = {
      serviceurl: forged === 'other_service_url' ? 'https://smba.example.test/emea/' : serviceUrl(),
      nbf: forged === 'ran_out' ? seconds - 7200 : seconds,
      exp: forged === 'ran_out' ? seconds - 3600 : seconds + 3600,
      iss: forged === 'wrong_issuer' ? `https://sts.windows.net/${DEV_ENTRA.tenantId}/` : BOT_API,
      aud: forged === 'other_bot' ? uuidOf('entra/app/other-bot') : DEV_ENTRA.bot.clientId,
    }
    // The claim is `serviceurl` in the token and in every SDK of Microsoft, `serviceUrl` in the text of the document
    const { right, wrong } = { ...keys(), ...(signs && { right: signs }) }
    return wrongKey ? jwtOf(wrong, claims, right.kid) : jwtOf(right, claims, forged === 'not_endorsed' ? `${right.kid}-other` : right.kid)
  }

  const NOBODY: SentAnswer = { status: 0, headers: {}, body: '', problem: 'no_connection' }
  async function post(kind: string, activity: Record<string, unknown>, forged: Forged | null = null): Promise<SentAnswer | null> {
    if (bot.endpoint === null) return null
    if (bot.disabled) return NOBODY
    const body = JSON.stringify(activity)
    return around.send({
      service: 'teams', kind, url: bot.endpoint, body, timeoutMs: ANSWER_MS,
      headers(signed) {
        const token = tokenFor(forged, signed === 'wrong', signed === 'old')
        return { 'content-type': 'application/json; charset=utf-8', 'user-agent': 'Microsoft-SkypeBotApi (Microsoft-BotFramework/3.0)', 'ms-cv': randomUUID(), ...(token === null ? {} : { authorization: forged === 'no_bearer' ? `Basic ${token}` : `Bearer ${token}` }) }
      },
    })
  }
  /** What every message of Teams has. */
  const activity = (place: Place, type: string, id: string, person: Person, root: string | null, more: Record<string, unknown> = {}) => ({
    type, id, ...stamps(), serviceUrl: serviceUrl(), channelId: 'msteams', from: fromOf(person), conversation: conversationOf(place, root), recipient: { id: DEV_TEAMS_BOT.id, name: botName() }, channelData: channelData(place), locale: 'en-US', ...more,
  })
  const clientInfo = { locale: 'en-US', country: 'DE', platform: 'Web', timezone: 'Europe/Berlin', type: 'clientInfo' }
  const outcome = (answer: SentAnswer | null) => (answer === null ? { sent: false, why: 'the bot has no messaging_endpoint: POST /_dev/teams/bot' } : { sent: true, answer: { status: answer.status, ...(answer.problem ? { problem: answer.problem } : {}) } })

  // ── The people ────────────────────────────────────────────────────────────────────────────────────────────────────

  const nameOf = (place: Place) => (place.scope === 'personal' ? 'personal' : place.team ? `${place.team.name}/${place.name}` : place.name)
  /** `in`: `personal`, `Refunds`, `Finance/General`, or the id of a conversation. */
  function placeIn(input: Input, person: Person): Place {
    const asked = textIn(input, 'in', 'personal')
    if (asked === 'personal') return personal(person)
    const found = places.get(asked) ?? [...places.values()].find(p => p.scope !== 'personal' && nameOf(p).toLowerCase() === asked.toLowerCase())
    if (!found) throw new BadCommand(`there is no place ${JSON.stringify(asked.slice(0, 80))}: there is personal, ${[...places.values()].filter(p => p.scope !== 'personal').map(nameOf).join(', ')}`)
    if (!found.members.some(m => m.person?.key === person.key)) throw new BadCommand(`${person.name} is not in ${nameOf(found)}`)
    return found
  }
  /** The message that a command names, in whatever place it is. */
  function messageIn(input: Input): { place: Place; message: Message } {
    const id = textIn(input, 'id')
    for (const place of places.values()) {
      const message = place.messages.find(m => m.id === id && !m.deleted)
      if (message) return { place, message }
    }
    throw new BadCommand(`there is no message ${id.slice(0, 40)}`)
  }
  function add(place: Place, of: Partial<Message> & Pick<Message, 'by' | 'text'>): Message {
    let id = of.id ?? (of.at === undefined ? messageId() : String(of.at))
    // the number of a message is its time, and no two messages of a place have the same one
    while (of.id === undefined && of.at !== undefined && place.messages.some(m => m.id === id)) id = String(Number(id) + 1)
    const message: Message = { id, attachments: [], entities: [], at: now().getTime(), edited: false, deleted: false, root: id, replyTo: null, only: null, ...of }
    place.messages.push(message)
    return message
  }

  /** An app is let into a private or a shared channel for itself: https://learn.microsoft.com/en-us/microsoftteams/platform/build-apps-for-shared-private-channels */
  async function channelTakes(place: Place, person: Person, on: boolean): Promise<SentAnswer | null> {
    if (on && !app?.channels) throw new BadCommand(`the app does not say in its manifest that it works in a ${place.kind} channel: supportsChannelFeatures`)
    if (on && !place.team!.installed) throw new BadCommand('the app comes into the team first')
    place.installed = on
    return post('conversationUpdate', { ...activity(place, 'conversationUpdate', `f:${randomUUID()}`, person, null), channelData: channelData(place, { eventType: on ? 'channelMemberAdded' : 'channelMemberRemoved', channel: { id: place.id, name: place.name }, team: teamNamed(place.team!) }), [on ? 'membersAdded' : 'membersRemoved']: [{ id: DEV_TEAMS_BOT.id }] })
  }
  const teamNamed = (team: Team) => ({ id: team.id, name: team.name, aadGroupId: team.groupId })

  /** The app comes into a chat or a team: two events, as Teams sends them. */
  async function installIn(place: Place, person: Person, on: boolean, isByItself = false): Promise<SentAnswer | null> {
    if (place.kind) return channelTakes(place, person, on)
    const { team } = place
    if (team && on && app && app.permissions.team.length > 0 && !place.members.some(m => m.owner && m.person?.key === person.key)) throw new BadCommand(`${person.name} is no owner of ${team.name}: only an owner agrees to the rights that the app asks for in a team`)
    const whole = team ? team.channels.filter(c => !on || !c.kind) : [place]
    if (team) Object.assign(team, { installed: on, consents: on ? (app?.permissions.team ?? []) : [] })
    else place.consents = on ? (app?.permissions.chat ?? []) : []
    for (const one of whole) one.installed = on
    // "conversation.id in both the conversation update and installation update activities identifies the channel selected during installation or the General channel by default"
    const first = team && on ? place : whole[0]!
    // https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages: no welcome when it is true
    const settings = isByItself || (team && on) ? { settings: { ...(isByItself && { backgroundInstall: true }), ...(team && on && { selectedChannel: { id: place.id } }) } } : {}
    const update = { conversation: conversationOf(first, null), channelData: channelData(first, { ...settings, ...(team && { eventType: on ? 'teamMemberAdded' : 'teamMemberRemoved', team: teamNamed(team) }) }) }
    const members = { [on ? 'membersAdded' : 'membersRemoved']: [...(place.scope === 'personal' && on ? [{ id: teamsUser(person), aadObjectId: entraId(person) }] : []), { id: DEV_TEAMS_BOT.id }] }
    const answer = await post('conversationUpdate', { ...activity(first, 'conversationUpdate', `f:${randomUUID()}`, person, null), ...update, ...members })
    await post(`installationUpdate/${on ? 'add' : 'remove'}`, { ...activity(first, 'installationUpdate', `f:${randomUUID()}`, person, null), ...update, action: on ? 'add' : 'remove' })
    return answer
  }

  const escaped = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>')
  /** A message as the people and Microsoft Graph have it. */
  const pageOf = (isForBot: boolean, text: string, tail: string) => `<div><div>${isForBot ? `<at id="0">${botName()}</at>&nbsp;` : ''}${escaped(text)}</div>\n</div>${tail}`
  const MENTIONS_BOT = [{ id: 0, mentionText: botName(), mentioned: { device: null, user: null, conversation: null, application: { '@odata.type': '#microsoft.graph.teamworkApplicationIdentity', id: DEV_ENTRA.bot.clientId, displayName: botName(), applicationIdentityType: 'bot' } } }]
  /** "Files shared in channels are stored in SharePoint": in the folder of the channel, and a second one with the same name gets a number. */
  function intoTeam(place: Place, person: Person, file: FileIn): Record<string, unknown> {
    const team = place.team!
    const drives = microsoft().drives()
    const known = team.channels[0]!.members.flatMap(m => (m.person && !newcomers.has(m.person.key) ? [m.person.key] : []))
    drives.folderFor(team, place.name, known)
    const [, stem, ending] = /^(.*?)(\.[^.]*)?$/.exec(file.name)!
    let name = file.name
    for (let n = 1; stored.has(`${place.id}/${name}`); n++) name = `${stem} ${n}${ending ?? ''}`
    stored.add(`${place.id}/${name}`)
    const { web_url: contentUrl } = drives.put({ in: team.name, path: `${place.name}/${name}`, ...(newcomers.has(person.key) ? {} : { by: person.key }) }, file.bytes)
    return { id: randomUUID(), contentType: 'reference', contentUrl, content: null, name, thumbnailUrl: null, teamsAppId: null, teamsAppSourceId: null }
  }

  async function say(input: Input) {
    onlyFields(input, 'person', 'text', 'in', 'mention', 'files', 'reply_to', 'private', 'at', 'at_once', 'forged')
    const person = personHere(input.person)
    if (person.outside && !kindOf(person) && !microsoft().entra.isGuest(person)) throw new BadCommand(`${person.name} is not in this company: POST /_dev/microsoft/guest invites them`)
    const place = placeIn(input, person)
    const files = filesIn(input)
    const text = files.length > 0 ? textIn(input, 'text', '') : textIn(input, 'text')
    const forged = input.forged === undefined ? null : FORGED.find(f => f === input.forged)
    if (forged === undefined) throw new BadCommand(`forged is one of ${FORGED.join(', ')}`)
    if (place.scope === 'personal' && !place.installed) await installIn(place, person, true, true)
    const isPrivate = input.private === true
    if (isPrivate && place.scope === 'personal') throw new BadCommand('private is for a group chat or a channel')
    if (isPrivate && !bot.targeted) throw new BadCommand('the app does not say in its manifest that it takes targeted messages')
    const parent = input.reply_to === undefined ? null : place.messages.find(m => m.id === input.reply_to)
    if (parent === undefined) throw new BadCommand('reply_to is the id of a message of the same place')
    const mention = place.scope !== 'personal' && input.mention !== false && !isPrivate
    // "The message text contains mention markup such as <at>@agentname</at>"
    const said = mention ? `<at>${botName()}</at> ${text}` : text
    const entities: Record<string, unknown>[] = [...(mention ? [{ type: 'mention', mentioned: { id: DEV_TEAMS_BOT.id, name: botName() }, text: `<at>${botName()}</at>` }] : []), clientInfo]
    const attachments: Record<string, unknown>[] = []
    const kept: Record<string, unknown>[] = []
    const pictures: NonNullable<Message['pictures']> = []
    let tail = ''
    const site = `/personal/${person.email.replace(/[@.]/g, '_')}`
    for (const file of files) {
      if (file.type.startsWith('image/')) {
        const id = `0-frca-${roomId(`${around.next()}`)}`
        images.set(id, file)
        attachments.push({ contentType: 'image/*', contentUrl: `${serviceUrl()}v3/attachments/${id}/views/original` })
        tail += `<p><img alt="image" src="picture:${pictures.length}" itemscope="image/png"></p>`
        pictures.push({ id: Buffer.from(`id=${id},type=1`).toString('base64url'), type: file.type, bytes: file.bytes })
      } else if (place.scope === 'personal' && bot.files) {
        // "Traditional bots receive files only in personal chats"
        attachments.push({ contentType: CARD.download, contentUrl: `https://fabrikam-my.sharepoint.com${site}/Documents/Microsoft Teams Chat Files/${file.name}`, name: file.name, content: { downloadUrl: microsoft().files.download(site, () => file, bot.fileTokens === 'required' ? 'bot' : 'url', 10), uniqueId: randomUUID().toUpperCase(), fileType: /\.([^.]+)$/.exec(file.name)?.[1] ?? '' } })
      } else if (place.team) {
        // the bot hears nothing of it but the mark in the text; Microsoft Graph names it
        const reference = intoTeam(place, person, file)
        kept.push(reference)
        tail += `<attachment id="${String(reference.id)}"></attachment>`
      }
    }
    // Not documented: how the bot sees which message somebody answers in a chat. The page of Teams itself puts a quote on top
    const quoted = place.scope === 'groupChat' && parent ? `<blockquote itemscope="" itemtype="http://schema.skype.com/Reply" itemid="${parent.id}"><strong itemprop="mri">${escaped(parent.by?.name ?? botName())}</strong><span itemprop="time" itemid="${parent.id}"></span><p itemprop="preview">${escaped(plainText(parent.text).replace(/<\/?at>/g, '').slice(0, 200))}</p></blockquote>` : ''
    attachments.push({ contentType: 'text/html', content: `${quoted}<div><div>${mention ? `<span itemscope="" itemtype="http://schema.skype.com/Mention" itemid="0">${botName()}</span>&nbsp;` : ''}${escaped(text)}</div>\n</div>${kept.map(k => `<attachment id="${String(k.id)}"></attachment>`).join('')}` })
    const at = input.at === undefined ? undefined : Date.parse(textIn(input, 'at'))
    if (at !== undefined && Number.isNaN(at)) throw new BadCommand('at is a time such as 2026-12-31T09:00:00Z')
    const page = place.scope === 'personal' ? {} : { html: pageOf(mention, text, tail), tail, pictures, mentions: mention ? MENTIONS_BOT : [] }
    const message = add(place, { by: person, text: said, attachments: place.team ? kept : attachments, entities, ...page, only: isPrivate ? person : null, ...(at === undefined ? {} : { at }), ...(parent ? { root: parent.root, replyTo: parent.root } : {}) })
    if (!parent) message.root = message.id
    const heard = hears(place, mention || isPrivate)
    const shown = { ...activity(place, 'message', message.id, person, message.root), ...(isPrivate ? { recipient: { id: DEV_TEAMS_BOT.id, name: botName(), isTargeted: true } } : {}), textFormat: 'plain', text: said, attachments, entities, ...(parent && place.scope === 'channel' ? { replyToId: message.root } : {}), ...(at === undefined ? {} : { timestamp: new Date(at).toISOString() }) }
    const body = forged === 'other_tenant' ? { ...shown, conversation: { ...shown.conversation, tenantId: DEV_ENTRA.otherTenantId }, channelData: { ...shown.channelData, tenant: { id: DEV_ENTRA.otherTenantId } } } : shown
    const kind = `message/${place.scope}`
    if (!heard) return { id: message.id, conversation: shown.conversation.id, sent: false, why: place.installed ? 'nobody mentioned the bot' : 'the app is not installed there' }
    if (input.at_once === true) {
      void post(kind, body, forged)
      return { id: message.id, conversation: shown.conversation.id, sent: bot.endpoint !== null }
    }
    return { id: message.id, conversation: shown.conversation.id, ...outcome(await post(kind, body, forged)) }
  }

  const plainText = (value: string) => value.replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<attachment[^>]*>(<\/attachment>)?/gi, '').replace(/<(?!\/?at\b)[^>]*>/g, '').replace(/<at [^>]*>/g, '<at>').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&nbsp;', ' ').replaceAll('&amp;', '&').trim()
  /** Over Microsoft Graph. The bot hears it as it hears what a person types: when it is mentioned, or when it hears everything. */
  function write(place: Place, person: Person, { content, html, mentions, attachments, parent, toBot, subject }: Written): Message {
    const text = html ? plainText(content) : content
    const entities: Record<string, unknown>[] = [...(toBot ? [{ type: 'mention', mentioned: { id: DEV_TEAMS_BOT.id, name: botName() }, text: `<at>${botName()}</at>` }] : []), clientInfo]
    const message = add(place, { by: person, text, attachments, entities, ...(html ? { html: content } : {}), ...(subject === undefined ? {} : { subject }), mentions, ...(parent ? { root: parent.root, replyTo: parent.root } : {}) })
    if (!parent) message.root = message.id
    if (hears(place, toBot)) around.later(() => post(`message/${place.scope}`, { ...activity(place, 'message', message.id, person, message.root), textFormat: 'plain', text, attachments, entities, ...(parent ? { replyToId: message.root } : {}) }), 0)
    return message
  }
  function chat(members: readonly Person[], topic: string | null): Place {
    // "Only one one-on-one chat can exist between two members. If a one-on-one chat already exists, this operation returns the existing chat"
    const id = topic === null ? `19:${members.map(entraId).sort().join('_')}@unq.gbl.spaces` : `19:${randomUUID().replaceAll('-', '')}@thread.v2`
    const place: Place = places.get(id) ?? { id, scope: 'groupChat', name: topic ?? members.map(p => p.name).join(' and '), team: null, members: members.map(memberOf), installed: false, messages: [], ...(topic === null ? { oneOnOne: true } : {}) }
    places.set(id, place)
    return place
  }

  /** The places that have the same people: all channels of a team, but not its private and shared ones. */
  const everybodyIn = (place: Place) => (place.kind ? [place] : place.team?.channels.filter(c => !c.kind) ?? [place])
  function channelFor(team: Team, name: string, kind: 'private' | 'shared' | null, members: Member[] | null): Place {
    const place: Place = { id: `19:${randomUUID().replaceAll('-', '')}@thread.tacv2`, scope: 'channel', name, team, members: members ?? team.channels[0]?.members ?? [], installed: team.installed && !kind, messages: [], about: null, madeAt: now().getTime(), ...(kind && { kind }) }
    team.channels.push(place)
    places.set(place.id, place)
    return place
  }
  function teamFor(name: string, channel: string, owner: Person): Team {
    const made: Team = { id: '', groupId: randomUUID(), name, installed: false, channels: [], about: null, madeAt: now().getTime() }
    made.id = channelFor(made, channel, null, [{ ...memberOf(owner), owner: true }]).id
    teams.push(made)
    return made
  }

  /** A person changes, deletes or brings back what they wrote. */
  async function changed(input: Input, what: 'edit' | 'delete' | 'undelete') {
    onlyFields(input, 'person', 'id', ...(what === 'edit' ? ['text'] : []))
    const person = personHere(input.person)
    const id = textIn(input, 'id')
    const place = [...places.values()].find(p => p.messages.some(m => m.id === id))
    const message = place?.messages.find(m => m.id === id)
    // "Owners can delete sent messages": https://learn.microsoft.com/en-us/microsoftteams/messaging-policies-in-teams. That page speaks of messages of people; that one of a
    // bot can be deleted too, its status codes say (ActivityNotFoundInConversation, "Message doesn't exist or has been deleted")
    const isOwners = what === 'delete' && message?.by === null && place?.team && place.members.some(m => m.person?.key === person.key && m.owner)
    if (!place || !message || (message.by?.key !== person.key && !isOwners) || message.deleted !== (what === 'undelete')) throw new BadCommand(`there is no message ${id.slice(0, 40)} of ${person.name} to ${what}`)
    if (what === 'edit') {
      const mention = message.text.startsWith('<at>') ? message.text.slice(0, message.text.indexOf('</at>') + 6) : ''
      message.text = mention + textIn(input, 'text')
      if (message.tail !== undefined) message.html = pageOf(mention !== '', textIn(input, 'text'), message.tail)
      message.edited = true
    } else message.deleted = what === 'delete'
    message.changedAt = now().getTime()
    if (message.by === null) return { sent: false, why: 'the bot is not told of its own messages' }
    const eventType = { edit: 'editMessage', delete: 'softDeleteMessage', undelete: 'undeleteMessage' }[what]
    const heard = hears(place, message.entities.some(e => e.type === 'mention') || message.only !== null)
    if (!heard) return { sent: false, why: 'the bot does not hear messages there' }
    const shown = { ...activity(place, what === 'delete' ? 'messageDelete' : 'messageUpdate', id, person, message.root), channelData: channelData(place, { eventType }), entities: message.entities, ...(what === 'delete' ? {} : { textFormat: 'plain', text: message.text }) }
    return outcome(await post(eventType, shown))
  }

  async function press(input: Input) {
    onlyFields(input, 'person', 'id', 'button', 'inputs', 'before', 'data')
    const person = personHere(input.person)
    const { place, message } = messageIn(input)
    if (message.by !== null) throw new BadCommand('only a message of the bot has buttons')
    if (input.before !== undefined && typeof input.before !== 'boolean') throw new BadCommand('before is true or false')
    if (!place.members.some(m => m.person?.key === person.key) || (message.only && message.only.key !== person.key)) throw new BadCommand(`${person.name} does not see this message`)
    const wanted = textIn(input, 'button')
    const fits = (b: Record<string, unknown>) => [b.title, b.id, b.verb].includes(wanted) && (input.data === undefined || JSON.stringify(b.data) === JSON.stringify(input.data))
    const all = [message.attachments, ...(input.before === true ? (message.earlier ?? []).toReversed() : [])].map(one => one.filter(a => a.contentType === CARD.adaptive))
    const cards = all.find(one => actionsOf(one.map(c => c.content)).some(fits)) ?? all[0]!
    const buttons = actionsOf(cards.map(c => c.content))
    const button = buttons.find(fits)
    if (!button) throw new BadCommand(`there is no button ${JSON.stringify(wanted.slice(0, 60))}: there is ${buttons.map(b => JSON.stringify(b.title ?? b.id)).join(', ') || 'none'}`)
    if (button.type === 'Action.OpenUrl') return { opens: button.url }
    if (button.type !== 'Action.Submit' && button.type !== 'Action.Execute') return { sent: false, why: `${String(button.type)} stays in the client` }
    if (input.inputs !== undefined && !isRecord(input.inputs)) throw new BadCommand('inputs is an object: the id of a field and what the person wrote in it')
    const fields = { ...inputsOf(cards.map(c => c.content)), ...(input.inputs as Record<string, unknown> | undefined) }
    const data = typeof button.data === 'string' ? button.data : { ...(isRecord(button.data) ? button.data : {}), ...fields }
    if (button.type === 'Action.Submit') {
      const shown = { ...activity(place, 'message', messageId(), person, message.root), value: data, replyToId: message.id, channelData: channelData(place, { source: { name: 'message' }, legacy: { replyToId: message.id } }) }
      return outcome(await post('message/submit', shown))
    }
    const value = { action: { type: 'Action.Execute', ...(typeof button.id === 'string' ? { id: button.id } : {}), ...(typeof button.verb === 'string' ? { verb: button.verb } : {}), title: button.title, data }, trigger: 'manual' }
    const answer = await post('invoke/adaptiveCard/action', { ...activity(place, 'invoke', `f:${randomUUID()}`, person, message.root), name: 'adaptiveCard/action', value, replyToId: message.id })
    return { ...outcome(answer), ...(answer ? { client: afterPress(message, answer) } : {}) }
  }
  /** What the client does with the answer to a press: it shows another card, a text, or that something went wrong. */
  function afterPress(message: Message, answer: SentAnswer): string {
    const body = jsonOf(Buffer.from(answer.body))
    if (answer.status !== 200 || !isRecord(body) || typeof body.statusCode !== 'number') return 'Something went wrong. Please try again.'
    if (body.statusCode === 200 && body.type === CARD.adaptive) {
      const problem = cardProblem(body.value)
      if (problem !== null) return `Something went wrong. Please try again. (the new card: ${problem})`
      message.attachments = [{ contentType: CARD.adaptive, content: body.value as Record<string, unknown> }]
      return 'shows the new card'
    }
    if (body.statusCode === 200 && body.type === 'application/vnd.microsoft.activity.message') {
      message.note = String(body.value)
      return `says: ${message.note}`
    }
    return isRecord(body.value) && typeof body.value.message === 'string' ? `says: ${body.value.message}` : 'Something went wrong. Please try again.'
  }

  /**
   * Somebody takes a command out of the menu of a message ("More actions"). It comes also where the app is not.
   * https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/define-action-command and create-task-module
   */
  async function act(input: Input) {
    onlyFields(input, 'person', 'id', 'command', 'at_once')
    const person = personHere(input.person)
    const { place, message } = messageIn(input)
    if (!place.members.some(m => m.person?.key === person.key)) throw new BadCommand(`${person.name} does not see this message`)
    if (!app) throw new BadCommand('nobody has uploaded the file of the app: POST /_dev/teams/app_file')
    const own = personal(person)
    // "Install the app for themselves, in a chat or in a team": the menu shows it to whoever has it in one of them
    if (!own.installed && ![...places.values()].some(p => p.installed && p.members.some(m => m.person?.key === person.key))) throw new BadCommand(`${person.name} does not have the app, so its commands are not in the menu`)
    const wanted = textIn(input, 'command', app.actions[0]?.title ?? '')
    const action = app.actions.find(a => a.title === wanted || a.id === wanted)
    if (!action) throw new BadCommand(`there is no command ${JSON.stringify(wanted.slice(0, 60))} for a message: there is ${app.actions.map(a => JSON.stringify(a.title)).join(', ') || 'none'}`)
    const by = message.by
    const messagePayload = {
      ...(place.team ? { linkToMessage: `https://teams.microsoft.com/l/message/${place.id}/${message.id}` } : {}), id: message.id, replyToId: message.replyTo, createdDateTime: new Date(message.at).toISOString(), lastModifiedDateTime: message.changedAt === undefined ? null : new Date(message.changedAt).toISOString(), deleted: false, summary: null, importance: 'normal', locale: 'en-us',
      body: { contentType: 'html', content: message.html?.replace(/src="picture:\d+"/g, '') ?? `<div><div>${escaped(message.text)}</div>\n</div>` },
      from: { device: null, conversation: null, user: by ? { userIdentityType: 'aadUser', id: entraId(by), displayName: by.name } : null, application: by ? null : { applicationIdentityType: 'bot', id: DEV_ENTRA.bot.clientId, displayName: botName() } },
      reactions: [], mentions: message.mentions ?? [], attachments: message.attachments.filter(a => a.contentType === 'reference').map(a => ({ id: a.id, contentType: a.contentType, contentUrl: a.contentUrl, content: null, name: a.name, thumbnailUrl: null })),
    }
    const name = action.fetches ? 'composeExtension/fetchTask' : 'composeExtension/submitAction'
    const sent = post(`invoke/${name}`, { ...activity(place, 'invoke', `f:${randomUUID()}`, person, message.root), name, value: { commandId: action.id, commandContext: 'message', ...(action.fetches ? {} : { data: {} }), messagePayload, context: { theme: 'default' } } })
    if (input.at_once === true) return { sent: bot.endpoint !== null }
    const answer = await sent
    const body = answer === null ? null : jsonOf(Buffer.from(answer.body))
    const task = isRecord(body) && isRecord(body.task) ? body.task : null
    // "{ "task": { "type": "message", "value": "Message to display" } }": https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/what-are-task-modules
    const client = answer?.status !== 200 ? 'Unable to reach the app. Try again.' : task?.type === 'message' ? `says: ${String(task.value)}` : task?.type === 'continue' ? 'opens a dialog' : 'shows nothing'
    return { ...outcome(answer), client }
  }

  /** What owners and members do with their teams and channels. A bot hears of it when the app is there. */
  function teamIn(input: Input, field = 'team'): Team {
    const asked = textIn(input, field).toLowerCase()
    const found = teams.find(t => t.name.toLowerCase() === asked || t.id === asked || t.groupId === asked)
    if (!found) throw new BadCommand(`there is no team ${JSON.stringify(asked.slice(0, 80))}: there is ${teams.map(t => t.name).join(', ')}`)
    return found
  }
  function channelIn(input: Input): Place {
    const asked = textIn(input, 'channel')
    const found = teams.flatMap(t => [...t.channels, ...(t.gone ?? [])]).find(c => c.id === asked || nameOf(c).toLowerCase() === asked.toLowerCase())
    if (!found) throw new BadCommand(`there is no channel ${JSON.stringify(asked.slice(0, 80))}: it is named as in Finance/Invoices`)
    return found
  }
  const NAMES = /[~#%&*{}+/\\:<>?|'"]/
  function newName(input: Input): string {
    const name = textIn(input, 'name').trim()
    if (name === '' || name.length > 50 || NAMES.test(name)) throw new BadCommand('a name has 1 to 50 characters, and none of ~ # % & * { } + / \\ : < > ? | \' "')
    return name
  }
  /** https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/subscribe-to-conversation-events: it is a message in the first channel of the team. */
  async function tells(team: Team, eventType: string, channel: Place | null = null) {
    const first = team.channels[0]!
    if (!team.installed || (channel?.kind && !channel.installed)) return { sent: false, why: 'the app is not there' }
    const owner = first.members.find(m => m.owner)?.person ?? first.members[0]!.person!
    return outcome(await post(eventType, { ...activity(first, 'conversationUpdate', `f:${randomUUID()}`, owner, null), channelData: { ...(channel ? { channel: { id: channel.id, name: channel.name } } : {}), team: teamNamed(team), eventType, tenant: { id: DEV_ENTRA.tenantId } } }))
  }
  const world: AppService['commands'] = {
    app_file: {
      takes: '{ base64 } somebody uploads the file of the app (a ZIP with manifest.json and its pictures) for the company. What it says holds from then on; teams that have the app already agree to new rights when it comes in again',
      run(input) {
        onlyFields(input, 'base64')
        if (!bot.ownApps) throw new BadCommand('the administrator of Teams does not let anybody upload an app of the company')
        app = readTeamsApp(Buffer.from(textIn(input, 'base64'), 'base64'), DEV_ENTRA.bot.clientId, app)
        bot = { ...bot, files: app.files, targeted: app.targeted }
        return app
      },
    },
    consent: {
      takes: '{ in: "Finance/General", rights } an owner of a team, or somebody of a chat, takes rights away that the app was given there, or gives them back: the names in rights are the ones that it has then',
      run(input) {
        onlyFields(input, 'in', 'rights')
        const place = [...places.values()].find(p => p.scope !== 'personal' && nameOf(p).toLowerCase() === textIn(input, 'in').toLowerCase())
        if (!place) throw new BadCommand('in is a group chat or a channel, such as Refunds or Finance/General')
        if (!Array.isArray(input.rights) || input.rights.some(r => typeof r !== 'string')) throw new BadCommand('rights is a list such as ["ChannelMessage.Read.Group"]')
        ;(place.team ?? place).consents = input.rights as string[]
        return { rights: consentsIn(place) }
      },
    },
    action: { takes: '{ person, id, command?, at_once? } a person takes a command of the app out of the menu of a message, by its title or id. client says what Teams shows then', run: act },
    person: {
      takes: '{ key, name, kind?: "colleague" | "guest" | "other_company" } one more person. Somebody of another company comes into a shared channel only',
      run(input) {
        onlyFields(input, 'key', 'name', 'kind')
        const key = textIn(input, 'key').trim().toLowerCase()
        const kind = textIn(input, 'kind', 'colleague')
        if (kind !== 'colleague' && kind !== 'guest' && kind !== 'other_company') throw new BadCommand('kind is colleague, guest or other_company')
        if (!/^[a-z0-9][a-z0-9 ._-]{0,59}$/.test(key) || newcomers.has(key) || PEOPLE.some(p => p.key === key)) throw new BadCommand('key is a new short name, such as dana')
        const made: Newcomer = { key, name: textIn(input, 'name'), email: `${key.replace(/[^a-z0-9]+/g, '-')}@${kind === 'other_company' ? 'northwind' : 'fabrikam'}.test`, outside: kind !== 'colleague', kind }
        newcomers.set(key, made)
        return { id: teamsUser(made), aad: entraId(made), tenant: kind === 'other_company' ? DEV_ENTRA.otherTenantId : DEV_ENTRA.tenantId, name: made.name }
      },
    },
    join: {
      takes: '{ person, in, leave? } a person comes into a team, a private or shared channel or a group chat, or leaves it',
      run(input) {
        onlyFields(input, 'person', 'in', 'leave')
        const person = personHere(input.person)
        const asked = textIn(input, 'in')
        const place = places.get(asked) ?? [...places.values()].find(p => p.scope !== 'personal' && nameOf(p).toLowerCase() === asked.toLowerCase())
        if (!place || place.scope === 'personal') throw new BadCommand('in is a group chat or a channel, such as Refunds or Finance/General')
        if (kindOf(person) === 'other_company' && place.kind !== 'shared') throw new BadCommand(`${person.name} is of another company: only a shared channel takes them`)
        for (const one of everybodyIn(place)) one.members = [...one.members.filter(m => m.person?.key !== person.key), ...(input.leave === true ? [] : [memberOf(person)])]
        return { members: place.members.length }
      },
    },
    team: {
      takes: '{ name, owner, channels? } a person makes a team, with a channel General and others',
      run(input) {
        onlyFields(input, 'name', 'owner', 'channels')
        const [owner, name] = [personHere(input.owner), newName(input)]
        if (teams.some(t => t.name.toLowerCase() === name.toLowerCase())) throw new BadCommand('there is a team with this name')
        const more = input.channels ?? []
        if (!Array.isArray(more)) throw new BadCommand('channels is a list of names')
        const made = teamFor(name, 'General', owner)
        for (const channel of more) channelFor(made, newName({ name: channel }), null, null)
        return { id: made.id, group_id: made.groupId, channels: made.channels.map(c => ({ id: c.id, name: c.name })) }
      },
    },
    channel: {
      takes: '{ team, name, kind?: "private" | "shared", people? } a channel more. people: who is in a private or a shared one, beside the owners of the team',
      async run(input) {
        onlyFields(input, 'team', 'name', 'kind', 'people')
        const [team, name] = [teamIn(input), newName(input)]
        const kind = input.kind === undefined ? null : textIn(input, 'kind')
        if (kind !== null && kind !== 'private' && kind !== 'shared') throw new BadCommand('kind is private or shared')
        const owners = team.channels[0]!.members.filter(m => m.owner)
        const more = Array.isArray(input.people) ? input.people.map(p => memberOf(personHere(p))) : []
        if (kind !== 'shared' && more.some(m => m.tenant)) throw new BadCommand('only a shared channel takes somebody of another company')
        const made = channelFor(team, name, kind, kind === null ? null : [...owners, ...more.filter(m => !owners.some(o => o.id === m.id))])
        return { id: made.id, name, ...(await tells(team, 'channelCreated', made)) }
      },
    },
    rename: {
      takes: '{ channel or team, name } a channel ("Finance/Invoices") or a team gets another name',
      async run(input) {
        onlyFields(input, 'channel', 'team', 'name')
        const name = newName(input)
        if (input.team !== undefined) {
          const team = teamIn(input)
          team.name = name
          return tells(team, 'teamRenamed')
        }
        const channel = channelIn(input)
        if (channel === channel.team!.channels[0]) throw new BadCommand('the first channel keeps its name')
        channel.name = name
        return tells(channel.team!, 'channelRenamed', channel)
      },
    },
    remove: {
      takes: '{ channel, undo? } somebody deletes a channel, or brings it back',
      async run(input) {
        onlyFields(input, 'channel', 'undo')
        const channel = channelIn(input)
        const team = channel.team!
        if (channel === team.channels[0]) throw new BadCommand('the first channel can not be deleted')
        const isThere = team.channels.includes(channel)
        if (isThere === (input.undo === true)) throw new BadCommand(isThere ? 'it is there' : 'it is deleted already')
        if (isThere) {
          team.channels = team.channels.filter(c => c !== channel)
          team.gone = [...(team.gone ?? []), channel]
          places.delete(channel.id)
        } else {
          team.gone = team.gone!.filter(c => c !== channel)
          team.channels.push(channel)
          places.set(channel.id, channel)
        }
        return tells(team, isThere ? 'channelDeleted' : 'channelRestored', channel)
      },
    },
    archive: {
      takes: '{ team, undo? } an owner puts a team away, or takes it back into use',
      async run(input) {
        onlyFields(input, 'team', 'undo')
        const team = teamIn(input)
        team.isArchived = input.undo !== true
        return tells(team, team.isArchived ? 'teamArchived' : 'teamUnarchived')
      },
    },
  }

  /** A person says yes or no to a file that the bot offers. */
  async function takeFile(input: Input) {
    onlyFields(input, 'person', 'id', 'accept')
    const person = personHere(input.person)
    const { place, message } = messageIn(input)
    const card = message.attachments.find(a => a.contentType === CARD.consent)
    const offer = offered.get(message.id)
    if (!card || !offer || !place.members.some(m => m.person?.key === person.key)) throw new BadCommand('that message offers no file to this person')
    if (offer.answered) throw new BadCommand('the person has answered already')
    if (typeof input.accept !== 'boolean') throw new BadCommand('accept is true or false')
    const content = card.content as Record<string, unknown>
    const name = String(card.name)
    const site = `/personal/${person.email.replace(/[@.]/g, '_')}`
    const uniqueId = randomUUID().toUpperCase()
    const contentUrl = `https://fabrikam-my.sharepoint.com${site}/Documents/Applications/${botName()}/${name}`
    const uploadInfo = () => ({
      contentUrl, name, uniqueId, fileType: /\.([^.]+)$/.exec(name)?.[1] ?? '', tenantId: DEV_ENTRA.tenantId,
      uploadUrl: microsoft().files.upload(site, (bytes) => {
        files.set(uniqueId, { name, type: typeOf(name), bytes })
        return { status: 201, body: { id: uniqueId, name, size: bytes.byteLength, webUrl: contentUrl, file: { mimeType: typeOf(name) } } }
      }, { opens: bot.fileTokens === 'required' ? 'bot' : 'url', minutes: 15 }).uploadUrl,
    })
    offer.answered = true
    const answer = await post(`invoke/fileConsent/${input.accept ? 'accept' : 'decline'}`, { ...activity(place, 'invoke', `f:${randomUUID()}`, person, message.root), name: 'fileConsent/invoke', replyToId: message.id, value: { type: 'fileUpload', action: input.accept ? 'accept' : 'decline', context: input.accept ? content.acceptContext : content.declineContext, ...(input.accept ? { uploadInfo: uploadInfo() } : {}) } })
    // The card is answered when the bot took the answer
    if (answer === null || answer.status < 200 || answer.status > 299) offer.answered = false
    return outcome(answer)
  }
  /** The client answers a card "sign in" by itself with a token of the person, where the company allows it. */
  async function exchange(place: Place, person: Person, message: Message): Promise<string> {
    const card = message.attachments.find(a => a.contentType === CARD.oauth)?.content as Record<string, unknown>
    const resource = card.tokenExchangeResource
    if (!bot.sso) return 'shows the button: the company does not allow the sign-in without a second password'
    if (!isRecord(resource) || resource.uri !== `api://botid-${DEV_ENTRA.bot.clientId}`) return 'shows the button: the card names no tokenExchangeResource with the address of the app'
    const answer = await post('invoke/signin/tokenExchange', { ...activity(place, 'invoke', `f:${randomUUID()}`, person, message.root), name: 'signin/tokenExchange', replyToId: message.id, value: { id: resource.id, connectionName: card.connectionName, token: microsoft().entra.tokenForBot(person) } })
    return answer?.status === 200 ? 'hides the card: the person is signed in' : 'shows the button: the bot did not take the token'
  }

  // ── What the bot calls ────────────────────────────────────────────────────────────────────────────────────────────

  const problem = (error: No, headers: Record<string, string> = {}): Answer => ({ status: error.status, headers: { 'x-correlating-operationid': randomUUID(), ...headers }, body: { error: { code: error.code, message: error.message, ...error.more } } })
  const given = (status: number, body: unknown): Answer => ({ status, headers: { 'x-correlating-operationid': randomUUID() }, body })
  const bad = (message: string) => new No(400, 'Bad Argument', message)

  function signedIn(call: AppCall): void {
    const token = tokenOf(call)
    const found = microsoft().entra.grants.look(token)
    if (typeof found === 'string') throw new No(401, 'Unauthorized', 'Authorization has been denied for this request.')
    if (found.grant.audience !== BOT_API || found.grant.person !== null) throw new No(401, 'Unauthorized', 'Authorization has been denied for this request.')
    if (found.grant.clientId !== DEV_ENTRA.bot.clientId) throw new No(401, 'BotNotRegistered', 'No registration found for this bot.')
    if (bot.disabled) throw new No(403, 'BotDisabledByAdmin', 'The tenant admin disabled this bot.')
  }
  /** The conversation of an address: a channel may carry the first message of a thread. */
  function conversation(id: string): { place: Place; root: string | null } {
    const [plain, root] = id.split(';messageid=') as [string, string | undefined]
    const place = places.get(plain)
    if (!place) throw new No(404, 'ConversationNotFound', 'Conversation not found.')
    if (!place.installed) throw new No(403, 'BotNotInConversationRoster', 'The bot is not part of the conversation roster.')
    if (place.scope === 'personal' && blocked.has(place.members[0]!.person!.key)) throw new No(403, 'ConversationBlockedByUser', 'User blocked the conversation with the bot.')
    if (root !== undefined && (place.scope !== 'channel' || !place.messages.some(m => m.id === root))) throw new No(404, 'ConversationNotFound', 'Conversation not found.')
    return { place, root: root ?? null }
  }
  function limited(key: string, limits: readonly (readonly [number, number])[]): void {
    for (const [most, seconds] of limits) {
      const wait = around.limits.take(`teams/${key}/${seconds}`, most, most / seconds)
      if (wait !== null) throw Object.assign(new No(429, 'Throttled', 'Too many requests.'), { wait })
    }
  }
  const SENDS = [[7, 1], [8, 2], [60, 30], [1800, 3600]] as const
  const READS = [[14, 1], [16, 2], [120, 30], [3600, 3600]] as const

  /** "The 100 KB size limitation doesn't include base64 encoded images" */
  const sizeOf = (body: unknown) => Buffer.byteLength(JSON.stringify(body, (_key, value: unknown) => (typeof value === 'string' && value.startsWith('data:image/') ? '' : value)), 'utf16le')

  /** What is wrong with a message of the bot, or nothing. */
  function check(body: Record<string, unknown>, place: Place): { text: string; attachments: Record<string, unknown>[]; entities: Record<string, unknown>[] } {
    if (body.type !== 'message' && body.type !== 'typing') throw bad(`Activity of type ${JSON.stringify(body.type ?? null)} can not be sent: it is message or typing`)
    const text = body.text ?? ''
    const attachments = body.attachments ?? []
    const entities = body.entities ?? []
    if (typeof text !== 'string' || !Array.isArray(attachments) || !Array.isArray(entities) || [...attachments, ...entities].some(one => !isRecord(one))) throw bad('text is a text, attachments and entities are lists of objects')
    if (body.textFormat !== undefined && !['plain', 'markdown', 'xml'].includes(String(body.textFormat))) throw bad('textFormat is plain, markdown or xml')
    if (sizeOf(body) > LARGEST) throw new No(413, 'MessageSizeTooBig', 'Message size too large.')
    if (body.type === 'message' && text === '' && attachments.length === 0) throw bad('Activity must include non empty text field or at least 1 attachment')
    for (const attachment of attachments as Record<string, unknown>[]) {
      const type = attachment.contentType
      if (type === CARD.adaptive) {
        const wrong = cardProblem(attachment.content)
        if (wrong !== null) throw bad(`Bot card is not valid: ${wrong}`)
      } else if (type === CARD.oauth) {
        if (place.scope === 'channel') throw bad('Sign-in without a second password is not supported in a channel')
        if (!isRecord(attachment.content) || typeof attachment.content.connectionName !== 'string') throw bad('The content of an OAuth card has a connectionName')
      } else if (type === CARD.consent) {
        if (place.scope !== 'personal' || !bot.files) throw bad('File consent cards are supported in personal chats of an app with supportsFiles only')
        if (typeof attachment.name !== 'string' || !isRecord(attachment.content) || typeof attachment.content.sizeInBytes !== 'number') throw bad('A file consent card has a name, and a content with sizeInBytes')
      } else if (type === CARD.info) {
        if (typeof attachment.contentUrl !== 'string' || typeof attachment.name !== 'string' || !isRecord(attachment.content) || typeof attachment.content.uniqueId !== 'string') throw bad('A file information card has a contentUrl, a name, and a content with uniqueId and fileType')
        if (!files.has(attachment.content.uniqueId)) throw bad('A file information card names a file that was uploaded')
      } else if (typeof type !== 'string' || !(OTHER_CARDS.includes(type) || type.startsWith('image/'))) throw bad(`Unknown attachment type ${String(type).slice(0, 100)}`)
    }
    for (const entity of entities as Record<string, unknown>[]) {
      if (entity.type !== 'mention') continue
      // "The text field in the mention entity must match the exact text in the message body"
      if (!isRecord(entity.mentioned) || typeof entity.mentioned.id !== 'string' || typeof entity.text !== 'string') throw bad('A mention has a text and mentioned with an id')
      if (!text.includes(entity.text) && !JSON.stringify(attachments).includes(JSON.stringify(entity.text).slice(1, -1))) throw bad('The text of a mention is not in the text of the message')
    }
    return { text, attachments: attachments as Record<string, unknown>[], entities: entities as Record<string, unknown>[] }
  }

  /** Text that grows: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/streaming-ux */
  function streamed(place: Place, body: Record<string, unknown>, info: Record<string, unknown>, root: string | null): Answer {
    const no = (message: string) => new No(403, 'ContentStreamNotAllowed', message)
    const text = typeof body.text === 'string' ? body.text : ''
    const kind = info.streamType
    if (kind !== 'informative' && kind !== 'streaming' && kind !== 'final') throw new No(400, 'BadRequest', 'streamType is informative, streaming or final')
    if ((kind === 'final') !== (body.type === 'message')) throw new No(400, 'BadRequest', 'Only the final activity of a stream is a message; the others are typing')
    const user = [...place.messages].reverse().find(m => m.by !== null)
    if (place.scope !== 'personal' && typeof body.replyToId !== 'string') throw new No(400, 'BadRequest', 'replyToId is required outside of a chat with one person')
    if (info.streamId === undefined) {
      if (kind === 'final') throw new No(400, 'BadRequest', 'streamId is required for the final activity')
      if (info.streamSequence !== 1) throw new No(400, 'BadRequest', 'streamSequence begins with 1')
      if (text === '') throw new No(400, 'BadRequest', 'Start streaming activities should include text')
      limited(`${place.id}/sends`, SENDS)
      const id = messageId()
      streams.set(id, { id, sequence: 1, text: kind === 'streaming' ? text : '', at: now().getTime(), closed: false, writing: kind === 'streaming', place: place.id })
      add(place, { id, by: null, text, root: root ?? user?.root ?? id, replyTo: typeof body.replyToId === 'string' ? body.replyToId : null })
      return given(201, { id })
    }
    const stream = streams.get(String(info.streamId))
    const message = place.messages.find(m => m.id === info.streamId)
    if (!stream || stream.place !== place.id || !message) throw new No(400, 'BadRequest', 'The streamId is not one of this conversation')
    if (stream.closed) throw no('Content stream is not allowed on an already completed streamed message')
    if (stream.at + STREAM_MS <= now().getTime()) {
      stream.closed = true
      throw no('Content stream finished due to exceeded streaming time.')
    }
    if (kind === 'final') {
      if (info.streamSequence !== undefined) throw new No(400, 'BadRequest', 'streamSequence is not set in the final activity')
      const checked = check(body, place)
      if (!checked.text.startsWith(stream.text)) throw no('Request streamed content should contain the previously streamed content')
      stream.closed = true
      message.text = checked.text
      message.attachments = checked.attachments
      message.entities = checked.entities.filter(e => e.type !== 'streaminfo')
      return given(202, {})
    }
    if (typeof info.streamSequence !== 'number' || !Number.isInteger(info.streamSequence)) throw new No(400, 'BadRequest', 'streamSequence is a whole number that grows')
    if (sizeOf(body) > LARGEST) throw no('Message size too large')
    if (info.streamSequence <= stream.sequence) return given(202, { error: { code: 'ContentStreamSequenceOrderPreConditionFailed', message: 'PreCondition failed exception when processing streaming activity.' } })
    if (kind === 'streaming' && !text.startsWith(stream.text)) throw no('Request streamed content should contain the previously streamed content')
    limited(`stream/${stream.id}`, [[2, 2]])
    stream.sequence = info.streamSequence
    // "Once you begin sending message content, do not send any further informative updates, as they will not be displayed"
    if (kind === 'streaming') {
      stream.writing = true
      stream.text = text
    }
    if (kind === 'streaming' || !stream.writing) message.text = text
    return given(202, {})
  }

  function send(id: string, body: Record<string, unknown>, replyTo: string | null, targeted: boolean): Answer {
    const { place, root } = conversation(id)
    const parent = replyTo === null ? null : place.messages.find(m => m.id === replyTo && !m.deleted)
    if (parent === undefined) throw new No(404, 'ActivityNotFoundInConversation', 'Conversation not found.')
    const info = (Array.isArray(body.entities) ? body.entities : []).find(e => isRecord(e) && String(e.type).toLowerCase() === 'streaminfo') as Record<string, unknown> | undefined
    const thread = root ?? (place.scope === 'channel' ? parent?.root : undefined) ?? null
    // "agents can't post messages or Adaptive Cards in private channel conversations". Not documented: the code
    if (place.kind === 'private') throw new No(403, 'Forbidden', 'The bot can not write in a private channel.')
    if (info) return streamed(place, body, info, thread)
    const checked = check(body, place)
    limited('app', [[50, 1]])
    limited(`${place.id}/sends`, SENDS)
    if (body.type === 'typing') return given(201, { id: messageId() })
    let only: Person | null = null
    if (targeted) {
      if (place.scope === 'personal') throw new No(400, 'Bad Argument', 'A targeted message goes to a group chat or a channel')
      const recipient = isRecord(body.recipient) ? body.recipient.id : undefined
      if (typeof recipient !== 'string') throw new No(400, 'Bad Argument', 'The recipient of a targeted message is missing.')
      const member = place.members.find(m => m.id === recipient)
      if (!member) throw new No(400, 'Bad Argument', 'The recipient is not a member of the conversation.')
      only = member.person
    }
    // an answer in a channel belongs to the first message of its thread, for Microsoft Graph too
    const of = { by: null, entities: checked.entities, only, replyTo: place.scope === 'channel' && thread !== null ? thread : replyTo, ...(thread === null ? {} : { root: thread }) }
    const card = checked.attachments.find(a => a.contentType === CARD.consent)
    // "Teams splits this activity into two separate activities. As the activity is split, you do not receive the message ID in response"
    if (checked.text !== '' && checked.attachments.length > 0) {
      add(place, { ...of, text: checked.text })
      const second = add(place, { ...of, text: '', attachments: checked.attachments })
      if (card) offered.set(second.id, { answered: false })
      return given(201, {})
    }
    const message = add(place, { ...of, text: checked.text, attachments: checked.attachments })
    if (card) offered.set(message.id, { answered: false })
    const signIn = checked.attachments.some(a => a.contentType === CARD.oauth)
    const person = only ?? (place.scope === 'personal' ? place.members[0]!.person : (parent?.by ?? [...place.messages].reverse().find(m => m.by !== null)?.by ?? null))
    if (signIn && person) around.later(async () => {
      message.note = await exchange(place, person, message)
    }, 0)
    return given(201, { id: message.id })
  }

  function own(place: Place, id: string): Message {
    const message = place.messages.find(m => m.id === id && !m.deleted)
    if (!message || (message.only !== null && message.at + DAY <= now().getTime())) throw new No(404, 'ActivityNotFoundInConversation', 'Conversation not found.')
    // "An agent can't update or delete messages sent by the user in Microsoft Teams"
    if (message.by !== null) throw new No(403, 'NotEnoughPermissions', 'A bot can only change its own messages.')
    return message
  }

  const memberShown = (m: Member) => {
    const [given, ...rest] = m.name.split(' ')
    return { id: m.id, name: m.name, aadObjectId: m.oid, objectId: m.oid, givenName: given, surname: rest.join(' '), email: m.email, userPrincipalName: m.person ? principalOf(m.person) : m.email, tenantId: m.tenant ?? DEV_ENTRA.tenantId, userRole: m.guest ? 'guest' : 'user' }
  }

  /** A new conversation: with one person, or a new thread in a channel. */
  function create(body: Record<string, unknown>): Answer {
    limited('create', SENDS)
    const data = isRecord(body.channelData) ? body.channelData : {}
    const tenant = typeof body.tenantId === 'string' ? body.tenantId : isRecord(data.tenant) ? data.tenant.id : undefined
    const channel = isRecord(data.channel) ? data.channel.id : data.teamsChannelId
    if (body.isGroup === true || channel !== undefined) {
      const place = places.get(String(channel))
      if (!place || place.scope !== 'channel') throw new No(404, 'ConversationNotFound', 'Conversation not found.')
      if (!isRecord(body.activity)) throw bad('Incorrect conversation creation parameters: a new thread in a channel begins with an activity')
      const answer = send(place.id, body.activity, null, false)
      const id = (answer.body as { id?: string }).id
      return given(201, { id: `${place.id};messageid=${id}`, activityId: id })
    }
    if (tenant === undefined) throw bad('Incorrect conversation creation parameters: the tenant is missing')
    if (tenant !== DEV_ENTRA.tenantId) throw new No(403, 'ForbiddenOperationException', 'The bot is not allowed in this tenant.')
    const members = Array.isArray(body.members) ? body.members : []
    if (members.length !== 1 || !isRecord(members[0]) || typeof members[0].id !== 'string') throw bad('Bot can start a conversation with one member only')
    const { id } = members[0]
    const everybody = [...PEOPLE, ...newcomers.values()]
    const byPair = everybody.find(p => teamsUser(p) === id)
    const person = byPair ?? everybody.find(p => entraId(p) === id)
    if (!person) throw new No(403, 'ForbiddenOperationException', 'Failed to decrypt pairwise id')
    const place = personal(person)
    // "Your app must be installed for the person" before it can write to them first; with the id that a team or a chat gives of its member, the app there is enough
    if (byPair && !place.installed && [...places.values()].some(p => p.scope !== 'personal' && p.installed && p.members.some(m => m.id === id))) place.installed = true
    if (!place.installed) throw new No(403, 'ForbiddenOperationException', "The bot is not installed in user's personal scope")
    const answer = isRecord(body.activity) ? send(place.id, body.activity, null, false) : null
    return given(201, { id: place.id, ...(answer ? { activityId: (answer.body as { id?: string }).id } : {}) })
  }

  function connector(call: AppCall): Answer {
    signedIn(call)
    // `/emea/<tenant>/v3/…`: what the serviceUrl of a message says; `/teams/v3/…`: "one of the global service URLs"
    const found = /^\/(?:teams|[a-z]+\/([^/]+))(\/v3\/.*)$/.exec(call.path)
    if (!found || (found[1] ?? DEV_ENTRA.tenantId) !== DEV_ENTRA.tenantId) throw new No(404, 'ServiceError', 'The address does not begin with the serviceUrl of a message.')
    const path = found[2]!
    const parsed = ['POST', 'PUT'].includes(call.method) ? jsonOf(call.body) : {}
    if (!isRecord(parsed)) throw bad('Activity could not be parsed: the body is a JSON object')
    const body = parsed
    const on = (method: string, pattern: string) => (call.method === method ? partsOf(path, pattern) : null)
    const targeted = call.query.get('isTargetedActivity') === 'true'
    if (call.method !== 'GET' && crowded > 0) {
      crowded--
      throw new No(412, 'PreconditionFailed', 'Precondition failed, please try again.')
    }
    let p: Record<string, string> | null
    if (on('POST', '/v3/conversations')) return create(body)
    if ((p = on('POST', '/v3/conversations/{id}/activities'))) return send(p.id!, body, typeof body.replyToId === 'string' && places.get(p.id!.split(';')[0]!)?.messages.some(m => m.id === body.replyToId) ? body.replyToId : null, targeted)
    if ((p = on('POST', '/v3/conversations/{id}/activities/{activity}'))) return send(p.id!, body, p.activity!, targeted)
    if ((p = on('PUT', '/v3/conversations/{id}/activities/{activity}'))) {
      const { place } = conversation(p.id!)
      const message = own(place, p.activity!)
      if (message.only !== null && body.recipient !== undefined && targeted) throw new No(400, 'Bad Argument', 'The recipient of a targeted message can not be changed.')
      const checked = check(body, place)
      if (body.type !== 'message') throw bad('A message is replaced by a message')
      limited(`${place.id}/sends`, SENDS)
      Object.assign(message, { text: checked.text, attachments: checked.attachments, entities: checked.entities, edited: true, earlier: [...(message.earlier ?? []), message.attachments].slice(-EARLIER_KEPT) })
      delete message.note
      return given(200, { id: message.id })
    }
    if ((p = on('DELETE', '/v3/conversations/{id}/activities/{activity}'))) {
      own(conversation(p.id!).place, p.activity!).deleted = true
      return given(200, undefined)
    }
    if ((p = on('GET', '/v3/conversations/{id}/pagedmembers'))) {
      const { place } = conversation(p.id!)
      limited(`${place.id}/reads`, READS)
      const asked = Number(call.query.get('pageSize') ?? 200)
      if (!Number.isInteger(asked) || asked < 1) throw bad('pageSize is a whole number')
      const size = Math.min(500, Math.max(50, asked), call.pageSize ?? Infinity)
      const cursor = call.query.get('continuationToken')
      const from = cursor === null ? 0 : Number(/^from:(\d+)$/.exec(Buffer.from(cursor, 'base64').toString())?.[1] ?? NaN)
      if (!Number.isInteger(from) || from > place.members.length) throw bad('Invalid continuation token')
      return given(200, { ...(from + size < place.members.length ? { continuationToken: Buffer.from(`from:${from + size}`).toString('base64') } : {}), members: place.members.slice(from, from + size).map(memberShown) })
    }
    if ((p = on('GET', '/v3/conversations/{id}/members'))) {
      const { place } = conversation(p.id!)
      limited(`${place.id}/reads`, READS)
      return given(200, place.members.map(memberShown))
    }
    if ((p = on('GET', '/v3/conversations/{id}/members/{member}'))) {
      const { place } = conversation(p.id!)
      limited(`${place.id}/reads`, READS)
      const member = place.members.find(m => m.id === p!.member || m.oid === p!.member || (m.person ? principalOf(m.person) : m.email) === p!.member)
      if (!member) throw new No(404, 'MemberNotFoundInConversation', 'Member not found in conversation.')
      return given(200, memberShown(member))
    }
    if ((p = on('GET', '/v3/teams/{id}')) || (p = on('GET', '/v3/teams/{id}/conversations'))) {
      const team = teams.find(t => t.id === p!.id)
      if (!team) throw new No(404, 'ConversationNotFound', 'Team not found.')
      if (!team.installed) throw new No(403, 'BotNotInConversationRoster', 'The bot is not part of the conversation roster.')
      // The first channel has no name here: the client writes "General" in the language of the person
      return given(200, path.endsWith('/conversations') ? { conversations: team.channels.filter(c => c.installed).map((c, i) => ({ id: c.id, ...(i > 0 && { name: c.name }), type: c.kind ?? 'standard' })) } : { id: team.id, name: team.name, aadGroupId: team.groupId, channelCount: team.channels.length, memberCount: team.channels[0]!.members.length })
    }
    if ((p = on('GET', '/v3/attachments/{id}')) || (p = on('GET', '/v3/attachments/{id}/views/{view}'))) {
      const image = images.get(p.id!)
      if (!image) throw new No(404, 'ServiceError', 'The attachment was not found.')
      return p.view === undefined ? given(200, { name: image.name, type: image.type, views: [{ viewId: 'original', size: image.bytes.byteLength }] }) : { status: 200, headers: { 'content-type': image.type }, body: image.bytes }
    }
    throw new No(404, 'ServiceError', `There is no ${call.method} ${decoded(path).slice(0, 100)}`)
  }

  const metadata = (path: string): Answer => {
    const right = signs ?? keys().right
    if (path === '/v1/.well-known/openidconfiguration') return { status: 200, body: { issuer: BOT_API, authorization_endpoint: 'https://invalid.botframework.com', jwks_uri: `${at(METADATA_HOST)}/v1/.well-known/keys`, id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['private_key_jwt'] } }
    // The second one is a key that signs for other channels, so a message of Teams is not to be taken with it
    if (path === '/v1/.well-known/keys') return { status: 200, body: { keys: [jwkOf(right, { endorsements: ['msteams', 'webchat', 'directline'] }), { ...jwkOf(right, { endorsements: ['telegram'] }), kid: `${right.kid}-other`, x5t: `${right.kid}-other` }] } }
    return { status: 404 }
  }

  return {
    name: 'teams',
    label: 'Microsoft Teams, for a bot',
    hosts: [SERVICE_HOST, METADATA_HOST],
    rooms: { teams: () => teams, consents: consentsIn, chats: () => [...places.values()].filter(p => p.scope === 'groupChat'), chat, team: teamFor, channel: channelFor, memberOf, write, add },
    handle(call) {
      if (call.host === METADATA_HOST) return call.method === 'GET' ? metadata(call.path) : { status: 405 }
      try {
        return connector(call)
      } catch (error) {
        if (error instanceof No) return problem(error, 'wait' in error ? { 'retry-after': String(error.wait) } : {})
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'token_ended') {
        microsoft().entra.grants.end(tokenOf(call))
        return problem(new No(401, 'Unauthorized', 'Authorization has been denied for this request.'))
      }
      if (kind === 'limit_429') return problem(new No(429, 'Throttled', 'Too many requests.'), { 'retry-after': String(retryAfter) })
      // "In addition to error code 429, retry error codes 412, 502, and 504"
      return problem(new No(502, 'ServiceError', 'The service could not do it (ordered).'))
    },
    state: () => ({
      bot: { ...bot, messaging_endpoint: bot.endpoint },
      app,
      teams: teams.map(t => ({ id: t.id, group_id: t.groupId, name: t.name, installed: t.installed, consents: t.consents ?? [], archived: t.isArchived === true })),
      conversations: [...places.values()].map(p => ({
        id: p.id, name: nameOf(p), scope: p.scope, person: p.scope === 'personal' ? p.members[0]!.person!.key : null, installed: p.installed, members: p.members.length,
        messages: p.messages.map(m => ({ id: m.id, from: m.by?.key ?? 'bot', text: m.text, ...(m.attachments.length > 0 ? { attachments: m.attachments } : {}), ...(m.entities.length > 0 ? { entities: m.entities } : {}), root: m.root, ...(m.only ? { only: m.only.key } : {}), edited: m.edited, deleted: m.deleted, ...(m.note ? { client: m.note } : {}), ...(streams.has(m.id) ? { stream: streams.get(m.id)!.closed ? 'closed' : 'open' } : {}) })),
      })),
      files: [...files].map(([id, f]) => ({ unique_id: id, name: f.name, size: f.bytes.byteLength, sha256: createHash('sha256').update(f.bytes).digest('hex') })),
      blocked: [...blocked],
    }),
    signIns: () => ({ app_id: DEV_ENTRA.bot.clientId, app_password: DEV_ENTRA.bot.clientSecret, tenant_id: DEV_ENTRA.tenantId, openid_metadata: `${at(METADATA_HOST)}/v1/.well-known/openidconfiguration`, service_url: serviceUrl(), token: `${at('login.microsoftonline.com')}/${DEV_ENTRA.tenantId}/oauth2/v2.0/token with the scope ${BOT_API}/.default` }),
    commands: {
      ...world,
      bot: {
        takes: '{ messaging_endpoint?, all_messages?, supports_files?, file_tokens?: "required" | "not_yet", sign_in_without_password?, targeted_messages?, disabled?, own_apps?, new_keys?: true } enters where the bot is reached, and what its manifest and the administrator say. own_apps: whether somebody may upload an app of the company. new_keys: Microsoft signs with another key from now on',
        run(input) {
          onlyFields(input, 'messaging_endpoint', 'all_messages', 'supports_files', 'file_tokens', 'sign_in_without_password', 'targeted_messages', 'disabled', 'own_apps', 'new_keys')
          if (input.new_keys === true) signs = makeKey()
          const on = (field: string, now: boolean) => {
            if (input[field] !== undefined && typeof input[field] !== 'boolean') throw new BadCommand(`${field} is true or false`)
            return (input[field] as boolean | undefined) ?? now
          }
          if (input.file_tokens !== undefined && input.file_tokens !== 'required' && input.file_tokens !== 'not_yet') throw new BadCommand('file_tokens is required (from 1 March 2027 on) or not_yet')
          bot = {
            endpoint: input.messaging_endpoint === undefined ? bot.endpoint : input.messaging_endpoint === null ? null : appAddress(input.messaging_endpoint, 'messaging_endpoint'),
            allMessages: on('all_messages', bot.allMessages), files: on('supports_files', bot.files), fileTokens: (input.file_tokens as 'required' | undefined) ?? bot.fileTokens, sso: on('sign_in_without_password', bot.sso), targeted: on('targeted_messages', bot.targeted), disabled: on('disabled', bot.disabled), ownApps: on('own_apps', bot.ownApps),
          }
          return { ...bot }
        },
      },
      say: { takes: `{ person, text, in?: "personal" | "Refunds" | "Finance/General", mention?, files?, reply_to?, private?, at?, at_once?, forged? } a person writes to the bot. mention: false leaves the mention out; private: only the bot sees it; at: when it was written, now without it; at_once: does not wait for the answer; forged: ${FORGED.join(', ')}`, run: say },
      edit: { takes: '{ person, id, text } a person changes their message', run: input => changed(input, 'edit') },
      delete: { takes: '{ person, id } a person deletes their message, or an owner of a team one of the bot', run: input => changed(input, 'delete') },
      undelete: { takes: '{ person, id } a person brings a deleted message back', run: input => changed(input, 'undelete') },
      press: { takes: '{ person, id, button, inputs?, before?, data? } a person presses a button of a card, by its title, id or verb. before: also one that was there before the bot changed the card, because the person looks at it still; data: of several with one title, the one that sends this', run: press },
      file: { takes: '{ person, id, accept } a person says yes or no to a file that the bot offers', run: takeFile },
      install: {
        takes: '{ person, in?, remove?, by_itself? } a person installs the app for themselves, in a group chat or in a team, or takes it out. by_itself: Teams installs it without them (backgroundInstall), as it does for whoever writes to an app that is not there yet',
        async run(input) {
          onlyFields(input, 'person', 'in', 'remove', 'by_itself')
          const person = personHere(input.person)
          const place = placeIn(input, person)
          return { conversation: place.id, ...outcome(await installIn(place, person, input.remove !== true, input.by_itself === true)) }
        },
      },
      block: {
        takes: '{ person, on?: false } a person blocks the bot',
        run(input) {
          onlyFields(input, 'person', 'on')
          const person = personHere(input.person)
          if (input.on === false) blocked.delete(person.key)
          else blocked.add(person.key)
          return { blocked: [...blocked] }
        },
      },
      crowded: {
        takes: '{ times? } the next calls that write get 412 PreconditionFailed: others changed the same conversation at the same moment',
        run(input) {
          onlyFields(input, 'times')
          const times = input.times ?? 1
          if (typeof times !== 'number' || !Number.isInteger(times) || times < 0 || times > 1000) throw new BadCommand('times is a whole number from 0 to 1000')
          crowded = times
        },
      },
      react: {
        takes: '{ person, id, reaction?: "like", remove? } a person reacts to a message of the bot',
        async run(input) {
          onlyFields(input, 'person', 'id', 'reaction', 'remove')
          const person = personHere(input.person)
          const { place, message } = messageIn(input)
          if (message.by !== null) throw new BadCommand('the bot hears of reactions to its own messages only')
          return outcome(await post('messageReaction', { ...activity(place, 'messageReaction', `f:${messageId()}`, person, message.root), [input.remove === true ? 'reactionsRemoved' : 'reactionsAdded']: [{ type: textIn(input, 'reaction', 'like') }], replyToId: message.id }))
        },
      },
      members: {
        takes: '{ in, people } so many people are in a group chat or a team, made up beyond the ones of the company: { "in": "Finance/General", "people": 300 }',
        run(input) {
          onlyFields(input, 'in', 'people')
          const asked = textIn(input, 'in')
          const place = [...places.values()].find(p => p.scope !== 'personal' && nameOf(p).toLowerCase() === asked.toLowerCase())
          if (!place) throw new BadCommand(`there is no place ${JSON.stringify(asked.slice(0, 80))}`)
          if (typeof input.people !== 'number' || !Number.isInteger(input.people) || input.people < 1 || input.people > 10_000) throw new BadCommand('people is a whole number from 1 to 10000')
          const real = place.members.filter(m => m.person)
          const more = Array.from({ length: Math.max(0, input.people - real.length) }, (_, i): Member => {
            const name = `Person ${String(i + 1).padStart(4, '0')}`
            return { id: `29:1${createHash('sha256').update(name).digest('base64url')}`, name, email: `person-${i + 1}@fabrikam.test`, oid: uuidOf(`teams/${name}`), person: null, guest: false }
          })
          for (const one of everybodyIn(place)) one.members = [...real, ...more]
          return { members: place.members.length }
        },
      },
      guest: {
        takes: '{ person, in } a guest of the company comes into a team or a group chat',
        run(input) {
          onlyFields(input, 'person', 'in')
          const person = personHere(input.person)
          if (!microsoft().entra.isGuest(person)) throw new BadCommand(`${person.name} is no guest of this company: POST /_dev/microsoft/guest invites them`)
          const place = [...places.values()].find(p => p.scope !== 'personal' && nameOf(p).toLowerCase() === textIn(input, 'in').toLowerCase())
          if (!place) throw new BadCommand('in is a group chat or a channel, such as Refunds or Finance/General')
          for (const one of everybodyIn(place)) if (!one.members.some(m => m.person?.key === person.key)) one.members = [...one.members, memberOf(person)]
          return { members: place.members.length }
        },
      },
    },
    messages(): ShownMessage[] {
      return [...places.values()].flatMap(p => p.messages.filter(m => !m.deleted).map(m => ({ at: new Date(m.at).toISOString(), from: m.by?.name ?? botName(), place: p.scope === 'personal' ? `chat with ${p.name}` : nameOf(p), text: m.text || (m.attachments.length > 0 ? `[${m.attachments.map(a => String(a.contentType).split('.').at(-1)).join(', ')}]` : ''), more: m.id }))).sort((a, b) => a.at.localeCompare(b.at))
    },
    guide: {
      follows: [
        'https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication',
        'https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/targeted-messages',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/streaming-ux',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/authentication/bot-sso-overview',
        'https://learn.microsoft.com/en-us/adaptive-cards/authoring-cards/universal-action-model',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/resources/schema/manifest-schema',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/grant-resource-specific-consent',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-messages-for-bots-and-agents',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/build-apps-for-shared-private-channels',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/define-action-command',
        'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages',
      ],
      read: '2026-12-28',
      notPlayed: [
        'the token service of the Bot Framework (token.botframework.com): a bot takes the token of the person from the call signin/tokenExchange', 'a dialog that a command opens, a search command, tabs and meetings', 'a check of the file of an app against the whole schema: it reads what decides how the bot is reached. Without a file `bot` says what its manifest would',
        'the approval of an app by an administrator, its rules for who may agree to rights in a team, and an upgrade of an app that is there already: it is taken out and comes in again', 'a shared channel in the teams of others, tags', 'threads in chats, which are a preview',
        'whether Teams sends a message again when the bot does not answer in 15 seconds: no document says so, and the fault `sent_twice` plays it',
      ],
      refusals: [
        { what: 'A message of the bot in a private channel', answer: '403', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-and-group-conversations' },
        { what: 'A first message to a person who does not have the app, with their number of the company. With the one that a team gives of its member it goes', answer: '403 ForbiddenOperationException', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages' },
        { what: 'A call without a token, with one that ran out, or with one for something else', answer: '401', document: 'https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication#bot-to-connector' },
        { what: 'A conversation in which the app is not installed', answer: '403 BotNotInConversationRoster', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability#status-codes-from-agent-conversational-apis' },
        { what: 'A person who blocked the bot, or an administrator who turned it off', answer: '403 ConversationBlockedByUser or BotDisabledByAdmin', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability#status-codes-from-agent-conversational-apis' },
        { what: 'A message of more than 100 KB in UTF-16', answer: '413 MessageSizeTooBig', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/format-your-bot-messages' },
        { what: 'More than 7 messages in a second in one conversation, 60 in 30 seconds, or 1,800 in an hour', answer: '429 Throttled with Retry-After', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit#per-agent-per-thread-limit' },
        { what: 'A change of a message that a person wrote, or that is gone', answer: '403 or 404 ActivityNotFoundInConversation', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability#update-and-delete-messages-sent-from-agent' },
        { what: 'A stream whose text does not contain the text before, that is closed, or that is older than 10 minutes', answer: '403 ContentStreamNotAllowed', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/streaming-ux#response-codes' },
        { what: 'A targeted message without a recipient, or to somebody who is not there', answer: '400 Bad Argument', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/targeted-messages#handle-errors' },
        { what: 'The address of a file with a token that was got with a secret, or without one (as from 1 March 2027 on)', answer: '401', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4#authenticate-bot-file-requests' },
        { what: 'A card with a version above 1.5, with an unknown element, or Action.Execute below 1.4', answer: '400 Bad Argument', document: 'https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/universal-actions-for-adaptive-cards/work-with-universal-actions-for-adaptive-cards' },
      ],
    },
    reset: start,
  }
}
