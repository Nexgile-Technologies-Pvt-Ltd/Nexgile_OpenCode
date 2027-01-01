/**
 * The calls to Slack (CHN-3), over plain HTTP: its Web API, the host on which files lie, and the line of socket mode. No library of Slack is needed
 * for the few calls that are made here.
 *
 * Read on 28 December 2026: https://docs.slack.dev/apis/web-api, https://docs.slack.dev/apis/web-api/rate-limits and
 * https://docs.slack.dev/messaging/working-with-files
 */
import { type Fetch, type OpenSocket, retryAfterOf } from '../http.ts'
import { addressOf, answerIn, askFor, bytesOf, hostOf, type Json, objectIn, wordIn } from '../calls.ts'
import { ChannelProblem, type ChannelProblemCode } from '../channel.ts'

const SECOND = 1000
/** Every method answers within this time, or is asked again. */
const WITHIN_MS = 10 * SECOND
const FILE_WITHIN_MS = 25 * SECOND
const FILES = 'files.slack.com'

/** The methods that are called here, and which right of the app each needs. A test compares them with the rights in the app file. */
export const METHODS = {
  'auth.test': null,
  'users.info': 'users:read',
  'chat.postMessage': 'chat:write',
  'chat.update': 'chat:write',
  'conversations.open': 'im:write',
  /** Of the place: `im:history` in a chat with one person, and else that of the channel. In a private channel: `groups:history`. */
  'conversations.history': 'im:history',
  'conversations.replies': 'channels:history',
  'files.info': 'files:read',
  'files.getUploadURLExternal': 'files:write',
  'files.completeUploadExternal': 'files:write',
  'views.publish': null,
  /** With the token of the app, and not that of the bot. */
  'apps.connections.open': null,
} as const
/** Those that only a bot calls which works in the threads of channels (Cowork, DOR-5). A test compares them with the rights of that app. */
export const WORK_METHODS = {
  /** In a private channel: `groups:read`. */
  'conversations.info': 'channels:read',
  /** In a private channel: `groups:read`. */
  'conversations.members': 'channels:read',
  'users.conversations': 'channels:read',
  'chat.getPermalink': null,
  'auth.revoke': null,
} as const
export type SlackMethod = keyof typeof METHODS | keyof typeof WORK_METHODS

export interface SlackLogin {
  /** `xoxb-…`. Null: nobody has given one yet. */
  botToken(): Promise<string | null>
  /** `xapp-…`, for the line of socket mode. */
  appToken(): Promise<string | null>
}

export interface SlackDeps {
  fetch: Fetch
  socket: OpenSocket
  now: () => Date
  /** For a made-up service: `<at>/slack.com/api/…` stands for `https://slack.com/api/…`. */
  at?: string
}

/** What a refusal means for the message. Every other word means that Slack never takes it. */
export const MEANS: Readonly<Record<string, ChannelProblemCode>> = {
  ...Object.fromEntries(['ratelimited', 'rate_limited', 'message_limit_exceeded'].map((word) => [word, 'busy' as const])),
  ...Object.fromEntries(['internal_error', 'fatal_error', 'service_unavailable', 'request_timeout', 'team_added_to_org', 'temporarily_unavailable'].map((word) => [word, 'away' as const])),
  ...Object.fromEntries(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'not_allowed_token_type', 'no_permission', 'access_denied', 'org_login_required', 'ekm_access_denied', 'forbidden_team'].map((word) => [word, 'login' as const])),
  ...Object.fromEntries(['channel_not_found', 'not_in_channel', 'is_archived', 'user_not_found', 'user_not_visible', 'user_disabled', 'cannot_dm_bot', 'messages_tab_disabled', 'thread_not_found', 'restricted_action'].map((word) => [word, 'gone' as const])),
}

export class SlackService {
  /** What the app may do, as Slack said it with its last answer. */
  rights: readonly string[] | null = null

  constructor(
    private readonly login: SlackLogin,
    private readonly deps: SlackDeps,
  ) {}

