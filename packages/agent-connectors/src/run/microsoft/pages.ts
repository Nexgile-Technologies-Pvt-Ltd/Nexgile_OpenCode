/**
 * The pages of a site (ACT-3, #2137): https://learn.microsoft.com/en-us/graph/api/resources/sitepage
 *
 * An agent gives and gets a page as blocks: a heading, a text, a list, a table, a picture, a link. Every text is a text: what looks like HTML in it
 * is written as it is typed, so nothing from outside gets a script or a hidden part into a page. Each block is a part of its own over there, so a
 * person can move and change it like any other.
 *
 * Graph takes the content of a page only as a whole. What is no block of ours, such as the part of another vendor, is put back as it was.
 *
 * A new page and a changed one are drafts, which only those see who may write in the site. "Publish" shows it to everybody who may read there.
 */
import { endOf, startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, got, sent } from '../asking.ts'
import { asAsked, isText, withId } from '../common.ts'
import { textOfPage } from '../texts/page.ts'
import { wholeOf } from '../files.ts'
import type { AppFile, AppFunction, FunctionParts } from '../index.ts'
import type { Show } from '../shown.ts'
import { listed, quoted, timeOf } from './common.ts'
import { type By, isOurs, nameOfWho } from './files.ts'
import { atSite, inQuotes, isAtHome, pathOfSite } from './sharepoint.ts'
import { decoded, type Site, siteAt } from './sites.ts'

interface Part { id?: string; '@odata.type'?: string; innerHtml?: string; webPartType?: string; data?: JsonObject }
interface Column { id?: string; width?: number; webparts?: Part[] }
interface Section { id?: string; layout?: string; emphasis?: string; columns?: Column[] }
interface Layout { horizontalSections?: Section[]; verticalSection?: { emphasis?: string; webparts?: Part[] } | null }
interface Page {
  id: string
  name?: string
  title?: string
  description?: string
  webUrl?: string
  eTag?: string
  promotionKind?: string
  createdBy?: By
  lastModifiedBy?: By
  lastModifiedDateTime?: string
  publishingState?: { level?: string; versionId?: string; checkedOutBy?: By }
  canvasLayout?: Layout
}
const TYPE = '#microsoft.graph.sitePage'
const PAGES = '/sites/{site}/pages'
const PAGE = `${PAGES}/{page}/microsoft.graph.sitePage`
const FACTS = 'id,name,title,description,webUrl,eTag,promotionKind,createdBy,lastModifiedBy,lastModifiedDateTime,publishingState'

// ── How a page looks ──────────────────────────────────────────────────────────────────

/** "/SitePages/de/Limits.aspx" is the German version of "/SitePages/Limits.aspx": https://learn.microsoft.com/en-us/sharepoint/dev/features/multilingual */
const languageOf = ({ webUrl = '' }: Page): string | null => /\/SitePages\/([a-z]{2,3}(?:-[a-z]{2,4})?(?:-[a-z]{2})?)\/[^/]+\.aspx/i.exec(decoded(webUrl))?.[1]?.toLowerCase() ?? null
/** A page that is changed after it was shown is a draft again: "2.1" after "2.0". */
const isPublished = ({ publishingState }: Page): boolean => publishingState?.level === 'published' && !/\.[1-9]\d*$/.test(publishingState.versionId ?? '')
const shown = (page: Page): JsonObject => ({
  page: page.id, name: page.name ?? '', title: page.title ?? '', about: isText(page.description) ? page.description : null, link: page.webUrl ?? null, isPublished: isPublished(page), isNews: page.promotionKind === 'newsPost', language: languageOf(page),
  changedAt: page.lastModifiedDateTime === undefined ? null : timeOf(page.lastModifiedDateTime), changedBy: nameOfWho(page.lastModifiedBy), version: page.eTag ?? null,
})

const ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
/** A page by its number or by its address, in the site that the input names. */
async function pageIn(parts: Asks & Pick<FunctionParts, 'input'>, { hasContent = false } = {}): Promise<{ site: Site; page: Page }> {
  const { input } = parts
  const text = String(input.page).trim()
  const site = await siteAt(parts, input.site)
  const query = { $select: FACTS, ...(hasContent && { $expand: 'canvasLayout' }) }
  if (ID.test(text)) return { site, page: asAsked((await got(parts, PAGE, { values: { site: site.id, page: text }, query })) as unknown as Page, text) }
  const address = URL.canParse(text) ? decoded(new URL(text).pathname) : text.replace(/^\/+/, '')
  const name = address.split('/').at(-1)!
  if (!/\.aspx$/i.test(name)) throw new BadInput('This is neither the address of a page, such as https://acme.sharepoint.com/sites/finance/SitePages/Limits.aspx, nor its number from "list-pages".')
  const all = await namesakes(parts, site.id, name)
  // the same name can stand once in each language
  const ends = address.toLowerCase()
  const found = all.find(({ webUrl }) => decoded(webUrl ?? '').toLowerCase().endsWith(ends)) ?? (address.includes('/') ? undefined : all.find((one) => languageOf(one) === null))
  if (!found) throw new BadInput(`This site has no page "${startOf(name, 200)}".`)
  withId(found, 'the number of the page')
  return { site, page: hasContent ? asAsked((await got(parts, PAGE, { values: { site: site.id, page: found.id }, query })) as unknown as Page, found.id) : found }
}
/** The pages with this name: the page itself, and its versions in other languages. */
const namesakes = async (parts: Asks, site: string, name: string): Promise<Page[]> =>
  (await listed<Page>(parts, `${PAGES}/microsoft.graph.sitePage`, 100, { values: { site }, query: { $select: FACTS, $filter: `name eq ${quoted(name)}` }, page: null })).all
const LANGUAGES = new Intl.DisplayNames(['en'], { type: 'language' })
const languageNamed = (code: string): string => { try { return LANGUAGES.of(code) ?? code } catch { return code } }
/** Whoever changes one of them has not changed the others. */
async function sayOthers(parts: FunctionParts, site: string, page: Page): Promise<void> {
  const others = (await namesakes(parts, site, page.name ?? '')).filter(({ id }) => id !== page.id).map((one) => languageOf(one)).map((code) => (code === null ? 'the first language of the site' : languageNamed(code)))
  if (others.length > 0) parts.note(`This page is also there in ${others.join(', ')}. That was not changed.`)
}

const listPages: AppFunction = async (parts) => {
  const { input, limit } = parts
  const site = await siteAt(parts, input.site)
  const words = isText(input.words) ? input.words.toLowerCase().split(/\s+/).filter((one) => one !== '') : []
  const isMeant = (page: Page): boolean => words.every((word) => `${page.title ?? ''} ${page.name ?? ''}`.toLowerCase().includes(word)) && (typeof input.isPublished !== 'boolean' || isPublished(page) === input.isPublished)
  const { all } = await listed<Page>(parts, `${PAGES}/microsoft.graph.sitePage`, limit + 1, { values: { site: site.id }, query: { $select: FACTS, $orderby: 'lastModifiedDateTime desc' }, page: null }, (page) => page.filter(isMeant))
  return { pages: all.map(shown) }
}

// ── Blocks ────────────────────────────────────────────────────────────────────────────

const IMAGE = 'd1d91016-032f-456d-98a4-721247c305e8'
/** So many of them nobody reads on one page. */
const MOST_CELLS = 5_000
const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const lines = (text: string): string[] => text.replace(/\r\n?/g, '\n').split('\n')
const tag = (name: string, inside: string): string => `<${name}>${inside}</${name}>`

