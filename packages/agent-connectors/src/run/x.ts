/**
 * X: posts, mentions, messages, accounts, lists. https://docs.x.com/x-api/introduction
 *
 * X answers with a good status also when it shows nothing: what is missing stands in "errors" beside it, with the reason. It takes a key against repeats
 * with a new post and calls it "best effort", so a post is also looked for among the own ones before it is written again. A message has no such key and
 * is found again by its text and its time.
 */
import { BadInput, NotAllowed, NotDone, NotReady, NotYet } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { attemptAt, CLOCKS_MS, isText, isTooEarly } from './common.ts'
import { base64Of, inParts, wholeOf } from './files.ts'
import type { AppFile, AppFunctions, AskedAnswer, FunctionParts } from './index.ts'
import type { AppShows, ShownBefore, ShownPart, ShowParts } from './shown.ts'

const [SECOND, MINUTE, DAY] = [1_000, 60_000, 86_400_000]
const MB = 1_000_000
type Asks = Pick<FunctionParts, 'ask'>

// ── What X answers ──────────────────────────────────────────────

interface Problem { type?: string; title?: string; detail?: string; resource_id?: string; value?: string }
interface Said<Data> { data?: Data; errors?: Problem[]; includes?: { users?: User[]; media?: Media[] }; meta?: { next_token?: string } }
interface Metrics { repost_count?: number; retweet_count?: number; reply_count?: number; like_count?: number; quote_count?: number; bookmark_count?: number; impression_count?: number; url_link_clicks?: number; user_profile_clicks?: number; engagements?: number }
interface Link { url?: string; expanded_url?: string; media_key?: string }
interface Post {
  id: string
  text: string
  created_at?: string
  author_id?: string
  conversation_id?: string
  lang?: string
  referenced_posts?: Array<{ type: string; id: string }>
  attachments?: { media_keys?: string[] }
  entities?: { urls?: Link[] }
  /** The whole text of one with more than 280 signs. */
  note_post?: { text?: string; entities?: { urls?: Link[] } }
  public_metrics?: Metrics
  non_public_metrics?: Metrics
}
interface User { id: string; name: string; username: string; description?: string; location?: string; url?: string; protected?: boolean; created_at?: string; verified_type?: string; subscription_type?: string; public_metrics?: { followers_count?: number; post_count?: number; tweet_count?: number }; entities?: { url?: { urls?: Link[] } } }
interface Media { media_key: string; type?: string; alt_text?: string; url?: string; preview_image_url?: string }
interface Message { id: string; text?: string; event_type?: string; created_at?: string; sender_id?: string; dm_conversation_id?: string }
interface List { id: string; name?: string; private?: boolean; member_count?: number; follower_count?: number; owner_id?: string }

const POST_FIELDS = 'author_id,conversation_id,created_at,referenced_posts,public_metrics,attachments,lang,entities,note_post'
const USER_FIELDS = 'id,name,username,description,location,url,entities,protected,created_at,verified_type,public_metrics'
const OF_POSTS = { 'post.fields': POST_FIELDS, expansions: 'author_id', 'user.fields': 'name,username' }

/** What X says of something that it does not show, for whoever has asked for it. */
class NotThere extends BadInput {}
function refused(problems: readonly Problem[] | undefined, what: string): Error {
  const [first] = problems ?? []
  const kind = first?.type?.split('/').at(-1)
  if (kind === 'not-authorized-for-resource') return new NotAllowed(`X does not show ${what} to this account: it shows its posts only to some.`)
  if (kind === 'user-suspended' || /suspended/i.test(first?.detail ?? '')) return new BadInput(`X does not show ${what}: the account is locked over there.`)
  if (kind === 'resource-not-found' || first === undefined) return new NotThere(`X has no such thing as ${what}, or it was deleted.`)
  return new BadInput(`X does not show ${what}: ${first.detail ?? first.title ?? 'it does not say why'}`)
}
/** One thing. An answer without it says why in "errors". */
function oneOf<Data extends object>({ value }: AskedAnswer, isWhole: (one: Data) => boolean, what: string): { data: Data; includes: NonNullable<Said<Data>['includes']> } {
  const { data, errors, includes = {} } = (isObject(value) ? value : {}) as Said<Data>
  if (data === undefined && errors !== undefined) throw refused(errors, what)
  if (data === undefined || !isWhole(data)) throw new TypeError('X gave half an answer.')
  return { data, includes }
}
/** A list, page after page. X leaves "data" out when nothing is there, and then "meta" says so. */
async function listed<Data>(page: (token: string | undefined, count: number) => Promise<AskedAnswer>, most: number, { size = 100, least = 1 } = {}, isWanted: (one: Data) => boolean = () => true): Promise<{ all: Data[]; users: Map<string, User>; more: boolean }> {
  const all: Data[] = []
  const users = new Map<string, User>()
  let token: string | undefined
  for (;;) {
    const { value } = await page(token, Math.max(least, Math.min(size, most + 1 - all.length)))
    const { data, includes, meta, errors } = (isObject(value) ? value : {}) as Said<Data[]>
    if (data === undefined && meta === undefined) throw errors === undefined ? new TypeError('X gave half an answer.') : refused(errors, 'this')
    for (const one of includes?.users ?? []) users.set(one.id, one)
    all.push(...(data ?? []).filter(isWanted))
    token = meta?.next_token
    if (token === undefined || all.length > most) return { all: all.slice(0, most), users, more: all.length > most || token !== undefined }
  }
}
const isPost = ({ id, text }: Post): boolean => isText(id) && typeof text === 'string'
const isUser = ({ id, username }: User): boolean => isText(id) && isText(username)

