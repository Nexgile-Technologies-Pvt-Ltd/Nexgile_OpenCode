/**
 * A Slack for tests and the local stack (SRC-13, #916): the calls of its Web API that Nexgile makes, and what it sends to an app,
 * as docs.slack.dev documents them, read on 23 December 2026.
 *
 * | Call | |
 * |---|---|
 * | `auth.test` | which workspace, which account, and in `x-oauth-scopes` what the token may do |
 * | `conversations.replies`, `conversations.info`, `conversations.members` | a thread, a channel, who is in it |
 * | `users.info`, `users.list` | people; their address with `users:read.email` |
 * | `chat.getPermalink` | the link of a message |
 * | `views.open` | a dialog, for three seconds after somebody chose the action |
 * | `chat.postMessage`, `files.info`, … | only their scope and their refusal |
 *
 * Slack answers 200 to nearly everything, with `ok` and the word of an error. A test makes people, channels and apps, and writes,
 * changes and deletes messages as people do. Nothing here calls anything: `action` and `submit` answer the signed message that
 * Slack sends, and the test sends it.
 */
import { createHmac } from 'node:crypto'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

export const SLACK_HOST = 'slack.com'
/** The scopes that a connection asks for (docs/specs/connect-slack.md). */
export const SLACK_SCOPES = ['commands', 'channels:history', 'groups:history', 'users:read', 'users:read.email', 'channels:read', 'groups:read'] as const

type Json = Record<string, any>

export interface FakeSlackPerson {
  readonly id: string
  name: string
  /** Null: Slack knows none. */
  email: string | null
  /** Sees only the channels it was let into. */
  guest: boolean
  deactivated: boolean
  confirmed: boolean
  /** Of another company, whose workspace shares a channel. */
  stranger: boolean
}
export interface FakeSlackApp {
  readonly id: string
  readonly name: string
  readonly botUser: string
  token: string
  signingSecret: string
  scopes: string[]
}
export interface FakeSlackChannel {
  readonly id: string
  name: string
  /** Writes a message; answers its time, which is its id in the channel. */
  post(by: FakeSlackPerson | FakeSlackApp, text: string, options?: { thread?: string; files?: string[]; more?: Json }): string
  edit(ts: string, text: string): void
  /** The first message of a thread leaves a trace while it has answers. */
  delete(ts: string): void
  join(...people: Array<FakeSlackPerson | FakeSlackApp>): void
  leave(...people: Array<FakeSlackPerson | FakeSlackApp>): void
  /** Turns it into a private or a public one. */
  setPrivate(isPrivate: boolean): void
  archive(): void
  remove(): void
}
/** What Slack sends to an app. */
export interface SlackPost {
  body: string
  headers: Record<string, string>
}
export interface FakeSlackDialog {
  view: Json
  /** Whose screen it is on. */
  user: string
  app: FakeSlackApp
}

export interface FakeSlack extends SourceFake {
  readonly workspaceId: string
  readonly address: string
  /** `token`, `signingSecret`: ones that are known before. */
  app(name: string, options?: { scopes?: readonly string[]; token?: string; signingSecret?: string }): FakeSlackApp
  /** A person's own token. */
  personalToken(person: FakeSlackPerson, token?: string): string
  /** The token works no more. */
  revoke(token: string): void
  person(name: string, email: string | null, options?: Partial<Pick<FakeSlackPerson, 'guest' | 'deactivated' | 'confirmed' | 'stranger'>>): FakeSlackPerson
  channel(name: string, options?: { private?: boolean; members?: ReadonlyArray<FakeSlackPerson | FakeSlackApp>; kind?: 'direct' | 'group' }): FakeSlackChannel
  /** Somebody chooses the app's action on a message. */
  action(app: FakeSlackApp, by: FakeSlackPerson, channel: FakeSlackChannel, ts: string, more?: Json): SlackPost
  /** Somebody picks a project in the dialog that is open, and presses its button. `with`: what is different in it. */
  submit(dialog: FakeSlackDialog, project: string, more?: Json): SlackPost
  /** What Slack would send with this payload, signed by the app's secret or by another one. */
  signed(payload: Json, secret: string, at?: number): SlackPost
  /** The dialogs that were opened, the newest last. */
  readonly dialogs: FakeSlackDialog[]
  /** The words of a dialog, as a person reads them. */
  wordsOf(view: Json): string
  /** The projects that a dialog offers. */
  optionsOf(view: Json): Array<{ text: string; value: string }>
}

