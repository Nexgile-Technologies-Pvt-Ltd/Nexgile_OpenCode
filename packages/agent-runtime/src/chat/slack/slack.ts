/**
 * Agents in Slack (CHN-3): what Slack sends as events of the desk, and what the desk says as messages of Slack.
 *
 * An answer stays in the thread of its question. It begins with a sentence, because Slack shows no sign that a bot works, and grows by changing this
 * message. Slack has a way of its own for this ("streaming"), and a status for agents. Neither is taken: a stream can only be added to, while an
 * answer here can be taken back at any time by a check of its content or by a person who stops it, and both belong to a kind of app that needs more
 * rights than this one uses.
 */
import { fieldName, listIn, type Json, objectIn, readObject, wordIn } from '../calls.ts'
import { newestOf, saidAbove } from '../above.ts'
import { type Channel, type ChannelEvent, ChannelProblem, type HomePage, type Language, type Message, type OutgoingFile, type Place, type Proof, type RawEvent, type Read, type Room, type SaidBefore, type StandingMessage } from '../channel.ts'
import { inPieces, meant, piecesOf } from '../markdown.ts'
import { say } from '../words.ts'
import { blocksOf, homeOf, markdownOf, MOST_OF_A_PART, wordsOf } from './blocks.ts'
import { SlackLine } from './line.ts'
import { checkEvent } from './proof.ts'
import { callsBot, filesIn, isBot, isSame, markOf, placeOf, timeOf, type Told, toldOfRooms, wordsOfMessage } from './rooms.ts'
import { namedPeople, saidOf } from './said.ts'
import { type SlackDeps, type SlackLogin, SlackService } from './service.ts'

const MINUTE = 60_000
/** So long a name, a language and a company hold. */
const KEEP_MS = 10 * MINUTE
/** A channel gets another name, or is shared with another company, and the event may have come to another process. */
const KEEP_ROOM_MS = MINUTE
const MOST_KEPT = 5000
/** "50+ per minute" for all changes of messages of an app, with what comes at the end of each answer. */
const GROWS_EVERY_MS = 3000
const PAGE = 200
const MOST_PAGES = 10
/** Of a thread, which Slack gives the oldest first: whoever stops before its end has not read what was said last. */
const MOST_PAGES_OF_A_THREAD = 50
/** Of the newest messages of a channel. */
const NEWEST = 30
/** Messages that somebody wrote. The others tell what happened to the channel. */
const WRITTEN: ReadonlySet<unknown> = new Set([undefined, 'file_share', 'thread_broadcast', 'me_message', 'bot_message'])
/** Clocks of two machines differ. */
const CLOCKS_S = 60

export interface SlackBot extends SlackLogin {
  signingSecret(): Promise<string | null>
  /** The Runtime opens the line to Slack itself (socket mode). */
  isOverSocket: boolean
  /** Channels that another company reads too, in which an administrator lets the agents answer. */
  shared: readonly string[]
  /** Larger files are not read. */
  mostOfAFile: number
  /** Of a bot that works on tasks with people in the threads of channels, and is no agent that somebody asks (Cowork, DOR-5): `rooms.ts`. */
  works?: {
    /** The person that the bot is there: a message names it by this number. */
    user: string
    /** The app and the workspace whose events are taken. */
    app: string
    team: string
    /** What the app has to be allowed. */
    rights: readonly string[]
  }
}

/** The choices of the buttons on the page of a bot that works on tasks. */
export const HOME_CHOICES = { again: 'home:again', connect: 'home:connect' } as const
/** The menu of a message, "Work on this". */
export const SHORTCUT = 'work_on_this'

interface Own {
  /** The number and the name of the workspace, and the number of the company when it has several of them. */
  team: string
  teamName: string
  company: string
  /** The person that the bot is there, its name, and the number of the app. */
  user: string
  name: string
  app: string
}
interface Known {
  name: string
  language: Language
  team: string
  company: string
  isBot: boolean
  isGuest: boolean
  /** Their account was switched off. */
  isGone: boolean
}
/** What `complete` needs beside the event. `respond`: where a command is answered for the person alone. */
interface Rest {
  respond?: string
  /** A message somebody has chosen in its menu, with what stands in it. */
  about?: { text: string; by: string }
}

/** Where the chat with this person is is not known yet. */
const nearOf = (user: string): string => `user:${user}`
/** `C123/1700000000.000100`: a thread. `D123`: the chat with one person, in which nobody needs one. */
const privateIn = (channel: string, thread: string): Place => ({ id: placeOf(channel, thread), isPrivate: true, ...(thread !== '' && { within: channel }) })
function readPlace(place: string): { channel: string; thread_ts?: string } {
  const [channel = '', thread_ts] = place.split('/')
  return { channel, ...(thread_ts !== undefined && { thread_ts }) }
}

