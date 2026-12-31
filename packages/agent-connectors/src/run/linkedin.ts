/**
 * LinkedIn: pages of companies, posts, comments, reactions. https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview
 *
 * LinkedIn names everything with a URN, such as "urn:li:share:7132402731377438720" for a post, and takes no key against repeats. So a post of a page and a
 * comment are found again by their text and their time. The posts of a person are shown to no program, and there a person has to look.
 */
import { BadInput, NotDone, NotReady } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { attemptAt, CLOCKS_MS, isText, isTooEarly, textOrNull } from './common.ts'
import { wholeOf } from './files.ts'
import type { AppFile, AppFunctions, AskedAnswer, FunctionParts } from './index.ts'
import type { AppShows, ShownBefore, ShownPart, ShowParts } from './shown.ts'

const [SECOND, MINUTE, DAY] = [1_000, 60_000, 86_400_000]
const FINDER = { 'X-RestLi-Method': 'FINDER' }
const UPDATE = { 'X-RestLi-Method': 'PARTIAL_UPDATE' }
const MB = 1_000_000

/** An answer that holds what was asked for. Half an answer must not become "nobody has commented" or "no followers". */
function said<Answer>({ value }: { value?: Json }, isWhole: (answer: Answer) => boolean = () => true): Answer {
  if (!isObject(value) || !isWhole(value as Answer)) throw new TypeError('LinkedIn gave half an answer.')
  return value as Answer
}
const timeOf = (ms: number): string => new Date(ms).toISOString()

// ── Numbers and addresses ─────────────────────────────────────────────

const pageUrn = (value: Json | undefined): string => {
  const [, number] = /^\s*(?:urn:li:organization:)?(\d{1,20})\s*$/.exec(String(value ?? '')) ?? []
  if (number === undefined) throw new BadInput('A page is named by its number, such as 5515715. "Find the pages that I look after" gives it.')
  return `urn:li:organization:${number}`
}
/** "urn:li:organization:5515715" is the page 5515715 for whoever reads it here. */
const numberIn = (urn: string): string => urn.slice(urn.lastIndexOf(':') + 1)
const personUrn = (id: string): string => (id.startsWith('urn:li:person:') ? id : `urn:li:person:${id}`)
/** Who has written, in the field that says what it is. */
const writer = (actor: string): JsonObject => (actor.startsWith('urn:li:person:') ? { person: numberIn(actor) } : { page: numberIn(actor) })

/** A post by its number, or by the address that somebody has copied: "…/feed/update/urn:li:share:7132/" or "…/posts/acme_lamps-activity-7132-AbCd". */
function postUrn(value: Json | undefined): string {
  let text = String(value ?? '')
  try {
    text = decodeURIComponent(text)
  } catch {
    // then it is no address, and what stands in it counts as it is
  }
  const [, kind, number] = /(?:urn:li:|-)(share|ugcPost|activity)[:-](\d{1,20})(?!\d)/.exec(text) ?? []
  if (kind === undefined) throw new BadInput('A post is named by its number, such as urn:li:share:7132402731377438720, or by its address at LinkedIn.')
  return `urn:li:${kind}:${number}`
}
/** An address names an activity, and only the number of the post itself can be changed. */
function ownPost(value: Json | undefined): string {
  const urn = postUrn(value)
  if (urn.startsWith('urn:li:activity:')) throw new BadInput('This names the activity of a post, and LinkedIn changes a post only by its own number, urn:li:share:… or urn:li:ugcPost:…. "Write a post" and "Read the numbers of a page" give it.')
  return urn
}
const linkOf = (post: string): string => `https://www.linkedin.com/feed/update/${post}/`

interface CommentName { urn: string; of: string; id: string }
/** "urn:li:comment:(urn:li:activity:6631,6636)": the post on which it stands, and its own number. */
function commentIn(value: Json | undefined): CommentName {
  const [, of, id] = /^\s*urn:li:comment:\(((?:urn:li:)?(?:activity|share|ugcPost|article|groupPost):\d{1,20}),\s*(\d{1,20})\)\s*$/.exec(String(value ?? '')) ?? []
  if (of === undefined) throw new BadInput('A comment is named by its whole number, such as urn:li:comment:(urn:li:activity:6631349431612559360,6636062862760562688). "Read the comments on a post" gives it.')
  const post = of.startsWith('urn:li:') ? of : `urn:li:${of}`
  return { urn: `urn:li:comment:(${post},${id})`, of: post, id: id! }
}
const linkOfComment = ({ urn, of }: CommentName): string => `${linkOf(of)}?${new URLSearchParams({ commentUrn: urn })}`

// ── The text of a post ──────────────────────────────────────────────