interface Picture { file: AppFile; alt: string }
type Made = { html: string } | { picture: Picture }
const NEEDS: Readonly<Record<string, string>> = { heading: 'text', text: 'text', list: 'items', table: 'rows', picture: 'picture', link: 'address' }
function blockFrom(value: Json, at: number, fileOf: FunctionParts['file']): Made {
  const block = value as JsonObject
  const kind = String(block.kind)
  const need = NEEDS[kind]!
  if ((block[need] ?? null) === null || block[need] === '') throw new BadInput(`Block ${at + 1} is a ${kind} and has no "${need}".`)
  const text = String(block.text ?? '')
  switch (kind) {
    case 'heading': return { html: tag('h2', escaped(lines(text).join(' ').trim())) }
    case 'text': return { html: lines(text).filter((one) => one.trim() !== '').map((one) => tag('p', escaped(one))).join('') || '<p></p>' }
    case 'list': return { html: tag('ul', (block.items as Json[]).map((one) => tag('li', escaped(String(one)))).join('')) }
    case 'table': {
      const rows = (block.rows as unknown as Json[][]).map((row) => row.map((one) => String(one ?? '')))
      const columns = (Array.isArray(block.columns) ? block.columns : []).map(String)
      const width = Math.max(columns.length, ...rows.map((row) => row.length))
      if (width * (rows.length + 1) > MOST_CELLS) throw new BadInput(`The table in block ${at + 1} has more than ${MOST_CELLS.toLocaleString('en')} cells. Put it into a file or a list, and a link to that on the page.`)
      if (width === 0) throw new BadInput(`The table in block ${at + 1} is empty.`)
      const full = (row: readonly string[]) => Array.from({ length: width }, (_, index) => row[index] ?? '')
      const line = (row: readonly string[], cell: string) => tag('tr', full(row).map((one) => tag(cell, cell === 'th' ? tag('strong', escaped(one)) : escaped(one))).join(''))
      return { html: tag('table', tag('tbody', (columns.length > 0 ? line(columns, 'th') : '') + rows.map((row) => line(row, 'td')).join(''))) }
    }
    case 'link': {
      const address = String(block.address).trim()
      if (!URL.canParse(address) || !['https:', 'mailto:'].includes(new URL(address).protocol)) throw new BadInput(`The address in block ${at + 1} is no address of a page or of a mail. It begins with "https://" or "mailto:".`)
      return { html: tag('p', `<a href="${escaped(new URL(address).href)}">${escaped(text.trim() === '' ? address : text)}</a>`) }
    }
    default: {
      const file = fileOf(block.picture)
      if (!/^image\/(png|jpe?g|gif|webp|bmp|svg\+xml)$/.test(file.type)) throw new BadInput(`"${file.name}" is no picture that a page can show.`)
      if (file.type === 'image/svg+xml') throw new BadInput(`"${file.name}" is a drawing in SVG, which can hold a program. Take a PNG or a JPEG.`)
      if (file.size > MOST_PICTURE) throw new BadInput(`"${file.name}" is larger than ${MOST_PICTURE / 1024 / 1024} MB. A page would be slow with it.`)
      if (!isText(block.alt)) throw new BadInput(`Say in "alt" of block ${at + 1} what the picture shows, for people who cannot see it.`)
      return { picture: { file, alt: block.alt } }
    }
  }
}
const MOST_PICTURE = 4 * 1024 * 1024
const blocksIn = (value: Json | undefined, fileOf: FunctionParts['file']): Made[] => (Array.isArray(value) ? value : []).map((one, at) => blockFrom(one, at, fileOf))