// ── Numbers, names and addresses ──────────────────────────────────

function postIn(value: Json | undefined): string {
  const [, number] = /^\s*(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^\s?#]*\/status(?:es)?\/)?(\d{1,19})(?:[/?#]\S*)?\s*$/i.exec(String(value ?? '')) ?? []
  if (number === undefined) throw new BadInput('A post is named by its number, such as 1346889436626259968, or by its address at X.')
  return number
}
function listIn(value: Json | undefined): string {
  const [, number] = /^\s*(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/i\/lists\/)?(\d{1,19})(?:[/?#]\S*)?\s*$/i.exec(String(value ?? '')) ?? []
  if (number === undefined) throw new BadInput('A list is named by its number, or by its address at X. "Read the lists" gives it.')
  return number
}
/** "@northwind", "northwind" or its address. A name of digits alone needs its "@", because a number is one of an account. */
function accountIn(value: Json | undefined): { id: string } | { handle: string } | null {
  const text = String(value ?? '').trim()
  if (/^\d{1,19}$/.test(text)) return { id: text }
  const [, handle] = /^(?:https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/|@)?([A-Za-z0-9_]{1,20})(?:[/?#]\S*)?$/i.exec(text) ?? []
  return handle === undefined ? null : { handle }
}
const linkOf = (post: string, handle = 'i'): string => `https://x.com/${handle}/status/${post}`
const linkOfList = (list: string): string => `https://x.com/i/lists/${list}`

/** An account by its name or its number. */
async function userOf({ ask }: Asks, value: Json | undefined): Promise<User> {
  const named = accountIn(value)
  if (named === null) throw new BadInput('An account is named by its name behind @, such as northwind, by its address or by its number.')
  const query = { 'user.fields': USER_FIELDS }
  const answer = 'id' in named ? await ask({ method: 'GET', path: '/users/{id}', query }, named) : await ask({ method: 'GET', path: '/users/by/username/{handle}', query }, named)
  return oneOf<User>(answer, isUser, 'handle' in named ? `the account @${named.handle}` : `the account ${named.id}`).data
}
const ourselves = async ({ ask }: Asks): Promise<User> => oneOf<User>(await ask({ method: 'GET', path: '/users/me', query: { 'user.fields': 'id,name,username,protected,subscription_type,verified_type' } }, {}), isUser, 'the own account').data

// ── A post, as people read it ─────────────────────────────────────

const SIGNS: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' }
/** X writes three signs as HTML does. */
const plain = (text: string): string => text.replace(/&(?:amp|lt|gt);/g, (sign) => SIGNS[sign]!)
/** X puts a short address in place of each link, and adds one for the pictures. */
function textOf({ text, entities, note_post: note }: Post): string {
  let whole = plain(note?.text ?? text)
  for (const { url, expanded_url: address, media_key: media } of note?.entities?.urls ?? entities?.urls ?? []) {
    if (isText(url) && isText(address)) whole = whole.replaceAll(url, media === undefined && !/\/status\/\d+\/(?:photo|video)\/\d+$/.test(address) ? address : '')
  }
  return whole.trimEnd()
}
const refersTo = ({ referenced_posts: all = [] }: Post, type: string): string | undefined => all.find((one) => one.type === type)?.id

function postFrom(one: Post, users: ReadonlyMap<string, User>): JsonObject {
  const { id, created_at: at, author_id: by, conversation_id: talk, lang, attachments, public_metrics: numbers } = one
  if (!isPost(one) || !isText(at) || !isText(by)) throw new TypeError('X gave half an answer.')
  const user = users.get(by)
  const [answerTo, quotes] = [refersTo(one, 'replied_to'), refersTo(one, 'quoted')]
  return {
    post: id, text: textOf(one), writtenAt: new Date(at).toISOString(), person: by, ...(user && { name: user.name, handle: user.username }), ...(answerTo !== undefined && { answerTo }), ...(quotes !== undefined && { quotes }),
    ...(isText(talk) && { talk }), ...(isText(lang) && { language: lang }), hasPicture: (attachments?.media_keys ?? []).length > 0,
    ...(numbers && { likes: numbers.like_count ?? 0, answers: numbers.reply_count ?? 0, reposts: numbers.repost_count ?? numbers.retweet_count ?? 0, views: numbers.impression_count ?? 0 }), link: linkOf(id, user?.username),
  }
}
const KINDS: Readonly<Record<string, string>> = { photo: 'picture', video: 'video', animated_gif: 'moving_picture' }

/** Times go to X without parts of a second. */
const timeAt = (value: Json | undefined): string => new Date(String(value)).toISOString().replace(/\.\d+Z$/, 'Z')
function between({ since, until }: JsonObject): JsonObject {
  if (isText(since) && isText(until) && Date.parse(since) >= Date.parse(until)) throw new BadInput('"since" lies after "until".')
  return { ...(isText(since) && { start: timeAt(since) }), ...(isText(until) && { end: timeAt(until) }) }
}
/** The names behind "?" for the times that are there: X refuses an empty one. */
const timesIn = (values: JsonObject): Record<string, string> => ({ ...(values.start !== undefined && { start_time: '${input.start}' }), ...(values.end !== undefined && { end_time: '${input.end}' }) })

type OfAccount = { since?: Json; until?: Json; exclude?: string }
async function postsBy({ ask }: Asks, id: string, path: '/users/{id}/tweets' | '/users/{id}/mentions', { since, until, exclude }: OfAccount, most: number): Promise<{ all: Post[]; users: Map<string, User>; more: boolean }> {
  const values = { id, ...between({ since: since ?? null, until: until ?? null }) }
  return listed<Post>((token, count) => ask({ method: 'GET', path, query: { ...OF_POSTS, ...timesIn(values), ...(exclude !== undefined && { exclude }), max_results: '${input.count}', ...(token !== undefined && { pagination_token: '${input.token}' }) } }, { ...values, count, ...(token !== undefined && { token }) }), most, { least: 5 })
}
const postsAs = ({ all, users, more }: { all: Post[]; users: ReadonlyMap<string, User>; more: boolean }): JsonObject => ({ found: all.map((one) => postFrom(one, users)), more })

// ── How long a post is ─────────────────────────────────────────

const MOST_SIGNS = 280
const MOST_PAID_SIGNS = 25_000
/** What X counts as one. Everything else, such as Chinese or an emoji, counts two. https://docs.x.com/fundamentals/counting-characters */
const isNarrow = (sign: number): boolean => sign <= 4_351 || (sign >= 8_192 && sign <= 8_205) || (sign >= 8_208 && sign <= 8_223) || (sign >= 8_242 && sign <= 8_247)
const ADDRESS = /https?:\/\/[^\s<>"]+/gi
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3/u
const LINK_SIGNS = 23
const clusters = new Intl.Segmenter('en', { granularity: 'grapheme' })

export function signsOf(text: string): number {
  let links = 0
  const rest = text.normalize('NFC').replace(ADDRESS, () => (links++, ''))
  let signs = links * LINK_SIGNS
  for (const { segment } of clusters.segment(rest)) {
    if (EMOJI.test(segment)) signs += 2
    else for (const one of segment) signs += isNarrow(one.codePointAt(0)!) ? 1 : 2
  }
  return signs
}
const PAYS = ['premium', 'premiumplus']
const mostFor = ({ subscription_type: paid = '' }: User): number => (PAYS.includes(paid.toLowerCase().replace(/[^a-z]/g, '')) ? MOST_PAID_SIGNS : MOST_SIGNS)
function fitsIn(text: string, user: User, which: string): void {
  const [signs, most] = [signsOf(text), mostFor(user)]
  if (signs > most) throw new BadInput(`${which} has ${signs} signs as X counts them, and @${user.username} can write ${most}. A link counts ${LINK_SIGNS}, an emoji 2.`)
}

// ── Pictures and videos ──────────────────────────────────────────

const PICTURES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const VIDEOS = ['video/mp4', 'video/quicktime']
const MOST_PICTURE = 5 * MB
const MOST_VIDEO = 512 * MB
/** A part in JSON may have 4 MB. */
const PART = 4 * MB

function pictureOf(file: FunctionParts['file'], id: Json): AppFile {
  const one = file(id)
  if (!PICTURES.includes(one.type)) throw new BadInput(`X takes a picture as JPG, PNG, GIF or WEBP, and "${one.name}" is something else.`)
  if (one.size > MOST_PICTURE) throw new BadInput(`"${one.name}" has more than 5 MB.`)
  return one
}
function videoOf(file: FunctionParts['file'], id: Json): AppFile {
  const one = file(id)
  if (!VIDEOS.includes(one.type)) throw new BadInput(`X takes a video as MP4 or MOV, and "${one.name}" is something else.`)
  if (one.size > MOST_VIDEO) throw new BadInput(`"${one.name}" has more than 512 MB.`)
  return one
}

/** A call waits so long for X in all. A video that needs more is asked for by the next one. */
const MOST_WAIT = 8 * SECOND
interface Working { id: string; processing_info?: { state?: string; check_after_secs?: number } }
/** Nobody sees a picture before a post has it, so it goes again when no answer comes. */
async function pictureOver({ ask, file }: Pick<FunctionParts, 'ask' | 'file'>, id: Json, category: 'tweet_image' | 'dm_image'): Promise<string> {
  const media = base64Of(await wholeOf(pictureOf(file, id), MOST_PICTURE))
  return oneOf<Working>(await ask({ method: 'POST', path: '/media/upload', body: { media: '${input.media}', media_category: category } }, { media }, { prepares: true, mayRepeat: true }), ({ id: number }) => isText(number), 'the picture').data.id
}
/** `sent`: how many parts are there. X takes the same part twice and keeps the last one, so whatever was on its way goes once more. */
interface Video { id: string; sent: number; isWhole?: boolean }
async function videoOver({ ask, file, wait }: Pick<FunctionParts, 'ask' | 'file' | 'wait'>, id: Json, known: Video | null, keep: (now: Video) => Promise<void>): Promise<string> {
  const one = videoOf(file, id)
  const hasId = ({ id: number }: Working) => isText(number)
  let now = known
  if (now === null) {
    const { data } = oneOf<Working>(await ask({ method: 'POST', path: '/media/upload/initialize', body: { media_type: '${input.type}', total_bytes: '${input.size}', media_category: 'tweet_video' } }, { type: one.type, size: one.size }, { prepares: true, mayRepeat: true }), hasId, 'the video')
    await keep((now = { id: data.id, sent: 0 }))
  }
  let state: Working['processing_info'] = { state: 'pending' }
  if (!now.isWhole) {
    let index = 0
    for await (const { data } of inParts(one, PART)) {
      if (index++ < now.sent) continue
      await ask({ method: 'POST', path: '/media/upload/{id}/append', body: { media: '${input.media}', segment_index: '${input.index}' } }, { id: now.id, media: base64Of(data), index: index - 1 }, { prepares: true, mayRepeat: true })
      await keep((now = { id: now.id, sent: index }))
    }
    state = oneOf<Working>(await ask({ method: 'POST', path: '/media/upload/{id}/finalize' }, { id: now.id }, { prepares: true, mayRepeat: true }), hasId, 'the video').data.processing_info
    await keep((now = { ...now, isWhole: true }))
  }
  let left = MOST_WAIT
  for (let count = 0; state !== undefined && state.state !== 'succeeded'; count++) {
    if (state.state === 'failed') throw new NotDone('X cannot read this video, so nothing was posted. It may be damaged, too long, or in a form that X does not take.')
    if (count > 0 || known?.isWhole !== true) {
      const ms = Math.min(5 * SECOND, (state.check_after_secs ?? 1) * SECOND)
      if (ms > left) throw new NotReady('X is still working on the video, so nothing was posted yet.')
      left -= ms
      await wait(ms)
    }
    state = oneOf<Working>(await ask({ method: 'GET', path: '/media/upload', query: { command: 'STATUS', media_id: '${input.id}' } }, { id: now.id }), hasId, 'the video').data.processing_info
  }
  return now.id
}

// ── Writing a post ──────────────────────────────────────────

interface Ready { text: string; reply_settings?: string; made_with_ai?: boolean; paid_partnership?: boolean; quote_tweet_id?: string; answers?: string }

const rowIn = ({ post, row }: JsonObject): string[] => [...new Set([postIn(post), ...((row ?? []) as Json[]).map(postIn)])]

/** Posts that have to be there, in the same order. Null: the plan of the program may write and not read, so X shows it none. */
async function postsThere({ ask }: Asks, ids: readonly string[], users = new Map<string, User>()): Promise<Post[] | null> {
  const { status, value } = await ask({ method: 'GET', path: '/tweets', query: { ids: '${input.ids}', ...OF_POSTS } }, { ids: ids.join(',') }, { takes: [403], only: ['client-forbidden'] })
  if (status === 403) return null
  const { data = [], errors, includes = {} } = (isObject(value) ? value : {}) as Said<Post[]>
  for (const one of includes.users ?? []) users.set(one.id, one)
  return ids.map((id) => {
    const one = data.find((each) => each.id === id)
    if (one === undefined || !isPost(one)) throw refused(errors?.filter(({ resource_id: of }) => of === id), `the post ${id}`)
    return one
  })
}
/**
 * The posts that an own one belongs to, for whoever says yes. A post of the account itself is shown with its words. Of somebody else's post there is only
 * the way to it: what a person said yes to stays in the record for years, and X wants the words of others gone when they take them back.
 */
async function postsBefore(asks: Asks, ids: readonly string[], user: User): Promise<Map<string, { link: string; words?: string }>> {
  if (ids.length === 0) return new Map()
  const users = new Map<string, User>()
  const all = await postsThere(asks, ids, users)
  if (all === null) return new Map(ids.map((id) => [id, { link: linkOf(id) }]))
  return new Map(all.map((one) => [one.id, { link: linkOf(one.id, users.get(one.author_id ?? '')?.username), ...(one.author_id === user.id && { words: `@${user.username}: ${textOf(one)}` }) }]))
}

/** The finished posts, with everything but the numbers that X gives to pictures and to the posts before. */
async function postToCome({ input, ask, file }: Pick<ShowParts, 'input' | 'ask' | 'file'>): Promise<ShownBefore> {
  const texts = [String(input.text), ...((input.row ?? []) as string[])]
  const pictures = (input.pictures ?? []) as string[]
  const shows = (input.pictureTexts ?? []) as string[]
  if (pictures.length > 0 && isText(input.video)) throw new BadInput('X shows pictures or a video in a post, and not both.')
  if (shows.length > pictures.length) throw new BadInput('"pictureTexts" says what the pictures show, and has more texts than there are pictures.')
  for (const one of pictures) pictureOf(file, one)
  if (isText(input.video)) videoOf(file, input.video)
  const [answers, quotes] = [isText(input.answerTo) ? postIn(input.answerTo) : undefined, isText(input.quotes) ? postIn(input.quotes) : undefined]
  if (quotes !== undefined && (pictures.length > 0 || isText(input.video))) throw new BadInput('X shows another post or pictures below the text, and not both.')
  const user = await ourselves({ ask })
  texts.forEach((text, index) => fitsIn(text, user, texts.length === 1 ? 'The text' : `Post ${index + 1} of the row`))
  if (new Set(texts.map((text) => text.trim())).size < texts.length) throw new BadInput('Two posts of the row have the same text, and X takes the same text only once.')
  const files = [...pictures, ...(isText(input.video) ? [input.video] : [])]
  const said: Ready = { text: texts[0]!, ...(isText(input.whoAnswers) && { reply_settings: input.whoAnswers }), ...(input.madeWithAi === true && { made_with_ai: true }), ...(input.isPaid === true && { paid_partnership: true }), ...(quotes !== undefined && { quote_tweet_id: quotes }), ...(answers !== undefined && { answers }) }
  const parts: ShownPart[] = texts.map((text, index) => ({ ...(texts.length > 1 && { title: `${index + 1} of ${texts.length}` }), text, ...(index === 0 && files.length > 0 && { files }), raw: index === 0 ? { ...said } : { text } }))
  if (pictures.length > 0) parts.push({ title: 'For people who cannot see the pictures', text: pictures.map((_, index) => `${index + 1}. ${isText(shows[index]) ? shows[index] : 'Nobody has written what it shows.'}`).join('\n') })
  const before = await postsBefore({ ask }, [answers, quotes].filter(isText), user)
  const [answered, quoted] = [answers, quotes].map((id) => (id === undefined ? undefined : before.get(id)))
  if (answered?.words) parts.unshift({ title: 'It answers this post', text: answered.words })
  if (quoted) parts.push({ title: 'This post stands below it', text: quoted.words ?? quoted.link })
  return {
    as: { name: user.name, handle: `@${user.username}` }, parts,
    facts: [...(answered ? [{ kind: 'stands_in' as const, value: answered.link }] : []), { kind: 'seen_by', value: user.protected === true ? 'The people whom the account lets in' : 'Everybody' }],
  }
}

/** So long the list of the own posts may not know yet what is new. */
const BEHIND_MS = 30 * SECOND
interface Begun { index: number; at: string }

/**
 * Each post of a row is written down before it goes out. When no answer came, it is looked for among the own posts before it goes once more, with the same key.
 * Whoever may write and not read gets no second try without that look: then a person has to look.
 */
async function writePost(parts: FunctionParts): Promise<JsonObject> {
  const { input, ask, agreed, known, writeDown, now, me } = parts
  const all = (agreed ?? (await postToCome(parts))).parts.flatMap(({ raw }) => (raw === undefined ? [] : [raw as unknown as Ready]))
  const over = { pictures: {}, posts: [], ...known } as unknown as { pictures: Record<string, string>; described: number; video?: Video; posts: string[]; begun?: Begun }
  const keep = (): Promise<void> => writeDown({ ...over } as unknown as JsonObject)

  const media: string[] = []
  for (const [index, one] of ((input.pictures ?? []) as string[]).entries()) {
    if (over.posts.length > 0 || over.begun !== undefined) media.push(over.pictures[one]!)
    else {
      if (over.pictures[one] === undefined) {
        over.pictures[one] = await pictureOver(parts, one, 'tweet_image')
        await keep()
      }
      const shows = ((input.pictureTexts ?? []) as string[])[index]
      if (isText(shows)) await ask({ method: 'POST', path: '/media/metadata', body: { id: '${input.id}', metadata: { alt_text: { text: '${input.shows}' } } } }, { id: over.pictures[one], shows }, { prepares: true, mayRepeat: true })
      media.push(over.pictures[one])
    }
  }
  if (isText(input.video)) media.push(over.posts.length > 0 || over.begun !== undefined ? over.video!.id : await videoOver(parts, input.video, over.video ?? null, async (video) => { over.video = video; await keep() }))

  for (let index = over.posts.length; index < all.length; index++) {
    const { answers = over.posts[index - 1], ...body } = all[index]!
    if (over.begun?.index === index) {
      const there = await ownPost(parts, await me(), body.text, answers, over.begun.at)
      if (there === null) {
        const left = Date.parse(over.begun.at) + BEHIND_MS - now().getTime()
        if (left > 0) throw new NotYet('No answer came from X, and its list of the own posts may not know a new one yet.', left)
      } else {
        over.posts.push(there)
        delete over.begun
        await keep()
        continue
      }
    }
    over.begun = { index, at: over.begun?.index === index ? over.begun.at : now().toISOString() }
    await keep()
    const post = { ...body, ...(answers !== undefined && { reply: { in_reply_to_tweet_id: answers } }), ...(index === 0 && media.length > 0 && { media: { media_ids: media } }) }
    const { data } = oneOf<Post>(await ask({ method: 'POST', path: '/tweets', headers: { 'Idempotency-Key': `\${run.key}-${index}` }, body: '${input.post}' }, { post: post as unknown as JsonObject }), ({ id }) => isText(id), 'the post')
    over.posts.push(data.id)
    delete over.begun
    await keep()
  }
  const [first] = over.posts
  return { post: first!, link: linkOf(first!), ...(over.posts.length > 1 && { row: over.posts }) }
}
/** The number of the own post with this text, written since then as an answer to the same one. */
async function ownPost({ ask }: Asks, id: string, text: string, answers: string | undefined, since: string): Promise<string | null> {
  const { all } = await postsBy({ ask }, id, '/users/{id}/tweets', { since: new Date(Date.parse(since) - CLOCKS_MS).toISOString() }, 200)
  return all.find((one) => sameText(textOf(one), text) && refersTo(one, 'replied_to') === answers)?.id ?? null
}
const sameText = (one: string, other: string): boolean => inOneLine(one) === inOneLine(other)
const inOneLine = (text: string): string => text.normalize('NFC').replace(/\s+/g, ' ').replace(/(https?:\/\/[^\s/]+)\/(?=\s|$)/g, '$1').trim()

// ── Messages ──────────────────────────────────────────────────

const MESSAGES = { 'dm_event.fields': 'id,text,event_type,created_at,sender_id,dm_conversation_id', event_types: 'MessageCreate' }
const messagesWith = (ask: FunctionParts['ask'], person: string | null, most: number, isWanted?: (one: Message) => boolean, users = false) =>
  listed<Message>((token, count) => ask({ method: 'GET', path: person === null ? '/dm_events' : '/dm_conversations/with/{person}/dm_events', query: { ...MESSAGES, ...(users && { expansions: 'sender_id', 'user.fields': 'name,username' }), max_results: '${input.count}', ...(token !== undefined && { pagination_token: '${input.token}' }) } }, { ...(person !== null && { person }), count, ...(token !== undefined && { token }) }), most, {}, isWanted)

async function messageToCome({ input, ask, file }: Pick<ShowParts, 'input' | 'ask' | 'file'>): Promise<ShownBefore> {
  if (isText(input.picture)) pictureOf(file, input.picture)
  const [user, to] = [await ourselves({ ask }), await userOf({ ask }, input.to)]
  if (user.id === to.id) throw new BadInput('This is the account of the connection itself.')
  return { as: { name: user.name, handle: `@${user.username}` }, parts: [{ to: `${to.name}, @${to.username}`, text: String(input.text), ...(isText(input.picture) && { files: [input.picture] }), raw: { person: to.id } }], people: 1 }
}

// ── Lists ──────────────────────────────────────────────────

const LIST_FIELDS = 'id,name,private,member_count,follower_count,owner_id'
const listThere = async ({ ask }: Asks, list: string): Promise<List> => oneOf<List>(await ask({ method: 'GET', path: '/lists/{list}', query: { 'list.fields': LIST_FIELDS } }, { list }), ({ id }) => isText(id), `the list ${list}`).data

const CHECKED: Readonly<Record<string, string>> = { blue: 'person', business: 'company', government: 'office' }
function personFrom(user: User): JsonObject {
  if (!isUser(user) || typeof user.name !== 'string') throw new TypeError('X gave half an answer.')
  const { id, name, username, description, location, entities, url, protected: isPrivate = false, created_at: since, verified_type: checked = '', public_metrics: numbers } = user
  const website = entities?.url?.urls?.[0]?.expanded_url ?? url
  return {
    person: id, name, handle: username, ...(isText(description) && { about: plain(description) }), ...(isText(location) && { place: plain(location) }), ...(isText(website) && { website }), ...(numbers && { followers: numbers.followers_count ?? 0, posts: numbers.post_count ?? numbers.tweet_count ?? 0 }),
    isPrivate, ...(CHECKED[checked] !== undefined && { checked: CHECKED[checked] }), ...(isText(since) && { since: new Date(since).toISOString() }), link: `https://x.com/${username}`,
  }
}

export const RUN: AppFunctions[string] = {
  async find({ input, ask, limit, now }) {
    const { since, until } = input
    const [oldest, today] = [now().getTime() - 7 * DAY, now().getTime()]
    if (isText(until) && Date.parse(until) <= oldest) throw new BadInput('X searches only in the last seven days. "Read the posts of an account" gives older ones of one account.')
    if (isText(since) && Date.parse(since) >= today) throw new BadInput('This time has not begun.')
    // X refuses a time that lies more than seven days back, and one that lies less than ten seconds back
    const times = between({ since: isText(since) && Date.parse(since) > oldest + MINUTE ? since : null, until: isText(until) && Date.parse(until) < today - 30 * SECOND ? until : null })
    const from = isText(input.from) ? accountIn(input.from) : undefined
    if (from === null) throw new BadInput('An account is named by its name behind @, such as northwind, by its address or by its number.')
    if (isText(input.language) && !/^[a-z]{2,3}$/i.test(input.language)) throw new BadInput('A language has two letters, such as en or de.')
    const words = [String(input.words).trim(), from && `from:${'id' in from ? from.id : from.handle}`, isText(input.language) && `lang:${input.language.toLowerCase()}`, input.withReposts !== true && '-is:retweet'].filter(isText).join(' ')
    if (words.length > 512) throw new BadInput('X takes a search of at most 512 signs.')
    const values = { words, order: isText(input.order) ? input.order : 'recency', ...times }
    return postsAs(await listed<Post>((token, count) => ask({ method: 'GET', path: '/tweets/search/recent', query: { query: '${input.words}', sort_order: '${input.order}', ...OF_POSTS, ...timesIn(times), max_results: '${input.count}', ...(token !== undefined && { next_token: '${input.token}' }) } }, { ...values, count, ...(token !== undefined && { token }) }), limit, { least: 10 }))
  },
  async post({ input, ask }) {
    const id = postIn(input.post)
    const answer = await ask({ method: 'GET', path: '/tweets/{id}', query: { 'post.fields': POST_FIELDS, expansions: 'author_id,attachments.media_keys', 'user.fields': 'name,username', 'media.fields': 'type,alt_text,url,preview_image_url' } }, { id })
    const { data, includes } = oneOf<Post>(answer, isPost, `the post ${id}`)
    const media = (includes.media ?? []).map(({ type = '', alt_text: shows, url, preview_image_url: small }) => ({ kind: KINDS[type] ?? 'picture', ...(isText(shows) && { shows }), ...((isText(url) || isText(small)) && { link: (url ?? small)! }) }))
    return { ...postFrom(data, new Map((includes.users ?? []).map((one) => [one.id, one]))), ...(media.length > 0 && { pictures: media }) }
  },
  async 'posts-of'(parts) {
    const { input, limit, me } = parts
    const id = isText(input.account) ? (await userOf(parts, input.account)).id : await me()
    const without = [input.withAnswers !== true && 'replies', input.withReposts !== true && 'retweets'].filter(isText).join(',')
    return postsAs(await postsBy(parts, id, '/users/{id}/tweets', { since: input.since, until: input.until, ...(without !== '' && { exclude: without }) }, limit))
  },
  'write-post': writePost,
  async 'delete-post'({ input, ask, known, writeDown }) {
    const ids = rowIn(input)
    // the yes can be days old
    if (!known) {
      await postsThere({ ask }, ids)
      await writeDown({ begun: true })
    }
    // it was there, so when it is gone, a try before has done it. The last one of a row goes first: so what is left is always a row
    for (const post of ids.toReversed()) await ask({ method: 'DELETE', path: '/tweets/{post}' }, { post }, { mayRepeat: true, takes: [404] })
    return { post: ids[0]!, ...(ids.length > 1 && { row: ids }) }
  },
  async numbers(parts) {
    const { input, ask, me, now } = parts
    if (input.posts !== undefined && input.last !== undefined) throw new BadInput('Name either the posts, or how many of the last ones.')
    const own = await me()
    const read = async (all: readonly string[], fields: string): Promise<Map<string, Post>> => {
      const { value } = await ask({ method: 'GET', path: '/tweets', query: { ids: '${input.ids}', 'post.fields': fields } }, { ids: all.join(',') })
      const { data, errors } = (isObject(value) ? value : {}) as Said<Post[]>
      if (data === undefined && errors === undefined) throw new TypeError('X gave half an answer.')
      return new Map((data ?? []).map((one) => [one.id, one]))
    }
    const last = Array.isArray(input.posts) ? null : (await postsBy(parts, own, '/users/{id}/tweets', { exclude: 'replies,retweets' }, (input.last as number | undefined) ?? 10)).all
    const ids = [...new Set(last ? last.map(({ id }) => id) : (input.posts as Json[]).map(postIn))]
    const all = last ? new Map(last.map((one) => [one.id, one])) : await read(ids, 'author_id,created_at,public_metrics,entities,note_post')
    // these X tells only whoever has written the post, and only for 30 days
    const ours = [...all.values()].filter(({ author_id: by, created_at: at = '' }) => by === own && Date.parse(at) > now().getTime() - 30 * DAY + MINUTE).map(({ id }) => id)
    const more = ours.length === 0 ? new Map<string, Post>() : await read(ours, 'non_public_metrics')
    return { found: ids.map((post) => {
      const [its, clicks] = [all.get(post), more.get(post)?.non_public_metrics]
      if (its === undefined) return { post, isThere: false, link: linkOf(post) }
      const { public_metrics: one, created_at: at } = its
      if (one === undefined || !isText(at)) throw new TypeError('X gave half an answer.')
      return {
        post, isThere: true, text: textOf(its), writtenAt: new Date(at).toISOString(), views: one.impression_count ?? 0, likes: one.like_count ?? 0, answers: one.reply_count ?? 0, reposts: one.repost_count ?? one.retweet_count ?? 0, quotes: one.quote_count ?? 0, saved: one.bookmark_count ?? 0,
        ...(clicks && { linkClicks: clicks.url_link_clicks ?? 0, profileClicks: clicks.user_profile_clicks ?? 0, engagements: clicks.engagements ?? 0 }), link: linkOf(post),
      }
    }) }
  },
  async mentions(parts) {
    const { input, me, limit } = parts
    return postsAs(await postsBy(parts, await me(), '/users/{id}/mentions', { since: input.since, until: input.until }, limit))
  },
  async 'new-mentions'(parts) {
    const { input, run, me, limit } = parts
    const own = await me()
    const { all, users, more } = await postsBy(parts, own, '/users/{id}/mentions', { since: run.since!, until: run.until! }, limit)
    // an answer of our own names us too, and must start nothing
    const wanted = all.filter((one) => one.author_id !== own && (!isText(input.words) || textOf(one).toLowerCase().includes(input.words.toLowerCase())))
    return { found: wanted.map((one) => postFrom(one, users)), more }
  },

  async messages(parts) {
    const { input, ask, limit, me } = parts
    const own = await me()
    const person = isText(input.with) ? (await userOf(parts, input.with)).id : null
    const from = isText(input.since) ? Date.parse(input.since) : 0
    const { all, users, more } = await messagesWith(ask, person, limit, ({ created_at: at }) => isText(at) && Date.parse(at) >= from, true)
    return { found: all.map(({ id, text, created_at: at, sender_id: by, dm_conversation_id: talk }) => {
      if (!isText(id) || !isText(by) || !isText(talk)) throw new TypeError('X gave half an answer.')
      const user = users.get(by)
      return { message: id, talk, ...(isText(text) && { text: plain(text) }), person: by, ...(user && { name: user.name, handle: user.username }), isOurs: by === own, writtenAt: new Date(at!).toISOString() }
    }), more }
  },
  async 'write-message'(parts) {
    const { input, ask, agreed } = parts
    const { person } = (agreed ?? (await messageToCome(parts))).parts[0]!.raw as { person: string }
    const picture = isText(input.picture) ? await pictureOver(parts, input.picture, 'dm_image') : null
    const { value } = await ask({ method: 'POST', path: '/dm_conversations/with/{person}/messages', body: { text: '${input.text}', ...(picture !== null && { attachments: [{ media_id: '${input.picture}' }] }) } }, { person, text: String(input.text), ...(picture !== null && { picture }) })
    const { data } = value as unknown as Said<{ dm_event_id?: string; dm_conversation_id?: string }>
    if (!isText(data?.dm_event_id) || !isText(data.dm_conversation_id)) throw new TypeError('X did not say the number of the message.')
    return { message: data.dm_event_id, talk: data.dm_conversation_id }
  },
  async 'messages-like-this'(parts) {
    const { input, ask, me, run } = parts
    const from = Date.parse(attemptAt(run)) - CLOCKS_MS
    const [own, person] = [await me(), (await userOf(parts, input.to)).id]
    const { all } = await messagesWith(ask, person, 100)
    const found = all.filter(({ sender_id: by, text = '', created_at: at }) => by === own && sameText(plain(text).replace(/\s*https:\/\/t\.co\/\w+$/, ''), String(input.text)) && Date.parse(at ?? '') >= from)
    if (found.length === 0 && isTooEarly(parts, BEHIND_MS)) throw new BadInput('X may need a moment until its lists have what is new.')
    return { found: found.map(({ id, dm_conversation_id: talk }) => ({ message: id, talk: talk! })) }
  },

  async people(parts) {
    const { input, ask, limit } = parts
    const text = String(input.person).trim()
    // one word can be a name behind @ or a part of a name, and only the sign in front says which
    const isExact = /^(?:@|https?:\/\/|\d+$)/i.test(text)
    if (isExact) {
      const one = await userOf(parts, text).catch((error: unknown) => {
        if (error instanceof NotThere) return null
        throw error
      })
      return { found: one === null ? [] : [personFrom(one)], more: false }
    }
    const query = text.replace(/[^\p{L}\p{M}\p{N}\p{Zs}_'’.@&"-]+/gu, ' ').trim().slice(0, 50)
    if (query === '') throw new BadInput('X searches accounts by letters and digits.')
    const { all, more } = await listed<User>((token, count) => ask({ method: 'GET', path: '/users/search', query: { query: '${input.query}', 'user.fields': USER_FIELDS, max_results: '${input.count}', ...(token !== undefined && { next_token: '${input.token}' }) } }, { query, count, ...(token !== undefined && { token }) }), limit)
    return { found: all.map(personFrom), more }
  },
  async lists(parts) {
    const { input, ask, me, limit } = parts
    if (isText(input.list)) {
      const list = listIn(input.list)
      const { name: listName, private: isPrivate = false } = await listThere(parts, list)
      const { all, more } = await listed<User>((token, count) => ask({ method: 'GET', path: '/lists/{list}/members', query: { 'user.fields': 'id,name,username', max_results: '${input.count}', ...(token !== undefined && { pagination_token: '${input.token}' }) } }, { list, count, ...(token !== undefined && { token }) }), limit)
      return { found: all.map(({ id, name, username }) => ({ list, ...(isText(listName) && { listName }), isPrivate, person: id, name, handle: username, link: `https://x.com/${username}` })), more }
    }
    const id = await me()
    const { all, more } = await listed<List>((token, count) => ask({ method: 'GET', path: '/users/{id}/owned_lists', query: { 'list.fields': LIST_FIELDS, max_results: '${input.count}', ...(token !== undefined && { pagination_token: '${input.token}' }) } }, { id, count, ...(token !== undefined && { token }) }), limit)
    return { found: all.map(({ id: list, name, private: isPrivate = false, member_count: members = 0, follower_count: followers = 0 }) => ({ list, ...(isText(name) && { listName: name }), isPrivate, members, followers, link: linkOfList(list) })), more }
  },
  async 'add-to-list'(parts) {
    const { ask, agreed, known, writeDown } = parts
    const values = (agreed ?? (await SHOW['person-for-list']!(parts))).parts[0]!.raw as { list: string; person: string }
    if (!known) await writeDown({ begun: true })
    // whoever is on it already stays on it once
    const { data } = oneOf<{ is_member?: boolean }>(await ask({ method: 'POST', path: '/lists/{list}/members', body: { user_id: '${input.person}' } }, values, { mayRepeat: true }), ({ is_member: is }) => typeof is === 'boolean', 'the list')
    if (data.is_member !== true) throw new NotDone('X has not put the account on the list. It may have blocked yours.')
    return values
  },
  async 'remove-from-list'(parts) {
    const { input, ask, known, writeDown } = parts
    const values = { list: listIn(input.list), person: (await userOf(parts, input.person)).id }
    if (!known) await writeDown({ begun: true })
    await ask({ method: 'DELETE', path: '/lists/{list}/members/{person}' }, values, { mayRepeat: true })
    return values
  },
}

export const SHOW: AppShows[string] = {
  'post-to-come': postToCome,
  // a try that was begun may have deleted it already, and then there is nothing to be shown
  async 'post-that-goes'({ input, ask, known }) {
    const [ids, user] = [rowIn(input), await ourselves({ ask })]
    const there = known ? null : await postsThere({ ask }, ids)
    if (there?.some(({ author_id: by }) => by !== user.id)) throw new BadInput(`This post is not one of @${user.username}.`)
    return {
      as: { name: user.name, handle: `@${user.username}` },
      parts: ids.map((post, index) => ({ ...(ids.length > 1 && { title: `${index + 1} of ${ids.length}` }), ...(there && { text: textOf(there[index]!) }), raw: { post } })),
      facts: [{ kind: 'stands_in', value: linkOf(ids[0]!) }],
    }
  },
  'message-to-come': messageToCome,
  async 'person-for-list'({ input, ask }) {
    const list = listIn(input.list)
    const [user, there, person] = [await ourselves({ ask }), await listThere({ ask }, list), await userOf({ ask }, input.person)]
    if (there.owner_id !== undefined && there.owner_id !== user.id) throw new BadInput(`The list "${there.name ?? list}" is not one of @${user.username}.`)
    return {
      as: { name: user.name, handle: `@${user.username}` }, parts: [{ to: `${person.name}, @${person.username}`, title: there.name ?? list, raw: { list, person: person.id } }],
      facts: [{ kind: 'stands_in', value: linkOfList(list) }, { kind: 'seen_by', value: there.private === true ? 'Only you' : 'Everybody' }],
    }
  },
}