export class SlackChannel implements Channel {
  readonly kind = 'slack'
  readonly title = 'Slack'
  readonly files = 'everywhere'
  readonly beginsInWords = true
  readonly takesCards = true
  readonly growsEveryMs = GROWS_EVERY_MS
  readonly listen?: Channel['listen']
  private readonly service: SlackService
  private readonly line: SlackLine
  private own: { at: number; found: Own } | null = null
  private readonly known = new Map<string, { at: number; found: Room | null }>()
  private readonly people = new Map<string, { at: number; found: Known }>()
  private readonly closedRooms = new Map<string, { at: number; found: ReadonlySet<string> }>()

  constructor(
    private readonly bot: SlackBot,
    private readonly deps: SlackDeps,
  ) {
    this.service = new SlackService(bot, deps)
    this.line = new SlackLine(() => this.service.openLine(), (kind, payload) => this.readPayload(kind, payload))
    if (bot.isOverSocket) this.listen = (hears, signal) => this.line.listen(hears, signal)
  }

  get chatLink(): string | undefined {
    return this.own?.found.app ? `https://slack.com/app_redirect?${new URLSearchParams({ app: this.own.found.app, team: this.own.found.team })}` : undefined
  }

  // ── what comes in ──────────────────────────────────────────────────────────

  async check(event: RawEvent): Promise<Proof> {
    const secret = await this.bot.signingSecret()
    return secret === null ? 'wrong' : checkEvent(event, secret, this.deps.now())
  }

  read({ body }: RawEvent): Read {
    const text = new TextDecoder().decode(body)
    if (text.startsWith('{')) return this.readPayload('events_api', readObject(text))
    const form = new URLSearchParams(text)
    const payload = form.get('payload')
    return payload === null ? this.readPayload('slash_commands', Object.fromEntries(form)) : this.readPayload('interactive', readObject(payload))
  }

  /** With the names that socket mode gives the three kinds. */
  private readPayload(kind: string, payload: Json): Read {
    return kind === 'events_api' ? this.told(payload) : kind === 'interactive' ? this.pressed(payload) : kind === 'slash_commands' ? this.commanded(payload) : { kind: 'nothing' }
  }

  private told(envelope: Json): Read {
    const said = objectIn(envelope.event)
    const [user, channel, ts] = [wordIn(said.user), wordIn(said.channel), wordIn(said.ts)]
    const isOfBot = (one: Json): boolean => one.bot_id !== undefined || one.bot_profile !== undefined || wordIn(one.user) === '' || one.user === 'USLACKBOT'
    if (envelope.type !== 'event_callback') return { kind: 'nothing' }
    const { works } = this.bot
    if (works) {
      const teams = listIn(envelope.authorizations).map(({ team_id: team }) => team)
      if ((envelope.api_app_id !== undefined && envelope.api_app_id !== works.app) || (teams.length > 0 && !teams.includes(works.team))) return { kind: 'nothing' }
      const told = toldOfRooms(envelope, works.user, { hearsPrograms: true })
      if (told !== null) return 'kind' in told ? told : event(told.event)
    }
    if (said.type === 'app_home_opened') return said.tab === 'home' && user !== '' ? event({ kind: 'home', key: `home:${user}/${wordIn(said.event_ts)}`, user, place: { id: channel, isPrivate: true } }) : { kind: 'nothing' }
    // what the bot itself says comes back too, and a bot that answers another one could go on for ever
    if (said.type === 'app_mention') {
      if (isOfBot(said) || channel.startsWith('D')) return { kind: 'nothing' }
      const isShared = envelope.is_ext_shared_channel === true && !this.bot.shared.includes(channel)
      return event({ kind: 'message', key: `${channel}/${ts}`, user, place: { id: placeOf(channel, wordIn(said.thread_ts) || ts), isPrivate: false, isChannel: true, ...(isShared && { isShared }) }, text: wordIn(said.text), files: filesIn(said) })
    }
    // in channels, the bot hears only what names it
    if (said.type !== 'message' || said.channel_type !== 'im') return { kind: 'nothing' }
    const place = (thread: unknown): Place => privateIn(channel, wordIn(thread))
    switch (said.subtype) {
      case undefined: case 'file_share': case 'thread_broadcast':
        return isOfBot(said) ? { kind: 'nothing' } : event({ kind: 'message', key: `${channel}/${ts}`, user, place: place(said.thread_ts), text: wordIn(said.text), files: filesIn(said), writtenAt: timeOf(ts) })
      case 'message_changed': {
        const now = objectIn(said.message)
        if (isOfBot(now) || said.hidden === false || isSame(now, objectIn(said.previous_message))) return { kind: 'nothing' }
        const about = `${channel}/${wordIn(now.ts)}`
        return event({ kind: 'changed', key: `${about}:${ts || wordIn(said.event_ts)}`, about, user: wordIn(now.user), place: place(now.thread_ts), text: wordIn(now.text), files: filesIn(now), ...timesOf(ts, wordIn(now.ts)) })
      }
      case 'message_deleted': {
        const before = objectIn(said.previous_message)
        const about = `${channel}/${wordIn(said.deleted_ts)}`
        return isOfBot(before) ? { kind: 'nothing' } : event({ kind: 'deleted', key: `${about}:deleted`, about, user: wordIn(before.user), place: place(before.thread_ts), ...timesOf('', wordIn(said.deleted_ts)) })
      }
      default: return { kind: 'nothing' }
    }
  }

