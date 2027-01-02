/**
 * Instagram: posts, comments, messages and numbers of an own business account.
 * https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login
 *
 * Instagram takes no picture and no video. It gets an address and fetches the file by itself. A post is made in two steps: a container that nobody sees, and
 * the word that publishes it. A container is published once and never again, so its number says what became of a post whose answer got lost. An answer to a
 * comment and a message have no such number and are found again by their text and their time.
 */
import { SEEN_BY } from '@nexgile/agent-spec/shown-before'
import { BadInput, NotDone, NotReady, NotYet } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { each, got, type Query, sent } from './asking.ts'
import { type Answered, answersOf } from './answered.ts'
import { CLOCKS_MS, inAnswer, isText, squeezed, stillComing } from './common.ts'
import { wholeOf } from './files.ts'
import type { AppFile, AppFunctions, AskedAnswer, FunctionParts } from './index.ts'
import type { AppShows, ShownBefore, ShownPart, ShowParts } from './shown.ts'

const [SECOND, MINUTE, HOUR, DAY] = [1_000, 60_000, 3_600_000, 86_400_000]
const MIB = 1024 * 1024
type Asks = Pick<FunctionParts, 'ask'>
type OfAccount = Pick<FunctionParts, 'ask' | 'me'>

// ── What Instagram answers ────────────────────────────────────────

interface Page<One> { data?: One[]; paging?: { cursors?: { after?: string }; next?: string } }
interface Account { user_id?: string; username?: string; name?: string; account_type?: string; biography?: string; website?: string; followers_count?: number; follows_count?: number; media_count?: number }
interface Media { id: string; caption?: string; media_type?: string; media_product_type?: string; permalink?: string; timestamp?: string; like_count?: number; comments_count?: number; is_comment_enabled?: boolean; is_ai_generated?: boolean; alt_text?: string; children?: Page<{ id: string; media_type?: string; alt_text?: string }>; comments?: Page<Comment> }
interface Comment { id: string; text?: string; timestamp?: string; username?: string; from?: { id?: string; username?: string }; like_count?: number; hidden?: boolean; parent_id?: string; media?: { id?: string }; replies?: Page<Comment> }
interface Person { id?: string; username?: string }
interface Message { id: string; created_time?: string; from?: Person; message?: string; attachments?: Page<JsonObject> }
interface Talk { id: string; updated_time?: string; participants?: Page<Person>; messages?: Page<Message> }

const half = () => new TypeError('Instagram gave half an answer.')
function said<Answer>({ value }: { value?: Json }, isWhole: (answer: Answer) => boolean = () => true): Answer {
  if (!isObject(value) || !isWhole(value as Answer)) throw half()
  return value as Answer
}
/** Instagram writes "2017-08-31T19:16:02+0000". */
function timeOf(text: string | undefined): string {
  const at = Date.parse(String(text).replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))
  if (Number.isNaN(at)) throw half()
  return new Date(at).toISOString()
}
const msOf = (text: string | undefined): number => Date.parse(timeOf(text))

/** A list, page after page. `isLast`: nothing behind this one is wanted any more. */
async function listed<One>(page: (after: Query, count: number) => Promise<Json>, most: number, { size = 50, isWanted = () => true, isLast = () => false, looks = Infinity }: { size?: number; isWanted?: (one: One) => boolean; isLast?: (one: One) => boolean; /** So many at most are looked at. */ looks?: number } = {}): Promise<{ all: One[]; more: boolean }> {
  const all: One[] = []
  let [after, looked]: [Query, number] = [{}, 0]
  for (;;) {
    const answer = await page(after, size)
    const { data, paging } = said<Page<One>>({ value: answer }, (whole) => Array.isArray(whole.data))
    looked += data!.length
    const end = data!.findIndex(isLast)
    all.push(...(end < 0 ? data! : data!.slice(0, end)).filter(isWanted))
    const next = paging?.next === undefined ? undefined : paging.cursors?.after
    if (all.length > most || end >= 0 || next === undefined || looked >= looks) return { all: all.slice(0, most), more: all.length > most || (end < 0 && next !== undefined) }
    after = { after: next }
  }
}

// ── The account, a post and its address ──────────────────────────────────

const ourselves = async (asks: Asks, fields = 'user_id,username,name'): Promise<Account> => {
  const answer = await got(asks, '/me', { query: { fields } }) as unknown as Page<Account> & Account
  // the documents have a list, and the interface itself has answered without one
  const account = answer.data?.[0] ?? answer
  if (!isText(account.user_id) || !isText(account.username)) throw half()
  return account
}
const asAccount = ({ name, username }: Account): NonNullable<ShownBefore['as']> => ({ name: isText(name) ? name : username!, handle: `@${username}` })

