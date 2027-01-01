/**
 * YouTube: videos, captions, comments, and the numbers of YouTube Analytics. https://developers.google.com/youtube/v3
 *
 * A video that is changed loses everything that the request leaves out, so the whole of it is read before and goes back. A new one is always private
 * here, whatever anybody asks for: "public" is what YouTube takes when nobody says anything. YouTube takes no key against repeats. The way of a video
 * is written down and goes on where it broke off, and an answer to a comment is looked for before it is written once more.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { SEEN_BY } from '@nexgile/agent-spec/shown-before'
import { BadInput, ChangedThere, NotYet } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { got, isSameJson, refusalIn, sent, textsIn, type Asks, type Query } from './asking.ts'
import { CLOCKS_MS, inAnswer, isText, stillComing } from './common.ts'
import { inParts, wholeOf } from './files.ts'
import { listed } from './google/common.ts'
import { describedBytes } from './google/mime.ts'
import type { AppFile, AppFunctions, FunctionParts } from './index.ts'
import type { AppShows, ShownBefore, ShownPart, ShowParts } from './shown.ts'

const MB = 1024 * 1024

// ── What YouTube answers ───────────────────────────────────────────

interface Channel {
  id: string
  snippet?: { title?: string; description?: string; customUrl?: string; country?: string; publishedAt?: string }
  statistics?: { viewCount?: string; subscriberCount?: string; hiddenSubscriberCount?: boolean; videoCount?: string }
  contentDetails?: { relatedPlaylists?: { uploads?: string } }
}
interface Video {
  id: string
  snippet: { title: string; description?: string; channelId: string; channelTitle?: string; publishedAt?: string; tags?: string[]; categoryId?: string; defaultLanguage?: string; defaultAudioLanguage?: string; thumbnails?: Record<string, { url?: string; width?: number }> }
  contentDetails?: { duration?: string; caption?: string }
  status?: { uploadStatus?: string; failureReason?: string; rejectionReason?: string; privacyStatus?: string; publishAt?: string; license?: string; embeddable?: boolean; publicStatsViewable?: boolean; madeForKids?: boolean; selfDeclaredMadeForKids?: boolean; containsSyntheticMedia?: boolean }
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }
}
interface Caption { id: string; snippet: { language: string; name?: string; trackKind?: string; isDraft?: boolean } }
interface Comment { id: string; snippet: { videoId?: string; channelId?: string; textDisplay?: string; authorDisplayName?: string; authorChannelId?: { value?: string }; parentId?: string; likeCount?: number; publishedAt?: string; moderationStatus?: string } }
interface Thread { id: string; snippet: { videoId: string; topLevelComment: Comment; totalReplyCount?: number }; replies?: { comments?: Comment[] } }

const half = () => new TypeError('YouTube gave half an answer.')
const itemsIn = <One>(value: Json): One[] => {
  if (!isObject(value)) throw half()
  // of a channel that it does not know, YouTube gives no list at all, and still says what the answer is
  if (!Array.isArray(value.items) && !(isText(value.kind) && value.kind.endsWith('ListResponse'))) throw half()
  return (value.items ?? []) as unknown as One[]
}
/** The same thing comes from "?": YouTube takes several numbers in one word. */
const some = async <One>(asks: Asks, path: string, query: Query): Promise<One[]> => itemsIn<One>(await got(asks, path, { query }))
const timeOf = (value: string | undefined): string => {
  if (!isText(value) || Number.isNaN(Date.parse(value))) throw half()
  return new Date(value).toISOString()
}
/** What stands in every answer. An entry without it is no entry that can be left out: somebody would hear that there is nothing. */
const textIn = (value: string | undefined): string => {
  if (!isText(value)) throw half()
  return value
}
const numberOf = (value: string | undefined): number | undefined => (isText(value) && /^\d+$/.test(value) ? Number(value) : undefined)
const whole = <Name extends string>(name: Name, value: number | undefined): { [_ in Name]?: number } => (value === undefined ? {} : { [name]: value } as { [_ in Name]: number })

// ── Numbers and addresses ─────────────────────────────────────────