  /** A button under a message, or on the page of the bot. One that opens an address is only told. */
  private pressed(payload: Json): Read {
    const [action = {}] = listIn(payload.actions)
    const [user, choice] = [wordIn(objectIn(payload.user).id), wordIn(action.value)]
    const { works } = this.bot
    if (works && payload.api_app_id !== undefined && payload.api_app_id !== works.app) return { kind: 'nothing' }
    if (works && payload.type === 'message_action') return this.chosen(payload, user)
    if (payload.type !== 'block_actions' || user === '' || choice === '' || action.url !== undefined) return { kind: 'nothing' }
    const { channel_id: channel, message_ts: message, thread_ts, type } = objectIn(payload.container)
    // a message of a channel itself begins a thread, and what is pressed in it belongs there
    const thread = wordIn(thread_ts) || (works && !wordIn(channel).startsWith('D') ? wordIn(message) : '')
    const time = wordIn(action.action_ts)
    if (works && type !== 'message') {
      const at = { user, place: { id: nearOf(user), isPrivate: true } }
      return choice === HOME_CHOICES.connect ? event({ kind: 'message', key: `press:${user}/${time}`, ...at, text: 'link' }) : choice === HOME_CHOICES.again ? event({ kind: 'home', key: `home:${user}/${time}`, ...at }) : { kind: 'nothing' }
    }
    const place: Place = type !== 'message' ? { id: '', isPrivate: true } : wordIn(channel).startsWith('D') ? privateIn(wordIn(channel), thread) : { id: placeOf(wordIn(channel), thread), isPrivate: false, isChannel: true, ...(works && { room: { id: wordIn(channel) } }) }
    const typed = Object.values(objectIn(objectIn(payload.state).values)).flatMap((block) => Object.entries(objectIn(block)))
    const fields = Object.fromEntries(typed.map(([id, value]) => [fieldName(id), typedIn(objectIn(value))]))
    return event({ kind: 'message', key: `press:${user}/${time}`, user, place, choice, ...(typed.length > 0 && { fields }) })
  }

  /** "Work on this" in the menu of a message: https://docs.slack.dev/reference/interaction-payloads/shortcuts-interaction-payload */
  private chosen(payload: Json, user: string): Read {
    const [message, channel, trigger] = [objectIn(payload.message), wordIn(objectIn(payload.channel).id), wordIn(payload.trigger_id)]
    const ts = wordIn(message.ts)
    if (payload.callback_id !== SHORTCUT || user === '' || channel === '' || trigger === '' || !/^\d{1,12}\.\d{1,9}$/.test(ts)) return { kind: 'nothing' }
    const isDirect = channel.startsWith('D')
    const place: Place = isDirect ? { id: channel, isPrivate: true } : { id: placeOf(channel, wordIn(message.thread_ts) || ts), isPrivate: false, isChannel: true, room: { id: channel } }
    return event({ kind: 'message', key: `${channel}/${ts}!${trigger}`, user, place, files: isDirect ? filesIn(message) : [], rest: { respond: wordIn(payload.response_url), about: { text: wordIn(message.text), by: wordIn(message.user) } } })
  }

  /** `/agents What do our rules say?` Whatever comes of it goes to the person alone, because nobody else has read the question. */
  private commanded(payload: Json): Read {
    const [user, trigger, respond] = [wordIn(payload.user_id), wordIn(payload.trigger_id), wordIn(payload.response_url)]
    if (user === '' || trigger === '') return { kind: 'nothing' }
    const from = wordIn(payload.channel_id)
    return event({ kind: 'message', key: `command:${trigger}`, user, place: { id: this.bot.works ? nearOf(user) : '', isPrivate: true }, text: wordIn(payload.text) || (this.bot.works ? 'help' : ''), ...(this.bot.works && /^[CG]/.test(from) && { typedIn: { room: from, isBare: wordIn(payload.text).trim() === '' } }), rest: { respond } })
  }