const MOST_LOOKED = 1_000
/** The number of an own post. Instagram finds none by its address, so that is looked for among the own ones. */
async function postNumber(asks: OfAccount, value: Json | undefined): Promise<string> {
  const text = String(value ?? '').trim()
  if (/^\d{5,25}$/.test(text)) return text
  const [, code] = /^(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,60})\/?(?:[?#]\S*)?$/i.exec(text) ?? []
  if (code === undefined) throw new BadInput('A post is named by its number, such as 17918195224117851, or by its address at Instagram.')
  const own = await asks.me()
  const { all } = await listed<{ id: string; shortcode?: string }>((after, count) => got(asks, '/{of}/media', { values: { of: own }, query: { fields: 'id,shortcode', limit: count, ...after } }), 1, { size: 100, isWanted: ({ shortcode }) => shortcode === code, looks: MOST_LOOKED })
  if (all.length === 0) throw new BadInput(`Among the last ${MOST_LOOKED.toLocaleString('en')} posts of your account is none with this address. Instagram shows a program only posts of the own account.`)
  return inAnswer(all[0]!.id, 'the number of the post')
}
const KINDS: Readonly<Record<string, string>> = { IMAGE: 'picture', VIDEO: 'video', CAROUSEL_ALBUM: 'pictures' }
const POST_FIELDS = 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count,is_comment_enabled'
function postFrom({ id, caption, media_type: kind = '', permalink, timestamp, like_count: likes, comments_count: comments, is_comment_enabled: takesComments }: Media): JsonObject {
  if (!isText(id) || KINDS[kind] === undefined || !isText(permalink)) throw half()
  return { post: id, ...(isText(caption) && { text: caption }), kind: KINDS[kind], writtenAt: timeOf(timestamp), ...(likes !== undefined && { likes }), ...(comments !== undefined && { comments }), ...(takesComments !== undefined && { takesComments }), link: permalink }
}
const secondsOf = (value: Json | undefined): number => Math.floor(Date.parse(String(value)) / SECOND)
const hasWords = (text: string | undefined, words: Json | undefined): boolean => !isText(words) || (text ?? '').toLowerCase().includes(words.toLowerCase())
const linkOfPost = async (asks: Asks, post: string): Promise<string> => said<Media>({ value: await got(asks, '/{post}', { values: { post }, query: { fields: 'permalink' } }) }, ({ permalink }) => isText(permalink)).permalink!

// ── A post that is written ───────────────────────────────────────────

const [MOST_TEXT, MOST_TAGS, MOST_NAMES] = [2_200, 30, 20]
const MOST_PICTURE = 8 * MIB
/** From 4:5 to 1.91:1. The bounds are rounded, as Instagram does. */
const [NARROWEST, WIDEST] = [0.8, 1.91]

/** Width and height as a JPG says them itself. Null: these are not the bytes of one. */
export function sizeOfJpg(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  for (let at = 2; at + 8 < bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    const mark = bytes[at + 1]!
    if (mark === 0xff) { at++; continue }
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { height: (bytes[at + 5]! << 8) + bytes[at + 6]!, width: (bytes[at + 7]! << 8) + bytes[at + 8]! }
    at += 2 + (bytes[at + 2]! << 8) + bytes[at + 3]!
  }
  return null
}
/** What Instagram would refuse only after a person has said yes. */
async function pictureFits(file: FunctionParts['file'], id: string): Promise<void> {
  const one = file(id)
  if (one.type !== 'image/jpeg') throw new BadInput(`Instagram takes a picture as JPG, and "${one.name}" is something else.`)
  if (one.size > MOST_PICTURE) throw new BadInput(`"${one.name}" has more than 8 MB.`)
  const size = sizeOfJpg(await wholeOf(one, MOST_PICTURE))
  if (size === null || size.width === 0 || size.height === 0) throw new BadInput(`"${one.name}" is no JPG that can be read.`)
  const ratio = size.width / size.height
  if (ratio < NARROWEST - 0.005 || ratio > WIDEST + 0.005) throw new BadInput(`"${one.name}" is ${size.width} by ${size.height}. Instagram takes pictures from 4 to 5 (upright) up to 1.91 to 1 (wide), so cut it before.`)
}
function videoFits(file: FunctionParts['file'], id: string): void {
  const one = file(id)
  if (!['video/mp4', 'video/quicktime'].includes(one.type)) throw new BadInput(`Instagram takes a video as MP4 or MOV, and "${one.name}" is something else.`)
}
function textFits(text: string): void {
  if (text.length > MOST_TEXT) throw new BadInput(`The text has ${text.length} signs, and Instagram takes ${MOST_TEXT}.`)
  const [tags, names] = [text.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0, text.match(/@[A-Za-z0-9._]+/g)?.length ?? 0]
  if (tags > MOST_TAGS) throw new BadInput(`The text has ${tags} hashtags, and Instagram takes ${MOST_TAGS}.`)
  if (names > MOST_NAMES) throw new BadInput(`The text names ${names} accounts, and Instagram takes ${MOST_NAMES}.`)
}
interface Ready { caption?: string }

async function postToCome({ input, ask, file }: Pick<ShowParts, 'input' | 'ask' | 'file'>): Promise<ShownBefore> {
  const { text, video, cover } = input
  const pictures = (input.pictures ?? []) as string[]
  const shows = (input.pictureTexts ?? []) as string[]
  if (pictures.length > 0 && isText(video)) throw new BadInput('Instagram shows pictures or a video in a post, and not both here.')
  if (pictures.length === 0 && !isText(video)) throw new BadInput('Instagram has no post of a text alone. Give a picture or a video.')
  if (shows.length > pictures.length) throw new BadInput('"pictureTexts" says what the pictures show, and has more texts than there are pictures.')
  if (!isText(video) && (isText(cover) || input.onlyReels === true)) throw new BadInput('"cover" and "onlyReels" belong to a video.')
  if (isText(text)) textFits(text)
  if (isText(video)) videoFits(file, video)
  for (const one of [...pictures, ...(isText(cover) ? [cover] : [])]) await pictureFits(file, one)
  const files = [...pictures, ...(isText(video) ? [video] : []), ...(isText(cover) ? [cover] : [])]
  const part: ShownPart = { ...(isText(text) && { text }), files, ...(pictures.length > 0 && { described: pictures.map((_, index) => (isText(shows[index]) ? shows[index] : null)) }), raw: { ...(isText(text) && { caption: text }) } }
  return { as: asAccount(await ourselves({ ask })), parts: [part], facts: [...(input.onlyReels === true ? [{ kind: 'stands_in' as const, value: 'Reels' }] : []), { kind: 'seen_by', value: SEEN_BY.everybody }] }
}

/** Instagram fetches a file from here. */
function addressOf({ link, name }: AppFile): string {
  if (link === undefined) throw new BadInput(`Nobody has made an address for "${name}".`)
  return link
}
/** A call waits so long for Instagram in all. What needs more is asked for by the next one. */
const MOST_WAIT = 8 * SECOND
/**
 * Why Instagram cannot use a file. https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/error-codes, and 2018008 for the picture of a
 * message: https://developers.facebook.com/docs/messenger-platform/error-codes/
 */
const BROKEN: Readonly<Record<string, string>> = {
  2207026: 'It does not take this form of a video. It wants MP4 or MOV with H.264 or HEVC and AAC.', 2207003: 'It took too long to fetch it.', 2207052: 'It could not fetch it from the address of this Runtime, which everybody has to reach.',
  2018008: 'It could not fetch it from the address of this Runtime, which everybody has to reach.', 2207053: 'It does not know why.', 2207057: 'The time of the cover lies outside of the video.', 2207020: 'What it had fetched is gone.',
}
const isWorkedOn = 'Instagram is still working on it, so nothing was posted yet.'
/** "Try again", says the page of the others: this Runtime was away while Instagram wanted the file, for example, or Instagram itself had a fault. */
const PASSES = ['2207001', '2207003', '2207020', '2207032', '2207052', '2207053', '2018008']
/** For so long it is asked again. After that somebody has to look at it. */
const MOST_PASSES = 3 * MINUTE

/** `parts`: the containers of a row of pictures. `at`: since when the finished one may be out, because nobody has heard an answer. `fails`: since when Instagram says "try again". */
interface Over { parts: string[]; whole?: string; at?: string; post?: string; fails?: string }
/** Nothing has gone out, and in a moment it can go. `writeDown` gets since when. */
async function onceMore({ now }: Pick<FunctionParts, 'now'>, code: string, fails: Json | undefined, writeDown: (fails: string) => Promise<void>): Promise<never> {
  const since = isText(fails) ? fails : now().toISOString()
  if (now().getTime() - Date.parse(since) >= MOST_PASSES) throw new NotDone(cannotUse(BROKEN[code] ?? 'It has a fault of its own. Try it again later.'))
  await writeDown(since)
  throw new NotReady(`Instagram could not get it ready, so nothing went out yet. ${BROKEN[code] ?? 'It has a fault of its own.'}`)
}
const cannotUse = (why: string): string => `Instagram cannot use this file, so nothing went out. ${why}`
const codeOf = (value: Json): string => String((value as { error?: { error_subcode?: number } } | undefined)?.error?.error_subcode ?? '')

/** The container of the whole post. It shows nothing to anybody, so it is made again when no answer comes. */
async function container(parts: FunctionParts, own: string, over: Over, keep: () => Promise<void>): Promise<string> {
  const { input, file, agreed } = parts
  const { caption } = ((agreed?.parts[0]?.raw ?? {}) as Ready)
  const pictures = (input.pictures ?? []) as string[]
  const shows = ((input.pictureTexts ?? []) as string[]).map((one) => (isText(one) ? one : undefined))
  const words = { ...(caption !== undefined && { caption }), ...(input.madeWithAi === true && { is_ai_generated: true }) }
  const make = async (body: Record<string, Json | undefined>): Promise<string> => {
    const { value, refusal } = await maybe(sent(parts, 'POST', '/{of}/media', { at: 'publish', values: { of: own }, body: Object.fromEntries(Object.entries(body).filter((one): one is [string, Json] => one[1] !== undefined)), how: { prepares: true, mayRepeat: true, takes: [400], only: [NOT_READY, ...PASSES] } }))
    if (refusal === NOT_READY) throw new NotReady(isWorkedOn)
    if (refusal !== null) return onceMore(parts, refusal, over.fails, (fails) => (over.fails = fails, keep()))
    return said<{ id: string }>({ value }, ({ id }) => isText(id)).id
  }
  if (isText(input.video)) return make({ media_type: 'REELS', video_url: addressOf(file(input.video)), ...(isText(input.cover) && { cover_url: addressOf(file(input.cover)) }), share_to_feed: input.onlyReels !== true, ...words })
  if (pictures.length === 1) return make({ image_url: addressOf(file(pictures[0]!)), alt_text: shows[0], ...words })
  for (let index = over.parts.length; index < pictures.length; index++) {
    over.parts.push(await make({ image_url: addressOf(file(pictures[index]!)), alt_text: shows[index], is_carousel_item: true }))
    delete over.fails
    await keep()
  }
  return make({ media_type: 'CAROUSEL', children: over.parts.join(','), ...words })
}
/** "The media is not ready for publishing, please wait for a moment" */
const NOT_READY = '2207027'
/** "Temporary error publishing a container", when it is still there */
const GONE = '2207008'
/** `refusal`: with which code Instagram says that it is not possible yet. */
const maybe = async (asked: Promise<AskedAnswer>): Promise<{ value: Json; refusal: string | null }> => {
  const { status, value } = await asked
  return { value: value!, refusal: status === 400 ? codeOf(value!) : null }
}

async function writePost(parts: FunctionParts): Promise<JsonObject> {
  const { known, writeDown, now, me, wait } = parts
  const own = await me()
  let over = { parts: [], ...known } as unknown as Over
  const keep = (): Promise<void> => writeDown({ ...over } as unknown as JsonObject)
  let left = MOST_WAIT
  for (let round = 0; over.post === undefined; ) {
    over.whole ??= await container(parts, own, over, keep)
    if (over.at === undefined) await keep()
    const { status_code: state, status } = said<{ status_code?: string; status?: string }>({ value: await got(parts, '/{one}', { values: { one: over.whole }, query: { fields: 'status_code,status' } }) }, ({ status_code: one }) => isText(one))
    if (state === 'PUBLISHED') over.post = await postOf(parts, own, over)
    else if (state === 'EXPIRED') {
      // it holds for a day, and nothing of it was posted
      if (round++ > 0) throw new NotDone('Instagram has thrown away what was made ready, so nothing was posted.')
      over = { parts: [] }
      await keep()
    } else if (state === 'ERROR') {
      const [code = ''] = /\d{7}/.exec(status ?? '') ?? []
      // what is broken stays broken, so the next try begins with a new one
      if (PASSES.includes(code)) await onceMore(parts, code, over.fails, (fails) => (over = { parts: [], fails }, keep()))
      throw new NotDone(cannotUse(BROKEN[code] ?? `It says: ${squeezed(status ?? 'nothing')}`))
    } else if (state === 'IN_PROGRESS') {
      const ms = Math.min(5 * SECOND, SECOND * 2 ** round++)
      if (ms > left) throw new NotReady(isWorkedOn)
      left -= ms
      await wait(ms)
    } else {
      // it is ready, so the time for its files is over
      if (over.at === undefined) delete over.fails
      // it is published once at most, so whoever has heard no answer can say it again
      over.at ??= now().toISOString()
      await keep()
      const { value, refusal } = await maybe(sent(parts, 'POST', '/{of}/media_publish', { at: 'publish', values: { of: own }, body: { creation_id: over.whole }, how: { takes: [400], only: [NOT_READY, ...PASSES, GONE] } }))
      // the next try sees first what has become of it
      if (refusal !== null && refusal !== NOT_READY) await onceMore(parts, refusal, over.fails, (fails) => (over.fails = fails, keep()))
      if (refusal !== null) {
        const ms = Math.min(5 * SECOND, SECOND * 2 ** round++)
        if (ms > left) throw new NotReady(isWorkedOn)
        left -= ms
        await wait(ms)
        continue
      }
      over.post = said<{ id: string }>({ value }, ({ id }) => isText(id)).id
    }
  }
  await keep()
  // the number is written down, so a next try asks for the address alone
  return { post: over.post, link: await linkOfPost(parts, over.post) }
}
/** The post that has come of a container whose answer got lost. */
async function postOf(parts: FunctionParts, own: string, { at }: Over): Promise<string> {
  const { agreed, input, now } = parts
  const { caption = '' } = ((agreed?.parts[0]?.raw ?? {}) as Ready)
  const kind = isText(input.video) ? 'video' : ((input.pictures ?? []) as string[]).length > 1 ? 'pictures' : 'picture'
  const since = at === undefined ? now().getTime() - DAY : Date.parse(at) - CLOCKS_MS
  const { all } = await listed<Media>((after, count) => got(parts, '/{of}/media', { values: { of: own }, query: { fields: 'id,caption,media_type,timestamp', since: Math.floor(since / SECOND), limit: count, ...after } }), 1, { isWanted: (one) => KINDS[one.media_type ?? ''] === kind && squeezed(one.caption ?? '') === squeezed(caption) && msOf(one.timestamp) >= since })
  if (all.length === 0) throw new NotYet('Instagram says that the post is out, and does not have it in its list yet.', 30 * SECOND)
  return inAnswer(all[0]!.id, 'the number of the post')
}

// ── Comments ──────────────────────────────────────────────────

const COMMENT = 'id,text,timestamp,username,from,like_count,hidden,parent_id'
const COMMENTS = `${COMMENT},replies.limit(50){${COMMENT}}`
/** So many of the newest posts are looked at when nobody names one. */
const NEWEST = 50

function commentFrom(one: Comment, own: string, { post, link }: { post: string; link: string }, top?: string): JsonObject {
  const { id, text = '', timestamp, username, from, like_count: likes, hidden, parent_id: parent = top, replies } = one
  if (!isText(id)) throw half()
  const handle = username ?? from?.username
  return {
    comment: id, post, text, writtenAt: timeOf(timestamp), ...(isText(from?.id) && { person: from.id }), ...(isText(handle) && { handle }), isOurs: from?.id === own, ...(hidden !== undefined && { isHidden: hidden }),
    ...(isText(parent) && { answerTo: parent }), ...(top === undefined && !isText(parent) && { answers: replies?.data?.length ?? 0 }), ...(likes !== undefined && { likes }), link,
  }
}
/** Every comment with its answers, the newest first. `isWhole` false: there are more than were looked at. */
async function commentsOf(parts: OfAccount, post: Json | undefined): Promise<{ all: JsonObject[]; isWhole: boolean; own: string }> {
  const own = await parts.me()
  const flat = (comments: readonly Comment[], at: { post: string; link: string }) => comments.flatMap((one) => [commentFrom(one, own, at), ...(one.replies?.data ?? []).map((answer) => commentFrom(answer, own, at, one.id))])
  const newest = (all: JsonObject[]) => all.sort((a, b) => Date.parse(String(b.writtenAt)) - Date.parse(String(a.writtenAt)))
  const isCut = (page: Page<unknown> | undefined): boolean => page?.paging?.next !== undefined
  if (isText(post)) {
    const id = await postNumber(parts, post)
    const link = await linkOfPost(parts, id)
    const { all, more } = await listed<Comment>((after, count) => got(parts, '/{post}/comments', { values: { post: id }, query: { fields: COMMENTS, limit: count, ...after } }), MOST_LOOKED, { looks: MOST_LOOKED })
    return { all: newest(flat(all, { post: id, link })), isWhole: !more && !all.some(({ replies }) => isCut(replies)), own }
  }
  const { data } = said<Page<Media>>({ value: await got(parts, '/{of}/media', { values: { of: own }, query: { fields: `id,permalink,comments.limit(50){${COMMENTS}}`, limit: NEWEST } }) }, (whole) => Array.isArray(whole.data))
  if (data!.some(({ id, permalink }) => !isText(id) || !isText(permalink))) throw half()
  return { all: newest(data!.flatMap(({ id, permalink, comments }) => flat(comments?.data ?? [], { post: id, link: permalink! }))), isWhole: data!.every(({ comments }) => !isCut(comments) && !(comments?.data ?? []).some(({ replies }) => isCut(replies))), own }
}
function numberOf(value: Json | undefined): string {
  const comment = String(value ?? '').trim()
  if (!/^\d{5,25}$/.test(comment)) throw new BadInput('A comment is named by its number, such as 17870913679156914. "Read comments" gives it.')
  return comment
}
/** One comment, with the way to its post. Instagram has no address for a comment. */
async function commentThere(parts: Asks, value: Json | undefined): Promise<{ one: Comment; link: string }> {
  const comment = numberOf(value)
  const one = said<Comment>({ value: await got(parts, '/{comment}', { values: { comment }, query: { fields: 'id,text,timestamp,username,from,hidden,parent_id,media' } }) }, ({ id, media }) => isText(id) && isText(media?.id))
  return { one, link: await linkOfPost(parts, one.media!.id!) }
}
const nameOf = ({ username, from }: Comment): string => `@${username ?? from?.username ?? '?'}`

/** Of the words of somebody else there is only the way to them: what a person said yes to stays in the record for years. */
async function commentToSee({ input, ask }: Pick<ShowParts, 'input' | 'ask'>, look: (one: Comment, isOurs: boolean) => void = () => {}): Promise<ShownBefore & { one: Comment }> {
  const [{ one, link }, us] = [await commentThere({ ask }, input.comment), await ourselves({ ask })]
  const isOurs = one.from?.id === us.user_id || one.username === us.username
  look(one, isOurs)
  return { one, as: asAccount(us), parts: [{ to: nameOf(one), ...(isOurs && isText(one.text) && { text: one.text }), raw: { comment: one.id, link, ...(isText(one.parent_id) && { parent: one.parent_id }) } }], facts: [{ kind: 'stands_in', value: link }] }
}
const bare = ({ one: _, ...shown }: ShownBefore & { one: Comment }): ShownBefore => shown

const setHidden = (hide: boolean): AppFunctions[string][string] => async (parts) => {
  const { comment, link } = (parts.agreed ?? bare(await commentToSee(parts))).parts[0]!.raw as { comment: string; link: string }
  await sent(parts, 'POST', '/{comment}', { values: { comment }, query: { hide }, how: { mayRepeat: true } })
  return { comment, link }
}

// ── Messages ──────────────────────────────────────────────────

/** So long after the last message of a person Instagram takes an answer from a program. */
const MAY_ANSWER = 24 * HOUR
const MESSAGES = 'messages.limit(20){id,created_time,from,message,attachments}'
const TALK = `id,updated_time,participants,${MESSAGES}`
const MOST_BYTES = 1_000

interface Heard { talk: string; person: string; handle?: string; all: Array<{ id: string; text: string; isOurs: boolean; at: string; hasFile: boolean }> }
function heard({ id, participants, messages }: Talk, own: string): Heard {
  const other = participants?.data?.find((one) => one.id !== own)
  if (!isText(id) || !isText(other?.id) || !Array.isArray(messages?.data)) throw half()
  const all = messages.data.map((one) => ({ id: one.id, text: one.message ?? '', isOurs: one.from?.id === own, at: timeOf(one.created_time), hasFile: (one.attachments?.data ?? []).length > 0 }))
  return { talk: id, person: other.id, ...(isText(other.username) && { handle: other.username }), all: all.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) }
}
/** Until when Instagram takes an answer. Null: the person has never written, or it is too late. */
function answerUntil({ all }: Heard, now: Date): string | null {
  const last = all.find(({ isOurs }) => !isOurs)
  const until = last === undefined ? 0 : Date.parse(last.at) + MAY_ANSWER
  return until > now.getTime() ? new Date(until).toISOString() : null
}
/** Instagram takes two of these questions in a second: https://developers.facebook.com/docs/graph-api/overview/rate-limiting */
const talksOf = async (parts: OfAccount, most: number, query: Query, more: { isWanted?: (one: Talk) => boolean; isLast?: (one: Talk) => boolean } = {}): Promise<{ all: Heard[]; more: boolean }> => {
  const own = await parts.me()
  const found = await listed<Talk>((after, count) => got(parts, '/{of}/conversations', { values: { of: own }, query: { platform: 'instagram', fields: TALK, limit: count, ...query, ...after }, how: { spaced: { of: 'conversations', ms: 500 } } }), most, { size: 25, looks: MOST_LOOKED, ...more })
  return { all: found.all.map((one) => heard(one, own)), more: found.more }
}
async function talkWith(parts: OfAccount, value: Json | undefined): Promise<Heard | null> {
  const person = String(value ?? '').trim()
  if (!/^\d{5,25}$/.test(person)) throw new BadInput('A person is named by the number that "Read messages" gives, and not by their name.')
  return (await talksOf(parts, 1, { user_id: person })).all[0] ?? null
}
/** What the account has written to this person, by hand in the app of Instagram or with another program. */
const answeredSince: Answered = async (parts) => {
  const talk = await talkWith(parts, parts.input.person)
  return answersOf(String(parts.input.person), (talk?.all ?? []).filter(({ isOurs }) => isOurs).map(({ id, text, at }) => ({ message: id, by: null, text, at: Date.parse(at) })), parts)
}
export const ANSWERED: Readonly<Record<string, Answered>> = { 'answered-since': answeredSince }