const AT_YOUTUBE = String.raw`^(?:https?:\/\/)?(?:(?:www|m|music|studio)\.)?`
const VIDEO = new RegExp(String.raw`(?:${AT_YOUTUBE}(?:youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|(?:shorts|live|embed|video)\/)|youtu\.be\/)|^)([\w-]{11})(?![\w-])\S*$`, 'i')
function videoIn(value: Json | undefined): string {
  const [, id] = VIDEO.exec(String(value ?? '').trim()) ?? []
  if (id === undefined) throw new BadInput('A video is named by its number, which has 11 signs, or by its address at YouTube.')
  return id
}
function playlistIn(value: Json | undefined): string {
  const text = String(value ?? '').trim()
  const id = /[?&]list=([\w-]+)/.exec(text)?.[1] ?? (/^[\w-]{12,60}$/.test(text) ? text : undefined)
  if (id === undefined) throw new BadInput('A playlist is named by its number, or by its address at YouTube. "List playlists" gives it.')
  return id
}
function commentIn(value: Json | undefined): string {
  const text = String(value ?? '').trim()
  const id = /[?&]lc=([\w.-]+)/.exec(text)?.[1] ?? (/^[\w-]{15,60}(?:\.[\w-]{10,60})?$/.test(text) ? text : undefined)
  if (id === undefined) throw new BadInput('A comment is named by its number, or by its address at YouTube. "Read comments" gives both.')
  return id
}
/** "@fabrikam", its address, or its number, which begins with "UC". Null: our own. */
function channelIn(value: Json | undefined): Query {
  if (!isText(value)) return { mine: true }
  const text = value.trim()
  const id = /(?:^|\/channel\/)(UC[\w-]{22})(?:[/?#]\S*)?$/.exec(text)?.[1]
  if (id !== undefined) return { id }
  const old = /\/user\/([\w-]+)/.exec(text)?.[1]
  if (old !== undefined) return { forUsername: old }
  const [, handle] = /^(?:(?:https?:\/\/)?(?:(?:www|m|music)\.)?youtube\.com\/(?:c\/)?@?|@)?([^\s/?#@]{3,100})(?:[/?#]\S*)?$/iu.exec(text) ?? []
  if (handle === undefined) throw new BadInput('A channel is named by its name behind @, such as @fabrikam, by its address or by its number.')
  let name = handle
  try { name = decodeURIComponent(handle) } catch { /* it has a % of its own */ }
  return { forHandle: `@${name}` }
}
const linkOf = (video: string): string => `https://www.youtube.com/watch?v=${video}`
const linkOfComment = (video: string, comment: string): string => `${linkOf(video)}&lc=${comment}`
const linkOfChannel = (channel: string): string => `https://www.youtube.com/channel/${channel}`
const linkOfPlaylist = (playlist: string): string => `https://www.youtube.com/playlist?list=${playlist}`

async function channelOf(asks: Asks, value: Json | undefined, part = 'snippet'): Promise<Channel> {
  const [found] = await some<Channel>(asks, '/channels', { part, ...channelIn(value) })
  if (found === undefined) throw new BadInput(isText(value) ? `YouTube has no channel ${startOf(value.trim(), 100)}.` : 'The account of this connection has no channel at YouTube.')
  textIn(found.id)
  return found
}
const asOf = ({ id, snippet: { title, customUrl: handle } = {} }: Channel): NonNullable<ShownBefore['as']> => ({ name: isText(title) ? title : id, ...(isText(handle) && { handle }) })

// ── Videos ─────────────────────────────────────────────────

const VIDEO_PARTS = 'snippet,contentDetails,status,statistics'
/** YouTube reads so many with one request. */
const AT_ONCE = 50
/** In the order in which they are named. One that YouTube does not show is missing. */
async function videosOf(asks: Asks, ids: readonly string[], part = VIDEO_PARTS): Promise<Video[]> {
  const found = new Map<string, Video>()
  for (let at = 0; at < ids.length; at += AT_ONCE) for (const one of await some<Video>(asks, '/videos', { part, id: ids.slice(at, at + AT_ONCE).join(',') })) found.set(textIn(one.id), one)
  return ids.flatMap((id) => found.get(id) ?? [])
}
async function videoAt(asks: Asks, id: string, part = VIDEO_PARTS): Promise<Video> {
  const [video] = await videosOf(asks, [id], part)
  if (video === undefined) throw new BadInput(`YouTube shows no video ${id} to this account. It was deleted, or it is private and belongs to somebody else.`)
  if (!isText(video.snippet?.title) || !isText(video.snippet.channelId)) throw half()
  return video
}
async function ownVideo(parts: Pick<FunctionParts, 'ask' | 'me'>, value: Json | undefined, what: string, part = 'snippet,status'): Promise<Video> {
  const video = await videoAt(parts, videoIn(value), part)
  if (video.snippet.channelId !== (await parts.me())) throw new BadInput(`The video ${video.id} is not one of the channel of this connection, so ${what}.`)
  return video
}

const WHO: Readonly<Record<string, string>> = { public: 'everybody', unlisted: 'with_the_link', private: 'only_us' }
const PRIVACY: Readonly<Record<string, string>> = { everybody: 'public', with_the_link: 'unlisted', only_us: 'private' }
const CAN_SEE: Readonly<Record<string, string>> = { everybody: SEEN_BY.everybody, with_the_link: SEEN_BY.with_the_address, only_us: SEEN_BY.only_the_channel }
/** `PT1H2M3S`. YouTube says `P0D` while it is still working on it. */
function secondsOf(duration: string | undefined): number | undefined {
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration ?? '') ?? []
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds) || undefined
}
function videoFrom({ id, snippet, contentDetails, status, statistics }: Video): JsonObject {
  if (!isText(snippet?.title) || !isText(snippet.channelId)) throw half()
  return {
    video: id, title: snippet.title, channel: snippet.channelId, ...(isText(snippet.channelTitle) && { channelName: snippet.channelTitle }), publishedAt: timeOf(snippet.publishedAt), ...whole('seconds', secondsOf(contentDetails?.duration)),
    ...(WHO[status?.privacyStatus ?? ''] !== undefined && { who: WHO[status!.privacyStatus!] }), ...whole('views', numberOf(statistics?.viewCount)), ...whole('likes', numberOf(statistics?.likeCount)), ...whole('comments', numberOf(statistics?.commentCount)),
    hasCaptions: contentDetails?.caption === 'true', link: linkOf(id),
  }
}
const STATES: Readonly<Record<string, string>> = { uploaded: 'being_worked_on', processed: 'ready', failed: 'failed', rejected: 'refused', deleted: 'refused' }
const stateOf = ({ status }: Video): string => STATES[status?.uploadStatus ?? ''] ?? 'being_worked_on'

/** Each is a filter that YouTube does not take beside the own videos, so it is made here for them. */
const LENGTHS: Readonly<Record<string, readonly [from: number, below: number]>> = { short: [0, 240], medium: [240, 1_201], long: [1_201, Infinity] }

function between({ since, until }: JsonObject): Query {
  if (isText(since) && isText(until) && Date.parse(since) >= Date.parse(until)) throw new BadInput('"since" lies after "until".')
  const time = (value: Json | undefined) => (isText(value) ? new Date(value).toISOString() : undefined)
  return { publishedAfter: time(since), publishedBefore: time(until) }
}

// ── What stands below a video ────────────────────────────────────────

/** What can be changed, in the order in which people read it. `category` is a number of YouTube. */
const FACTS = ['title', 'text', 'tags', 'category', 'language', 'who', 'goesPublicAt', 'forChildren'] as const
function factsOf({ snippet, status = {} }: Video): JsonObject {
  return {
    title: snippet.title, text: snippet.description ?? '', tags: snippet.tags ?? [], ...(isText(snippet.categoryId) && { category: snippet.categoryId }), ...(isText(snippet.defaultLanguage) && { language: snippet.defaultLanguage }),
    who: WHO[status.privacyStatus ?? ''] ?? 'only_us', ...(isText(status.publishAt) && { goesPublicAt: timeOf(status.publishAt) }), ...(typeof (status.selfDeclaredMadeForKids ?? status.madeForKids) === 'boolean' && { forChildren: (status.selfDeclaredMadeForKids ?? status.madeForKids)! }),
  }
}
const only = (all: JsonObject, names: readonly string[]): JsonObject => Object.fromEntries(names.flatMap((name) => (all[name] === undefined ? [] : [[name, all[name]]])))
/** Everybody sees it since the time that was set for it, and nobody has changed anything. */
const isOverNow = (then: JsonObject, there: JsonObject, now: Date): JsonObject =>
  isText(then.goesPublicAt) && Date.parse(then.goesPublicAt) <= now.getTime() && there.who === 'everybody' ? { ...only(then, FACTS.filter((name) => name !== 'goesPublicAt')), who: 'everybody' } : then

function inBounds({ title, text, tags }: JsonObject): void {
  for (const [name, value] of [['The title', title], ['The text', text], ...textsIn(tags).map((one) => ['A tag', one])] as const) if (isText(value) && /[<>]/.test(value)) throw new BadInput(`${name} cannot have < or > in it.`)
  const all = textsIn(tags)
  // YouTube puts one with a space in it into quotation marks, and counts those and what stands between two
  if (all.reduce((sum, one) => sum + one.length + (one.includes(' ') ? 2 : 0), Math.max(0, all.length - 1)) > 500) throw new BadInput('All tags together have more than 500 signs.')
}
/** What a new video and a changed one say. A part that is there takes the place of the whole part at YouTube. */
const snippetOf = ({ title, text, tags, category, language }: JsonObject): JsonObject => ({ title: title!, description: text ?? '', ...(textsIn(tags).length > 0 && { tags: tags! }), ...(isText(category) && { categoryId: category }), ...(isText(language) && { defaultLanguage: language }) })

/** `mustBe`: what has to stand there, when an older state comes back. Only what is named changes, and all the rest goes back to YouTube as it was. */
async function videoToCome(parts: ShowParts, wanted: JsonObject, mustBe: JsonObject | null): Promise<ShownBefore> {
  const { input, ask, known, now } = parts
  const own = await channelOf({ ask }, null)
  const video = await videoAt(parts, videoIn(input.video), 'snippet,status')
  if (video.snippet.channelId !== own.id) throw new BadInput(`The video ${video.id} is not one of the channel of this connection, so it cannot be changed.`)
  const isAbout = (name: string): boolean => Object.hasOwn(wanted, name) || (mustBe !== null && Object.hasOwn(mustBe, name))
  // a time without a word about who sees it means that nobody does until then
  const names = FACTS.filter((name) => isAbout(name) || (['who', 'goesPublicAt'].includes(name) && (isAbout('who') || isAbout('goesPublicAt'))))
  if (names.length === 0) throw new BadInput('Say what is to change: the title, the text, the tags, what it is about, its language, who sees it, or from when on.')
  const all = factsOf(video)
  const there = only(all, names)
  if (mustBe !== null && known === null && !isSameJson(isOverNow(mustBe, there, now()), there)) throw new ChangedThere('Somebody has changed this video in the meantime, so nothing was put back.')
  const next = only({ ...(isText(wanted.goesPublicAt) && { who: 'only_us' }), ...wanted, ...(isText(wanted.goesPublicAt) && { goesPublicAt: timeOf(wanted.goesPublicAt) }) }, names)
  inBounds(next)
  if (isText(next.goesPublicAt) && mustBe === null) {
    if (next.who !== 'only_us') throw new BadInput('With a time from which on everybody sees it, the video stays private until then. Leave out who sees it.')
    if (known === null && Date.parse(next.goesPublicAt) <= now().getTime()) throw new BadInput('This time is over. To make the video public at once, say that everybody sees it.')
    if (known === null && all.who === 'everybody') throw new BadInput('Everybody sees this video already. YouTube takes a time only for one that was never public.')
  }
  // YouTube would publish it at once
  if (isText(next.goesPublicAt) && mustBe !== null && known === null && Date.parse(next.goesPublicAt) <= now().getTime()) throw new BadInput('The time from which on everybody was to see this video is over. Say now who sees it.')
  const before = (known?.before as JsonObject | undefined) ?? there
  const { who, goesPublicAt, forChildren, ...rest } = { ...only(all, FACTS.filter((name) => !names.includes(name))), ...next }
  const isPart = (some: readonly string[]): boolean => names.some((name) => some.includes(name))
  const { license, embeddable, publicStatsViewable, containsSyntheticMedia } = video.status ?? {}
  const body: JsonObject = {
    id: video.id,
    ...(isPart(['title', 'text', 'tags', 'category', 'language']) && { snippet: { ...snippetOf(rest), ...(isText(video.snippet.defaultAudioLanguage) && { defaultAudioLanguage: video.snippet.defaultAudioLanguage }) } }),
    ...(isPart(['who', 'goesPublicAt', 'forChildren']) && {
      status: {
        privacyStatus: PRIVACY[String(who)]!, ...(isText(goesPublicAt) && { publishAt: goesPublicAt }), ...(isText(license) && { license }), ...(embeddable !== undefined && { embeddable }), ...(publicStatsViewable !== undefined && { publicStatsViewable }),
        ...(typeof forChildren === 'boolean' && { selfDeclaredMadeForKids: forChildren }), ...(containsSyntheticMedia !== undefined && { containsSyntheticMedia }),
      },
    }),
  }
  const more = [
    names.includes('tags') && `Tags: ${textsIn(next.tags).join(', ') || 'none'}`, names.includes('category') && `What it is about: ${CATEGORIES[String(next.category)] ?? String(next.category)}`, names.includes('language') && `Language: ${isText(next.language) ? next.language : 'not said'}`,
    names.includes('forChildren') && `Made for children: ${next.forChildren === true ? 'yes' : 'no'}`,
  ].filter(isText)
  const isNew = (name: string): boolean => names.includes(name as (typeof FACTS)[number]) && !isSameJson(before[name], next[name])
  const shown: ShownPart[] = [{ ...(isText(rest.title) && { title: rest.title }), text: String(rest.text ?? ''), raw: { video: video.id, body, before, now: next } }]
  if (more.length > 0) shown.push({ title: 'What else it says', text: more.join('\n') })
  if (isNew('title') || isNew('text')) shown.push({ title: 'This stood there before', text: [isNew('title') && String(before.title), isNew('text') && (String(before.text ?? '') || 'No text.')].filter(isText).join('\n\n') })
  return {
    as: asOf(own), parts: shown,
    facts: [{ kind: 'stands_in', value: linkOf(video.id) }, { kind: 'seen_by', value: isText(goesPublicAt) ? SEEN_BY.from_then_on : CAN_SEE[String(who)]! }, ...(isText(goesPublicAt) ? [{ kind: 'at' as const, value: goesPublicAt }] : [])],
  }
}
const CATEGORIES: Readonly<Record<string, string>> = {
  1: 'film', 2: 'cars', 10: 'music', 15: 'animals', 17: 'sports', 19: 'travel', 20: 'games', 22: 'people', 23: 'comedy', 24: 'entertainment', 25: 'news', 26: 'how to do it', 27: 'education', 28: 'science', 29: 'good causes',
}
/** YouTube takes the same change twice, so it goes once more when no answer came. What stood there before is written down, because after the change nobody can say it. */
async function changeVideo(parts: FunctionParts): Promise<{ video: string; link: string; before: JsonObject; now: JsonObject }> {
  const { video, body, before, now } = parts.agreed!.parts[0]!.raw as { video: string; body: JsonObject; before: JsonObject; now: JsonObject }
  if (!parts.known) await parts.writeDown({ before }, 'before')
  await sent(parts, 'PUT', '/videos', { query: { part: ['snippet', 'status'].filter((name) => name in body).join(',') }, body, how: { mayRepeat: true } })
  return { video, link: linkOf(video), before, now }
}

// ── A new video ──────────────────────────────────────────────

/** YouTube wants parts of a multiple of 256 KB. */
const PART = 8 * MB
const MOST_PICTURE = 50 * MB
const MOST_CAPTIONS = 20 * MB
const PICTURES = ['image/jpeg', 'image/png']
const isVideo = ({ type, name }: AppFile): boolean => type.startsWith('video/') || (type === 'application/octet-stream' && /\.(?:mp4|mov|m4v|avi|wmv|flv|webm|mkv|mpe?g|3gpp?)$/i.test(name))

function pictureOf(file: FunctionParts['file'], id: Json | undefined): AppFile {
  const one = file(id)
  if (!PICTURES.includes(one.type)) throw new BadInput(`YouTube takes a picture as JPG or PNG, and "${one.name}" is something else.`)
  return one
}
/** Only when somebody can read it: YouTube takes any file and says a while later, to nobody, that it was no good. */
async function captionsOf(file: FunctionParts['file'], id: Json | undefined): Promise<Uint8Array> {
  const one = file(id)
  const bytes = await wholeOf(one, MOST_CAPTIONS)
  if (linesIn(new TextDecoder().decode(bytes)).length === 0) throw new BadInput(`"${one.name}" has no line with a time in it. YouTube takes captions as WebVTT (.vtt) or SubRip (.srt).`)
  return bytes
}

/** The rest of a file, from this byte on. */
async function* after(bytes: AsyncIterable<Uint8Array>, from: number): AsyncGenerator<Uint8Array> {
  let left = from
  for await (const one of bytes) {
    if (left < one.length) yield left === 0 ? one : one.subarray(left)
    left = Math.max(0, left - one.length)
  }
}
/**
 * Brings the bytes to the address that YouTube has given for them, and goes on where a try before broke off. Null: YouTube does not know this address any more.
 * https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
 */
async function videoOver({ ask }: Asks, file: AppFile, link: string, isBegun: boolean): Promise<Video | null> {
  const put = (range: string, data: Uint8Array, isLast: boolean) =>
    ask({ method: 'PUT', at: 'bring', path: '/videos', headers: { 'Content-Range': `bytes ${range}/${file.size}` } }, {}, { link, bytes: { data, type: file.type }, mayRepeat: true, takes: [308, 404, 410], ...(!isLast && { prepares: true }) })
  /** It is over: the video is there, or YouTube does not know this address any more. */
  const endOf = ({ status, value }: Awaited<ReturnType<typeof put>>): Video | null => (status === 404 || status === 410 ? null : value as unknown as Video)
  /** How much has arrived, which can be less than what was sent. */
  const arrived = ({ headerOf }: Awaited<ReturnType<typeof put>>): number => {
    const end = /-(\d+)$/.exec(headerOf('range') ?? '')?.[1]
    return end === undefined ? 0 : Number(end) + 1
  }
  let at = 0
  if (isBegun) {
    // a video that is there already gives its answer once more
    const there = await put('*', new Uint8Array(0), false)
    if (there.status !== 308) return endOf(there)
    at = arrived(there)
  }
  for (;;) {
    const from = at
    for await (const { from: begin, data } of inParts({ size: file.size - from, read: () => after(file.read(), from) }, PART)) {
      const [first, end] = [from + begin, from + begin + data.length]
      const answer = await put(`${first}-${end - 1}`, data, end === file.size)
      if (answer.status !== 308) return endOf(answer)
      at = arrived(answer)
      if (at !== end) break
    }
    if (at <= from || at >= file.size) throw new TypeError('YouTube does not take the video.')
  }
}

const upload = async (parts: FunctionParts): Promise<JsonObject> => {
  const { input, file, known, writeDown, note } = parts
  const video = file(input.file)
  if (!isVideo(video)) throw new BadInput(`"${video.name}" is no video. YouTube takes MP4, MOV, WebM, AVI, WMV, FLV, MPEG and 3GP.`)
  if (video.size === 0) throw new BadInput(`"${video.name}" is empty.`)
  inBounds(input)
  const picture = isText(input.picture) ? pictureOf(file, input.picture) : null
  const captions = isText(input.captions) ? await captionsOf(file, input.captions) : null
  const language = [input.captionsLanguage, input.language].find(isText)
  if (captions && language === undefined) throw new BadInput('Say in which language the captions are, such as en or de.')

  const over = { ...known } as { link?: string; video?: string; state?: string; hasPicture?: boolean; hasCaptions?: boolean; notes?: string[] }
  const keep = (more: typeof over): Promise<void> => writeDown({ ...Object.assign(over, more) } as JsonObject)
  for (const one of over.notes ?? []) note(one)
  let isBegun = over.link !== undefined
  while (over.video === undefined) {
    if (over.link === undefined) {
      const about: JsonObject = { snippet: snippetOf(input), status: { privacyStatus: 'private', selfDeclaredMadeForKids: input.forChildren === true, ...(input.madeWithAi === true && { containsSyntheticMedia: true }) } }
      const begun = await parts.ask({ method: 'POST', at: 'bring', path: '/videos', query: { uploadType: 'resumable', part: 'snippet,status' }, body: '${input.about}', headers: { 'X-Upload-Content-Type': video.type, 'X-Upload-Content-Length': String(video.size) } }, { about }, { prepares: true, mayRepeat: true })
      const link = begun.headerOf('location')
      if (!isText(link)) throw new TypeError('YouTube did not say where the video goes.')
      await keep({ link })
    }
    const made = await videoOver(parts, video, over.link!, isBegun)
    if (made !== null) {
      if (!isText(made.id)) throw half()
      await keep({ video: made.id, state: stateOf(made) })
    } else if (!isBegun) throw new TypeError('YouTube has lost its own address for the video.')
    // the address holds for some days, and then nothing of the video is there
    else [over.link, isBegun] = [undefined, false]
  }
  const id = over.video
  /** The video is there, whatever comes of the rest: whoever tries it all again would have it twice. */
  const beside = async (what: string, work: () => Promise<unknown>): Promise<void> => {
    try {
      await work()
    } catch (error) {
      if (refusalIn(error) === null) throw error
      const words = `The video is there, but YouTube did not take its ${what}. ${(error as Error).message}`
      note(words)
      over.notes = [...(over.notes ?? []), words]
    }
  }
  if (picture && !over.hasPicture) {
    await beside('picture', () => putPicture(parts, id, picture))
    await keep({ hasPicture: true })
  }
  if (captions && !over.hasCaptions) {
    const border = `captions_${id}`
    const about = JSON.stringify({ snippet: { videoId: id, language: language!, name: '' } })
    await beside('captions', () => parts.ask({ method: 'POST', at: 'upload', path: '/captions', query: { uploadType: 'multipart', part: 'snippet' } }, {}, {
      // when they are there already, a try before has brought them
      bytes: { data: describedBytes(about, 'application/octet-stream', captions, border), type: `multipart/related; boundary="${border}"` }, mayRepeat: true, takes: [409],
    }))
    await keep({ hasCaptions: true })
  }
  return { video: id, link: linkOf(id), who: 'only_us', ...(isText(over.state) && { state: over.state }) }
}
const putPicture = async (parts: Asks, video: string, picture: AppFile): Promise<unknown> =>
  parts.ask({ method: 'POST', at: 'upload', path: '/thumbnails/set', query: { videoId: '${input.video}', uploadType: 'media' } }, { video }, { bytes: { data: await wholeOf(picture, MOST_PICTURE), type: picture.type }, mayRepeat: true })

// ── Captions ───────────────────────────────────────────────

/** In whole seconds, as the address of a moment in a video wants them. */
interface Line { from: number; to: number; text: string }
const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', lrm: '', rlm: '' }
const secondsIn = (clock: string): number => Math.round(clock.replace(',', '.').split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000) / 1000
/**
 * The lines of a file in WebVTT or SubRip. `isRolling`: a machine has heard them, and then YouTube shows each line twice, first as the new one and then
 * above the next. So a line that stood there right before is left out.
 */
export function linesIn(text: string, isRolling = false): Line[] {
  const blocks: Array<{ from: string; to: string; rows: string[] }> = []
  let isInside = false
  for (const row of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const [, from, to] = /^\s*((?:\d+:)?\d\d:\d\d[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d\d:\d\d[.,]\d{1,3})/.exec(row) ?? []
    const last = blocks.at(-1)
    if (from !== undefined && to !== undefined) {
      // the number of this one, when the row between two had a space in it
      if (isInside && /^\s*\d+\s*$/.test(last?.rows.at(-1) ?? '')) last!.rows.pop()
      blocks.push({ from, to, rows: [] })
      isInside = true
    } else if (row === '') isInside = false
    else if (isInside) last!.rows.push(row)
  }
  let before: string[] = []
  return blocks.flatMap(({ from, to, rows }) => {
    const said = rows.map((row) => row.replace(/<[^<>]*>/g, '').replace(/&(\w+);/g, (sign, name: string) => SIGNS[name] ?? sign).trim()).filter(isText)
    const fresh = isRolling ? said.filter((row) => !before.includes(row)) : said
    if (said.length > 0) before = said
    return fresh.length === 0 ? [] : [{ from: Math.floor(secondsIn(from)), to: Math.ceil(secondsIn(to)), text: fresh.join('\n') }]
  })
}
const isHeard = ({ snippet }: Caption): boolean => snippet.trackKind?.toUpperCase() === 'ASR'
const isLanguage = (wanted: string, there: string): boolean => there.toLowerCase() === wanted.toLowerCase() || there.toLowerCase().split('-')[0] === wanted.toLowerCase().split('-')[0]
/** A person's own before those of a machine, and the same word before one that is only alike: "en-GB" for "en". */
function bestOf(all: readonly Caption[], wanted: string | undefined): Caption | undefined {
  const rank = (one: Caption): number => (isHeard(one) ? 0 : 2) + (one.snippet.language.toLowerCase() === wanted?.toLowerCase() ? 1 : 0)
  return all.filter(({ snippet }) => wanted === undefined || isLanguage(wanted, snippet.language)).toSorted((a, b) => rank(b) - rank(a))[0]
}

// ── Comments ───────────────────────────────────────────────

const PLAIN = { textFormat: 'plainText' }
/** An answer has the number of the first comment in front of its own. */
const firstOf = (comment: string): string => comment.split('.')[0]!
function commentFrom({ id, snippet }: Comment, own: string, more: { video: string; answers?: number }): JsonObject {
  if (!isText(id) || typeof snippet?.textDisplay !== 'string') throw half()
  const [{ video }, person] = [more, snippet.authorChannelId?.value]
  return {
    comment: id, video, text: snippet.textDisplay, writtenAt: timeOf(snippet.publishedAt), ...(isText(person) && { person }), ...(isText(snippet.authorDisplayName) && { name: snippet.authorDisplayName }), isOurs: person === own,
    ...(id.includes('.') ? { answerTo: snippet.parentId ?? firstOf(id) } : whole('answers', more.answers)), ...whole('likes', snippet.likeCount), link: linkOfComment(video, id),
  }
}
const isNewer = (time: string | undefined, since: number): boolean => Date.parse(timeOf(time)) >= since

/** First comments, the newest or the best at the beginning. `since`: nothing older is asked for. */
async function threadsOf(asks: Asks, query: Query, most: number, since = -Infinity): Promise<{ all: Thread[]; more: boolean }> {
  const all: Thread[] = []
  for (let pageToken: string | undefined; ; ) {
    const answer = (await got(asks, '/commentThreads', { query: { part: 'snippet,replies', ...PLAIN, ...query, maxResults: 100, pageToken } })) as JsonObject
    const found = itemsIn<Thread>(answer)
    // one that stands on the page of a channel belongs to no video
    const wanted = found.filter(({ snippet }) => isText(snippet?.videoId) && isNewer(snippet.topLevelComment?.snippet?.publishedAt, since))
    all.push(...wanted)
    pageToken = isText(answer.nextPageToken) ? answer.nextPageToken : undefined
    if (pageToken === undefined || all.length > most || (found.length > 0 && wanted.length === 0)) return { all: all.slice(0, most), more: all.length > most }
  }
}
const answersTo = async (asks: Asks, comment: string, most = 500): Promise<Comment[]> => (await listed<Comment>(asks, '/comments', 'items', most, { query: { part: 'snippet', parentId: comment, ...PLAIN }, page: 100 })).all

const commentAt = async (asks: Asks, id: string): Promise<Comment> => {
  const [comment] = await some<Comment>(asks, '/comments', { part: 'snippet', id, ...PLAIN })
  if (!isText(comment?.id) || typeof comment.snippet?.textDisplay !== 'string') throw half()
  return comment
}
/** Of a comment, a person who decides gets the way to it and the name of the video, and never its words: what they said yes to stays in the record for years. */
async function commentShown(parts: ShowParts, words: (comment: Comment, own: Channel) => { text?: string; raw: JsonObject }): Promise<ShownBefore> {
  const { input, ask } = parts
  const own = await channelOf({ ask }, null)
  const comment = await commentAt({ ask }, commentIn(input.comment))
  const { text, raw } = words(comment, own)
  const video = comment.snippet.videoId ?? (await some<Thread>({ ask }, '/commentThreads', { part: 'snippet', id: firstOf(comment.id) }))[0]?.snippet?.videoId
  if (!isText(video)) throw new BadInput('This comment does not stand below a video.')
  const about = await videoAt({ ask }, video, 'snippet')
  return { as: asOf(own), parts: [{ title: about.snippet.title, ...(text !== undefined && { text }), raw: { ...raw, video } }], facts: [{ kind: 'stands_in', value: linkOfComment(video, comment.id) }] }
}
const isOwn = ({ snippet }: Comment, own: string): boolean => snippet.authorChannelId?.value === own

/** `below`: whether it stands below a video of our own channel, where alone it can be hidden. */
const decided = (status: 'rejected' | 'published'): AppFunctions[string][string] => async (parts) => {
  const { comment, video } = parts.agreed!.parts[0]!.raw as { comment: string; video: string }
  await sent(parts, 'POST', '/comments/setModerationStatus', { query: { id: comment, moderationStatus: status }, how: { mayRepeat: true } })
  return { comment, link: linkOfComment(video, comment) }
}
const toDecide = (seenBy: string): AppShows[string][string] => async (parts) => {
  const shown = await commentShown(parts, (comment) => ({ raw: { comment: comment.id } }))
  const { snippet: { channelId } } = await videoAt(parts, String(shown.parts[0]!.raw!.video), 'snippet')
  if (channelId !== (await parts.me())) throw new BadInput('This comment stands below a video of somebody else, and only they can hide it or show it.')
  return { ...shown, facts: [...shown.facts!, { kind: 'seen_by', value: seenBy }] }
}

// ── Numbers ────────────────────────────────────────────────

/** https://developers.google.com/youtube/analytics/metrics */
const METRICS: ReadonlyArray<readonly [field: string, name: string]> = [
  ['views', 'views'], ['stayed', 'engagedViews'], ['minutesWatched', 'estimatedMinutesWatched'], ['averageSeconds', 'averageViewDuration'], ['averagePercent', 'averageViewPercentage'], ['likes', 'likes'], ['comments', 'comments'], ['shares', 'shares'],
  ['newFollowers', 'subscribersGained'], ['lostFollowers', 'subscribersLost'],
]
/** "an integer value of 200 or less" */
const MOST_ROWS = 200

export const RUN: AppFunctions[string] = {
  async find({ input, ask, limit }) {
    const { ours, length } = input
    if (ours === true && isText(input.channel)) throw new BadInput('Name either a channel, or say that it is only about your own videos.')
    const channel = isText(input.channel) ? (await channelOf({ ask }, input.channel)).id : undefined
    const [from, below] = ours === true && isText(length) ? LENGTHS[length]! : [0, Infinity]
    const query: Query = { part: 'snippet', type: 'video', q: String(input.words), channelId: channel, forMine: ours === true || undefined, ...between(input), videoCaption: input.withCaptions === true ? 'closedCaption' : undefined, videoDuration: ours !== true && isText(length) ? length : undefined, order: isText(input.order) ? input.order : undefined }
    const { all, more } = await listed<{ id?: { videoId?: string } }>({ ask }, '/search', 'items', limit, { at: 'search', query, page: AT_ONCE })
    // a search writes its texts as HTML and leaves out the numbers, so the videos are read by their own way
    const videos = (await videosOf({ ask }, all.map(({ id }) => textIn(id?.videoId)))).map(videoFrom)
    return { found: videos.filter(({ seconds }) => (from === 0 && below === Infinity) || (typeof seconds === 'number' && seconds >= from && seconds < below)), more }
  },
  async video({ input, ask }) {
    const video = await videoAt({ ask }, videoIn(input.video))
    const { snippet, status = {} } = video
    const [state, why] = [stateOf(video), status.failureReason ?? status.rejectionReason]
    const picture = Object.values(snippet.thumbnails ?? {}).toSorted((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url
    const isForChildren = status.selfDeclaredMadeForKids ?? status.madeForKids
    return {
      ...videoFrom(video), text: snippet.description ?? '', ...(snippet.tags && { tags: snippet.tags }), ...(CATEGORIES[snippet.categoryId ?? ''] !== undefined && { category: snippet.categoryId! }), ...(isText(snippet.defaultLanguage ?? snippet.defaultAudioLanguage) && { language: (snippet.defaultLanguage ?? snippet.defaultAudioLanguage)! }),
      ...(isText(status.publishAt) && { goesPublicAt: timeOf(status.publishAt) }), state, ...(isText(why) && { why }), ...(isForChildren !== undefined && { forChildren: isForChildren }), ...(status.containsSyntheticMedia !== undefined && { madeWithAi: status.containsSyntheticMedia }), ...(isText(picture) && { picture }),
    }
  },
  async 'videos-of'({ input, ask, limit, note }) {
    if (isText(input.channel) && isText(input.playlist)) throw new BadInput('Name either a channel or a playlist.')
    const isChannel = !isText(input.playlist)
    const playlistId = isChannel ? (await channelOf({ ask }, input.channel, 'contentDetails')).contentDetails?.relatedPlaylists?.uploads : playlistIn(input.playlist)
    if (!isText(playlistId)) throw half()
    const since = isText(input.since) ? Date.parse(input.since) : -Infinity
    const ids: string[] = []
    for (let pageToken: string | undefined; ; ) {
      // a channel without a video has no such list at all
      const { status, value } = await sent({ ask }, 'GET', '/playlistItems', { query: { part: 'snippet,contentDetails', playlistId, maxResults: AT_ONCE, pageToken }, how: isChannel ? { takes: [404] } : {} })
      const answer = (status === 404 ? { items: [] } : value) as JsonObject
      const found = itemsIn<{ snippet?: { publishedAt?: string }; contentDetails?: { videoId?: string; videoPublishedAt?: string } }>(answer)
      const wanted = found.filter(({ snippet, contentDetails }) => isNewer(contentDetails?.videoPublishedAt ?? snippet?.publishedAt, since))
      ids.push(...wanted.map(({ contentDetails }) => textIn(contentDetails?.videoId)))
      pageToken = isText(answer.nextPageToken) ? answer.nextPageToken : undefined
      if (pageToken === undefined || ids.length > limit || (isChannel && found.length > 0 && wanted.length === 0)) break
    }
    const videos = await videosOf({ ask }, ids.slice(0, limit))
    const away = Math.min(ids.length, limit) - videos.length
    if (away > 0) note(`${away} of these videos ${away === 1 ? 'is' : 'are'} private or deleted, so YouTube shows nothing of ${away === 1 ? 'it' : 'them'}.`)
    return { found: videos.map(videoFrom), more: ids.length > limit }
  },
  upload,
  'change-video': async (parts) => changeVideo(parts),
  async 'put-video-back'(parts) {
    const { video, link } = await changeVideo(parts)
    return { video, link }
  },
  async 'change-picture'(parts) {
    const { video } = parts.agreed!.parts[0]!.raw as { video: string }
    await putPicture(parts, video, pictureOf(parts.file, parts.input.picture))
    return { video, link: linkOf(video) }
  },
  async 'delete-video'({ ask, agreed, known, writeDown }) {
    const { video } = agreed!.parts[0]!.raw as { video: string }
    if (!known) await writeDown({ begun: true })
    // it was there, so when it is gone, a try before has done it
    await sent({ ask }, 'DELETE', '/videos', { query: { id: video }, how: { mayRepeat: true, takes: [404] } })
    return { video }
  },

  async captions(parts) {
    const { input, ask } = parts
    const video = await ownVideo(parts, input.video, 'YouTube gives nobody else its captions', 'snippet')
    const all = (await some<Caption>({ ask }, '/captions', { part: 'snippet', videoId: video.id })).filter(({ snippet }) => snippet?.isDraft !== true)
    const languages = [...new Set(all.map(({ snippet }) => snippet.language))]
    if (all.length === 0) throw new BadInput('This video has no captions. YouTube makes some by itself when somebody speaks in it, and that can take some hours.')
    const said = [input.language, video.snippet.defaultAudioLanguage, video.snippet.defaultLanguage].find(isText)
    const one = bestOf(all, said) ?? (isText(input.language) ? undefined : bestOf(all, undefined))
    if (one === undefined) throw new BadInput(`This video has no captions in "${startOf(String(input.language), 20)}". There is: ${languages.join(', ')}.`)
    const { file } = await ask({ method: 'GET', path: '/captions/{caption}', query: { tfmt: 'vtt' }, headers: { Accept: '*/*' } }, { caption: inAnswer(one.id, 'the number of the captions') }, { asFile: MOST_CAPTIONS })
    const lines = linesIn(new TextDecoder().decode(file!.bytes), isHeard(one))
    return { video: video.id, language: one.snippet.language, byMachine: isHeard(one), languages, lines: lines as unknown as Json[] }
  },

  async comments(parts) {
    const { input, limit, me } = parts
    const video = isText(input.video) ? videoIn(input.video) : undefined
    const isBest = input.order === 'relevance'
    if (isBest && (video === undefined || isText(input.words))) throw new BadInput('YouTube puts the best comments first only for one video, and not together with words.')
    if (isBest && isText(input.since)) throw new BadInput('With a time, the newest comments come first.')
    const own = await me()
    const since = isText(input.since) ? Date.parse(input.since) : -Infinity
    const { all, more } = await threadsOf(parts, { ...(video === undefined ? { allThreadsRelatedToChannelId: own } : { videoId: video }), order: isText(input.order) ? input.order : 'time', searchTerms: isText(input.words) ? input.words : undefined, moderationStatus: input.waiting === true ? 'heldForReview' : undefined }, limit, since)
    const found: JsonObject[] = []
    for (const { snippet, replies } of all) {
      const { topLevelComment: first, totalReplyCount: answers = 0, videoId } = snippet
      found.push(commentFrom(first, own, { video: videoId, answers }))
      if (found.length > limit) break
      const there = replies?.comments ?? []
      // YouTube gives some of the answers with the comment, and says how many there are
      const whole = there.length >= answers ? there : await answersTo(parts, first.id)
      found.push(...whole.toSorted((a, b) => Date.parse(timeOf(a.snippet?.publishedAt)) - Date.parse(timeOf(b.snippet?.publishedAt))).map((one) => commentFrom(one, own, { video: videoId })))
    }
    return { found: found.slice(0, limit), more: more || found.length > limit }
  },
  async 'new-comments'(parts) {
    const { input, limit, me, run } = parts
    const own = await me()
    const video = isText(input.video) ? videoIn(input.video) : undefined
    const { all, more } = await threadsOf(parts, { ...(video === undefined ? { allThreadsRelatedToChannelId: own } : { videoId: video }), order: 'time' }, limit, Date.parse(String(run.since)))
    const words = isText(input.words) ? input.words.toLowerCase() : ''
    const found = all.map(({ snippet }) => commentFrom(snippet.topLevelComment, own, { video: snippet.videoId, answers: snippet.totalReplyCount ?? 0 }))
    // what our own channel writes must start nothing
    return { found: found.filter(({ isOurs, text, writtenAt }) => !isOurs && String(text).toLowerCase().includes(words) && Date.parse(String(writtenAt)) < Date.parse(String(run.until))), more }
  },
  async answer(parts) {
    const { input, agreed, known, writeDown, now, me } = parts
    const { parent, video } = agreed!.parts[0]!.raw as { parent: string; video: string }
    const text = String(input.text)
    const [own, begunAt] = [await me(), isText(known?.begunAt) ? known.begunAt : null]
    const at = (comment: string): JsonObject => ({ comment, link: linkOfComment(video, comment) })
    if (begunAt !== null) {
      const there = (await answersTo(parts, parent)).find((one) => isOwn(one, own) && oneLine(one.snippet.textDisplay!) === oneLine(text) && Date.parse(timeOf(one.snippet.publishedAt)) >= Date.parse(begunAt) - CLOCKS_MS)
      if (there) return at(inAnswer(there.id, 'the number of the comment'))
      const left = stillComing(now(), begunAt)
      if (left > 0) throw new NotYet('No answer came from YouTube, and its list may not know a new comment yet.', left)
    }
    await writeDown({ begunAt: begunAt ?? now().toISOString() })
    const { value } = await sent(parts, 'POST', '/comments', { query: { part: 'snippet' }, body: { snippet: { parentId: parent, textOriginal: text } } })
    if (!isObject(value!) || !isText(value.id)) throw half()
    return at(value.id)
  },
  async 'delete-comment'({ ask, agreed, known, writeDown }) {
    const { comment } = agreed!.parts[0]!.raw as { comment: string }
    if (!known) await writeDown({ begun: true })
    // of one that is not there any more, YouTube says that it cannot do it
    await sent({ ask }, 'DELETE', '/comments', { query: { id: comment }, how: { mayRepeat: true, ...(known && { takes: [400, 404], only: ['processingFailure', 'commentNotFound'] }) } })
    return { comment }
  },
  'hide-comment': decided('rejected'),
  'show-comment': decided('published'),

  async channel({ input, ask }) {
    const { id, snippet = {}, statistics = {} } = await channelOf({ ask }, input.channel, 'snippet,statistics')
    if (!isText(snippet.title)) throw half()
    return {
      channel: id, name: snippet.title, ...(isText(snippet.customUrl) && { handle: snippet.customUrl }), ...(isText(snippet.description) && { about: snippet.description }), ...(isText(snippet.country) && { country: snippet.country }), ...(isText(snippet.publishedAt) && { since: timeOf(snippet.publishedAt) }),
      ...(statistics.hiddenSubscriberCount !== true && whole('followers', numberOf(statistics.subscriberCount))), ...whole('views', numberOf(statistics.viewCount)), ...whole('videos', numberOf(statistics.videoCount)), link: linkOfChannel(id),
    }
  },
  async playlists({ input, ask, limit }) {
    const channelId = isText(input.channel) ? (await channelOf({ ask }, input.channel)).id : undefined
    const { all, more } = await listed<{ id: string; snippet?: { title?: string; description?: string }; status?: { privacyStatus?: string }; contentDetails?: { itemCount?: number } }>({ ask }, '/playlists', 'items', limit, { query: { part: 'snippet,status,contentDetails', ...(channelId === undefined ? { mine: true } : { channelId }) }, page: AT_ONCE })
    return { found: all.map(({ id, snippet, status, contentDetails }) => {
      if (!isText(id) || !isText(snippet?.title)) throw half()
      return { playlist: id, title: snippet.title, ...(isText(snippet.description) && { about: snippet.description }), ...(WHO[status?.privacyStatus ?? ''] !== undefined && { who: WHO[status!.privacyStatus!]! }), ...whole('videos', contentDetails?.itemCount), link: linkOfPlaylist(id) }
    }), more }
  },
  async numbers({ input, ask, limit, now, note }) {
    const [startDate, endDate] = [String(input.from), isText(input.to) ? input.to : now().toISOString().slice(0, 10)]
    if (startDate > endDate) throw new BadInput('The first day lies after the last one.')
    const { by } = input
    const ids = [...new Set(((input.videos ?? []) as Json[]).map(videoIn))]
    const most = by === 'video' ? Math.min(limit, MOST_ROWS) : limit
    const answer = await got({ ask }, '/reports', { at: 'numbers', query: {
      ids: 'channel==MINE', startDate, endDate, metrics: METRICS.map(([, name]) => name).join(','), filters: ids.length > 0 ? `video==${ids.join(',')}` : undefined,
      ...(by === 'day' && { dimensions: 'day', sort: 'day' }), ...(by === 'video' && { dimensions: 'video', sort: '-views', maxResults: most }),
    } })
    if (!isObject(answer) || !Array.isArray(answer.columnHeaders)) throw half()
    const names = (answer.columnHeaders as Array<{ name?: string }>).map(({ name }) => inAnswer(name, 'the name of a column'))
    const rows = ((answer.rows ?? []) as Json[][]).map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]!])))
    if (rows.length === 0) note('YouTube has no numbers for this time. It counts the last two or three days later.')
    const titles = by === 'video' ? new Map((await videosOf({ ask }, rows.map(({ video }) => String(video)), 'snippet')).map(({ id, snippet }) => [id, snippet.title])) : null
    return { found: rows.slice(0, most).map((row) => ({
      ...(isText(row.day) && { day: row.day }), ...(isText(row.video) && { video: row.video, ...(titles?.has(row.video) && { title: titles.get(row.video)! }) }),
      ...Object.fromEntries(METRICS.flatMap(([field, name]) => (typeof row[name] === 'number' ? [[field, field === 'averagePercent' ? String(row[name]) : row[name]]] : []))),
    })), more: rows.length > most || (by === 'video' && rows.length === MOST_ROWS && ids.length === 0) }
  },
}
const oneLine = (text: string): string => text.normalize('NFC').replace(/\s+/g, ' ').trim()