/** LinkedIn has signs of its own in the text of a post ("little text"), and every other use of them is written with a stroke before it. https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format */
const plain = (text: string): string => text.replace(/[|{}@[\]()<>#\\*_~]/g, '\\$&')
const HASHTAG = /(?<![\p{L}\p{N}_&])[#＃]([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu

interface Named { name: string; urn: string }
const namesIn = (value: Json | undefined): Named[] => (Array.isArray(value) ? value : []).flatMap((one) => {
  const { name, of } = one as { name: string; of: string }
  return [{ name, urn: /^\s*(?:urn:li:organization:)?\d+\s*$/.test(of) ? pageUrn(of) : personUrn(of.trim()) }]
})

/** What a person writes, as LinkedIn takes it: names that lead to a page, words behind "#", and everything else as it stands there. */
export function littleText(text: string, names: readonly Named[] = []): string {
  const marks = names.map(({ name, urn }) => {
    const at = text.indexOf(name)
    if (at < 0) throw new BadInput(`"names" has a name that does not stand in the text. It has to be written the same in both.`)
    return { from: at, to: at + name.length, as: `@[${plain(name)}](${urn})` }
  })
  for (const { index, 0: whole, 1: word } of text.matchAll(HASHTAG)) marks.push({ from: index, to: index + whole.length, as: `{hashtag|\\#|${plain(word!)}}` })
  let made = ''
  let done = 0
  for (const { from, to, as } of marks.sort((a, b) => a.from - b.from)) {
    if (from < done) continue
    made += plain(text.slice(done, from)) + as
    done = to
  }
  return made + plain(text.slice(done))
}
/** And back, as people read it. */
export const plainOf = (little: string): string =>
  little.replace(/\{hashtag\|\\?([#＃])\|((?:\\.|[^\\}])*)\}|@\[((?:\\.|[^\\\]])*)\]\s?\([^)]*\)|\\([\s\S])/g, (_, sign?: string, word?: string, name?: string, one?: string) => (word !== undefined ? `${sign}${word.replace(/\\([\s\S])/g, '$1')}` : (name?.replace(/\\([\s\S])/g, '$1') ?? one!)))

// ── Who writes ────────────────────────────────────────────────────

type Asking = Pick<FunctionParts, 'input' | 'ask' | 'me'>
/** The page for which it is, or the account itself. */
const authorOf = async ({ input, me }: Pick<Asking, 'input' | 'me'>): Promise<string> => (isText(input.page) ? pageUrn(input.page) : personUrn(await me()))

/** As people know who writes. The name of a page needs one right more than writing for it: without that right, its number stands there. */
async function nameOf({ input, ask }: Asking): Promise<{ name: string; handle?: string }> {
  if (isText(input.page)) {
    const page = numberIn(pageUrn(input.page))
    const { status, value } = await ask({ method: 'GET', path: '/organizations/{page}' }, { page }, { takes: [403] })
    const { localizedName, vanityName } = (status === 403 ? {} : said({ value })) as { localizedName?: string; vanityName?: string }
    return { name: localizedName ?? `The page ${page}`, ...(vanityName !== undefined && { handle: `linkedin.com/company/${vanityName}` }) }
  }
  const { localizedFirstName = '', localizedLastName = '', vanityName } = said<{ localizedFirstName?: string; localizedLastName?: string; vanityName?: string }>(await ask({ method: 'GET', at: 'profile', path: '/me' }, {}))
  return { name: `${localizedFirstName} ${localizedLastName}`.trim(), ...(vanityName !== undefined && { handle: `linkedin.com/in/${vanityName}` }) }
}

// ── Pages ─────────────────────────────────────────────────────────

interface Names { localized?: Record<string, string> }
interface Address { line1?: string; line2?: string; postalCode?: string; city?: string; geographicArea?: string; country?: string }
interface Organization {
  id: number
  localizedName?: string
  vanityName?: string
  name?: Names
  alternativeNames?: Names[]
  primaryOrganizationType?: string
  localizedWebsite?: string
  localizedDescription?: string
  staffCountRange?: string
  foundedOn?: { year?: number }
  locations?: Array<{ locationType?: string; address?: Address }>
}
const KINDS: Readonly<Record<string, string>> = { SCHOOL: 'school', BRAND: 'showcase_page', NONE: 'company' }
const PATHS: Readonly<Record<string, string>> = { SCHOOL: 'school', BRAND: 'showcase' }
const pageLink = ({ id, vanityName, primaryOrganizationType: kind = 'NONE' }: Organization): string => `https://www.linkedin.com/${PATHS[kind] ?? 'company'}/${vanityName === undefined ? id : encodeURIComponent(vanityName)}/`
/** "SIZE_201_TO_500" */
const sizeOf = (range: string): string => range.replace(/^SIZE_/, '').replace('_TO_', ' to ').replace('_OR_MORE', ' or more')

function companyFrom(one: Organization): JsonObject {
  const { id, localizedName, name, alternativeNames = [], primaryOrganizationType: kind = 'NONE', localizedWebsite, localizedDescription, staffCountRange, foundedOn, locations = [] } = one
  const all = [name, ...alternativeNames].flatMap((each) => Object.values(each?.localized ?? {}))
  const first = localizedName ?? all[0]
  if (typeof id !== 'number' || first === undefined) throw new TypeError('LinkedIn gave half an answer.')
  const others = [...new Set(all)].filter((each) => each !== first)
  const places = locations.flatMap(({ locationType, address = {} }) => {
    const { line1, line2, postalCode, city, geographicArea, country } = address
    const street = [line1, line2].filter(isText).join(', ')
    const place = { ...(street !== '' && { street }), ...(postalCode && { postalCode }), ...(city && { town: city }), ...(geographicArea && { state: geographicArea }), ...(country && { country }) }
    return Object.keys(place).length === 0 ? [] : [{ ...place, isMain: locationType === 'HEADQUARTERS' }]
  })
  return {
    page: String(id), name: first, ...(others.length > 0 && { otherNames: others }), ...(KINDS[kind] !== undefined && { kind: KINDS[kind] }),
    ...(localizedWebsite && { website: localizedWebsite }), ...(localizedDescription && { about: localizedDescription }), ...(staffCountRange && { size: sizeOf(staffCountRange) }), ...(foundedOn?.year && { foundedIn: foundedOn.year }),
    ...(places.length > 0 && { places: places.sort((a, b) => Number(b.isMain) - Number(a.isMain)) }), link: pageLink(one),
  }
}

const followersOf = async (ask: FunctionParts['ask'], page: string): Promise<number> =>
  said<{ firstDegreeSize: number }>(await ask({ method: 'GET', path: '/networkSizes/{page}', query: { edgeType: 'COMPANY_FOLLOWED_BY_MEMBER' } }, { page }), ({ firstDegreeSize }) => typeof firstDegreeSize === 'number').firstDegreeSize

/** The name, the website and the places of pages, which LinkedIn tells everybody. One that is not there is left out. */
async function named(ask: FunctionParts['ask'], ids: readonly string[]): Promise<Map<string, Organization>> {
  const { results } = said<{ results: Record<string, Organization> }>(await ask({ method: 'GET', path: '/organizationsLookup', query: { ids: 'List(${input.ids})' } }, { ids: [...ids] }), (answer) => isObject(answer.results as unknown as Json))
  return new Map(Object.entries(results))
}

/** Its number, or the name in the address of its page. */
function companyNamed(value: Json | undefined): { number: string } | { name: string } {
  const text = String(value ?? '').trim()
  const [, inLink] = /linkedin\.com\/(?:company|school|showcase)\/([^/?#\s]+)/i.exec(text) ?? []
  const name = inLink === undefined ? text.replace(/^urn:li:organization:/, '') : decodeURIComponent(inLink)
  if (/^\d{1,20}$/.test(name)) return { number: name }
  if (name === '' || /[/\s:]/.test(name)) throw new BadInput('LinkedIn finds a company only by the address of its page, such as linkedin.com/company/northwind-lamps, by the last part of it, or by its number, and not by its name.')
  return { name }
}

// ── Lists ─────────────────────────────────────────────────────────

interface Page { elements?: Json[]; paging?: { total?: number; links?: Array<{ rel?: string; href?: string }> } }
/** Page after page until there are enough. LinkedIn can give fewer than asked for although more come, and then says with a link that there are. */
async function listed<Entry>(asked: (from: number, count: number) => Promise<AskedAnswer>, most: number): Promise<{ all: Entry[]; more: boolean }> {
  const all: Entry[] = []
  for (let from = 0; ; ) {
    const count = Math.min(100, most + 1 - all.length)
    const { elements, paging } = said<Page>(await asked(from, count), (page) => Array.isArray(page.elements))
    all.push(...(elements as Entry[]))
    const next = paging?.links?.find(({ rel }) => rel === 'next')
    // the link says itself where the next page begins
    from = Math.max(from + 1, Number(/[?&]start=(\d+)/.exec(next?.href ?? '')?.[1] ?? from + count))
    if (all.length > most || !(paging?.links ? next : elements!.length === count)) return { all: all.slice(0, most), more: all.length > most }
  }
}

// ── Posts ─────────────────────────────────────────────────────────

interface Post {
  id: string
  author?: string
  commentary?: string
  createdAt?: number
  publishedAt?: number
  content?: { media?: { id?: string; title?: string }; article?: { source?: string; title?: string; description?: string } }
}
const postsOf = (ask: FunctionParts['ask'], author: string, most: number) =>
  listed<Post>((start, count) => ask({ method: 'GET', path: '/posts', query: { author: '${input.author}', q: 'author', start: '${input.start}', count: '${input.count}', sortBy: 'CREATED' }, headers: FINDER }, { author, start, count }), most)

const PICTURES = ['image/jpeg', 'image/png', 'image/gif']
const DOCUMENTS = ['application/pdf', 'application/msword', 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation']
const FILES = {
  images: { takes: PICTURES, says: 'LinkedIn takes a picture as JPG, PNG or GIF', most: 20 * MB, is: 'image' },
  documents: { takes: DOCUMENTS, says: 'LinkedIn takes a document as PDF, Word or PowerPoint', most: 100 * MB, is: 'document' },
} as const
type Kind = keyof typeof FILES

function fits(one: AppFile, kind: Kind): AppFile {
  const { takes, says, most } = FILES[kind]
  if (!(takes as readonly string[]).includes(one.type)) throw new BadInput(`${says}, and "${one.name}" is something else.`)
  if (one.size > most) throw new BadInput(`"${one.name}" has more than ${most / MB} MB.`)
  return one
}

/** The whole post but for its files, which have no number at LinkedIn yet. `hidden` parts are for LinkedIn, and `parts` for the person. */
async function postToCome(parts: Pick<ShowParts, 'input' | 'ask' | 'me' | 'file'>): Promise<ShownBefore> {
  const { input, file } = parts
  const text = String(input.text)
  const kinds = [input.link, input.picture, input.document].filter((one) => one !== undefined && one !== null)
  if (kinds.length > 1) throw new BadInput('LinkedIn shows a link, a picture or a document under a post, and only one of the three.')
  if (input.link === undefined && [input.linkTitle, input.linkText, input.linkPicture].some((one) => one !== undefined)) throw new BadInput('Title, text and picture of a link need the link.')
  if (input.link !== undefined && !isText(input.linkTitle)) throw new BadInput('LinkedIn does not read the title of a link by itself: say it in "linkTitle".')
  if (input.picture === undefined && input.pictureText !== undefined) throw new BadInput('"pictureText" says what a picture shows, and there is none.')
  if (input.document === undefined && input.documentTitle !== undefined) throw new BadInput('"documentTitle" is the title of a document, and there is none.')
  if (input.page !== undefined && input.seenBy === 'CONNECTIONS') throw new BadInput('The post of a page is for everybody. Only one in your own name can be for your contacts alone.')
  const [picture, document, small] = [input.picture && fits(file(input.picture), 'images'), input.document && fits(file(input.document), 'documents'), input.linkPicture && fits(file(input.linkPicture), 'images')]
  const post = {
    author: await authorOf(parts), commentary: littleText(text, namesIn(input.names)), visibility: isText(input.seenBy) ? input.seenBy : 'PUBLIC',
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: input.cannotBePassedOn === true,
  }
  const title = document ? (isText(input.documentTitle) ? input.documentTitle : document.name) : undefined
  const shown: ShownPart[] = [{ text, ...((picture || document) && { files: [String(input.picture ?? input.document)] }), ...(picture && { described: [isText(input.pictureText) ? input.pictureText : null] }), ...(title !== undefined && { title }), raw: post }]
  if (isText(input.link)) shown.push({ title: String(input.linkTitle), text: [input.linkText, input.link].filter(isText).join('\n'), ...(small && { files: [String(input.linkPicture)] }) })
  return { as: await nameOf(parts), parts: shown, facts: [{ kind: 'seen_by', value: post.visibility === 'PUBLIC' ? 'Everybody' : 'Your contacts' }] }
}

/** The number of the file at LinkedIn. It is written down, so that a second try does not send it again. Nobody sees it before a post has it. */
async function broughtOver({ ask, file, wait }: Pick<FunctionParts, 'ask' | 'file' | 'wait'>, kind: Kind, id: Json, owner: string, sent: { known?: Json; keep(urn: string): Promise<void> }): Promise<string> {
  const { most, is } = FILES[kind]
  let urn = isText(sent.known) ? sent.known : null
  if (urn === null) {
    const one = fits(file(id), kind)
    const data = await wholeOf(one, most)
    const { value } = said<{ value: { uploadUrl: string } & Record<string, string> }>(await ask({ method: 'POST', path: `/${kind}`, query: { action: 'initializeUpload' }, body: { initializeUploadRequest: { owner: '${input.owner}' } } }, { owner }, { prepares: true, mayRepeat: true }), (answer) => isText(answer.value?.uploadUrl) && isText(answer.value[is]))
    await ask({ method: 'PUT', at: 'uploads', path: '/' }, {}, { link: value.uploadUrl, bytes: { data, type: one.type }, prepares: true, mayRepeat: true })
    urn = value[is]!
    await sent.keep(urn)
  }
  // an account that may only write cannot ask how far it is, and then the post says it
  for (let count = 0; ; count++) {
    const { status, value } = await ask({ method: 'GET', path: `/${kind}/{urn}` }, { urn }, { takes: [403] })
    const { status: state } = (status === 403 ? { status: 'AVAILABLE' } : said({ value })) as { status?: string }
    if (state === 'AVAILABLE') return urn
    if (state === 'PROCESSING_FAILED') throw new NotDone('LinkedIn cannot read this file, so nothing was posted. It may be damaged, have more than 300 pages, or be locked with a password.')
    if (count === 4) throw new NotReady('LinkedIn is still reading the file, so nothing was posted yet.')
    await wait(SECOND * (count + 1))
  }
}

/** The post itself is the only part that people see. */
async function writePost(parts: FunctionParts): Promise<JsonObject> {
  const { input, ask, agreed, known, writeDown } = parts
  const { raw: post } = (agreed ?? (await postToCome(parts))).parts[0]!
  const { author } = post as { author: string }
  const over: JsonObject = { ...known }
  const bring = (kind: Kind, name: string) => broughtOver(parts, kind, input[name]!, author, { known: over[name], keep: async (urn) => { over[name] = urn; await writeDown(over) } })
  let content: JsonObject | undefined
  if (input.picture) content = { media: { id: await bring('images', 'picture'), ...(isText(input.pictureText) && { altText: input.pictureText }) } }
  else if (input.document) content = { media: { id: await bring('documents', 'document'), title: isText(input.documentTitle) ? input.documentTitle : parts.file(input.document).name } }
  else if (input.link) content = { article: { source: input.link, title: input.linkTitle!, ...(isText(input.linkText) && { description: input.linkText }), ...(input.linkPicture && { thumbnail: await bring('images', 'linkPicture') }) } }
  const { headerOf } = await ask({ method: 'POST', path: '/posts', body: '${input.post}' }, { post: { ...post, ...(content && { content }) } })
  const urn = headerOf('x-restli-id')
  if (!isText(urn ?? undefined)) throw new TypeError('LinkedIn did not say the number of the post.')
  return { post: urn!, link: linkOf(urn!) }
}

/** A post with its text, as far as the account may read it: LinkedIn shows the posts of people to no program. */
async function postThere({ input, ask }: Asking, post: string): Promise<Post | null> {
  const { status, value } = await ask({ method: 'GET', path: '/posts/{post}', query: { viewContext: 'AUTHOR' } }, { post }, { takes: [403] })
  if (status === 403) {
    if (isText(input.page)) throw new BadInput('LinkedIn does not show this post to the account, so it is not one of this page.')
    return null
  }
  const found = said<Post>({ value }, ({ id }) => isText(id))
  if (isText(input.page) && found.author !== pageUrn(input.page)) throw new BadInput('This post is not one of the page that "page" names.')
  if (!isText(input.page) && found.author?.startsWith('urn:li:organization:')) throw new BadInput('This post is one of a page: name the page in "page".')
  return found
}

// ── Comments ───────────────────────────────────────────────────────

interface Comment {
  id: string
  actor: string
  commentUrn?: string
  object?: string
  parentComment?: string
  message?: { text?: string }
  content?: Json[]
  created?: { time?: number }
  lastModified?: { time?: number }
  likesSummary?: { aggregatedTotalLikes?: number }
}
const isComment = ({ id, actor, created }: Comment): boolean => isText(id) && isText(actor) && typeof created?.time === 'number'
const urnOf = ({ commentUrn, object, id }: Comment): CommentName => commentIn(commentUrn ?? `urn:li:comment:(${object},${id})`)

function commentFrom(one: Comment): JsonObject {
  if (!isComment(one)) throw new TypeError('LinkedIn gave half an answer.')
  const { actor, message, content = [], created, lastModified, parentComment, likesSummary } = one
  const name = urnOf(one)
  return {
    comment: name.urn, text: message?.text ?? '', ...writer(actor), writtenAt: timeOf(created!.time!), isEdited: (lastModified?.time ?? 0) > created!.time!, ...(isText(parentComment) && { answerTo: commentIn(parentComment).urn }),
    ...(likesSummary?.aggregatedTotalLikes !== undefined && { likes: likesSummary.aggregatedTotalLikes }), hasPicture: content.length > 0, link: linkOfComment(name),
  }
}
const commentsOn = (ask: FunctionParts['ask'], of: string, most: number) => listed<Comment>((start, count) => ask({ method: 'GET', path: '/socialActions/{of}/comments', query: { start: '${input.start}', count: '${input.count}' } }, { of, start, count }), most)

/** The comment as it is now. Null: the account may not read it, as on the posts of people. */
async function commentThere(ask: ShowParts['ask'], { of, id }: CommentName): Promise<Comment | null> {
  const { status, value } = await ask({ method: 'GET', path: '/socialActions/{of}/comments/{id}' }, { of, id }, { takes: [403] })
  return status === 403 ? null : said<Comment>({ value }, isComment)
}
/** `below`: the first comment of the talk, below which all its answers stand. LinkedIn has one step inside, and no second one. */
async function talkOf(ask: ShowParts['ask'], name: CommentName): Promise<{ there: Comment | null; below: CommentName }> {
  const there = await commentThere(ask, name)
  return { there, below: there && isText(there.parentComment) ? commentIn(there.parentComment) : name }
}

/**
 * The person gets the way to the comment and not its words: a decision stays in the record, and what members write may be kept for 48 hours.
 */
async function answerToCome({ input, ask, me }: Pick<ShowParts, 'input' | 'ask' | 'me'>): Promise<ShownBefore> {
  const name = commentIn(input.comment)
  const { there, below } = await talkOf(ask, name)
  const answer: JsonObject = { below: below.urn, body: { actor: await authorOf({ input, me }), object: there?.object ?? name.of, message: { text: String(input.text) }, parentComment: below.urn } }
  return { as: await nameOf({ input, ask, me }), parts: [{ text: String(input.text), raw: answer }], facts: [{ kind: 'stands_in', value: linkOfComment(name) }, { kind: 'seen_by', value: 'Everybody' }] }
}

// ── Numbers of a page ───────────────────────────────────────────────────

interface Shares { impressionCount?: number; uniqueImpressionsCount?: number; uniqueImpressionsCounts?: number; clickCount?: number; likeCount?: number; commentCount?: number; shareCount?: number }
const sharesFrom = (all: readonly Shares[]): JsonObject => {
  const sum = (of: (one: Shares) => number | undefined) => all.reduce((before, one) => before + (of(one) ?? 0), 0)
  // people who take back what they liked under an advertisement make this number smaller than nothing
  return { impressions: sum((one) => one.impressionCount), seenBy: sum((one) => one.uniqueImpressionsCount ?? one.uniqueImpressionsCounts), clicks: sum((one) => one.clickCount), likes: Math.max(0, sum((one) => one.likeCount)), comments: sum((one) => one.commentCount), shares: sum((one) => one.shareCount) }
}
interface OfDay { timeRange?: { start?: number }; totalShareStatistics?: Shares; followerGains?: { organicFollowerGain?: number; paidFollowerGain?: number }; totalPageStatistics?: { views?: { allPageViews?: { pageViews?: number } } } }

/** The days that were named, as LinkedIn counts them: from midnight to midnight in Greenwich. Null: since the beginning. */
function daysOf({ input, now }: Pick<FunctionParts, 'input' | 'now'>): { from: number; to: number } | null {
  if (!isText(input.from)) {
    if (isText(input.to)) throw new BadInput('Say in "from" with which day it begins.')
    return null
  }
  const today = Math.floor(now().getTime() / DAY) * DAY
  const [from, to] = [Date.parse(input.from), (isText(input.to) ? Date.parse(input.to) : today) + DAY]
  if (from >= to) throw new BadInput('"from" lies after "to".')
  if (from > today) throw new BadInput('This time has not begun.')
  if (from < today - 366 * DAY) throw new BadInput('LinkedIn knows the numbers of single days for one year. Without "from", it gives those since the beginning.')
  return { from, to: Math.min(to, today + DAY) }
}

// ── Reactions ─────────────────────────────────────────────────────────

const REACTIONS: Readonly<Record<string, string>> = { LIKE: 'like', PRAISE: 'celebrate', EMPATHY: 'love', INTEREST: 'insightful', APPRECIATION: 'support', ENTERTAINMENT: 'funny', MAYBE: 'curious' }
const ROLES: Readonly<Record<string, string>> = {
  ADMINISTRATOR: 'administrator', CONTENT_ADMINISTRATOR: 'content_administrator', CONTENT_ADMIN: 'content_administrator', CURATOR: 'curator', ANALYST: 'analyst', DIRECT_SPONSORED_CONTENT_POSTER: 'poster_of_ads',
  RECRUITING_POSTER: 'recruiter', LEAD_CAPTURE_ADMINISTRATOR: 'leads_administrator', LEAD_GEN_FORMS_MANAGER: 'leads_manager',
}

/** So long a list of LinkedIn may not know yet what is new. */
const BEHIND_MS = MINUTE
/** Only what was written after the first try is ours. */
const lookFrom = ({ run }: Pick<FunctionParts, 'run'>): number => Date.parse(attemptAt(run)) - CLOCKS_MS
/** An empty list says "it was not done" only when it is old enough to know. */
function foundOf<One extends JsonObject>(parts: Pick<FunctionParts, 'run' | 'now'>, found: One[]): { found: One[] } {
  if (found.length === 0 && isTooEarly(parts, BEHIND_MS)) throw new BadInput('LinkedIn may need a minute until its lists have what is new.')
  return { found }
}

export const RUN: AppFunctions[string] = {
  async 'my-pages'({ input, ask, limit }) {
    interface Role { role?: string; organization?: string; organizationTarget?: string }
    const { all } = await listed<Role>((start, count) => ask({ method: 'GET', path: '/organizationAcls', query: { q: 'roleAssignee', state: 'APPROVED', start: '${input.start}', count: '${input.count}' } }, { start, count }), 1_000)
    const roles = new Map<string, string[]>()
    for (const { role = '', organization, organizationTarget } of all) {
      const page = organization ?? organizationTarget
      if (page === undefined) throw new TypeError('LinkedIn gave half an answer.')
      if (ROLES[role] !== undefined) roles.set(page, [...(roles.get(page) ?? []), ROLES[role]])
    }
    const wanted = [...roles].filter(([, has]) => !isText(input.role) || has.includes(input.role))
    const shown = wanted.slice(0, limit).map(([urn, has]) => ({ page: numberIn(urn), has }))
    const names = new Map<string, Organization>()
    const others: string[] = []
    // all that LinkedIn says about a page it tells only an administrator, and its name everybody
    for (const { page, has } of shown) {
      if (!has.includes(ROLES.ADMINISTRATOR!)) others.push(page)
      else names.set(page, said<Organization>(await ask({ method: 'GET', path: '/organizations/{page}' }, { page })))
    }
    for (let from = 0; from < others.length; from += 50) for (const [page, one] of await named(ask, others.slice(from, from + 50))) names.set(page, one)
    const pages = shown.map(({ page, has }): JsonObject => {
      const one = names.get(page)
      return { page, ...(one?.localizedName !== undefined && { name: one.localizedName }), roles: [...new Set(has)], ...(one && { link: pageLink({ ...one, id: Number(page) }) }) }
    })
    return { found: pages, more: wanted.length > pages.length }
  },

  async company({ input, ask }) {
    const asked = companyNamed(input.company)
    let one: Organization | undefined
    if ('number' in asked) {
      const { status, value } = await ask({ method: 'GET', path: '/organizations/{number}' }, asked, { takes: [403] })
      one = status === 403 ? (await named(ask, [asked.number])).get(asked.number) : said<Organization>({ value })
    } else {
      const { elements } = said<{ elements: Organization[] }>(await ask({ method: 'GET', path: '/organizations', query: { q: 'vanityName', vanityName: '${input.name}' } }, asked), (answer) => Array.isArray(answer.elements))
      one = elements[0]
    }
    if (one === undefined) throw new BadInput(`LinkedIn has no page of a company with this ${'number' in asked ? 'number' : 'address'}.`)
    return { ...companyFrom(one), ...(input.withFollowers === true && { followers: await followersOf(ask, `urn:li:organization:${one.id}`) }) }
  },

  async numbers(parts) {
    const { input, ask } = parts
    const page = pageUrn(input.page)
    const days = daysOf(parts)
    const inDays = '(timeRange:(start:${input.from},end:${input.to}),timeGranularityType:DAY)'
    const elements = async (path: string, of: string, from = 0): Promise<OfDay[]> => {
      const { elements: all } = said<{ elements: OfDay[] }>(await ask({ method: 'GET', path, query: { q: of, [of]: '${input.page}', ...(days && { timeIntervals: inDays }) } }, { page, ...(days && { from: days.from - from, to: days.to }) }), (answer) => Array.isArray(answer.elements))
      return days ? all.filter(({ timeRange }) => (timeRange?.start ?? 0) >= days.from && (timeRange?.start ?? 0) < days.to) : all
    }
    const shares = await elements('/organizationalEntityShareStatistics', 'organizationalEntity')
    // the first day of this one is "exclusive"
    const views = await elements('/organizationPageStatistics', 'organization', DAY)
    const gains = days ? await elements('/organizationalEntityFollowerStatistics', 'organizationalEntity') : []
    const made: JsonObject = {
      page: numberIn(page), followers: await followersOf(ask, page), ...(days && { newFollowers: gains.reduce((sum, { followerGains: gain }) => sum + (gain?.organicFollowerGain ?? 0) + (gain?.paidFollowerGain ?? 0), 0) }),
      views: views.reduce((sum, { totalPageStatistics: all }) => sum + (all?.views?.allPageViews?.pageViews ?? 0), 0), ...sharesFrom(shares.flatMap(({ totalShareStatistics: one }) => one ?? [])),
    }
    if (typeof input.posts !== 'number') return made
    const { all: posts } = await postsOf(ask, page, input.posts)
    const numbers = new Map<string, Shares>()
    for (const [kind, name, field] of [['urn:li:share:', 'shares', 'share'], ['urn:li:ugcPost:', 'ugcPosts', 'ugcPost']] as const) {
      const ids = posts.map(({ id }) => id).filter((id) => id.startsWith(kind))
      if (ids.length === 0) continue
      const { elements: all } = said<{ elements: Array<{ share?: string; ugcPost?: string; totalShareStatistics?: Shares }> }>(await ask({ method: 'GET', path: '/organizationalEntityShareStatistics', query: { q: 'organizationalEntity', organizationalEntity: '${input.page}', [name]: 'List(${input.ids})' } }, { page, ids }), (answer) => Array.isArray(answer.elements))
      for (const one of all) if (one[field] !== undefined) numbers.set(one[field], one.totalShareStatistics ?? {})
    }
    // "Shares that are not returned can be assumed to have counts of 0"
    return { ...made, posts: posts.map(({ id, commentary = '', publishedAt, createdAt }) => ({ post: id, text: plainOf(commentary), writtenAt: timeOf((publishedAt ?? createdAt)!), link: isText(id) ? linkOf(id) : null, ...sharesFrom([numbers.get(id) ?? {}]) })) }
  },

  'write-post': writePost,
  async 'posts-like-this'(parts) {
    const { input, ask, known } = parts
    if (!isText(input.page)) throw new BadInput('LinkedIn shows the posts of a person to no program, so nobody can look whether it is there. Look at your own posts on LinkedIn.')
    const from = lookFrom(parts)
    const { all } = await postsOf(ask, pageUrn(input.page), 50)
    const ours = [known?.picture, known?.document, known?.linkPicture].find(isText)
    const isOurs = ({ commentary = '', createdAt = 0, content }: Post) => createdAt >= from && plainOf(commentary) === String(input.text) && (ours === undefined || JSON.stringify(content ?? null).includes(ours)) && (!isText(input.link) || content?.article?.source === input.link)
    return foundOf(parts, all.filter(isOurs).map(({ id }) => ({ post: textOrNull(id), link: isText(id) ? linkOf(id) : null })))
  },
  async 'change-post'(parts) {
    const { ask, agreed, known, writeDown } = parts
    const { raw } = (agreed ?? (await SHOW['change-to-come']!(parts))).parts[0]!
    const { post, commentary } = raw as { post: string; commentary: string }
    if (!known) await writeDown({ begun: true })
    await ask({ method: 'POST', path: '/posts/{post}', headers: UPDATE, body: { patch: { $set: { commentary: '${input.commentary}' } } } }, { post, commentary }, { mayRepeat: true })
    return { post, link: linkOf(post) }
  },
  async 'delete-post'({ input, ask, known, writeDown }) {
    const post = ownPost(input.post)
    if (!known) await writeDown({ begun: true })
    // "Deletion requests for a previously deleted UGC Post will return a 204"
    await ask({ method: 'DELETE', path: '/posts/{post}' }, { post }, { mayRepeat: true })
    return { post }
  },

  async comments({ input, ask, limit }) {
    const { all, more } = await commentsOn(ask, isText(input.comment) ? commentIn(input.comment).urn : postUrn(input.post), limit)
    return { found: all.map(commentFrom), more }
  },
  /** An answer stands below the first comment of its talk, so whoever has answered an answer finds it there too. */
  async 'comments-below'({ input, ask, limit }) {
    if (!isText(input.comment) && !isText(input.post)) throw new BadInput('Say on which post, in "post", or below which comment, in "comment".')
    const { all, more } = await commentsOn(ask, isText(input.comment) ? (await talkOf(ask, commentIn(input.comment))).below.urn : postUrn(input.post), limit)
    return { found: all.map(commentFrom), more }
  },
  async 'answer-comment'(parts) {
    const { ask, agreed } = parts
    const { below, body } = (agreed ?? (await answerToCome(parts))).parts[0]!.raw as { below: string; body: JsonObject }
    const { value, headerOf } = await ask({ method: 'POST', path: '/socialActions/{below}/comments', body: '${input.body}' }, { below, body })
    const made = isObject(value) ? (value as unknown as Comment) : null
    const id = headerOf('x-restli-id') ?? made?.id
    if (!isText(id ?? undefined)) throw new TypeError('LinkedIn did not say the number of the comment.')
    const name = commentIn(made?.commentUrn ?? `urn:li:comment:(${commentIn(below).of},${id})`)
    return { comment: name.urn, link: linkOfComment(name) }
  },
  async 'answers-like-this'(parts) {
    const { input, ask, me } = parts
    const from = lookFrom(parts)
    const { below } = (await answerToCome(parts)).parts[0]!.raw as { below: string }
    const author = await authorOf({ input, me })
    const { all } = await commentsOn(ask, below, 500)
    const isOurs = ({ actor, message, created }: Comment) => actor === author && message?.text === String(input.text) && (created?.time ?? 0) >= from
    return foundOf(parts, all.filter(isOurs).map((one) => ({ comment: urnOf(one).urn, link: linkOfComment(urnOf(one)) })))
  },
  async 'delete-comment'({ input, ask, known, writeDown }) {
    const { urn, of, id } = commentIn(input.comment)
    const page = isText(input.page) ? pageUrn(input.page) : null
    if (!known) await writeDown({ begun: true })
    // it is gone the second time, and that is what was wanted
    await ask({ method: 'DELETE', path: '/socialActions/{of}/comments/{id}', ...(page && { query: { actor: '${input.page}' } }) }, { of, id, ...(page && { page }) }, known ? { takes: [404] } : {})
    return { comment: urn }
  },

  async reactions({ input, ask }) {
    interface Summary { reactionSummaries?: Record<string, { count?: number }>; commentSummary?: { count?: number } }
    interface Reaction { reactionType?: string; created?: { actor?: string; time?: number } }
    const text = String(input.post ?? '')
    const entity = /urn:li:comment:/.test(text) ? commentIn(text).urn : postUrn(text)
    const { reactionSummaries, commentSummary } = said<Summary>(await ask({ method: 'GET', path: '/socialMetadata/{entity}' }, { entity }), (answer) => isObject(answer.reactionSummaries as Json))
    const kinds = Object.entries(reactionSummaries!).flatMap(([kind, { count = 0 }]) => (count > 0 && REACTIONS[kind] !== undefined ? [{ kind: REACTIONS[kind], count }] : [])).sort((a, b) => b.count - a.count)
    const { all: newest } = await listed<Reaction>((start, count) => ask({ method: 'GET', path: '/reactions/(entity:{entity})', query: { q: 'entity', sort: '(value:REVERSE_CHRONOLOGICAL)', start: '${input.start}', count: '${input.count}' } }, { entity, start, count }), typeof input.newest === 'number' ? input.newest : 20)
    return {
      all: kinds.reduce((sum, { count }) => sum + count, 0), ...(typeof commentSummary?.count === 'number' && { comments: commentSummary.count }), kinds,
      newest: newest.flatMap(({ reactionType = '', created }) => {
        if (!isText(created?.actor) || typeof created.time !== 'number') throw new TypeError('LinkedIn gave half an answer.')
        return REACTIONS[reactionType] === undefined ? [] : [{ kind: REACTIONS[reactionType], ...writer(created.actor), at: timeOf(created.time) }]
      }),
    }
  },

  async 'new-comments'({ input, run, ask, limit }) {
    interface Told { generatedActivity?: string; sourcePost?: string; lastModifiedAt?: number }
    const page = pageUrn(input.page)
    const time = { from: Date.parse(run.since!), to: Date.parse(run.until!) }
    // a comment of an administrator in the name of the page is an "ADMIN_COMMENT", so an answer of ours starts nothing
    const { all, more } = await listed<Told>((start, count) => ask({ method: 'GET', path: '/organizationalEntityNotifications', query: { q: 'criteria', actions: 'List(COMMENT)', organizationalEntity: '${input.page}', timeRange: '(start:${input.from},end:${input.to})', start: '${input.start}', count: '${input.count}' } }, { page, ...time, start, count }), limit)
    return { found: all.map(({ generatedActivity, sourcePost, lastModifiedAt }) => {
      if (typeof lastModifiedAt !== 'number') throw new TypeError('LinkedIn gave half an answer.')
      const { urn, of } = commentIn(generatedActivity)
      return { comment: urn, post: sourcePost ?? of, page: numberIn(page), toldAt: timeOf(lastModifiedAt) }
    }), more }
  },
}

export const SHOW: AppShows[string] = {
  'post-to-come': postToCome,
  // a try that was begun may have done it already, and then the old text and the old comment are not there to be shown
  async 'change-to-come'({ input, ask, me, known }) {
    const post = ownPost(input.post)
    const there = known ? null : await postThere({ input, ask, me }, post)
    const text = String(input.text)
    if (there && plainOf(there.commentary ?? '') === text) throw new BadInput('The post has this text already.')
    return { as: await nameOf({ input, ask, me }), parts: [{ text, raw: { post, commentary: littleText(text, namesIn(input.names)) } }], facts: [...(there ? [{ kind: 'takes' as const, value: plainOf(there.commentary ?? '') }] : []), { kind: 'stands_in', value: linkOf(post) }, { kind: 'seen_by', value: 'Everybody' }] }
  },
  async 'post-that-goes'({ input, ask, me, known }) {
    const post = ownPost(input.post)
    const there = known ? null : await postThere({ input, ask, me }, post)
    return { as: await nameOf({ input, ask, me }), parts: [{ ...(there && { text: plainOf(there.commentary ?? '') }), raw: { post } }], facts: [{ kind: 'stands_in', value: linkOf(post) }] }
  },
  'answer-to-come': answerToCome,
  async 'comment-that-goes'({ input, ask, me, known }) {
    const name = commentIn(input.comment)
    const there = known ? null : await commentThere(ask, name)
    if (there && there.actor !== (await authorOf({ input, me }))) throw new BadInput(isText(input.page) ? 'This comment is not one of the page that "page" names.' : 'This comment is not one of your own. When a page has written it, name the page in "page".')
    return { as: await nameOf({ input, ask, me }), parts: [{ ...(there && { text: there.message?.text ?? '' }), raw: { comment: name.urn } }], facts: [{ kind: 'stands_in', value: linkOfComment(name) }] }
  },
}