async function messageToCome({ input, ask, file, now, known }: Pick<ShowParts, 'input' | 'ask' | 'file' | 'now' | 'known'>): Promise<ShownBefore> {
  const { text, picture } = input
  if (isText(text) === isText(picture)) throw new BadInput('Give a text or a picture. Instagram sends them as two messages.')
  const bytes = isText(text) ? new TextEncoder().encode(text).length : 0
  if (bytes > MOST_BYTES) throw new BadInput(`The text has ${bytes} bytes, and Instagram takes ${MOST_BYTES}. An ä counts 2 and an emoji 4.`)
  if (isText(picture)) {
    const one = file(picture)
    if (!['image/jpeg', 'image/png'].includes(one.type)) throw new BadInput(`Instagram takes a picture as JPG or PNG, and "${one.name}" is something else.`)
    if (one.size > MOST_PICTURE) throw new BadInput(`"${one.name}" has more than 8 MB.`)
  }
  const us = await ourselves({ ask })
  const talk = await talkWith({ ask, me: async () => us.user_id! }, input.person)
  if (talk === null) throw new BadInput('This person has not written to your account, and Instagram lets nobody write first.')
  const until = answerUntil(talk, now())
  // a second try looks first whether the message is there already
  if (until === null && !known) throw new BadInput('Instagram takes an answer of a program only in the 24 hours after the last message of the person, and that time is over. A person can still answer in the app.')
  return { as: asAccount(us), parts: [{ to: talk.handle === undefined ? talk.person : `@${talk.handle}`, ...(isText(text) && { text }), ...(isText(picture) && { files: [picture] }), raw: { person: talk.person } }], people: 1, ...(until !== null && { facts: [{ kind: 'until', value: until }] }) }
}

