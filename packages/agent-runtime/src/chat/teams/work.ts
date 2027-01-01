/**
 * A bot in Microsoft Teams that works on tasks with people in the threads of channels (Cowork, DOR-6), and is no agent that somebody asks: what names it,
 * what is written below without its name, the menu of a message, and what becomes of teams and channels.
 *
 * What Teams does in another way than Slack, and what comes of it here:
 *
 * - A bot comes into a whole team, not into one channel. So an event of a team says how all of its channels are now (`ChannelEvent.whole`).
 * - What stands above a message, and what is written without its name, is given only where an owner of the team has agreed to `ChannelMessage.Read.Group`.
 *   Without it the bot has the message that names it, and says so (`limits`).
 * - In a private channel a bot hears its name and may write nothing. It answers in the person's own chat.
 * - A document of a channel lies in SharePoint. It is read only out of the folder of this channel: an address that somebody writes into a message could
 *   lead to a file that they may not open themselves.
 *
 * Read on 31 December 2026: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-messages-for-bots-and-agents,
 * .../bots/how-to/conversations/subscribe-to-conversation-events, .../build-apps-for-shared-private-channels,
 * .../messaging-extensions/how-to/action-commands/define-action-command and https://learn.microsoft.com/en-us/graph/teams-proactive-messaging
 */
import { createHash } from 'node:crypto'
import { newestOf, saidAbove } from '../above.ts'
import { addressOf, fieldName, type Json, listIn, objectIn, wordIn } from '../calls.ts'
import { type ChannelEvent, ChannelProblem, type Message, type Place, type RawEvent, type Read, type ReceivedFile, type Room, type SaidBefore, type StandingMessage } from '../channel.ts'
import { type Card, workCard } from './cards.ts'
import { type GivenMessage, givenMessage, type Page, readPage } from './page.ts'
import { activityIn, ANYWHERE, FILE_SENT, json, personIn, PLACE_OF_FILE, TeamsChannel, textOf, timesOf } from './teams.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
/** So long a name and a consent hold. */
const KEEP_MS = 10 * MINUTE
const KEEP_CONSENT_MS = 5 * MINUTE
/** A channel gets another name, and the event may have come to another process. */
const KEEP_TEAM_MS = MINUTE
const MOST_KEPT = 5000
/** The most that one page of the members of a channel has. */
const MEMBERS_PAGE = 500
/** Answers of a thread that are looked through: one page is as many as an agent reads. */
const MOST_PAGES = 6
/** Teams whose consent is asked when somebody looks whether all is well. */
const MOST_TEAMS = 50
/** Of the newest messages of a channel. */
const NEWEST = 20

export const TEAMS_ACTION = 'work_on_this'
/** Reads messages of the channels of a team in which an owner has agreed to it. */
export const READS_CHANNEL = 'ChannelMessage.Read.Group'
export const READS_FILES = 'Files.Read.All'

const WORDS = {
  looks: 'I look at this message, and answer in its thread. Where I cannot write, I answer in our own chat.',
  own_chat: 'I answer in our own chat.',
  no_own_chat: 'I cannot write to you alone yet. Open me under "Apps" in Teams, add me, and try it once more.',
  is_private: 'Teams lets no bot write in a private channel, so I answer here.',
  not_in_team: 'I am not in the team of that message, so I cannot read it or answer there. An owner of the team can add me: in Teams under "Apps". Then choose it once more, or write the task to me here.',
  not_in_chat: 'I am not in the chat of that message, so I cannot read it or answer there. Write the task to me here.',
  documents: 'I cannot open the files of a channel or a group, so I went on without them. Send them to me in our own chat, or put a picture into the message itself.',
  certificate: 'I cannot open files yet: Microsoft gives them only to a bot with a certificate, and an administrator adds it in the settings. I went on without them.',
} as const

/** A thread of a channel, a group chat, or the chat with one person. `team`: only of a channel. */
interface At {
  /** Of the channel or the chat. */
  channel: string
  /** The number of the message with which the thread begins. */
  root: string | null
  team: string | null
}
interface Team {
  name: string
  /** As Microsoft Graph calls it. */
  group: string
  channels: Map<string, { name: string; type: string }>
}
interface Known {
  /** By which the bot writes to them alone. */
  pair: string
  name: string
  tenant: string
  isGuest: boolean
}
interface Rest {
  service: string
  /** The number of the message, when something is attached that the event does not name. */
  documents?: string
  /** A message that somebody has chosen in its menu. */
  about?: { id: string; by: string; at: string; text: string }
  /** Only this person sees what they wrote: the channel or the group in which they did. */
  whispered?: At
  /** What has happened to the team, in the words of Teams. */
  change?: string
}

/** Nobody knows yet what the chat with this person is called. */
const nearOf = (pair: string): string => `user:${pair}`
const placeOf = ({ channel, root, team }: At): string => JSON.stringify([root === null ? channel : `${channel};messageid=${root}`, ...(team === null ? [] : [team])])
function placeIn(place: string): At {
  try {
    const [conversation, team] = JSON.parse(place) as [string, string?]
    const [channel = '', root] = conversation.split(';messageid=')
    return { channel, root: root ?? null, team: team ?? null }
  } catch {
    throw new ChannelProblem('gone', 'no_chat')
  }
}
/** The thread that a message of a channel begins. Null: this place has no threads, as a group chat or a message below another one. */
export function placeUnder(place: string, message: string): string | null {
  const at = placeIn(place)
  return at.team === null || at.root !== null ? null : placeOf({ ...at, root: message })
}
const roomOf = (team: string, channel: string): string => `${team}/${channel}`
/** The place of a channel or of a group chat itself (`Room.id`): what is said there begins a thread. */
export function placeOfRoom(id: string): string {
  const cut = id.indexOf('/')
  return placeOf({ channel: id.slice(cut + 1), root: null, team: cut < 0 ? null : id.slice(0, cut) })
}
const enc = encodeURIComponent
const oneLine = (text: string, most: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return [...line].length > most ? `${[...line].slice(0, most - 1).join('')}…` : line
}
const idIn = (key: string): string => key.slice(key.lastIndexOf('/') + 1).split('!')[0]!
const isGone = (error: unknown): boolean => error instanceof ChannelProblem && error.code === 'gone'