interface Message {
  ts: string
  thread: string
  by: string
  bot: FakeSlackApp | null
  text: string
  files: string[]
  editedAt: string | null
  more: Json
}
interface Channel {
  id: string
  name: string
  isPrivate: boolean
  kind: 'channel' | 'direct' | 'group'
  members: Set<string>
  messages: Map<string, Message>
  /** Threads whose first message was deleted while it had answers. */
  traces: Set<string>
  archived: boolean
}

const SCOPES: Readonly<Record<string, readonly string[]>> = {
  'users.info': ['users:read'],
  'users.list': ['users:read'],
  'chat.postMessage': ['chat:write'],
  'chat.delete': ['chat:write'],
  'files.info': ['files:read'],
  'conversations.join': ['channels:join'],
  'conversations.list': ['channels:read'],
  'search.messages': ['search:read'],
}
/** How long a dialog can be opened after somebody chose the action. */
const TRIGGER_MS = 3_000

const no = (error: string, more: object = {}): SourceAnswer => ({ status: 200, body: { ok: false, error, ...more } })

export function createFakeSlack(options: { now?: () => number; workspace?: string; workspaceId?: string } = {}): FakeSlack {
  const now = options.now ?? Date.now
  const domain = options.workspace ?? 'fabrikam'
  const workspaceId = options.workspaceId ?? 'T0FABRIKAM'
  const address = `https://${domain}.slack.com`
  const people = new Map<string, FakeSlackPerson>()
  const apps = new Map<string, FakeSlackApp>()
  const channels = new Map<string, Channel>()
  const tokens = new Map<string, { app: FakeSlackApp } | { person: FakeSlackPerson }>()
  const triggers = new Map<string, { user: string; app: FakeSlackApp; until: number }>()
  const dialogs: FakeSlackDialog[] = []
  let ids = 0
  let messages = 0
  const newId = (letter: string) => `${letter}0${(++ids).toString(36).toUpperCase().padStart(7, '0')}`

  // ── what people do in it ───────────────────────────────────────────────────

  const idOf = (who: FakeSlackPerson | FakeSlackApp) => ('botUser' in who ? who.botUser : who.id)
  /** `1482960137.003543`: later than each before it. */
  const nextTs = () => `${Math.floor(now() / 1000)}.${String(++messages).padStart(6, '0')}`
  function faceOf(channel: Channel): FakeSlackChannel {
    return {
      id: channel.id,
      get name() {
        return channel.name
      },
      set name(name) {
        channel.name = name
      },
      post(by, text, { thread, files = [], more = {} } = {}) {
        const ts = nextTs()
        channel.messages.set(ts, { ts, thread: thread ?? ts, by: idOf(by), bot: 'botUser' in by ? by : null, text, files, editedAt: null, more })
        return ts
      },
      edit(ts, text) {
        const message = channel.messages.get(ts)!
        message.text = text
        message.editedAt = nextTs()
      },
      delete(ts) {
        channel.messages.delete(ts)
        if ([...channel.messages.values()].some((m) => m.thread === ts)) channel.traces.add(ts)
      },
      join: (...who) => who.forEach((p) => channel.members.add(idOf(p))),
      leave: (...who) => who.forEach((p) => channel.members.delete(idOf(p))),
      setPrivate: (isPrivate) => void (channel.isPrivate = isPrivate),
      archive: () => void (channel.archived = true),
      remove: () => void channels.delete(channel.id),
    }
  }

  // ── what an app is told ────────────────────────────────────────────────────

  type Caller = { app: FakeSlackApp } | { person: FakeSlackPerson }
  const scopesOf = (caller: Caller): readonly string[] => ('app' in caller ? caller.app.scopes : ['identify', 'channels:read', 'channels:history', 'users:read'])
  const has = (caller: Caller, scope: string) => scopesOf(caller).includes(scope)
  const callerId = (caller: Caller) => ('app' in caller ? caller.app.botUser : caller.person.id)
  const missing = (caller: Caller, needed: string): SourceAnswer => no('missing_scope', { needed, provided: scopesOf(caller).join(',') })

  /** The channel, for a caller who may see it; otherwise what Slack says. */
  function channelFor(caller: Caller, id: string | null, right: 'read' | 'history', membersOnly: boolean): Channel | SourceAnswer {
    const channel = channels.get(id ?? '')
    if (!channel) return no('channel_not_found')
    const isIn = channel.members.has(callerId(caller))
    // of a private channel or a message between people that the app is not in, Slack does not say that there is one
    if (!isIn && (channel.isPrivate || channel.kind !== 'channel')) return no('channel_not_found')
    const scope = `${{ direct: 'im', group: 'mpim', channel: channel.isPrivate ? 'groups' : 'channels' }[channel.kind]}:${right}`
    if (!has(caller, scope)) return missing(caller, scope)
    if (membersOnly && !isIn) return no('not_in_channel')
    return channel
  }
  const isAnswer = (value: Channel | SourceAnswer): value is SourceAnswer => 'status' in value

  function userJson(person: FakeSlackPerson, caller: Caller): Json {
    const picture = 'https://avatars.slack-edge.com/made-up.png'
    const display = person.name.split(' ')[0]!.toLowerCase()
    return {
      id: person.id, team_id: person.stranger ? 'T0ANOTHER1' : workspaceId, name: display, deleted: person.deactivated,
      ...(person.deactivated ? {} : { color: '9f69e7', real_name: person.name, tz: 'Europe/Berlin', tz_label: 'Central European Time', tz_offset: 3600 }),
      profile: {
        avatar_hash: 'ge3b51ca72de', status_text: '', status_emoji: '', real_name: person.name, display_name: display, real_name_normalized: person.name, display_name_normalized: display,
        ...(person.email !== null && has(caller, 'users:read.email') ? { email: person.email } : {}),
        image_24: picture, image_32: picture, image_48: picture, image_72: picture, image_192: picture, image_512: picture, team: person.stranger ? 'T0ANOTHER1' : workspaceId,
      },
      ...(person.deactivated ? {} : { is_admin: false, is_owner: false, is_primary_owner: false, is_restricted: person.guest, is_ultra_restricted: false }),
      is_bot: false, updated: 1502138686, is_app_user: false, has_2fa: false,
      ...(person.deactivated ? {} : { is_email_confirmed: person.confirmed }),
      ...(person.stranger ? { is_stranger: true } : {}),
    }
  }
  function botJson(app: FakeSlackApp): Json {
    const person: FakeSlackPerson = { id: app.botUser, name: app.name, email: null, guest: false, deactivated: false, confirmed: false, stranger: false }
    return { ...userJson(person, { app }), is_bot: true }
  }

  function messageJson(channel: Channel, m: Message): Json {
    const answers = [...channel.messages.values()].filter((o) => o.thread === m.ts && o.ts !== m.ts)
    const isFirst = m.thread === m.ts
    return {
      type: 'message', user: m.by, text: m.text, ts: m.ts,
      ...(m.bot ? { bot_id: `B${m.bot.id.slice(1)}`, app_id: m.bot.id, bot_profile: { id: `B${m.bot.id.slice(1)}`, name: m.bot.name, app_id: m.bot.id, team_id: workspaceId } } : {}),
      ...(isFirst ? (answers.length > 0 ? { thread_ts: m.ts, reply_count: answers.length, subscribed: false } : {}) : { thread_ts: m.thread, parent_user_id: channel.messages.get(m.thread)?.by ?? 'USLACKBOT' }),
      ...(m.editedAt ? { edited: { user: m.by, ts: m.editedAt } } : {}),
      ...(m.files.length > 0 ? { files: m.files.map((name, i) => ({ id: `F0${m.ts.slice(-6)}${i}`, name, title: name, mimetype: 'application/pdf', filetype: 'pdf', mode: 'hosted', size: 1200 })) } : {}),
      ...m.more,
    }
  }
  /** Slack leaves this where the first message of a thread was. */
  const traceJson = (ts: string, answers: number): Json => ({ type: 'message', subtype: 'tombstone', hidden: true, user: 'USLACKBOT', text: 'This message was deleted.', ts, thread_ts: ts, reply_count: answers, subscribed: false })

  const cursorOf = (at: number | null) => (at === null ? '' : Buffer.from(`next:${at}`).toString('base64'))
  /** Null: no cursor of ours. */
  function startOf(params: Json): number | null {
    if (!params.cursor) return 0
    const at = /^next:(\d+)$/.exec(Buffer.from(String(params.cursor), 'base64').toString('utf8'))?.[1]
    return at === undefined ? null : Number(at)
  }

  function replies(caller: Caller, params: Json): SourceAnswer {
    const channel = channelFor(caller, params.channel, 'history', true)
    if (isAnswer(channel)) return channel
    const start = startOf(params)
    if (start === null) return no('invalid_cursor')
    const asked = channel.messages.get(params.ts)
    const first = asked?.thread ?? params.ts
    const all = [...channel.messages.values()].filter((m) => m.thread === first).sort((a, b) => Number(a.ts) - Number(b.ts))
    if (all.length === 0) return no('thread_not_found')
    const isTrace = channel.traces.has(first)
    const [head, rest] = isTrace ? [traceJson(first, all.length), all] : [messageJson(channel, all[0]!), all.slice(1)]
    const { page, next } = pageOf(rest, start, countOf(params.limit === undefined ? null : String(params.limit), 1000, 1000) - (start === 0 ? 1 : 0))
    // the first message comes with every page
    return { status: 200, body: { ok: true, messages: [head, ...page.map((m) => messageJson(channel, m))], has_more: next !== null, ...(next === null ? {} : { response_metadata: { next_cursor: cursorOf(next) } }) } }
  }

  function info(caller: Caller, params: Json): SourceAnswer {
    const channel = channelFor(caller, params.channel, 'read', false)
    if (isAnswer(channel)) return channel
    if (channel.kind === 'direct') return { status: 200, body: { ok: true, channel: { id: channel.id, created: 1507235627, is_im: true, is_org_shared: false, user: [...channel.members][0], is_open: true, priority: 0 } } }
    const shared = [...channel.members].some((id) => people.get(id)?.stranger)
    const said = { value: '', creator: '', last_set: 0 }
    return {
      status: 200,
      body: {
        ok: true,
        channel: {
          id: channel.id, name: channel.name, is_channel: !channel.isPrivate, is_group: channel.isPrivate && channel.kind === 'channel', is_im: false, is_mpim: channel.kind === 'group', is_private: channel.isPrivate, created: 1654868334, is_archived: channel.archived,
          is_general: false, unlinked: 0, name_normalized: channel.name, is_shared: shared, is_frozen: false, is_org_shared: false, is_pending_ext_shared: false, pending_shared: [], context_team_id: workspaceId, updated: 1723130875818, parent_conversation: null,
          creator: 'U0CREATOR1', is_ext_shared: shared, shared_team_ids: shared ? [workspaceId, 'T0ANOTHER1'] : [workspaceId], pending_connected_team_ids: [], topic: said, purpose: said, properties: { tabs: [{ id: 'files', label: '', type: 'files' }] }, previous_names: [],
        },
      },
    }
  }

  function members(caller: Caller, params: Json): SourceAnswer {
    const channel = channelFor(caller, params.channel, 'read', false)
    if (isAnswer(channel)) return channel
    const start = startOf(params)
    if (start === null) return no('invalid_cursor')
    const { page, next } = pageOf([...channel.members], start, countOf(params.limit === undefined ? null : String(params.limit), 100, 1000))
    return { status: 200, body: { ok: true, members: page, response_metadata: { next_cursor: cursorOf(next) } } }
  }

  function userInfo(caller: Caller, params: Json): SourceAnswer {
    const bot = [...apps.values()].find((a) => a.botUser === params.user)
    if (bot) return { status: 200, body: { ok: true, user: botJson(bot) } }
    const person = people.get(params.user)
    return person ? { status: 200, body: { ok: true, user: userJson(person, caller) } } : no('user_not_found')
  }

  function userList(caller: Caller, params: Json): SourceAnswer {
    const start = startOf(params)
    if (start === null) return no('invalid_cursor')
    // people of another company are not in it
    const all = [...[...people.values()].filter((p) => !p.stranger).map((p) => userJson(p, caller)), ...[...apps.values()].map(botJson)]
    const { page, next } = pageOf(all, start, countOf(params.limit === undefined ? null : String(params.limit), 200, 1000))
    return { status: 200, body: { ok: true, members: page, cache_ts: Math.floor(now() / 1000), response_metadata: { next_cursor: cursorOf(next) } } }
  }

  function permalink(params: Json): SourceAnswer {
    const channel = channels.get(params.channel)
    if (!channel) return no('channel_not_found')
    const message = channel.messages.get(params.message_ts)
    if (!message && !channel.traces.has(params.message_ts)) return no('message_not_found')
    const at = `${address}/archives/${channel.id}/p${String(params.message_ts).replace('.', '')}`
    return { status: 200, body: { ok: true, channel: channel.id, permalink: message && message.thread !== message.ts ? `${at}?thread_ts=${message.thread}&cid=${channel.id}` : at } }
  }

  function openView(caller: Caller, params: Json): SourceAnswer {
    if (!('app' in caller)) return no('not_allowed_token_type')
    const trigger = triggers.get(params.trigger_id)
    if (!trigger || trigger.app !== caller.app) return no('invalid_arguments', { response_metadata: { messages: ['invalid `trigger_id`'] } })
    triggers.delete(params.trigger_id)
    if (now() > trigger.until) return no('expired_trigger_id')
    const wrong = viewProblem(params.view)
    if (wrong) return no('invalid_arguments', { response_metadata: { messages: [`[ERROR] ${wrong}`] } })
    const id = newId('V')
    dialogs.push({ view: { ...params.view, id }, user: trigger.user, app: caller.app })
    const { submit, ...rest } = params.view as Json
    return {
      status: 200,
      body: {
        ok: true,
        view: { id, team_id: workspaceId, ...(submit ? { submit } : {}), private_metadata: '', callback_id: '', external_id: '', ...rest, state: { values: {} }, hash: '156772938.1827394', clear_on_close: false, notify_on_close: false, root_view_id: id, app_id: caller.app.id, bot_id: `B${caller.app.id.slice(1)}` },
      },
    }
  }

  // ── what Slack sends ───────────────────────────────────────────────────────

  const signed: FakeSlack['signed'] = (payload, secret, at = now()) => {
    const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString()
    const time = String(Math.floor(at / 1000))
    return { body, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': time, 'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${time}:${body}`).digest('hex')}` } }
  }
  const about = (app: FakeSlackApp, userId: string) => {
    const person = people.get(userId)
    const username = person?.name.split(' ')[0]!.toLowerCase() ?? 'somebody'
    return { token: 'made-up-verification', team: { id: workspaceId, domain }, user: { id: userId, username, team_id: person?.stranger ? 'T0ANOTHER1' : workspaceId, name: username }, api_app_id: app.id, is_enterprise_install: false, enterprise: null }
  }

  const METHODS: Readonly<Record<string, (caller: Caller, params: Json) => SourceAnswer>> = {
    'auth.test': (caller) => ({
      status: 200,
      body: { ok: true, url: `${address}/`, team: 'Fabrikam', user: 'app' in caller ? caller.app.name.toLowerCase().replace(/\W+/g, '_') : caller.person.name, team_id: workspaceId, user_id: callerId(caller), ...('app' in caller ? { bot_id: `B${caller.app.id.slice(1)}` } : {}) },
    }),
    'conversations.replies': replies,
    'conversations.info': info,
    'conversations.members': members,
    'users.info': userInfo,
    'users.list': userList,
    'chat.getPermalink': (_, params) => permalink(params),
    'views.open': openView,
  }

  return {
    workspaceId,
    address,
    dialogs,
    app(name, { scopes = SLACK_SCOPES, token, signingSecret } = {}) {
      const id = newId('A')
      const app: FakeSlackApp = { id, name, botUser: newId('U'), token: token ?? `xoxb-made-up-${id.toLowerCase()}`, signingSecret: signingSecret ?? createHmac('sha256', 'made-up').update(id).digest('hex').slice(0, 32), scopes: [...scopes] }
      apps.set(id, app)
      tokens.set(app.token, { app })
      return app
    },
    personalToken(person, token = `xoxp-made-up-${person.id.toLowerCase()}`) {
      tokens.set(token, { person })
      return token
    },
    revoke: (token) => void tokens.delete(token),
    person(name, email, { guest = false, deactivated = false, confirmed = true, stranger = false } = {}) {
      const person: FakeSlackPerson = { id: newId('U'), name, email, guest, deactivated, confirmed, stranger }
      people.set(person.id, person)
      return person
    },
    channel(name, { private: isPrivate = false, members: who = [], kind } = {}) {
      const channel: Channel = { id: newId(kind === 'direct' ? 'D' : 'C'), name, isPrivate: isPrivate || kind !== undefined, kind: kind ?? 'channel', members: new Set(who.map(idOf)), messages: new Map(), traces: new Set(), archived: false }
      channels.set(channel.id, channel)
      return faceOf(channel)
    },
    action(app, by, { id }, ts, more = {}) {
      const channel = channels.get(id)
      const message = channel?.messages.get(ts)
      const trigger = `${++ids}.${workspaceId}.made-up`
      triggers.set(trigger, { user: by.id, app, until: now() + TRIGGER_MS })
      // the name of a channel that the app is not in, and is private, is said as `privategroup`
      const name = channel?.kind === 'direct' ? 'directmessage' : channel?.kind === 'group' ? 'mpdm-somebody--else-1' : channel?.isPrivate ? 'privategroup' : (channel?.name ?? 'gone')
      return signed(
        { type: 'message_action', ...about(app, by.id), callback_id: 'save_to_specs', trigger_id: trigger, response_url: 'https://hooks.slack.com/app/made-up', action_ts: nextTs(), message_ts: ts, channel: { id, name }, message: channel && message ? messageJson(channel, message) : { type: 'message', ts }, ...more },
        app.signingSecret,
      )
    },
    submit(dialog, project, more = {}) {
      const { view, app, user } = dialog
      const option = this.optionsOf(view).find((o) => o.text.includes(project) || o.value === project)
      const field = (view.blocks as Json[]).find((b) => b.type === 'input')
      const values = field ? { [field.block_id]: { [field.element.action_id]: { type: field.element.type, selected_option: { text: { type: 'plain_text', text: option?.text ?? project }, value: option?.value ?? project } } } } : {}
      return signed({ type: 'view_submission', ...about(app, user), trigger_id: `${++ids}.${workspaceId}.made-up`, view: { ...view, state: { values } }, response_urls: [], ...more }, app.signingSecret)
    },
    signed,
    wordsOf(view) {
      const texts = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(texts) : value && typeof value === 'object' ? ('text' in value && typeof value.text === 'string' ? [value.text] : Object.entries(value).filter(([k]) => !/^(?:options|option_groups|initial_option|placeholder)$/.test(k)).flatMap(([, v]) => texts(v))) : [])
      return texts(view.blocks).join('\n')
    },
    optionsOf(view) {
      const element = (view.blocks as Json[]).find((b) => b.type === 'input')?.element
      const options: Json[] = element?.options ?? (element?.option_groups ?? []).flatMap((g: Json) => g.options)
      return options.map((o) => ({ text: o.text.text, value: o.value }))
    },

    answersFor: (host) => host === SLACK_HOST,
    failure(status): SourceAnswer {
      if (status === 429) return { status, headers: { 'retry-after': '30' }, body: { ok: false, error: 'ratelimited' } }
      return { status, headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<!DOCTYPE html><title>Server Error | Slack</title>' }
    },
    handle(request: SourceRequest): SourceAnswer {
      const method = /^\/api\/([\w.]+)$/.exec(request.url.pathname)?.[1]
      if (!method) return { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<!DOCTYPE html><title>Slack</title>' }
      const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1]
      if (!token) return no('not_authed')
      const caller = tokens.get(token)
      if (!caller) return no('invalid_auth')
      const type = request.headers['content-type'] ?? ''
      const params: Json = Object.fromEntries(request.url.searchParams)
      const text = new TextDecoder().decode(request.body)
      if (text && /^application\/json/i.test(type)) Object.assign(params, JSON.parse(text))
      else if (text) Object.assign(params, Object.fromEntries(new URLSearchParams(text)))
      const needed = SCOPES[method]?.find((s) => !has(caller, s))
      const answer = needed ? missing(caller, needed) : (METHODS[method]?.(caller, params) ?? no(SCOPES[method] ? 'made_up_slack_does_not_do_this' : 'unknown_method', { req_method: method }))
      return { ...answer, headers: { 'x-oauth-scopes': scopesOf(caller).join(','), ...(needed ? { 'x-accepted-oauth-scopes': needed } : {}), ...answer.headers } }
    },
  }
}