// ── Numbers ──────────────────────────────────────────────────

const OF_POST: Readonly<Record<string, string>> = { views: 'views', reach: 'reached', likes: 'likes', comments: 'comments', saved: 'saved', shares: 'shares', total_interactions: 'engagements' }
const OF_FEED: Readonly<Record<string, string>> = { ...OF_POST, profile_visits: 'profileVisits', follows: 'newFollowers' }
const OF_REELS: Readonly<Record<string, string>> = { ...OF_POST, ig_reels_avg_watch_time: 'secondsWatched' }
const OF_ACCOUNT: Readonly<Record<string, string>> = { views: 'views', reach: 'reached', likes: 'likes', comments: 'comments', saves: 'saved', shares: 'shares', total_interactions: 'engagements', profile_views: 'profileVisits', website_clicks: 'websiteClicks' }
interface Insight { name: string; values?: Array<{ value?: Json }>; total_value?: { value?: Json } }

/** Instagram leaves out what it does not count for this account, and that is no zero. */
function numbersFrom(answer: Json, names: Readonly<Record<string, string>>): JsonObject {
  const { data } = said<Page<Insight>>({ value: answer }, (whole) => Array.isArray(whole.data))
  return Object.fromEntries(data!.flatMap(({ name, values, total_value: total }): Array<[string, Json]> => {
    const value = total?.value ?? values?.[0]?.value
    if (typeof value !== 'number' || !Object.hasOwn(names, name)) return []
    return [[names[name]!, name === 'ig_reels_avg_watch_time' ? (value / SECOND).toFixed(1) : value]]
  }))
}
async function numbersOfPost(parts: Asks, post: string): Promise<JsonObject> {
  const one = said<Media>({ value: await got(parts, '/{post}', { values: { post }, query: { fields: 'id,caption,media_product_type,permalink,timestamp' } }) }, ({ id, permalink }) => isText(id) && isText(permalink))
  const names = one.media_product_type === 'REELS' ? OF_REELS : OF_FEED
  const numbers = numbersFrom(await got(parts, '/{post}/insights', { values: { post }, query: { metric: Object.keys(names).join(',') } }), names)
  return { post: one.id, ...(isText(one.caption) && { text: one.caption }), writtenAt: timeOf(one.timestamp), ...numbers, link: one.permalink! }
}

