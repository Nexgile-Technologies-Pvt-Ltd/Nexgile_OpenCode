/**
 * A made-up Instagram (APP-2, #2147): the business accounts of Fabrikam and of Globex with their posts, comments, messages and numbers.
 *
 * It plays the "Instagram API with Instagram Login". A picture and a video come only from an address that this copy can fetch, a post is made in two
 * steps, a message is only an answer within 24 hours, and an access is renewed with itself. Sources: `guide` at the end of this file. Where a document
 * leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHash } from 'node:crypto'
import { BadCommand, bearerOf, formOf, isRecord, jsonOf, mediaType, onlyFields, partsOf, PEOPLE, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { cursorOf, CUSTOMERS, DeskSignIn, deskToken, fromCursor, maybeText } from './desk.ts'

const DOCS = 'https://developers.facebook.com/documentation/instagram-platform'
const [PAGE, CODES, GRAPH] = ['www.instagram.com', 'api.instagram.com', 'graph.instagram.com']
const VERSION = 'v27.0'
const [SECOND, HOUR, DAY] = [1_000, 3_600_000, 86_400_000]
const MIB = 1024 * 1024
/** "expires_in": 5183944 */
const LONG_SECONDS = 5_183_944

export const DEV_INSTAGRAM = { clientId: '990602627938098', clientSecret: 'made-up-instagram-secret' } as const
export const INSTAGRAM_SCOPES = ['instagram_business_basic', 'instagram_business_content_publish', 'instagram_business_manage_comments', 'instagram_business_manage_messages', 'instagram_business_manage_insights'] as const
type Scope = (typeof INSTAGRAM_SCOPES)[number]
export const instagramToken = (person: string): string => deskToken('instagram', person)

const digest = (text: string): Buffer => createHash('sha256').update(text).digest()
const numbered = (lead: string, of: string): string => lead + String(100_000_000_000 + (digest(`instagram/${of}`).readUInt32BE(0) % 900_000_000) * 97)

interface Account { name: string; title: string; about: string; website?: string; followers: number; follows: number; kind: 'BUSINESS' | 'MEDIA_CREATOR' | 'PERSONAL'; /** Instagram wants its owner to look at something first. */ isRestricted?: boolean }
const ACCOUNTS: readonly Account[] = [
  { name: 'fabrikam_lamps', title: 'Fabrikam', about: 'Lamps that are repaired and not thrown away 💡', website: 'https://fabrikam.test/', followers: 8_412, follows: 120, kind: 'BUSINESS' },
  { name: 'fabrikam_service', title: 'Fabrikam Service', about: 'Questions about your lamp?', followers: 610, follows: 4, kind: 'BUSINESS' },
  { name: 'eddie_at_home', title: 'Eddie Editor', about: 'Only for friends.', followers: 12, follows: 40, kind: 'PERSONAL' },
  { name: 'globex_shop', title: 'Globex', about: 'Something else.', followers: 95, follows: 1, kind: 'BUSINESS' },
  { name: 'northwind_lamps', title: 'Northwind Lamps', about: 'Lamps & more <3', followers: 18_400, follows: 9, kind: 'BUSINESS' },
  { name: 'kim_kunde', title: 'Kim Kunde', about: '', followers: 48, follows: 77, kind: 'PERSONAL' },
  { name: 'una_oneill', title: "Una O'Neill", about: '', followers: 230, follows: 12, kind: 'PERSONAL' },
  { name: 'percy_100', title: 'Percy 100%_*', about: 'مرحبا', followers: 3, follows: 5, kind: 'PERSONAL' },
]
const OF_PERSON: Readonly<Record<string, string>> = { olivia: 'fabrikam_lamps', mia: 'fabrikam_lamps', adam: 'fabrikam_service', eddie: 'eddie_at_home', grace: 'globex_shop', gus: 'globex_shop', gina: 'globex_shop', kim: 'kim_kunde', una: 'una_oneill', percy: 'percy_100', north: 'northwind_lamps' }
/** The number of a professional account, the same after each start. */
export const instagramAccount = (name: string): string => numbered('17841', `account/${name}`)
/** How this account knows somebody who has written to it: another number for each account. */
export const instagramPerson = (of: string, name: string): string => numbered('6', `${of}/sees/${name}`)

type Kind = 'IMAGE' | 'VIDEO' | 'CAROUSEL_ALBUM'
interface Piece { id: string; kind: 'IMAGE' | 'VIDEO'; bytes: number; type: string; shows: string | null }
interface Post { id: string; by: string; kind: Kind; surface: 'FEED' | 'REELS'; text: string; made: number; pieces: Piece[]; withAi: boolean; takesComments: boolean; seen: Record<'views' | 'reach' | 'likes' | 'saved' | 'shares' | 'visits' | 'follows' | 'seconds', number> }
interface Comment { id: string; post: string; by: string; text: string; made: number; answers: string | null; isHidden: boolean; likes: number; isGone: boolean }
interface Message { id: string; account: string; with: string; isOurs: boolean; text: string; made: number; files: Array<{ type: string; bytes: number }> }
interface Container { id: string; by: string; kind: 'IMAGE' | 'REELS' | 'VIDEO' | 'CAROUSEL'; isPart: boolean; text: string; pieces: Piece[]; withAi: boolean; made: number; readyAt: number; fails: string | null; post: string | null; isUsed: boolean }

/** https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/error-codes, and the codes of the Graph API. */
class No extends Error {
  constructor(readonly status: number, readonly code: number, message: string, readonly more: { type?: string; subcode?: number; title?: string; words?: string; mayPass?: boolean } = {}, readonly headers: Record<string, string> = {}) { super(message) }
}
const wrong = (message: string, more: ConstructorParameters<typeof No>[3] = {}) => new No(400, 100, `(#100) ${message}`, more)
const notThere = (id: string, verb: string) => new No(400, 100, `Unsupported ${verb.toLowerCase()} request. Object with ID '${id.slice(0, 60)}' does not exist, cannot be loaded due to missing permissions, or does not support this operation. Please read the Graph API documentation at https://developers.facebook.com/docs/graph-api`, { type: 'GraphMethodException', subcode: 33 })
const ofMedia = (code: number, subcode: number, title: string, words: string) => new No(400, code, words, { subcode, title, words })
const over = (subcode: number, why: string) => new No(400, 190, `Error validating access token: ${why}`, { subcode })

/** "2017-08-31T19:16:02+0000" */
const timeOf = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, '+0000')
const isNumber = (text: string): boolean => /^\d{5,25}$/.test(text)

interface Wanted { name: string; limit: number | null; after: string | null; fields: Wanted[] | null }
/** `id,text,replies.limit(5){id,text}`: https://developers.facebook.com/docs/graph-api/guides/field-expansion */
export function fieldsIn(text: string): Wanted[] {
  let at = 0
  const list = (): Wanted[] => {
    const found: Wanted[] = []
    for (;;) {
      const name = /^\s*([a-z_0-9]+)/.exec(text.slice(at))
      if (!name) throw wrong(`Syntax error "Expected name." at character ${at}: ${text.slice(0, 80)}`, { type: 'OAuthException' })
      at += name[0].length
      const one: Wanted = { name: name[1]!, limit: null, after: null, fields: null }
      for (let more = /^\.(limit|after)\(([^()]*)\)/.exec(text.slice(at)); more; more = /^\.(limit|after)\(([^()]*)\)/.exec(text.slice(at))) {
        at += more[0].length
        if (more[1] === 'limit') one.limit = Number(more[2])
        else one.after = more[2]!
      }
      if (text[at] === '{') {
        at++
        one.fields = list()
        if (text[at] !== '}') throw wrong(`Syntax error "Expected end of string instead of "${text[at] ?? ''}"." at character ${at}`)
        at++
      }
      found.push(one)
      if (text[at] !== ',') return found
      at++
    }
  }
  const all = list()
  if (at !== text.length) throw wrong(`Syntax error "Expected end of string instead of "${text[at]}"." at character ${at}`)
  return all
}
const plainly = (...names: string[]): Wanted[] => names.map((name) => ({ name, limit: null, after: null, fields: null }))

