/**
 * YouTube of the made-up Google (APP-2, #2147): channels, videos, playlists, captions, comments, and the numbers of YouTube Analytics.
 *
 * YouTube counts what a program costs in units, and has a count of its own for searches and for videos that are brought. It shows a private video to
 * nobody else and says "not found" of it. A part of a video that is changed loses everything that the request leaves out. This copy does the same.
 * Sources: `YOUTUBE_FOLLOWS`. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHash } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, textIn, type Answer, type Input, type Refusal } from '../core.ts'
import type { Account } from './accounts.ts'
import { GoogleError, invalid, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { scopesOf } from './scopes.ts'

export const YOUTUBE_HOST = 'youtube.googleapis.com'
export const YOUTUBE_NUMBERS_HOST = 'youtubeanalytics.googleapis.com'
const DOCS = 'https://developers.google.com/youtube'
const [SECOND, HOUR, DAY] = [1_000, 3_600_000, 86_400_000]
const MB = 1024 * 1024

const signs = (of: string, length: number): string => createHash('sha512').update(of).digest('base64url').slice(0, length)
const numberFrom = (of: string, most: number): number => createHash('sha256').update(of).digest().readUInt32BE(0) % most

interface Channel { key: string; id: string; handle: string; name: string; about: string; country?: string; followers: number | null; since: string; isClosed?: boolean }
const CHANNELS: readonly Channel[] = [
  { key: 'fabrikam', handle: '@fabrikam', name: 'Fabrikam', about: 'Lamps and tables that are repaired and not thrown away.', country: 'DE', followers: 12_400, since: '2015-03-02T09:00:00Z' },
  { key: 'globex', handle: '@globex-test', name: 'Globex', about: 'Something else.', country: 'US', followers: 310, since: '2016-01-01T10:00:00Z' },
  { key: 'northwind', handle: '@northwindlamps', name: 'Northwind Lamps', about: 'Lamps & more <3', followers: 98_700, since: '2012-05-04T08:00:00Z' },
  // tells nobody how many people follow it
  { key: 'kim', handle: '@kimkunde', name: 'Kim Kunde', about: '', followers: null, since: '2018-02-03T10:00:00Z' },
  { key: 'una', handle: '@unaoneill', name: "Una O'Neill", about: '', followers: 4, since: '2014-02-03T10:00:00Z' },
  { key: 'gone', handle: '@closed-one', name: 'Closed One', about: '', followers: 0, since: '2019-02-03T10:00:00Z', isClosed: true },
].map((one) => ({ ...one, id: `UC${signs(`youtube/channel/${one.key}`, 22)}` }))
/** Two people of the company look after its channel, and one of Globex after the other. The others have no channel. */
const OF_PERSON: Readonly<Record<string, string>> = { olivia: 'fabrikam', mia: 'fabrikam', adam: 'fabrikam', grace: 'globex', gus: 'globex', otto: 'northwind' }
const channelNamed = (key: string): Channel => CHANNELS.find((one) => one.key === key)!
export const youtubeChannel = (key: string): string => channelNamed(key).id
const uploadsOf = ({ id }: Channel): string => `UU${id.slice(2)}`

type Privacy = 'public' | 'unlisted' | 'private'
interface Video {
  id: string; by: string; made: number; title: string; description: string; tags: string[]; category: string; language?: string; privacy: Privacy; publishAt?: string; publicAt: number | null
  seconds: number; forChildren: boolean | null; isSynthetic: boolean; license: string; isEmbeddable: boolean; showsNumbers: boolean; allowsComments: boolean
  readyAt: number; fault: string | null; hasThumbnail: boolean; bytes: number; seen: number; likes: number; isGone: boolean
}
interface Line { from: number; to: number; text: string }
interface Caption { id: string; video: string; language: string; name: string; kind: 'standard' | 'ASR'; isDraft: boolean; made: number; lines: Line[] | null }
interface Comment { id: string; parent: string | null; video: string; by: string; text: string; made: number; likes: number; state: 'published' | 'heldForReview' | 'rejected'; isGone: boolean }
interface Playlist { id: string; by: string; title: string; description: string; privacy: Privacy; made: number; videos: string[] }

/** https://developers.google.com/youtube/v3/determine_quota_cost */
const COSTS: Readonly<Record<string, number>> = {
  'GET /youtube/v3/captions': 50, 'GET /youtube/v3/captions/{id}': 200, 'POST /youtube/v3/captions': 400, 'DELETE /youtube/v3/captions': 50, 'POST /youtube/v3/comments': 50, 'POST /youtube/v3/comments/setModerationStatus': 50,
  'DELETE /youtube/v3/comments': 50, 'PUT /youtube/v3/videos': 50, 'DELETE /youtube/v3/videos': 50, 'POST /youtube/v3/thumbnails/set': 50,
}
const COUNTS = { units: 10_000, searches: 100, uploads: 100 } as const
type Count = keyof typeof COUNTS
/** "Daily quotas reset at midnight Pacific Time" */
const pacific = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', dateStyle: 'short' })