  /** Slack says a number, and no name. */
  async complete(whole: ChannelEvent): Promise<ChannelEvent | { nobody: string }> {
    if (this.bot.works) return this.completeWork(whole)
    const { rest, ...given } = whole
    const { respond } = JSON.parse(rest!) as Rest
    const user = given.person!.id
    const [own, person] = await Promise.all([this.whoAmI(), this.whoIs(user)])
    if (person === null) return { nobody: 'unknown_person' }
    if (person.isBot) return { nobody: 'a_bot' }
    // whoever comes from another company shares a channel with this one, and has no account here
    if (person.team !== own.team && (own.company === '' || person.company !== own.company)) return { nobody: 'other_company' }
    const names = await this.namesIn(given.text, own.user)
    const place = given.place.id === '' ? { id: await this.openPrivate(user), isPrivate: true } : given.place
    // it only says where the answer comes, and nothing is lost without it
    if (respond) await this.service.respond(respond, say(person.language, 'command_taken')).catch(() => {})
    return { ...given, place, person: { id: `${person.team}/${user}`, name: person.name }, language: person.language, text: respond === undefined ? saidOf(given.text, own.user, names) : given.text.trim() }
  }

  private async namesIn(text: string, bot: string): Promise<Map<string, string>> {
    return new Map((await Promise.all(namedPeople(text, bot).slice(0, 20).map(async (id) => [id, await this.whoIs(id)] as const))).flatMap(([id, found]) => (found ? [[id, found.name] as const] : [])))
  }

  /** The same for a bot that works on tasks: whoever cannot be of the company is told so, and a channel has its name. */
  private async completeWork({ rest, ...given }: ChannelEvent): Promise<ChannelEvent | { nobody: string }> {
    const { respond, about } = JSON.parse(rest!) as Rest
    const { works } = this.bot
    const seen = given.place.room
    const room = seen && (await this.roomOf(seen.id, { isNew: ['added', 'removed', 'room'].includes(given.kind) }))
    const place: Place = seen ? { ...given.place, room: { ...room, ...seen } } : given.place
    if (given.person === null || given.person.id === '') return { ...given, place, person: null }
    const user = given.person.id
    const [own, person, names] = await Promise.all([this.whoAmI(), given.stranger === 'bot' ? null : this.whoIs(user), this.namesIn(given.text, works!.user)])
    if (person === null && given.stranger !== 'bot') return { nobody: 'unknown_person' }
    const stranger = strangerOf(person, own)
    const whole: ChannelEvent = { ...given, person: { id: user, name: person?.name ?? 'an app' }, place, language: 'en', text: saidOf(given.text, works!.user, names), ...(stranger && { stranger }) }
    if (about !== undefined) return this.completeChosen(whole, about, respond ?? '')
    if (!place.id.startsWith(nearOf(''))) return whole
    if (respond) await this.service.respond(respond, 'I answer in our own chat.').catch(() => {})
    return { ...whole, place: { id: await this.openPrivate(user), isPrivate: true } }
  }

  /** The bot reads and writes only where it is: whoever chooses a message elsewhere hears how to change that. */
  private async completeChosen(event: ChannelEvent, about: NonNullable<Rest['about']>, respond: string): Promise<ChannelEvent | { nobody: string }> {
    const { place, person } = event
    if (place.room && (await this.roomOf(place.room.id)) !== null) {
      const words = oneLine(saidOf(about.text, this.bot.works!.user, await this.namesIn(about.text, this.bot.works!.user)), 120)
      return { ...event, ...(words && { title: words }), text: `Work on this message: “${words || 'the last one above'}”` }
    }
    if (place.isPrivate && place.id === (await this.openPrivate(person!.id))) {
      const names = await this.namesIn(about.text, this.bot.works!.user)
      return { ...event, text: saidOf(about.text, this.bot.works!.user, names) }
    }
    if (respond) await this.service.respond(respond, place.isPrivate ? 'I cannot read this chat. Write the task to me, in our own chat.' : 'I am not in this channel, so I cannot read it or answer here. Invite me with /invite, and choose it once more.').catch(() => {})
    return { nobody: 'not_there' }
  }

  /** Null: the bot is not in this channel, or nobody knows it. */
  private async roomOf(id: string, { isNew = false } = {}): Promise<Room | null> {
    const now = this.deps.now().getTime()
    const kept = this.known.get(id)
    if (kept?.found && !isNew && now - kept.at < KEEP_ROOM_MS) return kept.found
    const said = await this.service.call('conversations.info', { channel: id }).then(({ channel }) => objectIn(channel), (error: unknown) => {
      if (error instanceof ChannelProblem && (error.code === 'gone' || error.code === 'refused')) return null
      throw error
    })
    const found = said === null || said.is_member === false ? null : roomIn(said)
    if (this.known.size >= MOST_KEPT) this.known.delete(this.known.keys().next().value!)
    this.known.set(id, { at: now, found })
    return found
  }