/** What Slack refuses in a dialog (https://docs.slack.dev/reference/block-kit); null: it is fine. */
function viewProblem(view: Json | undefined): string | null {
  const long = (value: Json | undefined, max: number, name: string) => (value && (value.type !== 'plain_text' || value.text.length > max || value.text.length === 0) ? `${name} must be plain text of 1 to ${max} characters` : null)
  if (view?.type !== 'modal' || !Array.isArray(view.blocks) || view.blocks.length === 0 || view.blocks.length > 100) return 'missing required field: blocks'
  const hasInput = view.blocks.some((b: Json) => b.type === 'input')
  if (!view.title || (hasInput && !view.submit)) return 'missing required field: title or submit'
  for (const wrong of [long(view.title, 24, 'title'), long(view.submit, 24, 'submit'), long(view.close, 24, 'close')]) if (wrong) return wrong
  if (JSON.stringify(view).length > 250_000) return 'view is too large'
  if ((view.private_metadata ?? '').length > 3000) return 'private_metadata must be at most 3000 characters'
  if ((view.callback_id ?? '').length > 255) return 'callback_id must be at most 255 characters'
  for (const b of view.blocks as Json[]) {
    if (b.type === 'section' && !(b.text?.text?.length > 0 && b.text.text.length <= 3000)) return 'a section must have 1 to 3000 characters'
    if (b.type !== 'input') continue
    const { options, option_groups: groups, initial_option: first } = b.element as Json
    const lists: Json[][] = groups ? groups.map((g: Json) => g.options) : [options ?? []]
    if ((options && groups) || lists.length > 100 || lists.some((l) => l.length === 0 || l.length > 100)) return 'options must have 1 to 100 entries'
    const all = lists.flat()
    for (const o of all) if (long(o.text, 75, 'text') || !(o.value?.length > 0 && o.value.length <= 150)) return 'an option must have a text of 1 to 75 characters and a value of 1 to 150'
    if (first && !all.some((o) => JSON.stringify(o) === JSON.stringify(first))) return 'initial_option must be one of the options'
    for (const wrong of [long(b.label, 2000, 'label'), long(b.element.placeholder, 150, 'placeholder'), ...(groups ?? []).map((g: Json) => long(g.label, 75, 'label'))]) if (wrong) return wrong
  }
  return null
}