export const SHOW: AppShows[string] = {
  'video-to-come': (parts) => videoToCome(parts, only(parts.input, FACTS), null),
  'video-as-before': (parts) => videoToCome(parts, parts.input.before as JsonObject, parts.input.now as JsonObject),
  async 'picture-to-come'(parts) {
    const { input, file, ask } = parts
    pictureOf(file, input.picture)
    const [own, video] = [await channelOf({ ask }, null), await ownVideo(parts, input.video, 'its picture cannot be changed')]
    return {
      as: asOf(own), parts: [{ title: video.snippet.title, files: [String(input.picture)], raw: { video: video.id } }],
      facts: [{ kind: 'stands_in', value: linkOf(video.id) }, { kind: 'seen_by', value: CAN_SEE[WHO[video.status?.privacyStatus ?? ''] ?? 'everybody']! }],
    }
  },
  // a try that was begun may have deleted it already, and then there is nothing to be shown
  async 'video-that-goes'(parts) {
    const { input, ask, known } = parts
    const own = await channelOf({ ask }, null)
    if (known) return { as: asOf(own), parts: [{ raw: { video: videoIn(input.video) } }] }
    const { id, snippet, statistics = {} } = await ownVideo(parts, input.video, 'it cannot be deleted', 'snippet,statistics')
    const goes = [[numberOf(statistics.viewCount), 'views'], [numberOf(statistics.commentCount), 'comments']].filter(([count]) => Number(count) > 0).map(([count, what]) => `${count} ${what}`)
    return { as: asOf(own), parts: [{ title: snippet.title, ...(goes.length > 0 && { text: `With it go ${goes.join(' and ')}.` }), raw: { video: id } }], facts: [{ kind: 'stands_in', value: linkOf(id) }] }
  },
  async 'answer-to-come'(parts) {
    const text = String(parts.input.text)
    if ([...text].length > 10_000) throw new BadInput('The text has more than 10,000 signs.')
    const shown = await commentShown(parts, (comment) => {
      if (comment.snippet.moderationStatus !== undefined && comment.snippet.moderationStatus !== 'published') throw new BadInput('Nobody sees this comment yet, so it cannot be answered. "Let everybody see a comment" comes first.')
      return { text, raw: { parent: firstOf(comment.id) } }
    })
    return { ...shown, facts: [...shown.facts!, { kind: 'seen_by', value: SEEN_BY.everybody }] }
  },
  async 'comment-that-goes'(parts) {
    const { input, ask, known } = parts
    if (known) return { as: asOf(await channelOf({ ask }, null)), parts: [{ raw: { comment: commentIn(input.comment) } }] }
    return commentShown(parts, (comment, own) => {
      if (!isOwn(comment, own.id)) throw new BadInput('Somebody else has written this comment, so it cannot be deleted. "Hide a comment" takes it out of sight.')
      return { text: comment.snippet.textDisplay!, raw: { comment: comment.id } }
    })
  },
  'comment-to-hide': toDecide(SEEN_BY.nobody_any_more),
  'comment-to-show': toDecide(SEEN_BY.everybody),
}