  private async whoAmI({ isNew = false } = {}): Promise<Own> {
    const now = this.deps.now().getTime()
    if (this.own && !isNew && now - this.own.at < KEEP_MS) return this.own.found
    const said = await this.service.call('auth.test')
    const profile = objectIn((await this.service.call('users.info', { user: wordIn(said.user_id) })).user)
    const found: Own = {
      team: wordIn(said.team_id), teamName: wordIn(said.team), company: wordIn(said.enterprise_id), user: wordIn(said.user_id), name: wordIn(objectIn(profile.profile).real_name) || wordIn(said.user), app: wordIn(objectIn(profile.profile).api_app_id),
    }
    this.own = { at: now, found }
    return found
  }

  /** Null: Slack knows nobody with this number, or shows them to nobody here. */
  private async whoIs(id: string): Promise<Known | null> {
    const now = this.deps.now().getTime()
    const kept = this.people.get(id)
    if (kept && now - kept.at < KEEP_MS) return kept.found
    const user = await this.service.call('users.info', { user: id, include_locale: true }).then((said) => objectIn(said.user), (error: unknown) => {
      if (error instanceof ChannelProblem && error.code === 'gone') return null
      throw error
    })
    if (user === null) return null
    const { display_name: shown, real_name: real } = objectIn(user.profile)
    const found: Known = {
      name: wordIn(shown) || wordIn(real) || wordIn(user.real_name) || wordIn(user.name) || id, language: /^de\b/i.test(wordIn(user.locale)) ? 'de' : 'en',
      team: wordIn(user.team_id), company: wordIn(objectIn(user.enterprise_user).enterprise_id), isBot: user.is_bot === true, isGuest: user.is_restricted === true || user.is_ultra_restricted === true, isGone: user.deleted === true,
    }
    if (this.people.size >= MOST_KEPT) this.people.delete(this.people.keys().next().value!)
    this.people.delete(id)
    this.people.set(id, { at: now, found })
    return found
  }

  async before(place: string, key: string, { since, without }: { since: string | null; without: ReadonlySet<string> }): Promise<SaidBefore[]> {
    const { channel, thread_ts: thread } = readPlace(place)
    const tsOf = (one: string) => one.slice(one.indexOf('/') + 1)
    // a message that somebody chose in its menu is itself a part of what stands there
    const [latest = '', trigger] = tsOf(key).split('!')
    const isChosen = trigger !== undefined
    // the message with which a thread begins has nothing before it
    if (thread === undefined || (latest === thread && !isChosen) || !key.startsWith(`${channel}/`)) return []
    const oldest = since?.startsWith(`${channel}/`) ? tsOf(since) : undefined
    const found = await this.inThread({ channel, ts: thread, latest, oldest, ...(isChosen && { inclusive: true }) })
    const own = await this.whoAmI()
    const { works } = this.bot
    const all = found.filter(({ ts, text, files, user }) => {
      const at = wordIn(ts)
      return !(works && user === own.user) && at !== '' && (oldest === undefined || Number(at) > Number(oldest)) && !without.has(at) && (wordIn(text).trim() !== '' || listIn(files).length > 0)
    })
    const { shown, leftOut } = newestOf(all, (one) => wordIn(one.text))
    if (shown.length === 0) return []
    const people = [...new Set(shown.flatMap((one) => [wordIn(one.user), ...namedPeople(wordIn(one.text), own.user)]))].filter((id) => id !== '' && id !== own.user)
    const names = new Map((await Promise.all(people.map(async (id) => [id, (await this.whoIs(id))?.name ?? 'somebody'] as const))))
    return saidAbove(shown.map((one) => ({
      by: one.user === own.user ? own.name : names.get(wordIn(one.user)) ?? (wordIn(one.username) || 'an app'), at: timeOf(wordIn(one.ts)), text: saidOf(wordIn(one.text), own.user, names),
      ...(works && { key: `${channel}/${wordIn(one.ts)}` }), files: { names: listIn(one.files).map(({ name }) => wordIn(name)), ...(works && { fetched: filesIn(one) }) },
    })), leftOut, this.title)
  }

  /** The messages of a thread, the oldest first. The one with which it begins comes along whatever is asked. */
  private async inThread(asked: { channel: string; ts: string; oldest?: string | undefined; latest?: string; inclusive?: true }): Promise<Json[]> {
    const found: Json[] = []
    for (let page = 0, cursor: string | undefined; page < MOST_PAGES_OF_A_THREAD; page++) {
      const said = await this.service.call('conversations.replies', { ...asked, limit: PAGE, cursor })
      found.push(...listIn(said.messages))
      cursor = wordIn(objectIn(said.response_metadata).next_cursor) || undefined
      if (cursor === undefined) break
    }
    return found
  }

