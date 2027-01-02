/**
 * Slack: messages into channels, threads and to one person, files, and what was written. https://docs.slack.dev/reference/methods
 *
 * Slack knows no key against repeats. So each message of ours carries the number of its attempt where nobody sees it
 * (https://docs.slack.dev/messaging/message-metadata), and is found again by it. A file is put into a channel once for one number of a file.
 */
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { forSlack, fromSlack, markdownForSlack, numberIn } from '../messages/index.ts'
import { attemptAt, CLOCKS_MS, isText } from './common.ts'
import { goingOut } from './files.ts'
import type { AppFunction, AppFunctions, FunctionParts } from './index.ts'
import { wordsIn } from './texts/letter.ts'
import { markdownForStrangers } from './texts/there.ts'

type Ask = FunctionParts['ask']
const channelIn = ({ channel }: JsonObject): string => numberIn(channel, /^[CG][A-Z0-9]{6,20}$/, 'The channel is not named by its number, such as C0123456789. It stands in Slack at the end of the details of the channel. A name can change, so it is not taken.')
const threadIn = ({ thread }: JsonObject): string => numberIn(thread, /^\d{10}\.\d{6}$/, 'The thread is not named by the number of its first message, such as 1806400800.000100.')
const personIn = (value: Json | undefined): string => numberIn(value, /^[UW][A-Z0-9]{6,20}$/, 'A person is named by a number, such as U0123456789. "find-person" gives it for a mail address.')

const MOST_SIGNS = 40_000
const calledIn = ({ call }: JsonObject): string[] => (Array.isArray(call) ? call.map((one) => `<@${personIn(one)}>`) : [])
/** No sign of the text calls anybody. Only those whom the input names are called. */
function textOf(input: JsonObject): string {
  const sent = [...calledIn(input), forSlack(wordsIn(input))].join(' ')
  if (sent.length > MOST_SIGNS) throw new BadInput(`Slack takes ${MOST_SIGNS} characters in one message, and "&", "<" and ">" count as four or five. This one has ${sent.length}.`)
  return sent
}

/** "The cumulative limit for all markdown blocks in a single payload is 12,000 characters." https://docs.slack.dev/reference/block-kit/blocks/markdown-block, read on 2 January 2027 */
const MOST_MARKED = 12_000
/** Slack reads the Markdown itself. Whom the message calls stands above it: nothing says that a name calls somebody in such a block. */
function blocksOf(input: JsonObject): Json | null {
  if (input.marked !== true) return null
  const text = markdownForSlack(markdownForStrangers(String(input.text ?? '')))
  if (text.length > MOST_MARKED) throw new BadInput(`Slack takes ${MOST_MARKED} characters of a text with headings, lists and tables in one message. This one has ${text.length}. Send it in parts, or as a file.`)
  const called = calledIn(input)
  return [...(called.length > 0 ? [{ type: 'section', text: { type: 'mrkdwn', text: called.join(' ') } }] : []), { type: 'markdown', text }]
}