/** Width and height as the picture itself says them, or null when these are not the bytes of a JPEG. */
function sizeOfJpeg(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  for (let at = 2; at + 9 < bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    const mark = bytes[at + 1]!
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { height: (bytes[at + 5]! << 8) + bytes[at + 6]!, width: (bytes[at + 7]! << 8) + bytes[at + 8]! }
    at += 2 + (bytes[at + 2]! << 8) + bytes[at + 3]!
  }
  return null
}
const isVideo = (bytes: Uint8Array): boolean => Buffer.from(bytes.slice(4, 8)).toString('latin1') === 'ftyp'
const isPng = (bytes: Uint8Array): boolean => bytes[0] === 0x89 && bytes[1] === 0x50

/** A picture of so many points, for a test: only its head, which is all that this copy looks at. */
export function jpegOf(width: number, height: number, bytes = 200): Uint8Array {
  const head = [0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda]
  const all = new Uint8Array(Math.max(bytes, head.length + 2))
  all.set(head)
  all.set([0xff, 0xd9], all.length - 2)
  return all
}

const METRICS_OF_POST: Readonly<Record<string, { of: ReadonlyArray<Post['surface']>; title: string; value(post: Post, comments: number): number }>> = {
  views: { of: ['FEED', 'REELS'], title: 'Views', value: ({ seen }) => seen.views },
  reach: { of: ['FEED', 'REELS'], title: 'Accounts reached', value: ({ seen }) => seen.reach },
  likes: { of: ['FEED', 'REELS'], title: 'Likes', value: ({ seen }) => seen.likes },
  comments: { of: ['FEED', 'REELS'], title: 'Comments', value: (_, comments) => comments },
  saved: { of: ['FEED', 'REELS'], title: 'Saved', value: ({ seen }) => seen.saved },
  shares: { of: ['FEED', 'REELS'], title: 'Shares', value: ({ seen }) => seen.shares },
  total_interactions: { of: ['FEED', 'REELS'], title: 'Interactions', value: ({ seen }, comments) => seen.likes + seen.saved + seen.shares + comments },
  profile_visits: { of: ['FEED'], title: 'Profile visits', value: ({ seen }) => seen.visits },
  follows: { of: ['FEED'], title: 'Follows', value: ({ seen }) => seen.follows },
  ig_reels_avg_watch_time: { of: ['REELS'], title: 'Average watch time', value: ({ seen }) => seen.seconds * 1_000 },
}
const METRICS_OF_ACCOUNT: Readonly<Record<string, { title: string; day: number }>> = {
  views: { title: 'Views', day: 412 }, reach: { title: 'Reach', day: 230 }, likes: { title: 'Likes', day: 31 }, comments: { title: 'Comments', day: 4 }, saves: { title: 'Saves', day: 3 }, shares: { title: 'Shares', day: 2 },
  replies: { title: 'Replies', day: 1 }, total_interactions: { title: 'Interactions', day: 41 }, accounts_engaged: { title: 'Accounts engaged', day: 28 }, profile_links_taps: { title: 'Profile links taps', day: 2 }, website_clicks: { title: 'Website clicks', day: 5 }, profile_views: { title: 'Profile views', day: 19 },
}