  async after(place: string, key: string): Promise<ChannelEvent[]> {
    const { works } = this.bot
    const { channel, thread_ts: ts } = readPlace(place)
    const oldest = key.slice(key.indexOf('/') + 1).split('!')[0]!
    if (!works || ts === undefined) return []
    return (await this.inThread({ channel, ts, oldest })).filter((one) => Number(one.ts) > Number(oldest)).flatMap((one) => {
      const told = toldOfRooms({ event: { ...one, type: 'message', channel, channel_type: 'channel' } }, works.user)
      const read = told && 'event' in told ? event(told.event) : null
      return read?.kind === 'event' ? [read.event] : []
    })
  }

  async linkTo(place: string, key: string): Promise<string | null> {
    const ts = key.slice(key.indexOf('/') + 1).split('!')[0]!
    if (!/^\d+\.\d+$/.test(ts)) return null
    return wordIn((await this.service.call('chat.getPermalink', { channel: readPlace(place).channel, message_ts: ts })).permalink) || null
  }

  async rooms(): Promise<Room[]> {
    const found: Room[] = []
    for (let page = 0, cursor: string | undefined; page < MOST_PAGES; page++) {
      const said = await this.service.call('users.conversations', { types: 'public_channel,private_channel', exclude_archived: false, limit: PAGE, cursor })
      found.push(...listIn(said.channels).map(roomIn))
      cursor = wordIn(objectIn(said.response_metadata).next_cursor) || undefined
      if (cursor === undefined) break
    }
    return found
  }

  // ── a channel as it stands now ──────────────────────────────────────────────────────────

  /** An administrator can open a private channel to everybody, and no event tells it. */
  lookAtRoom(room: string): Promise<Room | null> {
    return this.roomOf(room, { isNew: true })
  }

  async readsRoom(room: string, personId: string): Promise<boolean> {
    const [found, own, person] = await Promise.all([this.roomOf(room), this.whoAmI(), this.whoIs(personId)])
    if (found === null || person === null || person.isGone || strangerOf(person, own) !== undefined) return false
    // whoever belongs to the workspace reads its open channels
    return found.isClosed !== true || (await this.closedRoomsOf(personId)).has(room)
  }

  /** The private channels that this person shares with the bot: https://docs.slack.dev/reference/methods/users.conversations */
  private async closedRoomsOf(user: string): Promise<ReadonlySet<string>> {
    const now = this.deps.now().getTime()
    const kept = this.closedRooms.get(user)
    if (kept && now - kept.at < KEEP_ROOM_MS) return kept.found
    const found = new Set<string>()
    for (let page = 0, cursor: string | undefined; page < MOST_PAGES; page++) {
      const said = await this.service.call('users.conversations', { user, types: 'private_channel', exclude_archived: true, limit: PAGE, cursor })
      for (const one of listIn(said.channels)) found.add(wordIn(one.id))
      cursor = wordIn(objectIn(said.response_metadata).next_cursor) || undefined
      if (cursor === undefined) break
    }
    if (this.closedRooms.size >= MOST_KEPT) this.closedRooms.delete(this.closedRooms.keys().next().value!)
    this.closedRooms.set(user, { at: now, found })
    return found
  }

  async personIn(_room: string, personId: string): Promise<{ name: string; stranger?: ChannelEvent['stranger'] } | null> {
    const [own, person] = await Promise.all([this.whoAmI(), this.whoIs(personId)])
    const stranger = strangerOf(person, own)
    return person && !person.isGone ? { name: person.name, ...(stranger && { stranger }) } : null
  }

  /** https://docs.slack.dev/reference/methods/conversations.members: numbers alone, of people, guests, people of another company and bots. Who each of them is takes a question for each. */
  async peopleIn(room: string, most: number): Promise<{ people: Array<{ id: string }>; isMore: boolean; isShared: boolean } | null> {
    const [own, found] = await Promise.all([this.whoAmI(), this.roomOf(room, { isNew: true })])
    if (found === null) return null
    const all = new Set<string>()
    for (let cursor: string | undefined; ; ) {
      const said = await this.service.call('conversations.members', { channel: room, limit: PAGE, cursor })
      // a list that lacks somebody would be read as one in which they are not
      if (!Array.isArray(said.members)) throw new ChannelProblem('away', 'no_list')
      for (const id of said.members) if (typeof id === 'string' && id !== own.user) all.add(id)
      cursor = wordIn(objectIn(said.response_metadata).next_cursor) || undefined
      if (cursor === undefined || all.size > most) break
    }
    return { people: [...all].map((id) => ({ id })), isMore: all.size > most, isShared: found.isShared === true }
  }

