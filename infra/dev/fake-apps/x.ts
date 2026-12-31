/**
 * A made-up X (APP-2, #2147): the accounts of Fabrikam, of Globex and of a few customers, posts, mentions, messages, lists, pictures and videos.
 *
 * X answers 200 also when it shows nothing, and says why in `errors`. It counts signs in a way of its own, writes short addresses in place of links, and
 * takes a key against repeats only as well as it can. This copy does the same. Sources: `guide` at the end of this file. Where a document leaves
 * something open, the code says `Not documented` and takes the stricter way.
 */
import { createHash } from 'node:crypto'
import { BadCommand, bearerOf, formOf, isRecord, jsonOf, mediaType, onlyFields, partsOf, PEOPLE, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { CUSTOMERS, cursorOf, DeskSignIn, deskToken, fromCursor, inSeconds, plainText, sizeOf } from './desk.ts'

const DOCS = 'https://docs.x.com'
const [API, SITE] = ['api.x.com', 'x.com']
const [SECOND, MINUTE, HOUR, DAY] = [1_000, 60_000, 3_600_000, 86_400_000]
const MB = 1_000_000

export const DEV_X = { clientId: 'made-up-x-client', clientSecret: 'made-up-x-secret' } as const
export const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access', 'media', 'dm.read', 'dm.write', 'list.read', 'list.write'] as const
type Scope = (typeof X_SCOPES)[number]
export const xToken = (person: string): string => deskToken('x', person)

const digest = (text: string): Buffer => createHash('sha256').update(text).digest()

interface Account {
  handle: string; name: string; about: string; place?: string; website?: string; followers: number; since: string; verified: 'none' | 'blue' | 'business' | 'government'
  /** Pays for longer posts. */
  pays?: boolean
  /** Shows its posts only to those whom it lets in. */
  isPrivate?: boolean
  /** X has closed it. */
  isLocked?: boolean
  /** Takes messages only from accounts that it follows. */
  takesNoMessages?: boolean
  /** Has blocked every account of Fabrikam. */
  hasBlocked?: boolean
}
const ACCOUNTS: readonly Account[] = [
  { handle: 'fabrikam', name: 'Fabrikam', about: 'Lamps and tables that are repaired and not thrown away.', place: 'Köln', website: 'https://fabrikam.test/', followers: 4_120, since: '2015-03-02T09:00:00.000Z', verified: 'none' },
  { handle: 'fabrikam_help', name: 'Fabrikam Help', about: 'Questions about your lamp? We answer.', place: 'Köln', followers: 310, since: '2019-06-01T09:00:00.000Z', verified: 'blue', pays: true },
  { handle: 'eddie_edits', name: 'Eddie Editor', about: 'Only for friends.', followers: 12, since: '2020-01-01T10:00:00.000Z', verified: 'none', isPrivate: true },
  { handle: 'victor_views', name: 'Victor Viewer', about: '', followers: 0, since: '2021-01-01T10:00:00.000Z', verified: 'none', isLocked: true },
  { handle: 'globex_test', name: 'Globex', about: 'Something else.', followers: 95, since: '2016-01-01T10:00:00.000Z', verified: 'business' },
  { handle: 'northwind_lamps', name: 'Northwind Lamps', about: 'Lamps & more <3', place: 'Hamburg', website: 'https://northwind.test/', followers: 18_400, since: '2012-05-04T08:00:00.000Z', verified: 'business' },
  { handle: 'kim_kunde', name: 'Kim Kunde', about: 'Reads at night.', followers: 48, since: '2018-02-03T10:00:00.000Z', verified: 'none' },
  // the same name, another account
  { handle: 'kimkunde2', name: 'Kim Kunde', about: 'Northwind, buying.', followers: 7, since: '2022-02-03T10:00:00.000Z', verified: 'none' },
  { handle: 'una_oneill', name: "Una O'Neill", about: '', followers: 230, since: '2014-02-03T10:00:00.000Z', verified: 'blue', takesNoMessages: true },
  { handle: 'percy_100', name: 'Percy 100%_*', about: 'مرحبا', followers: 3, since: '2023-02-03T10:00:00.000Z', verified: 'none', isPrivate: true, hasBlocked: true },
]
const OF_PERSON: Readonly<Record<string, string>> = { olivia: 'fabrikam', mia: 'fabrikam', adam: 'fabrikam_help', eddie: 'eddie_edits', victor: 'victor_views', grace: 'globex_test', gus: 'globex_test', gina: 'globex_test', nora: 'fabrikam', kim: 'kim_kunde', kim2: 'kimkunde2', una: 'una_oneill', percy: 'percy_100', otto: 'northwind_lamps' }
/** The number of an account, the same after each start. */
export const xAccount = (handle: string): string => String(1_000_000_000 + (digest(`x/${handle}`).readUInt32BE(0) % 900_000_000))
const accountOf = (id: string): Account | undefined => ACCOUNTS.find(({ handle }) => xAccount(handle) === id)

interface Media { id: string; key: string; by: string; category: string; type: string; total: number; parts: Map<number, Uint8Array>; bytes: number | null; readyAt: number; isBroken: boolean; shows: string | null }
interface Post { id: string; by: string; text: string; made: number; answers: string | null; quotes: string | null; reposts: string | null; talk: string; media: string[]; whoAnswers: string; withAi: boolean; isPaid: boolean; seen: { views: number; likes: number; saved: number; links: number; profile: number }; isGone: boolean }
interface Message { id: string; from: string; to: string; text: string; made: number; media: string | null }
interface List { id: string; owner: string; name: string; isPrivate: boolean; members: string[]; followers: number }
interface Problem { title: string; detail: string; type: string; status?: number; [more: string]: unknown }

const problem = (kind: string | null): string => (kind === null ? 'about:blank' : `https://api.x.com/2/problems/${kind}`)
/** https://docs.x.com/fundamentals/response-codes-and-errors */
class No extends Error {
  constructor(readonly status: number, readonly kind: string | null, readonly title: string, detail: string, readonly more: Record<string, unknown> = {}, readonly headers: Record<string, string> = {}) { super(detail) }
}
const badRequest = (message: string, parameters: Record<string, string[]> = {}) => new No(400, 'invalid-request', 'Invalid Request', 'One or more parameters to your request was invalid.', { errors: [{ message, parameters }] })
const forbidden = (detail: string) => new No(403, null, 'Forbidden', detail)
const notThere = (kind: string, parameter: string, value: string): Problem => ({ value, detail: `Could not find ${kind} with ${parameter}: [${value}].`, title: 'Not Found Error', resource_type: kind, parameter, resource_id: value, type: problem('resource-not-found') })
const notShown = (kind: string, parameter: string, value: string): Problem => ({ value, detail: `Sorry, you are not authorized to see the ${kind} with ${parameter}: [${value}].`, title: 'Authorization Error', resource_type: kind, parameter, resource_id: value, section: 'data', type: problem('not-authorized-for-resource') })
const locked = (parameter: string, value: string): Problem => ({ value, detail: `User has been suspended: [${value}].`, title: 'Forbidden', resource_type: 'user', parameter, resource_id: value, type: problem('resource-not-found') })

/** Each link counts 23, each emoji 2, and what is outside of four ranges 2: https://docs.x.com/fundamentals/counting-characters */
export function xSigns(text: string): number {
  let rest = text.normalize('NFC')
  let signs = 0
  rest = rest.replace(/https?:\/\/\S+/g, () => { signs += 23; return '' })
  rest = rest.replace(/(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)/gu, () => { signs += 2; return '' })
  for (const sign of rest) {
    const code = sign.codePointAt(0)!
    signs += code <= 4351 || (code >= 8192 && code <= 8205) || (code >= 8208 && code <= 8223) || (code >= 8242 && code <= 8247) ? 1 : 2
  }
  return signs
}
const shortOf = (address: string): string => `https://t.co/${digest(address).toString('base64url').replace(/[-_]/g, 'x').slice(0, 10)}`
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const numberIs = (text: string): boolean => /^\d{1,19}$/.test(text)

const POST_FIELDS = ['article', 'article_title', 'attachments', 'card_uri', 'community_id', 'context_annotations', 'conversation_id', 'created_at', 'display_text_range', 'edit_controls', 'entities', 'geo', 'id', 'lang', 'author_id', 'non_public_metrics', 'note_post', 'organic_metrics', 'paid_partnership', 'possibly_sensitive', 'promoted_metrics', 'public_metrics', 'referenced_posts', 'reply_settings', 'source', 'text', 'withheld', 'in_reply_to_user_id']
const USER_FIELDS = ['created_at', 'description', 'entities', 'id', 'is_identity_verified', 'location', 'name', 'pinned_post_id', 'profile_image_url', 'protected', 'public_metrics', 'subscription_type', 'url', 'username', 'verified', 'verified_type', 'withheld']
const MEDIA_FIELDS = ['alt_text', 'duration_ms', 'height', 'media_key', 'preview_image_url', 'public_metrics', 'type', 'url', 'variants', 'width']
const LIST_FIELDS = ['created_at', 'description', 'follower_count', 'id', 'member_count', 'name', 'private', 'owner_id']
const EVENT_FIELDS = ['attachments', 'created_at', 'dm_conversation_id', 'entities', 'event_type', 'id', 'text', 'sender_id', 'participant_ids', 'referenced_posts']
const EXPANSIONS = ['author_id', 'attachments.media_keys', 'referenced_posts.id', 'in_reply_to_user_id', 'entities.mentions.username', 'sender_id', 'participant_ids', 'owner_id']
const PICTURES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
const TOKEN = 'the made-up token of a page'

function typeOfBytes(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.slice(0, 16)).toString('latin1')
  if (head.startsWith('\x89PNG')) return 'image/png'
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (head.startsWith('GIF8')) return 'image/gif'
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp'
  return head.slice(4, 8) === 'ftyp' ? (head.slice(8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4') : null
}

export function createX(around: Around): AppService {
  const { now, limits, at } = around
  const signIn = new DeskSignIn(now, { system: 'x', title: 'X', clientId: DEV_X.clientId, clientSecret: DEV_X.clientSecret, scopes: X_SCOPES, between: ' ', lasts: 7_200, replacesRefresh: true, needsChallenge: true, itself: null })
  let [posts, media, messages, lists]: [Post[], Media[], Message[], List[]] = [[], [], [], []]
  let keys = new Map<string, { body: string; answer: Answer; at: number }>()
  let [count, credits, isWriteOnly, forgetsKeys, takesNobody, behind, worksFor]: [number, number | null, boolean, boolean, boolean, number, number] = [0, null, false, false, false, 0, 0]

  /** Numbers grow with the time, as at X: https://docs.x.com/fundamentals/x-ids */
  const nextId = (when = now().getTime()): string => String(((BigInt(when) - 1_288_834_974_657n) << 22n) + BigInt(count++ % 4_096))
  const threadOf = (id: string | null): string | null => (id === null ? null : (posts.find((one) => one.id === id)?.talk ?? null))
  function add(by: string, text: string, made: number, more: Partial<Post> = {}): Post {
    const id = nextId(made)
    const post: Post = { id, by, text, made, answers: null, quotes: null, reposts: null, media: [], whoAnswers: 'everyone', withAi: false, isPaid: false, seen: { views: 0, likes: 0, saved: 0, links: 0, profile: 0 }, isGone: false, ...more, talk: threadOf(more.answers ?? null) ?? id }
    posts.push(post)
    return post
  }

  /** What accounts call themselves by now. */
  const names = new Map<string, string>()
  function reset(): void {
    signIn.reset()
    names.clear()
    ;[posts, media, messages, lists, keys] = [[], [], [], [], new Map()]
    ;[count, credits, isWriteOnly, forgetsKeys, takesNobody, behind, worksFor] = [0, null, false, false, false, 0, 0]
    const start = now().getTime()
    const [ours, help, kim, una, north, percy, victor] = ['fabrikam', 'fabrikam_help', 'kim_kunde', 'una_oneill', 'northwind_lamps', 'percy_100', 'victor_views'].map(xAccount) as [string, string, string, string, string, string, string]
    add(ours, 'Old news of last summer #lamps', start - 60 * DAY, { seen: { views: 900, likes: 12, saved: 1, links: 0, profile: 0 } })
    const news = add(ours, 'Our lamp Luna can be repaired at home: https://fabrikam.test/luna/repair?from=x&lang=en #lamps', start - 5 * DAY, { seen: { views: 1_830, likes: 41, saved: 6, links: 77, profile: 19 } })
    add(kim, '@fabrikam does it also fit the old Luna?', start - 5 * DAY + 2 * HOUR, { answers: news.id })
    add(una, `@fabrikam My lamp arrived broken & nobody answers 😡 <3 weeks`, start - 2 * DAY, { seen: { views: 210, likes: 3, saved: 0, links: 0, profile: 0 } })
    add(north, 'Lamps for every room #lamps', start - 3 * DAY)
    add(kim, 'RT @northwind_lamps: Lamps for every room #lamps', start - 3 * DAY + HOUR, { reposts: posts.at(-1)!.id })
    add(percy, 'Nobody else reads this #lamps', start - DAY)
    add(victor, 'Written before the account was closed', start - DAY)
    add(help, 'We are here from Monday to Friday.', start - 4 * DAY)
    messages.push({ id: nextId(start - 2 * HOUR), from: kim, to: ours, text: 'Hello, where is my order?', made: start - 2 * HOUR, media: null }, { id: nextId(start - 40 * DAY), from: kim, to: ours, text: 'Too old to be shown', made: start - 40 * DAY, media: null })
    lists.push(
      { id: nextId(start - 90 * DAY), owner: ours, name: 'Press', isPrivate: false, members: [north], followers: 4 }, { id: nextId(start - 80 * DAY), owner: ours, name: 'Customers to look after', isPrivate: true, members: [kim, una], followers: 0 },
      { id: nextId(start - 70 * DAY), owner: north, name: 'Lamps', isPrivate: false, members: [ours], followers: 31 }, { id: nextId(start - 70 * DAY), owner: north, name: 'Secret', isPrivate: true, members: [], followers: 0 },
    )
  }

  // ── What a call asks for ─────────────────────────────────────
  function queryOf(call: AppCall, ...known: string[]): (name: string) => string | null {
    const names = [...call.query.keys()]
    const unknown = names.find((name) => !known.includes(name))
    if (unknown !== undefined) throw badRequest(`The query parameter [${unknown}] is not one of [${known.join(',')}]`, { [unknown]: [call.query.get(unknown)!] })
    const twice = names.find((name, index) => names.indexOf(name) !== index)
    if (twice !== undefined) throw badRequest(`The query parameter [${twice}] can be there once`, { [twice]: call.query.getAll(twice) })
    for (const [name, value] of call.query) if (value === '') throw badRequest(`The \`${name}\` query parameter value can not be empty`, { [name]: [''] })
    return (name) => call.query.get(name)
  }
  const choice = (value: string | null, name: string, all: readonly string[]): string[] => {
    const wanted = value === null ? [] : value.split(',')
    const wrong = wanted.find((one) => !all.includes(one))
    if (wrong !== undefined) throw badRequest(`The \`${name}\` query parameter value [${wrong}] is not one of [${all.join(',')}]`, { [name]: [value!] })
    return wanted
  }
  const SHAPE = ['post.fields', 'user.fields', 'media.fields', 'expansions']
  interface Shape { post: string[]; user: string[]; media: string[]; expand: string[] }
  const shapeOf = (q: (name: string) => string | null): Shape => ({ post: choice(q('post.fields'), 'post.fields', POST_FIELDS), user: choice(q('user.fields'), 'user.fields', USER_FIELDS), media: choice(q('media.fields'), 'media.fields', MEDIA_FIELDS), expand: choice(q('expansions'), 'expansions', EXPANSIONS) })
  function timeOf(value: string | null, name: string): number | null {
    if (value === null) return null
    // "YYYY-MM-DDTHH:mm:ssZ (ISO 8601/RFC 3339)"
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) || Number.isNaN(Date.parse(value))) throw badRequest(`The \`${name}\` query parameter value [${value}] is not a time as YYYY-MM-DDTHH:mm:ssZ`, { [name]: [value] })
    return Date.parse(value)
  }
  function page<One>(all: readonly One[], call: AppCall, q: (name: string) => string | null, { least = 1, usual = 100, most = 100, token = 'pagination_token' } = {}): { part: One[]; meta: (first?: string, last?: string) => Record<string, unknown> } {
    const size = sizeOf(q('max_results'), usual, most)
    if (size === null || size < least) throw badRequest(`The \`max_results\` query parameter value [${q('max_results')}] is not between ${least} and ${most}`, { max_results: [q('max_results')!] })
    const from = q(token) === null ? 0 : fromCursor(q(token)!)
    if (from === null) throw badRequest(`The \`${token}\` query parameter value is not valid`, { [token]: [TOKEN] })
    const part = all.slice(from, from + Math.min(size, call.pageSize ?? size))
    const next = from + part.length
    return { part, meta: (first, last) => ({ ...(first !== undefined && { newest_id: first, oldest_id: last }), result_count: part.length, ...(next < all.length && { next_token: cursorOf(next) }), ...(from > 0 && { previous_token: cursorOf(Math.max(0, from - size)) }) }) }
  }

  // ── What X shows ───────────────────────────────────────────
  const mayRead = (reader: string, by: string): boolean => reader === by || accountOf(by)?.isPrivate !== true
  function userShown(id: string, fields: readonly string[]): Record<string, unknown> {
    const { handle, name: first, about, place, website, followers, since, verified, pays = false, isPrivate = false } = accountOf(id)!
    const name = names.get(id) ?? first
    const all: Record<string, unknown> = {
      created_at: since, description: escaped(about), protected: isPrivate, verified_type: verified, verified: verified !== 'none', subscription_type: pays ? 'Premium' : 'None', ...(place !== undefined && { location: place }),
      url: website === undefined ? '' : shortOf(website), ...(website !== undefined && { entities: { url: { urls: [{ start: 0, end: 23, url: shortOf(website), expanded_url: website, display_url: website.replace(/^https?:\/\//, '') }] } } }),
      public_metrics: { followers_count: followers, following_count: 1, post_count: posts.filter((one) => one.by === id && !one.isGone).length, listed_count: lists.filter(({ members }) => members.includes(id)).length },
    }
    return { id, name, username: handle, ...Object.fromEntries(Object.entries(all).filter(([field]) => fields.includes(field))) }
  }
  const mediaNamed = (key: string): Media => media.find((one) => one.id === key)!
  const kindOfMedia = ({ category, type }: Media): string => (type.startsWith('video/') ? 'video' : category === 'tweet_gif' ? 'animated_gif' : 'photo')
  function postShown(post: Post, { post: fields }: Shape, reader: string): Record<string, unknown> {
    const { id, by, text, made, answers, quotes, reposts, talk, seen } = post
    const links = [...text.matchAll(/https?:\/\/[^\s<>"]+/g)].map(([address]) => ({ url: shortOf(address), expanded_url: address, display_url: address.replace(/^https?:\/\//, '').slice(0, 26) }))
    const own = `https://x.com/${accountOf(by)!.handle}/status/${id}`
    const files = post.media.map((one, index) => ({ url: shortOf(`${own}/files`), expanded_url: `${own}/${kindOfMedia(mediaNamed(one)) === 'video' ? 'video' : 'photo'}/${index + 1}`, display_url: 'pic.x.com', media_key: mediaNamed(one).key }))
    let whole = escaped(links.reduce((before, { url, expanded_url: address }) => before.replace(address, url), text))
    if (files.length > 0) whole += ` ${files[0]!.url}`
    const isLong = xSigns(text) > 280
    const entities = { ...(links.length + files.length > 0 && { urls: [...links, ...files] }), mentions: [...text.matchAll(/@([A-Za-z0-9_]{1,20})/g)].map(([, username]) => ({ username })) }
    const about = [...(answers === null ? [] : [{ type: 'replied_to', id: answers }]), ...(quotes === null ? [] : [{ type: 'quoted', id: quotes }]), ...(reposts === null ? [] : [{ type: 'retweeted', id: reposts }])]
    const all: Record<string, unknown> = {
      author_id: by, conversation_id: talk, created_at: new Date(made).toISOString(), lang: /[äöüß]|\b(?:und|der|die|das|ist)\b/i.test(text) ? 'de' : 'en', reply_settings: post.whoAnswers, entities,
      ...(about.length > 0 && { referenced_posts: about }), ...(post.media.length > 0 && { attachments: { media_keys: post.media.map((one) => mediaNamed(one).key) } }),
      ...(isLong && { note_post: { text: whole, entities } }),
      public_metrics: { repost_count: posts.filter((one) => one.reposts === id && !one.isGone).length, reply_count: posts.filter((one) => one.answers === id && !one.isGone).length, like_count: seen.likes, quote_count: posts.filter((one) => one.quotes === id && !one.isGone).length, bookmark_count: seen.saved, impression_count: seen.views },
      ...(by === reader && made > now().getTime() - 30 * DAY && { non_public_metrics: { impression_count: seen.views, url_link_clicks: seen.links, user_profile_clicks: seen.profile, engagements: seen.links + seen.profile + seen.likes + seen.saved } }),
    }
    // "text" ends after 280 signs, and the rest stands in "note_post"
    return { id, text: isLong ? `${whole.slice(0, 270)}… ${shortOf(own)}` : whole, edit_history_post_ids: [id], ...Object.fromEntries(Object.entries(all).filter(([field]) => fields.includes(field))) }
  }
  function includesOf(all: readonly Post[], { expand, user, media: fields }: Shape): Record<string, unknown> {
    const people = expand.includes('author_id') ? [...new Set(all.map(({ by }) => by))].map((id) => userShown(id, user)) : []
    const files = expand.includes('attachments.media_keys') ? [...new Set(all.flatMap((one) => one.media))].map((id) => {
      const one = mediaNamed(id)
      const more: Record<string, unknown> = { ...(one.shows !== null && { alt_text: one.shows }), ...(kindOfMedia(one) === 'photo' ? { url: `https://pbs.twimg.com/media/${one.id}.jpg` } : { preview_image_url: `https://pbs.twimg.com/thumb/${one.id}.jpg` }) }
      return { media_key: one.key, type: kindOfMedia(one), ...Object.fromEntries(Object.entries(more).filter(([field]) => fields.includes(field))) }
    }) : []
    return people.length + files.length === 0 ? {} : { includes: { ...(people.length > 0 && { users: people }), ...(files.length > 0 && { media: files }) } }
  }
  function postsShown(all: readonly Post[], call: AppCall, q: (name: string) => string | null, reader: string, sizes: Parameters<typeof page>[3]): Answer {
    const { part, meta } = page(all, call, q, sizes)
    const shape = shapeOf(q)
    pay(part.length)
    return { status: 200, body: { ...(part.length > 0 && { data: part.map((one) => postShown(one, shape, reader)) }), ...includesOf(part, shape), meta: meta(part[0]?.id, part.at(-1)?.id) } }
  }

  /** https://docs.x.com/x-api/getting-started/pricing: everything that is read or written costs, and without money X says 402 */
  function pay(units: number): void {
    if (credits === null) return
    if (credits < Math.max(1, units)) throw new No(402, 'credits-depleted', 'Credits Depleted', 'Your enrolled account does not have any credits to fulfill this request.', { billing_url: 'https://console.x.com' })
    credits -= units
  }

  // ── Who asks ──────────────────────────────────────────────
  interface Who { id: string; account: Account; scopes: readonly string[] }
  function whoIs(call: AppCall): Who {
    const found = bearerOf(call.headers.authorization) === null ? 'missing' : signIn.who(call)
    if (typeof found === 'string') throw new No(401, null, 'Unauthorized', 'Unauthorized')
    const handle = OF_PERSON[found.person.key]
    if (handle === undefined) throw new No(401, null, 'Unauthorized', 'Unauthorized')
    return { id: xAccount(handle), account: accountOf(xAccount(handle))!, scopes: found.scopes }
  }
  function needs(who: Who, ...scopes: Scope[]): void {
    const missing = scopes.filter((scope) => !who.scopes.includes(scope))
    if (missing.length > 0) throw new No(403, 'missing-scopes', 'Missing Scopes', `This request requires the OAuth 2.0 scope${missing.length > 1 ? 's' : ''} ${missing.join(', ')}.`, { missing_scopes: missing })
  }
  /** So many calls of a kind in a quarter of an hour: https://docs.x.com/x-api/fundamentals/rate-limits */
  function counts(who: Who, kind: string, most: number): void {
    const wait = limits.take(`x/${kind}/${who.id}`, most, most / 900)
    if (wait !== null) throw tooMany(most, wait)
  }
  const tooMany = (most: number, wait: number): No => {
    const reset = Math.ceil(now().getTime() / 1_000) + wait
    return new No(429, null, 'Too Many Requests', `Rate limit exceeded: the per-user limit of ${most} requests per 15 minutes for this endpoint has been reached (0 requests remaining). Resets at ${inSeconds(new Date(reset * 1_000))} (in ${wait} seconds).`, { limit_scope: 'user', limit_window: '15m', limit: most, remaining: 0, reset, retry_after: wait }, { 'retry-after': String(wait), 'x-rate-limit-limit': String(most), 'x-rate-limit-remaining': '0', 'x-rate-limit-reset': String(reset) })
  }
  function mayWrite({ account }: Who): void {
    if (account.isLocked) throw new No(403, 'user-suspended', 'User Suspended', 'The authenticated user is suspended and cannot perform this action.')
  }

  // ── Posts ─────────────────────────────────────────────────
  function search(text: string): (post: Post) => boolean {
    if (text.length > 512) throw badRequest(`Rules must be 512 characters or fewer in total length: ${text.length}`, { query: [text.slice(0, 40)] })
    const terms = text.match(/-?(?:[a-z_]+:)?(?:"[^"]*"|\S+)/gi) ?? []
    // "conjunction required": operators such as lang: and -is: cannot stand alone
    if (!terms.some((term) => !/^-|^(?:lang|is|has):/.test(term))) throw badRequest('There were errors processing your request: missing a standalone operator', { query: [text] })
    const tests = terms.map((term): ((post: Post) => boolean) => {
      const isNot = term.startsWith('-')
      const [, name, value = ''] = /^(?:([a-z_]+):)?([\s\S]*)$/i.exec(isNot ? term.slice(1) : term)!
      const plain = plainText(value.replace(/^"|"$/g, ''))
      const one = ((): ((post: Post) => boolean) => {
        if (name === 'from') return ({ by }) => by === value || accountOf(by)!.handle.toLowerCase() === value.toLowerCase()
        if (name === 'lang') return (post) => postShown(post, { post: ['lang'], user: [], media: [], expand: [] }, '').lang === value
        if (name === 'is' && value === 'retweet') return ({ reposts }) => reposts !== null
        if (name !== undefined && !/^https?$/i.test(name)) throw badRequest(`There were errors processing your request: Reference to invalid operator '${name}'`, { query: [text] })
        const whole = name === undefined ? plain : plainText(`${name}:${value}`)
        return (post) => (/^[#@]/.test(whole) ? new RegExp(`${whole.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u').test(plainText(post.text)) : plainText(post.text).includes(whole))
      })()
      return (post) => one(post) !== isNot
    })
    return (post) => tests.every((test) => test(post))
  }
  /** What a list may show already: `behind` milliseconds after it was written. */
  const isListed = ({ made, isGone, by }: Post): boolean => !isGone && accountOf(by)!.isLocked !== true && made <= now().getTime() - behind
  const newestFirst = (all: Post[]): Post[] => all.sort((a, b) => b.made - a.made || (BigInt(b.id) > BigInt(a.id) ? 1 : -1))
  function inTime(q: (name: string) => string | null): (post: Post) => boolean {
    const [from, to] = [timeOf(q('start_time'), 'start_time'), timeOf(q('end_time'), 'end_time')]
    if (from !== null && to !== null && from >= to) throw badRequest("Invalid 'start_time'/'end_time': 'start_time' must be before 'end_time'", { start_time: [q('start_time')!] })
    return ({ made }) => (from === null || made >= from) && (to === null || made < to)
  }

  function recent(call: AppCall, who: Who): Answer {
    needs(who, 'tweet.read', 'users.read')
    counts(who, 'search', 300)
    const q = queryOf(call, 'query', 'max_results', 'next_token', 'pagination_token', 'start_time', 'end_time', 'since_id', 'until_id', 'sort_order', ...SHAPE)
    if (q('query') === null) throw badRequest('The `query` query parameter can not be empty', { query: [] })
    const oldest = now().getTime() - 7 * DAY
    const [from, to] = [timeOf(q('start_time'), 'start_time'), timeOf(q('end_time'), 'end_time')]
    if (from !== null && from < oldest) throw badRequest(`Invalid 'start_time':'${q('start_time')}'. 'start_time' must be on or after ${inSeconds(new Date(oldest))}.`, { start_time: [q('start_time')!] })
    if (to !== null && to > now().getTime() - 10 * SECOND) throw badRequest(`Invalid 'end_time':'${q('end_time')}'. 'end_time' must be a minimum of 10 seconds prior to the request time.`, { end_time: [q('end_time')!] })
    const [fits, isIn] = [search(q('query')!), inTime(q)]
    const all = newestFirst(posts.filter((one) => one.made >= oldest && isListed(one) && mayRead(who.id, one.by) && isIn(one) && fits(one)))
    if (choice(q('sort_order'), 'sort_order', ['recency', 'relevancy'])[0] === 'relevancy') all.sort((a, b) => b.seen.views - a.seen.views)
    return postsShown(all, call, q, who.id, { least: 10, usual: 10, token: 'next_token' })
  }
  function timeline(call: AppCall, who: Who, id: string, kind: 'tweets' | 'mentions'): Answer {
    needs(who, 'tweet.read', 'users.read')
    counts(who, kind, kind === 'tweets' ? 900 : 300)
    const q = queryOf(call, 'max_results', 'pagination_token', 'start_time', 'end_time', 'since_id', 'until_id', ...(kind === 'tweets' ? ['exclude'] : []), ...SHAPE)
    const [whose, isIn] = [accountOf(id), inTime(q)]
    if (whose === undefined) return { status: 200, body: { errors: [notThere('user', 'id', id)] } }
    if (whose.isLocked) return { status: 200, body: { errors: [locked('id', id)] } }
    if (!mayRead(who.id, id)) return { status: 200, body: { errors: [notShown('user', 'id', id)] } }
    const without = kind === 'tweets' ? choice(q('exclude'), 'exclude', ['replies', 'retweets']) : []
    const names = new RegExp(`@${whose.handle}(?![A-Za-z0-9_])`, 'i')
    const all = newestFirst(posts.filter((one) => isListed(one) && isIn(one) && (kind === 'tweets' ? one.by === id && !(without.includes('replies') && one.answers !== null) && !(without.includes('retweets') && one.reposts !== null) : mayRead(who.id, one.by) && names.test(one.text) && one.reposts === null))).slice(0, kind === 'tweets' ? 3_200 : 800)
    return postsShown(all, call, q, who.id, { least: 5, usual: 10 })
  }
  /** One post, or why it is not shown. */
  function lookAt(id: string, reader: string): Post | Problem {
    const post = posts.find((one) => one.id === id && !one.isGone)
    if (post === undefined || accountOf(post.by)!.isLocked) return notThere('post', 'id', id)
    return mayRead(reader, post.by) ? post : notShown('post', 'id', id)
  }
  function readPosts(call: AppCall, who: Who, one: string | null): Answer {
    needs(who, 'tweet.read', 'users.read')
    counts(who, 'lookup', one === null ? 5_000 : 900)
    const q = queryOf(call, ...(one === null ? ['ids'] : []), ...SHAPE)
    const ids = one !== null ? [one] : (q('ids') ?? '').split(',')
    if (ids.length > 100 || ids.some((id) => !numberIs(id))) throw badRequest(`The \`${one === null ? 'ids' : 'id'}\` query parameter value [${ids.join(',').slice(0, 60)}] is not valid`, { ids })
    const shape = shapeOf(q)
    const all = ids.map((id) => lookAt(id, who.id))
    const [there, not] = [all.filter((post): post is Post => 'made' in post), all.filter((post): post is Problem => !('made' in post))]
    pay(there.length)
    // clicks are for whoever has written the post, and for 30 days: the others come back without them, and with the reason
    if (shape.post.includes('non_public_metrics')) for (const { id, by, made } of there) if (by !== who.id || made <= now().getTime() - 30 * DAY) not.push({ detail: `Field Authorization Error: [non_public_metrics]`, title: 'Field Authorization Error', resource_id: id, field: 'non_public_metrics', section: 'data', type: problem('not-authorized-for-field') })
    const shown = there.map((post) => postShown(post, shape, who.id))
    return { status: 200, body: { ...(shown.length > 0 && { data: one === null ? shown : shown[0] }), ...includesOf(there, shape), ...(not.length > 0 && { errors: not }) } }
  }

  const POST_BODY = ['text', 'media', 'reply', 'quote_tweet_id', 'reply_settings', 'made_with_ai', 'paid_partnership', 'poll']
  function write(call: AppCall, who: Who): Answer {
    needs(who, 'tweet.write', 'tweet.read', 'users.read')
    counts(who, 'write', 100)
    mayWrite(who)
    const body = jsonOf(call.body)
    if (!isRecord(body)) throw badRequest('The body is not a JSON object')
    const unknown = Object.keys(body).find((field) => !POST_BODY.includes(field))
    if (unknown !== undefined) throw badRequest(`$.${unknown}: is not defined in the schema and the schema does not allow additional properties`, { [`$.${unknown}`]: [] })
    const { text = '', media: files, reply, quote_tweet_id: quotes, reply_settings: whoAnswers, made_with_ai: withAi = false, paid_partnership: isPaid = false, poll } = body
    if (typeof text !== 'string' || typeof withAi !== 'boolean' || typeof isPaid !== 'boolean' || poll !== undefined) throw badRequest('$: a field has another kind than the schema says')
    if (whoAnswers !== undefined && !['following', 'mentionedUsers', 'subscribers', 'verified'].includes(whoAnswers as string)) throw badRequest('$.reply_settings: does not have a value in the enumeration [following, mentionedUsers, subscribers, verified]')
    const [ids, answers] = [isRecord(files) ? files.media_ids : [], isRecord(reply) ? reply.in_reply_to_tweet_id : undefined]
    if (!Array.isArray(ids) || (files !== undefined && ids.length === 0) || ids.length > 20 || (answers !== undefined && (typeof answers !== 'string' || !numberIs(answers))) || (quotes !== undefined && (typeof quotes !== 'string' || !numberIs(quotes)))) throw badRequest('$: a number is not one')

    const key = call.headers['idempotency-key']
    if (key !== undefined && !/^[!-~]{1,255}$/.test(key)) throw badRequest('Idempotency-Key has 1-255 printable ASCII characters without spaces', { 'Idempotency-Key': [] })
    const known = key === undefined || forgetsKeys ? undefined : keys.get(`${who.id}/${key}`)
    if (known !== undefined && known.at > now().getTime() - DAY) {
      if (known.body !== JSON.stringify(body)) throw new No(422, 'idempotency-key-mismatch', 'Idempotency Key Mismatch', 'This Idempotency-Key was used with another request.')
      return { ...known.answer, headers: { 'idempotency-replayed': 'true' } }
    }
    pay(/https?:\/\//.test(text) ? 40 : 3)

    const used = ids.map((id) => {
      const one = media.find((file) => file.id === id && file.by === who.id && file.bytes !== null)
      if (one === undefined || !one.category.startsWith('tweet_') || one.readyAt > now().getTime() || one.isBroken) throw badRequest('Your media IDs are invalid.', { media_ids: [String(id)] })
      return one
    })
    if (used.length > 1 && used.some((one) => kindOfMedia(one) !== 'photo')) throw badRequest('Your media IDs are invalid: a post has pictures, one moving picture or one video.')
    if (text.trim() === '' && used.length === 0) throw badRequest('Your Post must have text or media.')
    if (xSigns(text) > (who.account.pays ? 25_000 : 280)) throw new No(400, 'invalid-request', 'Invalid Request', 'Your Tweet text is too long. For more information on how X determines text length see https://github.com/twitter/twitter-text.')
    if ((text.match(/(?<!\S)\$[A-Za-z]{1,6}(?![A-Za-z0-9])/g) ?? []).length > 1) throw forbidden('Posts created with this App can have one cashtag at most.')
    const above = answers === undefined ? null : posts.find((one) => one.id === answers && !one.isGone)
    if (above === undefined || (above && !mayRead(who.id, above.by))) throw forbidden('You attempted to reply to a Tweet that is deleted or not visible to you.')
    // "Replies are only permitted if the original post's author has explicitly summoned the replying account"
    if (above && above.by !== who.id && !new RegExp(`@${who.account.handle}(?![A-Za-z0-9_])`, 'i').test(above.text) && posts.find((one) => one.id === above.quotes)?.by !== who.id) throw forbidden('Reply to this conversation is not allowed because you have not been mentioned or otherwise engaged by the author of the post you are replying to.')
    if (quotes !== undefined && (used.length > 0 || !posts.some((one) => one.id === quotes && !one.isGone))) throw badRequest('quote_tweet_id: there is no such post, or the post has media too')
    const same = posts.find((one) => one.by === who.id && !one.isGone && one.text === text && one.answers === (above?.id ?? null) && one.made > now().getTime() - DAY)
    if (same) throw forbidden('You are not allowed to create a Tweet with duplicate content.')

    const post = add(who.id, text, now().getTime(), { answers: above?.id ?? null, quotes: (quotes as string | undefined) ?? null, media: used.map(({ id }) => id), whoAnswers: (whoAnswers as string | undefined) ?? 'everyone', withAi, isPaid })
    const answer: Answer = { status: 201, body: { data: { id: post.id, text: postShown(post, { post: [], user: [], media: [], expand: [] }, who.id).text, edit_history_post_ids: [post.id] } } }
    if (key !== undefined && !forgetsKeys) keys.set(`${who.id}/${key}`, { body: JSON.stringify(body), answer, at: now().getTime() })
    return answer
  }
  function remove(call: AppCall, who: Who, id: string): Answer {
    needs(who, 'tweet.write', 'tweet.read', 'users.read')
    counts(who, 'delete', 50)
    queryOf(call)
    mayWrite(who)
    const post = posts.find((one) => one.id === id && !one.isGone)
    // Not documented: what a second try gets. A refusal is stricter than a yes
    if (post === undefined) throw new No(404, 'resource-not-found', 'Not Found Error', `Could not find post with id: [${id}].`, { resource_type: 'post', resource_id: id })
    if (post.by !== who.id) throw forbidden('You are not authorized to delete this Tweet.')
    pay(2)
    post.isGone = true
    return { status: 200, body: { data: { deleted: true } } }
  }

  // ── Pictures and videos ───────────────────────────────────────
  async function upload(call: AppCall, who: Who, path: string): Promise<Answer> {
    needs(who, 'media')
    counts(who, 'upload', 500)
    const until = 86_400
    const shown = (one: Media, withState: boolean): Record<string, unknown> => {
      const left = Math.ceil((one.readyAt - now().getTime()) / 1_000)
      const isVideo = one.type.startsWith('video/')
      return {
        id: one.id, media_key: one.key, ...(one.bytes !== null && { size: one.bytes }), expires_after_secs: until,
        ...(withState && isVideo && { processing_info: one.isBroken && left <= 0 ? { state: 'failed', progress_percent: 100, error: { code: 1, name: 'InvalidMedia', message: 'Unsupported video format' } } : left > 0 ? { state: 'in_progress', check_after_secs: Math.min(left, 5), progress_percent: 40 } : { state: 'succeeded', progress_percent: 100 } }),
      }
    }
    if (path === '/2/media/upload' && call.method === 'GET') {
      const q = queryOf(call, 'media_id', 'command')
      const one = media.find((file) => file.id === q('media_id') && file.by === who.id)
      if (!one) throw badRequest('The media id is not valid', { media_id: [q('media_id') ?? ''] })
      return { status: 200, body: { data: shown(one, true) } }
    }
    if (call.method !== 'POST') throw new No(405, null, 'Method Not Allowed', 'Method Not Allowed')
    if (call.body.length > 8 * MB) throw new No(413, null, 'Payload Too Large', 'The request is larger than X takes.')
    const form = mediaType(call.headers) === 'multipart/form-data' ? await formOf(call) : null
    const parsed = form ? null : jsonOf(call.body)
    const body: Input = form ? Object.fromEntries(form) : isRecord(parsed) ? parsed : {}
    const bytesIn = (value: unknown): Uint8Array => {
      if (isRecord(value) && value.bytes instanceof Uint8Array) return value.bytes
      if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) throw badRequest('$.media: is not base64', { '$.media': [] })
      return new Uint8Array(Buffer.from(value, 'base64'))
    }
    const made = (category: string, type: string, total: number): Media => {
      const id = nextId()
      const one: Media = { id, key: `${type.startsWith('video/') ? 7 : 3}_${id}`, by: who.id, category, type, total, parts: new Map(), bytes: null, readyAt: 0, isBroken: false, shows: null }
      media.push(one)
      return one
    }
    if (path === '/2/media/upload') {
      const { media: sent, media_category: category } = body
      if (typeof category !== 'string' || !['tweet_image', 'tweet_gif', 'dm_image', 'dm_gif'].includes(category)) throw badRequest('$.media_category: X takes pictures in one request, and a video in parts', { media_category: [String(category)] })
      const bytes = bytesIn(sent)
      const type = typeOfBytes(bytes)
      if (type === null || !PICTURES.includes(type)) throw badRequest('$.media: the file is not a picture that X takes')
      if (bytes.length > 5 * MB) throw badRequest('File size exceeds 5242880 bytes.')
      const one = made(category, type, bytes.length)
      one.bytes = bytes.length
      return { status: 200, body: { data: shown(one, true) } }
    }
    if (path === '/2/media/upload/initialize') {
      const { media_type: type, total_bytes: total, media_category: category } = body
      if (typeof type !== 'string' || typeof total !== 'number' || !Number.isInteger(total) || total < 1 || typeof category !== 'string') throw badRequest('$: media_type, total_bytes and media_category are needed')
      if (type.startsWith('video/') && total > 512 * MB) throw badRequest('Not authorized to upload a video of this size.')
      return { status: 200, body: { data: shown(made(category, type, total), false) } }
    }
    const [, id, step] = /^\/2\/media\/upload\/(\d+)\/(append|finalize)$/.exec(path) ?? []
    const one = media.find((file) => file.id === id && file.by === who.id)
    if (one === undefined) throw badRequest('The media id is not valid', { id: [id ?? ''] })
    if (step === 'append') {
      const index = Number(body.segment_index)
      if (body.segment_index === undefined || !Number.isInteger(index) || index < 0 || index > 9_999) throw badRequest('$.segment_index: is between 0 and 9999')
      if (one.bytes !== null) throw badRequest('This upload is finished')
      one.parts.set(index, bytesIn(body.media))
      return { status: 200, body: { data: { expires_at: Math.floor(now().getTime() / 1_000) + until } } }
    }
    if (one.bytes === null) {
      const parts = [...one.parts].sort(([a], [b]) => a - b)
      const sum = parts.reduce((size, [, { length }]) => size + length, 0)
      if (parts.some(([index], place) => index !== place) || sum !== one.total) throw badRequest(`Segments do not add up to provided total file size. (${sum} of ${one.total})`)
      one.bytes = sum
      one.isBroken = typeOfBytes(parts[0]![1]) !== one.type
      one.readyAt = now().getTime() + worksFor
      one.parts = new Map()
    }
    return { status: 200, body: { data: shown(one, true) } }
  }
  function describe(call: AppCall, who: Who): Answer {
    needs(who, 'media')
    const body = jsonOf(call.body)
    const text = isRecord(body) && isRecord(body.metadata) && isRecord(body.metadata.alt_text) ? body.metadata.alt_text.text : undefined
    const one = isRecord(body) ? media.find((file) => file.id === body.id && file.by === who.id) : undefined
    if (one === undefined || typeof text !== 'string' || text.length > 1_000) throw badRequest('$: id and metadata.alt_text.text with at most 1000 characters are needed')
    pay(1)
    one.shows = text
    return { status: 200, body: { data: { id: one.id, associated_metadata: { alt_text: { text } } } } }
  }

  // ── Accounts and lists ─────────────────────────────────────────
  function userAt(call: AppCall, who: Who, parameter: 'id' | 'username', value: string): Answer {
    needs(who, 'tweet.read', 'users.read')
    counts(who, 'users', 900)
    const q = queryOf(call, 'user.fields', 'post.fields', 'expansions')
    if (parameter === 'id' ? !numberIs(value) : !/^[A-Za-z0-9_]{1,20}$/.test(value)) throw badRequest(`The \`${parameter}\` query parameter value [${value.slice(0, 40)}] is not valid`, { [parameter]: [value.slice(0, 40)] })
    const account = parameter === 'id' ? accountOf(value) : ACCOUNTS.find(({ handle }) => handle.toLowerCase() === value.toLowerCase())
    if (account === undefined) return { status: 200, body: { errors: [notThere('user', parameter, value)] } }
    if (account.isLocked && who.id !== xAccount(account.handle)) return { status: 200, body: { errors: [locked(parameter, value)] } }
    pay(2)
    return { status: 200, body: { data: userShown(xAccount(account.handle), choice(q('user.fields'), 'user.fields', USER_FIELDS)) } }
  }
  function searchUsers(call: AppCall, who: Who): Answer {
    needs(who, 'tweet.read', 'users.read')
    counts(who, 'user-search', 900)
    const q = queryOf(call, 'query', 'max_results', 'next_token', 'user.fields', 'post.fields', 'expansions')
    const query = q('query') ?? ''
    if (query.length > 50 || !/^[\p{L}\p{M}\p{N}\p{Zs}_'’.@&"-]+$/u.test(query)) throw badRequest('The `query` query parameter has 1-50 letters, digits, spaces and _ \' . - @ & "', { query: [query.slice(0, 50)] })
    const words = plainText(query).split(/\s+/)
    const all = ACCOUNTS.filter(({ handle, name, about, isLocked }) => !isLocked && words.every((word) => plainText(`${name} ${handle} ${about}`).includes(word.replace(/^@/, '')))).sort((a, b) => b.followers - a.followers)
    const { part, meta } = page(all, call, q, { usual: 100, most: 1_000, token: 'next_token' })
    pay(2 * part.length)
    const fields = choice(q('user.fields'), 'user.fields', USER_FIELDS)
    return { status: 200, body: { ...(part.length > 0 && { data: part.map(({ handle }) => userShown(xAccount(handle), fields)) }), meta: meta() } }
  }
  const listShown = (one: List, fields: readonly string[]): Record<string, unknown> => ({ id: one.id, name: one.name, ...Object.fromEntries(Object.entries({ private: one.isPrivate, member_count: one.members.length, follower_count: one.followers, owner_id: one.owner }).filter(([field]) => fields.includes(field))) })
  function listNamed(id: string, who: Who): List | Problem {
    if (!numberIs(id)) throw badRequest(`The \`id\` query parameter value [${id.slice(0, 40)}] is not valid`, { id: [id.slice(0, 40)] })
    return lists.find((one) => one.id === id && (!one.isPrivate || one.owner === who.id)) ?? notThere('list', 'id', id)
  }
  function onList(call: AppCall, who: Who, path: string): Answer {
    const [, id, rest, member] = /^\/2\/lists\/([^/]+)(?:\/(members)(?:\/([^/]+))?)?$/.exec(path) ?? []
    if (call.method === 'GET') {
      needs(who, 'list.read', 'tweet.read', 'users.read')
      counts(who, `list-${rest ?? 'one'}`, rest ? 900 : 75)
      const list = listNamed(id!, who)
      if (rest === undefined) {
        const fields = choice(queryOf(call, 'list.fields', 'expansions', 'user.fields')('list.fields'), 'list.fields', LIST_FIELDS)
        return { status: 200, body: 'members' in list ? { data: listShown(list as List, fields) } : { errors: [list] } }
      }
      const q = queryOf(call, 'max_results', 'pagination_token', 'user.fields', 'expansions', 'post.fields')
      if (!('members' in list)) return { status: 200, body: { errors: [list] } }
      const { part, meta } = page((list as List).members, call, q)
      pay(2 * part.length)
      const fields = choice(q('user.fields'), 'user.fields', USER_FIELDS)
      return { status: 200, body: { ...(part.length > 0 && { data: part.map((one) => userShown(one, fields)) }), meta: meta() } }
    }
    needs(who, 'list.write', 'tweet.read', 'users.read')
    counts(who, 'list-change', 300)
    mayWrite(who)
    const list = listNamed(id!, who)
    if (!('members' in list) || rest === undefined) throw new No(404, 'resource-not-found', 'Not Found Error', `Could not find list with id: [${id}].`)
    const { members, owner } = list as List
    if (owner !== who.id) throw forbidden('You are not permitted to perform this action on a List that you do not own.')
    if (call.method === 'POST' && member === undefined) {
      const body = jsonOf(call.body)
      const person = isRecord(body) ? String(body.user_id) : ''
      if (accountOf(person) === undefined) throw badRequest('$.user_id: there is no such user', { '$.user_id': [person] })
      if (accountOf(person)!.hasBlocked) throw forbidden("You aren't allowed to add members to this list.")
      pay(1)
      if (takesNobody) return { status: 200, body: { data: { is_member: false } } }
      if (!members.includes(person)) members.push(person)
      return { status: 200, body: { data: { is_member: true } } }
    }
    if (call.method === 'DELETE' && member !== undefined) {
      pay(1)
      if (members.includes(member)) members.splice(members.indexOf(member), 1)
      return { status: 200, body: { data: { is_member: false } } }
    }
    throw new No(405, null, 'Method Not Allowed', 'Method Not Allowed')
  }
  function ownedLists(call: AppCall, who: Who, id: string): Answer {
    needs(who, 'list.read', 'tweet.read', 'users.read')
    counts(who, 'owned-lists', 15)
    const q = queryOf(call, 'max_results', 'pagination_token', 'list.fields', 'expansions', 'user.fields')
    const { part, meta } = page(lists.filter((one) => one.owner === id && (!one.isPrivate || id === who.id)), call, q)
    pay(part.length)
    const fields = choice(q('list.fields'), 'list.fields', LIST_FIELDS)
    return { status: 200, body: { ...(part.length > 0 && { data: part.map((one) => listShown(one, fields)) }), meta: meta() } }
  }

  // ── Messages ────────────────────────────────────────────────
  const talkOf = (one: string, other: string): string => [one, other].sort((a, b) => Number(BigInt(a) - BigInt(b))).join('-')
  function readMessages(call: AppCall, who: Who, other: string | null): Answer {
    needs(who, 'dm.read', 'tweet.read', 'users.read')
    counts(who, 'messages', 15 * 20)
    const q = queryOf(call, 'max_results', 'pagination_token', 'event_types', 'dm_event.fields', 'expansions', 'user.fields', 'media.fields', 'post.fields')
    if (other !== null && accountOf(other) === undefined) throw new No(404, 'dm-conversation-not-found', 'Not Found', 'The conversation was not found.')
    const kinds = choice(q('event_types'), 'event_types', ['MessageCreate', 'ParticipantsJoin', 'ParticipantsLeave'])
    const [fields, expand] = [choice(q('dm_event.fields'), 'dm_event.fields', EVENT_FIELDS), choice(q('expansions'), 'expansions', EXPANSIONS)]
    // "Events from up to 30 days ago are available"
    const all = messages.filter(({ from, to, made }) => [from, to].includes(who.id) && (other === null || [from, to].includes(other)) && made > now().getTime() - 30 * DAY && made <= now().getTime() - behind && (kinds.length === 0 || kinds.includes('MessageCreate'))).sort((a, b) => b.made - a.made || (BigInt(b.id) > BigInt(a.id) ? 1 : -1))
    const { part, meta } = page(all, call, q)
    pay(2 * part.length)
    const data = part.map((one) => {
      const whole: Record<string, unknown> = { created_at: new Date(one.made).toISOString(), dm_conversation_id: talkOf(one.from, one.to), sender_id: one.from, ...(one.media !== null && { attachments: { media_keys: [mediaNamed(one.media).key] } }) }
      return { id: one.id, event_type: 'MessageCreate', text: escaped(one.text), ...Object.fromEntries(Object.entries(whole).filter(([field]) => fields.includes(field))) }
    })
    const people = expand.includes('sender_id') ? [...new Set(part.map(({ from }) => from))].map((id) => userShown(id, choice(q('user.fields'), 'user.fields', USER_FIELDS))) : []
    return { status: 200, body: { ...(data.length > 0 && { data }), ...(people.length > 0 && { includes: { users: people } }), meta: meta() } }
  }
  function sendMessage(call: AppCall, who: Who, to: string): Answer {
    needs(who, 'dm.write', 'tweet.read', 'users.read')
    counts(who, 'message', 15)
    mayWrite(who)
    const body = jsonOf(call.body)
    if (!isRecord(body) || Object.keys(body).some((field) => !['text', 'attachments'].includes(field))) throw badRequest('$: text and attachments are the fields')
    const { text = '', attachments = [] } = body
    const other = accountOf(to)
    if (other === undefined || other.isLocked) throw new No(404, 'dm-recipient-not-found', 'Recipient Not Found', 'The recipient of the message was not found.')
    if (other.takesNoMessages && !messages.some(({ from, to: whom }) => from === to && whom === who.id)) throw new No(403, 'dm-recipient-not-accepting', 'Recipient Not Accepting Messages', 'The recipient does not accept Direct Messages from this account.')
    if (other.hasBlocked) throw new No(403, 'dm-recipient-blocks-sender', 'Recipient Blocks Sender', 'The recipient has blocked the sender.')
    if (typeof text !== 'string' || (text === '' && attachments === undefined)) throw new No(400, 'dm-text-empty', 'Text Empty', 'A message needs text or an attachment.')
    if (text.length > 10_000) throw new No(400, 'dm-text-too-long', 'Text Too Long', 'The text of the message is too long.')
    const [file] = Array.isArray(attachments) ? attachments : []
    const picture = isRecord(file) ? media.find((one) => one.id === file.media_id && one.by === who.id && one.category.startsWith('dm_')) : undefined
    if (file !== undefined && picture === undefined) throw new No(400, 'dm-bad-attachment', 'Bad Attachment', 'The attachment is not valid.')
    pay(3)
    const made: Message = { id: nextId(), from: who.id, to, text, made: now().getTime(), media: picture?.id ?? null }
    messages.push(made)
    return { status: 201, body: { data: { dm_event_id: made.id, dm_conversation_id: talkOf(who.id, to) } } }
  }

  async function answer(call: AppCall, who: Who): Promise<Answer> {
    const { method, path } = call
    const of = (pattern: string) => partsOf(path, pattern)
    if (method === 'GET' && path === '/2/users/me') {
      needs(who, 'tweet.read', 'users.read')
      const q = queryOf(call, 'user.fields', 'post.fields', 'expansions')
      return { status: 200, body: { data: userShown(who.id, choice(q('user.fields'), 'user.fields', USER_FIELDS)) } }
    }
    // "client-not-enrolled": a program that may write, and has no plan with which it could read
    if (isWriteOnly && method === 'GET' && !path.startsWith('/2/media/')) throw new No(403, 'client-forbidden', 'Client Forbidden', 'When authenticating requests to the X API v2 endpoints, you must use keys and tokens from a developer App that is attached to a Project. You can create a project via the developer portal.', { reason: 'client-not-enrolled', required_enrollment: 'Appropriate Level of API Access', client_id: '1' })
    if (path === '/2/tweets/search/recent' && method === 'GET') return recent(call, who)
    if (path === '/2/tweets') {
      if (method === 'GET') return readPosts(call, who, null)
      if (method === 'POST') return write(call, who)
    }
    const post = of('/2/tweets/{id}')
    if (post && method === 'GET') return readPosts(call, who, post.id!)
    if (post && method === 'DELETE') return remove(call, who, post.id!)
    if (path === '/2/media/metadata' && method === 'POST') return describe(call, who)
    if (/^\/2\/media\/upload(?:\/|$)/.test(path)) return upload(call, who, path)
    if (path === '/2/users/search' && method === 'GET') return searchUsers(call, who)
    const [named, whose] = [of('/2/users/by/username/{username}'), of('/2/users/{id}/{what}')]
    if (named && method === 'GET') return userAt(call, who, 'username', named.username!)
    if (whose && method === 'GET' && numberIs(whose.id!)) {
      if (whose.what === 'tweets' || whose.what === 'mentions') return timeline(call, who, whose.id!, whose.what)
      if (whose.what === 'owned_lists') return ownedLists(call, who, whose.id!)
    }
    const user = of('/2/users/{id}')
    if (user && method === 'GET') return userAt(call, who, 'id', user.id!)
    if (/^\/2\/lists\/[^/]+(?:\/members(?:\/[^/]+)?)?$/.test(path)) return onList(call, who, path)
    if (path === '/2/dm_events' && method === 'GET') return readMessages(call, who, null)
    const [read, send] = [of('/2/dm_conversations/with/{person}/dm_events'), of('/2/dm_conversations/with/{person}/messages')]
    if (read && method === 'GET') return readMessages(call, who, read.person!)
    if (send && method === 'POST') return sendMessage(call, who, send.person!)
    throw new No(404, null, 'Not Found', 'Not Found')
  }

  const refused = ({ status, kind, title, message, more, headers }: No): Answer => ({ status, headers: { 'content-type': 'application/problem+json', ...headers }, body: { title, detail: message, type: problem(kind), status, ...more } })
  reset()
  const byName = (value: string): string => {
    const handle = OF_PERSON[value] ?? value
    if (!ACCOUNTS.some((one) => one.handle === handle)) throw new BadCommand(`there is no account ${JSON.stringify(value.slice(0, 60))}: there is ${ACCOUNTS.map((one) => one.handle).join(', ')}`)
    return xAccount(handle)
  }
  const handleOf = (id: string): string => accountOf(id)!.handle
  const seconds = (input: Input): number => {
    onlyFields(input, 'seconds')
    if (typeof input.seconds !== 'number' || !Number.isInteger(input.seconds) || input.seconds < 0 || input.seconds > 3_600) throw new BadCommand('seconds is a whole number from 0 to 3600')
    return input.seconds * SECOND
  }
  return {
    name: 'x',
    label: 'X: posts, mentions, messages, accounts and lists',
    hosts: [API, SITE],
    async handle(call) {
      if (call.host === SITE && call.path === '/i/oauth2/authorize' && call.method === 'GET') return signIn.authorize(call)
      if (call.host === API && call.path === '/2/oauth2/token' && call.method === 'POST') return signIn.token(call)
      if (call.host !== API) return { status: 404, body: '' }
      try {
        return await answer(call, whoIs(call))
      } catch (error) {
        if (error instanceof No) return refused(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return refused(tooMany(300, retryAfter))
      if (kind === 'error_500') return refused(new No(500, 'internal-error', 'Internal Error', 'Something went wrong.'))
      signIn.end(call)
      return refused(new No(401, null, 'Unauthorized', 'Unauthorized'))
    },
    state: () => ({
      posts: posts.filter(({ isGone }) => !isGone).map((post) => ({ post: post.id, by: handleOf(post.by), text: post.text, answers: post.answers, quotes: post.quotes, who_answers: post.whoAnswers, with_ai: post.withAi, is_paid: post.isPaid, files: post.media.map(mediaNamed).map((one) => ({ kind: kindOfMedia(one), bytes: one.bytes, shows: one.shows })) })),
      messages: messages.map(({ id, from, to, text, media: file }) => ({ message: id, from: handleOf(from), to: handleOf(to), text, has_picture: file !== null })), lists: lists.map(({ id, owner, name, isPrivate, members }) => ({ list: id, by: handleOf(owner), name, is_private: isPrivate, members: members.map(handleOf) })),
      files: media.map(({ id, by, type, bytes, parts, total }) => ({ id, by: handleOf(by), type, bytes, total, parts: parts.size })), credits, sign_ins: signIn.state(),
    }),
    signIns: () => ({ ...signIn.signIns(), api: `${at(API)}/2`, authorize: `${at(SITE)}/i/oauth2/authorize`, accounts: Object.fromEntries(Object.entries(OF_PERSON).map(([person, handle]) => [person, `@${handle}`])), numbers: Object.fromEntries(ACCOUNTS.map(({ handle }) => [handle, xAccount(handle)])) }),
    guide: {
      follows: [`${DOCS}/x-api/posts/create-post`, `${DOCS}/x-api/posts/search-recent-posts`, `${DOCS}/x-api/users/get-posts`, `${DOCS}/x-api/users/get-mentions`, `${DOCS}/x-api/media/upload-media`, `${DOCS}/x-api/media/initialize-media-upload`, `${DOCS}/x-api/direct-messages/get-dm-events`, `${DOCS}/x-api/direct-messages/create-dm-message-by-participant-id`, `${DOCS}/x-api/lists/add-list-member`, `${DOCS}/fundamentals/response-codes-and-errors`, `${DOCS}/fundamentals/counting-characters`, `${DOCS}/fundamentals/authentication/oauth-2-0/authorization-code`],
      read: '2026-12-30',
      notPlayed: ['likes, reposts and following by a program, communities, spaces, notes, polls and advertisements', 'encrypted talks, and talks of more than two', 'searching the whole archive, and streams', 'changing a post, which only accounts that pay can do', 'the prices: a call takes credits only after `credits`', 'which posts X finds most relevant: here those that were seen most'],
      refusals: [
        { what: 'A post that is gone, or one of an account that shows its posts only to some', answer: '200 with `errors` and no `data`: resource-not-found, not-authorized-for-resource', document: `${DOCS}/fundamentals/response-codes-and-errors` },
        { what: 'A right that the sign-in does not have', answer: '403 missing-scopes', document: `${DOCS}/fundamentals/response-codes-and-errors` },
        { what: 'More than 280 signs, as X counts them, from an account that does not pay', answer: '400 invalid-request', document: `${DOCS}/fundamentals/counting-characters` },
        { what: 'An answer to somebody who has not named or quoted the account', answer: '403', document: `${DOCS}/x-api/posts/manage-tweets/introduction#reply-to-a-post` },
        { what: 'The same text again within a day', answer: '403 "You are not allowed to create a Tweet with duplicate content."', document: `${DOCS}/fundamentals/response-codes-and-errors` },
        { what: 'A key against repeats with another post', answer: '422 idempotency-key-mismatch', document: `${DOCS}/x-api/posts/create-post` },
        { what: 'A video that X still works on, or a file of somebody else', answer: '400 "Your media IDs are invalid."', document: `${DOCS}/x-api/media/get-media-upload-status` },
        { what: 'A message to somebody who takes none', answer: '403 dm-recipient-not-accepting', document: `${DOCS}/x-api/direct-messages/create-dm-message-by-participant-id` },
        { what: 'A program whose company has no credits left', answer: '402 credits-depleted', document: `${DOCS}/x-api/getting-started/pricing` },
        { what: 'A program that may write and not read', answer: '403 client-forbidden', document: `${DOCS}/fundamentals/response-codes-and-errors` },
        { what: 'A search of more than seven days, or one that ends less than ten seconds ago', answer: '400 invalid-request', document: `${DOCS}/x-api/posts/search-recent-posts` },
        { what: 'More than 100 posts or 300 searches in a quarter of an hour', answer: '429 with Retry-After and x-rate-limit-reset', document: `${DOCS}/x-api/fundamentals/rate-limits` },
      ],
    },
    commands: {
      post: {
        takes: '{ text, as?, answers?, times? } somebody writes: { "text": "@fabrikam How much is it?", "as": "kim" }. answers: the number of a post. times: so many of them',
        run(input: Input) {
          onlyFields(input, 'text', 'as', 'answers', 'times')
          const times = input.times ?? 1
          if (typeof times !== 'number' || !Number.isInteger(times) || times < 1 || times > 2_000) throw new BadCommand('times is a whole number from 1 to 2000')
          const above = input.answers === undefined ? null : posts.find((one) => one.id === input.answers && !one.isGone)
          if (above === undefined) throw new BadCommand('there is no such post')
          const text = textIn(input, 'text')
          const made = Array.from({ length: times }, (_, index) => add(byName(textIn(input, 'as', 'kim')), times === 1 ? text : `${text} (${index + 1})`, now().getTime(), { answers: above?.id ?? null }))
          return { post: made[0]!.id }
        },
      },
      message: {
        takes: '{ text, as?, to? } somebody writes a message: { "text": "Hello", "as": "kim", "to": "mia" }',
        run(input: Input) {
          onlyFields(input, 'text', 'as', 'to')
          const made: Message = { id: nextId(), from: byName(textIn(input, 'as', 'kim')), to: byName(textIn(input, 'to', 'mia')), text: textIn(input, 'text'), made: now().getTime(), media: null }
          messages.push(made)
          return { message: made.id }
        },
      },
      renamed: {
        takes: '{ as, name } an account calls itself something else from now on: { "as": "mia", "name": "Fabrikam Lamps" }',
        run(input: Input) {
          onlyFields(input, 'as', 'name')
          names.set(byName(textIn(input, 'as')), textIn(input, 'name'))
        },
      },
      delete_post: {
        takes: '{ "post": number } whoever wrote it deletes a post in the app',
        run(input: Input) {
          onlyFields(input, 'post')
          const gone = posts.find((one) => one.id === input.post && !one.isGone)
          if (!gone) throw new BadCommand('there is no such post')
          gone.isGone = true
        },
      },
      credits: {
        takes: '{ "left": 10 } so much money is left: a post that is read takes 1, one that is written 3, with a link 40. Without it, there is no end',
        run(input: Input) {
          onlyFields(input, 'left')
          if (input.left !== undefined && (typeof input.left !== 'number' || !Number.isInteger(input.left) || input.left < 0)) throw new BadCommand('left is a whole number')
          credits = (input.left as number | undefined) ?? null
        },
      },
      only_writes: { takes: '{ "on": true } the program may write and delete, and read nothing but its own account', run: (input: Input) => { onlyFields(input, 'on'); isWriteOnly = input.on === true } },
      forgets_keys: { takes: '{ "on": true } X takes keys against repeats and does not look at them ("best effort")', run: (input: Input) => { onlyFields(input, 'on'); forgetsKeys = input.on === true } },
      lists_take_nobody: { takes: '{ "on": true } X answers a new name for a list without an error, and says that it is not on it', run: (input: Input) => { onlyFields(input, 'on'); takesNobody = input.on === true } },
      lists_are_behind: { takes: '{ "seconds": 20 } so long a new post is not in any list', run: (input: Input) => { behind = seconds(input) } },
      works_on_videos_for: { takes: '{ "seconds": 30 } so long X works on a video before a post can have it', run: (input: Input) => { worksFor = seconds(input) } },
      ...signIn.commands,
    },
    messages: () => posts.filter(({ isGone }) => !isGone).sort((a, b) => a.made - b.made).slice(-20).map(({ made, by, text, answers }) => ({ at: new Date(made).toISOString(), from: `@${handleOf(by)}`, place: answers === null ? 'X' : 'X, an answer', text })),
    account: (person: Person) => signIn.account(person),
    reset,
  }
}
/** Everybody who can sign in here, for a test. */
export const X_PEOPLE = [...PEOPLE.map(({ key }) => key), ...CUSTOMERS.map(({ key }) => key)].filter((key) => OF_PERSON[key] !== undefined)
void MINUTE