/** What a file is by the end of its name: Teams does not say it. */
const TYPES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', json: 'application/json', md: 'text/markdown', csv: 'text/csv', html: 'text/html', htm: 'text/html', css: 'text/css', xml: 'text/xml' }
const IS_TEXT = /^(?:txt|text|log|tsv|ya?ml|toml|ini|cfg|conf|env|properties|diff|patch|sql|sh|ps1|bat|[cm]?[jt]sx?|vue|svelte|scss|less|py|rb|php|java|kts?|scala|groovy|gradle|cs|vb|fs|go|rs|c|h|cc|cpp|hpp|m|swift|dart|r|lua|pl|erl|exs?|tf|graphql|proto|feature|adoc|rst|tex|srt|vtt|eml|http|lock|svg)$/
export function typeOfName(name: string): string {
  const end = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  return (Object.hasOwn(TYPES, end) ? TYPES[end] : undefined) ?? (IS_TEXT.test(end) ? 'text/plain' : 'application/octet-stream')
}

export class TeamsWorkChannel extends TeamsChannel {
  override readonly files = 'everywhere'
  /** Where Teams has last asked to be answered. */
  private seen: string | null = null
  private readonly teams = new Map<string, { at: number; found: Team | null }>()
  private readonly people = new Map<string, { at: number; found: Known | null }>()
  private readonly consents = new Map<string, { at: number; found: boolean }>()
  private readonly folders = new Map<string, { at: number; found: { drive: string; folder: string; address: string } }>()

  private get appId(): string {
    return this.bot.appId.toLowerCase()
  }

  /** "Global service URLs" of the public cloud, until Teams has said a nearer one: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages */
  private get near(): string {
    return this.seen ?? `${addressOf(ANYWHERE, this.deps.at)}/teams`
  }

  /** The number of the tenant, once Microsoft has taken the login. */
  async signsInAt(): Promise<string> {
    await this.service.signIn()
    return (await this.service.tenant()).tenantId
  }

  // ── what comes in ──────────────────────────────────────────────────────────

  override read({ body }: RawEvent): Read {
    const said = activityIn(body)!
    const [from, conversation, data] = [objectIn(said.from), objectIn(said.conversation), objectIn(said.channelData)]
    const [id, kind, service] = [wordIn(conversation.id), wordIn(conversation.conversationType), wordIn(said.serviceUrl).replace(/\/+$/, '')]
    if (wordIn(said.channelId) !== 'msteams' || id === '' || service === '') return { kind: 'nothing' }
    this.seen = service
    const [channel = '', thread] = id.split(';messageid=')
    const team = kind === 'channel' ? wordIn(objectIn(data.team).id) || wordIn(data.teamsTeamId) : null
    if (team === '') return { kind: 'nothing' }
    const at: At = { channel, root: kind === 'channel' ? (thread ?? (wordIn(said.replyToId) || null)) : null, team }
    const writtenAt = Number.isNaN(Date.parse(wordIn(said.timestamp))) ? undefined : new Date(wordIn(said.timestamp)).toISOString()
    const event = (more: Pick<ChannelEvent, 'kind' | 'key'> & Partial<Omit<ChannelEvent, 'rest'>> & { rest?: Omit<Rest, 'service'> }, atOnce?: Read & { kind: 'answer' }): Read => {
      const { rest, ...given } = more
      return { kind: 'event', event: { person: null, place: this.place(at, kind), text: '', files: [], language: 'en', ...(writtenAt !== undefined && { writtenAt }), ...given, rest: JSON.stringify({ service, ...rest } satisfies Rest) }, ...(atOnce && { atOnce }) }
    }
    if (said.type === 'installationUpdate' || said.type === 'conversationUpdate') return this.changed(said, at, kind, event)
    const person = this.whoWrote(from, conversation)
    // a bot that answers another one could go on for ever
    if (person === null) return { kind: 'nothing' }
    const key = `${channel}/${wordIn(said.id)}`
    if (said.type === 'invoke') return this.chosen(said, at, kind, person, event)
    const isWhispered = objectIn(said.recipient).isTargeted === true
    const { text, above, isNamed, hasDocuments } = this.wordsIn(said)
    const files = this.filesIn(said, service)
    const all = { person, text, files, ...(above && { above }), ...(hasDocuments && { rest: { documents: wordIn(said.id) } }) }
    switch (said.type) {
      case 'message': {
        const { choice: given, msteams: _, ...typed } = objectIn(said.value)
        const choice = wordIn(given)
        if (choice !== '') {
          const fields = Object.fromEntries(Object.entries(typed).map(([name, value]) => [fieldName(name), typeof value === 'string' ? value : JSON.stringify(value ?? '')]))
          return event({ kind: 'message', key, person, choice, ...(Object.keys(fields).length > 0 && { fields }) })
        }
        if (isWhispered) return event({ kind: 'message', key, ...all, text: text || 'help', place: { id: nearOf(wordIn(from.id)), isPrivate: true }, rest: { ...all.rest, whispered: at } })
        if (kind === 'personal' || isNamed) return event({ kind: 'message', key, ...all })
        return kind === 'channel' ? event({ kind: 'message', key, ...all, isAside: true }) : { kind: 'nothing' }
      }
      case 'messageUpdate':
        return data.eventType === 'editMessage' && !isWhispered && (kind !== 'groupChat' || isNamed) ? event({ kind: 'changed', key: `${key}:${wordIn(said.timestamp)}:${createHash('sha256').update(text).digest('hex').slice(0, 12)}`, about: key, ...all, ...timesOf(said), ...(isNamed && { isCall: true as const }) }) : { kind: 'nothing' }
      case 'messageDelete':
        return data.eventType === 'softDeleteMessage' ? event({ kind: 'deleted', key: `${key}:${wordIn(said.timestamp)}`, about: key, person, ...(isNamed && { isCall: true as const }) }) : { kind: 'nothing' }
      default:
        return { kind: 'nothing' }
    }
  }