  async messageNow(place: string, key: string): Promise<StandingMessage | null> {
    const { channel } = readPlace(place)
    const ts = key.slice(key.indexOf('/') + 1).split('!')[0]!
    try {
      // the number of any message leads to its thread, whose first message comes along
      const { messages } = await this.service.call('conversations.replies', { channel, ts, oldest: ts, latest: ts, inclusive: true, limit: 2 })
      const found = listIn(messages).find((one) => one.ts === ts)
      return found && WRITTEN.has(found.subtype) ? await this.standing(channel, found) : null
    } catch (error) {
      if (error instanceof ChannelProblem && (error.code === 'gone' || error.word === 'message_not_found')) return null
      throw error
    }
  }

  async newestIn(room: string): Promise<StandingMessage[]> {
    const { messages } = await this.service.call('conversations.history', { channel: room, limit: NEWEST })
    return Promise.all(listIn(messages).filter(({ subtype, ts }) => WRITTEN.has(subtype) && wordIn(ts) !== '').map((one) => this.standing(room, one)))
  }

  private async standing(channel: string, message: Json): Promise<StandingMessage> {
    const bot = this.bot.works!.user
    const [text, ts, user, isProgram] = [wordIn(message.text), wordIn(message.ts), wordIn(message.user), isBot(message)]
    const thread = wordIn(message.thread_ts) || ts
    const said = wordsOfMessage(message)
    const [own, person, names] = await Promise.all([this.whoAmI(), isProgram || user === '' ? null : this.whoIs(user), this.namesIn(said, bot)])
    const stranger = isProgram ? ('bot' as const) : strangerOf(person, own)
    return {
      key: `${channel}/${ts}`, place: placeOf(channel, thread), by: person?.name ?? (wordIn(message.username) || wordIn(objectIn(message.bot_profile).name) || 'an app'), ...(stranger && { stranger }),
      isOwn: user === bot, callsBot: callsBot(text, bot), isReply: thread !== ts, text: saidOf(said, bot, names), files: filesIn(message), at: timeOf(ts),
      marks: listIn(message.reactions).map(({ name, users, count }) => {
        const by = Array.isArray(users) ? users.map(wordIn).filter(Boolean) : []
        // "The users array in the reactions property might not always contain all users that have reacted": https://docs.slack.dev/reference/methods/reactions.get
        return { mark: markOf(wordIn(name)), by, isWhole: typeof count !== 'number' || count <= by.length }
      }),
    }
  }

  /** The app is taken out of the workspace when the last of its tokens ends. */
  async leave(): Promise<void> {
    await this.service.call('auth.revoke')
  }

  file(ref: string): Promise<Uint8Array> {
    return this.service.load(ref, this.bot.mostOfAFile)
  }

  // ── what goes out ──────────────────────────────────────────────────────────