const CATEGORIES = ['1', '2', '10', '15', '17', '19', '20', '22', '23', '24', '25', '26', '27', '28', '29']
const no = (status: number, reason: string, message: string, more: GoogleError['more'] = {}) => new GoogleError(status, reason, message, { domain: 'youtube.video', ...more })
const forbidden = (message: string) => no(403, 'forbidden', message, { domain: 'youtube.common' })
const noVideo = (id: string) => no(404, 'videoNotFound', `The video identified by the <code>videoId</code> parameter could not be found: ${id.slice(0, 40)}`)
const ok = (body: unknown, status = 200): Answer => ({ status, body })
const GONE: Answer = { status: 204 }
const timeOf = (at: number): string => new Date(at).toISOString().replace('.000Z', 'Z')
const lengthOf = (seconds: number): string => {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
  return `PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}${s || (!h && !m) ? `${s}S` : ''}`
}
/** A search gives texts as HTML, and a video gives them as they are. */
const asHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const clock = (seconds: number, between: string): string => {
  const ms = Math.round(seconds * 1000)
  const two = (value: number, length = 2) => String(value).padStart(length, '0')
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${between}${two(ms % 1000, 3)}`
}
const secondsIn = (text: string): number => text.replace(',', '.').split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
/** The lines of a file in WebVTT or SubRip. Null: nobody can read it. */
function linesIn(text: string): Line[] | null {
  const found = [...text.replaceAll('\r', '').matchAll(/(?:^|\n)((?:\d+:)?\d\d:\d\d[.,]\d{3}) --> ((?:\d+:)?\d\d:\d\d[.,]\d{3})[^\n]*\n((?:[^\n]+(?:\n|$))+)/g)]
  return found.length === 0 ? null : found.map(([, from, to, words]) => ({ from: secondsIn(from!), to: secondsIn(to!), text: words!.trimEnd() }))
}
function captionsAs(lines: readonly Line[], format: string, isHeard = false): string {
  // Not documented: what a machine has heard comes so in practice, word for word on the way and each line once more above the next one
  if (format === 'vtt' && isHeard) return `WEBVTT\nKind: captions\nLanguage: en\n\n${lines.map(({ from, to, text }, index) => {
    const [first, ...words] = text.split(' ')
    const above = lines[index - 1]?.text ?? ' '
    return `${clock(from, '.')} --> ${clock(to, '.')} align:start position:0%\n${above}\n${first}${words.map((word) => `<${clock(from + 0.2, '.')}><c> ${word}</c>`).join('')}\n\n${clock(to, '.')} --> ${clock(to + 0.01, '.')} align:start position:0%\n${text}\n \n`
  }).join('\n')}`
  if (format === 'vtt') return `WEBVTT\nKind: captions\nLanguage: en\n\n${lines.map(({ from, to, text }) => `${clock(from, '.')} --> ${clock(to, '.')}\n${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}\n`).join('\n')}`
  if (format === 'srt') return lines.map(({ from, to, text }, index) => `${index + 1}\n${clock(from, ',')} --> ${clock(to, ',')}\n${text}\n`).join('\n')
  return lines.map(({ from, to, text }) => `${clock(from, '.').slice(1)},${clock(to, '.').slice(1)}\n${text}\n`).join('\n')
}

export function createYouTube(base: Base): Api {
  const { around } = base
  const now = () => around.now().getTime()
  let [videos, captions, comments, playlists]: [Video[], Caption[], Comment[], Playlist[]] = [[], [], [], []]
  let [count, worksFor, behind]: [number, number, number] = [0, 0, 0]
  let used = new Map<string, number>()
  let left: Partial<Record<Count, number>> = {}
  let closed = new Set<string>()

  const nextId = (what: string, length: number): string => signs(`youtube/${what}/${++count}`, length).replace(/^[-_]/, 'x')
  function add(by: string, title: string, made: number, more: Partial<Video> = {}): Video {
    const id = nextId('video', 11)
    const video: Video = {
      id, by, made, title, description: '', tags: [], category: '22', privacy: 'public', publicAt: made, seconds: 60, forChildren: false, isSynthetic: false, license: 'youtube', isEmbeddable: true, showsNumbers: true, allowsComments: true,
      readyAt: made, fault: null, hasThumbnail: false, bytes: 1_000_000, seen: 100 + numberFrom(id, 5_000), likes: numberFrom(`${id}/likes`, 90), isGone: false, ...more,
    }
    videos.push(video)
    return video
  }
  function say(by: string, video: Video, text: string, made: number, more: Partial<Comment> = {}): Comment {
    const own = nextId('comment', 22)
    const comment: Comment = { id: more.parent ? `${more.parent}.${own}` : `Ugx${own}`, parent: null, video: video.id, by, text, made, likes: 0, state: 'published', isGone: false, ...more }
    comments.push(comment)
    return comment
  }
  const captionsFor = (video: Video, lines: Line[], more: Partial<Caption> = {}): Caption => {
    const caption: Caption = { id: nextId('caption', 34), video: video.id, language: 'en', name: '', kind: 'standard', isDraft: false, made: video.made, lines, ...more }
    captions.push(caption)
    return caption
  }

  function begin(): void {
    ;[videos, captions, comments, playlists] = [[], [], [], []]
    ;[count, worksFor, behind, used, left, closed] = [0, 0, 0, new Map(), {}, new Set()]
    const start = now()
    const repair = add('fabrikam', 'How to repair the lamp Luna', start - 40 * DAY, {
      description: 'You need a screwdriver & ten minutes.\nParts: https://fabrikam.test/luna/parts', tags: ['lamp', 'repair', 'Luna'], category: '26', language: 'en', seconds: 262, seen: 18_300, likes: 412,
    })
    const evening = add('fabrikam', "Luna in the evening: what's new?", start - 6 * DAY, { tags: ['lamp'], seconds: 48, seen: 2_140, likes: 37 })
    add('fabrikam', 'For our dealers', start - 5 * DAY, { privacy: 'unlisted', publicAt: null, seconds: 610 })
    add('fabrikam', 'The new lamp Sol', start - 2 * DAY, { privacy: 'private', publicAt: null, description: 'Not before the fair!', seconds: 95, seen: 0, likes: 0 })
    add('fabrikam', 'No comments here', start - 90 * DAY, { allowsComments: false })
    const kims = add('kim', 'My Luna after ten years', start - 20 * DAY, { description: 'It still works.', seconds: 754, seen: 930, likes: 61 })
    add('northwind', 'Lamps for every room', start - 12 * DAY, { seconds: 7_260, seen: 55_000, likes: 1_800 })
    add('northwind', 'Not yet shown', start - DAY, { privacy: 'private', publicAt: null })
    add('globex', 'Globex, inside', start - 3 * DAY, { privacy: 'private', publicAt: null })
    captionsFor(repair, [{ from: 0, to: 3.2, text: 'Hello from Fabrikam.' }, { from: 3.2, to: 7.5, text: 'First take the plug out,\nand wait a minute & a half.' }, { from: 61, to: 66.25, text: 'Now turn the ring <to the left>.' }])
    captionsFor(repair, [{ from: 0, to: 3.2, text: 'Hallo von Fabrikam.' }, { from: 3.2, to: 7.5, text: 'Zuerst den Stecker ziehen.' }], { language: 'de', name: 'Deutsch' })
    captionsFor(evening, [{ from: 0.5, to: 4, text: 'good evening this is luna' }, { from: 4, to: 7.2, text: 'and here is what is new' }], { kind: 'ASR' })
    captionsFor(kims, [{ from: 0, to: 2, text: 'Hi, Kim here.' }])
    const question = say('kim', repair, 'Does it also fit the old Luna?', start - 3 * DAY, { likes: 4 })
    say('fabrikam', repair, 'Yes, from 2015 on.', start - 3 * DAY + 2 * HOUR, { parent: question.id })
    say('una', repair, 'Thank you! It works again <3 & my kids are happy', start - 2 * DAY, { likes: 9 })
    say('una', evening, 'You are all idiots, and your lamp is rubbish.', start - 30 * HOUR)
    say('kim', evening, 'Cheap lamps at http://bad.test', start - 26 * HOUR, { state: 'heldForReview' })
    playlists.push(
      { id: `PL${nextId('playlist', 32)}`, by: 'fabrikam', title: 'Repair it yourself', description: 'All our guides', privacy: 'public', made: start - 40 * DAY, videos: [repair.id, kims.id] },
      { id: `PL${nextId('playlist', 32)}`, by: 'fabrikam', title: 'For the fair', description: '', privacy: 'private', made: start - 4 * DAY, videos: [] },
    )
  }

  // ── Who asks, and what they see ───────────────────────────────────────

  const ownOf = (c: GoogleCall): Channel | null => {
    const key = OF_PERSON[c.person?.key ?? '']
    return key === undefined ? null : channelNamed(key)
  }
  const notSuspended = (own: Channel | null): Channel | null => {
    if (own && closed.has(own.key)) throw no(403, 'authenticatedUserAccountSuspended', 'The YouTube account of the authenticated user is suspended.', { domain: 'youtube.common' })
    return own
  }
  const mustOwn = (c: GoogleCall): Channel => {
    const own = notSuspended(ownOf(c))
    if (!own) throw no(401, 'youtubeSignupRequired', 'Unauthorized', { domain: 'youtube.header' })
    return own
  }
  const isPublic = (video: Video): boolean => {
    if (video.privacy === 'private' && video.publishAt !== undefined && Date.parse(video.publishAt) <= now()) Object.assign(video, { privacy: 'public', publicAt: Date.parse(video.publishAt), publishAt: undefined })
    return video.privacy === 'public'
  }
  const isReady = (video: Video): boolean => video.readyAt <= now()
  /** Whoever knows the number of an unlisted video sees it. */
  const seenBy = (c: GoogleCall, id: string): Video | undefined => {
    const video = videos.find((one) => one.id === id && !one.isGone)
    return video && (isPublic(video) || video.privacy === 'unlisted' || video.by === ownOf(c)?.key) ? video : undefined
  }
  const videoIn = (c: GoogleCall, id: string | null): Video => {
    const video = id ? seenBy(c, id) : undefined
    if (!video) throw noVideo(id ?? '')
    return video
  }
  const listIn = (c: GoogleCall, name: string, most = 50): string[] => {
    const all = (c.query.get(name) ?? '').split(',').map((one) => one.trim()).filter(Boolean)
    if (all.length > most) throw invalid(`The parameter ${name} takes at most ${most} values.`)
    return all
  }
  function partsIn(c: GoogleCall, known: readonly string[], ofOwner: readonly string[] = []): string[] {
    const parts = c.query.getAll('part').flatMap((one) => one.split(',')).map((one) => one.trim()).filter(Boolean)
    if (parts.length === 0) throw no(400, 'missingRequiredParameter', 'No filter selected. Required parameter: part', { domain: 'youtube.parameter', location: 'part', locationType: 'parameter' })
    const odd = parts.find((one) => ![...known, ...ofOwner].includes(one))
    if (odd !== undefined) throw no(400, 'unknownPart', `'${odd.slice(0, 40)}'`, { domain: 'youtube.part', location: 'part', locationType: 'parameter' })
    return parts
  }
  const one = (c: GoogleCall, names: readonly string[]): string => {
    const given = names.filter((name) => c.query.has(name))
    if (given.length !== 1) throw given.length === 0
      ? no(400, 'missingRequiredParameter', `No filter selected. Expected one of: ${names.join(', ')}`, { domain: 'youtube.parameter' })
      : no(400, 'incompatibleParameters', `Incompatible parameters specified in the request: ${given.join(', ')}`, { domain: 'youtube.parameter' })
    return given[0]!
  }
  const page = <T>(c: GoogleCall, all: readonly T[], usual: number, most: number, shown: (item: T) => unknown, kind: string) => {
    if (Number(c.query.get('maxResults') ?? 1) > most) throw invalid(`Invalid value '${c.query.get('maxResults')}'. Values must be within the range: [0, ${most}]`)
    const { items, next } = base.page(c, all, { usual, most })
    return ok({ kind, etag: signs(JSON.stringify(items), 20), ...next, pageInfo: { totalResults: all.length, resultsPerPage: items.length }, items: items.map(shown) })
  }
  const only = (shown: Record<string, unknown>, parts: readonly string[]) => Object.fromEntries(Object.entries(shown).filter(([name]) => ['kind', 'etag', 'id'].includes(name) || parts.includes(name)))

  // ── Videos ─────────────────────────────────────────

  const picturesOf = (video: Video) => Object.fromEntries((['default', 'medium', 'high'] as const).map((size) => [size, { url: `https://i.ytimg.com/vi/${video.id}/${size === 'default' ? 'default' : size === 'medium' ? 'mqdefault' : 'hqdefault'}.jpg`, width: 120, height: 90 }]))
  const talkOf = (video: Video) => comments.filter((each) => each.video === video.id && !each.isGone && each.state === 'published')
  function videoShown(video: Video, parts: readonly string[], isOwner: boolean): Record<string, unknown> {
    const channel = channelNamed(video.by)
    const state = !isReady(video) ? 'uploaded' : video.fault ? 'failed' : 'processed'
    return only({
      kind: 'youtube#video', etag: signs(JSON.stringify(video), 20), id: video.id,
      snippet: { publishedAt: timeOf(video.publicAt ?? video.made), channelId: channel.id, title: video.title, description: video.description, thumbnails: picturesOf(video), channelTitle: channel.name, ...(video.tags.length > 0 && { tags: video.tags }), categoryId: video.category, liveBroadcastContent: 'none', localized: { title: video.title, description: video.description }, ...(video.language && { defaultLanguage: video.language, defaultAudioLanguage: video.language }) },
      contentDetails: { duration: state === 'processed' ? lengthOf(video.seconds) : 'P0D', dimension: '2d', definition: 'hd', caption: String(captions.some((each) => each.video === video.id && each.kind === 'standard' && !each.isDraft)), licensedContent: false, contentRating: {}, projection: 'rectangular', ...(isOwner && { hasCustomThumbnail: video.hasThumbnail }) },
      status: { uploadStatus: state, ...(state === 'failed' && { failureReason: video.fault }), privacyStatus: isPublic(video) ? 'public' : video.privacy, ...(video.publishAt && { publishAt: video.publishAt }), license: video.license, embeddable: video.isEmbeddable, publicStatsViewable: video.showsNumbers, madeForKids: video.forChildren ?? false, ...(isOwner && video.forChildren !== null && { selfDeclaredMadeForKids: video.forChildren }), ...(isOwner && { containsSyntheticMedia: video.isSynthetic }) },
      statistics: { viewCount: String(video.seen), likeCount: String(video.likes), favoriteCount: '0', ...(video.allowsComments && { commentCount: String(talkOf(video).length) }) },
      processingDetails: { processingStatus: !isReady(video) ? 'processing' : video.fault ? 'failed' : 'succeeded', fileDetailsAvailability: 'available', processingIssuesAvailability: 'available', tagSuggestionsAvailability: 'inProgress', editorSuggestionsAvailability: 'inProgress', thumbnailsAvailability: 'available' },
    }, parts)
  }
  const text = (value: unknown, name: string, most: number, wrong: string): string => {
    if (typeof value !== 'string' || [...value].length > most || /[<>]/.test(value)) throw no(400, wrong, `The request metadata specifies an invalid or empty ${name}.`, { location: `body.snippet.${name}`, locationType: 'other' })
    return value
  }
  /** What a request says about a video. What it leaves out of a part is empty afterwards. */
  function aboutIn(body: Record<string, unknown>, parts: readonly string[], before: Video | null): Partial<Video> {
    const odd = Object.keys(body).find((name) => !['id', 'kind', 'etag', 'snippet', 'status'].includes(name) || (['snippet', 'status'].includes(name) && !parts.includes(name)))
    if (odd !== undefined) throw no(400, 'unexpectedPart', `The request body names the part ${odd.slice(0, 40)}, which "part" does not.`, { domain: 'youtube.part' })
    const made: Partial<Video> = {}
    if (parts.includes('snippet')) {
      const { title, description = '', tags = [], categoryId, defaultLanguage, defaultAudioLanguage: _, ...rest } = isRecord(body.snippet) ? body.snippet : {}
      const strange = Object.keys(rest).find((name) => !['channelId', 'channelTitle', 'publishedAt', 'thumbnails', 'liveBroadcastContent', 'localized'].includes(name))
      if (strange !== undefined) throw invalid(`Invalid JSON payload received. Unknown name "${strange.slice(0, 40)}" at 'video.snippet': Cannot find field.`)
      if (before !== null || title !== undefined) made.title = text(title, 'title', 100, 'invalidTitle')
      if (made.title?.trim() === '') throw no(400, 'invalidTitle', 'The request metadata specifies an invalid or empty video title.')
      made.description = text(description, 'description', 5_000, 'invalidDescription')
      if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string' || /[<>]/.test(tag)) || tags.reduce((sum: number, tag: string) => sum + tag.length + (tag.includes(' ') ? 2 : 0), Math.max(0, tags.length - 1)) > 500) throw no(400, 'invalidTags', 'The request metadata specifies invalid video keywords.')
      made.tags = tags as string[]
      if ((before !== null && categoryId === undefined) || (categoryId !== undefined && !CATEGORIES.includes(String(categoryId)))) throw no(400, 'invalidCategoryId', 'The snippet.categoryId property specifies an invalid category ID.')
      made.category = String(categoryId ?? '22')
      if (defaultLanguage !== undefined) made.language = String(defaultLanguage)
    }
    if (parts.includes('status')) {
      const { privacyStatus, publishAt, license = 'youtube', embeddable, publicStatsViewable, selfDeclaredMadeForKids, containsSyntheticMedia, ...rest } = isRecord(body.status) ? body.status : {}
      const strange = Object.keys(rest).find((name) => !['uploadStatus', 'madeForKids', 'failureReason', 'rejectionReason'].includes(name))
      if (strange !== undefined) throw invalid(`Invalid JSON payload received. Unknown name "${strange.slice(0, 40)}" at 'video.status': Cannot find field.`)
      const privacy = (privacyStatus ?? before?.privacy ?? 'public') as Privacy
      if (!['public', 'unlisted', 'private'].includes(privacy)) throw no(400, 'invalidVideoMetadata', 'The request metadata is invalid.')
      // "only if the video's privacy status is private and the video has never been published"
      if (publishAt !== undefined && before?.publicAt != null) throw no(400, 'invalidPublishAt', 'The request metadata specifies an invalid scheduled publishing time.')
      if (publishAt !== undefined && (privacy !== 'private' || Number.isNaN(Date.parse(String(publishAt))))) throw no(400, 'invalidPublishAt', 'The request metadata specifies an invalid scheduled publishing time.')
      // a time that is over publishes at once, as the page of the resource says
      Object.assign(made, { privacy, publishAt: publishAt === undefined ? undefined : timeOf(Date.parse(String(publishAt))), license, isEmbeddable: embeddable ?? before === null, showsNumbers: publicStatsViewable ?? before === null })
      if (typeof selfDeclaredMadeForKids === 'boolean') made.forChildren = selfDeclaredMadeForKids
      if (typeof containsSyntheticMedia === 'boolean') made.isSynthetic = containsSyntheticMedia
    }
    return made
  }
  const ownVideo = (c: GoogleCall, id: unknown, words: string): Video => {
    const own = mustOwn(c)
    const video = videos.find((each) => each.id === id && !each.isGone)
    if (!video || (video.by !== own.key && !seenBy(c, video.id))) throw noVideo(String(id))
    if (video.by !== own.key) throw forbidden(words)
    return video
  }

  // ── Comments ─────────────────────────────────────────

  function commentShown(comment: Comment, c: GoogleCall): Record<string, unknown> {
    const by = channelNamed(comment.by)
    const isOwn = ownOf(c)?.key === comment.by
    const words = c.query.get('textFormat') === 'plainText' || c.call.method !== 'GET' ? comment.text : asHtml(comment.text).replaceAll('\n', '<br>')
    return {
      kind: 'youtube#comment', etag: signs(JSON.stringify(comment), 20), id: comment.id,
      snippet: {
        channelId: channelNamed(videos.find((each) => each.id === comment.video)!.by).id, videoId: comment.video, textDisplay: words,
        // Not documented any more for whom: before, only whoever has written the comment got it
        ...(isOwn && { textOriginal: comment.text }), ...(comment.parent && { parentId: comment.parent }), authorDisplayName: by.handle, authorProfileImageUrl: `https://yt3.ggpht.com/${signs(by.key, 20)}`, authorChannelUrl: `http://www.youtube.com/${by.handle}`, authorChannelId: { value: by.id },
        canRate: true, viewerRating: 'none', likeCount: comment.likes, ...(comment.state !== 'published' && { moderationStatus: comment.state }), publishedAt: timeOf(comment.made), updatedAt: timeOf(comment.made),
      },
    }
  }
  const isListed = (comment: Comment): boolean => !comment.isGone && (behind === 0 || comment.made + behind * SECOND <= now())
  const answersTo = (comment: Comment, state = 'published') => comments.filter((each) => each.parent === comment.id && isListed(each) && each.state === state).toSorted((a, b) => a.made - b.made)
  const threadShown = (comment: Comment, c: GoogleCall, parts: readonly string[]) => {
    const answers = answersTo(comment)
    const video = videos.find((each) => each.id === comment.video)!
    return only({
      kind: 'youtube#commentThread', etag: signs(comment.id, 20), id: comment.id,
      snippet: { channelId: channelNamed(video.by).id, videoId: comment.video, topLevelComment: commentShown(comment, c), canReply: ownOf(c) !== null, totalReplyCount: answers.length, isPublic: true },
      // "a subset of the comment's replies": the newest ones first
      ...(answers.length > 0 && { replies: { comments: answers.toReversed().slice(0, 5).map((each) => commentShown(each, c)) } }),
    }, parts)
  }
  const mayModerate = (c: GoogleCall, comment: Comment): boolean => videos.find((each) => each.id === comment.video)?.by === ownOf(c)?.key

  // ── The interface ────────────────────────────────────────

  const READ = scopesOf('youtube', 'youtube.force-ssl', 'youtube.readonly', 'youtubepartner')
  const CHANGE = scopesOf('youtube', 'youtube.force-ssl', 'youtubepartner')
  const BRING = scopesOf('youtube', 'youtube.force-ssl', 'youtube.upload', 'youtubepartner')
  const CAPTIONS = scopesOf('youtube.force-ssl', 'youtubepartner')
  const TALK = scopesOf('youtube.force-ssl')
  const VIDEO_PARTS = ['contentDetails', 'id', 'liveStreamingDetails', 'localizations', 'paidProductPlacementDetails', 'player', 'recordingDetails', 'snippet', 'statistics', 'status', 'topicDetails', 'brandPartner']
  const COMMENT_STATES = ['published', 'heldForReview', 'likelySpam', 'rejected']

  const routes: Route[] = [
    {
      on: 'GET /youtube/v3/channels', scopes: READ, query: ['part', 'mine', 'id', 'forHandle', 'forUsername', 'maxResults', 'pageToken', 'hl'],
      run(c) {
        const parts = partsIn(c, ['snippet', 'contentDetails', 'statistics', 'status', 'brandingSettings', 'topicDetails', 'localizations', 'id'])
        const filter = one(c, ['mine', 'id', 'forHandle', 'forUsername'])
        if (filter === 'mine' && c.query.get('mine') !== 'true') throw no(400, 'invalidMine', "The request's use of the <code>mine</code> parameter is not supported.", { domain: 'youtube.common' })
        const handle = `@${(c.query.get('forHandle') ?? '').replace(/^@/, '')}`.toLowerCase()
        const found = (filter === 'mine' ? [notSuspended(ownOf(c))] : CHANNELS.filter((each) => !each.isClosed && !closed.has(each.key) && (filter === 'id' ? listIn(c, 'id').includes(each.id) : filter === 'forHandle' ? each.handle.toLowerCase() === handle : each.key === c.query.get('forUsername')?.toLowerCase()))).filter((each) => each !== null)
        const shown = (each: Channel) => only({
          kind: 'youtube#channel', etag: signs(each.id, 20), id: each.id,
          snippet: { title: each.name, description: each.about, customUrl: each.handle, publishedAt: each.since, thumbnails: { default: { url: `https://yt3.ggpht.com/${signs(each.key, 20)}` } }, localized: { title: each.name, description: each.about }, ...(each.country && { country: each.country }) },
          contentDetails: { relatedPlaylists: { likes: '', uploads: uploadsOf(each) } },
          statistics: { viewCount: String(videos.filter((v) => v.by === each.key).reduce((sum, v) => sum + v.seen, 0)), ...(each.followers === null ? {} : { subscriberCount: String(each.followers) }), hiddenSubscriberCount: each.followers === null, videoCount: String(videos.filter((v) => v.by === each.key && !v.isGone && isPublic(v)).length) },
          status: { privacyStatus: 'public', isLinked: true, longUploadsStatus: 'allowed', madeForKids: false },
        }, parts)
        // Not documented, and so since the beginning: without a channel there is no list at all
        return found.length === 0 ? ok({ kind: 'youtube#channelListResponse', etag: 'none', pageInfo: { totalResults: 0, resultsPerPage: 5 } }) : page(c, found, 5, 50, shown, 'youtube#channelListResponse')
      },
    },
    {
      on: 'GET /youtube/v3/videos', scopes: READ, query: ['part', 'id', 'chart', 'myRating', 'maxResults', 'pageToken', 'regionCode', 'videoCategoryId', 'hl'],
      run(c) {
        const parts = partsIn(c, VIDEO_PARTS, ['fileDetails', 'processingDetails', 'suggestions'])
        one(c, ['id'])
        const own = ownOf(c)?.key
        const found = listIn(c, 'id').map((id) => seenBy(c, id)).filter((each) => each !== undefined)
        if (parts.some((each) => ['fileDetails', 'processingDetails', 'suggestions'].includes(each)) && found.some(({ by }) => by !== own)) throw forbidden('The request is not properly authorized to access video file or processing information.')
        return page(c, [...new Set(found)], 50, 50, (video) => videoShown(video, parts, video.by === own), 'youtube#videoListResponse')
      },
    },
    {
      on: 'POST /youtube/v3/videos', scopes: BRING, query: ['part', 'notifySubscribers'], upload: 256 * 1024 * MB,
      run(c) {
        const parts = partsIn(c, VIDEO_PARTS)
        const own = mustOwn(c)
        if (!c.media || c.media.bytes.byteLength === 0) throw no(400, 'badRequest', "The request doesn't include valid video media content.")
        if (!/^(video\/|application\/octet-stream)/.test(c.media.type)) throw no(400, 'badRequest', `Media type '${c.media.type}' is not supported. Valid media types: [video/*, application/octet-stream]`)
        const about = aboutIn(c.body, parts.filter((each) => each in c.body), null)
        const privacy = about.privacy ?? 'public'
        const isVideo = Buffer.from(c.media.bytes.subarray(4, 8)).toString('latin1') === 'ftyp'
        const made = add(own.key, about.title ?? 'unknown', now(), { forChildren: null, ...about, privacy, publicAt: privacy === 'public' ? now() : null, seconds: 1 + Math.round(c.media.bytes.byteLength / 1_000_000), bytes: c.media.bytes.byteLength, readyAt: now() + worksFor * SECOND, fault: isVideo ? null : 'invalidFile', seen: 0, likes: 0 })
        return ok(videoShown(made, parts, true), c.query.get('uploadType') === 'resumable' ? 201 : 200)
      },
    },
    {
      on: 'PUT /youtube/v3/videos', scopes: CHANGE, query: ['part'],
      run(c) {
        const parts = partsIn(c, VIDEO_PARTS)
        const video = ownVideo(c, c.body.id, "Access forbidden. The request isn't properly authorized to update this video.")
        const before = isPublic(video)
        Object.assign(video, aboutIn(c.body, parts, video))
        if (isPublic(video) && !before) video.publicAt = now()
        return ok(videoShown(video, parts, true))
      },
    },
    {
      on: 'DELETE /youtube/v3/videos', scopes: CHANGE, query: ['id'],
      run(c) {
        ownVideo(c, c.query.get('id'), "The video that you are trying to delete can't be deleted. The request might not be properly authorized.").isGone = true
        return GONE
      },
    },
    {
      on: 'POST /youtube/v3/thumbnails/set', scopes: BRING, query: ['videoId'], upload: 50 * MB,
      run(c) {
        const video = ownVideo(c, c.query.get('videoId'), "The thumbnail can't be set for the specified video. The request might not be properly authorized.")
        if (!c.media) throw no(400, 'mediaBodyRequired', 'The request does not include the image content.', { domain: 'youtube.thumbnail' })
        const head = Buffer.from(c.media.bytes.subarray(0, 4)).toString('latin1')
        if (!head.startsWith('\x89PNG') && !head.startsWith('\xff\xd8\xff')) throw no(400, 'invalidImage', 'The provided image content is invalid.', { domain: 'youtube.thumbnail' })
        video.hasThumbnail = true
        return ok({ kind: 'youtube#thumbnailSetResponse', etag: signs(video.id, 20), items: [picturesOf(video)] })
      },
    },
    {
      on: 'GET /youtube/v3/search', scopes: READ,
      query: ['part', 'q', 'type', 'channelId', 'forMine', 'maxResults', 'order', 'pageToken', 'publishedAfter', 'publishedBefore', 'regionCode', 'relevanceLanguage', 'safeSearch', 'videoCaption', 'videoDuration', 'videoLicense', 'eventType'],
      run(c) {
        partsIn(c, ['id', 'snippet'])
        const at = (name: string): string | null => c.query.get(name)
        const forVideos = ['forMine', 'videoCaption', 'videoDuration', 'videoLicense', 'eventType'].filter((name) => at(name) !== null)
        if (forVideos.length > 0 && at('type') !== 'video') throw no(400, 'invalidSearchFilter', `With ${forVideos.join(', ')} the parameter type is video.`, { domain: 'youtube.search' })
        // its page said so for years, and today it says nothing about it
        if (at('forMine') === 'true' && ['videoDuration', 'videoLicense'].some((name) => at(name) !== null)) throw no(400, 'invalidSearchFilter', 'forMine goes with no filter on the length or the licence of a video.', { domain: 'youtube.search' })
        if (at('type') !== null && at('type')!.split(',').some((each) => !['video', 'channel', 'playlist'].includes(each))) throw invalid("Invalid value at 'type'.")
        for (const name of ['publishedAfter', 'publishedBefore']) if (at(name) !== null && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(at(name)!)) throw invalid(`Invalid value at '${name}': it is a time as in RFC 3339.`)
        if (at('publishedAfter') !== null && Date.parse(at('publishedAfter')!) > now()) throw no(400, 'badRequest', 'publishedAfter lies in the future.')
        const words = (at('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
        const own = at('forMine') === 'true' ? mustOwn(c).key : null
        const matches = (video: Video) => words.every((word) => (word.startsWith('-') ? !`${video.title} ${video.description}`.toLowerCase().includes(word.slice(1)) : `${video.title} ${video.description} ${video.tags.join(' ')} ${channelNamed(video.by).name}`.toLowerCase().includes(word)))
        const found = videos.filter((video) => !video.isGone && (own ? video.by === own : isPublic(video) && isReady(video)) && matches(video)
          && (at('channelId') === null || channelNamed(video.by).id === at('channelId')) && (at('publishedAfter') === null || (video.publicAt ?? video.made) >= Date.parse(at('publishedAfter')!)) && (at('publishedBefore') === null || (video.publicAt ?? video.made) < Date.parse(at('publishedBefore')!))
          && (at('videoCaption') !== 'closedCaption' || captions.some((each) => each.video === video.id && !each.isDraft)))
        const by: Record<string, (a: Video, b: Video) => number> = { date: (a, b) => b.made - a.made, viewCount: (a, b) => b.seen - a.seen, title: (a, b) => a.title.localeCompare(b.title), rating: (a, b) => b.likes - a.likes, relevance: (a, b) => b.seen - a.seen }
        const order = at('order') ?? 'relevance'
        if (!by[order]) throw invalid("Invalid value at 'order'.")
        return page(c, found.toSorted(by[order]).slice(0, 500), 5, 50, (video) => ({
          kind: 'youtube#searchResult', etag: signs(video.id, 20), id: { kind: 'youtube#video', videoId: video.id },
          snippet: { publishedAt: timeOf(video.publicAt ?? video.made), channelId: channelNamed(video.by).id, title: asHtml(video.title), description: asHtml(video.description.slice(0, 160)), thumbnails: picturesOf(video), channelTitle: asHtml(channelNamed(video.by).name), liveBroadcastContent: 'none', publishTime: timeOf(video.made) },
        }), 'youtube#searchListResponse')
      },
    },
    {
      on: 'GET /youtube/v3/playlists', scopes: READ, query: ['part', 'mine', 'channelId', 'id', 'maxResults', 'pageToken', 'hl'],
      run(c) {
        const parts = partsIn(c, ['snippet', 'status', 'contentDetails', 'id', 'player', 'localizations'])
        const filter = one(c, ['mine', 'channelId', 'id'])
        const own = filter === 'mine' ? mustOwn(c).key : ownOf(c)?.key
        if (filter === 'channelId' && !CHANNELS.some((each) => each.id === c.query.get('channelId'))) throw no(404, 'channelNotFound', 'Channel not found.', { domain: 'youtube.playlist' })
        const found = playlists.filter((each) => (filter === 'id' ? listIn(c, 'id').includes(each.id) : each.by === (filter === 'mine' ? own : CHANNELS.find(({ id }) => id === c.query.get('channelId'))!.key)) && (each.privacy === 'public' || each.by === own))
        return page(c, found, 5, 50, (each) => only({
          kind: 'youtube#playlist', etag: signs(each.id, 20), id: each.id, snippet: { publishedAt: timeOf(each.made), channelId: channelNamed(each.by).id, title: each.title, description: each.description, thumbnails: {}, channelTitle: channelNamed(each.by).name, localized: { title: each.title, description: each.description } },
          status: { privacyStatus: each.privacy }, contentDetails: { itemCount: each.videos.length },
        }, parts), 'youtube#playlistListResponse')
      },
    },
    {
      on: 'GET /youtube/v3/playlistItems', scopes: READ, query: ['part', 'playlistId', 'id', 'videoId', 'maxResults', 'pageToken'],
      run(c) {
        const parts = partsIn(c, ['snippet', 'status', 'contentDetails', 'id'])
        one(c, ['playlistId', 'id'])
        const id = c.query.get('playlistId')
        const [own, uploads, playlist] = [ownOf(c)?.key, CHANNELS.find((each) => uploadsOf(each) === id && !each.isClosed), playlists.find((each) => each.id === id)]
        if (!uploads && (!playlist || (playlist.privacy === 'private' && playlist.by !== own))) throw no(404, 'playlistNotFound', "The playlist identified with the request's <code>playlistId</code> parameter cannot be found.", { domain: 'youtube.playlistItem', location: 'playlistId', locationType: 'parameter' })
        const inIt = uploads ? videos.filter((each) => each.by === uploads.key && !each.isGone && (isPublic(each) || each.by === own)).toSorted((a, b) => b.made - a.made) : playlist!.videos.map((each) => videos.find((video) => video.id === each)!)
        return page(c, inIt.map((video, position) => ({ video, position })), 5, 50, ({ video, position }) => {
          const isShown = !video.isGone && seenBy(c, video.id) !== undefined
          const title = video.isGone ? 'Deleted video' : isShown ? video.title : 'Private video'
          return only({
            kind: 'youtube#playlistItem', etag: signs(`${id}/${video.id}`, 20), id: signs(`item/${id}/${video.id}`, 40),
            snippet: { publishedAt: timeOf(video.made), channelId: channelNamed(uploads?.key ?? playlist!.by).id, title, description: isShown ? video.description : `This video is ${video.isGone ? 'unavailable' : 'private'}.`, thumbnails: {}, playlistId: id, position, resourceId: { kind: 'youtube#video', videoId: video.id }, ...(isShown && { videoOwnerChannelTitle: channelNamed(video.by).name, videoOwnerChannelId: channelNamed(video.by).id }) },
            contentDetails: { videoId: video.id, ...(isShown && { videoPublishedAt: timeOf(video.publicAt ?? video.made) }) }, status: { privacyStatus: video.isGone ? 'privacyStatusUnspecified' : video.privacy },
          }, parts)
        }, 'youtube#playlistItemListResponse')
      },
    },
    {
      on: 'GET /youtube/v3/captions', scopes: CAPTIONS, query: ['part', 'videoId', 'id'],
      run(c) {
        const parts = partsIn(c, ['id', 'snippet'])
        const video = videoIn(c, c.query.get('videoId'))
        const isOwner = ownOf(c)?.key === video.by
        const found = captions.filter((each) => each.video === video.id && (isOwner || !each.isDraft))
        return ok({ kind: 'youtube#captionListResponse', etag: signs(video.id, 20), items: found.map((each) => captionShown(each, parts)) })
      },
    },
    {
      on: 'POST /youtube/v3/captions', scopes: CAPTIONS, query: ['part', 'sync'], upload: 100 * MB,
      run(c) {
        const parts = partsIn(c, ['id', 'snippet'])
        const { videoId, language, name = '', isDraft = false, ...rest } = isRecord(c.body.snippet) ? c.body.snippet : {}
        if (Object.keys(rest).length > 0 || typeof videoId !== 'string' || typeof language !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(language) || typeof name !== 'string') throw no(400, 'invalidMetadata', 'The request contains invalid metadata values, which prevent the track from being created.', { domain: 'youtube.caption' })
        if (Buffer.byteLength(name) > 150) throw no(400, 'nameTooLong', 'The snippet.name specified in the request is too long.', { domain: 'youtube.caption' })
        const video = ownVideo(c, videoId, 'The permissions associated with the request are not sufficient to upload the caption track.')
        if (!c.media || c.media.bytes.byteLength === 0) throw no(400, 'contentRequired', 'The request does not contain the caption track contents.', { domain: 'youtube.caption' })
        if (c.media.bytes.byteLength > 20 * MB) throw no(503, 'backendError', 'Backend Error', { domain: 'youtube.caption' })
        if (captions.some((each) => each.video === video.id && each.language === language && each.name === name)) throw no(409, 'captionExists', 'The specified video already has a caption track with the given <code>snippet.language</code> and <code>snippet.name</code>.', { domain: 'youtube.caption' })
        const made = captionsFor(video, [], { language, name, isDraft: isDraft === true, made: now(), lines: linesIn(Buffer.from(c.media.bytes).toString('utf8')) })
        return ok(captionShown(made, parts))
      },
    },
    {
      on: 'GET /youtube/v3/captions/{id}', scopes: CAPTIONS, query: ['tfmt', 'tlang'],
      run(c) {
        const caption = captions.find((each) => each.id === c.at.id)
        const video = caption && seenBy(c, caption.video)
        if (!caption || !video || caption.lines === null) throw no(404, 'captionNotFound', "The caption track could not be found. Check the value of the request's <code>id</code> parameter to ensure that it is correct.", { domain: 'youtube.caption' })
        if (video.by !== ownOf(c)?.key) throw no(403, 'forbidden', 'The permissions associated with the request are not sufficient to download the caption track. The request might not be properly authorized, or the video order might not have enabled third-party contributions for this caption.', { domain: 'youtube.caption' })
        const format = (c.query.get('tfmt') ?? 'sbv').toLowerCase()
        if (!['sbv', 'scc', 'srt', 'ttml', 'vtt'].includes(format)) throw no(400, 'couldNotConvert', "The caption track data couldn't be converted to the requested format.", { domain: 'youtube.caption' })
        return { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from(captionsAs(caption.lines, format, caption.kind === 'ASR')) }
      },
    },
    {
      on: 'GET /youtube/v3/commentThreads', scopes: TALK, query: ['part', 'id', 'videoId', 'allThreadsRelatedToChannelId', 'searchTerms', 'maxResults', 'moderationStatus', 'order', 'pageToken', 'textFormat'],
      run(c) {
        const parts = partsIn(c, ['id', 'snippet', 'replies'])
        const filter = one(c, ['id', 'videoId', 'allThreadsRelatedToChannelId'])
        const [words, order, state] = [c.query.get('searchTerms'), c.query.get('order') ?? 'time', c.query.get('moderationStatus') ?? 'published']
        if (!COMMENT_STATES.includes(state)) throw invalid("Invalid value at 'moderationStatus'.")
        if (order === 'relevance' && (words || filter === 'allThreadsRelatedToChannelId')) throw no(400, 'processingFailure', 'The API server failed to successfully process the request.', { domain: 'youtube.commentThread' })
        const tops = comments.filter((each) => each.parent === null && isListed(each))
        if (filter === 'id') {
          if (words) throw no(403, 'commentsDisabled', 'The request combines id and searchTerms.', { domain: 'youtube.commentThread' })
          const all = listIn(c, 'id').map((id) => tops.find((each) => each.id === id && (each.state === 'published' || mayModerate(c, each))))
          if (all.includes(undefined)) throw no(404, 'commentThreadNotFound', "One or more of the specified comment threads can't be found.", { domain: 'youtube.commentThread' })
          return page(c, all as Comment[], 50, 100, (each) => threadShown(each, c, parts), 'youtube#commentThreadListResponse')
        }
        const video = filter === 'videoId' ? videoIn(c, c.query.get('videoId')) : null
        if (video && !video.allowsComments) throw no(403, 'commentsDisabled', 'The video identified by the <code><a href="/youtube/v3/docs/commentThreads/list#videoId">videoId</a></code> parameter has disabled comments.', { domain: 'youtube.commentThread', location: 'videoId', locationType: 'parameter' })
        const channel = video ? channelNamed(video.by) : CHANNELS.find((each) => each.id === c.query.get('allThreadsRelatedToChannelId') && !each.isClosed)
        if (!channel) throw no(404, 'channelNotFound', "The channel identified by the allThreadsRelatedToChannelId parameter couldn't be found.", { domain: 'youtube.commentThread' })
        if (state !== 'published' && ownOf(c)?.key !== channel.key) throw no(403, 'forbidden', "One or more of the requested comment threads can't be retrieved due to insufficient permissions.", { domain: 'youtube.commentThread' })
        const isIn = (each: Comment) => (video ? each.video === video.id : videos.some((v) => v.id === each.video && v.by === channel.key && !v.isGone && (isPublic(v) || ownOf(c)?.key === v.by)))
        const found = tops.filter((each) => each.state === state && isIn(each) && (!words || each.text.toLowerCase().includes(words.toLowerCase()))).toSorted((a, b) => (order === 'time' ? b.made - a.made : b.likes - a.likes))
        return page(c, found, 20, 100, (each) => threadShown(each, c, parts), 'youtube#commentThreadListResponse')
      },
    },
    {
      on: 'GET /youtube/v3/comments', scopes: TALK, query: ['part', 'id', 'parentId', 'maxResults', 'pageToken', 'textFormat'],
      run(c) {
        const parts = partsIn(c, ['id', 'snippet'])
        const filter = one(c, ['id', 'parentId'])
        const seen = comments.filter((each) => isListed(each) && (each.state === 'published' || mayModerate(c, each)))
        const missing = () => no(404, 'commentNotFound', "One or more of the specified comments can't be found.", { domain: 'youtube.comment' })
        if (filter === 'parentId') {
          const parent = seen.find((each) => each.id === c.query.get('parentId') && each.parent === null)
          if (!parent) throw missing()
          return page(c, answersTo(parent), 20, 100, (each) => only(commentShown(each, c), parts), 'youtube#commentListResponse')
        }
        const all = listIn(c, 'id').map((id) => seen.find((each) => each.id === id))
        if (all.includes(undefined)) throw missing()
        return page(c, all as Comment[], 50, 100, (each) => only(commentShown(each, c), parts), 'youtube#commentListResponse')
      },
    },
    {
      on: 'POST /youtube/v3/comments', scopes: TALK, query: ['part'], body: ['snippet', 'id', 'kind', 'etag'],
      run(c) {
        const parts = partsIn(c, ['id', 'snippet'])
        const own = notSuspended(ownOf(c))
        if (!own) throw no(403, 'ineligibleAccount', "The YouTube account used to authorize the API request must be merged with the user's Google Account to insert a comment or comment thread.", { domain: 'youtube.comment' })
        const { parentId, textOriginal } = isRecord(c.body.snippet) ? c.body.snippet : {}
        if (typeof textOriginal !== 'string' || textOriginal.trim() === '') throw no(400, 'commentTextRequired', "Comments can't be empty.", { domain: 'youtube.comment' })
        if ([...textOriginal].length > 10_000) throw no(400, 'commentTextTooLong', 'The comment resource that is being inserted contains too many characters.', { domain: 'youtube.comment' })
        if (typeof parentId !== 'string') throw no(400, 'parentIdMissing', 'The comment that is being inserted must be linked to a parent comment.', { domain: 'youtube.comment' })
        const parent = comments.find((each) => each.id === parentId && !each.isGone && each.state === 'published')
        // "YouTube supports one level of replies"
        if (parent?.parent) throw no(400, 'operationNotSupported', "The API user is not able to insert a comment in reply to the top-level comment identified by the snippet.parentId property.", { domain: 'youtube.comment' })
        const video = parent && seenBy(c, parent.video)
        if (!parent || !video) throw no(404, 'parentCommentNotFound', "The specified parent comment couldn't be found.", { domain: 'youtube.comment' })
        if (!video.allowsComments) throw no(400, 'operationNotSupported', 'The API user is not able to insert a comment here.', { domain: 'youtube.comment' })
        return ok(only(commentShown(say(own.key, video, textOriginal, now(), { parent: parent.id }), c), parts))
      },
    },
    {
      on: 'POST /youtube/v3/comments/setModerationStatus', scopes: TALK, query: ['id', 'moderationStatus', 'banAuthor'],
      run(c) {
        mustOwn(c)
        const state = c.query.get('moderationStatus')
        if (state === null || !['heldForReview', 'published', 'rejected'].includes(state)) throw invalid("Invalid value at 'moderationStatus'.")
        if (c.query.get('banAuthor') === 'true' && state !== 'rejected') throw no(400, 'banWithoutReject', 'The banAuthor parameter can only be used if the moderationStatus parameter value is rejected.', { domain: 'youtube.comment' })
        const all = listIn(c, 'id').map((id) => comments.find((each) => each.id === id && !each.isGone))
        if (all.length === 0) throw no(400, 'operationNotSupported', 'No valid comment IDs were specified in the id parameter.', { domain: 'youtube.comment' })
        if (all.some((each) => !each || !mayModerate(c, each))) throw no(400, 'processingFailure', "One or more specified comment IDs couldn't be found or resolved, or the caller isn't authorized to moderate comments on the target channel.", { domain: 'youtube.comment' })
        for (const each of all as Comment[]) each.state = state as Comment['state']
        return GONE
      },
    },
    {
      on: 'DELETE /youtube/v3/comments', scopes: TALK, query: ['id'],
      run(c) {
        const own = ownOf(c)
        if (!own || !c.query.get('id')) throw no(403, 'forbidden', 'The request omits the required id parameter or the authenticated user lacks an active YouTube channel.', { domain: 'youtube.comment' })
        const comment = comments.find((each) => each.id === c.query.get('id') && !each.isGone)
        if (comment?.by !== own.key) throw no(400, 'processingFailure', "The comment ID specified in the id parameter is empty, invalid, nonexistent, or belongs to a different channel that the caller can't delete.", { domain: 'youtube.comment' })
        comment.isGone = true
        return GONE
      },
    },
  ]
  function captionShown(caption: Caption, parts: readonly string[]) {
    return only({
      kind: 'youtube#caption', etag: signs(caption.id, 20), id: caption.id,
      snippet: { videoId: caption.video, lastUpdated: timeOf(caption.made), trackKind: caption.kind, language: caption.language, name: caption.name, audioTrackType: 'unknown', isCC: false, isLarge: false, isEasyReader: false, isDraft: caption.isDraft, isAutoSynced: false, status: caption.lines ? 'serving' : 'failed', ...(caption.lines === null && { failureReason: 'unknownFormat' }) },
    }, parts)
  }

  // ── Numbers ────────────────────────────────────────

  const METRICS = ['views', 'engagedViews', 'estimatedMinutesWatched', 'averageViewDuration', 'averageViewPercentage', 'likes', 'dislikes', 'comments', 'shares', 'subscribersGained', 'subscribersLost', 'videosAddedToPlaylists', 'videosRemovedFromPlaylists']
  const REPORT: Route = {
    on: 'GET /v2/reports', scopes: scopesOf('yt-analytics.readonly', 'yt-analytics-monetary.readonly'), query: ['ids', 'startDate', 'endDate', 'metrics', 'dimensions', 'filters', 'sort', 'maxResults', 'startIndex', 'currency', 'includeHistoricalChannelData'],
    run(c) {
      const at = (name: string): string | null => c.query.get(name)
      // "API requests to this method now require access to the youtube.readonly scope."
      if (!READ.some((each) => c.scopes.includes(each))) throw new GoogleError(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.', { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', domain: 'googleapis.com' }] })
      const own = ownOf(c)
      if (!own || !['channel==MINE', `channel==${own.id}`].includes(at('ids') ?? '')) throw new GoogleError(403, 'forbidden', 'Forbidden')
      const day = (name: string): number => {
        if (!/^\d{4}-\d\d-\d\d$/.test(at(name) ?? '')) throw new GoogleError(400, 'badRequest', `The request is invalid. ${name} is a day such as 2027-01-31.`)
        return Date.parse(`${at(name)}T00:00:00Z`)
      }
      const [from, to] = [day('startDate'), day('endDate')]
      if (from > to) throw new GoogleError(400, 'badRequest', 'The end date is before the start date.')
      const metrics = (at('metrics') ?? '').split(',').filter(Boolean)
      if (metrics.length === 0 || metrics.some((each) => !METRICS.includes(each))) throw new GoogleError(400, 'badRequest', `Unknown identifier (${metrics.find((each) => !METRICS.includes(each))?.slice(0, 40) ?? ''}) given in field parameters.metrics.`)
      const by = (at('dimensions') ?? '').split(',').filter(Boolean)
      if (by.length > 1 || by.some((each) => !['day', 'video'].includes(each))) throw new GoogleError(400, 'badRequest', 'The query is not supported.')
      // "These reports require you to set the maxResults parameter to an integer value of 200 or less", and a value for sort
      if (by[0] === 'video' && (at('maxResults') === null || Number(at('maxResults')) > 200 || !at('sort')?.startsWith('-'))) throw new GoogleError(400, 'badRequest', 'The query is not supported. Check the documentation for supported queries.')
      const filter = /^video==([\w,-]+)$/.exec(at('filters') ?? '')
      if (at('filters') !== null && !filter) throw new GoogleError(400, 'badRequest', 'The query is not supported.')
      const wanted = filter ? filter[1]!.split(',') : null
      const mine = videos.filter((video) => video.by === own.key && !video.isGone && (!wanted || wanted.includes(video.id)))
      // Not documented what becomes of somebody else's video
      if (wanted?.some((id) => !mine.some((video) => video.id === id))) throw new GoogleError(403, 'forbidden', 'Forbidden')
      // "will not contain rows for the most recent days"
      const days: number[] = []
      for (let each = from; each <= Math.min(to, now() - 2 * DAY); each += DAY) days.push(each)
      const numbers = (all: readonly Video[], on: readonly number[]): Record<string, number> => {
        const views = all.flatMap((video) => on.filter((each) => each + DAY > video.made && video.privacy !== 'private').map((each) => ({ video, views: 1 + numberFrom(`${video.id}/${each}`, 90) })))
        const sum = views.reduce((total, each) => total + each.views, 0)
        const watched = views.reduce((total, each) => total + each.views * each.video.seconds * 0.4, 0)
        const length = views.reduce((total, each) => total + each.views * each.video.seconds, 0)
        return { views: sum, engagedViews: Math.floor(sum * 0.7), estimatedMinutesWatched: Math.floor(watched / 60), averageViewDuration: sum ? Math.round(watched / sum) : 0, averageViewPercentage: length ? Math.round((10_000 * watched) / length) / 100 : 0, likes: Math.floor(sum / 20), dislikes: 0, comments: Math.floor(sum / 60), shares: Math.floor(sum / 40), subscribersGained: Math.floor(sum / 50), subscribersLost: Math.floor(sum / 200), videosAddedToPlaylists: 0, videosRemovedFromPlaylists: 0 }
      }
      const row = (first: readonly string[], all: readonly Video[], on: readonly number[]) => {
        const found = numbers(all, on)
        return { sorts: found[at('sort')?.replace(/^-/, '') ?? 'views'] ?? 0, cells: [...first, ...metrics.map((each) => found[each])] }
      }
      const rows = by[0] === 'day' ? days.map((each) => row([timeOf(each).slice(0, 10)], mine, [each])) : by[0] === 'video' ? mine.map((video) => row([video.id], [video], days)).filter(({ sorts }) => sorts > 0).toSorted((a, b) => b.sorts - a.sorts).slice(0, Number(at('maxResults'))) : days.length > 0 && mine.length > 0 ? [row([], mine, days)] : []
      const header = (name: string) => ({ name, columnType: by.includes(name) ? 'DIMENSION' : 'METRIC', dataType: by.includes(name) ? 'STRING' : name === 'averageViewPercentage' ? 'FLOAT' : 'INTEGER' })
      return ok({ kind: 'youtubeAnalytics#resultTable', columnHeaders: [...by, ...metrics].map(header), ...(rows.length > 0 && { rows: rows.map(({ cells }) => cells) }) })
    },
  }

  const videoFor = (value: unknown): Video => {
    const found = videos.find((each) => (each.id === value || each.title === value) && !each.isGone)
    if (!found) throw new BadCommand(`there is no video ${JSON.stringify(String(value).slice(0, 60))}`)
    return found
  }
  const channelFor = (input: Input, name: string): string => {
    const key = textIn(input, name, name === 'by' ? 'fabrikam' : 'kim')
    if (!CHANNELS.some((each) => each.key === key)) throw new BadCommand(`there is no channel ${JSON.stringify(key.slice(0, 40))}: there is ${CHANNELS.map((each) => each.key).join(', ')}`)
    return key
  }
  const secondsFor = (input: Input): number => {
    onlyFields(input, 'seconds')
    if (typeof input.seconds !== 'number' || input.seconds < 0) throw new BadCommand('"seconds" is a number of seconds')
    return input.seconds
  }

  begin()
  return {
    name: 'youtube',
    hosts: [YOUTUBE_HOST, YOUTUBE_NUMBERS_HOST],
    errors: 'both',
    limit(c, route) {
      if (route === REPORT) return base.pay('youtube-numbers', c, 1, { project: 720, person: 720 }) === null ? null : new GoogleError(429, 'rateLimitExceeded', 'Rate Limit Exceeded', { domain: 'usageLimits' })
      const which: Count = route.on === 'GET /youtube/v3/search' ? 'searches' : route.on === 'POST /youtube/v3/videos' ? 'uploads' : 'units'
      const units = which === 'units' ? (COSTS[route.on] ?? 1) : 1
      const day = `${which}/${pacific.format(around.now())}`
      const most = left[which] ?? COUNTS[which] - (used.get(day) ?? 0)
      if (units > most) return new GoogleError(403, 'quotaExceeded', 'The request cannot be completed because you have exceeded your <a href="/youtube/v3/getting-started#quota">quota</a>.', { domain: 'youtube.quota' })
      if (left[which] !== undefined) left[which] = left[which]! - units
      used.set(day, (used.get(day) ?? 0) + units)
      return null
    },
    routes: [...routes, REPORT],
    commands: {
      video: {
        takes: '{ "title": "New", "by"?: "kim", "seconds"?: 60, "who"?: "private", "times"?: 20 }: a channel has a new video, public unless `who` says otherwise. `times`: so many of them',
        run(input) {
          onlyFields(input, 'title', 'by', 'seconds', 'who', 'times')
          const privacy = textIn(input, 'who', 'public') as Privacy
          const [title, by, times] = [textIn(input, 'title'), channelFor(input, 'by'), Number(input.times ?? 1)]
          const made = Array.from({ length: times }, (_, index) => add(by, times > 1 ? `${title} ${index + 1}` : title, now(), { privacy, publicAt: privacy === 'public' ? now() : null, seconds: Number(input.seconds ?? 60), seen: 0, likes: 0 }))
          return { video: made[0]!.id }
        },
      },
      comment: {
        takes: '{ "video": "How to repair the lamp Luna", "text": "How much is it?", "as"?: "una", "answers"?: number of a comment, "held"?: true, "times"?: 20 }: somebody comments on a video, which is named by its number or its title. `held`: YouTube waits until the channel has looked at it',
        run(input) {
          onlyFields(input, 'video', 'text', 'as', 'answers', 'held', 'times')
          const [video, words, times] = [videoFor(input.video), textIn(input, 'text'), Number(input.times ?? 1)]
          const made = Array.from({ length: times }, (_, index) => say(channelFor(input, 'as'), video, times > 1 ? `${words} ${index + 1}` : words, now(), { ...(typeof input.answers === 'string' && { parent: input.answers }), ...(input.held === true && { state: 'heldForReview' as const }) }))
          return { comment: made[0]!.id }
        },
      },
      captions: {
        takes: '{ "video": …, "lines": 2400, "language"?: "fr", "draft"?: true }: captions with so many lines of three seconds each. The video gets as long as they are. `draft`: nobody has published them yet',
        run(input) {
          onlyFields(input, 'video', 'lines', 'language', 'draft')
          const video = videoFor(input.video)
          const lines = Array.from({ length: Number(input.lines) }, (_, index) => ({ from: index * 3, to: index * 3 + 3, text: `Line ${index + 1} of a long talk about lamps.` }))
          video.seconds = Math.max(video.seconds, lines.length * 3)
          return { caption: captionsFor(video, lines, { language: textIn(input, 'language', 'fr'), made: now(), ...(input.draft === true && { isDraft: true }) }).id }
        },
      },
      works_on_videos_for: { takes: '{ "seconds": 30 }: so long YouTube works on a video that comes from now on', run: (input) => void (worksFor = secondsFor(input)) },
      forgets_uploads: { takes: '{}: YouTube forgets each video that is on its way, as it does after some days', run(input) { onlyFields(input); base.uploads.forget() } },
      upload_takes: {
        takes: '{ "bytes": 262144 }: of each part of a video from now on so many bytes arrive. Without `bytes`, all of them',
        run(input) {
          onlyFields(input, 'bytes')
          if (input.bytes !== undefined && (typeof input.bytes !== 'number' || input.bytes < 0)) throw new BadCommand('"bytes" is a number of bytes')
          base.uploads.take(input.bytes ?? null)
        },
      },
      comments_are_behind: { takes: '{ "seconds": 20 }: so long a new comment is not in any list', run: (input) => void (behind = secondsFor(input)) },
      quota: {
        takes: '{ "left": 0, "of"?: "searches" }: so much of the day is left, of units (the usual one), searches or uploads. Without `left`, it is counted again as usual. Says what was used on each day',
        run(input) {
          onlyFields(input, 'left', 'of')
          const of = textIn(input, 'of', 'units') as Count
          if (!(of in COUNTS)) throw new BadCommand('"of" is units, searches or uploads')
          left = typeof input.left === 'number' ? { ...left, [of]: input.left } : {}
          return { used: Object.fromEntries(used) }
        },
      },
      close_channel: { takes: '{ "of": "fabrikam" }: YouTube has closed this channel', run(input) { onlyFields(input, 'of'); closed.add(textIn(input, 'of')) } },
    },
    state: () => ({
      youtube: {
        videos: videos.filter(({ isGone }) => !isGone).map(({ id, by, title, description, tags, category, language, privacy, publishAt, forChildren, isSynthetic, hasThumbnail, bytes, isEmbeddable, showsNumbers }) => ({ video: id, by, title, description, tags, category, language: language ?? null, who: privacy, public_at: publishAt ?? null, for_children: forChildren, is_synthetic: isSynthetic, has_thumbnail: hasThumbnail, bytes, is_embeddable: isEmbeddable, shows_numbers: showsNumbers })),
        captions: captions.map(({ id, video, language, name, lines }) => ({ caption: id, video, language, name, lines: lines?.length ?? null })),
        // they go with their video
        comments: comments.filter(({ isGone, video }) => !isGone && videos.some((each) => each.id === video && !each.isGone)).map(({ id, video, by, text: words, parent, state }) => ({ comment: id, video, by, text: words, answers: parent, state })),
      },
    }),
    gone(_account: Account) {
      // the channel belongs to the company, and not to a person
    },
    reset: begin,
  }
}