export function createInstagram(around: Around): AppService {
  const { now, limits, at } = around
  const signIn = new DeskSignIn(now, { system: 'instagram', title: 'Instagram', clientId: DEV_INSTAGRAM.clientId, clientSecret: DEV_INSTAGRAM.clientSecret, scopes: INSTAGRAM_SCOPES, between: ',', lasts: 3_600, itself: null })
  let [posts, comments, messages, containers]: [Post[], Comment[], Message[], Container[]] = [[], [], [], []]
  /** When each long access was given: it can be renewed after a day. */
  let given = new Map<string, number>()
  let [count, worksFor, picturesFor, holdsFor, behind, isFlat, left, breaks, publishFails]: [number, number, number, number, number, boolean, number | null, string | null, string | null] = [0, 0, 0, DAY, 0, false, null, null, null]
  let restricted = new Set<string>()
  const published = new Map<string, number[]>()

  const nextId = (lead: string): string => `${lead}${String(100_000_000_000 + count++ * 7_919 + (digest(`${lead}/${count}`)[0]! % 100))}`
  function add(by: string, text: string, made: number, more: Partial<Post> = {}): Post {
    const kind = more.kind ?? 'IMAGE'
    const post: Post = { id: nextId('17918'), by, kind, surface: kind === 'VIDEO' ? 'REELS' : 'FEED', text, made, pieces: [{ id: nextId('17960'), kind: kind === 'VIDEO' ? 'VIDEO' : 'IMAGE', bytes: 90_000, type: kind === 'VIDEO' ? 'video/mp4' : 'image/jpeg', shows: null }], withAi: false, takesComments: true, seen: { views: 0, reach: 0, likes: 0, saved: 0, shares: 0, visits: 0, follows: 0, seconds: 0 }, ...more }
    posts.push(post)
    return post
  }
  function say(post: Post, by: string, text: string, made: number, more: Partial<Comment> = {}): Comment {
    const one: Comment = { id: nextId('17870'), post: post.id, by, text, made, answers: null, isHidden: false, likes: 0, isGone: false, ...more }
    comments.push(one)
    return one
  }
  const write = (account: string, other: string, text: string, made: number, isOurs = false, files: Message['files'] = []): Message => {
    const one: Message = { id: `aWdfZAG1faXRlbToxOk${digest(`message/${count++}`).toString('base64url').slice(0, 40)}`, account, with: other, isOurs, text, made, files }
    messages.push(one)
    return one
  }

  function reset(): void {
    signIn.reset()
    ;[posts, comments, messages, containers, given, restricted] = [[], [], [], [], new Map(), new Set()]
    ;[count, worksFor, picturesFor, holdsFor, behind, isFlat, left, breaks, publishFails] = [0, 0, 0, DAY, 0, false, null, null, null]
    published.clear()
    const start = now().getTime()
    const [ours, service, globex] = ['fabrikam_lamps', 'fabrikam_service', 'globex_shop'] as const
    add(ours, 'Old news of last summer #lamps', start - 60 * DAY, { seen: { views: 900, reach: 700, likes: 12, saved: 1, shares: 0, visits: 3, follows: 0, seconds: 0 } })
    const luna = add(ours, 'Our lamp Luna can be repaired at home. The way is behind the link in our profile.\n\n#lamps #repair', start - 5 * DAY, { pieces: [{ id: nextId('17960'), kind: 'IMAGE', bytes: 184_000, type: 'image/jpeg', shows: 'A hand turns the bulb of a round lamp' }], seen: { views: 4_830, reach: 3_120, likes: 214, saved: 38, shares: 12, visits: 41, follows: 9, seconds: 0 } })
    const sol = add(ours, 'Sol, in four colours ☀️ with @northwind_lamps', start - 3 * DAY, { kind: 'CAROUSEL_ALBUM', pieces: [1, 2, 3].map((one) => ({ id: nextId('17960'), kind: 'IMAGE' as const, bytes: 120_000 + one, type: 'image/jpeg', shows: null })), seen: { views: 2_010, reach: 1_400, likes: 96, saved: 11, shares: 4, visits: 12, follows: 2, seconds: 0 } })
    const reel = add(ours, 'Ten seconds, one new bulb.', start - 2 * DAY, { kind: 'VIDEO', seen: { views: 9_400, reach: 7_800, likes: 340, saved: 51, shares: 44, visits: 0, follows: 0, seconds: 7 } })
    add(service, 'We are here from Monday to Friday.', start - 4 * DAY)
    add(globex, 'Nobody at Fabrikam reads this in our name', start - DAY)
    const fits = say(luna, 'kim_kunde', 'Does it also fit the old Luna from 2012?', start - 4 * DAY, { likes: 3 })
    say(luna, ours, 'Yes, every Luna has the same ring.', start - 4 * DAY + HOUR, { answers: fits.id })
    say(luna, 'una_oneill', 'My lamp arrived broken & nobody answers 😡 <3 weeks', start - 2 * DAY)
    say(luna, 'percy_100', 'You are all idiots', start - DAY)
    say(sol, 'northwind_lamps', 'We love it! 100%', start - 2 * DAY)
    say(reel, 'kim_kunde', 'مرحبا, how much is the bulb?', start - 5 * HOUR)
    write(ours, 'kim_kunde', 'Hello, where is my order 4711?', start - 21 * HOUR)
    write(ours, 'una_oneill', 'Do you repair lamps of others too?', start - 50 * HOUR)
    write(ours, 'una_oneill', 'Yes, send us a picture.', start - 49 * HOUR, true)
    write(service, 'percy_100', 'This is for the service', start - 2 * HOUR)
  }

  // ── Who asks ────────────────────────────────────────────────
  interface Who { account: Account; id: string; scopes: readonly string[] }
  const tokenOf = ({ headers, query }: Pick<AppCall, 'headers' | 'query'>): string => bearerOf(headers.authorization) ?? query.get('access_token') ?? ''
  function whoIs(call: AppCall): Who {
    const token = tokenOf(call)
    const found = signIn.who({ headers: { authorization: `Bearer ${token}` } })
    if (found === 'missing' || token === '') throw new No(400, 190, 'An active access token must be used to query information about the current user.')
    if (found === 'expired') throw over(463, 'Session has expired. The current time is later than its end.')
    if (found === 'unknown') throw over(460, 'The session has been invalidated because the user changed their password or Instagram has changed the session for security reasons.')
    const name = OF_PERSON[found.person.key]
    const account = ACCOUNTS.find((one) => one.name === name)
    if (!account || account.kind === 'PERSONAL') throw new No(400, 10, '(#10) The Instagram account is not a professional account.')
    return { account, id: instagramAccount(account.name), scopes: found.scopes }
  }
  function needs({ scopes }: Who, ...wanted: Scope[]): void {
    for (const scope of ['instagram_business_basic', ...wanted]) if (!scopes.includes(scope)) throw new No(403, 10, `(#10) Application does not have permission for this action. This endpoint requires the '${scope}' permission.`)
  }
  function counts({ id }: Who, what: string, most: number, seconds: number): void {
    const wait = limits.take(`instagram/${what}/${id}`, most, seconds)
    if (wait !== null) throw tooMany(wait)
  }
  const tooMany = (wait: number) => new No(400, 4, '(#4) Application request limit reached', { mayPass: true }, { 'x-business-use-case-usage': JSON.stringify({ '17841': [{ type: 'instagram', call_count: 100, total_cputime: 12, total_time: 14, estimated_time_to_regain_access: Math.max(1, Math.ceil(wait / 60)) }] }) })
  /** Whoever has to look at something in the app first can publish nothing. */
  const mayPublish = ({ account }: Who): void => {
    if (restricted.has(account.name)) throw ofMedia(25, 2207050, 'Account restricted', 'The Instagram account is restricted.')
  }

  // ── What is shown ───────────────────────────────────────────
  const linkOf = (post: Post): string => `https://www.instagram.com/${post.surface === 'REELS' ? 'reel' : 'p'}/${shortOf(post)}/`
  const shortOf = (post: Post): string => digest(`short/${post.id}`).toString('base64url').replace(/[-_]/g, 'x').slice(0, 11)
  const addressOf = (id: string, type: string): string => `https://scontent.cdninstagram.com/v/${id}.${type === 'video/mp4' ? 'mp4' : 'jpg'}?oe=made-up`
  const under = (post: Post): Comment[] => comments.filter((one) => one.post === post.id && !one.isGone && one.made <= now().getTime() - behind)
  const only = (wanted: readonly Wanted[], has: Readonly<Record<string, (one: Wanted) => unknown>>): Record<string, unknown> => {
    const shown: Record<string, unknown> = {}
    for (const one of wanted) {
      const make = has[one.name]
      if (!make) throw wrong(`Tried accessing nonexisting field (${one.name})`)
      const value = make(one)
      if (value !== undefined) shown[one.name] = value
    }
    // the number is there whatever somebody asks for
    return 'id' in shown || !has.id ? shown : { ...shown, id: has.id({ name: 'id', limit: null, after: null, fields: null }) }
  }
  /** A page of a list, with the cursors of the Graph API. */
  function listed<T>(all: readonly T[], { limit, after, usual, most, next, small }: { limit: number | null; after: string | null; usual: number; most: number; next?: string; small?: number | null }, show: (one: T) => unknown): Record<string, unknown> {
    if (limit !== null && (!Number.isInteger(limit) || limit < 1)) throw wrong('Param limit must be a positive number')
    const from = after === null ? 0 : fromCursor(after)
    if (from === null) throw wrong('Invalid cursors values', { subcode: 1349125 })
    const size = Math.min(limit ?? usual, most, small ?? most)
    const part = all.slice(from, from + size)
    const hasMore = from + size < all.length
    return { data: part.map(show), ...(part.length > 0 && { paging: { cursors: { before: cursorOf(from), after: cursorOf(from + part.length) }, ...(hasMore && next !== undefined && { next: `${next}${next.includes('?') ? '&' : '?'}after=${cursorOf(from + part.length)}` }) } }) }
  }
  const pieceShown = (piece: Piece, post: Post, wanted: readonly Wanted[]) => only(wanted, { id: () => piece.id, media_type: () => piece.kind, media_url: () => addressOf(piece.id, piece.type), permalink: () => linkOf(post), timestamp: () => timeOf(post.made), alt_text: () => piece.shows ?? undefined, thumbnail_url: () => (piece.kind === 'VIDEO' ? addressOf(piece.id, 'image/jpeg') : undefined), username: () => post.by })
  function postShown(post: Post, wanted: readonly Wanted[], who: Who, call: AppCall): Record<string, unknown> {
    return only(wanted, {
      id: () => post.id, caption: () => (post.text === '' ? undefined : post.text), media_type: () => post.kind, media_product_type: () => post.surface, permalink: () => linkOf(post), shortcode: () => shortOf(post), timestamp: () => timeOf(post.made), username: () => post.by,
      media_url: () => addressOf(post.pieces[0]!.id, post.pieces[0]!.type), thumbnail_url: () => (post.kind === 'VIDEO' ? addressOf(post.pieces[0]!.id, 'image/jpeg') : undefined), alt_text: () => (post.kind === 'IMAGE' ? (post.pieces[0]!.shows ?? undefined) : undefined),
      like_count: () => post.seen.likes, comments_count: () => under(post).length, is_comment_enabled: () => post.takesComments, is_ai_generated: () => post.withAi, is_shared_to_feed: () => (post.surface === 'REELS' ? true : undefined), owner: () => ({ id: who.id }),
      children: ({ fields }) => (post.kind === 'CAROUSEL_ALBUM' ? { data: post.pieces.map((piece) => pieceShown(piece, post, fields ?? plainly('id'))) } : undefined),
      comments: ({ fields, limit, after }) => { needs(who, 'instagram_business_manage_comments'); return listed(firstOf(post), { limit, after, usual: 25, most: 50, small: call.pageSize, next: `https://${GRAPH}/${VERSION}/${post.id}/comments` }, (one) => commentShown(one, fields ?? plainly('timestamp', 'text', 'id'), who)) },
    })
  }
  /** "Returns only top-level comments", the newest first. */
  const firstOf = (post: Post): Comment[] => under(post).filter(({ answers }) => answers === null).sort((a, b) => b.made - a.made || Number(b.id) - Number(a.id))
  function commentShown(one: Comment, wanted: readonly Wanted[], who: Who): Record<string, unknown> {
    const isOurs = one.by === who.account.name
    const post = posts.find(({ id }) => id === one.post)!
    return only(wanted, {
      id: () => one.id, text: () => one.text, timestamp: () => timeOf(one.made), username: () => one.by, from: () => ({ id: isOurs ? who.id : instagramPerson(who.account.name, one.by), username: one.by }), user: () => (isOurs ? { id: who.id } : undefined),
      like_count: () => one.likes, hidden: () => one.isHidden, parent_id: () => one.answers ?? undefined, media: () => ({ id: post.id, media_product_type: post.surface }),
      replies: ({ fields, limit, after }) => { const all = under(post).filter(({ answers }) => answers === one.id).sort((a, b) => a.made - b.made); return all.length === 0 ? undefined : listed(all, { limit, after, usual: 25, most: 50, next: `https://${GRAPH}/${VERSION}/${one.id}/replies` }, (each) => commentShown(each, fields ?? plainly('timestamp', 'text', 'id'), who)) },
    })
  }

  // ── A post ──────────────────────────────────────────────────
  /** "We cURL media used in publishing attempts, so the media must be hosted on a publicly accessible server": this copy fetches only from this machine. */
  async function fetched(address: string, no: () => No = () => ofMedia(9004, 2207052, 'Media download failed', `The media could not be fetched from this uri: ${address.slice(0, 200)}`)): Promise<Uint8Array> {
    let url: URL
    try { url = new URL(address) } catch { throw no() }
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw no()
    try {
      const answer = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5_000) })
      if (answer.status !== 200) throw no()
      return new Uint8Array(await answer.arrayBuffer())
    } catch { throw no() }
  }
  async function pictureAt(address: string, shows: string | null): Promise<Piece> {
    const bytes = await fetched(address)
    const size = sizeOfJpeg(bytes)
    if (!size) throw ofMedia(36001, 2207005, 'Unsupported format', `The image format ${isPng(bytes) ? 'PNG' : 'unknown'} is not supported. Supported formats are: JPEG.`)
    if (bytes.length > 8 * MIB) throw ofMedia(36000, 2207004, 'Image size too large', 'The image is too large to download. It should be less than 8 MiB.')
    const ratio = size.width / size.height
    if (ratio < 0.8 - 0.005 || ratio > 1.91 + 0.005) throw ofMedia(36003, 2207009, 'The aspect ratio is not supported.', `The submitted image with aspect ratio (${ratio.toFixed(2)}:1) cannot be published. Please submit an image with a valid aspect ratio.`)
    return { id: nextId('17960'), kind: 'IMAGE', bytes: bytes.length, type: 'image/jpeg', shows }
  }
  async function makeContainer(call: AppCall, who: Who): Promise<Answer> {
    needs(who, 'instagram_business_content_publish')
    mayPublish(who)
    counts(who, 'containers', 400, 86_400)
    const field = await fieldsOf(call, 'image_url', 'video_url', 'cover_url', 'caption', 'alt_text', 'media_type', 'is_carousel_item', 'children', 'share_to_feed', 'is_ai_generated', 'collaborators', 'user_tags', 'location_id', 'thumb_offset', 'audio_name', 'trial_params')
    const [picture, video, kind, text, shows] = [field('image_url'), field('video_url'), field('media_type'), field('caption') ?? '', field('alt_text') ?? null]
    const isPart = field('is_carousel_item') === 'true'
    if (text.length > 2_200) throw ofMedia(36004, 2207010, 'Caption too long', `The submitted image's caption was ${text.length} characters long. The maximum number of characters permitted for a caption is 2200. Please submit media with a shorter caption.`)
    if ((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > 30) throw wrong('Cannot use more than 30 hashtags per created media.')
    if ((text.match(/@[A-Za-z0-9._]+/g) ?? []).length > 20) throw ofMedia(100, 2207040, 'Too many tags', 'Cannot use more than 20 tags per created media.')
    if (shows !== null && shows.length > 1_000) throw wrong('Param alt_text must be at most 1000 characters.')
    if (shows !== null && (picture === undefined || kind !== undefined)) throw wrong('Param alt_text is only supported for images.')
    if (isPart && (text !== '' || field('is_ai_generated') !== undefined)) throw wrong('Param caption and is_ai_generated are not supported on carousel items.')
    const base = { id: nextId('17889'), by: who.account.name, isPart, text, withAi: field('is_ai_generated') === 'true', made: now().getTime(), fails: null, post: null, isUsed: false }
    let made: Container
    if (kind === 'CAROUSEL') {
      const ids = (field('children') ?? '').split(',').filter((one) => one !== '')
      const parts = ids.map((id) => containers.find((one) => one.id === id && one.by === who.account.name && one.isPart && !one.isUsed))
      if (ids.length < 2 || ids.length > 10) throw ofMedia(100, 2207028, 'Invalid carousel', "Your post won't work as a carousel. Carousels need at least 2 photos/videos and no more than 10 photos/videos.")
      if (parts.some((one) => one === undefined)) throw ofMedia(24, 2207006, 'Media not found', 'The media with one of these numbers cannot be found')
      const waits = parts.find((one) => one!.readyAt > now().getTime())
      if (waits) throw ofMedia(9007, 2207027, 'Media not ready', 'The media is not ready for publishing, please wait for a moment')
      made = { ...base, kind, pieces: parts.flatMap((one) => one!.pieces), readyAt: now().getTime() }
      for (const one of parts) one!.isUsed = true
    } else if (video !== undefined) {
      if (kind !== 'REELS' && !(isPart && kind === 'VIDEO')) throw ofMedia(100, 2207023, 'Unknown media type', `The media type ${kind ?? 'VIDEO'} is unknown.`)
      const bytes = await fetched(video)
      if (field('cover_url') !== undefined) await fetched(field('cover_url')!)
      // whether it can be shown is found out while it is worked on
      made = { ...base, kind, pieces: [{ id: nextId('17960'), kind: 'VIDEO', bytes: bytes.length, type: 'video/mp4', shows: null }], readyAt: now().getTime() + worksFor, fails: isVideo(bytes) ? breaks : '2207026' }
    } else if (picture !== undefined) {
      if (kind !== undefined) throw ofMedia(100, 2207023, 'Unknown media type', `The media type ${kind} is unknown.`)
      made = { ...base, kind: 'IMAGE', pieces: [await pictureAt(picture, shows)], readyAt: now().getTime() + picturesFor }
    } else throw wrong('The parameter image_url is required')
    containers.push(made)
    return { status: 200, body: { id: made.id } }
  }
  const stateOf = (one: Container): string => (one.post !== null ? 'PUBLISHED' : one.made < now().getTime() - holdsFor ? 'EXPIRED' : one.readyAt > now().getTime() ? 'IN_PROGRESS' : one.fails !== null ? 'ERROR' : 'FINISHED')
  async function publish(call: AppCall, who: Who): Promise<Answer> {
    needs(who, 'instagram_business_content_publish')
    mayPublish(who)
    const field = await fieldsOf(call, 'creation_id')
    const one = containers.find((each) => each.id === field('creation_id') && each.by === who.account.name && !each.isPart)
    // Not documented: what the second call for the same container gets. It can make no second post, because the container is gone
    if (!one || ['PUBLISHED', 'EXPIRED'].includes(stateOf(one))) throw ofMedia(24, 2207008, 'Media expired', `The media builder with creation id = ${field('creation_id') ?? ''} does not exist or has been expired.`)
    if (stateOf(one) === 'IN_PROGRESS') throw ofMedia(9007, 2207027, 'Media not ready', 'The media is not ready for publishing, please wait for a moment')
    if (publishFails !== null) throw ofMedia(publishFails === '2207027' ? 9007 : -1, Number(publishFails), 'Not published', 'The post could not be published. Please try again.')
    if (one.fails !== null) throw ofMedia(-1, 2207032, 'Create media failed', 'Create media fail, please try to re-create media')
    const [mine, most] = [recent(who), left ?? 100]
    if (left === null ? mine.length >= most : left <= 0) throw ofMedia(9, 2207042, 'Too many posts', 'You reached maximum number of posts that is allowed to be published by Content Publishing API.')
    if (left !== null) left--
    published.set(who.id, [...mine, now().getTime()])
    const kind = one.kind === 'CAROUSEL' ? 'CAROUSEL_ALBUM' : one.kind === 'IMAGE' ? 'IMAGE' : 'VIDEO'
    const post = add(who.account.name, one.text, now().getTime(), { kind, pieces: one.pieces, withAi: one.withAi })
    one.post = post.id
    return { status: 200, body: { id: post.id } }
  }
  const recent = ({ id }: Who): number[] => (published.get(id) ?? []).filter((when) => when > now().getTime() - DAY)

  // ── Messages ────────────────────────────────────────────────
  const talkId = (account: string, other: string): string => `aWdfZAG06${digest(`talk/${account}/${other}`).toString('base64url').slice(0, 30)}`
  function talksOf(who: Who): Array<{ id: string; other: string; all: Message[] }> {
    const found = new Map<string, Message[]>()
    for (const one of messages) if (one.account === who.account.name && one.made <= now().getTime() - behind) found.set(one.with, [...(found.get(one.with) ?? []), one])
    return [...found].map(([other, all]) => ({ id: talkId(who.account.name, other), other, all: all.toSorted((a, b) => b.made - a.made) })).sort((a, b) => b.all[0]!.made - a.all[0]!.made)
  }
  const messageShown = (one: Message, wanted: readonly Wanted[], who: Who) => {
    const [us, them] = [{ username: who.account.name, id: who.id }, { username: one.with, id: instagramPerson(who.account.name, one.with) }]
    return only(wanted, { id: () => one.id, created_time: () => timeOf(one.made), from: () => (one.isOurs ? us : them), to: () => ({ data: [one.isOurs ? them : us] }), message: () => one.text, attachments: () => (one.files.length === 0 ? undefined : { data: one.files.map(({ type }, index) => ({ [type === 'image/jpeg' ? 'image_data' : 'file_url']: type === 'image/jpeg' ? { url: addressOf(`${one.id}-${index}`, type) } : addressOf(`${one.id}-${index}`, type) })) }) })
  }
  const talkShown = ({ id, other, all }: ReturnType<typeof talksOf>[number], wanted: readonly Wanted[], who: Who, call: AppCall) =>
    only(wanted, {
      id: () => id, updated_time: () => timeOf(all[0]!.made), participants: () => ({ data: [{ username: who.account.name, id: who.id }, { username: other, id: instagramPerson(who.account.name, other) }] }),
      messages: ({ fields, limit, after }) => {
        const asksMore = (fields ?? []).some(({ name }) => !['id', 'created_time'].includes(name))
        // "you can only get details about the 20 most recent messages in the conversation"
        return listed(asksMore ? all.slice(0, 20) : all, { limit, after, usual: 25, most: 50, small: call.pageSize }, (one) => messageShown(one, fields ?? plainly('id', 'created_time'), who))
      },
    })
  async function sendMessage(call: AppCall, who: Who): Promise<Answer> {
    needs(who, 'instagram_business_manage_messages')
    counts(who, 'messages', 100, 1)
    const body = jsonOf(call.body)
    if (!isRecord(body) || Object.keys(body).some((field) => !['recipient', 'message', 'messaging_type', 'tag'].includes(field))) throw wrong('Invalid keys were found in the body')
    const [to, message] = [isRecord(body.recipient) ? String(body.recipient.id ?? '') : '', body.message]
    const talk = talksOf(who).find(({ other }) => instagramPerson(who.account.name, other) === to)
    if (!talk) throw new No(400, 100, '(#100) No matching user found', { subcode: 2534014 })
    const last = talk.all.find(({ isOurs }) => !isOurs)
    if (body.tag !== undefined) throw new No(403, 10, "(#10) Application does not have the 'Human Agent' feature.", { subcode: 2018278 })
    if (!last || last.made <= now().getTime() - DAY) throw new No(403, 10, '(#10) This message is sent outside of allowed window.', { subcode: 2534022 })
    if (!isRecord(message)) throw wrong('Param message is required')
    const { text, attachments } = message
    if (attachments !== undefined) {
      if (text !== undefined || !isRecord(attachments) || attachments.type !== 'image' || !isRecord(attachments.payload)) throw wrong('Invalid attachments')
      const bytes = await fetched(String(attachments.payload.url), () => new No(400, 100, '(#100) Failed to fetch the file from the url.', { subcode: 2018008 }))
      if (!sizeOfJpeg(bytes) && !isPng(bytes)) throw new No(400, 100, '(#100) Upload attachment failure.', { subcode: 2018047 })
      return { status: 200, body: { recipient_id: to, message_id: write(who.account.name, talk.other, '', now().getTime(), true, [{ type: 'image/jpeg', bytes: bytes.length }]).id } }
    }
    if (typeof text !== 'string' || text.trim() === '') throw wrong('Message cannot be empty, must provide valid attachment or text', { subcode: 2534025 })
    // "Message text must be UTF-8 and be a 1000 bytes or less"
    if (Buffer.byteLength(text) > 1_000) throw wrong('Length of param message[text] must be less than or equal to 1000')
    return { status: 200, body: { recipient_id: to, message_id: write(who.account.name, talk.other, text, now().getTime(), true).id } }
  }

  // ── The way through ─────────────────────────────────────────
  /** What stands behind "?", in a form or in JSON: the Graph API takes each of them. */
  async function fieldsOf(call: AppCall, ...known: string[]): Promise<(name: string) => string | undefined> {
    const all = new Map<string, unknown>(call.query)
    const sent = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (sent !== undefined && !isRecord(sent)) throw wrong('The body is no JSON object')
    for (const [name, value] of isRecord(sent) ? Object.entries(sent) : ((await formOf(call)) ?? new Map<string, unknown>())) all.set(name, value)
    all.delete('access_token')
    for (const name of all.keys()) if (!known.includes(name)) throw wrong(`Unexpected parameter ${name}`)
    return (name) => {
      const value = all.get(name)
      return value === undefined || value === null ? undefined : Array.isArray(value) ? value.join(',') : String(value)
    }
  }
  const onlyAsks = ({ query }: AppCall, ...known: string[]): void => {
    for (const name of query.keys()) if (!known.includes(name) && name !== 'access_token') throw wrong(`Unexpected parameter ${name}`)
  }
  const wantedIn = ({ query }: AppCall, ...usual: string[]): Wanted[] => (query.get('fields') ? fieldsIn(query.get('fields')!) : plainly(...usual))
  const pageIn = (call: AppCall, usual: number, most: number, path: string) => {
    const { query } = call
    const rest = new URLSearchParams([...query].filter(([name]) => name !== 'after' && name !== 'access_token'))
    return { limit: query.has('limit') ? Number(query.get('limit')) : null, after: query.get('after'), usual, most, small: call.pageSize, next: `https://${GRAPH}/${VERSION}${path}?${rest}` }
  }
  const secondsIn = (query: URLSearchParams, name: string): number | null => {
    const value = query.get(name)
    if (value === null) return null
    if (!/^\d{1,11}$/.test(value)) throw wrong(`Param ${name} must be a unix timestamp`)
    return Number(value) * SECOND
  }

  async function onAccount(call: AppCall, who: Who, path: string, what: string | null): Promise<Answer> {
    const { method, query } = call
    if (what === null && method === 'GET') {
      onlyAsks(call, 'fields')
      const { account } = who
      const shown = only(wantedIn(call, 'id'), {
        id: () => numbered('27', `scoped/${account.name}`), user_id: () => who.id, username: () => account.name, name: () => account.title, account_type: () => account.kind, biography: () => (account.about === '' ? undefined : account.about), website: () => account.website, profile_picture_url: () => addressOf(`face-${who.id}`, 'image/jpeg'),
        followers_count: () => account.followers, follows_count: () => account.follows, media_count: () => posts.filter(({ by }) => by === account.name).length,
      })
      // the documents have it in a list, and older answers have it as it is
      return { status: 200, body: isFlat ? shown : { data: [shown] } }
    }
    if (what === 'media' && method === 'GET') {
      onlyAsks(call, 'fields', 'limit', 'after', 'since', 'until')
      const [since, until] = [secondsIn(query, 'since') ?? 0, secondsIn(query, 'until') ?? Infinity]
      const all = posts.filter(({ by, made }) => by === who.account.name && made >= since && made <= until && made <= now().getTime() - behind).toSorted((a, b) => b.made - a.made || Number(b.id) - Number(a.id))
      const wanted = wantedIn(call, 'id')
      return { status: 200, body: listed(all, pageIn(call, 25, 100, path), (one) => postShown(one, wanted, who, call)) }
    }
    if (what === 'media' && method === 'POST') return makeContainer(call, who)
    if (what === 'media_publish' && method === 'POST') return publish(call, who)
    if (what === 'content_publishing_limit' && method === 'GET') {
      needs(who, 'instagram_business_content_publish')
      onlyAsks(call, 'fields', 'since')
      return { status: 200, body: { data: [only(wantedIn(call, 'quota_usage'), { quota_usage: () => recent(who).length, config: () => ({ quota_total: 100, quota_duration: 86_400 }) })] } }
    }
    if (what === 'insights' && method === 'GET') return numbersOfAccount(call, who)
    if (what === 'conversations' && method === 'GET') {
      needs(who, 'instagram_business_manage_messages')
      counts(who, 'conversations', 2, 1)
      onlyAsks(call, 'platform', 'user_id', 'fields', 'limit', 'after')
      const wanted = wantedIn(call, 'id', 'updated_time')
      const all = talksOf(who).filter(({ other }) => !query.has('user_id') || instagramPerson(who.account.name, other) === query.get('user_id'))
      return { status: 200, body: listed(all, pageIn(call, 25, 50, path), (one) => talkShown(one, wanted, who, call)) }
    }
    if (what === 'messages' && method === 'POST') return sendMessage(call, who)
    throw new No(400, 2500, `Unknown path components: /${what ?? ''}`)
  }
  function metricsIn(query: URLSearchParams, known: readonly string[]): string[] {
    const wanted = (query.get('metric') ?? '').split(',').filter((one) => one !== '')
    if (wanted.length === 0) throw wrong('The parameter metric is required')
    for (const one of wanted) if (!known.includes(one)) throw wrong(`metric[0] must be one of the following values: ${known.join(', ')}`)
    return wanted
  }
  function numbersOfAccount(call: AppCall, who: Who): Answer {
    needs(who, 'instagram_business_manage_insights')
    const { query } = call
    onlyAsks(call, 'metric', 'period', 'metric_type', 'since', 'until')
    const metrics = metricsIn(query, Object.keys(METRICS_OF_ACCOUNT))
    if (query.get('period') !== 'day') throw wrong('period must be one of the following values: day')
    if (query.get('metric_type') !== 'total_value') throw wrong(`The following metrics (${metrics.join(', ')}) should be specified with parameter metric_type=total_value`)
    const until = secondsIn(query, 'until') ?? now().getTime()
    const since = secondsIn(query, 'since') ?? until - DAY
    if (since > until) throw wrong('since param is not less than until param')
    if (until - since > 30 * DAY) throw wrong('There cannot be more than 30 days (2592000 s) between since and until')
    const days = Math.max(0, Math.round((Math.min(until, now().getTime()) - since) / DAY))
    return { status: 200, body: { data: metrics.map((name) => ({ name, period: 'day', title: METRICS_OF_ACCOUNT[name]!.title, description: '', total_value: { value: METRICS_OF_ACCOUNT[name]!.day * days }, id: `${who.id}/insights/${name}/day` })) } }
  }
  async function onPost(call: AppCall, who: Who, post: Post, path: string, what: string | null): Promise<Answer> {
    const { method, query } = call
    if (what === null && method === 'GET') { onlyAsks(call, 'fields'); return { status: 200, body: postShown(post, wantedIn(call, 'id'), who, call) } }
    if (what === 'comments' && method === 'GET') {
      needs(who, 'instagram_business_manage_comments')
      onlyAsks(call, 'fields', 'limit', 'after')
      const wanted = wantedIn(call, 'timestamp', 'text', 'id')
      return { status: 200, body: listed(firstOf(post), pageIn(call, 25, 50, path), (one) => commentShown(one, wanted, who)) }
    }
    if (what === 'insights' && method === 'GET') {
      needs(who, 'instagram_business_manage_insights')
      onlyAsks(call, 'metric', 'period')
      const metrics = metricsIn(query, Object.keys(METRICS_OF_POST))
      for (const name of metrics) if (!METRICS_OF_POST[name]!.of.includes(post.surface)) throw wrong(`The Media Insights API does not support the ${name} metric for this media product type.`)
      return { status: 200, body: { data: metrics.map((name) => ({ name, period: 'lifetime', values: [{ value: METRICS_OF_POST[name]!.value(post, under(post).length) }], title: METRICS_OF_POST[name]!.title, description: '', id: `${post.id}/insights/${name}/lifetime` })) } }
    }
    // "This api only supports Instagram API with Facebook login only"
    throw notThere(post.id, method)
  }
  async function onComment(call: AppCall, who: Who, one: Comment, what: string | null): Promise<Answer> {
    const { method } = call
    needs(who, 'instagram_business_manage_comments')
    if (what === null && method === 'GET') { onlyAsks(call, 'fields'); return { status: 200, body: commentShown(one, wantedIn(call, 'timestamp', 'text', 'id'), who) } }
    if (what === null && method === 'POST') {
      const field = await fieldsOf(call, 'hide')
      if (!['true', 'false'].includes(field('hide') ?? '')) throw wrong('The parameter hide is required')
      // "Comments made by media object owners on their own media objects will always be displayed"
      if (one.by !== who.account.name) one.isHidden = field('hide') === 'true'
      return { status: 200, body: { success: true } }
    }
    if (what === null && method === 'DELETE') {
      for (const each of comments) if (each.id === one.id || each.answers === one.id) each.isGone = true
      return { status: 200, body: { success: true } }
    }
    if (what === 'replies' && method === 'GET') {
      onlyAsks(call, 'fields', 'limit', 'after')
      const wanted = wantedIn(call, 'timestamp', 'text', 'id')
      return { status: 200, body: listed(comments.filter(({ answers, isGone, made }) => answers === one.id && !isGone && made <= now().getTime() - behind).toSorted((a, b) => a.made - b.made), pageIn(call, 25, 50, `/${one.id}/replies`), (each) => commentShown(each, wanted, who)) }
    }
    if (what === 'replies' && method === 'POST') {
      const message = (await fieldsOf(call, 'message'))('message') ?? ''
      if (message.trim() === '') throw wrong('The parameter message is required')
      // the same bounds as for a text of a comment in the app: https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-media/comments
      if (message.length > 300) throw wrong('The comment is too long. It can have at most 300 characters.')
      if (one.isHidden) throw wrong('You cannot reply to hidden comments.')
      if (restricted.has(who.account.name)) throw new No(400, 25, 'The Instagram account is restricted.', { subcode: 2207050 })
      const post = posts.find(({ id }) => id === one.post)!
      // "replies to a reply will be added to the top-level comment"
      return { status: 200, body: { id: say(post, who.account.name, message, now().getTime(), { answers: one.answers ?? one.id }).id } }
    }
    throw notThere(one.id, method)
  }

  async function answer(call: AppCall): Promise<Answer> {
    const path = call.path.replace(/^\/v\d+\.\d+(?=\/)/, '')
    if (call.path === path) throw new No(400, 2500, 'Unknown path components: the version is missing')
    if (!call.path.startsWith(`/${VERSION}/`)) throw new No(400, 2635, `(#2635) You are calling a version of the API that is not ${VERSION}.`)
    const who = whoIs(call)
    needs(who)
    counts(who, 'all', 4_800, 86_400)
    const { id, what = null } = partsOf(path, '/{id}/{what}') ?? { ...partsOf(path, '/{id}') }
    if (id === undefined) throw new No(400, 2500, 'Unknown path components')
    if (id === 'me' || id === who.id) return onAccount(call, who, path, what)
    const post = posts.find((one) => one.id === id && one.by === who.account.name)
    if (post) return onPost(call, who, post, path, what)
    const comment = comments.find((one) => one.id === id && !one.isGone && posts.some((each) => each.id === one.post && each.by === who.account.name))
    if (comment) return onComment(call, who, comment, what)
    const container = containers.find((one) => one.id === id && one.by === who.account.name)
    if (container && what === null && call.method === 'GET') {
      onlyAsks(call, 'fields')
      return { status: 200, body: only(wantedIn(call, 'id'), { id: () => container.id, status_code: () => stateOf(container), status: () => (stateOf(container) === 'ERROR' ? container.fails! : `${stateOf(container)}: made-up`) }) }
    }
    const talk = talksOf(who).find((one) => one.id === id)
    if (talk && what === null && call.method === 'GET') { needs(who, 'instagram_business_manage_messages'); onlyAsks(call, 'fields'); return { status: 200, body: talkShown(talk, wantedIn(call, 'id', 'updated_time'), who, call) } }
    const message = messages.find((one) => one.id === id && one.account === who.account.name)
    if (message && what === null && call.method === 'GET') { needs(who, 'instagram_business_manage_messages'); onlyAsks(call, 'fields'); return { status: 200, body: messageShown(message, wantedIn(call, 'id', 'created_time'), who) } }
    throw notThere(id, call.method)
  }

  // ── The sign-in ─────────────────────────────────────────────
  /** A code gives an access for an hour: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login */
  async function forCode(call: AppCall): Promise<Answer> {
    const { status, body } = await signIn.token(call)
    const said = body as Record<string, unknown>
    if (status !== 200) return { status: 400, body: { error_type: 'OAuthException', code: 400, error_message: said.error === 'invalid_client' ? 'Invalid platform app' : 'Matching code was not found or was already used' } }
    const found = signIn.who({ headers: { authorization: `Bearer ${String(said.access_token)}` } })
    const person = typeof found === 'string' ? null : found.person
    const shown = { access_token: said.access_token, user_id: numbered('27', `scoped/${OF_PERSON[person?.key ?? ''] ?? 'nobody'}`), permissions: String(said.scope) }
    return { status: 200, body: isFlat ? shown : { data: [shown] } }
  }
  /** One for an hour becomes one for 60 days, and that is renewed with itself after a day at the earliest. */
  function long(call: AppCall, isRenewal: boolean): Answer {
    const { query } = call
    const token = query.get('access_token') ?? ''
    if (query.get('grant_type') !== (isRenewal ? 'ig_refresh_token' : 'ig_exchange_token')) throw new No(400, 100, 'Invalid parameter', { type: 'IGApiException' })
    if (!isRenewal && query.get('client_secret') !== DEV_INSTAGRAM.clientSecret) throw new No(400, 101, 'Error validating client secret.')
    const found = signIn.grants.look(token)
    if (typeof found === 'string') throw found === 'expired' ? over(463, 'Session has expired. The current time is later than its end.') : over(460, 'The session has been invalidated.')
    const since = given.get(token)
    if (isRenewal && (since === undefined || since > now().getTime() - DAY)) throw new No(400, 100, 'The access token is not long-lived, or is younger than 24 hours.', { type: 'IGApiException' })
    const value = signIn.grants.issue(null, found.grant, LONG_SECONDS)
    given.set(value, now().getTime())
    return { status: 200, body: { access_token: value, token_type: 'bearer', expires_in: LONG_SECONDS } }
  }

  const refused = ({ status, code, message, more: { type = 'OAuthException', subcode, title, words, mayPass = false }, headers }: No): Answer => ({ status, headers, body: { error: { message, type, code, ...(subcode !== undefined && { error_subcode: subcode }), is_transient: mayPass, ...(title !== undefined && { error_user_title: title, error_user_msg: words ?? message }), fbtrace_id: 'AmadeUpTrace' } } })
  reset()
  const nameOf = (value: string): string => {
    const name = OF_PERSON[value] ?? value
    if (!ACCOUNTS.some((one) => one.name === name)) throw new BadCommand(`there is no account ${JSON.stringify(value.slice(0, 60))}: there is ${ACCOUNTS.map((one) => one.name).join(', ')}`)
    return name
  }
  const postOf = (value: unknown): Post => {
    const found = posts.find((one) => one.id === value || linkOf(one) === value || (typeof value === 'string' && value.length > 3 && one.text.startsWith(value)))
    if (!found) throw new BadCommand(`there is no post ${JSON.stringify(String(value).slice(0, 60))}`)
    return found
  }
  const seconds = (input: Input): number => {
    onlyFields(input, 'seconds')
    if (typeof input.seconds !== 'number' || !Number.isInteger(input.seconds) || input.seconds < 0 || input.seconds > 3_600) throw new BadCommand('seconds is a whole number from 0 to 3600')
    return input.seconds * SECOND
  }
  const timesIn = (input: Input): number => {
    const times = input.times ?? 1
    if (typeof times !== 'number' || !Number.isInteger(times) || times < 1 || times > 2_000) throw new BadCommand('times is a whole number from 1 to 2000')
    return times
  }
  return {
    name: 'instagram',
    label: 'Instagram: posts, comments, messages and numbers of a business account',
    hosts: [PAGE, CODES, GRAPH],
    async handle(call) {
      // a picture that stands in the open, for a check that needs one
      if (call.host === PAGE && call.path === '/made-up/picture.jpg') return { status: 200, headers: { 'content-type': 'image/jpeg' }, body: jpegOf(1_080, 1_080) }
      if (call.host === PAGE) return call.path === '/oauth/authorize' && call.method === 'GET' ? signIn.authorize(call) : { status: 404, body: '' }
      if (call.host === CODES) return call.path === '/oauth/access_token' && call.method === 'POST' ? forCode(call) : { status: 404, body: '' }
      try {
        if (call.method === 'GET' && (call.path === '/access_token' || call.path === '/refresh_access_token')) return long(call, call.path === '/refresh_access_token')
        return await answer(call)
      } catch (error) {
        if (error instanceof No) return refused(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return refused(tooMany(retryAfter))
      if (kind === 'error_500') return refused(new No(500, 2, 'An unexpected error has occurred. Please retry your request later.', { mayPass: true }))
      signIn.end({ headers: { authorization: `Bearer ${tokenOf(call)}` } })
      return refused(over(463, 'Session has expired. The current time is later than its end.'))
    },
    state: () => ({
      posts: posts.map((post) => ({ post: post.id, by: post.by, text: post.text, kind: post.kind, with_ai: post.withAi, link: linkOf(post), files: post.pieces.map(({ kind, bytes, shows }) => ({ kind, bytes, shows })) })),
      comments: comments.filter(({ isGone }) => !isGone).map(({ id, post, by, text, answers, isHidden }) => ({ comment: id, post, by, text, answers, is_hidden: isHidden })),
      messages: messages.map(({ id, account, with: other, isOurs, text, files }) => ({ message: id, account, with: other, person: instagramPerson(account, other), is_ours: isOurs, text, files: files.length })),
      containers: containers.map(({ id, by, kind, post, isPart }) => ({ container: id, by, kind, is_part: isPart, post })), sign_ins: signIn.state(),
    }),
    signIns: () => ({ ...signIn.signIns(), api: `${at(GRAPH)}/${VERSION}`, authorize: `${at(PAGE)}/oauth/authorize`, accounts: Object.fromEntries(Object.entries(OF_PERSON).map(([person, name]) => [person, `@${name}`])), numbers: Object.fromEntries(ACCOUNTS.map(({ name }) => [`@${name}`, instagramAccount(name)])) }),
    guide: {
      follows: [`${DOCS}/instagram-api-with-instagram-login/business-login`, `${DOCS}/content-publishing`, `${DOCS}/instagram-graph-api/reference/ig-user/media`, `${DOCS}/instagram-graph-api/reference/ig-media`, `${DOCS}/instagram-graph-api/reference/ig-media/insights`, `${DOCS}/instagram-graph-api/reference/ig-user/insights`, `${DOCS}/comment-moderation`, `${DOCS}/instagram-api-with-instagram-login/messaging-api`, `${DOCS}/instagram-api-with-instagram-login/conversations-api`, `${DOCS}/instagram-graph-api/reference/error-codes`],
      read: '2026-12-30',
      notPlayed: ['the sign-in with an account of Facebook, and what only that one opens: deleting a post, mentions, words behind #, other accounts', 'stories, live videos, shops, advertisements and posts of several accounts', 'webhooks: a new comment and a new message are found by asking', 'the longer time to answer for a person ("Human Agent"), which Instagram gives a program only after a look at it'],
      refusals: [
        { what: 'A right that the sign-in does not have', answer: '403 with code 10', document: `${DOCS}/instagram-api-with-instagram-login/business-login` },
        { what: 'An access that is over, or was taken away', answer: '400 with code 190', document: `${DOCS}/instagram-api-with-instagram-login/business-login` },
        { what: 'Renewing an access before it is a day old', answer: '400', document: `${DOCS}/reference/refresh_access_token` },
        { what: 'A picture that is no JPEG, larger than 8 MiB, or narrower than 4:5 or wider than 1.91:1', answer: '400 with 36001, 36000 and 36003', document: `${DOCS}/instagram-graph-api/reference/error-codes` },
        { what: 'A picture at an address that nobody outside can open', answer: '400 with 9004 and 2207052', document: `${DOCS}/content-publishing` },
        { what: 'The same for the picture of a message', answer: '400 with 100 and 2018008', document: 'https://developers.facebook.com/docs/messenger-platform/error-codes/' },
        { what: 'A text of more than 2,200 signs, 30 words with # or 20 names', answer: '400 with 36004, 100 and 2207040', document: `${DOCS}/instagram-graph-api/reference/ig-user/media` },
        { what: 'Making a post of a video that Instagram still works on', answer: '400 with 9007 and 2207027', document: `${DOCS}/content-publishing` },
        { what: 'More than 100 posts in 24 hours', answer: '400 with 9 and 2207042', document: `${DOCS}/content-publishing` },
        { what: 'An answer to a comment that is hidden', answer: '400', document: `${DOCS}/instagram-graph-api/reference/ig-comment/replies` },
        { what: 'A message more than 24 hours after the last one of the person', answer: '403 with 10 and 2534022', document: `${DOCS}/instagram-api-with-instagram-login/messaging-api` },
        { what: 'Numbers over more than 30 days', answer: '400', document: `${DOCS}/instagram-graph-api/reference/ig-user/insights` },
        { what: 'Asking for conversations more than twice in a second', answer: '400 with code 4', document: 'https://developers.facebook.com/docs/graph-api/overview/rate-limiting' },
      ],
    },
    commands: {
      comment: {
        takes: '{ post, text, as?, answers?, times? } somebody comments: { "post": "Our lamp Luna", "text": "How much is it?", "as": "kim" }. post: its number, its address or how its text begins. answers: the number of a comment. times: so many of them',
        run(input: Input) {
          onlyFields(input, 'post', 'text', 'as', 'answers', 'times')
          const [post, text, times] = [postOf(input.post), textIn(input, 'text'), timesIn(input)]
          const made = Array.from({ length: times }, (_, index) => say(post, nameOf(textIn(input, 'as', 'kim')), times === 1 ? text : `${text} (${index + 1})`, now().getTime(), { answers: maybeText(input, 'answers') ?? null }))
          return { comment: made[0]!.id, post: post.id }
        },
      },
      message: {
        takes: '{ text, as?, to?, times? } somebody writes a message: { "text": "Hello", "as": "kim", "to": "mia" }',
        run(input: Input) {
          onlyFields(input, 'text', 'as', 'to', 'times')
          const [times, to, as] = [timesIn(input), nameOf(textIn(input, 'to', 'mia')), nameOf(textIn(input, 'as', 'kim'))]
          const made = Array.from({ length: times }, (_, index) => write(to, as, times === 1 ? textIn(input, 'text') : `${textIn(input, 'text')} (${index + 1})`, now().getTime()))
          return { message: made[0]!.id, person: instagramPerson(to, as) }
        },
      },
      post: {
        takes: '{ text, as?, times? } an account writes a post in the app: { "text": "News", "as": "mia" }. times: so many of them',
        run(input: Input) {
          onlyFields(input, 'text', 'as', 'times')
          const times = timesIn(input)
          const made = Array.from({ length: times }, (_, index) => add(nameOf(textIn(input, 'as', 'mia')), times === 1 ? textIn(input, 'text') : `${textIn(input, 'text')} (${index + 1})`, now().getTime()))
          return { post: made[0]!.id, link: linkOf(made[0]!) }
        },
      },
      delete_post: { takes: '{ "post": number } a person deletes a post in the app', run(input: Input) { onlyFields(input, 'post'); const gone = postOf(input.post); posts = posts.filter((one) => one !== gone) } },
      works_on_videos_for: { takes: '{ "seconds": 30 } so long Instagram works on a video before it can be posted', run: (input: Input) => { worksFor = seconds(input) } },
      works_on_pictures_for: { takes: '{ "seconds": 20 } the same for a picture', run: (input: Input) => { picturesFor = seconds(input) } },
      holds_for: { takes: '{ "seconds": 0 } so long a post that was made ready can be published. Usually a day', run: (input: Input) => { holdsFor = seconds(input) - 1 } },
      publish_fails: { takes: '{ "with": "2207001" } what everybody hears who publishes from now on: a code of a failure. Without it, it works', run: (input: Input) => { onlyFields(input, 'with'); publishFails = maybeText(input, 'with') ?? null } },
      videos_break: { takes: '{ "with": "2207026" } what comes of every video from now on: a code of a failure. Without it, they are good', run: (input: Input) => { onlyFields(input, 'with'); breaks = maybeText(input, 'with') ?? null } },
      lists_are_behind: { takes: '{ "seconds": 20 } so long a new post, comment or message is in no list', run: (input: Input) => { behind = seconds(input) } },
      flat_answers: { takes: '{ "on": true } the access and the account stand in the answer as they are, and not in a list', run: (input: Input) => { onlyFields(input, 'on'); isFlat = input.on === true } },
      posts_left: { takes: '{ "left": 0 } so many posts are left today. Without it, 100 in a day', run: (input: Input) => { onlyFields(input, 'left'); if (input.left !== undefined && (typeof input.left !== 'number' || !Number.isInteger(input.left) || input.left < 0)) throw new BadCommand('left is a whole number'); left = (input.left as number | undefined) ?? null } },
      restrict: { takes: '{ "account": "mia" } Instagram lets this account write nothing until its owner has looked at something in the app', run: (input: Input) => { onlyFields(input, 'account'); restricted.add(nameOf(textIn(input, 'account'))) } },
      ...signIn.commands,
    },
    messages: () => messages.toSorted((a, b) => a.made - b.made).slice(-20).map(({ made, account, with: other, isOurs, text }) => ({ at: new Date(made).toISOString(), from: `@${isOurs ? account : other}`, place: 'Instagram, a message', text })),
    account: (person: Person) => signIn.account(person),
    reset,
  }
}
/** Everybody who can sign in here, for a test. */
export const INSTAGRAM_PEOPLE = [...PEOPLE.map(({ key }) => key), ...CUSTOMERS.map(({ key }) => key)].filter((key) => OF_PERSON[key] !== undefined)