  parts(message: Message): Message[] {
    if (message.agent === undefined) return [message]
    // it knows no address that stands somewhere else in the text
    const said = meant(message, /^ {0,3}\[[^\]\n]+\]:/m.test(message.text))
    return inPieces(said, piecesOf(said.text, { most: MOST_OF_A_PART, sizeOf: (part) => markdownOf(part).length }))
  }

  async answer(place: string, message: Message, key: string): Promise<string> {
    // Slack would load every address of a text for a picture of it: whoever brings an agent to write one hears then what stands in it
    return wordIn((await this.write('chat.postMessage', { ...readPlace(place), unfurl_links: false, unfurl_media: false }, message, key)).ts)
  }

  async change(place: string, id: string, message: Message, key: string): Promise<void> {
    await this.write('chat.update', { channel: readPlace(place).channel, ts: id }, message, key)
  }

  private async write(method: 'chat.postMessage' | 'chat.update', to: Record<string, string | boolean>, message: Message, key: string): Promise<Json> {
    try {
      return await this.service.call(method, { ...to, text: wordsOf(message), blocks: blocksOf(message, key) })
    } catch (error) {
      if (!(error instanceof ChannelProblem) || !/^(?:invalid_blocks|invalid_blocks_format|msg_blocks_too_long|msg_too_long)$/.test(error.word)) throw error
      // a Slack that draws no chart still shows everything else as it is
      const { chart, ...rest } = message
      if (chart) return this.write(method, to, rest, key)
      // blocks that Slack does not take are said in words. An empty list takes those away that stand there
      return this.service.call(method, { ...to, text: wordsOf(message, { isAll: true }), blocks: [] })
    }
  }

  async find(place: string, key: string, since: Date): Promise<string | null> {
    const { channel, thread_ts: ts } = readPlace(place)
    const oldest = String(Math.floor(since.getTime() / 1000) - CLOCKS_S)
    for (let page = 0, cursor: string | undefined; page < MOST_PAGES; page++) {
      const said = await this.service.call(ts === undefined ? 'conversations.history' : 'conversations.replies', { channel, ts, oldest, limit: PAGE, cursor })
      const found = listIn(said.messages).find(({ blocks }) => listIn(blocks).some((block) => block.block_id === key))
      if (found) return wordIn(found.ts)
      cursor = wordIn(objectIn(said.response_metadata).next_cursor) || undefined
      if (cursor === undefined) break
    }
    return null
  }

  async sendFile(place: string, { name, bytes }: OutgoingFile, key: string): Promise<string> {
    const { channel, thread_ts } = readPlace(place)
    const id = await this.service.bring(name, await bytes())
    await this.service.call('files.completeUploadExternal', { files: [{ id, title: name }], channel_id: channel, thread_ts, blocks: blocksOf({ text: '' }, key) })
    return id
  }

  async openPrivate(personId: string): Promise<string> {
    const { id } = objectIn((await this.service.call('conversations.open', { users: personId.slice(personId.indexOf('/') + 1) })).channel)
    if (typeof id !== 'string' || id === '') throw new ChannelProblem('away', 'no_conversation')
    return id
  }

  async showHome(personId: string, page: HomePage): Promise<void> {
    await this.service.call('views.publish', { user_id: personId.slice(personId.indexOf('/') + 1), view: { type: 'home', blocks: homeOf(page) } })
  }

  async about(): Promise<{ bot: string; place: string; missing?: readonly string[] }> {
    const { name, teamName } = await this.whoAmI({ isNew: true })
    // another process may hold the line: whether Slack takes the token of the app is asked here then
    if (this.bot.works && this.bot.isOverSocket && !this.line.isHeld) await this.tryLine()
    const problem = this.bot.isOverSocket ? await this.line.now() : null
    if (problem) throw problem
    const { rights } = this.service
    return { bot: name, place: teamName, ...(this.bot.works && rights && { missing: this.bot.works.rights.filter((right) => !rights.includes(right)) }) }
  }

  /** Whose login this is, before anybody has written down what the bot is there. */
  whose(): Promise<Own> {
    return this.whoAmI({ isNew: true })
  }

  /** Whether Slack takes the token of the app: a line is opened, and closed at once. */
  async tryLine(): Promise<void> {
    const socket = await this.service.openLine()
    socket.addEventListener('error', () => {})
    socket.close()
  }
}

/** Why this can be nobody of the company. Null: a program, or somebody whom Slack shows to nobody here. */
/** When a message was changed, and when it was written. The number of a message is its time. */
const timesOf = (changed: string, said: string): Pick<ChannelEvent, 'writtenAt' | 'saidAt'> => ({ ...(Number(changed) > 0 && { writtenAt: timeOf(changed) }), ...(Number(said) > 0 && { saidAt: timeOf(said) }) })

const strangerOf = (person: Known | null, own: Own): NonNullable<ChannelEvent['stranger']> | undefined =>
  person === null || person.isBot ? 'bot' : person.team !== own.team && (own.company === '' || person.company !== own.company) ? 'other_company' : person.isGuest ? 'guest' : undefined
const oneLine = (text: string, most: number): string => {
  const line = [...text.replace(/\s+/g, ' ').trim()]
  return line.length > most ? `${line.slice(0, most - 1).join('')}…` : line.join('')
}
const roomIn = (said: Json): Room => ({ id: wordIn(said.id), name: wordIn(said.name), isClosed: said.is_private === true, isArchived: said.is_archived === true, isShared: said.is_ext_shared === true })

/** What stands in a field. Every kind has a name of its own for it: https://docs.slack.dev/reference/interaction-payloads/view-interactions-payload */
const typedIn = ({ value, selected_date: date, selected_time: time, selected_option: one, selected_options: some }: Json): string =>
  Array.isArray(some) ? listIn(some).map((option) => wordIn(option.value)).join(',') : wordIn(value) || wordIn(date) || wordIn(time) || wordIn(objectIn(one).value)

function event({ user, rest = {}, ...given }: Told & { rest?: Rest }): Read {
  return { kind: 'event', event: { person: { id: user, name: user }, text: '', files: [], language: 'en', rest: JSON.stringify(rest), ...given } }
}


/** What Slack asks an address once, before it sends anything there, and before anybody can know the secret of the app. The answer is the same whether this Runtime knows the app or not. */
export function greets({ body }: RawEvent): string | null {
  if (body.length > 10_000) return null
  const { type, challenge } = readObject(new TextDecoder().decode(body))
  return type === 'url_verification' && /^[\w.~+/=-]{1,500}$/.test(wordIn(challenge)) ? wordIn(challenge) : null
}