  private place(at: At, kind: string): Place {
    const { channel, team } = at
    if (kind === 'personal') return { id: placeOf(at), isPrivate: true }
    return { id: placeOf(at), isPrivate: false, isChannel: true, room: team === null ? { id: channel, isClosed: true } : { id: roomOf(team, channel) } }
  }

  /** `<tenant>/<number in the directory>/<number for this bot>`. The first two are the same in every place, and the last one opens the chat with them. */
  private whoWrote(from: Json, conversation: Json): ChannelEvent['person'] {
    const pair = wordIn(from.id)
    const found = pair.startsWith('28:') || from.role === 'bot' ? null : personIn(from, conversation)
    return found && { id: `${found.id}/${pair}`, name: found.name }
  }

  /** What somebody has written: out of the page of the message, which has its lists, its code and what it answers, else out of its text. */
  private wordsIn(said: Json): { text: string; above?: SaidBefore[]; isNamed: boolean; hasDocuments: boolean } {
    const own = wordIn(objectIn(said.recipient).id)
    const names = listIn(said.entities).filter(({ type, mentioned }) => type === 'mention' && wordIn(objectIn(mentioned).id) === own).map(({ text, mentioned }) => wordIn(text).replace(/<[^>]*>/g, '').trim() || wordIn(objectIn(mentioned).name))
    const html = listIn(said.attachments).filter(({ contentType }) => contentType === 'text/html').map(({ content }) => wordIn(content)).join('\n')
    const page: Page | null = html === '' ? null : readPage(html, (_, words) => names.includes(words.trim()))
    const { quoted } = page ?? {}
    return {
      text: page?.text || textOf(said), isNamed: names.length > 0, hasDocuments: PLACE_OF_FILE.test(html),
      ...(quoted && quoted.text !== '' && { above: [{ by: quoted.by || 'somebody', at: '', text: quoted.text }] }),
    }
  }

  protected override filesIn(said: Json, service: string): ReceivedFile[] {
    const wanted = { ...said, attachments: listIn(said.attachments).filter(({ contentType }) => contentType === FILE_SENT || wordIn(contentType).startsWith('image/')) }
    return super.filesIn(wanted, service).map((one) => ({ ...one, type: 'picture' in (JSON.parse(one.ref) as object) ? 'image/*' : typeOfName(one.name) }))
  }

  /** Something of the bot, of a team or of its channels: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/subscribe-to-conversation-events */
  private changed(said: Json, at: At, kind: string, event: (more: Pick<ChannelEvent, 'kind' | 'key'> & Partial<Omit<ChannelEvent, 'rest'>> & { rest?: Omit<Rest, 'service'> }) => Read): Read {
    const data = objectIn(said.channelData)
    const [change, key] = [wordIn(data.eventType), `${at.team ?? at.channel}/${wordIn(said.id)}`]
    const { team } = at
    const isAbout = (kindOf: 'added' | 'removed' | 'room', rest: Omit<Rest, 'service'> = {}, to: Partial<At> = {}): Read => event({ kind: kindOf, key, place: this.place({ ...at, ...to, root: null }, kind), ...(team !== null && { whole: { prefix: `${team}/`, rooms: [] } }), rest: { change, ...rest } })
    if (said.type === 'installationUpdate') {
      const action = wordIn(said.action)
      const settings = objectIn(data.settings)
      // Teams also installs an app by itself, for somebody who writes to it or has it from their administrator, and nobody waits then
      const isQuiet = settings.backgroundInstall === true || action !== 'add'
      if (kind === 'personal') {
        const person = this.whoWrote(objectIn(said.from), objectIn(said.conversation))
        return isQuiet || person === null ? { kind: 'nothing' } : event({ kind: 'message', key, person, text: 'help' })
      }
      if (!action.startsWith('add') && !action.startsWith('upgrade')) return isAbout('removed')
      const selected = team === null ? '' : wordIn(objectIn(settings.selectedChannel).id)
      return isAbout(isQuiet ? 'room' : 'added', {}, selected === '' ? {} : { channel: selected })
    }
    if (kind === 'groupChat') return wordIn(said.topicName) === '' ? { kind: 'nothing' } : isAbout('room')
    if (team === null) return { kind: 'nothing' }
    // into a private or a shared channel, an app comes by itself
    const named = wordIn(objectIn(data.channel).id)
    const isBot = (members: unknown): boolean => listIn(members).some(({ id }) => id === objectIn(said.recipient).id)
    if (change === 'channelMemberAdded') return isBot(said.membersAdded) ? isAbout('added', {}, named === '' ? {} : { channel: named }) : { kind: 'nothing' }
    if (change === 'channelMemberRemoved') return isBot(said.membersRemoved) ? isAbout('room') : { kind: 'nothing' }
    return /^(?:channel(?:Created|Renamed|Deleted|Restored|Shared|Unshared)|team(?:Renamed|Deleted|HardDeleted|Restored|Archived|Unarchived))$/.test(change) ? isAbout(/^team(?:Hard)?Deleted$/.test(change) ? 'removed' : 'room') : { kind: 'nothing' }
  }