export const RUN: AppFunctions[string] = {
  async account(parts) {
    const all = await ourselves(parts, 'user_id,username,name,account_type,biography,website,followers_count,follows_count,media_count')
    const { user_id: id, username, name, account_type: kind, biography, website, followers_count: followers, follows_count: follows, media_count: posts } = all
    if (typeof followers !== 'number' || typeof posts !== 'number') throw half()
    // whoever may not publish does not hear how many posts are left
    const { status, value } = await parts.ask({ method: 'GET', path: '/{of}/content_publishing_limit', query: { fields: 'quota_usage,config' } }, { of: id! }, { takes: [400, 403], only: ['10', '200'] })
    const quota = status >= 400 ? undefined : (value as unknown as Page<{ quota_usage?: number; config?: { quota_total?: number } }>).data?.[0]
    const left = typeof quota?.quota_usage === 'number' && typeof quota.config?.quota_total === 'number' ? Math.max(0, quota.config.quota_total - quota.quota_usage) : null
    return {
      account: id!, handle: username!, ...(isText(name) && { name }), ...(isText(biography) && { about: biography }), ...(isText(website) && { website }), ...(kind !== undefined && { kind: kind === 'BUSINESS' ? 'business' : 'creator' }),
      followers, ...(typeof follows === 'number' && { follows }), posts, ...(left !== null && { postsLeft: left }), link: `https://www.instagram.com/${username}/`,
    }
  },
  async posts(parts) {
    const { input, limit, me } = parts
    if (isText(input.since) && isText(input.until) && Date.parse(input.since) >= Date.parse(input.until)) throw new BadInput('"since" lies after "until".')
    const own = await me()
    const { all, more } = await listed<Media>((after, count) => got(parts, '/{of}/media', { values: { of: own }, query: { fields: POST_FIELDS, ...(isText(input.since) && { since: secondsOf(input.since) }), ...(isText(input.until) && { until: secondsOf(input.until) }), limit: count, ...after } }), limit, {
      size: isText(input.words) ? 100 : Math.min(100, limit + 1), isWanted: ({ caption }) => hasWords(caption, input.words), looks: isText(input.words) ? MOST_LOOKED : Infinity,
    })
    return { found: all.map(postFrom), more }
  },
  async post(parts) {
    const post = await postNumber(parts, parts.input.post)
    const one = said<Media>({ value: await got(parts, '/{post}', { values: { post }, query: { fields: `${POST_FIELDS},alt_text,is_ai_generated,children{id,media_type,alt_text}` } }) })
    const pieces = one.children?.data ?? [one]
    return { ...postFrom(one), ...(one.is_ai_generated !== undefined && { madeWithAi: one.is_ai_generated }), parts: pieces.map(({ media_type: kind, alt_text: shows }) => ({ kind: kind === 'VIDEO' ? 'video' : 'picture', ...(isText(shows) && { shows }) })) }
  },
  'write-post': writePost,
  async comments(parts) {
    const { input, limit, note } = parts
    const { all, isWhole } = await commentsOf(parts, input.post)
    const answered = new Set(all.flatMap(({ isOurs, answerTo }) => (isOurs === true && isText(answerTo) ? [answerTo] : [])))
    const since = isText(input.since) ? Date.parse(input.since) : 0
    const found = all.filter(({ comment, text, writtenAt, isOurs, answerTo }) => hasWords(String(text), input.words) && Date.parse(String(writtenAt)) >= since && (input.notAnswered !== true || (isOurs !== true && answerTo === undefined && !answered.has(String(comment)))))
    if (!isWhole) note(isText(input.post) ? `Only the newest ${MOST_LOOKED.toLocaleString('en')} comments were looked at, each with its first 50 answers.` : `Only the newest 50 comments of each of the last ${NEWEST} posts were looked at.`)
    return { found: found.slice(0, limit), more: found.length > limit || !isWhole }
  },
  async 'new-comments'(parts) {
    const { input, limit, run } = parts
    const { all } = await commentsOf(parts, input.post)
    const [since, until] = [Date.parse(String(run.since)), Date.parse(String(run.until))]
    // what our own account writes must start nothing
    const found = all.filter(({ isOurs, text, writtenAt }) => isOurs !== true && hasWords(String(text), input.words) && Date.parse(String(writtenAt)) >= since && Date.parse(String(writtenAt)) < until)
    return { found: found.slice(0, limit), more: found.length > limit }
  },
  async 'answer-comment'(parts) {
    const { input, known, writeDown, now, me } = parts
    const { comment, link, parent } = (parts.agreed ?? bare(await commentToSee(parts))).parts[0]!.raw as { comment: string; link: string; parent?: string }
    const text = String(input.text)
    const begunAt = isText(known?.begunAt) ? known.begunAt : null
    if (begunAt !== null) {
      const own = await me()
      const { all } = await listed<Comment>((after, count) => got(parts, '/{of}/replies', { values: { of: parent ?? comment }, query: { fields: 'id,text,timestamp,from', limit: count, ...after } }), 1, { isWanted: (one) => one.from?.id === own && squeezed(one.text ?? '') === squeezed(text) && msOf(one.timestamp) >= Date.parse(begunAt) - CLOCKS_MS, looks: MOST_LOOKED })
      if (all.length > 0) return { comment: all[0]!.id, link }
      const left = stillComing(now(), begunAt)
      if (left > 0) throw new NotYet('No answer came from Instagram, and its list may not know a new comment yet.', left)
    }
    await writeDown({ begunAt: begunAt ?? now().toISOString() })
    const { value } = await sent(parts, 'POST', '/{comment}/replies', { values: { comment }, query: { message: text } })
    return { comment: said<{ id: string }>({ value }, ({ id }) => isText(id)).id, link }
  },
  async 'delete-comment'(parts) {
    const { known, writeDown } = parts
    const { comment } = (parts.agreed ?? bare(await commentToSee(parts))).parts[0]!.raw as { comment: string }
    if (known === null) await writeDown({ begun: true })
    // a second time it is gone already, by the first one
    await sent(parts, 'DELETE', '/{comment}', { values: { comment }, how: known === null ? {} : { mayRepeat: true, takes: [400], only: ['33'] } })
    return { comment }
  },
  'hide-comment': setHidden(true),
  'show-comment': setHidden(false),
  async numbers(parts) {
    const { input, limit, me, now } = parts
    const [named, last] = [(input.posts ?? []) as Json[], input.last]
    const isOfPosts = named.length > 0 || last !== undefined
    if (named.length > 0 && last !== undefined) throw new BadInput('Say "posts" or "last", and not both.')
    if (isOfPosts && (isText(input.since) || isText(input.until))) throw new BadInput('The numbers of a post are those since it is there. "since" and "until" are for the whole account.')
    const own = await me()
    if (isOfPosts) {
      const posts = named.length > 0 ? await each(named, (one) => postNumber(parts, one), 2) : (await listed<Media>((after, count) => got(parts, '/{of}/media', { values: { of: own }, query: { fields: 'id', limit: count, ...after } }), Number(last), { size: Math.min(100, Number(last)) })).all.map(({ id }) => inAnswer(id, 'the number of a post'))
      const wanted = [...new Set(posts)]
      return { found: await each(wanted.slice(0, limit), (post) => numbersOfPost(parts, post), 4), more: wanted.length > limit }
    }
    const until = isText(input.until) ? Math.min(Date.parse(input.until), now().getTime()) : now().getTime()
    const since = isText(input.since) ? Date.parse(input.since) : until - 7 * DAY
    if (since >= until) throw new BadInput('"since" lies after "until", or has not come yet.')
    if (until - since > 30 * DAY) throw new BadInput('Instagram gives the numbers of an account for at most 30 days in one question.')
    const at = (ms: number) => Math.floor(ms / SECOND)
    const numbers = numbersFrom(await got(parts, '/{of}/insights', { values: { of: own }, query: { metric: Object.keys(OF_ACCOUNT).join(','), period: 'day', metric_type: 'total_value', since: at(since), until: at(until) } }), OF_ACCOUNT)
    return { found: [{ since: new Date(at(since) * SECOND).toISOString(), until: new Date(at(until) * SECOND).toISOString(), ...numbers }], more: false }
  },
  async messages(parts) {
    const { input, limit, now } = parts
    const since = isText(input.since) ? Date.parse(input.since) : 0
    if (isText(input.person)) {
      const talk = await talkWith(parts, input.person)
      const all = talk === null ? [] : [talk].map((one) => talkFrom(one, now()))
      return { found: all.filter((one) => isMeant(one, input.waiting, since)), more: false }
    }
    // the first talks may all be answered, so more of them are looked at than are wanted
    const { all, more } = await talksOf(parts, input.waiting === true ? MOST_LOOKED : limit, {}, { isLast: (one) => msOf(one.updated_time) < Math.max(since, input.waiting === true ? now().getTime() - MAY_ANSWER : 0) })
    const found = all.map((one) => talkFrom(one, now())).filter((one) => isMeant(one, input.waiting, since))
    return { found: found.slice(0, limit), more: more || found.length > limit }
  },
  async 'new-messages'(parts) {
    const { input, limit, run } = parts
    const [since, until] = [Date.parse(String(run.since)), Date.parse(String(run.until))]
    const { all } = await talksOf(parts, MOST_LOOKED, {}, { isLast: (one) => msOf(one.updated_time) < since })
    const found = all.flatMap(({ talk, person, handle, all: messages }) => messages.filter(({ isOurs, text, at }) => !isOurs && hasWords(text, input.words) && Date.parse(at) >= since && Date.parse(at) < until).map(({ id, text, at, hasFile }) => (
      { message: id, talk, person, ...(handle !== undefined && { handle }), text, writtenAt: at, answerUntil: new Date(Date.parse(at) + MAY_ANSWER).toISOString(), hasFile })))
    found.sort((a, b) => Date.parse(b.writtenAt) - Date.parse(a.writtenAt))
    return { found: found.slice(0, limit), more: found.length > limit }
  },
  async 'answer-message'(parts) {
    const { input, known, writeDown, now, me, file } = parts
    const { person } = (parts.agreed ?? (await messageToCome(parts))).parts[0]!.raw as { person: string }
    const [own, begunAt] = [await me(), isText(known?.begunAt) ? known.begunAt : null]
    if (begunAt !== null) {
      const talk = await talkWith(parts, person)
      const there = talk?.all.find(({ isOurs, text, hasFile, at }) => isOurs && Date.parse(at) >= Date.parse(begunAt) - CLOCKS_MS && (isText(input.text) ? squeezed(text) === squeezed(input.text) : hasFile))
      if (there) return { message: there.id, person }
      const left = stillComing(now(), begunAt)
      if (left > 0) throw new NotYet('No answer came from Instagram, and the talk may not have a new message yet.', left)
    }
    const message: JsonObject = isText(input.text) ? { text: input.text } : { attachments: { type: 'image', payload: { url: addressOf(file(input.picture!)) } } }
    await writeDown({ begunAt: begunAt ?? now().toISOString(), ...(isText(known?.fails) && { fails: known.fails }) })
    const { value, refusal } = await maybe(sent(parts, 'POST', '/{of}/messages', { values: { of: own }, body: { recipient: { id: person }, message }, how: { takes: [400], only: PASSES } }))
    if (refusal !== null) return onceMore(parts, refusal, known?.fails, (fails) => writeDown({ fails }))
    return { message: said<{ message_id: string }>({ value }, ({ message_id: id }) => isText(id)).message_id, person }
  },
}
const talkFrom = (one: Heard, now: Date): JsonObject => {
  const { talk, person, handle, all } = one
  const until = answerUntil(one, now)
  return {
    talk, person, ...(handle !== undefined && { handle }), lastAt: all[0]?.at ?? new Date(0).toISOString(), isWaiting: all[0]?.isOurs === false, ...(until !== null && { answerUntil: until }),
    messages: all.toReversed().map(({ id, text, isOurs, at, hasFile }) => ({ message: id, ...(text !== '' && { text }), isOurs, writtenAt: at, hasFile })),
  }
}
const isMeant = ({ isWaiting, answerUntil: until, lastAt }: JsonObject, waiting: Json | undefined, since: number): boolean => (waiting !== true || (isWaiting === true && until !== undefined)) && Date.parse(String(lastAt)) >= since

export const SHOW: AppShows[string] = {
  'post-to-come': postToCome,
  async 'answer-to-come'(parts) {
    const { one: _, ...shown } = await commentToSee(parts, ({ hidden }) => {
      if (hidden === true && !parts.known) throw new BadInput('This comment is hidden, and Instagram takes no answer to it. Show it again before.')
    })
    const [{ to, raw }] = shown.parts as [ShownPart]
    return { ...shown, parts: [{ to: to!, text: String(parts.input.text), raw: raw! }], facts: [...shown.facts!, { kind: 'seen_by', value: SEEN_BY.everybody }] }
  },
  // what a first try has deleted cannot be read any more
  'comment-that-goes': async (parts) => (parts.known ? { parts: [{ raw: { comment: numberOf(parts.input.comment) } }] } : bare(await commentToSee(parts))),
  'comment-to-hide': async (parts) => bare(await commentToSee(parts, (_, isOurs) => {
    if (isOurs) throw new BadInput('Your own account wrote this comment, and Instagram hides none of the own ones. It can be deleted.')
  })),
  'comment-to-show': async (parts) => bare(await commentToSee(parts)),
  'message-to-come': messageToCome,
}