/** A part as a block, for whoever reads the page. `other`: a part that no block of ours can say. */
function blockOf(part: Part): JsonObject {
  const block = part.id ?? null
  if (part.innerHtml !== undefined) {
    const html = part.innerHtml
    const text = textOfPage(html).trim()
    if (/<table[\s>]/i.test(html)) return { block, kind: 'table', text, rows: rowsIn(html) }
    const [, address, words = ''] = /^\s*<p[^>]*>\s*<a\s[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>\s*<\/p>\s*$/i.exec(html) ?? []
    if (address !== undefined) return { block, kind: 'link', text: textOfPage(words).trim(), address: plainOf(address) }
    return { block, kind: /^\s*<h[1-6][\s>]/i.test(html) && !/<p[\s>]/i.test(html) ? 'heading' : /^\s*<[uo]l[\s>]/i.test(html) && !/<p[\s>]/i.test(html) ? 'list' : 'text', text }
  }
  const { title, properties, serverProcessedContent: content } = (part.data ?? {}) as { title?: string; properties?: JsonObject; serverProcessedContent?: { searchablePlainTexts?: Array<{ value?: string }>; imageSources?: Array<{ value?: string }> } }
  if (part.webPartType === IMAGE) return { block, kind: 'picture', text: String(properties?.altText ?? ''), address: content?.imageSources?.[0]?.value ?? null }
  return { block, kind: 'other', text: [title ?? '', ...(content?.searchablePlainTexts ?? []).map(({ value = '' }) => value)].filter((one) => one !== '').join('\n') }
}
const plainOf = (text: string): string => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const rowsIn = (html: string): string[][] => [...html.matchAll(/<tr[\s>][\s\S]*?<\/tr>/gi)].map(([row]) => [...row.matchAll(/<t[hd](?:\s[^>]*)?>([\s\S]*?)<\/t[hd]>/gi)].map(([, cell]) => textOfPage(cell!).trim()))
const partsOf = ({ horizontalSections = [], verticalSection }: Layout = {}): Part[] => [...horizontalSections.flatMap(({ columns = [] }) => columns.flatMap(({ webparts = [] }) => webparts)), ...(verticalSection?.webparts ?? [])]

const MOST_READ = 200_000
const readPage: AppFunction = async (parts) => {
  const { page } = await pageIn(parts, { hasContent: true })
  const blocks: JsonObject[] = []
  let signs = 0
  const all = partsOf(page.canvasLayout).map(blockOf)
  for (const block of all) {
    signs += JSON.stringify(block).length
    if (signs > MOST_READ && blocks.length > 0) break
    blocks.push(block)
  }
  if (blocks.length < all.length) parts.note(`This page is very long. Its first ${blocks.length} of ${all.length} blocks stand here.`)
  return { ...shown(page), blocks }
}

// ── Pictures ──────────────────────────────────────────────────────────────────────────

interface Stored { id: string; webUrl?: string; image?: { width?: number; height?: number }; sharepointIds?: { siteId?: string; webId?: string; listId?: string; listItemUniqueId?: string } }
/** Where SharePoint itself keeps the pictures of pages: the library "Site Assets". A site gets it with its first picture, and until then they lie with the documents. */
async function driveOfPictures(parts: Asks, site: string): Promise<string> {
  const { all } = await listed<{ id: string; webUrl?: string; list?: { template?: string } }>(parts, '/sites/{site}/lists', 1_000, { values: { site }, query: { $select: 'id,webUrl,list,system' }, page: null })
  const assets = all.find(({ webUrl }) => /\/SiteAssets\/?$/i.test(decoded(webUrl ?? '')))
  const { id } = (await got(parts, assets ? '/sites/{site}/lists/{list}/drive' : '/sites/{site}/drive', { values: { site, ...(assets && { list: assets.id }) }, query: { $select: 'id' } })) as { id?: string }
  if (!isText(id)) throw new TypeError('Graph did not say which library this is.')
  return id
}
const PICTURE = '/drives/{drive}/root:/SitePages/{page}/{name}'
const NO_NAME = /["*:<>?/\\|#%\u0000-\u001f]+/g
/** The part of the page that shows it. Its name in the library is the same in each try, so it lies there once. */
async function storedPicture(parts: FunctionParts, drive: string, page: string, at: number, { file, alt }: Picture): Promise<Part> {
  const name = `${at + 1}-${file.digest.slice(0, 8)}-${endOf(file.name.replace(NO_NAME, '-'), 100)}`
  const place = { drive, page: page.replace(/\.aspx$/i, '').replace(NO_NAME, '-'), name }
  // the name holds what the picture is, so one that is there already is this one, and is not put there again
  await parts.ask({ method: 'PUT', path: `${PICTURE}:/content`, query: { '@microsoft.graph.conflictBehavior': 'fail' } }, place, { bytes: { data: await wholeOf(file, MOST_PICTURE), type: file.type }, mayRepeat: true, prepares: true, takes: [409] })
  const { webUrl, image, sharepointIds: ids } = (await got(parts, PICTURE, { values: place, query: { $select: 'id,webUrl,image,sharepointIds' } })) as unknown as Stored
  if (webUrl === undefined || ids?.listItemUniqueId === undefined) throw new TypeError('Graph did not say where the picture lies.')
  const [width, height] = [image?.width ?? 0, image?.height ?? 0]
  const its = { siteid: ids.siteId!, webid: ids.webId!, listid: ids.listId!, uniqueid: ids.listItemUniqueId }
  // https://learn.microsoft.com/en-us/graph/api/sitepage-create#example
  return {
    '@odata.type': '#microsoft.graph.standardWebPart', webPartType: IMAGE,
    data: {
      dataVersion: '1.9', title: 'Image', description: 'Show an image on your page',
      properties: { imageSourceType: 2, altText: alt, overlayText: '', ...its, imgWidth: width, imgHeight: height, fixAspectRatio: false, captionText: '', alignment: 'Center' },
      serverProcessedContent: { imageSources: [{ key: 'imageSource', value: decoded(new URL(webUrl).pathname) }], customMetadata: [{ key: 'imageSource', value: { ...its, width: String(width), height: String(height) } }], searchablePlainTexts: [{ key: 'altText', value: alt }] },
    },
  }
}
async function partsFrom(parts: FunctionParts, site: string, page: string, made: readonly Made[]): Promise<Part[]> {
  const drive = made.some((one) => 'picture' in one) ? await driveOfPictures(parts, site) : null
  const all: Part[] = []
  for (const [at, one] of made.entries()) all.push('picture' in one ? await storedPicture(parts, drive!, page, at, one.picture) : { '@odata.type': '#microsoft.graph.textWebPart', innerHtml: one.html })
  return all
}

// ── Making and changing ───────────────────────────────────────────────────────────────

const MOST_NAME = 120
/** "Travel limits 2027" is "Travel-limits-2027.aspx", as SharePoint does it. */
function nameFor(title: string): string {
  const stem = startOf(title.replace(/['’]/g, '').replace(NO_NAME, ' ').replace(/[\s.~&{}+]+/g, '-').replace(/^[-_]+|[-_]+$/g, ''), MOST_NAME)
  return `${stem === '' ? 'Page' : stem}.aspx`
}
const sectionOf = (all: Part[]): Section => ({ layout: 'oneColumn', id: '1', emphasis: 'none', columns: [{ id: '1', width: 12, webparts: all }] })

const makePage: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const title = String(input.title).trim()
  if (title === '') throw new BadInput('The page needs a title.')
  const blocks = blocksIn(input.blocks, parts.file)
  const { id: site } = await siteAt(parts, input.site)
  const name = isText(known?.name) ? known.name : nameFor(title)
  const there = (await namesakes(parts, site, name)).find((one) => languageOf(one) === null)
  if (there !== undefined) {
    if (known === null || !(await isOurs(parts, there.createdBy))) throw new BadInput(`This site has a page "${name}" already. Take another title, or change that page.`)
    return shown(there)
  }
  if (known === null) await writeDown({ name })
  const all = await partsFrom(parts, site, name, blocks)
  const { status, value } = await sent(parts, 'POST', PAGES, {
    values: { site }, how: { takes: [409] },
    body: {
      '@odata.type': TYPE, name, title, pageLayout: 'article', promotionKind: input.isNews === true ? 'newsPost' : 'page', showComments: input.hasComments !== false, showRecommendedPages: false,
      ...(isText(input.about) && { description: input.about }), titleArea: { layout: 'plain', showAuthor: true, showPublishedDate: true, textAlignment: 'left' }, canvasLayout: { horizontalSections: [sectionOf(all)] as unknown as Json },
    },
  })
  if (status === 409) throw new BadInput(`Somebody has just made a page "${name}" in this site. Take another title.`)
  const page = value as unknown as Page
  if (!isText(page?.id)) throw new TypeError('Graph does not say what was made.')
  return shown(page)
}

/** What Graph says about its own names does not go back to it, and an id of a part is only for reading. */
function clean(value: Json): Json {
  if (Array.isArray(value)) return value.map(clean)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).filter(([name, one]) => one !== null && (name === '@odata.type' || !name.includes('@odata.'))).map(([name, one]) => [name, clean(one)]))
}
const asLayout = (layout: Layout | undefined): JsonObject => clean((layout ?? { horizontalSections: [] }) as unknown as Json) as JsonObject
/** What is kept of the old page, so that somebody can put it back. */
const MOST_KEPT = 400_000

/** The layout with the new parts at the place that the input names. */
function placed(layout: Layout | undefined, all: Part[], where: string, block: Json | undefined): Layout {
  const now = asLayout(layout) as Layout
  const sections = now.horizontalSections ?? []
  if (!isText(block)) {
    if (where === 'in_place') return { horizontalSections: [sectionOf(all)] }
    const last = sections.at(where === 'before' ? 0 : -1)
    if (last?.columns?.length === 1) {
      const [column] = last.columns
      column!.webparts = where === 'before' ? [...all, ...(column!.webparts ?? [])] : [...(column!.webparts ?? []), ...all]
      return now
    }
    const added = [sectionOf(all), ...sections]
    return { ...now, horizontalSections: (where === 'before' ? added : [...sections, sectionOf(all)]).map((one, at) => ({ ...one, id: String(at + 1) })) }
  }
  const lists = [...sections.flatMap(({ columns = [] }) => columns), ...(now.verticalSection ? [now.verticalSection] : [])]
  const list = lists.find(({ webparts = [] }) => webparts.some(({ id }) => id === block))
  if (!list) throw new BadInput('This page has no such block any more. Read it again.')
  const at = list.webparts!.findIndex(({ id }) => id === block)
  list.webparts = list.webparts!.toSpliced(where === 'after' ? at + 1 : at, where === 'in_place' ? 1 : 0, ...all)
  return now
}
const DRAFT = 'People who only read in this site still see the page as it was. "publish-page" shows them this one.'

const changePage: AppFunction = async (parts) => {
  const { input, known, writeDown, run } = parts
  const blocks = blocksIn(input.blocks, parts.file)
  const wants = { ...(isText(input.title) && { title: input.title.trim() }), ...(typeof input.about === 'string' && { description: input.about }) }
  if (blocks.length === 0 && Object.keys(wants).length === 0 && !(input.where === 'in_place' && isText(input.block))) throw new BadInput('Say what to change: "title", "about" or "blocks".')
  const { site, page } = await pageIn(parts, { hasContent: true })
  if (!isText(page.eTag)) throw new TypeError('Graph does not say which version this is.')
  if (known === null && isText(run.version) && run.version !== page.eTag) throw new ChangedThere()
  let before = known?.before as JsonObject | undefined
  if (known !== null && known.version !== page.eTag) {
    // the try before was heard, or somebody was faster
    if (!(await isOurs(parts, page.lastModifiedBy))) throw new ChangedThere()
    return { ...shown(page), before: before! }
  }
  if (known === null) {
    const layout = JSON.stringify(asLayout(page.canvasLayout))
    const hasContent = blocks.length > 0 || isText(input.block)
    before = { ...('title' in wants && { title: page.title ?? '' }), ...('description' in wants && { about: page.description ?? '' }), ...(hasContent && (layout.length > MOST_KEPT ? { isTooLong: true } : { content: layout })) }
    await writeDown({ version: page.eTag, before }, 'before')
  }
  const all = await partsFrom(parts, site.id, page.name ?? 'Page', blocks)
  const isContent = blocks.length > 0 || isText(input.block)
  const now = await written(parts, site.id, page.id, { ...wants, ...(isContent && { canvasLayout: placed(page.canvasLayout, all, String(input.where ?? 'after'), input.block) as unknown as Json }) })
  if (page.publishingState?.level === 'published') parts.note(DRAFT)
  await sayOthers(parts, site.id, page)
  return { ...shown(now), before: before! }
}
/** Whoever edits a page has it checked out, and the page says who that is. */
async function busy(parts: FunctionParts, site: string, page: string, then: string): Promise<BadInput> {
  const { publishingState: { level, checkedOutBy } = {} } = (await got(parts, PAGE, { values: { site, page }, query: { $select: FACTS } })) as unknown as Page
  return new BadInput(`This page is being worked on by ${(level === 'checkout' ? nameOfWho(checkedOutBy) : null) ?? 'somebody'} at the moment, ${then}`)
}
async function written(parts: FunctionParts, site: string, page: string, change: JsonObject): Promise<Page> {
  const { status, value } = await sent(parts, 'PATCH', PAGE, { values: { site, page }, body: { '@odata.type': TYPE, ...change }, how: { takes: [423] } })
  if (status === 423) throw await busy(parts, site, page, 'and nobody else can change it as long. Try it again later.')
  const now = value as unknown as Page | undefined
  return isText(now?.id) && isText(now.eTag) ? now : ((await got(parts, PAGE, { values: { site, page }, query: { $select: FACTS } })) as unknown as Page)
}

/** Puts the content of before back, as long as nobody has changed the page since. */
const putPageBack: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const before = (input.before ?? {}) as JsonObject
  if (before.isTooLong === true) throw new BadInput('The page was too long to be kept. Its versions in SharePoint still have it.')
  const { site, page } = await pageIn(parts)
  if (known !== null && known.version !== page.eTag) {
    if (!(await isOurs(parts, page.lastModifiedBy))) throw new ChangedThere()
    return shown(page)
  }
  if (known === null) {
    if (isText(input.version) && input.version !== page.eTag) throw new BadInput('Somebody has changed the page since, and that would be lost. Read it and change it by hand.')
    await writeDown({ version: page.eTag ?? '' })
  }
  const change = { ...(typeof before.title === 'string' && { title: before.title }), ...(typeof before.about === 'string' && { description: before.about }), ...(isText(before.content) && { canvasLayout: JSON.parse(before.content) as Json }) }
  return shown(await written(parts, site.id, page.id, change))
}

// ── Showing it to people, and deleting ────────────────────────────────────────────────

const textOfBlocks = (page: Page): string => partsOf(page.canvasLayout).map(blockOf).map(({ kind, text, address }) => (kind === 'picture' ? `[${text}]` : kind === 'link' ? `${text}: ${address}` : String(text))).filter((one) => one !== '').join('\n\n')
const shownPage: Show = async (parts) => {
  const { page, site } = await pageIn(parts, { hasContent: true }).catch((error: unknown) => {
    // the try before has deleted it
    if (parts.known !== null) return { page: null, site: null }
    throw error
  })
  if (page === null) return { parts: [] }
  return { parts: [{ title: page.title ?? '', text: textOfBlocks(page) }], facts: [{ kind: 'stands_in', value: page.webUrl ?? site.webUrl ?? '' }] }
}
const publishPage: AppFunction = async (parts) => {
  const { known, writeDown } = parts
  const { site, page } = await pageIn(parts)
  const values = { site: site.id, page: page.id }
  if (isPublished(page)) {
    if (known === null) parts.note('Everybody who may read in this site saw this version already, so nothing was changed.')
    return shown(page)
  }
  if (known === null) await writeDown({ begun: true })
  // a second one publishes the page once more, with a new version. The next try sees above that it is published
  const { status } = await sent(parts, 'POST', `${PAGE}/publish`, { values, how: { takes: [423] } })
  if (status === 423) throw await busy(parts, site.id, page.id, 'and it can be published when they are done.')
  const now = (await got(parts, PAGE, { values, query: { $select: FACTS } })) as unknown as Page
  if (!isPublished(now)) parts.note('This site has a person look at each page first. It is shown to everybody after their yes.')
  await sayOthers(parts, site.id, page)
  return shown(now)
}

/** Only the people who work on the pages see it then, as before it was published. Graph cannot do that, and SharePoint's own interface can. */
const unpublishPage: AppFunction = async (parts) => {
  const { known, writeDown } = parts
  const { site, page } = await pageIn(parts)
  isAtHome(site.webUrl!, parts.settings)
  if (!isPublished(page)) {
    if (known === null) throw new BadInput(`"${page.title ?? page.name ?? ''}" is not published, so nobody sees it who only reads.`)
    return shown(page)
  }
  if (known === null) await writeDown({ begun: true })
  const place = pathOfSite(site.webUrl)
  // https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn450841(v=office.15)#unpublish-method
  // a version in another language lies in a folder of its own, and the address says so
  const path = URL.canParse(page.webUrl ?? '') ? decoded(new URL(page.webUrl!).pathname) : `${place}/${page.webUrl ?? `SitePages/${page.name ?? ''}`}`
  await atSite(parts, 'POST', place, "/_api/web/GetFileByServerRelativePath(decodedurl='{path}')/Unpublish(comment='')", { values: { path: inQuotes(path) }, how: { mayRepeat: true } })
  return shown((await got(parts, PAGE, { values: { site: site.id, page: page.id }, query: { $select: FACTS } })) as unknown as Page)
}

/** It lies in the bin of the site afterwards. */
const deletePage: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const { site, page } = known === null ? await pageIn(parts) : { site: await siteAt(parts, input.site), page: known.page as unknown as Page }
  if (known === null) {
    await sayOthers(parts, site.id, page)
    await writeDown({ page: { id: page.id, name: page.name ?? '', title: page.title ?? '' } })
  }
  const { status } = await sent(parts, 'DELETE', `${PAGES}/{page}`, { values: { site: site.id, page: page.id }, how: { mayRepeat: true, takes: [404, 423] } })
  if (status === 423) throw await busy(parts, site.id, page.id, 'so it is not deleted.')
  // under this name it lies in the bin of the site
  return { title: page.title ?? '', name: page.name ?? '', thrown: page.name ?? '' }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'list-pages': listPages, 'read-page': readPage, 'make-page': makePage, 'change-page': changePage, 'put-page-back': putPageBack, 'publish-page': publishPage, 'unpublish-page': unpublishPage, 'delete-page': deletePage }
export const SHOW: Readonly<Record<string, Show>> = { 'page-as-people-see-it': shownPage }