  /**
   * One call of a method. Slack answers 200 to nearly everything, and says in the answer whether it did it. Some methods read no JSON, and all of
   * them read a form, in which an object is written as JSON.
   */
  async call(method: SlackMethod, values: Record<string, string | number | boolean | object | undefined> = {}): Promise<Json> {
    const isOfApp = method === 'apps.connections.open'
    const token = await (isOfApp ? this.login.appToken() : this.login.botToken())
    if (token === null) throw new ChannelProblem('login', isOfApp ? 'no_app_token' : 'no_token')
    const body = new URLSearchParams(Object.entries(values).flatMap(([name, value]): Array<[string, string]> => (value === undefined ? [] : [[name, typeof value === 'object' ? JSON.stringify(value) : String(value)]])))
    const answer = await askFor(this.deps.fetch, `${addressOf('slack.com', this.deps.at)}/api/${method}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(WITHIN_MS) })
    const said = await answerIn(answer)
    const rights = answer.headers.get('x-oauth-scopes')
    if (rights !== null && !isOfApp) this.rights = rights.split(/[ ,]+/).filter((right) => right !== '')
    if (answer.ok && said.ok === true) return said
    const word = wordIn(said.error) || `http_${answer.status}`
    const wait = retryAfterOf(answer.headers, this.deps.now())
    if (answer.status === 429) throw new ChannelProblem('busy', 'ratelimited', wait ?? 2 * SECOND)
    if (answer.status >= 500) throw new ChannelProblem('away', word, wait)
    throw new ChannelProblem(Object.hasOwn(MEANS, word) ? MEANS[word]! : 'refused', word, wait, word === 'missing_scope' ? wordIn(said.needed) || null : null)
  }

  /** The bytes of a file that somebody has sent, at most so many and one more. */
  async load(id: string, most: number): Promise<Uint8Array> {
    const file = objectIn((await this.call('files.info', { file: id })).file)
    const address = wordIn(file.url_private_download) || wordIn(file.url_private)
    // a file that lies elsewhere, such as a link to a document: the token of the bot goes to no other host
    if (hostOf(address, this.deps.at) !== FILES) throw new ChannelProblem('refused', 'file_elsewhere')
    const answer = await askFor(this.deps.fetch, address, { headers: { authorization: `Bearer ${(await this.login.botToken()) ?? ''}` }, redirect: 'manual', signal: AbortSignal.timeout(FILE_WITHIN_MS) })
    const isPage = /^text\/html\b/i.test(answer.headers.get('content-type') ?? '') && wordIn(file.mimetype) !== 'text/html'
    if (answer.ok && !isPage) return bytesOf(answer, most)
    await answer.body?.cancel()
    // whoever may not have it is sent to the page on which people sign in
    if (answer.status < 400) throw new ChannelProblem('refused', 'file_not_given')
    throw new ChannelProblem(answer.status === 429 ? 'busy' : answer.status >= 500 ? 'away' : 'refused', 'file_not_given', retryAfterOf(answer.headers, this.deps.now()))
  }

  /** Brings a file to Slack. Nobody sees it before `files.completeUploadExternal` says where it goes. Its number. */
  async bring(name: string, bytes: Uint8Array): Promise<string> {
    const { upload_url: address, file_id: id } = await this.call('files.getUploadURLExternal', { filename: name, length: bytes.length })
    if (hostOf(wordIn(address), this.deps.at) !== FILES) throw new ChannelProblem('refused', 'file_elsewhere')
    const answer = await askFor(this.deps.fetch, wordIn(address), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes as Uint8Array<ArrayBuffer>, redirect: 'error', signal: AbortSignal.timeout(FILE_WITHIN_MS) })
    await answer.body?.cancel()
    if (!answer.ok) throw new ChannelProblem(answer.status === 429 ? 'busy' : answer.status >= 500 ? 'away' : 'refused', 'file_not_taken', retryAfterOf(answer.headers, this.deps.now()))
    return wordIn(id)
  }

  /** Says something to whoever has written a command, where they wrote it, and to nobody else: https://docs.slack.dev/interactivity/handling-user-interaction#message_responses */
  async respond(address: string, text: string): Promise<void> {
    if (hostOf(address, this.deps.at) !== 'hooks.slack.com') throw new ChannelProblem('refused', 'answer_elsewhere')
    const answer = await askFor(this.deps.fetch, address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ response_type: 'ephemeral', text }), redirect: 'error', signal: AbortSignal.timeout(WITHIN_MS) })
    await answer.body?.cancel()
  }

  /** A new line of socket mode. Its address holds for one line, and for half a minute. */
  async openLine(): Promise<WebSocket> {
    const address = wordIn((await this.call('apps.connections.open')).url)
    const { at } = this.deps
    const isOfSlack = at === undefined ? address.startsWith('wss://') && /(?:^|\.)slack\.com$/.test(new URL(address).hostname) : address.startsWith(`${at.replace(/^http/, 'ws')}/`)
    if (!isOfSlack) throw new ChannelProblem('refused', 'line_elsewhere')
    return this.deps.socket(address)
  }
}