const REFERENCE = `${DOCS}/data/reference/rest/v3`
export const YOUTUBE_FOLLOWS = [
  `${REFERENCE}/videos/insert`, `${REFERENCE}/videos/update`, `${REFERENCE}/videos/list`, `${REFERENCE}/thumbnails/set`, `${REFERENCE}/captions/insert`, `${REFERENCE}/captions/download`, `${REFERENCE}/commentThreads/list`, `${REFERENCE}/comments/insert`, `${REFERENCE}/comments/setModerationStatus`,
  `${REFERENCE}/search/list`, `${REFERENCE}/playlistItems/list`, `${DOCS}/v3/docs/errors`, `${DOCS}/v3/determine_quota_cost`, `${DOCS}/v3/guides/using_resumable_upload_protocol`, `${DOCS}/analytics/reference/reports/query`,
]
export const YOUTUBE_REFUSALS: readonly Refusal[] = [
  { what: 'A video that is private and belongs to somebody else', answer: 'a list without it, or 404 videoNotFound', document: `${REFERENCE}/videos/list` },
  { what: 'More than 100 searches, 100 new videos or 10,000 units in a day, which begins at midnight in California', answer: '403 quotaExceeded', document: `${DOCS}/v3/determine_quota_cost` },
  { what: 'A change of a video without its title and its category', answer: '400 invalidTitle or invalidCategoryId, and what else is left out is empty afterwards', document: `${REFERENCE}/videos/update` },
  { what: 'A time to publish for a video that is not private', answer: '400 invalidPublishAt', document: `${REFERENCE}/videos` },
  { what: 'The text of captions of a video of somebody else', answer: '403 forbidden', document: `${REFERENCE}/captions/download` },
  { what: 'Captions with a language and a name that are there already', answer: '409 captionExists', document: `${REFERENCE}/captions/insert` },
  { what: 'Comments of a video that has none', answer: '403 commentsDisabled', document: `${REFERENCE}/commentThreads/list` },
  { what: 'An answer to an answer', answer: '400 operationNotSupported', document: `${REFERENCE}/comments/insert` },
  { what: 'Hiding a comment below a video of somebody else', answer: '400 processingFailure', document: `${REFERENCE}/comments/setModerationStatus` },
  { what: 'A picture that is no JPG and no PNG', answer: '400 invalidImage', document: `${REFERENCE}/thumbnails/set` },
  { what: 'A report by video without `sort` and `maxResults`', answer: '400 badRequest', document: `${DOCS}/analytics/channel_reports#top-videos` },
]
