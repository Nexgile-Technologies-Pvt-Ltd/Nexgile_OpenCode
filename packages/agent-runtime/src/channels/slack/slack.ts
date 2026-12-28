/**
 * Agents in Slack (CHN-3): what Slack sends as events of the desk, and what the desk says as messages of Slack.
 *
 * An answer stays in the thread of its question. It begins with a sentence, because Slack shows no sign that a bot works, and grows by changing this
 * message. Slack has a way of its own for this ("streaming"), and a status for agents. Neither is taken: a stream can only be added to, while an
 * answer here can be taken back at any time by a check of its content or by a person who stops it, and both belong to a kind of app that needs more
 * rights than this one uses.
 */
import { fieldName, listIn, type Json, objectIn, readObject, wordIn } from '../calls.ts'
import { type Channel, type ChannelEvent, ChannelProblem, type HomePage, type Language, type Message, type OutgoingFile, type Place, type Proof, type RawEvent, type Read, type ReceivedFile, type SaidBefore } from '../channel.ts'
import { namedIn, piecesOf } from '../markdown.ts'
import { say } from '../words.ts'
import { blocksOf, homeOf, markdownOf, MOST_OF_A_PART, wordsOf } from './blocks.ts'
import { SlackLine } from './line.ts'
import { checkEvent } from './proof.ts'
import { namedPeople, saidOf } from './said.ts'
import { type SlackDeps, type SlackLogin, SlackService } from './service.ts'

const MINUTE = 60_000
/** So long a name, a language and a company hold. */
const KEEP_MS = 10 * MINUTE
const MOST_KEPT = 5000
/** "50+ per minute" for all changes of messages of an app, with what comes at the end of each answer. */
const GROWS_EVERY_MS = 3000
/** Of a thread before a question: the first message, and of the others the newest, with all their words. */
const MOST_BEFORE = 50
const MOST_CHARACTERS_BEFORE = 20_000
const MOST_CHARACTERS_OF_ONE = 4000
const PAGE = 200
const MOST_PAGES = 10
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
}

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
}
/** What `complete` needs beside the event. `respond`: where a command is answered for the person alone. */
interface Rest {
  respond?: string
}