  /** "Work on this" in the menu of a message. Teams sends it also from where the bot is not. */
  private chosen(said: Json, at: At, kind: string, person: NonNullable<ChannelEvent['person']>, event: (more: Pick<ChannelEvent, 'kind' | 'key'> & Partial<Omit<ChannelEvent, 'rest'>> & { rest?: Omit<Rest, 'service'> }, atOnce?: Read & { kind: 'answer' }) => Read): Read {
    const value = objectIn(said.value)
    const nothing: Read = { kind: 'answer', ...json({}) }
    if (said.name !== 'composeExtension/fetchTask' || value.commandId !== TEAMS_ACTION) return nothing
    const message = givenMessage(objectIn(value.messagePayload), this.appId)
    const shows: Read & { kind: 'answer' } = { kind: 'answer', ...json({ task: { type: 'message', value: message === null ? 'I cannot read this message.' : WORDS.looks } }) }
    if (message === null) return shows
    const { id, text, by, at: writtenAt, documents, pictures } = message
    // the event is of now, and the message can be old
    return event({ kind: 'message', key: `${at.channel}/${id}!${wordIn(said.id)}`, person, place: this.place({ ...at, root: at.team === null ? null : (at.root ?? id) }, kind), rest: { about: { id, by: by.name, at: writtenAt, text }, ...(documents.length + pictures.length > 0 && { documents: id }) } }, shows)
  }

  // ── what the event does not say ──────────────────────────────────────────────────────────

  async complete({ rest, ...given }: ChannelEvent): Promise<ChannelEvent | { nobody: string; says?: { place: string; text: string } }> {
    const { service, about, documents, whispered, change } = JSON.parse(rest!) as Rest
    this.seen = service
    if (given.kind === 'added' || given.kind === 'removed' || given.kind === 'room') return this.completeRoom(given, change ?? '')
    const pair = given.person!.id.split('/').slice(2).join('/')
    const at = whispered ?? placeIn(given.place.id)
    if (about !== undefined) {
      const isThere = at.team !== null ? (await this.teamOf(at.team))?.channels.has(at.channel) === true : (await this.whoIs(at.channel, pair)) !== null
      if (!isThere) return this.elsewhere(pair, given.place.isPrivate || at.team === null ? WORDS.not_in_chat : WORDS.not_in_team)
    }
    const person = await this.whoIs(at.channel, pair)
    if (person === null) return { nobody: 'unknown_person' }
    const { tenantId } = await this.service.tenant()
    const stranger = person.tenant !== tenantId ? 'other_company' as const : person.isGuest ? 'guest' as const : undefined
    const room = given.place.room && (await this.roomNow(at, given.place.room))
    let event: ChannelEvent = { ...given, person: { id: given.person!.id, name: person.name }, place: { ...given.place, ...(room && { room }) }, ...(stranger && { stranger }) }
    if (documents !== undefined) event = { ...event, files: [...event.files, ...(await this.documentsOf(at, documents))] }
    if (about !== undefined) event = await this.withChosen(event, about, at)
    const isMute = await this.isMute(at, room)
    if (stranger !== undefined) return isMute ? { nobody: 'stranger' } : event
    if (!isMute && !whispered) return event
    // a command of a person alone, or a private channel: what comes next is between the two of them
    const own = await this.ownChat(pair).catch((error: unknown) => {
      if (isGone(error)) return null
      throw error
    })
    if (whispered) await this.whisper(at, pair, own === null ? WORDS.no_own_chat : WORDS.own_chat)
    if (own === null) return { nobody: 'no_own_chat' }
    const above = whispered ? [] : await this.before(event.place.id, event.key, { since: null, without: new Set() }).catch(() => [])
    return { ...event, place: { id: own, isPrivate: true }, ...(above.length > 0 && { above }), ...(!whispered && { says: WORDS.is_private }) }
  }

  private async completeRoom(event: ChannelEvent, change: string): Promise<ChannelEvent> {
    const { channel, team } = placeIn(event.place.id)
    if (team === null || event.kind === 'removed') return event
    const found = await this.teamOf(team, { isNew: true })
    // somebody has taken it out meanwhile
    if (found === null) return { ...event, kind: 'removed' }
    const isArchived = change === 'teamArchived' ? true : change === 'teamUnarchived' || change === 'teamRestored' ? false : undefined
    const rooms = [...found.channels.keys()].map((id) => ({ ...this.roomIn(team, found, id), ...(isArchived !== undefined && { isArchived }) }))
    const here = found.channels.get(channel)
    // there it can say nothing
    const kind = event.kind === 'added' && (here === undefined || here.type === 'private') ? 'room' : event.kind
    return { ...event, kind, whole: { prefix: event.whole!.prefix, rooms }, place: { ...event.place, room: this.roomIn(team, found, channel) } }
  }

  private roomIn(team: string, { name, channels }: Team, channel: string): Room {
    const found = channels.get(channel)
    return { id: roomOf(team, channel), ...(found && { name: `${name} / ${found.name}`, isClosed: found.type === 'private', isShared: found.type === 'shared' }) }
  }

  private async roomNow({ channel, team }: At, room: Room): Promise<Room> {
    if (team === null) return room
    // one that is new here is not in the list of a minute ago
    const known = await this.teamOf(team)
    const found = known?.channels.has(channel) ? known : await this.teamOf(team, { isNew: true })
    return found ? this.roomIn(team, found, channel) : room
  }

  private async elsewhere(pair: string, text: string): Promise<{ nobody: string; says?: { place: string; text: string } }> {
    const place = await this.ownChat(pair).catch(() => null)
    return { nobody: 'not_there', ...(place !== null && { says: { place, text } }) }
  }