/** Where a message goes: a channel, a thread in it, or the direct messages with one person. */
async function placeOf({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<{ channel: string; thread?: string }> {
  if (input.person === undefined) return { channel: channelIn(input), ...(isText(input.thread) && { thread: threadIn(input) }) }
  const { value } = await ask({ method: 'POST', path: '/conversations.open', body: { users: '${input.person}' } }, { person: personIn(input.person) }, { prepares: true, mayRepeat: true })
  return { channel: (value as { channel: { id: string } }).channel.id }
}

const MARK = 'nexgile_attempt'
const say: AppFunction = async ({ input, ask }) => {
  // with blocks, these words stand in the notice, and where no blocks are shown
  const [text, blocks] = [textOf(input), blocksOf(input)]
  const values = { ...(await placeOf({ input, ask })), text, ...(blocks !== null && { blocks }) }
  const body = { channel: '${input.channel}', thread_ts: '${input.thread}', text: '${input.text}', ...(blocks !== null && { blocks: '${input.blocks}' }), unfurl_links: false, unfurl_media: false, metadata: { event_type: MARK, event_payload: { attempt: '${run.attempt}' } } }
  return (await ask({ method: 'POST', path: '/chat.postMessage', body }, values)).value!
}

interface Message { ts: string; text?: string; user?: string; bot_id?: string; thread_ts?: string; reply_count?: number; files?: Array<{ id: string; name?: string | null }>; metadata?: { event_type: string; event_payload: JsonObject } }
const PAGE = 200
/** A channel from the newest to the oldest, a thread from its beginning. */
async function written(ask: Ask, { thread, ...values }: { channel: string; thread?: string | undefined; since?: string; marks?: string }, most: number): Promise<Message[]> {
  const all: Message[] = []
  for (let next = ''; ; ) {
    const query = { channel: '${input.channel}', ts: '${input.ts}', oldest: '${input.since}', include_all_metadata: '${input.marks}', limit: String(Math.min(PAGE, most - all.length)), cursor: '${input.next}' }
    const { value } = await ask({ method: 'GET', path: thread === undefined ? '/conversations.history' : '/conversations.replies', query }, { ...values, ...(thread !== undefined && { ts: thread }), ...(next !== '' && { next }) })
    const page = value as unknown as { messages: Message[]; response_metadata?: { next_cursor?: string } }
    all.push(...page.messages)
    next = page.response_metadata?.next_cursor ?? ''
    if (next === '' || all.length >= most) return all
  }
}
const MOST_LOOKED = 2_000
const said: AppFunction = async (parts) => {
  const { run, ask } = parts
  const { channel, thread } = await placeOf(parts)
  const all = await written(ask, { channel, thread, since: String(Math.floor((Date.parse(attemptAt(run)) - CLOCKS_MS) / 1000)), marks: 'true' }, MOST_LOOKED)
  if (all.length >= MOST_LOOKED) throw new BadInput('So much was written there since then that nobody can say whether the message is there.')
  return { found: all.filter(({ metadata }) => metadata?.event_type === MARK && metadata.event_payload.attempt === run.attempt!).map(({ ts }) => ({ ts, channel })) }
}

const timeOf = (stamp: string): string => new Date(Number(stamp) * 1000).toISOString()
const plain = (text: string | undefined): string => fromSlack(text ?? '', { get: (id) => id })
const read: AppFunction = async ({ input, limit, ask }) => {
  const since = isText(input.since) ? { since: String(Math.floor(Date.parse(input.since) / 1000)) } : {}
  return (await written(ask, { channel: channelIn(input), ...(input.thread !== undefined && { thread: threadIn(input) }), ...since }, limit + 1)).map((one) => ({
    message: one.ts, person: one.user ?? null, isBot: one.bot_id !== undefined, text: plain(one.text), at: timeOf(one.ts), thread: one.thread_ts ?? null, answers: one.reply_count ?? 0, files: (one.files ?? []).map(({ id, name }) => ({ file: id, name: name ?? '' })),
  }))
}

interface Found { author_name?: string; author_user_id?: string; channel_id: string; channel_name?: string; message_ts: string; content: string; is_author_bot?: boolean; permalink: string }
const MOST_FOUND = 20
const find: AppFunction = async ({ input, limit, ask }) => {
  const seconds = (value: Json | undefined) => (isText(value) ? String(Math.floor(Date.parse(value) / 1000)) : null)
  const all: Found[] = []
  for (let next = ''; ; ) {
    const body = { query: '${input.words}', channel_types: 'public_channel,private_channel', content_types: 'messages', after: '${input.after}', before: '${input.before}', sort: '${input.sort}', limit: String(MOST_FOUND), cursor: '${input.next}' }
    const { value } = await ask({ method: 'POST', path: '/assistant.search.context', body, as: 'form' }, { words: input.words!, after: seconds(input.since), before: seconds(input.until), sort: input.newestFirst === true ? 'timestamp' : null, next: next || null })
    const { results, response_metadata: more } = value as unknown as { results: { messages: Found[] }; response_metadata?: { next_cursor?: string } }
    all.push(...results.messages)
    next = more?.next_cursor ?? ''
    if (next === '' || all.length > limit) break
  }
  return all.map((one) => ({ message: one.message_ts, channel: one.channel_id, channelName: one.channel_name ?? null, person: one.author_user_id ?? null, from: one.author_name ?? null, isBot: one.is_author_bot === true, text: plain(one.content), at: timeOf(one.message_ts), link: one.permalink }))
}

const MOST_BYTES = 100 * 1024 * 1024
const isIn = async (ask: Ask, file: string, channel: string): Promise<boolean> => {
  const { shares = {} } = ((await ask({ method: 'GET', path: '/files.info', query: { file: '${input.file}' } }, { file })).value as unknown as { file: { shares?: Record<string, JsonObject> } }).file
  return Object.values(shares).some((places) => Object.hasOwn(places, channel))
}
const putFile: AppFunction = async ({ input, file, known, writeDown, ask }) => {
  const [text, channel] = [textOf(input), channelIn(input)]
  let id = known?.file as string | undefined
  if (id === undefined) {
    const given = file(input.file)
    const data = goingOut(given, MOST_BYTES)
    if (data.size === 0) throw new BadInput(`"${given.name}" is empty, and Slack takes no empty file.`)
    const { value } = await ask({ method: 'POST', path: '/files.getUploadURLExternal', body: { filename: '${input.name}', length: String(data.size) }, as: 'form' }, { name: given.name }, { prepares: true, mayRepeat: true })
    const { upload_url: link, file_id: made } = value as JsonObject
    if (!isText(link) || !isText(made)) throw new TypeError('The answer of Slack does not say where the file goes.')
    await ask({ at: 'files', method: 'POST', path: '/' }, {}, { link, bytes: { data, type: given.type }, prepares: true, mayRepeat: true })
    id = made
    // until the next request nobody sees the file, and with this number Slack does it only once
    await writeDown({ file: id })
  } else if (await isIn(ask, id, channel)) return { file: id }
  const body = { files: [{ id: '${input.file}', title: '${input.title}' }], channel_id: '${input.channel}', thread_ts: '${input.thread}', initial_comment: '${input.text}' }
  try {
    await ask({ method: 'POST', path: '/files.completeUploadExternal', body }, { file: id, title: input.title ?? null, channel, thread: input.thread === undefined ? null : threadIn(input), text: text || null })
  } catch (error) {
    // a second try is refused when the first one was still at work
    if (known === null || !(await isIn(ask, id, channel))) throw error
  }
  return { file: id }
}

export const RUN: AppFunctions[string] = { say, said, read, find, 'put-file': putFile }