/** `C123/1700000000.000100`: a thread. `D123`: the chat with one person, in which nobody needs one. */
const placeOf = (channel: string, thread: string): string => (thread === '' ? channel : `${channel}/${thread}`)
const privateIn = (channel: string, thread: string): Place => ({ id: placeOf(channel, thread), isPrivate: true, ...(thread !== '' && { within: channel }) })
function readPlace(place: string): { channel: string; thread_ts?: string } {
  const [channel = '', thread_ts] = place.split('/')
  return { channel, ...(thread_ts !== undefined && { thread_ts }) }
}
const timeOf = (ts: string): string => new Date(Number(ts) * 1000).toISOString()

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
  private readonly people = new Map<string, { at: number; found: Known }>()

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
        return isOfBot(said) ? { kind: 'nothing' } : event({ kind: 'message', key: `${channel}/${ts}`, user, place: place(said.thread_ts), text: wordIn(said.text), files: filesIn(said) })
      case 'message_changed': {
        const now = objectIn(said.message)
        if (isOfBot(now) || said.hidden === false) return { kind: 'nothing' }
        const about = `${channel}/${wordIn(now.ts)}`
        return event({ kind: 'changed', key: `${about}:${ts || wordIn(said.event_ts)}`, about, user: wordIn(now.user), place: place(now.thread_ts), text: wordIn(now.text), files: filesIn(now) })
      }
      case 'message_deleted': {
        const before = objectIn(said.previous_message)
        const about = `${channel}/${wordIn(said.deleted_ts)}`
        return isOfBot(before) ? { kind: 'nothing' } : event({ kind: 'deleted', key: `${about}:deleted`, about, user: wordIn(before.user), place: place(before.thread_ts) })
      }
      default: return { kind: 'nothing' }
    }
  }

  /** A button under a message, or on the page of the bot. One that opens an address is only told. */
  private pressed(payload: Json): Read {
    const [action = {}] = listIn(payload.actions)
    const [user, choice] = [wordIn(objectIn(payload.user).id), wordIn(action.value)]
    if (payload.type !== 'block_actions' || user === '' || choice === '' || action.url !== undefined) return { kind: 'nothing' }
    const { channel_id: channel, thread_ts: thread, type } = objectIn(payload.container)
    const place: Place = type !== 'message' ? { id: '', isPrivate: true } : wordIn(channel).startsWith('D') ? privateIn(wordIn(channel), wordIn(thread)) : { id: placeOf(wordIn(channel), wordIn(thread)), isPrivate: false, isChannel: true }
    const typed = Object.values(objectIn(objectIn(payload.state).values)).flatMap((block) => Object.entries(objectIn(block)))
    const fields = Object.fromEntries(typed.map(([id, value]) => [fieldName(id), typedIn(objectIn(value))]))
    return event({ kind: 'message', key: `press:${user}/${wordIn(action.action_ts)}`, user, place, choice, ...(typed.length > 0 && { fields }) })
  }

  /** `/agents What do our rules say?` Whatever comes of it goes to the person alone, because nobody else has read the question. */
  private commanded(payload: Json): Read {
    const [user, trigger, respond] = [wordIn(payload.user_id), wordIn(payload.trigger_id), wordIn(payload.response_url)]
    if (user === '' || trigger === '') return { kind: 'nothing' }
    return event({ kind: 'message', key: `command:${trigger}`, user, place: { id: '', isPrivate: true }, text: wordIn(payload.text), rest: { respond } })
  }

  /** Slack says a number, and no name. */
  async complete({ rest, ...given }: ChannelEvent): Promise<ChannelEvent | { nobody: string }> {
    const { respond } = JSON.parse(rest!) as Rest
    const user = given.person!.id
    const [own, person] = await Promise.all([this.whoAmI(), this.whoIs(user)])
    if (person === null) return { nobody: 'unknown_person' }
    if (person.isBot) return { nobody: 'a_bot' }
    // whoever comes from another company shares a channel with this one, and has no account here
    if (person.team !== own.team && (own.company === '' || person.company !== own.company)) return { nobody: 'other_company' }
    const names = new Map((await Promise.all(namedPeople(given.text, own.user).slice(0, 20).map(async (id) => [id, await this.whoIs(id)] as const))).flatMap(([id, found]) => (found ? [[id, found.name] as const] : [])))
    const place = given.place.id === '' ? { id: await this.openPrivate(user), isPrivate: true } : given.place
    // it only says where the answer comes, and nothing is lost without it
    if (respond) await this.service.respond(respond, say(person.language, 'command_taken')).catch(() => {})
    return { ...given, place, person: { id: `${person.team}/${user}`, name: person.name }, language: person.language, text: respond === undefined ? saidOf(given.text, own.user, names) : given.text.trim() }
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
      team: wordIn(user.team_id), company: wordIn(objectIn(user.enterprise_user).enterprise_id), isBot: user.is_bot === true,
    }
    if (this.people.size >= MOST_KEPT) this.people.delete(this.people.keys().next().value!)
    this.people.delete(id)
    this.people.set(id, { at: now, found })
    return found
  }

  async before(place: string, key: string, { since, without }: { since: string | null; without: ReadonlySet<string> }): Promise<SaidBefore[]> {
    const { channel, thread_ts: thread } = readPlace(place)
    const [tsOf, latest] = [(one: string) => one.slice(one.indexOf('/') + 1), key.slice(key.indexOf('/') + 1)]
    // the message with which a thread begins has nothing before it
    if (thread === undefined || latest === thread || !key.startsWith(`${channel}/`)) return []
    const oldest = since?.startsWith(`${channel}/`) ? tsOf(since) : undefined
    const found: Json[] = []
    for (let page = 0, cursor: string | undefined; page < MOST_PAGES; page++) {
      const said = await this.service.call('conversations.replies', { channel, ts: thread, latest, oldest, limit: PAGE, cursor })
      found.push(...listIn(said.messages))
      cursor = wordIn(objectIn(said.response_metadata).next_cursor) || undefined
      if (cursor === undefined) break
    }
    const own = await this.whoAmI()
    const all = found.filter(({ ts, text, files }) => {
      const at = wordIn(ts)
      return at !== '' && (oldest === undefined || Number(at) > Number(oldest)) && !without.has(at) && (wordIn(text).trim() !== '' || listIn(files).length > 0)
    })
    const [first, ...others] = all
    if (first === undefined) return []
    const sizeOf = (one: Json): number => Math.min(wordIn(one.text).length, MOST_CHARACTERS_OF_ONE)
    const newest: Json[] = []
    let room = MOST_CHARACTERS_BEFORE - sizeOf(first)
    for (const one of others.slice(-(MOST_BEFORE - 1)).toReversed()) {
      room -= sizeOf(one)
      if (room < 0) break
      newest.unshift(one)
    }
    const shown = [first, ...newest]
    const people = [...new Set(shown.flatMap((one) => [wordIn(one.user), ...namedPeople(wordIn(one.text), own.user)]))].filter((id) => id !== '' && id !== own.user)
    const names = new Map((await Promise.all(people.map(async (id) => [id, (await this.whoIs(id))?.name ?? 'somebody'] as const))))
    const said = shown.map((one): SaidBefore => {
      const text = saidOf(wordIn(one.text), own.user, names)
      const files = listIn(one.files).map(({ name }) => `[File: ${wordIn(name) || 'without a name'}]`)
      return { by: one.user === own.user ? own.name : names.get(wordIn(one.user)) ?? (wordIn(one.username) || 'an app'), at: timeOf(wordIn(one.ts)), text: [[...text].length > MOST_CHARACTERS_OF_ONE ? `${[...text].slice(0, MOST_CHARACTERS_OF_ONE).join('')} …` : text, ...files].filter((part) => part !== '').join('\n') }
    })
    const leftOut = others.length - newest.length
    return leftOut === 0 ? said : [said[0]!, { by: this.title, at: said[0]!.at, text: `[${leftOut} messages are left out here.]` }, ...said.slice(1)]
  }

  file(ref: string): Promise<Uint8Array> {
    return this.service.load(ref, this.bot.mostOfAFile)
  }

  // ── what goes out ──────────────────────────────────────────────────────────

  parts(message: Message): Message[] {
    const { text, agent, sources, buttons, ...rest } = message
    if (agent === undefined) return [message]
    const pieces = piecesOf(text, { most: MOST_OF_A_PART, sizeOf: (part) => markdownOf(part).length })
    if (pieces.length === 1) return [message]
    return pieces.map((piece, i) => ({
      ...rest, text: piece, agent: `${agent} (${i + 1}/${pieces.length})`, ...(sources && namedIn(piece, sources).length > 0 && { sources }), ...(buttons && i === pieces.length - 1 && { buttons }),
    }))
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

  async about(): Promise<{ bot: string; place: string }> {
    const { name, teamName } = await this.whoAmI({ isNew: true })
    const problem = this.bot.isOverSocket ? await this.line.now() : null
    if (problem) throw problem
    return { bot: name, place: teamName }
  }
}