  /** The message itself is the task, and what stands above it goes along, as far as somebody lets the bot read it. */
  private async withChosen(event: ChannelEvent, about: NonNullable<Rest['about']>, at: At): Promise<ChannelEvent> {
    if (event.place.isPrivate) return { ...event, text: about.text }
    const words = oneLine(about.text, 120)
    const isRead = at.team !== null && (await this.mayRead(at))
    return { ...event, ...(words !== '' && { title: words }), text: `Work on this message: “${words || 'the last one above'}”`, ...(!isRead && about.text !== '' && { above: [{ by: about.by, at: about.at, text: about.text, key: `${at.channel}/${about.id}` }] }) }
  }

  /** Whether the bot may write nothing there: "agents can't post messages or Adaptive Cards in private channel conversations". It is tried, because that may change. */
  private async isMute({ channel, root }: At, room: Room | undefined): Promise<boolean> {
    if (room?.isClosed !== true || room.id === channel) return false
    try {
      await this.service.call('POST', `${this.near}/v3/conversations/${enc(root === null ? channel : `${channel};messageid=${root}`)}/activities`, { type: 'typing' })
      return false
    } catch (error) {
      if (isGone(error)) return true
      throw error
    }
  }

  /** Only this person sees it: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/targeted-messages */
  private async whisper({ channel, root }: At, pair: string, text: string): Promise<void> {
    const conversation = root === null ? channel : `${channel};messageid=${root}`
    // it only says where the answer comes, and nothing is lost without it
    await this.service.call('POST', `${this.near}/v3/conversations/${enc(conversation)}/activities?isTargetedActivity=true`, { type: 'message', textFormat: 'plain', text, recipient: { id: pair } }).catch(() => {})
  }

  private async keep<T>(all: Map<string, { at: number; found: T }>, id: string, forMs: number, ask: () => Promise<T>, isNew = false): Promise<T> {
    const now = this.deps.now().getTime()
    const kept = all.get(id)
    if (kept && !isNew && now - kept.at < forMs) return kept.found
    const found = await ask()
    if (all.size >= MOST_KEPT) all.delete(all.keys().next().value!)
    all.delete(id)
    all.set(id, { at: now, found })
    return found
  }

  /** Null: the bot is not in this team. */
  private teamOf(id: string, { isNew = false } = {}): Promise<Team | null> {
    const ask = async (): Promise<Team | null> => {
      try {
        const [team, said] = await Promise.all([this.service.call('GET', `${this.near}/v3/teams/${enc(id)}`), this.service.call('GET', `${this.near}/v3/teams/${enc(id)}/conversations`)])
        // the first channel has the number of the team, and no name: the program of each person writes one in their language
        const channels = listIn(said.conversations).map((one) => [wordIn(one.id), { name: wordIn(one.name) || 'General', type: wordIn(one.type) || 'standard' }] as const)
        return { name: wordIn(team.name) || 'A team', group: wordIn(team.aadGroupId).toLowerCase(), channels: new Map(channels) }
      } catch (error) {
        if (isGone(error)) return null
        throw error
      }
    }
    return this.keep(this.teams, id, KEEP_TEAM_MS, ask, isNew)
  }

  /** Somebody in a channel or a chat, by either of their numbers. Null: they are not there, or the bot is not. */
  private whoIs(channel: string, person: string): Promise<Known | null> {
    return this.keep(this.people, `${channel} ${person}`, KEEP_MS, async () => {
      const said = await this.service.call('GET', `${this.near}/v3/conversations/${enc(channel)}/members/${enc(person)}`).catch((error: unknown) => {
        if (isGone(error)) return null
        throw error
      })
      const { tenantId } = await this.service.tenant()
      return said && { pair: wordIn(said.id), name: wordIn(said.name) || 'somebody', tenant: (wordIn(said.tenantId) || tenantId).toLowerCase(), isGuest: /^guest$/i.test(wordIn(said.userRole)) }
    })
  }

  // ── what an owner of the team agreed to ──────────────────────────────────────────────────────────

  /** What a refusal is noted as: each team agrees for itself. */
  private readonly rightIn = (team: string): string => `${READS_CHANNEL}@${team}`

  /** The channel in Microsoft Graph. */
  private async pathOf({ channel, team }: At): Promise<{ path: string; group: string } | null> {
    const found = team === null ? null : await this.teamOf(team)
    return found && found.group !== '' ? { path: `/teams/${enc(found.group)}/channels/${enc(channel)}`, group: found.group } : null
  }

  /** Whether the messages of a channel are open to the bot. What an owner agrees to for a team holds for all of its channels but the private and the shared ones. */
  private async mayRead(at: At, isNew = false): Promise<boolean> {
    const team = at.team === null ? null : await this.teamOf(at.team)
    if (at.team === null || team === null) return false
    const isStandard = (team.channels.get(at.channel)?.type ?? 'standard') === 'standard'
    // General is asked for all of them
    const asked: At = isStandard ? { ...at, channel: at.team } : at
    return this.keep(this.consents, roomOf(at.team, asked.channel), KEEP_CONSENT_MS, async () => {
      try {
        await this.service.graph(`${(await this.pathOf(asked))!.path}/messages?$top=1`, this.rightIn(at.team!))
        return true
      } catch (error) {
        if (error instanceof ChannelProblem && error.right !== null) return false
        // so many ask at the same moment: that is no refusal
        if (error instanceof ChannelProblem && error.code === 'busy') return true
        throw error
      }
    }, isNew)
  }

  async limits(place: string): Promise<'named' | null> {
    const at = placeIn(place)
    if (at.team === null) return at.channel.startsWith('a:') ? null : 'named'
    return (await this.mayRead(at)) ? null : 'named'
  }

