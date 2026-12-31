/**
 * A made-up LinkedIn (APP-1, #2146): the pages of Fabrikam and of a few others, posts, comments, reactions, numbers, and who may do what.
 *
 * LinkedIn speaks Rest.li 2.0: brackets, commas and colons in an address are signs of it, and whoever means the signs themselves writes them
 * encoded. This copy reads an address as strictly. Sources: `guide` at the end of this file. Where a document leaves something open, the code
 * says `Not documented` and takes the stricter way.
 */
import { createHash } from 'node:crypto'
import { BadCommand, bearerOf, decoded, formOf, isRecord, jsonOf, mediaType, onlyFields, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { CUSTOMERS, customerOf, deskToken, DeskSignIn } from './desk.ts'

const DOCS = 'https://learn.microsoft.com/en-us/linkedin'
const MARKETING = `${DOCS}/marketing/community-management`
const [API, SITE] = ['api.linkedin.com', 'www.linkedin.com']
const [HOUR, DAY] = [3_600_000, 86_400_000]

export const DEV_LINKEDIN = { clientId: '86madeuplinkedin', clientSecret: 'made-up-linkedin-secret' } as const
/** r_member_social is "restricted", and LinkedIn gives it to nobody who asks today: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview */
export const LINKEDIN_SCOPES = ['r_basicprofile', 'rw_organization_admin', 'r_organization_admin', 'r_organization_social', 'w_organization_social', 'r_organization_social_feed', 'w_organization_social_feed', 'w_member_social', 'w_member_social_feed'] as const
type Scope = (typeof LINKEDIN_SCOPES)[number]
export const linkedInToken = (person: string): string => deskToken('linkedin', person)

const digest = (text: string): Buffer => createHash('sha256').update(text).digest()
/** The number of a person is another one for each program: "yrZCpj2Z12". */
export const linkedInPerson = (email: string): string => digest(`linkedin/${email}`).toString('base64url').replace(/[-_]/g, 'x').slice(0, 10)
const personUrn = (email: string): string => `urn:li:person:${linkedInPerson(email)}`

type Role = 'ADMINISTRATOR' | 'DIRECT_SPONSORED_CONTENT_POSTER' | 'RECRUITING_POSTER' | 'CONTENT_ADMINISTRATOR' | 'ANALYST' | 'CURATOR'
interface Place { town: string; street?: string; postalCode?: string; country: string; main?: boolean }
interface PageOf { key: string; id: number; vanity: string; names: Record<string, string>; also: string[]; kind: 'NONE' | 'BRAND' | 'SCHOOL'; website: string | null; about: string; size: string; founded: number | null; places: Place[]; followers: number; roles: Array<[person: string, role: Role, state?: 'REQUESTED' | 'REVOKED']> }
const PAGES: readonly PageOf[] = [
  {
    key: 'fabrikam', id: 5515715, vanity: 'fabrikam', names: { en_US: 'Fabrikam' }, also: ['Fabrikam Lamps and Tables'], kind: 'NONE', website: 'https://fabrikam.test', about: 'Lamps and tables that are repaired and not thrown away.', size: 'SIZE_201_TO_500', founded: 1987, followers: 4_812,
    places: [{ town: 'Bonn', street: 'Sternstraße 60', postalCode: '53111', country: 'DE' }, { town: 'Köln', street: 'Hafenstraße 4', postalCode: '50676', country: 'DE', main: true }],
    roles: [['olivia', 'ADMINISTRATOR'], ['mia', 'ADMINISTRATOR'], ['mia', 'RECRUITING_POSTER'], ['eddie', 'RECRUITING_POSTER'], ['adam', 'DIRECT_SPONSORED_CONTENT_POSTER'], ['victor', 'ANALYST'], ['nora', 'ADMINISTRATOR', 'REVOKED']],
  },
  { key: 'outdoor', id: 5515716, vanity: 'fabrikam-outdoor', names: { en_US: 'Fabrikam Outdoor' }, also: [], kind: 'BRAND', website: null, about: 'Lamps for gardens.', size: 'SIZE_2_TO_10', founded: null, followers: 61, places: [], roles: [['olivia', 'ADMINISTRATOR'], ['mia', 'CONTENT_ADMINISTRATOR']] },
  { key: 'academy', id: 5515717, vanity: 'fabrikam-academy', names: { en_US: 'Fabrikam Academy' }, also: [], kind: 'SCHOOL', website: 'https://academy.fabrikam.test', about: 'Learn to repair a lamp.', size: 'SIZE_11_TO_50', founded: 2020, followers: 907, places: [], roles: [['olivia', 'ADMINISTRATOR'], ['mia', 'ADMINISTRATOR', 'REQUESTED']] },
  { key: 'globex', id: 7700112, vanity: 'globex-test', names: { en_US: 'Globex' }, also: [], kind: 'NONE', website: 'https://globex.test', about: 'Something else.', size: 'SIZE_51_TO_200', founded: 1999, followers: 300, places: [], roles: [['grace', 'ADMINISTRATOR']] },
  // a page with a name in each language, and nobody of ours looks after it
  { key: 'northwind', id: 2414183, vanity: 'northwind-lamps', names: { en_US: 'Northwind Lamps', de_DE: 'Nordwind Leuchten' }, also: [], kind: 'NONE', website: 'https://northwind.test', about: 'Nobody else reads this.', size: 'SIZE_201_TO_500', founded: 2003, followers: 12_345, places: [{ town: 'Siegburg', street: 'Industriestraße 12', postalCode: '53721', country: 'DE', main: true }, { town: 'Dublin', country: 'IE' }], roles: [] },
  { key: 'oneill', id: 2414184, vanity: 'o-neill-soehne', names: { de_DE: "O'Neill & Söhne" }, also: [], kind: 'NONE', website: null, about: '', size: 'SIZE_2_TO_10', founded: null, followers: 9, places: [], roles: [] },
]
const pageOf = (key: string): PageOf => PAGES.find((one) => one.key === key || String(one.id) === key)!
/** The number of a page, such as "5515715" for `fabrikam`. */
export const linkedInPage = (key: string): string => String(pageOf(key).id)
const urnOfPage = (page: PageOf): string => `urn:li:organization:${page.id}`

const REACTIONS = ['LIKE', 'PRAISE', 'EMPATHY', 'INTEREST', 'APPRECIATION', 'ENTERTAINMENT', 'MAYBE'] as const
type ReactionKind = (typeof REACTIONS)[number]
interface Reaction { by: string; kind: ReactionKind; at: number }
interface Comment { id: string; actor: string; agent: string | null; text: string; made: number; changed: number; parent: string | null; picture: string | null; likes: number }
interface Post {
  kind: 'share' | 'ugcPost'; id: string; activity: string; author: string; commentary: string; visibility: string; content: Record<string, unknown> | null; stays: boolean; made: number; changed: number; isEdited: boolean; isGone: boolean
  shown: { impressions: number; unique: number; clicks: number; shares: number }; reactions: Reaction[]; comments: Comment[]
}
interface Media { urn: string; kind: 'image' | 'document'; owner: string; path: string; until: number; bytes: number | null; readyAt: number; isBroken: boolean }
interface Told { id: number; page: string; action: 'COMMENT' | 'ADMIN_COMMENT' | 'LIKE'; post: string; activity: string | null; at: number }

/** An error as the interface gives it: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api#api-error-details */
class No extends Error {
  constructor(readonly status: number, readonly code: string | null, message: string, readonly headers: Record<string, string> = {}) { super(message) }
}
const missing = (field: string) => new No(400, 'MISSING_FIELD', `${field} field is required but was not provided`)
const wrong = (field: string, value: unknown) => new No(400, 'INVALID_VALUE_FOR_FIELD', `${field} cannot be set to ${JSON.stringify(value)}`)
const noAccess = (what: string) => new No(403, 'ACCESS_DENIED', `Not enough permissions to access: ${what}`)
const badQuery = () => new No(400, 'ILLEGAL_ARGUMENT', 'Invalid query parameters passed to request')
const badPath = () => new No(400, 'ILLEGAL_ARGUMENT', 'Syntax exception in path variables')
const dayUsedUp = () => new No(429, 'TOO_MANY_REQUESTS', 'Resource level throttle limit for calls to this resource is reached.')

// ── Rest.li 2.0 ─────────────────────────────────────────────────────

type Rest = string | Rest[] | { [name: string]: Rest }
/** `List(a,b)`, `(name:value,…)` or a text. Only signs that were sent as they are have a meaning: https://linkedin.github.io/rest.li/spec/protocol */
function restOf(raw: string, no: () => No): Rest {
  let at = 0
  const upTo = <T>(end: string, one: () => T): T[] => {
    const all: T[] = []
    if (raw[at] === end) { at++; return all }
    for (;;) {
      all.push(one())
      const sign = raw[at++]
      if (sign === end) return all
      if (sign !== ',') throw no()
    }
  }
  const value = (): Rest => {
    if (raw.startsWith('List(', at)) { at += 5; return upTo(')', value) }
    if (raw[at] === '(') {
      at++
      return Object.fromEntries(upTo(')', () => {
        const [name] = /^[A-Za-z]*/.exec(raw.slice(at))!
        at += name.length
        if (name === '' || raw[at++] !== ':') throw no()
        return [name, value()] as const
      }))
    }
    const [text] = /^[^(),:']*/.exec(raw.slice(at))!
    if (text === '') throw no()
    at += text.length
    return decoded(text)
  }
  const all = value()
  if (at !== raw.length) throw no()
  return all
}

// ── "little text" ─────────────────────────────────────────────────────

const LITTLE = /\\([|{}@[\]()<>#\\*_~])|\{hashtag\|(?:\\?([#＃]))\|((?:\\[|{}@[\]()<>#\\*_~]|[^|{}@[\]()<>#\\*_~])+)\}|@\[((?:\\[|{}@[\]()<>#\\*_~]|[^|{}@[\]()<>#\\*_~])+)\] ?\((urn:li:(?:person|organization):[\w-]+)\)|([#＃])([\p{L}\p{N}]+)|([^|{}@[\]()<>#\\*_~]+)/yu
interface Read { text: string; names: Array<{ name: string; urn: string }>; tags: string[] }
/** What a post says. "All reserved characters need to be escaped with a backslash": what happens to the others is not documented, so they are refused. */
function littleOf(little: string): Read {
  const [names, tags]: [Read['names'], string[]] = [[], []]
  const plain = (text: string) => text.replace(/\\([\s\S])/g, '$1')
  let text = ''
  LITTLE.lastIndex = 0
  while (LITTLE.lastIndex < little.length) {
    const found = LITTLE.exec(little)
    if (!found) throw new No(400, 'INVALID_VALUE_FOR_FIELD', `commentary cannot be set to ${JSON.stringify(little.slice(0, 80))}: a reserved character is not escaped`)
    const [, one, sign, tag, name, urn, bare, word, rest] = found
    if (tag !== undefined) { tags.push(plain(tag)); text += `${sign}${plain(tag)}` }
    else if (name !== undefined) { names.push({ name: plain(name), urn: urn! }); text += plain(name) }
    else if (word !== undefined) { tags.push(word); text += `${bare}${word}` }
    else text += one ?? rest!
  }
  return { text, names, tags }
}
const escaped = (text: string): string => text.replace(/[|{}@[\]()<>#\\*_~]/g, '\\$&')

/** What a file is, by how it begins. */
function kindOf(bytes: Uint8Array): 'image' | 'document' | null {
  const head = Buffer.from(bytes.slice(0, 8)).toString('latin1')
  if (head.startsWith('\x89PNG') || head.startsWith('\xff\xd8\xff') || head.startsWith('GIF8')) return 'image'
  // PDF, and the old and the new Word and PowerPoint
  return head.startsWith('%PDF') || head.startsWith('PK') || head.startsWith('\xd0\xcf\x11\xe0') ? 'document' : null
}

export function createLinkedIn(around: Around): AppService {
  const { now, limits, at } = around
  const signIn = new DeskSignIn(now, { system: 'linkedin', title: 'LinkedIn', clientId: DEV_LINKEDIN.clientId, clientSecret: DEV_LINKEDIN.clientSecret, scopes: LINKEDIN_SCOPES, between: ' ', lasts: 60 * 86_400, itself: null })
  let posts: Post[] = []
  let media: Media[] = []
  let told: Told[] = []
  let letIn = new Set<string>(LINKEDIN_SCOPES)
  let isDayUsed = 0
  let readsFor = 0
  let count = 0

  /** The numbers hold their time, and no two are the same. */
  const number = (ms = now().getTime()): string => String((BigInt(Math.floor(ms)) << 22n) + BigInt(++count * 64))
  const urnOf = (post: Post): string => `urn:li:${post.kind}:${post.id}`
  const threadOf = (post: Post): string => `urn:li:activity:${post.activity}`
  const commentUrn = (post: Post, id: string): string => `urn:li:comment:(${threadOf(post)},${id})`

  function add(author: string, commentary: string, made: number, more: Partial<Post> = {}): Post {
    const kind = more.kind ?? 'share'
    const id = number(made)
    const post: Post = { kind, id, activity: number(made), author, commentary, visibility: 'PUBLIC', content: null, stays: false, made, changed: made, isEdited: false, isGone: false, shown: { impressions: 0, unique: 0, clicks: 0, shares: 0 }, reactions: [], comments: [], ...more }
    posts.push(post)
    return post
  }
  function say(post: Post, actor: string, text: string, made: number, more: Partial<Comment> = {}): Comment {
    const comment: Comment = { id: number(made), actor, agent: null, text, made, changed: made, parent: null, picture: null, likes: 0, ...more }
    post.comments.push(comment)
    const page = PAGES.find((one) => urnOfPage(one) === post.author)
    if (page) told.push({ id: 4_406_000 + told.length, page: post.author, action: actor === post.author ? 'ADMIN_COMMENT' : 'COMMENT', post: threadOf(post), activity: commentUrn(post, comment.id), at: made })
    return comment
  }
  const customer = (key: string): string => personUrn(customerOf(key).email)

  function reset(): void {
    signIn.reset()
    ;[posts, media, told, letIn, isDayUsed, readsFor, count] = [[], [], [], new Set(LINKEDIN_SCOPES), 0, 0, 0]
    const [ours, today] = [urnOfPage(pageOf('fabrikam')), Math.floor(now().getTime() / DAY) * DAY]
    const shown = (impressions: number, unique: number, clicks: number, shares: number) => ({ shown: { impressions, unique, clicks, shares } })
    for (let old = 12; old > 2; old--) add(ours, escaped(`Lamp of the week, number ${13 - old}`), today - old * 7 * DAY, shown(100 * old, 60 * old, old, 0))
    add(ours, 'We repair lamps \\(all makes\\) for {hashtag|\\#|Repair} days\\. '.replace('\\.', '.') + 'With @[Fabrikam Outdoor](urn:li:organization:5515716).', today - 9 * DAY + 9 * HOUR, { kind: 'ugcPost', ...shown(1_204, 803, 41, 6), content: { media: { title: 'Repair days.pdf', id: 'urn:li:document:C5F10AQGMadeUpRepair' } } })
    const news = add(ours, escaped('Our new lamp is here. It can be repaired by hand!'), today - 2 * DAY + 8 * HOUR, shown(530, 377, 19, 2))
    const kim = say(news, customer('kim'), 'Can it be dimmed?', today - 2 * DAY + 9 * HOUR, { likes: 2 })
    say(news, customer('una'), 'I should like to know that too', today - DAY + 7 * HOUR, { parent: kim.id })
    say(news, customer('otto'), 'Look at mine', today - DAY + 10 * HOUR, { picture: 'urn:li:image:C552CMadeUpPicture', changed: today - DAY + 11 * HOUR })
    news.reactions = [{ by: customer('kim'), kind: 'LIKE', at: today - 2 * DAY + 10 * HOUR }, { by: customer('una'), kind: 'EMPATHY', at: today - DAY }, { by: customer('otto'), kind: 'LIKE', at: today - DAY + HOUR }, { by: urnOfPage(pageOf('outdoor')), kind: 'PRAISE', at: today - DAY + 2 * HOUR }]
    add(personUrn(personOf('mia').email), 'My own words', today - 3 * DAY)
    add(urnOfPage(pageOf('globex')), 'Of somebody else', today - 3 * DAY)
    // what LinkedIn told long ago is told no more
    told = told.filter(({ action }) => action !== 'LIKE')
  }

  // ── Who may ──────────────────────────────────────────────────────

  interface Who { person: Person; scopes: readonly string[] }
  const needs = (who: Who, what: string, ...scopes: Scope[]): void => {
    if (!scopes.some((scope) => who.scopes.includes(scope) && letIn.has(scope))) throw noAccess(what)
  }
  const roles = (person: Person, page: PageOf): Role[] => page.roles.flatMap(([key, role, state]) => (key === person.key && state === undefined ? [role] : []))
  const has = (person: Person, page: PageOf, ...some: Role[]): boolean => roles(person, page).some((role) => some.includes(role))
  const pageIn = (urn: unknown): PageOf | undefined => PAGES.find((one) => urnOfPage(one) === urn)
  const CARES: Role[] = ['ADMINISTRATOR', 'DIRECT_SPONSORED_CONTENT_POSTER', 'CONTENT_ADMINISTRATOR']
  /** Who writes: a page that lets the person, or the person. */
  function writes(who: Who, urn: unknown, field: string, what: string, forPage: { scope: Scope; roles: Role[] }, own: Scope): void {
    if (typeof urn !== 'string' || urn === '') throw missing(field)
    if (/^urn:li:person:[\w-]+$/.test(urn)) {
      needs(who, what, own)
      if (urn !== personUrn(who.person.email)) throw noAccess(what)
      return
    }
    if (!/^urn:li:organization:\d+$/.test(urn)) throw new No(400, 'INVALID_URN_TYPE', `${field} value ${urn} must be a person or organization URN`)
    needs(who, what, forPage.scope)
    const page = pageIn(urn)
    if (!page || !has(who.person, page, ...forPage.roles)) throw noAccess(what)
  }
  /** The posts of a person are read with r_member_social, which nobody has here. */
  function reads(who: Who, post: Post, what: string, scope: Scope, some: Role[]): void {
    const page = pageIn(post.author)
    if (!page) throw noAccess(what)
    needs(who, what, scope)
    if (!has(who.person, page, ...some)) throw noAccess(what)
  }
  const administered = (who: Who, urn: Rest | undefined, what: string): PageOf => {
    needs(who, what, 'rw_organization_admin', 'r_organization_admin')
    if (typeof urn !== 'string') throw badQuery()
    const page = pageIn(urn)
    if (!page || !has(who.person, page, 'ADMINISTRATOR')) throw noAccess(what)
    return page
  }

  // ── Posts ─────────────────────────────────────────────────────

  const postShown = (post: Post): Record<string, unknown> => ({
    lifecycleState: 'PUBLISHED', lastModifiedAt: post.changed, visibility: post.visibility, publishedAt: post.made, author: post.author, distribution: { feedDistribution: 'MAIN_FEED', thirdPartyDistributionChannels: [] },
    ...(post.content && { content: post.content }), lifecycleStateInfo: { isEditedByAuthor: post.isEdited }, isReshareDisabledByAuthor: post.stays, createdAt: post.made, id: urnOf(post), commentary: post.commentary,
  })
  function commentaryIn(value: unknown): string {
    if (typeof value !== 'string') throw missing('commentary')
    const { text } = littleOf(value)
    // Not documented whether the strokes and the numbers behind a name count too
    if ([...text].length > 3_000) throw new No(400, 'FIELD_LENGTH_TOO_LONG', 'commentary length exceeds the allowed maximum')
    return value
  }
  function mediaIn(value: unknown, author: string, field: string, kinds: ReadonlyArray<Media['kind']>): Media {
    if (typeof value !== 'string') throw missing(field)
    const found = media.find(({ urn }) => urn === value)
    if (!found || !kinds.includes(found.kind)) throw new No(400, 'INVALID_URN_ID', `The URN ID provided is invalid: ${value}`)
    if (found.owner !== author) throw noAccess(`${found.kind}s.GET`)
    if (found.bytes === null || found.isBroken || found.readyAt > now().getTime()) throw new No(422, 'UNPROCESSABLE_ENTITY', `${field} ${value} is not available`)
    return found
  }
  function makePost(who: Who, body: Record<string, unknown>): Answer {
    const what = 'partnerApiPostsExternal.CREATE'
    writes(who, body.author, 'author', what, { scope: 'w_organization_social', roles: CARES }, 'w_member_social')
    const author = body.author as string
    const unknown = Object.keys(body).find((name) => !['author', 'commentary', 'visibility', 'distribution', 'content', 'lifecycleState', 'isReshareDisabledByAuthor'].includes(name))
    if (unknown !== undefined) throw new No(403, 'ACCESS_DENIED', `Unpermitted fields present in REQUEST_BODY: Data Processing Exception while processing fields [/${unknown}]`)
    const commentary = commentaryIn(body.commentary)
    for (const field of ['visibility', 'distribution', 'lifecycleState']) if (body[field] === undefined) throw missing(field)
    if (!['PUBLIC', 'CONNECTIONS', 'LOGGED_IN'].includes(String(body.visibility)) || (pageIn(author) && body.visibility === 'CONNECTIONS')) throw wrong('visibility', body.visibility)
    if (body.lifecycleState !== 'PUBLISHED') throw wrong('lifecycleState', body.lifecycleState)
    if (!isRecord(body.distribution) || !['MAIN_FEED', 'NONE'].includes(String(body.distribution.feedDistribution))) throw wrong('distribution.feedDistribution', isRecord(body.distribution) ? body.distribution.feedDistribution : body.distribution)
    let content: Record<string, unknown> | null = null
    let kind: Post['kind'] = 'share'
    if (body.content !== undefined) {
      const [name, ...others] = isRecord(body.content) ? Object.keys(body.content) : []
      const one = isRecord(body.content) && name !== undefined ? body.content[name] : undefined
      if (others.length > 0 || !isRecord(one) || (name !== 'media' && name !== 'article')) throw wrong('content', body.content)
      if (name === 'media') {
        const file = mediaIn(one.id, author, 'content.media.id', ['image', 'document'])
        if (file.kind === 'document') {
          if (typeof one.title !== 'string' || one.title === '') throw missing('content.media.title')
          kind = 'ugcPost'
        }
        if (typeof one.altText === 'string' && one.altText.length > 4_086) throw new No(400, 'FIELD_LENGTH_TOO_LONG', 'content.media.altText length exceeds the allowed maximum')
      } else {
        if (typeof one.source !== 'string' || !URL.canParse(one.source)) throw wrong('content.article.source', one.source)
        // "Posts API does not support URL scraping for article post creation"
        if (typeof one.title !== 'string' || one.title === '') throw missing('content.article.title')
        if (one.title.length > 400) throw new No(400, 'FIELD_LENGTH_TOO_LONG', 'content.article.title length exceeds the allowed maximum')
        if (one.thumbnail !== undefined) mediaIn(one.thumbnail, author, 'content.article.thumbnail', ['image'])
      }
      content = body.content as Record<string, unknown>
    }
    if (commentary === '' && content === null) throw new No(400, 'INVALID_VALUE_BLANK_FIELD', 'commentary cannot be blank')
    // "The request was well-formed but could not be processed due to semantic errors". That this is one of them is not documented
    const same = posts.find((one) => !one.isGone && one.author === author && one.commentary === commentary && JSON.stringify(one.content) === JSON.stringify(content))
    if (same) throw new No(422, 'UNPROCESSABLE_ENTITY', `Content is a duplicate of ${urnOf(same)}`)
    const post = add(author, commentary, now().getTime(), { kind, content, visibility: String(body.visibility), stays: body.isReshareDisabledByAuthor === true })
    return { status: 201, headers: { 'x-restli-id': urnOf(post) } }
  }
  function postIn(raw: string): Post {
    if (/[:()]/.test(raw)) throw badPath()
    const urn = decoded(raw)
    if (!/^urn:li:(share|ugcPost):\d+$/.test(urn)) throw new No(400, 'INVALID_URN_TYPE', `postUrn value ${urn} must be a share or ugcPost URN`)
    const post = posts.find((one) => urnOf(one) === urn)
    if (!post) throw new No(404, 'NOT_FOUND', 'Could not find entity')
    return post
  }

  // ── What people say below it ───────────────────────────────────────────────

  /** A share, a ugcPost, their activity, or a comment on one of them. */
  function threadIn(raw: string): { post: Post; comment: Comment | null } {
    if (/[:()]/.test(raw)) throw badPath()
    const urn = decoded(raw)
    const [, inside = urn, id] = /^urn:li:comment:\(([^,]+),(\d+)\)$/.exec(urn) ?? []
    if (!/^urn:li:(share|ugcPost|activity):\d+$/.test(inside)) throw badPath()
    const post = posts.find((one) => !one.isGone && [urnOf(one), threadOf(one)].includes(inside))
    const comment = id === undefined ? null : (post?.comments.find((one) => one.id === id) ?? undefined)
    if (!post || comment === undefined) throw new No(404, 'NOT_FOUND', 'Could not find entity')
    return { post, comment }
  }
  const stampOf = (actor: string, agent: string | null, time: number) => ({ actor, ...(agent !== null && { impersonator: agent }), time })
  const commentShown = (post: Post, one: Comment): Record<string, unknown> => ({
    actor: one.actor, ...(one.agent !== null && { agent: one.agent }), commentUrn: commentUrn(post, one.id), created: stampOf(one.actor, one.agent, one.made), id: one.id, lastModified: stampOf(one.actor, one.agent, one.changed),
    likesSummary: { aggregatedTotalLikes: one.likes, selectedLikes: [], likedByCurrentUser: false, totalLikes: one.likes }, message: { attributes: [], text: one.text }, ...(one.picture !== null && { content: [{ type: 'IMAGE', entity: { image: one.picture } }] }),
    object: threadOf(post), ...(one.parent !== null && { parentComment: commentUrn(post, one.parent) }),
  })
  const SPEAKS = { scope: 'w_organization_social_feed' as const, roles: ['ADMINISTRATOR', 'DIRECT_SPONSORED_CONTENT_POSTER', 'RECRUITING_POSTER'] as Role[] }
  const HEARS: Role[] = ['ADMINISTRATOR', 'DIRECT_SPONSORED_CONTENT_POSTER']
  function makeComment(who: Who, { post, comment }: ReturnType<typeof threadIn>, body: Record<string, unknown>): Answer {
    writes(who, body.actor, 'actor', 'socialActions.CREATE', SPEAKS, 'w_member_social_feed')
    const unknown = Object.keys(body).find((name) => !['actor', 'object', 'message', 'parentComment', 'content'].includes(name))
    if (unknown !== undefined || body.content !== undefined) throw new No(403, 'ACCESS_DENIED', `Unpermitted fields present in REQUEST_BODY: Data Processing Exception while processing fields [/${unknown ?? 'content'}]`)
    if (body.object !== threadOf(post) && body.object !== urnOf(post)) throw body.object === undefined ? missing('object') : wrong('object', body.object)
    const text = isRecord(body.message) ? body.message.text : undefined
    if (typeof text !== 'string') throw missing('message')
    if (text === '') throw new No(400, 'INVALID_VALUE_BLANK_FIELD', 'message cannot be blank')
    if (text.length > 1_250) throw new No(400, 'FIELD_LENGTH_TOO_LONG', 'message length exceeds the allowed maximum')
    if ((comment === null) !== (body.parentComment === undefined) || (comment && body.parentComment !== commentUrn(post, comment.id))) throw wrong('parentComment', body.parentComment)
    if (comment && comment.parent !== null) throw wrong('parentComment', body.parentComment)
    // "Comment create throttled": how many there may be in a minute is not documented
    if (limits.take(`linkedin/comments/${who.person.key}`, 20, 20 / 60) !== null) throw new No(429, 'TOO_MANY_REQUESTS', 'Comment create throttled: creation rate limit exceeded for member')
    const actor = body.actor as string
    const made = say(post, actor, text, now().getTime(), { parent: comment?.id ?? null, agent: actor === personUrn(who.person.email) ? null : personUrn(who.person.email) })
    return { status: 201, headers: { 'x-restli-id': made.id }, body: commentShown(post, made) }
  }

  // ── Lists ────────────────────────────────────────────────────────

  function paged({ path, search, pageSize }: AppCall, rest: Record<string, Rest>, all: readonly unknown[], most = 100): Answer {
    const whole = (name: string, usual: number, from: number, to: number): number => {
      const value = rest[name]
      if (value === undefined) return usual
      if (typeof value !== 'string' || !/^\d{1,9}$/.test(value) || Number(value) < from || Number(value) > to) throw badQuery()
      return Number(value)
    }
    const [start, size] = [whole('start', 0, 0, 1_000_000), whole('count', 10, 1, most)]
    // "Receive less than the count number of results in a page, when there are more posts": the next page begins behind the count all the same
    const part = all.slice(start, start + size).slice(0, pageSize ?? size)
    const next = pageSize !== null && pageSize < size ? start + part.length : start + size
    const left = new URLSearchParams(search)
    left.set('start', String(next))
    left.set('count', String(size))
    return { status: 200, body: { paging: { start, count: size, links: next < all.length ? [{ type: 'application/json', rel: 'next', href: `${path}?${left}` }] : [] }, elements: part } }
  }

  // ── Pages and their numbers ───────────────────────────────────────────────

  function pageShown(page: PageOf, isOurs: boolean): Record<string, unknown> {
    const localized = page.names
    const [locale] = Object.keys(localized)
    const [language, country] = locale!.split('_')
    return {
      vanityName: page.vanity, localizedName: localized[locale!], name: { localized, preferredLocale: { country, language } }, primaryOrganizationType: page.kind, id: page.id, ...(page.website !== null && { localizedWebsite: page.website }),
      locations: page.places.map(({ town, street, postalCode, country: land, main }) => ({ locationType: main ? 'HEADQUARTERS' : 'OTHER', address: { city: town, country: land, ...(street && { line1: street }), ...(postalCode && { postalCode }) }, geoLocation: 'urn:li:geo:100754108', streetAddressFieldState: 'UNSET_OPT_OUT' })),
      ...(isOurs && { groups: [], versionTag: '111146657', organizationType: 'PRIVATELY_HELD', defaultLocale: { country, language }, alternativeNames: page.also.map((name) => ({ localized: { [locale!]: name }, preferredLocale: { country, language } })), specialties: [], localizedSpecialties: [], industries: ['urn:li:industry:4'], staffCountRange: page.size, localizedDescription: page.about, description: { localized: { [locale!]: page.about }, preferredLocale: { country, language } }, ...(page.founded !== null && { foundedOn: { year: page.founded } }), $URN: urnOfPage(page) }),
    }
  }
  const sharesOf = (all: readonly Post[]): Record<string, number> => {
    const sum = (of: (post: Post) => number) => all.reduce((before, one) => before + of(one), 0)
    const [impressionCount, clickCount, likeCount, commentCount, shareCount] = [sum(({ shown }) => shown.impressions), sum(({ shown }) => shown.clicks), sum(({ reactions }) => reactions.length), sum(({ comments }) => comments.length), sum(({ shown }) => shown.shares)]
    return { uniqueImpressionsCount: sum(({ shown }) => shown.unique), clickCount, engagement: impressionCount === 0 ? 0 : (clickCount + likeCount + commentCount + shareCount) / impressionCount, likeCount, commentCount, shareCount, impressionCount }
  }
  /** The days that were asked for. Those of the last two days are not counted yet. */
  function daysIn(value: Rest | undefined): number[] | null {
    if (value === undefined) return null
    const { timeRange, timeGranularityType } = value as Record<string, Rest>
    const { start, end } = (timeRange ?? {}) as Record<string, Rest>
    if (!['DAY', 'MONTH'].includes(String(timeGranularityType)) || !/^\d+$/.test(String(start)) || (end !== undefined && !/^\d+$/.test(String(end)))) throw badQuery()
    if (timeGranularityType !== 'DAY') throw badQuery()
    const today = Math.floor(now().getTime() / DAY) * DAY
    if (Number(start) < today - 13 * 31 * DAY) throw new No(400, 'ILLEGAL_ARGUMENT', 'timeIntervals must lie in the last 12 months')
    const days = []
    for (let day = Math.floor(Number(start) / DAY) * DAY; day < (end === undefined ? today : Number(end)) && day < today - DAY; day += DAY) days.push(day)
    return days
  }
  /** The same number for the same day, whoever asks and whenever. */
  const chance = (page: PageOf, day: number, what: string, most: number): number => digest(`${page.key}/${day}/${what}`).readUInt32BE(0) % most

  // ── The interface ─────────────────────────────────────────────────────

  function answer(call: AppCall, who: Who): Answer {
    const { method, headers } = call
    const path = call.path.slice('/rest'.length)
    if (headers['linkedin-version'] === undefined) throw new No(400, 'VERSION_MISSING', 'A version must be present. Please specify a version by adding the LinkedIn-Version header.')
    const version = headers['linkedin-version']
    const months = (year: number, month: number) => year * 12 + month
    const [today, asked] = [months(now().getUTCFullYear(), now().getUTCMonth() + 1), months(Number(version.slice(0, 4)), Number(version.slice(4)))]
    // "all versions are scheduled for deprecation after a specific time window (e.g., 12 months)"
    if (!/^\d{4}(0[1-9]|1[0-2])$/.test(version) || asked > today || asked < today - 12) throw new No(426, 'NONEXISTENT_VERSION', `Requested version ${version} is not active`)
    if (headers['x-restli-protocol-version'] !== '2.0.0') throw badQuery()
    const rest: Record<string, Rest> = Object.fromEntries(call.search.split('&').filter((one) => one !== '').map((one) => {
      const [name, ...value] = one.split('=')
      return [decoded(name!), restOf(value.join('='), badQuery)]
    }))
    const body = (): Record<string, unknown> => {
      const given = mediaType(headers) === 'application/json' ? jsonOf(call.body) : undefined
      if (!isRecord(given)) throw new No(400, 'ILLEGAL_ARGUMENT', 'The body is not valid JSON')
      return given
    }
    const finder = (name: string): void => { if (rest.q !== name) throw badQuery() }
    const part = (pattern: RegExp): string[] | null => pattern.exec(path)?.slice(1) ?? null
    const listed = (value: Rest | undefined): string[] => {
      if (!Array.isArray(value) || value.some((one) => typeof one !== 'string')) throw badQuery()
      return value as string[]
    }

    let found: string[] | null
    if (method === 'GET' && path === '/organizationAcls') {
      needs(who, 'organizationAcls.FINDER-roleAssignee', 'rw_organization_admin', 'r_organization_admin')
      finder('roleAssignee')
      const all = PAGES.flatMap((page) => page.roles.flatMap(([key, role, state = 'APPROVED']) => (key === who.person.key && (rest.state === undefined || rest.state === state) && (rest.role === undefined || rest.role === role) ? [{ role, organization: urnOfPage(page), roleAssignee: personUrn(who.person.email), state }] : [])))
      return paged(call, rest, all)
    }
    if (method === 'GET' && path === '/organizations') {
      needs(who, 'organizations.FINDER-vanityName', 'rw_organization_admin', 'r_organization_admin')
      finder('vanityName')
      if (typeof rest.vanityName !== 'string') throw badQuery()
      const name = rest.vanityName.toLowerCase()
      return paged(call, rest, PAGES.filter(({ vanity }) => vanity === name).map((page) => pageShown(page, false)))
    }
    if (method === 'GET' && (found = part(/^\/organizations\/(\d+)$/))) {
      needs(who, 'organizations.GET', 'rw_organization_admin', 'r_organization_admin')
      const page = PAGES.find(({ id }) => String(id) === found![0])
      if (!page) throw new No(404, 'NOT_FOUND', 'Could not find entity')
      if (!has(who.person, page, 'ADMINISTRATOR')) throw new No(403, 'ACCESS_DENIED', `Viewer don't have permission to the ADMIN_ONLY VisibilityReduction for ${urnOfPage(page)}`)
      return { status: 200, body: pageShown(page, true) }
    }
    if (method === 'GET' && path === '/organizationsLookup') {
      needs(who, 'organizationsLookup.BATCH_GET', 'rw_organization_admin', 'r_organization_admin')
      const ids = listed(rest.ids)
      const there = ids.flatMap((id) => PAGES.filter((one) => String(one.id) === id))
      const lost = ids.filter((id) => !there.some((one) => String(one.id) === id))
      return { status: 200, body: { results: Object.fromEntries(there.map((page) => [page.id, pageShown(page, false)])), statuses: Object.fromEntries(ids.map((id) => [id, lost.includes(id) ? 404 : 200])), errors: Object.fromEntries(lost.map((id) => [id, { message: 'Could not find entity', status: 404 }])) } }
    }
    if (method === 'GET' && (found = part(/^\/networkSizes\/([^/]+)$/))) {
      needs(who, 'networkSizes.GET', 'rw_organization_admin', 'r_organization_admin')
      if (/[:()]/.test(found[0]!)) throw badPath()
      if (rest.edgeType !== 'COMPANY_FOLLOWED_BY_MEMBER') throw badQuery()
      const page = pageIn(decoded(found[0]!))
      if (!page) throw new No(404, 'NOT_FOUND', 'Could not find entity')
      return { status: 200, body: { firstDegreeSize: page.followers } }
    }
    if (method === 'GET' && path === '/organizationalEntityShareStatistics') {
      const page = administered(who, rest.organizationalEntity, 'organizationalEntityShareStatistics.FINDER-organizationalEntity')
      finder('organizationalEntity')
      const [organizationalEntity, ours] = [urnOfPage(page), posts.filter((one) => one.author === urnOfPage(page) && !one.isGone)]
      const days = daysIn(rest.timeIntervals)
      if (rest.shares !== undefined || rest.ugcPosts !== undefined) {
        // "Shares that are not returned can be assumed to have counts of 0"
        const some = (kind: Post['kind'], ids: string[]) => ours.filter((one) => one.kind === kind && ids.includes(urnOf(one)) && one.shown.impressions > 0).map((one) => ({ [kind]: urnOf(one), totalShareStatistics: sharesOf([one]), organizationalEntity }))
        return { status: 200, body: { paging: { count: 10, start: 0, links: [] }, elements: [...(rest.shares === undefined ? [] : some('share', listed(rest.shares))), ...(rest.ugcPosts === undefined ? [] : some('ugcPost', listed(rest.ugcPosts)))] } }
      }
      const elements = days === null ? [{ totalShareStatistics: sharesOf(ours), organizationalEntity }] : days.map((day) => {
        const [impressionCount, clickCount, likeCount] = [40 + chance(page, day, 'shown', 60), chance(page, day, 'clicks', 9), chance(page, day, 'likes', 5)]
        return { totalShareStatistics: { uniqueImpressionsCount: Math.ceil(impressionCount / 2), clickCount, engagement: (clickCount + likeCount) / impressionCount, likeCount, commentCount: 0, shareCount: 0, impressionCount }, organizationalEntity, timeRange: { start: day, end: day + DAY } }
      })
      return { status: 200, body: { paging: { count: 10, start: 0, links: [] }, elements } }
    }
    if (method === 'GET' && path === '/organizationPageStatistics') {
      const page = administered(who, rest.organization, 'organizationPageStatistics.FINDER-organization')
      finder('organization')
      const views = (pageViews: number) => ({ clicks: { desktopCustomButtonClickCounts: [], mobileCustomButtonClickCounts: [] }, views: { allPageViews: { pageViews }, overviewPageViews: { pageViews } } })
      // "start: exclusive", "end: inclusive"
      const days = daysIn(rest.timeIntervals)?.slice(1)
      const elements = days === undefined ? [{ organization: urnOfPage(page), totalPageStatistics: views(1_696) }] : days.map((day) => ({ organization: urnOfPage(page), timeRange: { start: day, end: day + DAY }, totalPageStatistics: views(5 + chance(page, day, 'views', 20)) }))
      return { status: 200, body: { paging: { count: 10, start: 0, links: [] }, elements } }
    }
    if (method === 'GET' && path === '/organizationalEntityFollowerStatistics') {
      const page = administered(who, rest.organizationalEntity, 'organizationalEntityFollowerStatistics.FINDER-organizationalEntity')
      finder('organizationalEntity')
      const elements = (daysIn(rest.timeIntervals) ?? []).map((day) => ({ timeRange: { start: day, end: day + DAY }, followerGains: { organicFollowerGain: chance(page, day, 'followers', 6), paidFollowerGain: chance(page, day, 'paid', 2) }, organizationalEntity: urnOfPage(page) }))
      return { status: 200, body: { paging: { count: 10, start: 0, links: [] }, elements } }
    }
    if (method === 'GET' && path === '/organizationalEntityNotifications') {
      const page = administered(who, rest.organizationalEntity, 'organizationalEntityNotifications.FINDER-criteria')
      finder('criteria')
      const actions = listed(rest.actions)
      const { start = '0', end = '9'.repeat(15) } = (rest.timeRange ?? {}) as Record<string, string>
      const all = told.filter((one) => one.page === urnOfPage(page) && actions.includes(one.action) && one.at >= Math.max(Number(start), now().getTime() - 60 * DAY) && one.at < Number(end)).sort((a, b) => b.at - a.at)
      return paged(call, rest, all.map((one) => ({ ...(one.activity !== null && { generatedActivity: one.activity }), lastModifiedAt: one.at, notificationId: one.id, sourcePost: one.post, action: one.action, organizationalEntity: one.page })))
    }

    if (path === '/posts' && method === 'GET') {
      if (headers['x-restli-method'] !== 'FINDER') throw badQuery()
      finder('author')
      const what = 'partnerApiPostsExternal.FINDER-author'
      const page = typeof rest.author === 'string' ? pageIn(rest.author) : undefined
      if (!page) throw noAccess(what)
      needs(who, what, 'r_organization_social')
      if (!has(who.person, page, ...CARES)) throw noAccess(what)
      if (!['CREATED', 'LAST_MODIFIED', undefined].includes(rest.sortBy as string | undefined)) throw badQuery()
      const by = rest.sortBy === 'CREATED' ? ('made' as const) : ('changed' as const)
      return paged(call, rest, posts.filter((one) => one.author === rest.author && !one.isGone).sort((a, b) => b[by] - a[by] || Number(BigInt(b.id) - BigInt(a.id))).map(postShown))
    }
    if (path === '/posts' && method === 'POST') return makePost(who, body())
    if ((found = part(/^\/posts\/([^/]+)$/))) {
      const post = postIn(found[0]!)
      if (method === 'GET') {
        if (post.isGone) throw new No(404, 'NOT_FOUND', 'Could not find entity')
        reads(who, post, 'partnerApiPostsExternal.GET', 'r_organization_social', CARES)
        return { status: 200, body: postShown(post) }
      }
      if (method !== 'DELETE' && method !== 'POST') throw new No(405, 'METHOD_NOT_ALLOWED', 'This method is not allowed')
      writes(who, post.author, 'author', `partnerApiPostsExternal.${method === 'POST' ? 'PARTIAL_UPDATE' : 'DELETE'}`, { scope: 'w_organization_social', roles: CARES }, 'w_member_social')
      if (method === 'DELETE') {
        // "Post deletions are idempotent"
        post.isGone = true
        return { status: 204 }
      }
      if (headers['x-restli-method'] !== 'PARTIAL_UPDATE') throw new No(400, 'ILLEGAL_ARGUMENT', 'X-RestLi-Method must be PARTIAL_UPDATE')
      if (post.isGone) throw new No(404, 'NOT_FOUND', 'Could not find entity')
      const { patch } = body()
      const set = isRecord(patch) && isRecord(patch.$set) ? patch.$set : {}
      if (Object.keys(set).join() !== 'commentary') throw wrong('patch', patch)
      ;[post.commentary, post.changed, post.isEdited] = [commentaryIn(set.commentary), now().getTime(), true]
      return { status: 204 }
    }

    if ((found = part(/^\/(images|documents)$/)) && method === 'POST') {
      if (rest.action !== 'initializeUpload') throw badQuery()
      const kind = found[0] === 'images' ? ('image' as const) : ('document' as const)
      const { initializeUploadRequest: request } = body()
      const owner = isRecord(request) ? request.owner : undefined
      writes(who, owner, 'owner', `${kind}s.ACTION-initializeUpload`, { scope: 'w_organization_social', roles: ['ADMINISTRATOR', 'DIRECT_SPONSORED_CONTENT_POSTER', 'CONTENT_ADMINISTRATOR'] }, 'w_member_social')
      const id = `${kind === 'image' ? 'C4E10' : 'D5510'}${digest(`linkedin/${++count}`).toString('base64url').slice(0, 14)}`
      const one: Media = { urn: `urn:li:${kind}:${id}`, kind, owner: owner as string, path: `/dms-uploads/${id}/${kind === 'image' ? 'uploaded-image' : 'ads-uploadedDocument'}/0`, until: now().getTime() + DAY, bytes: null, readyAt: Infinity, isBroken: false }
      media.push(one)
      return { status: 200, body: { value: { uploadUrlExpiresAt: one.until, uploadUrl: `https://${SITE}${one.path}?ca=vector_ads&cn=uploads&sync=0&v=beta&ut=08zHQjMjAOLqc1`, [kind]: one.urn } } }
    }
    if ((found = part(/^\/(images|documents)\/([^/]+)$/)) && method === 'GET') {
      const [kinds, raw] = found
      if (/[:()]/.test(raw!)) throw badPath()
      const one = media.find(({ urn }) => urn === decoded(raw!))
      // "tokens with only w_member_social permissions would be unable to perform a GET call"
      const isAllowed = one && (one.owner === personUrn(who.person.email) || has(who.person, pageIn(one.owner)!, 'ADMINISTRATOR', 'DIRECT_SPONSORED_CONTENT_POSTER', 'CONTENT_ADMINISTRATOR'))
      if (!who.scopes.includes('w_organization_social') || !letIn.has('w_organization_social') || (one && !isAllowed)) throw new No(403, null, `Accessing this ${kinds!.slice(0, -1)} resource is forbidden. Please check your permissions for this resource`)
      if (!one) throw new No(404, 'NOT_FOUND', 'Could not find entity')
      return { status: 200, body: { owner: one.owner, id: one.urn, status: one.bytes === null ? 'WAITING_UPLOAD' : one.isBroken ? 'PROCESSING_FAILED' : one.readyAt > now().getTime() ? 'PROCESSING' : 'AVAILABLE' } }
    }

    if ((found = part(/^\/socialActions\/([^/]+)\/comments(?:\/([^/]+))?$/))) {
      const [thread, id] = found
      const { post, comment } = threadIn(thread!)
      if (id === undefined && method === 'POST') return makeComment(who, { post, comment }, body())
      if (id !== undefined && method === 'DELETE') {
        const one = post.comments.find((each) => each.id === id)
        if (!one) throw new No(404, 'NOT_FOUND', 'Could not find entity')
        // "actor: only when deleting comment as an organization"
        const actor = rest.actor ?? personUrn(who.person.email)
        writes(who, actor, 'actor', 'socialActions.DELETE', SPEAKS, 'w_member_social_feed')
        if (one.actor !== actor) throw noAccess('socialActions.DELETE')
        post.comments = post.comments.filter((each) => each !== one && each.parent !== one.id)
        return { status: 204 }
      }
      if (method !== 'GET') throw new No(405, 'METHOD_NOT_ALLOWED', 'This method is not allowed')
      reads(who, post, `socialActions.${id === undefined ? 'GET_ALL' : 'GET'}`, 'r_organization_social_feed', HEARS)
      if (id === undefined) return paged(call, rest, post.comments.filter((one) => one.parent === (comment?.id ?? null)).map((one) => commentShown(post, one)))
      const one = post.comments.find((each) => each.id === id)
      if (!one) throw new No(404, 'NOT_FOUND', 'Could not find entity')
      return { status: 200, body: commentShown(post, one) }
    }
    if (method === 'GET' && (found = part(/^\/socialMetadata\/([^/]+)$/))) {
      const { post, comment } = threadIn(found[0]!)
      reads(who, post, 'socialMetadata.GET', 'r_organization_social_feed', HEARS)
      const below = comment ? post.comments.filter(({ parent }) => parent === comment.id) : post.comments
      const kinds = comment ? (comment.likes > 0 ? { LIKE: { reactionType: 'LIKE', count: comment.likes } } : {}) : Object.fromEntries(REACTIONS.flatMap((kind) => {
        const some = post.reactions.filter((one) => one.kind === kind).length
        return some > 0 ? [[kind, { reactionType: kind, count: some }]] : []
      }))
      return { status: 200, body: { reactionSummaries: kinds, commentsState: 'OPEN', commentSummary: { count: below.length, topLevelCount: comment ? below.length : below.filter(({ parent }) => parent === null).length }, entity: comment ? commentUrn(post, comment.id) : threadOf(post) } }
    }
    if (method === 'GET' && path.startsWith('/reactions/')) {
      const key = restOf(path.slice('/reactions/'.length), badPath)
      if (typeof key === 'string' || Array.isArray(key) || Object.keys(key).join() !== 'entity' || typeof key.entity !== 'string') throw badPath()
      finder('entity')
      const { post, comment } = threadIn(encodeURIComponent(key.entity).replace(/[()]/g, (sign) => `%${sign.charCodeAt(0).toString(16)}`))
      reads(who, post, 'reactions.FINDER-entity', 'r_organization_social_feed', HEARS)
      const root = comment ? commentUrn(post, comment.id) : threadOf(post)
      const sort = isRecord(rest.sort) ? rest.sort.value : 'REVERSE_CHRONOLOGICAL'
      if (!['CHRONOLOGICAL', 'REVERSE_CHRONOLOGICAL', 'RELEVANCE'].includes(String(sort))) throw badQuery()
      const all = (comment ? [] : post.reactions).toSorted((a, b) => (sort === 'CHRONOLOGICAL' ? a.at - b.at : b.at - a.at)).map((one) => ({ id: `urn:li:reaction:(${one.by},${root})`, lastModified: { actor: one.by, time: one.at }, reactionType: one.kind, created: { actor: one.by, time: one.at }, root }))
      return paged(call, rest, all)
    }
    throw new No(404, 'RESOURCE_NOT_FOUND', `No virtual resource found for ${path}`)
  }

  // ── Signing in ─────────────────────────────────────────────────────

  function authorize(call: AppCall): Answer {
    // The fields of PKCE are for programs without a secret, at /oauth/native-pkce/authorization
    if (call.query.get('code_challenge') !== null) return { status: 400, body: 'code_challenge is not taken here' }
    const scopes = (call.query.get('scope') ?? '').split(' ')
    const refused = scopes.find((scope) => !letIn.has(scope))
    const back = signIn.authorize(call)
    const location = back.headers?.location
    if (refused === undefined && !location?.includes('error=')) return back
    if (location === undefined && back.status !== 200) return back
    const to = new URL(location ?? call.query.get('redirect_uri')!)
    const state = call.query.get('state')
    for (const name of [...to.searchParams.keys()]) if (['error', 'code', 'state'].includes(name)) to.searchParams.delete(name)
    const [error, why] = refused !== undefined ? ['unauthorized_scope_error', `Scope "${refused}" is not authorized for your application`] : location!.includes('access_denied') ? ['user_cancelled_authorize', 'The user cancelled the authorization'] : ['invalid_request', 'The request is not one that can be answered']
    to.searchParams.set('error', error!)
    to.searchParams.set('error_description', why!)
    if (state !== null) to.searchParams.set('state', state)
    return { status: 302, headers: { location: to.href, 'cache-control': 'no-store' } }
  }
  const YEAR = 365 * DAY
  async function token(call: AppCall): Promise<Answer> {
    const no = (status: number, why: string): Answer => ({ status, headers: { 'cache-control': 'no-store' }, body: { error: 'invalid_request', error_description: why } })
    const form = await formOf(call)
    if (!form) return no(400, 'A required parameter "grant_type" is missing')
    for (const name of ['grant_type', 'client_id', 'client_secret']) if (!form.get(name)) return no(400, `A required parameter "${name}" is missing`)
    if (form.get('code_verifier') !== undefined) return no(400, 'Code verifier does not match')
    const old = String(form.get('refresh_token') ?? '')
    const given = await signIn.token(call)
    if (given.status !== 200) return form.get('grant_type') === 'refresh_token' ? no(400, 'The provided authorization grant or refresh token is invalid, expired or revoked') : no(given.status, given.status === 401 ? 'Client authentication failed' : 'Unable to retrieve access token: authorization code not found')
    const { token_type: _, ...body } = given.body as Record<string, unknown>
    // a refresh token holds for a year from the first sign-in, and a renewal gives it back as it was
    const refresh = signIn.grants.refresh.get(String(body.refresh_token ?? old))!
    if (body.refresh_token !== undefined) refresh.until = now().getTime() + YEAR
    return { ...given, body: { ...body, refresh_token: body.refresh_token ?? old, refresh_token_expires_in: Math.floor((refresh.until - now().getTime()) / 1_000) } }
  }
  /** Where the bytes of a file go. */
  function take(call: AppCall, who: Who): Answer {
    const one = media.find(({ path }) => path === call.path)
    if (!one || call.query.get('ut') === null || one.until <= now().getTime()) return { status: 404, body: '' }
    if (call.method !== 'PUT') return { status: 405, body: '' }
    if (one.owner !== personUrn(who.person.email) && !has(who.person, pageIn(one.owner)!, ...CARES)) return { status: 403, body: '' }
    ;[one.bytes, one.readyAt, one.isBroken] = [call.body.byteLength, now().getTime() + readsFor, kindOf(call.body) !== one.kind]
    return { status: 201, body: '' }
  }

  const refused = ({ status, code, message, headers }: No): Answer => ({ status, headers: { ...headers }, body: { ...(code !== null && { code }), message, status } })
  function whoIs(call: AppCall): Who {
    if (bearerOf(call.headers.authorization) === null) throw new No(401, 'EMPTY_ACCESS_TOKEN', 'Empty oauth2 access token')
    const found = signIn.who(call)
    if (typeof found === 'string') throw found === 'expired' ? new No(401, 'EXPIRED_ACCESS_TOKEN', 'The token used in the request has expired') : new No(401, 'REVOKED_ACCESS_TOKEN', 'The token used in the request has been revoked by the user')
    return found
  }

  reset()
  const people = [...PEOPLE.filter(({ outside }) => !outside), ...CUSTOMERS]
  const keyOf = (urn: string): string => people.find(({ email }) => personUrn(email) === urn)?.key ?? PAGES.find((one) => urnOfPage(one) === urn)?.key ?? urn
  const postNamed = (input: Input): Post => {
    const urn = textIn(input, 'post')
    const post = posts.find((one) => !one.isGone && [urnOf(one), threadOf(one)].includes(urn))
    if (!post) throw new BadCommand('there is no such post')
    return post
  }
  return {
    name: 'linkedin',
    label: 'LinkedIn: pages, posts, comments, reactions and their numbers',
    hosts: [API, SITE],
    async handle(call) {
      if (call.host === SITE && call.path === '/oauth/v2/authorization' && call.method === 'GET') return authorize(call)
      if (call.host === SITE && call.path === '/oauth/v2/accessToken' && call.method === 'POST') return token(call)
      try {
        const isApi = call.host === API && /^\/(rest|v2)\//.test(call.path)
        if (!isApi && !call.path.startsWith('/dms-uploads/')) return { status: 404, body: '' }
        const who = whoIs(call)
        if (!isApi) return take(call, who)
        // "These limits reset at midnight UTC every day"
        if (isDayUsed > now().getTime() || limits.take(`linkedin/${who.person.key}`, 5_000, 5_000 / 86_400) !== null) throw dayUsedUp()
        if (call.path !== '/v2/me') return answer(call, who)
        needs(who, 'me.GET', 'r_basicprofile')
        const [first, ...last] = who.person.name.split(' ')
        const named = (text: string) => ({ localized: { en_US: text }, preferredLocale: { country: 'US', language: 'en' } })
        return { status: 200, body: { firstName: named(first!), localizedFirstName: first, lastName: named(last.join(' ')), localizedLastName: last.join(' '), headline: named('Works at Fabrikam'), localizedHeadline: 'Works at Fabrikam', vanityName: who.person.name.toLowerCase().replaceAll(' ', '-'), id: linkedInPerson(who.person.email) } }
      } catch (error) {
        if (error instanceof No) return refused(error)
        throw error
      }
    },
    failure(kind, call) {
      if (kind === 'limit_429') return refused(new No(429, 'TOO_MANY_REQUESTS', 'The API rate limit has been exceeded'))
      if (kind === 'error_500') return refused(new No(500, 'INTERNAL_SERVER_ERROR', 'Internal Server Error'))
      signIn.end(call)
      return refused(new No(401, 'EXPIRED_ACCESS_TOKEN', 'The token used in the request has expired'))
    },
    state: () => ({
      posts: posts.filter(({ isGone }) => !isGone).map((post) => {
        const { text, names, tags } = littleOf(post.commentary)
        // "If there's no match, text appears as normal text"
        const leads = names.filter(({ name, urn }) => {
          const [page, person] = [pageIn(urn), people.find(({ email }) => personUrn(email) === urn)]
          return page ? Object.values(page.names).includes(name) : person !== undefined && [person.name, ...person.name.split(' ')].includes(name)
        })
        return { post: urnOf(post), activity: threadOf(post), by: keyOf(post.author), text, names: leads.map(({ urn }) => keyOf(urn)), tags, seenBy: post.visibility, content: post.content, stays: post.stays, isEdited: post.isEdited, comments: post.comments.map((one) => ({ comment: commentUrn(post, one.id), by: keyOf(one.actor), text: one.text, below: one.parent === null ? null : commentUrn(post, one.parent) })) }
      }),
      files: media.map(({ urn, kind, owner, bytes }) => ({ urn, kind, by: keyOf(owner), bytes })), let_in: [...letIn], sign_ins: signIn.state(),
    }),
    signIns: () => ({ ...signIn.signIns(), api: `${at(API)}/rest`, authorize: `${at(SITE)}/oauth/v2/authorization`, pages: Object.fromEntries(PAGES.map(({ key, id }) => [key, String(id)])), people: Object.fromEntries(people.map(({ key, email }) => [key, linkedInPerson(email)])) }),
    guide: {
      follows: [`${MARKETING}/shares/posts-api`, `${MARKETING}/shares/little-text-format`, `${MARKETING}/shares/comments-api`, `${MARKETING}/shares/reactions-api`, `${MARKETING}/shares/social-metadata-api`, `${MARKETING}/shares/images-api`, `${MARKETING}/shares/documents-api`, `${MARKETING}/organizations/organization-access-control-by-role`, `${MARKETING}/organizations/organization-lookup-api`, `${MARKETING}/organizations/share-statistics`, `${MARKETING}/organizations/page-statistics`, `${MARKETING}/organizations/follower-statistics`, `${MARKETING}/organizations/organization-social-action-notifications`, `${DOCS}/shared/authentication/authorization-code-flow`, `${DOCS}/shared/authentication/programmatic-refresh-tokens`, `${DOCS}/marketing/versioning`, `${DOCS}/shared/api-guide/concepts/rate-limits`, `${DOCS}/shared/api-guide/concepts/error-handling`],
      read: '2026-12-30',
      notPlayed: ['videos, polls, events, several pictures in one post, advertisements, and passing a post on', 'events that LinkedIn sends (webhooks)', 'changing a comment, pictures in comments, and reactions of a program', 'the numbers of single days are made up, and a post does not change them', 'searching for pages by the domain of their mails'],
      refusals: [
        { what: 'A right that LinkedIn has not let the program have', answer: 'back from the page of consent with unauthorized_scope_error, and 403 ACCESS_DENIED', document: `${DOCS}/marketing/increasing-access` },
        { what: 'A page on which the account has no role that is enough', answer: '403 ACCESS_DENIED', document: `${MARKETING}/organizations/organization-access-control-by-role` },
        { what: 'Reading the posts of a person, which needs r_member_social', answer: '403 ACCESS_DENIED', document: `${MARKETING}/shares/posts-api#find-posts-by-authors` },
        { what: 'A sign of "little text" without the stroke before it', answer: '400 INVALID_VALUE_FOR_FIELD', document: `${MARKETING}/shares/little-text-format` },
        { what: 'A post of more than 3,000 signs', answer: '400 FIELD_LENGTH_TOO_LONG', document: `${MARKETING}/shares/posts-api#api-error-details` },
        { what: 'The same post again', answer: '422 "Content is a duplicate of urn:li:share:…"', document: `${MARKETING}/shares/posts-api#api-error-details` },
        { what: 'A URN in an address that is not encoded, and brackets that are', answer: '400 "Syntax exception in path variables", "Invalid query parameters passed to request"', document: `${MARKETING}/shares/comments-api#common-retrieval-errors` },
        { what: 'A picture in the answer to a comment', answer: '403 "Unpermitted fields present in REQUEST_BODY"', document: `${MARKETING}/shares/comments-api#common-creation-errors` },
        { what: 'No version, or one that is over', answer: '400 VERSION_MISSING, 426 NONEXISTENT_VERSION', document: `${DOCS}/shared/api-guide/concepts/error-handling#426-version-header-is-deprecated` },
        { what: 'Asking how far a file is, for a program that may only write in the name of a person', answer: '403 "Accessing this image resource is forbidden"', document: `${MARKETING}/shares/images-api#permissions` },
        { what: 'PKCE at the address for programs with a secret', answer: '400', document: `${DOCS}/shared/authentication/authorization-code-flow-native` },
        { what: 'More calls than a day has', answer: '429 "Resource level throttle limit for calls to this resource is reached.", until midnight UTC, and no Retry-After', document: `${DOCS}/shared/api-guide/concepts/rate-limits` },
      ],
    },
    commands: {
      say: {
        takes: '{ post, text, as?, below? } somebody comments: { "post": "urn:li:share:…", "text": "How much is it?", "as": "kim" }. below: the number of a comment that is answered',
        run(input: Input) {
          onlyFields(input, 'post', 'text', 'as', 'below')
          const post = postNamed(input)
          const below = input.below === undefined ? null : post.comments.find(({ id }) => commentUrn(post, id) === input.below)
          if (below === undefined) throw new BadCommand('there is no such comment on this post')
          return { comment: commentUrn(post, say(post, customer(textIn(input, 'as', 'kim')), textIn(input, 'text'), now().getTime(), { parent: below?.id ?? null }).id) }
        },
      },
      react: {
        takes: '{ post, kind, as? } somebody reacts: { "post": "urn:li:share:…", "kind": "PRAISE", "as": "una" }',
        run(input: Input) {
          onlyFields(input, 'post', 'kind', 'as')
          const kind = textIn(input, 'kind') as ReactionKind
          if (!REACTIONS.includes(kind)) throw new BadCommand(`kind is one of ${REACTIONS.join(', ')}`)
          postNamed(input).reactions.push({ by: customer(textIn(input, 'as', 'kim')), kind, at: now().getTime() })
        },
      },
      let_in: {
        takes: '{ "scopes": ["r_basicprofile", "w_member_social"] } what LinkedIn has let the program have. Without it, everything',
        run(input: Input) {
          onlyFields(input, 'scopes')
          const { scopes = LINKEDIN_SCOPES } = input as { scopes?: readonly string[] }
          if (!Array.isArray(scopes) || scopes.some((one) => !(LINKEDIN_SCOPES as readonly unknown[]).includes(one))) throw new BadCommand(`scopes are some of ${LINKEDIN_SCOPES.join(', ')}`)
          letIn = new Set(scopes)
        },
      },
      day_is_used_up: { takes: 'nothing: every call is refused until midnight UTC', run: () => { isDayUsed = (Math.floor(now().getTime() / DAY) + 1) * DAY } },
      reads_files_for: {
        takes: '{ "seconds": 30 } so long LinkedIn works on a file before a post can have it',
        run(input: Input) {
          onlyFields(input, 'seconds')
          if (typeof input.seconds !== 'number' || !Number.isInteger(input.seconds) || input.seconds < 0 || input.seconds > 3_600) throw new BadCommand('seconds is a whole number from 0 to 3600')
          readsFor = input.seconds * 1_000
        },
      },
      ...signIn.commands,
    },
    messages: () => posts.filter(({ isGone }) => !isGone).sort((a, b) => a.made - b.made).slice(-20).map((post) => ({ at: new Date(post.made).toISOString(), from: keyOf(post.author), place: 'LinkedIn', text: littleOf(post.commentary).text, ...(post.comments.length > 0 && { more: post.comments.map((one) => `${keyOf(one.actor)}: ${one.text}`).join('\n') }) })),
    account: (person: Person) => signIn.account(person),
    reset,
  }
}