/** What stands in a field. Every kind has a name of its own for it: https://docs.slack.dev/reference/interaction-payloads/view-interactions-payload */
const typedIn = ({ value, selected_date: date, selected_time: time, selected_option: one, selected_options: some }: Json): string =>
  Array.isArray(some) ? listIn(some).map((option) => wordIn(option.value)).join(',') : wordIn(value) || wordIn(date) || wordIn(time) || wordIn(objectIn(one).value)

function event({ user, rest = {}, ...given }: Pick<ChannelEvent, 'kind' | 'key' | 'place'> & Partial<Omit<ChannelEvent, 'rest'>> & { user: string; rest?: Rest }): Read {
  return { kind: 'event', event: { person: { id: user, name: user }, text: '', files: [], language: 'en', rest: JSON.stringify(rest), ...given } }
}

const filesIn = (said: Json): ReceivedFile[] => listIn(said.files).map(({ id, name, mimetype, size }, i) => ({ name: wordIn(name) || `file-${i + 1}`, type: wordIn(mimetype) || 'application/octet-stream', size: typeof size === 'number' ? size : null, ref: wordIn(id) }))

/** What Slack asks an address once, before it sends anything there, and before anybody can know the secret of the app. The answer is the same whether this Runtime knows the app or not. */
export function greets({ body }: RawEvent): string | null {
  if (body.length > 10_000) return null
  const { type, challenge } = readObject(new TextDecoder().decode(body))
  return type === 'url_verification' && /^[\w.~+/=-]{1,500}$/.test(wordIn(challenge)) ? wordIn(challenge) : null
}