  async before(place: string, key: string, { since, without }: { since: string | null; without: ReadonlySet<string> }): Promise<SaidBefore[]> {
    const at = placeIn(place)
    const path = at.root === null ? null : (await this.pathOf(at))?.path
    // a message that somebody chose in its menu is itself a part of what stands there
    const [latest, isChosen] = [Number(idIn(key)), key.includes('!')]
    // the message with which a thread begins has nothing before it
    if (at.root === null || at.team === null || !path || (idIn(key) === at.root && !isChosen)) return []
    const oldest = since === null ? 0 : Number(idIn(since))
    const isBefore = ({ id, by }: GivenMessage): boolean => by.app !== this.appId && !without.has(id) && Number(id) > oldest && (isChosen ? Number(id) <= latest : Number(id) < latest)
    const right = this.rightIn(at.team)
    const first = await this.service.graph(`${path}/messages/${at.root}`, right).then((said) => givenMessage(said, this.appId))
    const answers = idIn(key) === at.root ? [] : await this.answersOf(path, at.root, right, (found) => found.filter(isBefore).length >= 50)
    const all = [...(first ? [first] : []), ...answers].filter(isBefore).toSorted((a, b) => Number(a.id) - Number(b.id))
    const { shown, leftOut } = newestOf(all.filter(({ text, pictures, documents }) => text !== '' || pictures.length + documents.length > 0), (one) => one.text)
    return saidAbove(
      shown.map((one) => {
        const files = this.givenFiles(at, one)
        return { by: one.by.name, at: one.at, text: one.text, key: `${at.channel}/${one.id}`, files: { names: files.map(({ name }) => name), fetched: files } }
      }),
      leftOut, this.title,
    )
  }

  /** Those of a thread, the newest page first, until there are enough. */
  private async answersOf(path: string, root: string, right: string, isEnough: (found: GivenMessage[]) => boolean): Promise<GivenMessage[]> {
    const found: GivenMessage[] = []
    let next: string | null = `${path}/messages/${root}/replies?$top=50`
    for (let page = 0; next !== null && page < MOST_PAGES; page++) {
      const said: Json = await this.service.graph(next, right)
      found.push(...listIn(said.value).flatMap((one) => givenMessage(one, this.appId) ?? []))
      const query = /\?(.+)$/.exec(wordIn(said['@odata.nextLink']))?.[1]
      next = query === undefined || isEnough(found) ? null : `${path}/messages/${root}/replies?${query}`
    }
    return found
  }

  async after(place: string, key: string): Promise<ChannelEvent[]> {
    const at = placeIn(place)
    const path = at.root === null ? null : (await this.pathOf(at))?.path
    // what nobody agreed to is not heard later either
    if (at.root === null || at.team === null || !path || !(await this.mayRead(at))) return []
    const since = Number(idIn(key))
    const answers = await this.answersOf(path, at.root, this.rightIn(at.team), (found) => found.some(({ id }) => Number(id) <= since))
    const { tenantId } = await this.service.tenant()
    const room = await this.roomNow(at, { id: roomOf(at.team, at.channel) })
    const missed: ChannelEvent[] = []
    for (const one of answers.filter(({ id, by }) => Number(id) > since && by.person !== '').toSorted((a, b) => Number(a.id) - Number(b.id))) {
      const person = await this.whoIs(at.channel, one.by.person)
      if (person === null) continue
      missed.push({
        kind: 'message', key: `${at.channel}/${one.id}`, person: { id: `${tenantId}/${one.by.person}/${person.pair}`, name: person.name }, place: { id: place, isPrivate: false, isChannel: true, room }, text: one.text, files: this.givenFiles(at, one), language: 'en',
        writtenAt: one.at, ...(!one.namesBot && { isAside: true }), ...(person.tenant !== tenantId ? { stranger: 'other_company' } : person.isGuest ? { stranger: 'guest' } : {}),
      })
    }
    return missed
  }

  async linkTo(place: string, key: string): Promise<string | null> {
    const at = placeIn(place)
    const id = idIn(key)
    if (!/^\d+$/.test(id) || at.channel.startsWith('a:')) return null
    const page = `https://teams.microsoft.com/l/message/${enc(at.channel)}/${id}`
    if (at.team === null) return `${page}?${new URLSearchParams({ context: '{"contextType":"chat"}' })}`
    const [{ tenantId }, team] = [await this.service.tenant(), await this.teamOf(at.team)]
    return team && `${page}?${new URLSearchParams({ tenantId, groupId: team.group, parentMessageId: at.root ?? id, createdTime: id })}`
  }

  async rooms(known: readonly string[] = []): Promise<Room[]> {
    const found: Room[] = []
    for (const id of teamsIn(known)) {
      const team = await this.teamOf(id, { isNew: true })
      if (team) found.push(...[...team.channels.keys()].map((channel) => this.roomIn(id, team, channel)))
    }
    return found
  }

  // ── a channel as it stands now ──────────────────────────────────────────────────────────

  /** What stands in a channel is for the members of its team, and in a private or a shared one for its own. */
  async readsRoom(room: string, personId: string): Promise<boolean> {
    const found = await this.personIn(room, personId)
    return found !== null && found.stranger === undefined
  }

  async personIn(room: string, personId: string): Promise<{ name: string; stranger?: ChannelEvent['stranger'] } | null> {
    const at = placeIn(placeOfRoom(room))
    if (at.team !== null && (await this.teamOf(at.team))?.channels.has(at.channel) !== true) return null
    const person = await this.whoIs(at.channel, personId.split('/').slice(2).join('/'))
    if (person === null) return null
    const stranger = await this.strangerOf(person)
    return { name: person.name, ...(stranger && { stranger }) }
  }

  /**
   * The list of a channel is that of its team, and of a private or a shared one its own. By the page in a channel, and at once in a group chat, which has no pages:
   * https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/get-teams-context
   */
  async peopleIn(room: string, most: number): Promise<{ people: Array<{ id: string; stranger?: ChannelEvent['stranger'] }>; isMore: boolean } | null> {
    const at = placeIn(placeOfRoom(room))
    if (at.team !== null && (await this.teamOf(at.team, { isNew: true }))?.channels.has(at.channel) !== true) return null
    const [{ tenantId }, path] = [await this.service.tenant(), `${this.near}/v3/conversations/${enc(at.channel)}`]
    const all = new Map<string, { id: string; stranger?: ChannelEvent['stranger'] }>()
    const ask = async (from: string): Promise<{ members: unknown; continuationToken?: unknown }> =>
      at.team === null ? { members: await this.service.list(`${path}/members`) } : { members: null, ...(await this.service.call('GET', `${path}/pagedmembers?pageSize=${MEMBERS_PAGE}${from && `&continuationToken=${enc(from)}`}`)) }
    for (let next = ''; ; ) {
      const said = await ask(next).catch((error: unknown) => {
        if (isGone(error)) return null
        throw error
      })
      if (said === null) return null
      // a list that lacks somebody would be read as one in which they are not
      if (!Array.isArray(said.members)) throw new ChannelProblem('away', 'no_list')
      for (const one of listIn(said.members)) {
        const [pair, tenant] = [wordIn(one.id), (wordIn(one.tenantId) || tenantId).toLowerCase()]
        if (pair.startsWith('28:') && pair.slice(3).toLowerCase() === this.appId) continue
        const person = (wordIn(one.aadObjectId) || wordIn(one.objectId)).toLowerCase()
        // somebody without a number in the directory has no account anywhere: a guest of a meeting, or another program
        const stranger = person === '' ? ('bot' as const) : await this.strangerOf({ tenant, isGuest: /^guest$/i.test(wordIn(one.userRole)) })
        all.set(pair, { id: `${tenant}/${person}/${pair}`, ...(stranger && { stranger }) })
      }
      next = wordIn(said.continuationToken)
      if (next === '' || all.size > most) break
    }
    return { people: [...all.values()], isMore: all.size > most }
  }

  private async strangerOf({ tenant, isGuest }: Pick<Known, 'tenant' | 'isGuest'>): Promise<ChannelEvent['stranger']> {
    return tenant !== (await this.service.tenant()).tenantId ? 'other_company' : isGuest ? 'guest' : undefined
  }

  async messageNow(place: string, key: string): Promise<StandingMessage | null> {
    const at = placeIn(place)
    const [id, path] = [idIn(key), (await this.pathOf(at))?.path]
    if (at.team === null || !path || !/^\d+$/.test(id)) return null
    try {
      const message = givenMessage(await this.service.graph(`${path}/messages/${at.root === null || at.root === id ? id : `${at.root}/replies/${id}`}`, this.rightIn(at.team)), this.appId)
      return message && (await this.standing({ ...at, root: at.root ?? id }, message))
    } catch (error) {
      if (isGone(error)) return null
      throw error
    }
  }

  /** Those with which its threads begin: Microsoft Graph gives the newest ones first. */
  async newestIn(room: string): Promise<StandingMessage[]> {
    const at = placeIn(placeOfRoom(room))
    const path = (await this.pathOf(at))?.path
    if (at.team === null || !path) return []
    const said = await this.service.graph(`${path}/messages?$top=${NEWEST}`, this.rightIn(at.team))
    const found = listIn(said.value).flatMap((one) => givenMessage(one, this.appId) ?? [])
    return Promise.all(found.toSorted((a, b) => Number(b.id) - Number(a.id)).map((one) => this.standing({ ...at, root: one.id }, one)))
  }

  private async standing(at: At, one: GivenMessage): Promise<StandingMessage> {
    const person = one.by.person === '' ? null : await this.whoIs(at.channel, one.by.person)
    const stranger = person === null ? ('bot' as const) : await this.strangerOf(person)
    return {
      key: `${at.channel}/${one.id}`, place: placeOf(at), by: person?.name ?? one.by.name, ...(stranger && { stranger }), isOwn: one.by.app === this.appId, callsBot: one.namesBot,
      isReply: at.root !== one.id, text: one.text, files: this.givenFiles(at, one), at: one.at, marks: [],
    }
  }

  override async about(known: readonly string[] = []): Promise<{ bot: string; place: string | null; missing: readonly string[] }> {
    const { bot, place } = await super.about()
    const missing: string[] = []
    for (const team of teamsIn(known).slice(0, MOST_TEAMS)) if ((await this.teamOf(team)) !== null && !(await this.mayRead({ channel: team, root: null, team }, true))) missing.push(this.rightIn(team))
    return { bot, place, missing }
  }

  // ── files ──────────────────────────────────────────────────────────

  /** What a message of a channel has with it, as Microsoft Graph names it. */
  private givenFiles({ channel, team }: At, { id, pictures, documents }: GivenMessage): ReceivedFile[] {
    const own = pictures.flatMap((address, i): ReceivedFile[] => {
      // https://learn.microsoft.com/en-us/graph/api/chatmessagehostedcontent-get: any other address is one that somebody has written
      const path = /^https:\/\/graph\.microsoft\.com\/(?:v1\.0|beta)(\/teams\/[^/?#]+\/channels\/([^/?#]+)\/messages\/\d+(?:\/replies\/\d+)?\/hostedContents\/[\w=%-]+\/\$value)$/.exec(this.deps.at !== undefined && address.startsWith(this.deps.at) ? `https://${address.slice(this.deps.at.length + 1)}` : address)
      return path && decodeURIComponent(path[2]!) === channel ? [{ name: `picture-${id}-${i + 1}`, type: 'image/*', size: null, ref: JSON.stringify({ hosted: path[1], team }) }] : []
    })
    return [...own, ...documents.map(({ name, address }) => ({ name: name || 'file', type: typeOfName(name), size: null, ref: JSON.stringify({ document: address, channel, team }) }))]
  }

  /** A message with something that the event only marks. */
  private async documentsOf(at: At, id: string): Promise<ReceivedFile[]> {
    const nothing: ReceivedFile[] = [{ name: 'file', type: 'application/octet-stream', size: null, ref: '', cannot: WORDS.documents }]
    const path = at.team === null ? null : (await this.pathOf(at))?.path
    if (at.team === null || !path) return nothing
    try {
      const said = await this.service.graph(`${path}/messages/${at.root === null || at.root === id ? id : `${at.root}/replies/${id}`}`, this.rightIn(at.team))
      const message = givenMessage(said, this.appId)
      // the pictures come with the event itself
      return message ? this.givenFiles(at, { ...message, pictures: [] }) : []
    } catch (error) {
      if (error instanceof ChannelProblem && ['refused', 'gone'].includes(error.code)) return nothing
      throw error
    }
  }

  override async file(ref: string): Promise<Uint8Array> {
    const { hosted, document, channel, team } = JSON.parse(ref) as { hosted?: string; document?: string; channel?: string; team?: string }
    const { mostOfAFile } = this.bot
    if (hosted !== undefined) return this.service.graphBytes(hosted, this.rightIn(team!), mostOfAFile)
    if (document !== undefined) return this.document(document, { channel: channel!, team: team!, root: null })
    try {
      return await super.file(ref)
    } catch (error) {
      if (error instanceof ChannelProblem && error.word === 'no_certificate') throw new ChannelProblem('refused', 'file_needs_certificate')
      throw error
    }
  }

  /** A document out of the folder of the channel, and out of no other place. */
  private async document(address: string, at: At): Promise<Uint8Array> {
    const path = await this.pathOf(at)
    if (!path) throw new ChannelProblem('gone', 'not_in_team')
    try {
      const { drive, folder, address: home } = await this.keep(this.folders, roomOf(at.team!, at.channel), KEEP_MS, async () => {
        const said = await this.service.graph(`${path.path}/filesFolder`, READS_FILES)
        return { drive: wordIn(objectIn(said.parentReference).driveId), folder: wordIn(said.id), address: wordIn(said.webUrl) }
      })
      const steps = below(address, home)
      if (steps === null || drive === '' || folder === '') throw new ChannelProblem('refused', 'file_elsewhere')
      return await this.service.graphBytes(`/drives/${enc(drive)}/items/${enc(folder)}:/${steps.map(enc).join('/')}:/content`, READS_FILES, this.bot.mostOfAFile)
    } catch (error) {
      if (error instanceof ChannelProblem && error.right !== null) throw new ChannelProblem('refused', 'files_of_channel')
      throw error
    }
  }

  whyNoFile(word: string): string | null {
    return word === 'files_of_channel' ? WORDS.documents : word === 'file_needs_certificate' ? WORDS.certificate : null
  }

  // ── what goes out ──────────────────────────────────────────────────────────

  protected override at(place: string): { conversation: string; service: string } {
    const { channel, root } = placeIn(place)
    return { conversation: root === null ? channel : `${channel};messageid=${root}`, service: this.near }
  }

  protected override card(message: Message, key: string): Card {
    return workCard(message, key)
  }

  /** A card has a number of ours, by which it is found again. A text has none. */
  protected override isText(address: string): boolean {
    return /\/v3\/conversations\/a%3A/i.test(address)
  }

  /** After a line that was gone: whether the message is there. Teams says so only where the bot reads what stands in the channel. */
  async find(place: string, key: string, since: Date): Promise<string | null> {
    const at = placeIn(place)
    const path = at.team === null ? null : (await this.pathOf(at))?.path
    if (at.team === null || !path || !(await this.mayRead(at))) return null
    const right = this.rightIn(at.team)
    const list = at.root === null ? `${path}/messages?$top=50` : `${path}/messages/${at.root}/replies?$top=50`
    const found = listIn((await this.service.graph(list, right)).value).find(({ from, attachments, createdDateTime }) =>
      wordIn(objectIn(objectIn(from).application).id).toLowerCase() === this.appId && Date.parse(wordIn(createdDateTime)) >= since.getTime() - MINUTE && listIn(attachments).some(({ content }) => (typeof content === 'string' ? content : JSON.stringify(content ?? '')).includes(key)))
    return found ? wordIn(found.id) : null
  }

  override async openPrivate(personId: string): Promise<string> {
    const [, object = '', ...pair] = personId.split('/')
    try {
      return await this.ownChat(pair.join('/'))
    } catch (error) {
      // the number of the directory works only for whoever has installed the app for themselves
      if (!isGone(error) || object === '') throw error
      return this.ownChat(object)
    }
  }

  private async ownChat(person: string): Promise<string> {
    const { tenantId } = await this.service.tenant()
    return placeOf({ channel: await this.open(person, this.near, tenantId), root: null, team: null })
  }
}

/** The teams of channels that somebody has written down (`Room.id`). A group chat has none. */
const teamsIn = (rooms: readonly string[]): string[] => [...new Set(rooms.flatMap((id) => (id.includes('/') ? [id.slice(0, id.indexOf('/'))] : [])))]

/** The way from a folder to a file in it. Null: the file does not lie there. */
export function below(address: string, folder: string): string[] | null {
  if (!URL.canParse(address) || !URL.canParse(folder)) return null
  const [file, home] = [new URL(address), new URL(folder)]
  const stepsOf = ({ pathname }: URL): string[] | null => {
    try {
      return pathname.split('/').filter((step) => step !== '').map(decodeURIComponent)
    } catch {
      return null
    }
  }
  const [to, from] = [stepsOf(file), stepsOf(home)]
  if (file.host.toLowerCase() !== home.host.toLowerCase() || to === null || from === null || from.length === 0 || to.length <= from.length) return null
  if (from.some((step, i) => step.toLowerCase() !== to[i]!.toLowerCase())) return null
  const rest = to.slice(from.length)
  return rest.some((step) => step === '.' || step === '..' || step.includes('/')) ? null : rest
}
