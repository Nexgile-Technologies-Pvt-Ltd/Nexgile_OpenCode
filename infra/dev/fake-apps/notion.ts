/**
 * A made-up Notion (CNX-7, #2015; ACT-11, #2145): a workspace with pages below pages, databases with their fields and rows, texts as Markdown and block by block, comments, files, and webhooks
 * that tell what happened. A personal access token, the token of a connection or one of its OAuth signs in. Sources: `guide` at the end of this file.
 */
import { createHmac } from 'node:crypto'
import { type Answer, appAddress, type AppCall, type AppService, type Around, BadCommand, bearerOf, formOf, type Input, isRecord, jsonOf, listIn, mediaType, numberOf, onlyFields, partsOf, PEOPLE, personOf, textIn, uuidOf } from './core.ts'
import { cursorOf, deskToken, fromCursor, maybeText, pageOf, plainText } from './desk.ts'
import { FORMATS, GROUPS, isPropType, type Option, type Prop, PROP_TYPES, type PropType, readBy, renamedIn, rolledUp, turned, workedOut } from './notion-columns.ts'
import { type Block, type BlockType, MarkdownError, plainOf, readInline, readMarkdown, type Rich, writeMarkdown, inlineMarkdown } from './notion-text.ts'
import { agreedAs, agreePage, backTo, Grants, html, isLoopback } from './oauth.ts'

const API = 'api.notion.com'
const APP = 'app.notion.com'
/** "an authenticated HTTP GET URL to the file. The URL is valid for one hour" */
const FILES = 's3.us-west-2.amazonaws.com'
const VERSION = '2026-12-01'
const WORKSPACE = uuidOf('notion/workspace')
/** A page that everybody of Acme may write below. */
export const NOTION_HANDBOOK = uuidOf('notion/handbook')
export const DEV_NOTION = { clientId: uuidOf('notion/program'), clientSecret: 'made-up-notion-secret' } as const

/** "All other plans: 180 requests per minute" */
const PER_MINUTE = 180
/** "Querying a data source has a separate limit of about 3 requests per second per connection" */
const QUERIES = 3
const PAGE = 100
const HOUR = 3_600_000
const DAY = 24 * HOUR
/** "The index takes time to reflect changes" */
const INDEXED_AFTER = 20_000
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/

type Shape = Record<string, unknown>
/** A page that people have made for new rows: https://www.notion.com/help/database-templates */
interface Template { page: string; isDefault: boolean }
interface Source { id: string; database: string; title: string; props: Prop[]; templates: Template[]; trashed: boolean }
interface Database { id: string; title: string; about: string; parent: string | null; sources: string[]; only: string[] | null; by: string; at: number; inline: boolean; trashed: boolean }
interface Stored { id: string; name: string; type: string; bytes: Uint8Array; at: number; by: string; state: 'pending' | 'uploaded'; isUsed: boolean }
type Parent = { page: string } | { source: string } | null
interface Page {
  id: string; title: Rich[]; parent: Parent; values: Map<string, unknown>; blocks: Block[]; by: string; at: number; changedBy: string; changedAt: number; trashed: boolean; synced: boolean; number: number
  /** Who sees it and what is below it. `null`: whoever sees what it is in. */
  only: string[] | null
  /** Pages that new rows are made from are no rows themselves. */
  isTemplate?: boolean
  /** "The page is returned as blank initially": what it is filled from, and how many looks it still stays blank. */
  fills?: { from: string; looks: number }
  /** Blocks in the trash, and where they stood. */
  bin?: Binned[]
}
interface Binned { block: Block; above: string | null; index: number }
/** A block and where it stands. `rowOf`: it is a row of this table. */
interface Spot { page: Page; block: Block; list: Block[]; index: number; above: string | null; row?: { of: Block; at: number } }
interface Comment { id: string; page: string; block: string | null; discussion: string; by: string; at: number; rich: Rich[]; files: string[] }
interface Hook { id: string; url: string; secret: string; types: string[] | null; isOn: boolean }

class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly more: Shape = {}) {
    super(message)
  }
}
const wrong = (message: string) => new No(400, 'validation_error', message)
const noSuch = (what: string, id: string) => new No(404, 'object_not_found', `Could not find ${what} with ID: ${id}. Make sure the relevant pages and databases are shared with your connection "Nexgile Agents".`)
const forbidden = (message = 'Insufficient permissions for this endpoint.') => new No(403, 'restricted_resource', message)

const userId = (key: string): string => uuidOf(`notion/user/${key}`)
const personOfId = (id: string) => PEOPLE.find(({ key, outside }) => !outside && userId(key) === dashed(id))
/** The user behind a token: a personal one and one of a sign-in have a bot of their own, owned by the person. */
const botId = (key: string): string => uuidOf(`notion/bot/${key}`)
const CONNECTION = 'connection'
/** Who did something: a person by their key, the connection, or "bot of mia" for a program that a person has let in. */
const idOfUser = (key: string): string => (PEOPLE.some((one) => one.key === key) ? userId(key) : botId(key.replace(/^bot of /, '')))
/** "UUIDs can be provided with or without dashes" */
function dashed(id: string): string {
  const bare = id.toLowerCase().replaceAll('-', '')
  return bare.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
const bare = (id: string) => id.replaceAll('-', '')
/** "last_edited_time" and "created_time" are exact to the minute. */
const minute = (at: number): string => new Date(Math.floor(at / 60_000) * 60_000).toISOString()
export const notionSignature = (secret: string, body: string): string => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
/** "A page whose parent is another page has only a title property." */
const TITLE: Prop[] = [{ id: 'title', name: 'title', type: 'title', options: [] }]
const text = (value: string): Rich[] => (value === '' ? [] : [{ text: value }])

// ── What stands in it ─────────────────────────────────────────────────────────

class World {
  readonly pages: Page[] = []
  readonly databases: Database[] = []
  readonly sources: Source[] = []
  readonly files: Stored[] = []
  comments: Comment[] = []
  hooks: Hook[] = []
  private count = 0
  constructor(readonly now: () => number, private readonly around: Around) {
    const start = this.now()
    const at = (days: number) => start - days * DAY
    const page = (title: string, by: string, days: number, parent: Parent, markdown = '', more: Partial<Page> = {}): Page => this.add({ title: text(title), parent, blocks: readMarkdown(markdown).blocks, ...more }, by, at(days), false)
    const option = (of: string, name: string, color = 'default'): Option => ({ id: uuidOf(`notion/option/${of}/${name}`), name, color })
    const prop = (name: string, type: PropType, options: string[] = [], more: Partial<Prop> = {}): Prop => ({ id: this.propId(name, type), name, type, options: options.map((one) => option(name, one)), ...more })
    const database = (title: string, parent: Page, sources: Array<[string, Prop[]]>, about = ''): Source[] => {
      const id = uuidOf(`notion/database/${title}`)
      const made = sources.map(([name, props]): Source => ({ id: uuidOf(`notion/source/${title}/${name}`), database: id, title: name, props, templates: [], trashed: false }))
      this.sources.push(...made)
      this.databases.push({ id, title, about, parent: parent.id, sources: made.map((one) => one.id), only: null, by: 'olivia', at: at(50), inline: false, trashed: false })
      parent.blocks.push({ type: 'child', rich: text(title), children: [], data: { kind: 'database', id } })
      return made
    }
    const handbook = page('Handbook', 'olivia', 60, null, [
      'Welcome to <b>Acme</b>. This page says how we work.', '## Holidays', 'Ask <mention url="user://PERSON" /> before the <date start="2027-04-30" />, see <mention url="https://app.notion.com/p/PLAN">Plan</mention>.',
      '- Write it down\n  - in the calendar\n- Tell the team', '- [x] Read this page\n- [ ] Ask your questions', '| Country | Days |\n| --- | --- |\n| Germany | 30 |\n| France | 28 |', '```sh\nopen https://intranet.acme.test\n```', '> Rest is work too.',
      '<callout icon="💡" color="yellow_bg">\nNot sure? Ask.\n</callout>', 'The rule is <span color="red" discussion-urls="discussion://TALK">new</span>.',
    ].join('\n\n').replace('PERSON', userId('olivia')).replace('PLAN', bare(uuidOf('notion/plan'))).replace('TALK', uuidOf('notion/discussion/new')), { id: NOTION_HANDBOOK })
    page('Plan', 'adam', 20, { page: handbook.id }, 'What we do in spring.', { id: uuidOf('notion/plan') })
    page('Travel', 'mia', 15, { page: handbook.id }, 'By train.')
    const picture: Stored = { id: uuidOf('notion/file/menu.png'), name: 'menu.png', type: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), at: at(9), by: 'mia', state: 'uploaded', isUsed: true }
    const report: Stored = { id: uuidOf('notion/file/report.txt'), name: 'report.txt', type: 'text/plain', bytes: Buffer.from('The menu opens outside of the screen.\n'), at: at(9), by: 'mia', state: 'uploaded', isUsed: true }
    this.files.push(picture, report)
    const product = page('Product', 'olivia', 50, null)
    const [area, status, channels, effort, order, due, legal, address, contact, phone, who, blocked, files] = [
      prop('Area', 'select', ['Shop', 'Blog', 'Help'], { about: 'Where in the product it is' }), prop('Status', 'status', ['Not started', 'In progress', 'Done']), prop('Channels', 'multi_select', ['Web', 'Phone', 'Letter']), prop('Effort', 'number'), prop('Order number', 'rich_text'), prop('Due', 'date'),
      prop('Checked by legal', 'checkbox'), prop('Page', 'url'), prop('Contact', 'email'), prop('Phone', 'phone_number'), prop('Responsible', 'people'), prop('Blocked by', 'relation', [], { to: uuidOf('notion/source/Tasks/Tasks') }), prop('Files', 'files'),
    ] as [Prop, Prop, Prop, Prop, Prop, Prop, Prop, Prop, Prop, Prop, Prop, Prop, Prop]
    const [tasks] = database('Tasks', product, [['Tasks', [prop('Name', 'title'), status, area, channels, effort, order, due, legal, address, contact, phone, who, blocked, files, prop('Double effort', 'formula', [], { expression: 'prop("Effort") * 2' }), prop('Number', 'unique_id', [], { prefix: 'TASK' }), prop('Made on', 'created_time'), prop('Made by', 'created_by')]]], 'What is to do in the product') as [Source]
    const row = (title: string, by: string, days: number, into: Source, values: Array<[Prop, unknown]> = [], markdown = ''): Page => page(title, by, days, { source: into.id }, markdown, { values: new Map(values.map(([{ id }, value]) => [id, value])) })
    const chosen = (of: Prop, name: string) => of.options.find((one) => one.name === name)!.id
    const menu = row('The menu is broken on phones', 'mia', 9, tasks, [
      [status, chosen(status, 'In progress')], [area, chosen(area, 'Shop')], [channels, [chosen(channels, 'Web'), chosen(channels, 'Phone')]], [effort, 1.5], [order, [{ text: 'A-100, ' }, { text: 'urgent', b: true }]], [due, { start: '2027-04-14', end: null, time_zone: null }], [who, [userId('eddie')]],
      [contact, 'kim@kunde.test'], [files, [{ name: 'report.txt', file: report.id }]],
    ], 'It opens <b>outside</b> of the screen.\n\n- Phone A\n- Phone B\n\nSee [the report](https://status.acme.test/7).')
    menu.blocks.push({ type: 'media', rich: [], children: [], data: { kind: 'image', id: picture.id } })
    const makers = row('Ask the makers of Phone B', 'eddie', 8, tasks, [[status, chosen(status, 'Not started')], [who, [userId('mia')]]])
    menu.values.set(blocked.id, [makers.id])
    row('Write the page about prices', 'adam', 5, tasks, [[status, chosen(status, 'Not started')], [area, chosen(area, 'Blog')], [due, { start: '2027-04-20T06:00:00.000+02:00', end: null, time_zone: null }], [legal, true]])
    row('Choose a colour', 'olivia', 30, tasks, [[status, chosen(status, 'Done')]])
    const [rooms] = database('Office', product, [['Rooms', [prop('Name', 'title'), prop('Seats', 'number'), prop('Area', 'select', ['North', 'South'])]], ['Keys', [prop('Name', 'title'), prop('Given to', 'people')]]]) as [Source, Source]
    row('Room 1', 'mia', 3, rooms)
    const money = page('Salaries', 'olivia', 40, null, 'Not for everybody.', { only: ['olivia', 'adam'] })
    const [pay] = database('Pay', money, [['Pay', [prop('Name', 'title'), prop('Amount', 'number')]]]) as [Source]
    row('Pay of January', 'olivia', 2, pay)
    page('Rules of the group', 'adam', 40, { page: handbook.id }, 'Kept in another place.', { synced: true })
    const first = this.say(menu, readInline('Since the last release, <mention url="user://PERSON" />.'.replace('PERSON', userId('eddie'))), 'mia', { at: at(8), tells: false })
    this.say(menu, readInline('I look at <b>it</b>.'), 'eddie', { at: at(7), discussion: first.discussion, tells: false })
    this.say(handbook, text('Since when?'), 'mia', { at: at(6), discussion: uuidOf('notion/discussion/new'), block: uuidOf('notion/block/new'), tells: false })
  }
  /** Numbers that only grow. */
  next(digits: number): string {
    return String(++this.count).padStart(digits, '0')
  }
  propId = (name: string, type: PropType): string => (type === 'title' ? 'title' : `${name.replaceAll(/\W/g, '').slice(0, 3)}%3A${this.next(1)}`)
  page = (id: string) => this.pages.find((one) => one.id === dashed(id))
  source = (id: string) => this.sources.find((one) => one.id === dashed(id))
  database = (id: string) => this.databases.find((one) => one.id === dashed(id))
  /** What a page is in, from the inside to the outside. */
  private above(parent: Parent): Page[] {
    const id = parent === null ? null : 'page' in parent ? parent.page : this.database(this.source(parent.source)!.database)!.parent
    const found = id === null ? undefined : this.page(id)
    return found ? [found, ...this.above(found.parent)] : []
  }
  mayPage = (page: Page, who: string): boolean => [page, ...this.above(page.parent)].every(({ only }) => only === null || only.includes(who))
  maySource = (source: Source, who: string): boolean => this.above({ source: source.id }).every(({ only }) => only === null || only.includes(who))
  isBelow = (page: Page, other: Page): boolean => page === other || this.above(page.parent).includes(other)
  /** In the trash itself, or below something that is. */
  isGone = (page: Page): boolean => page.trashed || (page.parent !== null && ('page' in page.parent ? this.isGone(this.page(page.parent.page)!) : this.isSourceGone(this.source(page.parent.source)!)))
  isDatabaseGone = ({ trashed, parent }: Database): boolean => trashed || (parent !== null && this.isGone(this.page(parent)!))
  isSourceGone = (source: Source): boolean => source.trashed || this.isDatabaseGone(this.database(source.database)!)
  addressOf = (page: Page): string => `https://${APP}/p/${plainOf(page.title).replaceAll(/[^\p{L}\p{N}]+/gu, '-').replaceAll(/^-|-$/g, '')}-${bare(page.id)}`
  rowsOf = (source: Source): Page[] => this.pages.filter(({ parent, isTemplate }) => isTemplate !== true && parent !== null && 'source' in parent && parent.source === source.id)
  propsOf = (page: Page): Prop[] => (page.parent !== null && 'source' in page.parent ? this.source(page.parent.source)!.props : TITLE)

  add(values: Partial<Page> & Pick<Page, 'title' | 'parent'>, by: string, at = this.now(), tells = true): Page {
    const isRow = values.parent !== null && 'source' in values.parent
    const made: Page = { id: uuidOf(`notion/page/${this.next(4)}`), values: new Map(), blocks: [], by, at, changedBy: by, changedAt: at, trashed: false, synced: false, number: isRow ? 1 + Math.max(0, ...this.rowsOf(this.source((values.parent as { source: string }).source)!).map(({ number }) => number)) : 0, only: null, ...values }
    this.pages.push(made)
    if (values.parent !== null && 'page' in values.parent) this.page(values.parent.page)!.blocks.push({ type: 'child', rich: made.title, children: [], data: { kind: 'page', id: made.id } })
    if (tells) this.tell('page.created', made, by)
    return made
  }
  changed(page: Page, by: string, type: string, data: Shape = {}): void {
    page.changedBy = by
    page.changedAt = this.now()
    this.tell(type, page, by, data)
  }
  move(page: Page, parent: Exclude<Parent, null>, by: string, isAdding: boolean): void {
    const before = this.propsOf(page)
    if (page.parent !== null && 'page' in page.parent) { const old = this.page(page.parent.page)!; old.blocks = old.blocks.filter(({ data }) => data.id !== page.id) }
    page.parent = parent
    if ('page' in parent) this.page(parent.page)!.blocks.push({ type: 'child', rich: page.title, children: [], data: { kind: 'page', id: page.id } })
    // "Notion usually matches properties by name and type"
    const now = this.propsOf(page)
    page.values = new Map([...page.values].flatMap(([id, value]): Array<[string, unknown]> => {
      const old = before.find((one) => one.id === id)!
      let found = now.find(({ name, type }) => name === old.name && type === old.type)
      if (!found && isAdding && 'source' in parent) { found = { ...old, id: `${old.id}${this.next(1)}` }; now.push(found) }
      if (!found) return []
      const named = (option: unknown) => { const { name } = old.options.find((one) => one.id === option)!; let same = found.options.find((one) => one.name === name); if (!same) found.options.push((same = { id: uuidOf(`notion/option/${found.id}/${name}`), name, color: 'default' })); return same.id }
      return [[found.id, old.options.length === 0 ? value : Array.isArray(value) ? value.map(named) : named(value)]]
    }))
    this.changed(page, by, 'page.moved')
  }
  say(page: Page, rich: Rich[], by: string, { at = this.now(), discussion, block = null, tells = true, files = [] }: { at?: number; discussion?: string; block?: string | null; tells?: boolean; files?: string[] } = {}): Comment {
    const comment: Comment = { id: uuidOf(`notion/comment/${this.next(4)}`), page: page.id, block, discussion: discussion ?? uuidOf(`notion/discussion/${this.next(4)}`), by, at, rich, files }
    this.comments.push(comment)
    if (tells) this.send('comment.created', { id: comment.id, type: 'comment' }, by, { page_id: page.id, parent: { id: block ?? page.id, type: block === null ? 'page' : 'block' } })
    return comment
  }

  // ── Databases and their fields ────

  /** A new one below a page. It has one table, and a block that stands in the page. */
  addDatabase(values: Pick<Database, 'title' | 'about' | 'inline'> & { parent: string }, source: string, by: string): Source {
    const [id, at] = [uuidOf(`notion/database/${this.next(4)}`), this.now()]
    const made: Source = { id: uuidOf(`notion/source/${this.next(4)}`), database: id, title: source, props: [], templates: [], trashed: false }
    this.sources.push(made)
    this.databases.push({ id, ...values, sources: [made.id], only: null, by, at, trashed: false })
    this.page(values.parent)!.blocks.push({ type: 'child', rich: text(values.title), children: [], data: { kind: 'database', id } })
    this.send('database.created', { id, type: 'database' }, by, { parent: { id: values.parent, type: 'page' } })
    return made
  }
  /** A field goes, with what every row has in it, and with the other end of a relation. */
  dropProp(source: Source, prop: Prop): void {
    source.props = source.props.filter((one) => one !== prop)
    for (const page of this.pages) if (page.parent !== null && 'source' in page.parent && page.parent.source === source.id) page.values.delete(prop.id)
    this.untwin(prop)
  }
  untwin(prop: Prop): void {
    const other = prop.twin === undefined ? undefined : this.source(prop.to!)
    const twin = other?.props.find(({ id }) => id === prop.twin)
    delete prop.twin
    if (other && twin) { delete twin.twin; this.dropProp(other, twin) }
  }
  /** "Its response includes `dual_property.synced_property_id`": both ends of a relation say the same. */
  linkBack(page: Page, prop: Prop, ids: readonly string[]): void {
    const other = prop.twin === undefined ? undefined : this.source(prop.to!)
    if (!other) return
    for (const row of this.rowsOf(other)) {
      const there = (row.values.get(prop.twin!) as string[] | undefined) ?? []
      const wanted = ids.includes(row.id) ? [...new Set([...there, page.id])] : there.filter((id) => id !== page.id)
      if (wanted.length > 0) row.values.set(prop.twin!, wanted); else row.values.delete(prop.twin!)
    }
  }

  // ── Blocks ────

  /** How many looks at the text a page from a template stays blank. */
  looks = 1
  private readonly numbers = new Set<string>()
  /** Who made a block and when. Its number stays, wherever it stands later. A page below is a block with the number of the page. */
  ownOf(page: Page, block: Block, way: string): NonNullable<Block['own']> {
    if (block.own) return block.own
    let id = block.data.block ?? (block.type === 'child' ? block.data.id! : uuidOf(`notion/block/${page.id}/${block.data.id ?? way}`))
    if (block.type !== 'child' && this.numbers.has(id)) id = uuidOf(`notion/block/${this.next(6)}`)
    this.numbers.add(id)
    return (block.own = { id, by: block.data.by ?? page.by, at: Number(block.data.at ?? page.at), changedBy: block.data.by ?? page.changedBy, changedAt: Number(block.data.at ?? page.changedAt), rows: [] })
  }
  /** All of a page, from the top to the bottom. */
  spotsOf(page: Page, list = page.blocks, above: string | null = null, way = ''): Spot[] {
    return list.flatMap((block, index): Spot[] => {
      const own = this.ownOf(page, block, `${way}${index}`)
      while (own.rows.length < (block.rows?.length ?? 0)) own.rows.push(uuidOf(`notion/block/${this.next(6)}`))
      const rows = (block.rows ?? []).map((_, at): Spot => ({ page, block, list, index, above: own.id, row: { of: block, at } }))
      return [{ page, block, list, index, above }, ...rows, ...this.spotsOf(page, block.children, own.id, `${way}${index}.`)]
    })
  }
  numberAt = ({ block, row }: Spot): string => (row === undefined ? block.own!.id : row.of.own!.rows[row.at]!)

  /** "Notion's systems quickly begin applying the chosen template in the background". Here it is there at the second look. */
  look(page: Page): Page {
    if (!page.fills) return page
    if (page.fills.looks-- > 0) return page
    const from = this.page(page.fills.from)!
    delete page.fills
    page.blocks = [...this.copied(from.blocks, page), ...page.blocks]
    const [before, now] = [this.propsOf(from), this.propsOf(page)]
    // "merging in the template's properties": what the request has given stays
    for (const [id, value] of from.values) {
      const old = before.find((one) => one.id === id)
      const same = now.find(({ name, type }) => name === old?.name && type === old.type)
      if (same && !page.values.has(same.id)) page.values.set(same.id, structuredClone(value))
    }
    this.changed(page, page.by, 'page.content_updated')
    return page
  }
  private copied(blocks: readonly Block[], into: Page): Block[] {
    return blocks.flatMap((one): Block[] => {
      const { own: _, ...rest } = one
      if (one.type !== 'child') return [{ ...structuredClone(rest), children: this.copied(one.children, into) }]
      const child = this.page(one.data.id!)
      if (!child || child.trashed) return []
      const made: Page = { ...child, id: uuidOf(`notion/page/${this.next(4)}`), title: structuredClone(child.title), parent: { page: into.id }, values: new Map(), blocks: [], by: into.by, at: this.now(), changedBy: into.by, changedAt: this.now() }
      this.pages.push(made)
      made.blocks = this.copied(child.blocks, made)
      return [{ type: 'child', rich: made.title, children: [], data: { kind: 'page', id: made.id } }]
    })
  }

  private tell(type: string, page: Page, by: string, data: Shape = {}): void {
    const parent = page.parent === null ? { id: WORKSPACE, type: 'space' } : 'page' in page.parent ? { id: page.parent.page, type: 'page' } : { id: this.source(page.parent.source)!.database, type: 'database', data_source_id: page.parent.source }
    if (page.only === null || page.only.includes(CONNECTION)) this.send(type, { id: page.id, type: 'page' }, by, { parent, ...data })
  }
  /** `X-Notion-Signature`: over the bytes of the body, with the token of the verification. "we will retry delivery up to 8 times" */
  private send(type: string, entity: Shape, by: string, data: Shape): void {
    for (const hook of this.hooks) {
      if (!hook.isOn || (hook.types !== null && !hook.types.includes(type))) continue
      const isPerson = PEOPLE.some(({ key }) => key === by)
      const body = JSON.stringify({ id: uuidOf(`notion/event/${this.next(6)}`), timestamp: new Date(this.now()).toISOString(), workspace_id: WORKSPACE, workspace_name: 'Acme', subscription_id: hook.id, integration_id: DEV_NOTION.clientId, type, authors: [{ id: idOfUser(by), type: isPerson ? 'person' : 'bot' }], attempt_number: 1, api_version: VERSION, entity, data })
      void this.around.send({
        service: 'notion', kind: `event/${type}`, url: hook.url, body, timeoutMs: 10_000, again: [5_000, 10_000, 30_000, 60_000, 120_000, 240_000, 480_000],
        headers: (signed) => ({ 'content-type': 'application/json', 'user-agent': 'notion-api', 'x-notion-signature': notionSignature(signed === 'wrong' ? 'another secret' : hook.secret, body) }),
      }).catch(() => {})
    }
  }
  /** "Notion sends a one-time POST request to your webhook URL. The body of the request contains a verification_token" */
  greet(hook: Hook): void {
    void this.around.send({ service: 'notion', kind: 'verification', url: hook.url, body: JSON.stringify({ verification_token: hook.secret }), timeoutMs: 10_000, again: [], headers: () => ({ 'content-type': 'application/json', 'user-agent': 'notion-api' }) }).catch(() => {})
  }

  /** An address of a file, as it is given out: signed, and for an hour. */
  fileAddress = (id: string): string => {
    const file = this.files.find((one) => one.id === id)!
    return `https://${FILES}/secure.notion-static.com/${id}/${encodeURIComponent(file.name)}?X-Amz-Expires=3600&X-Amz-Date=${this.now()}&X-Amz-Signature=${createHmac('sha256', 'the storage of Notion').update(`${id}/${this.now()}`).digest('hex')}`
  }
  /** A page or a database says where it is, and a file where it can be fetched. */
  sourceOf = (one: Block): string => {
    if (one.type === 'child') { const page = one.data.kind === 'page' ? this.page(one.data.id!) : undefined; return page ? this.addressOf(page) : `https://${APP}/p/${bare(one.data.id!)}` }
    return one.data.id === undefined ? (one.data.source ?? '') : this.fileAddress(one.data.id)
  }
  /** As somebody sees it: what is in the trash is not there, and what they may not see is unknown. */
  markdownOf(page: Page, who: string): { markdown: string; unknown: string[] } {
    const unknown: string[] = []
    const seen = (blocks: Block[]): Block[] => blocks.flatMap((one): Block[] => {
      if (one.type !== 'child') return [{ ...one, children: seen(one.children) }]
      const [child, database] = [this.page(one.data.id!), this.database(one.data.id!)]
      if (child?.trashed || database?.trashed) return []
      if (child ? !this.mayPage(child, who) : !this.maySource(this.source(database!.sources[0]!)!, who)) { unknown.push(one.data.id!); return [{ type: 'unknown', rich: [], children: [], data: { url: `https://${APP}/p/${bare(one.data.id!)}`, alt: `child_${one.data.kind}` } }] }
      return [{ ...one, rich: child?.title ?? text(database!.title), data: { ...one.data, ...(database && { 'data-source-url': `collection://${database.sources[0]}` }) } }]
    })
    // people see their names, and the API gives them as numbers alone
    return { markdown: writeMarkdown(seen(page.blocks), this.sourceOf), unknown }
  }

  state(): Record<string, unknown> {
    return {
      pages: this.pages.map((one) => ({
        id: one.id, title: plainOf(one.title), parent: one.parent === null ? null : 'page' in one.parent ? plainOf(this.page(one.parent.page)!.title) : `${this.database(this.source(one.parent.source)!.database)!.title}: ${this.source(one.parent.source)!.title}`, text: writeMarkdown(one.blocks, (each) => (each.data.id === undefined ? (each.data.source ?? '') : `file or page ${each.data.id}`)), trashed: one.trashed, by: one.by, changed_by: one.changedBy,
        values: Object.fromEntries(this.propsOf(one).flatMap((prop) => (one.values.has(prop.id) ? [[prop.name, shownValue(this, prop, one.values.get(prop.id))]] : []))), comments: this.comments.filter(({ page }) => page === one.id).map(({ id, by, rich, discussion, files }) => ({ id, by, text: inlineMarkdown(rich), discussion, files: files.length })),
      })),
      databases: this.sources.map((one) => ({
        id: one.id, database: one.database, title: `${this.database(one.database)!.title}: ${one.title}`, ...(this.isSourceGone(one) && { in_trash: true }), ...(one.templates.length > 0 && { templates: one.templates.map(({ page }) => ({ id: page, title: plainOf(this.page(page)!.title) })) }),
        fields: one.props.map(({ name, type, options }) => ({ name, type, ...(options.length > 0 && { options: options.map((each) => each.name) }) })),
      })),
      files: this.files.map(({ id, name, state, isUsed }) => ({ id, name, state, is_used: isUsed })),
      webhooks: this.hooks.map(({ id, url, types, isOn }) => ({ id, url, types, is_on: isOn })),
    }
  }
}
// ── The names of blocks ───────────────────────────────────────────────────────

const BLOCK_TYPES: Readonly<Record<Exclude<BlockType, 'heading' | 'media' | 'child'>, string>> = {
  paragraph: 'paragraph', bullet: 'bulleted_list_item', number: 'numbered_list_item', todo: 'to_do', toggle: 'toggle', quote: 'quote', callout: 'callout', divider: 'divider', code: 'code', equation: 'equation', table: 'table', columns: 'column_list', column: 'column', contents: 'table_of_contents', synced: 'synced_block', unknown: 'unsupported',
}
const HEADINGS: ReadonlySet<string> = new Set(['heading_1', 'heading_2', 'heading_3', 'heading_4'])
const MEDIA_TYPES: ReadonlySet<string> = new Set(['file', 'image', 'pdf', 'video', 'audio', 'bookmark', 'embed'])
/** "Block types that support children" */
const PARENTS: ReadonlySet<BlockType> = new Set(['paragraph', 'bullet', 'number', 'todo', 'toggle', 'quote', 'callout', 'heading', 'column', 'synced'])
const LANGUAGES: ReadonlySet<string> = new Set([
  'abap', 'arduino', 'bash', 'basic', 'c', 'clojure', 'coffeescript', 'c++', 'c#', 'css', 'dart', 'diff', 'docker', 'elixir', 'elm', 'erlang', 'flow', 'fortran', 'f#', 'gherkin', 'glsl', 'go', 'graphql', 'groovy', 'haskell', 'html', 'java', 'javascript', 'json', 'julia', 'kotlin', 'latex', 'less', 'lisp', 'livescript', 'lua', 'makefile',
  'markdown', 'markup', 'matlab', 'mermaid', 'nix', 'objective-c', 'ocaml', 'pascal', 'perl', 'php', 'plain text', 'powershell', 'prolog', 'protobuf', 'python', 'r', 'reason', 'ruby', 'rust', 'sass', 'scala', 'scheme', 'scss', 'shell', 'sql', 'swift', 'typescript', 'vb.net', 'verilog', 'vhdl', 'visual basic', 'webassembly', 'xml', 'yaml', 'java/c/c++/c#',
])
function typeOfBlock({ block: { type, data }, row }: Spot): string {
  if (row) return 'table_row'
  if (type === 'heading') return `heading_${data.level}`
  if (type === 'media') return data.kind!
  return type === 'child' ? (data.kind === 'page' ? 'child_page' : 'child_database') : BLOCK_TYPES[type]
}
function isZone(zone: string): boolean {
  try { return new Intl.DateTimeFormat('en', { timeZone: zone }) !== null } catch { return false }
}
const optionNamed = (prop: Prop, id: unknown): string => prop.options.find((one) => one.id === id)?.name ?? ''
function shownValue(at: World, prop: Prop, value: unknown): unknown {
  switch (prop.type) {
    case 'select':
    case 'status': return optionNamed(prop, value)
    case 'multi_select': return (value as string[]).map((id) => optionNamed(prop, id))
    case 'rich_text': return inlineMarkdown(value as Rich[])
    case 'people': return (value as string[]).map((id) => personOfId(id)?.key ?? id)
    case 'relation': return (value as string[]).map((id) => plainOf(at.page(id)?.title ?? []))
    case 'files': return (value as Array<{ name: string }>).map(({ name }) => name)
    case 'date': { const { start, end } = value as Shape; return end === null ? start : `${String(start)}/${String(end)}` }
    default: return value
  }
}

// ── The API ───────────────────────────────────────────────────────────────────

/** Whoever asks: a person with a token of their own, or the connection, which sees what somebody has shared with it. */
interface Asking { key: string; kind: 'personal' | 'sign_in' | 'connection' }
type Handler = (at: Record<string, string>) => Answer | Promise<Answer>
const annotations = (one: Rich): Shape => ({ bold: one.b ?? false, italic: one.i ?? false, strikethrough: one.s ?? false, underline: one.u ?? false, code: one.code ?? false, color: one.color ?? 'default' })
const bareUser = (key: string): Shape => ({ object: 'user', id: idOfUser(key) })
const WRITABLE: ReadonlySet<PropType> = new Set(['title', 'rich_text', 'number', 'select', 'multi_select', 'status', 'date', 'people', 'files', 'checkbox', 'url', 'email', 'phone_number', 'relation'])
const DATE = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:?\d\d)?)?$/

class Asked {
  constructor(readonly at: World, readonly who: Asking, readonly call: AppCall) {}

  // ── What the call says ────

  /** Notion refuses what it does not know in a body. Here it does so in a query too, so that nobody waits for what never comes. */
  private q(...known: readonly string[]): URLSearchParams {
    const other = [...this.call.query.keys()].find((name) => !known.includes(name))
    if (other !== undefined) throw wrong(`query failed validation: query.${other} should be not present.`)
    return this.call.query
  }
  private json(...known: readonly string[]): Shape {
    if (this.call.body.byteLength > 500_000) throw wrong('body failed validation: the body is larger than 500KB.')
    const sent = mediaType(this.call.headers) === 'application/json' ? jsonOf(this.call.body) : undefined
    if (!isRecord(sent)) throw new No(400, 'invalid_json', 'Error parsing JSON body.')
    return this.known(sent, 'body', known)
  }
  private known(sent: Shape, where: string, known: readonly string[]): Shape {
    const other = Object.keys(sent).find((name) => !known.includes(name))
    if (other !== undefined) throw wrong(`body failed validation: ${where}.${other} should be not present, instead was \`${JSON.stringify(sent[other])?.slice(0, 40)}\`.`)
    return sent
  }
  private idIn(value: unknown, where: string): string {
    if (typeof value !== 'string' || !UUID.test(value)) throw wrong(`body failed validation: ${where} should be a valid uuid, instead was \`${JSON.stringify(value)}\`.`)
    return dashed(value)
  }
  private ok = (body: unknown): Answer => ({ status: 200, body })
  private list(all: readonly unknown[], type: string, size: unknown, cursor: unknown, more: Shape = {}): Answer {
    if (size !== undefined && size !== null && !(Number.isInteger(Number(size)) && Number(size) >= 1 && Number(size) <= PAGE)) throw wrong(`page_size should be between 1 and ${PAGE}.`)
    const from = cursor === undefined || cursor === null ? 0 : fromCursor(String(cursor))
    if (from === null) throw wrong('start_cursor provided is invalid.')
    const { part, next } = pageOf(all, from, Math.min(this.call.pageSize ?? PAGE, Number(size ?? PAGE)))
    return this.ok({ object: 'list', results: part, next_cursor: next === null ? null : cursorOf(next), has_more: next !== null, type, [type]: {}, ...more, request_id: this.request })
  }
  private readonly request = uuidOf(`notion/request/${Math.random()}`)

  // ── What is meant ────

  private pageAt(id: string, what = 'page'): Page {
    if (!UUID.test(id)) throw wrong(`path failed validation: path.${what}_id should be a valid uuid, instead was \`"${id}"\`.`)
    const found = this.at.page(id)
    if (!found || !this.at.mayPage(found, this.who.key)) {
      if (found === undefined && (this.at.database(id) || this.at.source(id)) && what === 'page') throw wrong(`Provided ID ${dashed(id)} is a database, not a page. Use the retrieve database API instead.`)
      throw noSuch(what, dashed(id))
    }
    return found
  }
  private sourceAt(id: string): Source {
    if (!UUID.test(id)) throw wrong(`path failed validation: path.data_source_id should be a valid uuid, instead was \`"${id}"\`.`)
    const found = this.at.source(id)
    if (!found || !this.at.maySource(found, this.who.key)) throw noSuch('data source', dashed(id))
    return found
  }
  private toChange(page: Page): Page {
    if (this.who.key === 'victor') throw forbidden()
    if (this.at.isGone(page)) throw wrong("Can't edit block that is archived. You must unarchive the block before editing.")
    return page
  }
  private mayChange(): void {
    if (this.who.key === 'victor') throw forbidden()
  }
  /** Who stands at what is made. */
  private get by(): string {
    return this.who.kind === 'sign_in' ? `bot of ${this.who.key}` : this.who.key
  }

  // ── Texts ────

  richSent(rich: readonly Rich[]): Shape[] {
    return rich.map((one): Shape => {
      const more = (plain: string, href: string | null) => ({ annotations: annotations(one), plain_text: plain, href })
      if ('text' in one) return { type: 'text', text: { content: one.text, link: one.link === undefined ? null : { url: one.link } }, ...more(one.text, one.link ?? null) }
      if ('math' in one) return { type: 'equation', equation: { expression: one.math }, ...more(one.math, null) }
      if ('preview' in one) return { type: 'mention', mention: { type: 'link_preview', link_preview: { url: one.preview.url } }, ...more(one.preview.url ?? '', one.preview.url ?? null) }
      if ('date' in one) return { type: 'mention', mention: { type: 'date', date: { start: one.date.start, end: one.date.end ?? null, time_zone: one.date['time-zone'] ?? null } }, ...more(one.date.start ?? '', null) }
      const [scheme, rest = ''] = one.mention.url.split('://')
      if (scheme === 'user') return { type: 'mention', mention: { type: 'user', user: { object: 'user', id: dashed(rest) } }, ...more(`@${personOfId(rest)?.name ?? 'Anonymous'}`, null) }
      const id = dashed(rest.slice(-32))
      return { type: 'mention', mention: one.mention.type === 'database' ? { type: 'database', database: { id } } : { type: 'page', page: { id } }, ...more(one.mention.label || plainOf(this.at.page(id)?.title ?? []) || 'Untitled', `https://${APP}/${bare(id)}`) }
    })
  }
  private richIn(value: unknown, where: string): Rich[] {
    if (!Array.isArray(value)) throw wrong(`body failed validation: ${where} should be an array, instead was \`${JSON.stringify(value)}\`.`)
    if (value.length > 100) throw wrong(`body failed validation: ${where}.length should be ≤ \`100\`, instead was \`${value.length}\`.`)
    return value.map((one, index): Rich => {
      const at = `${where}[${index}]`
      if (!isRecord(one)) throw wrong(`body failed validation: ${at} should be an object.`)
      this.known(one, at, ['type', 'text', 'mention', 'equation', 'annotations'])
      const looks = isRecord(one.annotations) ? this.known(one.annotations, `${at}.annotations`, ['bold', 'italic', 'strikethrough', 'underline', 'code', 'color']) : {}
      const look = { ...(looks.bold === true && { b: true as const }), ...(looks.italic === true && { i: true as const }), ...(looks.strikethrough === true && { s: true as const }), ...(looks.underline === true && { u: true as const }), ...(looks.code === true && { code: true as const }), ...(typeof looks.color === 'string' && looks.color !== 'default' && { color: looks.color }) }
      if (isRecord(one.text)) {
        const { content, link } = this.known(one.text, `${at}.text`, ['content', 'link'])
        if (typeof content !== 'string') throw wrong(`body failed validation: ${at}.text.content should be a string.`)
        // counted as JavaScript does
        if (content.length > 2_000) throw wrong(`body failed validation: ${at}.text.content.length should be ≤ \`2000\`, instead was \`${content.length}\`.`)
        const url = isRecord(link) ? link.url : null
        if (url !== null && (typeof url !== 'string' || url.length > 2_000 || !URL.canParse(url))) throw wrong('Invalid URL for link.')
        return { text: content, ...look, ...(typeof url === 'string' && { link: url }) }
      }
      if (isRecord(one.equation)) return { math: String(one.equation.expression), ...look }
      if (!isRecord(one.mention)) throw wrong(`body failed validation: ${at}.text should be defined, instead was \`undefined\`.`)
      const { user, page, database, date } = one.mention
      if (isRecord(user)) { const id = this.idIn(user.id, `${at}.mention.user.id`); if (!personOfId(id)) throw noSuch('user', id); return { mention: { url: `user://${id}`, label: '' }, ...look } }
      if (isRecord(page)) { const found = this.pageAt(this.idIn(page.id, `${at}.mention.page.id`)); return { mention: { url: this.at.addressOf(found), label: plainOf(found.title) }, ...look } }
      if (isRecord(database)) return { mention: { url: `https://${APP}/p/${bare(this.idIn(database.id, at))}`, label: this.at.database(String(database.id))?.title ?? '', type: 'database' }, ...look }
      if (isRecord(date)) return { date: { start: String(date.start) }, ...look }
      throw wrong(`body failed validation: ${at}.mention should name somebody or something.`)
    })
  }
  private markdownIn(value: unknown, where: string): { blocks: Block[]; warnings: Shape[] } {
    if (typeof value !== 'string') throw wrong(`body failed validation: ${where} should be a string, instead was \`${JSON.stringify(value)}\`.`)
    try {
      const { blocks, warnings } = readMarkdown(value)
      return { blocks, warnings: warnings.map((one) => ({ ...one })) }
    } catch (error) {
      if (error instanceof MarkdownError) throw wrong(error.message)
      throw error
    }
  }
  /** The names behind mentions, the pages behind tags and the files behind their signed links. */
  private settled(blocks: readonly Block[], page: Page | null): Block[] {
    return blocks.map((one): Block => {
      const rich = one.rich.map((each): Rich => {
        if (!('mention' in each) || !each.mention.url.startsWith('user://')) return each
        if (!personOfId(each.mention.url.slice(7))) throw wrong(`Markdown errors blocked parsing: there is no user ${each.mention.url}.`)
        return { ...each, mention: { url: `user://${dashed(each.mention.url.slice(7))}`, label: '' } }
      })
      const children = this.settled(one.children, page)
      if (one.type === 'media' && one.data.source !== undefined) {
        const stored = new RegExp(`^https://${FILES}/secure\\.notion-static\\.com/([0-9a-f-]{36})/`).exec(one.data.source)?.[1]
        if (stored !== undefined && this.at.files.some(({ id }) => id === stored)) return { ...one, rich, children, data: { kind: one.data.kind!, id: stored } }
        if (!/^https?:\/\//.test(one.data.source)) throw wrong(`Markdown errors blocked parsing: ${one.data.kind} needs an address.`)
      }
      if (one.type !== 'child') return { ...one, rich, children }
      const id = dashed(/([0-9a-f]{32})(?:[?#].*)?$/.exec((one.data.url ?? '').replaceAll('-', ''))?.[1] ?? '')
      if (!page?.blocks.some(({ data }) => data.id === id) && !this.at.page(id)) throw wrong('Markdown errors blocked parsing: this made-up copy makes no new page from a tag.')
      return { ...one, rich: this.at.page(id)?.title ?? text(this.at.database(id)?.title ?? ''), children: [], data: { kind: one.data.kind!, id } }
    })
  }

  // ── Fields ────

  private propIn(page: Page, name: string): Prop {
    const found = this.at.propsOf(page).find((one) => one.name === name || one.id === name || (one.id === encodeURIComponent(name)))
    if (!found) throw wrong(`${name} is not a property that exists.`)
    return found
  }
  /** A value as somebody writes it, checked the way Notion does, and as it is kept. */
  private valueIn(prop: Prop, sent: unknown): unknown {
    const at = `body.properties.${prop.name}`
    if (!isRecord(sent)) throw wrong(`${at} should be an object.`)
    if (!WRITABLE.has(prop.type)) throw wrong(`${prop.name} is a ${prop.type} property, which cannot be written.`)
    this.known(sent, at, ['id', 'type', prop.type])
    const value = sent[prop.type]
    if (value === undefined) throw wrong(`${prop.name} is expected to be ${prop.type}.`)
    const no = (what: string) => wrong(`body failed validation: ${at}.${prop.type} should be ${what}, instead was \`${JSON.stringify(value)}\`.`)
    const chosen = (one: unknown): string => {
      const { id, name } = isRecord(one) ? one : {}
      if (typeof id !== 'string' && typeof name !== 'string') throw no('an option with a name')
      const same = prop.options.find((each) => (id === undefined ? each.name === name : each.id === id))
      if (same) return same.id
      if (prop.type === 'status' || typeof name !== 'string') throw wrong(`${prop.type === 'status' ? 'Status' : 'Select'} option "${String(name ?? id)}" does not exist for property "${prop.name}".`)
      if (name.includes(',')) throw wrong('Invalid select option, commas not allowed.')
      // "A new option name adds an option to the schema"
      const made: Option = { id: uuidOf(`notion/option/${prop.id}/${name}`), name, color: 'default' }
      prop.options.push(made)
      return made.id
    }
    switch (prop.type) {
      case 'title':
      case 'rich_text': return this.richIn(value, `${at}.${prop.type}`)
      case 'number': if (value !== null && typeof value !== 'number') throw no('a number'); return value
      case 'checkbox': if (typeof value !== 'boolean') throw no('a boolean'); return value
      case 'url':
      case 'email':
      case 'phone_number': if (value !== null && (typeof value !== 'string' || value === '' || value.length > (prop.type === 'url' ? 2_000 : 200))) throw no('a short text or null'); return value
      case 'select': return value === null ? null : chosen(value)
      case 'status': return value === null ? prop.options[0]!.id : chosen(value)
      case 'multi_select': if (!Array.isArray(value) || value.length > 100) throw no('a list'); return value.map(chosen)
      case 'date': {
        if (value === null) return null
        if (!isRecord(value)) throw no('a date')
        const { start, end = null, time_zone: zone = null } = this.known(value, `${at}.date`, ['start', 'end', 'time_zone'])
        for (const one of [start, end]) if (one !== null && (typeof one !== 'string' || !DATE.test(one) || Number.isNaN(Date.parse(one)))) throw no('a valid ISO 8601 date string')
        if (typeof start !== 'string') throw no('a date with a start')
        if (typeof end === 'string' && Date.parse(end) < Date.parse(start)) throw no('a date whose end is not before its start')
        // a time comes back with its offset, as in the examples of the documents
        const kept = (one: unknown) => (typeof one === 'string' && one.includes('T') ? one.replace(/Z$/, '+00:00').replace(/T(\d\d:\d\d)([+-])/, 'T$1:00.000$2').replace(/(:\d\d)([+-]\d\d:\d\d)$/, '$1.000$2').replace(/\.000\.000/, '.000') : one)
        return { start: kept(start), end: kept(end), time_zone: zone }
      }
      case 'people': if (!Array.isArray(value)) throw no('a list'); return value.map((one) => { const id = this.idIn(isRecord(one) ? one.id : one, `${at}.people`); if (!personOfId(id)) throw noSuch('user', id); return id })
      case 'relation': if (!Array.isArray(value) || value.length > 100) throw no('a list of at most 100 pages'); return value.map((one) => { const found = this.pageAt(this.idIn(isRecord(one) ? one.id : one, `${at}.relation`)); if (found.parent === null || !('source' in found.parent) || found.parent.source !== prop.to) throw wrong(`The page ${found.id} is not in the related database.`); return found.id })
      default: {
        if (!Array.isArray(value)) throw no('a list')
        return value.map((one) => {
          if (!isRecord(one)) throw no('a list of files')
          if (isRecord(one.file_upload)) { const file = this.uploadedAt(this.idIn(one.file_upload.id, at)); return { name: typeof one.name === 'string' ? one.name : file.name, file: file.id } }
          if (isRecord(one.external)) return { name: String(one.name ?? one.external.url), url: String(one.external.url) }
          const stored = isRecord(one.file) ? /\/([0-9a-f-]{36})\//.exec(String(one.file.url))?.[1] : undefined
          if (stored === undefined || !this.at.files.some(({ id }) => id === stored)) throw no('a file of Notion or an address')
          return { name: String(one.name), file: stored }
        })
      }
    }
  }
  private uploadedAt(id: string): Stored {
    const found = this.at.files.find((one) => one.id === id && one.by === this.by)
    if (!found) throw noSuch('file upload', id)
    if (found.state !== 'uploaded') throw wrong(`File upload ${id} has the status "${found.state}" and not "uploaded".`)
    // "Files must be attached within 1 hour of creating the file upload"
    if (!found.isUsed && this.at.now() - found.at > HOUR) throw wrong(`File upload ${id} has expired.`)
    found.isUsed = true
    return found
  }
  valueSent(page: Page, prop: Prop, isWhole = false): Shape {
    const value = prop.type === 'title' ? page.title : page.values.get(prop.id)
    const option = (id: unknown): Shape | null => { const found = prop.options.find((one) => one.id === id); return found ? { ...found } : null }
    const sent = (): unknown => {
      switch (prop.type) {
        case 'title':
        case 'rich_text': return this.richSent((value as Rich[] | undefined) ?? [])
        case 'select': return option(value)
        case 'status': return option(value ?? prop.options[0]!.id)
        case 'multi_select': return ((value as string[] | undefined) ?? []).map(option)
        case 'checkbox': return value ?? false
        // "The user object may contain only object and id", and more than 25 may be missing
        case 'people': return ((value as string[] | undefined) ?? []).slice(0, isWhole ? undefined : 25).map((id) => ({ object: 'user', id }))
        case 'relation': return ((value as string[] | undefined) ?? []).slice(0, isWhole ? undefined : 25).map((id) => ({ id }))
        case 'files': return ((value as Array<{ name: string; file?: string; url?: string }> | undefined) ?? []).map(({ name, file, url }) => (file === undefined ? { name, type: 'external', external: { url } } : { name, type: 'file', file: { url: this.at.fileAddress(file), expiry_time: new Date(this.at.now() + HOUR).toISOString() } }))
        case 'formula': {
          const props = this.at.propsOf(page)
          const made = workedOut(prop.expression!, (name) => { const one = props.find((each) => each.name === name); const there = one ? (one.type === 'title' ? page.title : page.values.get(one.id)) : null; return one?.type === 'title' || one?.type === 'rich_text' ? plainOf((there as Rich[] | undefined) ?? []) : one?.type === 'checkbox' ? there === true : one && one.options.length > 0 ? optionNamed(one, there) : typeof there === 'number' || typeof there === 'string' ? there : null })?.value ?? null
          return typeof made === 'number' ? { type: 'number', number: made } : typeof made === 'boolean' ? { type: 'boolean', boolean: made } : { type: 'string', string: made }
        }
        case 'rollup': {
          const { via, field, how } = prop.rollup!
          const rows = ((page.values.get(via) as string[] | undefined) ?? []).flatMap((id) => { const one = this.at.page(id); return one && !this.at.isGone(one) ? [one] : [] })
          const read = this.at.propsOf(page).find(({ id }) => id === via)?.to
          const over = read === undefined ? undefined : this.at.source(read)?.props.find(({ id }) => id === field)
          if (!over) return { type: 'number', number: null, function: how }
          const sent = rows.map((one) => { const { id: _, ...each } = this.valueSent(one, over); return each })
          return { ...rolledUp(how, rows.map((one) => (over.type === 'title' ? one.title : over.type === 'checkbox' ? one.values.get(over.id) === true : over.type === 'formula' ? ((sent[rows.indexOf(one)]!.formula as Shape).number ?? null) : one.values.get(over.id))), sent)!, function: how }
        }
        case 'unique_id': return { prefix: prop.prefix ?? null, number: page.number }
        case 'created_time': return minute(page.at)
        case 'last_edited_time': return minute(page.changedAt)
        case 'created_by': return bareUser(page.by)
        case 'last_edited_by': return bareUser(page.changedBy)
        default: return value ?? null
      }
    }
    return { id: prop.id, type: prop.type, [prop.type]: sent(), ...(prop.type === 'relation' && { has_more: !isWhole && ((value as string[] | undefined) ?? []).length > 25 }) }
  }
  /** `only`: the fields that a list shall give. Without a word it gives the title alone. */
  pageSent(page: Page, only: readonly Prop[] | null = null): Shape {
    const parent = page.parent === null ? { type: 'workspace', workspace: true } : 'page' in page.parent ? { type: 'page_id', page_id: page.parent.page } : { type: 'data_source_id', data_source_id: page.parent.source, database_id: this.at.source(page.parent.source)!.database }
    return {
      object: 'page', id: page.id, created_time: minute(page.at), last_edited_time: minute(page.changedAt), created_by: bareUser(page.by), last_edited_by: bareUser(page.changedBy), cover: null, icon: null, parent, in_trash: this.at.isGone(page), is_archived: false, is_locked: false,
      properties: Object.fromEntries(this.at.propsOf(page).filter((one) => only === null || only.includes(one)).map((prop) => [prop.name, this.valueSent(page, prop)])), url: this.at.addressOf(page), public_url: null,
    }
  }
  sourceSent(source: Source): Shape {
    const database = this.at.database(source.database)!
    const optionSent = ({ id, name, color, about = null }: Option): Shape => ({ id, name, color, description: about })
    const config = (one: Prop): Shape => {
      switch (one.type) {
        case 'select':
        case 'multi_select': return { options: one.options.map(optionSent) }
        case 'status': return {
          options: one.options.map(optionSent),
          groups: GROUPS.map((name) => ({ id: uuidOf(`notion/group/${one.id}/${name}`), name, color: 'gray', option_ids: one.options.filter((each, index) => (each.group ?? GROUPS[Math.min(index, 2)]) === name).map(({ id }) => id) })),
        }
        case 'number': return { format: one.format ?? 'number' }
        case 'relation': {
          const [other, twin] = [this.at.source(one.to!), one.twin === undefined ? undefined : this.at.source(one.to!)?.props.find(({ id }) => id === one.twin)]
          return { data_source_id: one.to, database_id: other?.database ?? null, limit: null, ...(twin ? { type: 'dual_property', dual_property: { synced_property_id: twin.id, synced_property_name: twin.name } } : { type: 'single_property', single_property: {} }) }
        }
        case 'rollup': {
          const { via, field, how } = one.rollup!
          const relation = source.props.find(({ id }) => id === via)
          const over = relation && this.at.source(relation.to!)?.props.find(({ id }) => id === field)
          return { relation_property_id: via, relation_property_name: relation?.name ?? null, rollup_property_id: field, rollup_property_name: over?.name ?? null, function: how }
        }
        case 'formula': return { expression: one.expression }
        case 'unique_id': return { prefix: one.prefix ?? null }
        default: return {}
      }
    }
    const at = minute(database.at)
    return {
      object: 'data_source', id: source.id, title: this.richSent(text(source.title)), description: this.richSent(text(database.about)), parent: { type: 'database_id', database_id: database.id }, database_parent: database.parent === null ? { type: 'workspace', workspace: true } : { type: 'page_id', page_id: database.parent }, is_inline: database.inline, database_type: null, in_trash: this.at.isSourceGone(source), created_time: at, last_edited_time: at, created_by: bareUser(database.by),
      last_edited_by: bareUser(database.by), icon: null, cover: null, url: `https://${APP}/p/${bare(database.id)}`, public_url: null, properties: Object.fromEntries(source.props.map((one) => [one.name, { id: one.id, name: one.name, description: one.about ?? null, type: one.type, [one.type]: config(one) }])),
    }
  }
  private databaseSent(found: Database): Shape {
    const { created_time, last_edited_time, created_by, last_edited_by, url, description, database_parent: parent } = this.sourceSent(this.at.source(found.sources[0]!)!)
    return {
      object: 'database', id: found.id, title: this.richSent(text(found.title)), description, parent, is_inline: found.inline, database_type: null, in_trash: this.at.isDatabaseGone(found), is_locked: false, show_data_source_title: true, created_time, last_edited_time, created_by, last_edited_by,
      data_sources: found.sources.map((id) => ({ id, name: this.at.source(id)!.title })), icon: null, cover: null, url, public_url: null, request_id: this.request,
    }
  }
  private only(source: Source | null, names: readonly string[]): Prop[] | null {
    if (names.length === 0) return null
    return names.flatMap((name) => {
      const found = source?.props.find((one) => one.name === name || one.id === name || one.id === encodeURIComponent(name))
      if (!found && source) throw wrong(`Could not find property with name or id: ${name}`)
      return found ?? []
    })
  }

  // ── Changing the fields of a database ────

  private databaseAt(id: string): Database {
    const found = UUID.test(id) ? this.at.database(id) : undefined
    if (!found || !this.at.maySource(this.at.source(found.sources[0]!)!, this.who.key)) throw noSuch('database', dashed(id))
    return found
  }
  private toChangeSource(source: Source): Source {
    this.mayChange()
    if (this.at.isSourceGone(source)) throw wrong("Can't edit block that is archived. You must unarchive the block before editing.")
    return source
  }
  /** "the complete list of options you want to keep. Omitted options are removed. New names add options." */
  private optionsIn(prop: Prop, sent: Shape, at: string): Option[] {
    this.known(sent, at, ['options'])
    if (sent.options === undefined) return prop.options
    if (!Array.isArray(sent.options) || sent.options.length > 1_000) throw wrong(`body failed validation: ${at}.options should be an array of at most 1000.`)
    const made = sent.options.map((one: unknown, index): Option => {
      if (!isRecord(one)) throw wrong(`body failed validation: ${at}.options[${index}] should be an object.`)
      const { id, name, color, description, group } = this.known(one, `${at}.options[${index}]`, ['id', 'name', 'color', 'description', 'group'])
      // "Names match without regard to case or surrounding spaces"
      const same = prop.options.find((each) => (id === undefined ? each.name.toLowerCase() === String(name).trim().toLowerCase() : each.id === id))
      if (group !== undefined && (prop.type !== 'status' || !(GROUPS as readonly unknown[]).includes(group))) throw wrong(`body failed validation: ${at}.options[${index}].group should be \`"To-do"\`, \`"In progress"\` or \`"Complete"\` of a status.`)
      if (!same && (typeof name !== 'string' || name.trim() === '' || name.length > 100)) throw wrong(`body failed validation: ${at}.options[${index}].name should be a string of 1 to 100 characters.`)
      if (!same && String(name).includes(',')) throw wrong('Invalid select option, commas not allowed.')
      const about = description === undefined ? same?.about : (description as string | null)
      return { id: same?.id ?? uuidOf(`notion/option/${prop.id}/${String(name).trim()}`), name: same?.name ?? String(name).trim(), color: typeof color === 'string' ? color : (same?.color ?? 'default'), ...(about !== undefined && { about }), ...(prop.type === 'status' && { group: (group as string | undefined) ?? same?.group ?? 'To-do' }) }
    })
    if (new Set(made.map(({ id }) => id)).size < made.length) throw wrong(`body failed validation: ${at}.options has the same option twice.`)
    return made
  }
  /** A field with the settings that somebody sends. `among`: all fields that will be there. */
  private fieldIn(source: Source, among: readonly Prop[], key: string, sent: Shape, old: Prop | undefined): Prop {
    const at = `body.properties.${key}`
    const { name = old?.name ?? key, description, type: said, id: _, ...settings } = sent
    const types = Object.keys(settings)
    const other = types.find((one) => !isPropType(one))
    if (other !== undefined) throw wrong(`body failed validation: ${at}.${other} should be not present, instead was \`${JSON.stringify(settings[other])?.slice(0, 40)}\`.`)
    if (types.length > 1 || (said !== undefined && types.length === 1 && types[0] !== said)) throw wrong(`body failed validation: ${at} should have the settings of one type.`)
    const type = (types[0] ?? said ?? old?.type) as PropType | undefined
    if (type === undefined || !PROP_TYPES.includes(type)) throw wrong(`body failed validation: ${at} should have the settings of a type.`)
    if (typeof name !== 'string' || name.trim() === '') throw wrong(`body failed validation: ${at}.name should be a string that is not empty.`)
    if (among.some((one) => one !== old && one.id !== old?.id && one.name === name)) throw wrong(`${name} is a property that exists already.`)
    const isSame = old?.type === type
    if (old && !isSame && (old.type === 'title' || type === 'title')) throw wrong('The title property cannot be removed or converted, and no other property can become it.')
    if (old && !isSame && (old.type === 'place' || type === 'place')) throw wrong('Place properties cannot be converted to or from another type.')
    if (!old && type === 'title' && among.some((one) => one.type === 'title')) throw wrong('There is a title property already.')
    const made: Prop = isSame ? { ...old!, name } : { id: old?.id ?? this.at.propId(name, type), name, type, options: [], ...(old?.about !== undefined && { about: old.about }) }
    if (description === null) delete made.about
    else if (typeof description === 'string') made.about = description
    const config = settings[type] ?? {}
    if (!isRecord(config)) throw wrong(`body failed validation: ${at}.${type} should be an object.`)
    const place = `${at}.${type}`
    switch (type) {
      case 'select':
      case 'multi_select': made.options = this.optionsIn(made, config, place); break
      case 'status': {
        made.options = this.optionsIn(made, config, place)
        if (made.options.length === 0) made.options = [['Not started', 'To-do'], ['In progress', 'In progress'], ['Done', 'Complete']].map(([one, group]) => ({ id: uuidOf(`notion/option/${made.id}/${one}`), name: one!, color: 'default', group: group! }))
        break
      }
      case 'number': {
        const { format = made.format ?? 'number' } = this.known(config, place, ['format'])
        if (typeof format !== 'string' || !FORMATS.has(format)) throw wrong(`body failed validation: ${place}.format is no format of a number, instead was \`${JSON.stringify(format)}\`.`)
        made.format = format
        break
      }
      case 'relation': {
        if (isSame && settings[type] === undefined) break
        const { data_source_id: to, dual_property: dual, type: how } = this.known(config, place, ['data_source_id', 'database_id', 'type', 'single_property', 'dual_property'])
        if (how !== undefined && how !== 'single_property' && how !== 'dual_property') throw wrong(`body failed validation: ${place}.type should be \`"single_property"\` or \`"dual_property"\`.`)
        made.to = this.sourceAt(this.idIn(to, `${place}.data_source_id`)).id
        if (how === 'dual_property' || dual !== undefined) made.twin ??= ''
        break
      }
      case 'rollup': {
        if (isSame && settings[type] === undefined) break
        const { relation_property_name: via, relation_property_id: viaId, rollup_property_name: field, rollup_property_id: fieldId, function: how } = this.known(config, place, ['relation_property_name', 'relation_property_id', 'rollup_property_name', 'rollup_property_id', 'function'])
        const relation = among.find((one) => one.type === 'relation' && (viaId === undefined ? one.name === via : one.id === viaId))
        if (!relation) throw wrong(`Could not find relation property with name or id: ${String(viaId ?? via)}`)
        const over = this.at.source(relation.to!)!.props.find((one) => (fieldId === undefined ? one.name === field : one.id === fieldId))
        if (!over) throw wrong(`Could not find rollup property with name or id: ${String(fieldId ?? field)}`)
        if (typeof how !== 'string' || rolledUp(how, [], []) === undefined) throw wrong(`body failed validation: ${place}.function is not one that this made-up copy knows, instead was \`${JSON.stringify(how)}\`.`)
        made.rollup = { via: relation.id, field: over.id, how }
        break
      }
      case 'formula': {
        const { expression = made.expression } = this.known(config, place, ['expression'])
        if (typeof expression !== 'string') throw wrong(`body failed validation: ${place}.expression should be a string.`)
        const unknown = readBy(expression).find((one) => !among.some((each) => each.name === one))
        if (unknown !== undefined) throw wrong(`Type error with formula: the property "${unknown}" does not exist in ${source.title}.`)
        if (workedOut(expression, () => 1) === null) throw wrong('Type error with formula: the expression cannot be parsed.')
        made.expression = expression
        break
      }
      case 'unique_id': {
        const { prefix = made.prefix ?? null } = this.known(config, place, ['prefix'])
        if (prefix !== null && (typeof prefix !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,9}$/.test(prefix))) throw wrong(`body failed validation: ${place}.prefix should be letters and digits.`)
        if (prefix === null) delete made.prefix; else made.prefix = prefix
        break
      }
      default: this.known(config, place, [])
    }
    return made
  }
  /** What the request makes of the fields, read as a whole before anything is changed. */
  private fieldsIn(source: Source, sent: unknown): Array<{ old: Prop | undefined; made: Prop | null }> {
    if (!isRecord(sent)) throw wrong('body failed validation: body.properties should be an object.')
    const asked = Object.entries(sent).map(([key, one]) => ({ key, one, old: source.props.find(({ name, id }) => name === key || id === key || id === encodeURIComponent(key)) }))
    const among = [...source.props]
    const read: Array<{ old: Prop | undefined; made: Prop | null }> = []
    for (const { key, one, old } of asked) if (one === null) {
      if (!old) throw wrong(`${key} is not a property that exists.`)
      if (old.type === 'title') throw wrong('The title property cannot be removed or converted, and no other property can become it.')
      among.splice(among.indexOf(old), 1)
      read.push({ old, made: null })
    }
    // "You can also reference a relation … added in the same create or update request"
    const isLate = (one: unknown) => isRecord(one) && ('rollup' in one || 'formula' in one)
    for (const { key, one, old } of asked.toSorted((a, b) => Number(isLate(a.one)) - Number(isLate(b.one)))) {
      if (one === null) continue
      if (!isRecord(one)) throw wrong(`body failed validation: body.properties.${key} should be an object.`)
      const made = this.fieldIn(source, among, key, one, old)
      if (old) among[among.indexOf(old)] = made; else among.push(made)
      read.push({ old, made })
    }
    return read
  }
  private setFields(source: Source, read: ReadonlyArray<{ old: Prop | undefined; made: Prop | null }>): void {
    for (const { old, made } of read) {
      if (made === null) { this.at.dropProp(source, old!); continue }
      const rows = this.at.pages.filter(({ parent }) => parent !== null && 'source' in parent && parent.source === source.id)
      if (!old) source.props.push(made)
      else {
        const isAnother = old.type !== made.type || old.to !== made.to
        if (old.twin !== undefined && (isAnother || made.twin === undefined)) this.at.untwin(old)
        for (const row of rows) {
          const value = row.values.get(old.id)
          if (value === undefined) continue
          const now = isAnother ? turned(old, made, value) : Array.isArray(value) && old.type === 'multi_select' ? value.filter((id) => made.options.some((one) => one.id === id)) : (old.type === 'select' || old.type === 'status') && !made.options.some((one) => one.id === value) ? undefined : value
          if (now === undefined || (Array.isArray(now) && now.length === 0)) row.values.delete(old.id); else row.values.set(old.id, now)
        }
        // "The saved formula refers to its ID, so a later rename does not break that reference"
        if (old.name !== made.name) for (const one of source.props) if (one.expression !== undefined) one.expression = renamedIn(one.expression, old.name, made.name)
        source.props[source.props.indexOf(old)] = made
      }
      if (made.twin === '') {
        const other = this.at.source(made.to!)!
        const name = `Related to ${source.title} (${made.name})`
        const twin: Prop = { id: this.at.propId(name, 'relation'), name, type: 'relation', options: [], to: source.id, twin: made.id }
        other.props.push(twin)
        made.twin = twin.id
        for (const row of rows) this.at.linkBack(row, made, (row.values.get(made.id) as string[] | undefined) ?? [])
      }
    }
  }
  private titleIn(value: unknown, where: string): string {
    return plainOf(this.richIn(value, where))
  }

  // ── Asking a database ────

  private matches(page: Page, source: Source, filter: unknown, depth = 0): boolean {
    if (!isRecord(filter)) throw wrong('body failed validation: body.filter should be an object.')
    for (const [name, every] of [['and', true], ['or', false]] as const) if (name in filter) {
      // "nested up to two levels deep"
      if (!Array.isArray(filter[name]) || depth > 1) throw wrong(`body failed validation: body.filter.${name} should be an array, nested at most two levels deep.`)
      const each = (filter[name] as unknown[]).map((one) => this.matches(page, source, one, depth + 1))
      return every ? each.every(Boolean) : each.some(Boolean)
    }
    const isTime = 'timestamp' in filter
    const prop = isTime ? null : source.props.find(({ name, id }) => name === filter.property || id === filter.property)
    if (!isTime && !prop) throw wrong(`Could not find property with name or id: ${String(filter.property)}`)
    const type = isTime ? String(filter.timestamp) : prop!.type
    if (isTime && type !== 'created_time' && type !== 'last_edited_time') throw wrong('body failed validation: body.filter.timestamp should be `"created_time"` or `"last_edited_time"`.')
    this.known(filter, 'body.filter', ['property', 'timestamp', 'type', type])
    const asked = filter[type]
    if (!isRecord(asked) || Object.keys(asked).length !== 1) throw wrong(`body failed validation: body.filter.${type} should be an object with one condition.`)
    const [[how, value]] = Object.entries(asked) as [[string, unknown]]
    const own = isTime ? (type === 'created_time' ? minute(page.at) : minute(page.changedAt)) : prop!.type === 'title' ? page.title : prop!.type === 'created_time' ? minute(page.at) : prop!.type === 'last_edited_time' ? minute(page.changedAt) : (page.values.get(prop!.id) ?? (prop!.type === 'checkbox' ? false : prop!.type === 'status' ? prop!.options[0]!.id : null))
    const isEmpty = own === null || (Array.isArray(own) && own.length === 0)
    const unknown = () => wrong(`body failed validation: body.filter.${type}.${how} is not a condition of this property.`)
    if (how === 'is_empty' || how === 'is_not_empty') { if (value !== true) throw wrong(`body failed validation: ${how} should be \`true\`.`); return isEmpty === (how === 'is_empty') }
    const words = (each: unknown) => plainText(typeof each === 'string' ? each : plainOf(each as Rich[]))
    switch (type) {
      case 'title':
      case 'rich_text':
      case 'url':
      case 'email':
      case 'phone_number': {
        if (typeof value !== 'string') throw unknown()
        const there = words(own ?? '')
        const result = { equals: there === plainText(value), does_not_equal: there !== plainText(value), contains: there.includes(plainText(value)), does_not_contain: !there.includes(plainText(value)), starts_with: there.startsWith(plainText(value)), ends_with: there.endsWith(plainText(value)) }[how]
        if (result === undefined) throw unknown()
        return result
      }
      case 'unique_id':
      case 'number': {
        if (typeof value !== 'number') throw unknown()
        const there = (type === 'unique_id' ? page.number : own) as number | null
        const result = { equals: there === value, does_not_equal: there !== value, greater_than: there !== null && there > value, less_than: there !== null && there < value, greater_than_or_equal_to: there !== null && there >= value, less_than_or_equal_to: there !== null && there <= value }[how]
        if (result === undefined) throw unknown()
        return result
      }
      case 'checkbox': if (typeof value !== 'boolean' || (how !== 'equals' && how !== 'does_not_equal')) throw unknown(); return (own === value) === (how === 'equals')
      case 'select':
      case 'status': {
        if (typeof value !== 'string' || (how !== 'equals' && how !== 'does_not_equal')) throw unknown()
        const option = prop!.options.find(({ name }) => name === value)
        // a name that is not there is refused, and matches nothing by itself
        if (!option) throw wrong(`${type} option "${value}" not found for property "${prop!.name}".`)
        return (own === option.id) === (how === 'equals')
      }
      case 'multi_select': {
        if (typeof value !== 'string' || (how !== 'contains' && how !== 'does_not_contain')) throw unknown()
        return ((own as string[] | null) ?? []).some((id) => optionNamed(prop!, id) === value) === (how === 'contains')
      }
      case 'people':
      case 'relation': {
        if (typeof value !== 'string' || !UUID.test(value) || (how !== 'contains' && how !== 'does_not_contain')) throw unknown()
        return ((own as string[] | null) ?? []).includes(dashed(value)) === (how === 'contains')
      }
      case 'date':
      case 'created_time':
      case 'last_edited_time': {
        if (typeof value !== 'string' || !DATE.test(value)) throw unknown()
        const there = own === null ? null : typeof own === 'string' ? own : String((own as Shape).start)
        if (there === null) return false
        // a day alone is compared as a day, and a time to the millisecond
        const isDay = !value.includes('T')
        const [a, b] = isDay ? [there.slice(0, 10), value] : [new Date(there).toISOString(), new Date(value).toISOString()]
        const result = { equals: a === b, before: a < b, after: a > b, on_or_before: a <= b, on_or_after: a >= b }[how]
        if (result === undefined) throw unknown()
        return result
      }
      default: throw unknown()
    }
  }
  private sorted(rows: Page[], source: Source, sorts: unknown): Page[] {
    if (sorts === undefined) return rows.toSorted((a, b) => b.at - a.at)
    if (!Array.isArray(sorts)) throw wrong('body failed validation: body.sorts should be an array.')
    const keys = sorts.map((one: Shape) => {
      const down = one.direction === 'descending'
      if (one.direction !== 'ascending' && !down) throw wrong('body failed validation: a sort needs a direction.')
      if (one.timestamp === 'created_time') return { down, of: (page: Page): unknown => Math.floor(page.at / 60_000) }
      if (one.timestamp === 'last_edited_time') return { down, of: (page: Page): unknown => Math.floor(page.changedAt / 60_000) }
      const prop = source.props.find(({ name, id }) => name === one.property || id === one.property)
      if (!prop) throw wrong(`Could not find sort property with name or id: ${String(one.property)}`)
      return { down, of: (page: Page): unknown => { const value = prop.type === 'title' ? plainOf(page.title).toLowerCase() : page.values.get(prop.id); return isRecord(value) ? value.start : value } }
    })
    return rows.toSorted((a, b) => {
      for (const { down, of } of keys) {
        const [x, y] = [of(a), of(b)] as Array<string | number | undefined>
        if (x === y) continue
        if (x === undefined || x === null) return 1
        if (y === undefined || y === null) return -1
        return (x < y ? -1 : 1) * (down ? -1 : 1)
      }
      return 0
    })
  }

  readonly routes: ReadonlyArray<[string, string, Handler]> = [
    ['GET', '/v1/users/me', () => { this.q(); return this.ok({ ...this.bot(), request_id: this.request }) }],
    ['GET', '/v1/users', () => {
      const asked = this.q('start_cursor', 'page_size')
      if (this.who.kind === 'personal') throw forbidden('Personal access tokens cannot list users.')
      return this.list([...PEOPLE.filter(({ outside }) => !outside).map(({ key }) => this.person(key)), this.bot()], 'user', asked.get('page_size'), asked.get('start_cursor'))
    }],
    ['GET', '/v1/users/{user}', ({ user }) => {
      this.q()
      const found = personOfId(user!)
      if (found) return this.ok(this.person(found.key))
      if (dashed(user!) === botId(CONNECTION)) return this.ok(this.bot(CONNECTION))
      const owner = PEOPLE.find(({ key }) => botId(key) === dashed(user!))
      if (!owner) throw noSuch('user', dashed(user!))
      return this.ok(this.bot(owner.key))
    }],

    ['POST', '/v1/search', () => {
      const names = this.q('filter_properties').getAll('filter_properties')
      const { query = '', filter = {}, sort, start_cursor: cursor, page_size: size } = this.json('query', 'filter', 'sort', 'start_cursor', 'page_size')
      const { property, value, in_trash: trash = false } = this.known(filter as Shape, 'body.filter', ['property', 'value', 'in_trash'])
      if (property !== undefined && (property !== 'object' || (value !== 'page' && value !== 'data_source'))) throw wrong('body failed validation: body.filter.value should be `"page"` or `"data_source"`.')
      const isKnown = (title: string) => plainText(title).includes(plainText(String(query)))
      const now = this.at.now()
      const pages = value === 'data_source' ? [] : this.at.pages.filter((one) => one.isTemplate !== true && this.at.mayPage(one, this.who.key) && this.at.isGone(one) === trash && isKnown(plainOf(one.title)) && now - one.at >= INDEXED_AFTER).map((one) => ({ at: one.changedAt, sent: this.pageSent(one, this.at.propsOf(one).filter((prop) => (names.length === 0 ? prop.type === 'title' : names.includes(prop.name) || names.includes(prop.id)))) }))
      const sources = value === 'page' ? [] : this.at.sources.filter((one) => this.at.maySource(one, this.who.key) && this.at.isSourceGone(one) === trash && (isKnown(one.title) || isKnown(this.at.database(one.database)!.title))).map((one) => ({ at: this.at.database(one.database)!.at, sent: this.sourceSent(one) }))
      const down = !isRecord(sort) || sort.direction !== 'ascending'
      return this.list([...pages, ...sources].toSorted((a, b) => (down ? b.at - a.at : a.at - b.at)).map(({ sent }) => sent), 'page_or_data_source', size, cursor)
    }],

    ['POST', '/v1/pages', () => {
      this.q('filter_properties')
      const sent = this.json('parent', 'properties', 'markdown', 'markdown_version', 'template', 'icon', 'cover', 'notifications')
      this.mayChange()
      if (sent.markdown_version !== undefined && (sent.markdown_version !== 'v2' || sent.markdown === undefined)) throw wrong('body failed validation: body.markdown_version should be `"v2"`, beside "markdown".')
      const parent = this.parentIn(sent.parent)
      const source = 'source' in parent ? this.at.source(parent.source)! : null
      const template = this.templateIn(sent, source)
      const { blocks } = sent.markdown === undefined ? { blocks: [] } : this.markdownIn(sent.markdown, 'body.markdown')
      const draft: Page = { id: '', title: [], parent, values: new Map(), blocks: [], by: this.by, at: 0, changedBy: this.by, changedAt: 0, trashed: false, synced: false, number: 0, only: null }
      const [title, values] = this.written(draft, sent.properties ?? {})
      const settled = this.settled(blocks, null)
      // "If properties.title is omitted, the first # h1 heading is extracted as the page title."
      if (title === null && settled[0]?.type === 'heading' && settled[0].data.level === '1') { const [first, ...others] = settled; return this.ok(this.pageSent(this.at.add({ title: first!.rich, parent, blocks: others, values }, this.by))) }
      if (source !== null && title === null && Object.keys((sent.properties as Shape | undefined) ?? {}).length === 0 && settled.length === 0 && template === null) throw wrong('body failed validation: body.properties should be defined, instead was `undefined`.')
      const made = this.at.add({ title: title ?? template?.title ?? [], parent, blocks: settled, values, ...(template !== null && { fills: { from: template.id, looks: this.at.looks } }) }, this.by)
      this.linkedBack(made, values)
      return this.ok(this.pageSent(made))
    }],
    ['GET', '/v1/pages/{page}', ({ page }) => { this.q('filter_properties'); return this.ok({ ...this.pageSent(this.pageAt(page!)), request_id: this.request }) }],
    ['PATCH', '/v1/pages/{page}', ({ page }) => {
      this.q('filter_properties')
      const found = this.pageAt(page!)
      const sent = this.json('properties', 'in_trash', 'icon', 'cover', 'is_locked', 'notifications')
      this.mayChange()
      if (sent.in_trash !== undefined) {
        if (typeof sent.in_trash !== 'boolean') throw wrong('body failed validation: body.in_trash should be a boolean.')
        if (found.trashed !== sent.in_trash) { found.trashed = sent.in_trash; this.at.changed(found, this.by, sent.in_trash ? 'page.deleted' : 'page.undeleted') }
      }
      if (sent.properties !== undefined) {
        this.toChange(found)
        const [title, values] = this.written(found, sent.properties)
        if (title !== null) found.title = title
        for (const [id, value] of values) if (value === null || (Array.isArray(value) && value.length === 0)) found.values.delete(id); else found.values.set(id, value)
        this.linkedBack(found, values)
        this.at.changed(found, this.by, 'page.properties_updated', { updated_properties: [...(title === null ? [] : ['title']), ...values.keys()] })
      }
      return this.ok({ ...this.pageSent(found), request_id: this.request })
    }],
    ['POST', '/v1/pages/{page}/move', ({ page }) => {
      this.q()
      const found = this.toChange(this.pageAt(page!))
      const sent = this.json('parent', 'missing_properties')
      if (sent.missing_properties !== undefined && sent.missing_properties !== 'add' && sent.missing_properties !== 'omit') throw wrong('body failed validation: body.missing_properties should be `"add"` or `"omit"`.')
      const parent = this.parentIn(sent.parent)
      if ('page' in parent && this.at.isBelow(this.at.page(parent.page)!, found)) throw wrong('A page cannot be moved below itself.')
      this.at.move(found, parent, this.by, sent.missing_properties !== 'omit')
      return this.ok(this.pageSent(found))
    }],
    ['GET', '/v1/pages/{page}/properties/{property}', ({ page, property }) => {
      const asked = this.q('start_cursor', 'page_size')
      const found = this.pageAt(page!)
      const prop = this.propIn(found, property!)
      const { id, type, [prop.type]: value } = this.valueSent(found, prop, true)
      if (!['title', 'rich_text', 'people', 'relation'].includes(prop.type)) return this.ok({ object: 'property_item', id, type, [prop.type]: value })
      return this.list((value as unknown[]).map((one) => ({ object: 'property_item', id, type, [prop.type]: one })), 'property_item', asked.get('page_size'), asked.get('start_cursor'), { property_item: { id, type, next_url: null, [prop.type]: {} } })
    }],
    ['GET', '/v1/pages/{page}/markdown', ({ page }) => {
      const asked = this.q('markdown_version', 'include_transcript')
      if ((asked.get('markdown_version') ?? 'v2') !== 'v2') throw wrong('markdown_version `v1` is not supported on Notion-Version 2026-12-01.')
      return this.ok(this.markdownSent(this.pageAt(page!)))
    }],
    ['PATCH', '/v1/pages/{page}/markdown', ({ page }) => {
      this.q()
      const found = this.toChange(this.pageAt(page!))
      const sent = this.json('type', 'insert_content', 'replace_content', 'update_content', 'allow_async', 'markdown_version')
      if (sent.markdown_version !== undefined && sent.markdown_version !== 'v2') throw wrong('markdown_version `v1` is not supported on Notion-Version 2026-12-01.')
      if (found.synced) throw wrong('Synced pages cannot be updated.')
      const { type } = sent
      if (type !== 'insert_content' && type !== 'replace_content') throw wrong('this made-up copy knows insert_content and replace_content')
      const order = sent[type]
      if (!isRecord(order)) throw wrong(`body failed validation: body.${type} should be defined, instead was \`undefined\`.`)
      if (type === 'insert_content') {
        const { content, position = { type: 'end' } } = this.known(order, `body.${type}`, ['content', 'position'])
        if (!isRecord(position) || (position.type !== 'start' && position.type !== 'end')) throw wrong('this made-up copy knows the positions start and end')
        const { blocks, warnings } = this.markdownIn(content, `body.${type}.content`)
        const settled = this.settled(blocks, found)
        found.blocks = position.type === 'start' ? [...settled, ...found.blocks] : [...found.blocks, ...settled]
        this.at.changed(found, this.by, 'page.content_updated')
        return this.ok({ ...this.markdownSent(found), ...(warnings.length > 0 && { warnings }) })
      }
      const { new_str: content, allow_deleting_content: mayDelete = false } = this.known(order, `body.${type}`, ['new_str', 'allow_deleting_content'])
      const { blocks, warnings } = this.markdownIn(content, `body.${type}.new_str`)
      const settled = this.settled(blocks, found)
      const idsIn = (all: readonly Block[]): string[] => all.flatMap((one) => [...(one.type === 'child' ? [one.data.id!] : []), ...idsIn(one.children)])
      const missing = idsIn(found.blocks).filter((id) => !idsIn(settled).includes(id) && this.at.page(id)?.trashed !== true)
      if (missing.length > 0 && mayDelete !== true) throw wrong(`This operation would delete ${missing.length} child page(s) or database(s): ${missing.map((id) => `"${plainOf(this.at.page(id)?.title ?? text(this.at.database(id)?.title ?? ''))}"`).join(', ')}. Set allow_deleting_content to true to delete them.`)
      for (const id of missing) { const child = this.at.page(id); if (child) child.trashed = true }
      found.blocks = settled
      this.at.changed(found, this.by, 'page.content_updated')
      return this.ok({ ...this.markdownSent(found), ...(warnings.length > 0 && { warnings }) })
    }],

    ['GET', '/v1/databases/{database}', ({ database }) => { this.q(); return this.ok(this.databaseSent(this.databaseAt(database!))) }],
    ['POST', '/v1/databases', () => {
      this.q()
      const sent = this.json('parent', 'title', 'description', 'is_inline', 'initial_data_source', 'icon', 'cover')
      this.mayChange()
      if (!isRecord(sent.parent)) throw wrong('body failed validation: body.parent should be defined, instead was `undefined`.')
      const page = this.toChange(this.pageAt(this.idIn(this.known(sent.parent, 'body.parent', ['type', 'page_id']).page_id, 'body.parent.page_id')))
      if (!isRecord(sent.initial_data_source)) throw wrong('body failed validation: body.initial_data_source should be defined, instead was `undefined`.')
      const { properties, title } = this.known(sent.initial_data_source, 'body.initial_data_source', ['properties', 'title', 'icon'])
      const name = sent.title === undefined ? '' : this.titleIn(sent.title, 'body.title')
      const draft: Source = { id: '', database: '', title: title === undefined ? name : this.titleIn(title, 'body.initial_data_source.title'), props: [], templates: [], trashed: false }
      const fields = this.fieldsIn(draft, properties)
      if (!fields.some(({ made }) => made?.type === 'title')) throw wrong('Title is not provided: a data source needs one property of the type title.')
      const made = this.at.addDatabase({ title: name, about: sent.description === undefined ? '' : this.titleIn(sent.description, 'body.description'), inline: sent.is_inline === true, parent: page.id }, draft.title, this.by)
      this.setFields(made, fields)
      return this.ok(this.databaseSent(this.at.database(made.database)!))
    }],
    ['PATCH', '/v1/databases/{database}', ({ database }) => {
      this.q()
      const found = this.databaseAt(database!)
      const sent = this.json('title', 'description', 'is_inline', 'in_trash', 'icon', 'cover', 'is_locked')
      this.mayChange()
      if (sent.in_trash !== undefined) {
        if (typeof sent.in_trash !== 'boolean') throw wrong('body failed validation: body.in_trash should be a boolean.')
        found.trashed = sent.in_trash
      }
      if (sent.title !== undefined || sent.description !== undefined || sent.is_inline !== undefined) {
        this.toChangeSource(this.at.source(found.sources[0]!)!)
        if (sent.title !== undefined) found.title = this.titleIn(sent.title, 'body.title')
        if (sent.description !== undefined) found.about = this.titleIn(sent.description, 'body.description')
        if (sent.is_inline !== undefined) found.inline = sent.is_inline === true
        for (const one of found.parent === null ? [] : this.at.page(found.parent)!.blocks) if (one.data.id === found.id) one.rich = text(found.title)
      }
      return this.ok(this.databaseSent(found))
    }],
    ['PATCH', '/v1/data_sources/{source}', ({ source }) => {
      this.q()
      const found = this.sourceAt(source!)
      const sent = this.json('title', 'properties', 'in_trash', 'icon')
      this.mayChange()
      if (sent.in_trash !== undefined) {
        if (typeof sent.in_trash !== 'boolean') throw wrong('body failed validation: body.in_trash should be a boolean.')
        found.trashed = sent.in_trash
      }
      if (sent.title !== undefined || sent.properties !== undefined) {
        this.toChangeSource(found)
        const fields = sent.properties === undefined ? [] : this.fieldsIn(found, sent.properties)
        if (sent.title !== undefined) found.title = this.titleIn(sent.title, 'body.title')
        this.setFields(found, fields)
      }
      return this.ok({ ...this.sourceSent(found), request_id: this.request })
    }],
    ['GET', '/v1/data_sources/{source}/templates', ({ source }) => {
      const asked = this.q('name', 'start_cursor', 'page_size')
      const found = this.sourceAt(source!)
      const all = found.templates.map(({ page, isDefault }) => ({ id: page, name: plainOf(this.at.page(page)!.title), is_default: isDefault })).filter(({ name }) => plainText(name).includes(plainText(asked.get('name') ?? '')))
      const { results, has_more, next_cursor } = this.list(all, 'template', asked.get('page_size'), asked.get('start_cursor')).body as Shape
      return this.ok({ templates: results, has_more, next_cursor })
    }],
    ['GET', '/v1/data_sources/{source}', ({ source }) => { this.q(); return this.ok({ ...this.sourceSent(this.sourceAt(source!)), request_id: this.request }) }],
    ['POST', '/v1/data_sources/{source}/query', ({ source }) => {
      const found = this.sourceAt(source!)
      const only = this.only(found, this.q('filter_properties').getAll('filter_properties')) ?? found.props.filter(({ type }) => type === 'title')
      const { filter, sorts, start_cursor: cursor, page_size: size, result_type: kind = 'page' } = this.json('filter', 'sorts', 'start_cursor', 'page_size', 'result_type')
      if (kind !== 'page') throw wrong('body failed validation: body.result_type should be `"page"`.')
      const rows = this.sorted(this.at.rowsOf(found).filter((one) => !this.at.isGone(one)), found, sorts).filter((one) => filter === undefined || this.matches(one, found, filter))
      // a filter is refused also where there is no row
      if (filter !== undefined && this.at.rowsOf(found).length === 0) this.matches(this.at.pages[0]!, found, filter)
      return this.list(rows.map((one) => this.pageSent(one, only)), 'page_or_data_source', size, cursor, { request_status: { type: 'complete' } })
    }],

    ['GET', '/v1/blocks/{block}', ({ block }) => { this.q(); const { spot, isGone } = this.spotAt(block!); return this.ok({ ...this.spotSent(spot, isGone), request_id: this.request }) }],
    ['GET', '/v1/blocks/{block}/children', ({ block }) => {
      const asked = this.q('start_cursor', 'page_size')
      const page = UUID.test(block!) ? this.at.page(block!) : undefined
      const { spot } = page ? { spot: null } : this.spotAt(block!)
      const found = spot ? spot.page : this.at.look(this.pageAt(block!, 'block'))
      const above = spot ? this.at.numberAt(spot) : null
      return this.list(this.at.spotsOf(found).filter((one) => one.above === above).map((one) => this.spotSent(one)), 'block', asked.get('page_size'), asked.get('start_cursor'))
    }],
    ['PATCH', '/v1/blocks/{block}/children', ({ block }) => {
      this.q()
      const page = UUID.test(block!) ? this.at.page(block!) : undefined
      const { spot, isGone } = page ? { spot: null, isGone: false } : this.spotAt(block!)
      const found = this.toChange(spot ? spot.page : this.at.look(this.pageAt(block!, 'block')))
      const { children, position = { type: 'end' }, after } = this.json('children', 'position', 'after')
      if (!Array.isArray(children) || children.length === 0 || children.length > 100) throw wrong('body failed validation: body.children should be an array of at most 100.')
      if (found.synced) throw wrong('Synced pages cannot be updated.')
      if (isGone) throw wrong("Can't edit block that is archived. You must unarchive the block before editing.")
      if (after !== undefined) throw wrong('body failed validation: body.after is deprecated. Use body.position instead.')
      if (spot && (spot.row || !PARENTS.has(spot.block.type))) throw wrong('Block does not support children.')
      const list = spot ? spot.block.children : found.blocks
      const at = this.placeIn(position, list)
      const made = children.map((one: unknown, index) => this.blockIn(one, `body.children[${index}]`, 0))
      list.splice(at, 0, ...made)
      this.at.changed(found, this.by, 'page.content_updated')
      const spots = this.at.spotsOf(found)
      return this.ok({ object: 'list', results: made.map((one) => this.spotSent(spots.find(({ block: each, row }) => each === one && row === undefined)!)), next_cursor: null, has_more: false, type: 'block', block: {} })
    }],
    ['PATCH', '/v1/blocks/{block}', ({ block }) => {
      this.q()
      const { spot, isGone, back } = this.spotAt(block!)
      this.mayChange()
      const sent = this.json('in_trash', 'type', ...Object.values(BLOCK_TYPES), ...HEADINGS, ...MEDIA_TYPES, 'table_row')
      const { in_trash: trash, type: said, ...more } = sent
      if (trash !== undefined && typeof trash !== 'boolean') throw wrong('body failed validation: body.in_trash should be a boolean.')
      if (spot.block.type === 'child') throw wrong('To update child_page blocks, use the Update page endpoint, and for child_database blocks the Update database endpoint.')
      // "Returns a 404 HTTP response if the block doesn't exist, is in the trash", but for taking it out
      if (isGone && trash !== false) throw noSuch('block', dashed(block!))
      this.toChange(spot.page)
      const type = typeOfBlock(spot)
      const other = Object.keys(more).find((one) => one !== type)
      if (other !== undefined || (said !== undefined && said !== type)) throw wrong(`body failed validation: the block is a ${type}, and its type cannot change to ${other ?? String(said)}.`)
      if (isGone) back!()
      else if (trash === true) return this.ok({ ...this.toTrash(spot), request_id: this.request })
      if (more[type] !== undefined) this.changeBlock(spot, type, more[type])
      this.at.changed(spot.page, this.by, 'page.content_updated')
      Object.assign(spot.block.own!, { changedBy: this.by, changedAt: this.at.now() })
      return this.ok({ ...this.spotSent(spot), request_id: this.request })
    }],
    ['DELETE', '/v1/blocks/{block}', ({ block }) => {
      this.q()
      const { spot, isGone } = this.spotAt(block!)
      if (isGone) throw noSuch('block', dashed(block!))
      this.toChange(spot.page)
      return this.ok({ ...this.toTrash(spot), request_id: this.request })
    }],

    ['GET', '/v1/comments', () => {
      const asked = this.q('block_id', 'start_cursor', 'page_size')
      const id = asked.get('block_id') ?? ''
      if (!UUID.test(id)) throw wrong('query failed validation: query.block_id should be a valid uuid.')
      const block = this.at.comments.find((one) => one.block === dashed(id))
      const found = block ? this.pageAt(block.page) : this.pageAt(id, 'block')
      return this.list(this.at.comments.filter((one) => (block ? one.block === dashed(id) : one.page === found.id && one.block === null)).toSorted((a, b) => a.at - b.at).map((one) => this.commentSent(one)), 'comment', asked.get('page_size'), asked.get('start_cursor'))
    }],
    ['POST', '/v1/comments', () => {
      this.q()
      const sent = this.json('parent', 'discussion_id', 'rich_text', 'markdown', 'markdown_version')
      if (this.who.key === 'victor') throw forbidden()
      if ((sent.parent === undefined) === (sent.discussion_id === undefined)) throw wrong('body failed validation: exactly one of body.parent and body.discussion_id should be defined.')
      if ((sent.rich_text === undefined) === (sent.markdown === undefined)) throw wrong('body failed validation: exactly one of body.rich_text and body.markdown should be defined.')
      const rich = sent.rich_text === undefined ? readInline(String(sent.markdown)) : this.richIn(sent.rich_text, 'body.rich_text')
      if (plainOf(rich).trim() === '' && !rich.some((one) => 'mention' in one)) throw wrong('body failed validation: a comment needs a text.')
      if (sent.discussion_id !== undefined) {
        const id = this.idIn(sent.discussion_id, 'body.discussion_id')
        const first = this.at.comments.find((one) => one.discussion === id)
        if (!first || !this.at.mayPage(this.at.page(first.page)!, this.who.key)) throw noSuch('discussion', id)
        return this.ok(this.commentSent(this.at.say(this.toChange(this.at.page(first.page)!), rich, this.by, { discussion: id, block: first.block })))
      }
      const page = this.toChange(this.pageAt(this.idIn(isRecord(sent.parent) ? sent.parent.page_id : undefined, 'body.parent.page_id')))
      return this.ok(this.commentSent(this.at.say(page, rich, this.by)))
    }],
    ['GET', '/v1/comments/{comment}', ({ comment }) => { this.q(); return this.ok(this.commentSent(this.commentAt(comment!))) }],
    ['DELETE', '/v1/comments/{comment}', ({ comment }) => {
      this.q()
      const found = this.commentAt(comment!)
      // "Attempting to delete a comment created by another user or connection will return a 404 error."
      if (found.by !== this.by) throw noSuch('comment', found.id)
      this.at.comments = this.at.comments.filter((one) => one !== found)
      return this.ok(this.commentSent(found))
    }],

    ['POST', '/v1/file_uploads', () => {
      this.q()
      const { mode = 'single_part', filename } = this.json('mode', 'filename', 'content_type')
      this.mayChange()
      if (mode !== 'single_part') throw wrong('this made-up copy takes files in one part, up to 20 MB')
      const made: Stored = { id: uuidOf(`notion/upload/${this.at.next(4)}`), name: typeof filename === 'string' ? filename : '', type: '', bytes: new Uint8Array(), at: this.at.now(), by: this.by, state: 'pending', isUsed: false }
      this.at.files.push(made)
      return this.ok(this.uploadSent(made))
    }],
    ['GET', '/v1/file_uploads/{upload}', ({ upload }) => { this.q(); return this.ok(this.uploadSent(this.uploadAt(upload!))) }],
    ['POST', '/v1/file_uploads/{upload}/send', async ({ upload }) => {
      this.q()
      const found = this.uploadAt(upload!)
      if (mediaType(this.call.headers) !== 'multipart/form-data') throw wrong('Content-Type should be multipart/form-data.')
      const sent = (await formOf(this.call))?.get('file')
      if (typeof sent !== 'object') throw wrong('body failed validation: body.file should be defined, instead was `undefined`.')
      if (found.state !== 'pending') throw wrong(`File upload ${found.id} has the status "${found.state}" and takes nothing more.`)
      const { name, type, bytes } = sent as { name: string; type: string; bytes: Uint8Array }
      if (bytes.byteLength > 20 * 1024 * 1024) throw wrong('File size exceeds the limit of 20 MiB for a single part.')
      Object.assign(found, { name: found.name || name, type, bytes, state: 'uploaded' })
      return this.ok(this.uploadSent(found))
    }],
  ]

  private parentIn(value: unknown): Exclude<Parent, null> {
    if (!isRecord(value)) throw wrong('body failed validation: body.parent should be defined, instead was `undefined`.')
    this.known(value, 'body.parent', ['type', 'page_id', 'data_source_id'])
    if (value.data_source_id !== undefined) return { source: this.toChangeSource(this.sourceAt(this.idIn(value.data_source_id, 'body.parent.data_source_id'))).id }
    return { page: this.toChange(this.pageAt(this.idIn(value.page_id, 'body.parent.page_id'))).id }
  }
  private written(page: Page, properties: unknown): [Rich[] | null, Map<string, unknown>] {
    if (!isRecord(properties)) throw wrong('body failed validation: body.properties should be an object.')
    let title: Rich[] | null = null
    const values = new Map<string, unknown>()
    for (const [name, sent] of Object.entries(properties)) {
      const prop = this.propIn(page, name)
      const value = this.valueIn(prop, sent)
      if (prop.type === 'title') title = value as Rich[]
      else values.set(prop.id, value)
    }
    return [title, values]
  }
  private linkedBack(page: Page, values: ReadonlyMap<string, unknown>): void {
    for (const prop of this.at.propsOf(page)) if (prop.twin !== undefined && values.has(prop.id)) this.at.linkBack(page, prop, (values.get(prop.id) as string[] | null) ?? [])
  }
  /** "Use an ID from the response of List data source templates, or copied from a URL": any page can be one. */
  private templateIn(sent: Shape, source: Source | null): Page | null {
    if (sent.template === undefined) return null
    if (!isRecord(sent.template)) throw wrong('body failed validation: body.template should be an object.')
    const { type, template_id: id, timezone: zone } = this.known(sent.template, 'body.template', ['type', 'template_id', 'timezone'])
    if (type === 'none') return null
    if (sent.markdown !== undefined) throw wrong('body failed validation: body.markdown should be not present beside a template.')
    if (zone !== undefined && !(typeof zone === 'string' && isZone(zone))) throw wrong(`body failed validation: body.template.timezone should be an IANA timezone, instead was \`${JSON.stringify(zone)}\`.`)
    if (type === 'template_id') {
      const found = this.at.page(this.idIn(id, 'body.template.template_id'))
      if (!found || !this.at.mayPage(found, this.who.key) || this.at.isGone(found)) throw wrong(`Template ${dashed(String(id))} is not one that this connection can read.`)
      return found
    }
    if (type !== 'default') throw wrong('body failed validation: body.template.type should be `"none"`, `"default"` or `"template_id"`.')
    const first = source?.templates.find(({ isDefault }) => isDefault)
    if (!first) throw wrong('The data source has no default template.')
    return this.at.page(first.page)!
  }
  private markdownSent(page: Page): Shape {
    const { markdown, unknown } = this.at.markdownOf(this.at.look(page), this.who.key)
    return { object: 'page_markdown', id: page.id, markdown, truncated: unknown.length > 0, unknown_block_ids: unknown, request_id: this.request }
  }
  // ── Blocks ────

  /** The block with this number, in the trash too, and how it comes out of it. */
  private spotAt(id: string): { spot: Spot; isGone: boolean; back?: () => void } {
    if (!UUID.test(id)) throw wrong(`path failed validation: path.block_id should be a valid uuid, instead was \`"${id}"\`.`)
    const wanted = dashed(id)
    for (const page of this.at.pages) {
      if (!this.at.mayPage(page, this.who.key)) continue
      const spots = this.at.spotsOf(page)
      const spot = spots.find((one) => this.at.numberAt(one) === wanted)
      if (spot) return { spot, isGone: spot.block.type === 'child' && this.at.page(wanted)?.trashed === true }
      for (const one of page.bin ?? []) {
        const inside = this.at.spotsOf(page, [one.block], one.above).find((each) => this.at.numberAt(each) === wanted)
        const list = one.above === null ? page.blocks : spots.find((each) => this.at.numberAt(each) === one.above)?.block.children
        if (inside) return { spot: inside, isGone: true, back: () => { page.bin = page.bin!.filter((each) => each !== one); (list ?? page.blocks).splice(one.index, 0, one.block) } }
      }
      // a page that stands below nothing is a block too
      if (page.id === wanted) return { spot: { page, block: { type: 'child', rich: page.title, children: [], data: { kind: 'page', id: page.id }, own: { id: page.id, by: page.by, at: page.at, changedBy: page.changedBy, changedAt: page.changedAt, rows: [] } }, list: [], index: 0, above: null }, isGone: page.trashed }
    }
    throw noSuch('block', wanted)
  }
  /** "Sets a Block object, including page blocks, to `in_trash: true`" */
  private toTrash(spot: Spot): Shape {
    const { page, block, list, above, row } = spot
    if (row) throw wrong('this made-up copy deletes no row of a table')
    const child = block.type === 'child' ? (this.at.page(block.data.id!) ?? this.at.database(block.data.id!)!) : null
    const sent = { ...this.spotSent(spot), in_trash: true }
    if (child) child.trashed = true
    else { (page.bin ??= []).push({ block, above, index: list.indexOf(block) }); list.splice(list.indexOf(block), 1) }
    this.at.changed(page, this.by, 'page.content_updated')
    return sent
  }
  private placeIn(position: unknown, list: readonly Block[]): number {
    if (!isRecord(position)) throw wrong('body failed validation: body.position should be an object.')
    const { type, after_block: after } = this.known(position, 'body.position', ['type', 'after_block'])
    if (type === 'start') return 0
    if (type === 'end') return list.length
    if (type !== 'after_block' || !isRecord(after)) throw wrong('body failed validation: body.position.type should be `"start"`, `"end"` or `"after_block"`.')
    const id = this.idIn(after.id, 'body.position.after_block.id')
    const at = list.findIndex(({ own }) => own?.id === id)
    if (at < 0) throw wrong(`The block ${id} is not a child of this parent.`)
    return at + 1
  }
  /** A block as somebody sends it. "we allow up to two levels of nesting in a single request" */
  private blockIn(sent: unknown, at: string, level: number): Block {
    const kind = isRecord(sent) ? (typeof sent.type === 'string' ? sent.type : (Object.keys(sent).find((one) => one !== 'object') ?? '')) : ''
    if (!isRecord(sent) || !isRecord(sent[kind])) throw wrong(`body failed validation: ${at}.${kind || 'type'} should be defined, instead was \`undefined\`.`)
    this.known(sent, at, ['object', 'type', kind])
    const own = (id: string): Block['own'] => ({ id, by: this.by, at: this.at.now(), changedBy: this.by, changedAt: this.at.now(), rows: [] })
    const number = () => uuidOf(`notion/block/${this.at.next(4)}`)
    const given = sent[kind]
    const place = `${at}.${kind}`
    if (MEDIA_TYPES.has(kind) && !('url' in given)) {
      const { file_upload: upload, external, caption = [], name } = this.known(given, place, ['type', 'file_upload', 'external', 'caption', 'name'])
      if (isRecord(external)) return { type: 'media', rich: this.richIn(caption, 'caption'), children: [], data: { kind, source: String(external.url) }, own: own(number()) }
      const file = this.uploadedAt(this.idIn(isRecord(upload) ? upload.id : undefined, `${place}.file_upload.id`))
      const block = number()
      return { type: 'media', rich: this.richIn(caption, 'caption'), children: [], data: { kind, id: file.id, ...(typeof name === 'string' && { name }), block, by: this.by, at: String(this.at.now()) }, own: own(block) }
    }
    const type = (Object.keys(BLOCK_TYPES) as Array<keyof typeof BLOCK_TYPES>).find((one) => BLOCK_TYPES[one] === kind) ?? (HEADINGS.has(kind) ? 'heading' : undefined)
    if (type === undefined || ['child', 'columns', 'column', 'synced', 'contents'].includes(type)) throw wrong(`body failed validation: ${at} is a block of the type "${kind}", which this made-up copy does not add.`)
    const { children, ...fields } = given
    const made: Block = { type, rich: [], children: [], data: kind.startsWith('heading_') ? { level: kind.slice(-1) } : {} }
    this.setBlock(made, kind, fields, place, true)
    if (type === 'table') made.rows = this.rowsIn(children, Number(given.table_width), place)
    else if (children !== undefined) {
      if (!PARENTS.has(type)) throw wrong(`body failed validation: ${place}.children should be not present.`)
      if (level >= 2) throw wrong(`body failed validation: ${place}.children should be not present, for at most two levels of nesting are allowed in a single request.`)
      if (!Array.isArray(children) || children.length > 100) throw wrong(`body failed validation: ${place}.children should be an array of at most 100.`)
      made.children = children.map((one: unknown, index) => this.blockIn(one, `${place}.children[${index}]`, level + 1))
    }
    made.own = own(number())
    return made
  }
  private rowsIn(children: unknown, width: number, at: string): Rich[][][] {
    if (!Number.isInteger(width) || width < 1) throw wrong(`body failed validation: ${at}.table_width should be a number.`)
    // "the table must have at least one table_row whose cells array has the same length as the table_width"
    if (!Array.isArray(children) || children.length === 0 || children.length > 100) throw wrong(`body failed validation: ${at}.children should be an array of 1 to 100 rows.`)
    return children.map((one: unknown, index) => {
      const cells = isRecord(one) && isRecord(one.table_row) ? one.table_row.cells : undefined
      if (!Array.isArray(cells) || cells.length !== width) throw wrong(`body failed validation: ${at}.children[${index}].table_row.cells should have ${width} cells.`)
      return cells.map((cell: unknown, each) => this.richIn(cell, `${at}.children[${index}].table_row.cells[${each}]`))
    })
  }
  /** What a block says, replaced field by field: "If a field is omitted, the value will not be changed." */
  private setBlock(block: Block, kind: string, sent: Shape, at: string, isNew: boolean): void {
    const hasText = !['divider', 'equation', 'table', 'media', 'unknown'].includes(block.type)
    const known = [...(hasText ? ['rich_text', 'color'] : []), ...(kind === 'to_do' ? ['checked'] : []), ...(kind === 'code' ? ['language', 'caption'] : []), ...(kind === 'callout' ? ['icon'] : []), ...(HEADINGS.has(kind) ? ['is_toggleable'] : []), ...(kind === 'equation' ? ['expression'] : []), ...(kind === 'table' ? ['table_width', 'has_column_header', 'has_row_header'] : []), ...(kind === 'bookmark' || kind === 'embed' ? ['url', 'caption'] : [])]
    this.known(sent, at, known)
    if (hasText && (isNew || sent.rich_text !== undefined)) block.rich = this.richIn(sent.rich_text, `${at}.rich_text`)
    if (sent.checked !== undefined && typeof sent.checked !== 'boolean') throw wrong(`body failed validation: ${at}.checked should be a boolean.`)
    if (kind === 'to_do' && (isNew || sent.checked !== undefined)) block.data.checked = String(sent.checked === true)
    if (kind === 'code' && (isNew || sent.language !== undefined)) {
      if (typeof sent.language !== 'string' || !LANGUAGES.has(sent.language)) throw wrong(`body failed validation: ${at}.language should be one of the languages of Notion, instead was \`${JSON.stringify(sent.language)}\`.`)
      block.data.language = sent.language
    }
    if (kind === 'equation' && (isNew || sent.expression !== undefined)) block.rich = [{ text: String(sent.expression) }]
    if (kind === 'table') { if (sent.has_column_header === true) block.data['header-row'] = 'true'; if (sent.has_row_header === true) block.data['header-column'] = 'true' }
    if (kind === 'callout' && isRecord(sent.icon)) block.data.icon = String(sent.icon.emoji)
    if (block.type === 'media' && sent.url !== undefined) block.data.source = String(sent.url)
    if (block.type === 'media' && sent.caption !== undefined) block.rich = this.richIn(sent.caption, `${at}.caption`)
    if (typeof sent.color === 'string') { if (sent.color === 'default') delete block.data.color; else block.data.color = sent.color }
  }
  private changeBlock({ block, row }: Spot, type: string, sent: unknown): void {
    if (!isRecord(sent)) throw wrong(`body failed validation: body.${type} should be an object.`)
    if (!row) { this.setBlock(block, type, sent, `body.${type}`, false); return }
    const { cells } = this.known(sent, 'body.table_row', ['cells'])
    block.rows![row.at] = this.rowsIn([{ table_row: { cells } }], block.rows![row.at]!.length, 'body.table_row')[0]!
  }
  private spotSent(spot: Spot, isGone = false): Shape {
    const { page, block: one, above, row } = spot
    const own = one.own!
    const type = typeOfBlock(spot)
    const has = row === undefined && (one.children.length > 0 || one.rows !== undefined)
    const common = (more: Shape) => ({
      object: 'block', id: this.at.numberAt(spot), parent: above === null ? { type: 'page_id', page_id: page.id } : { type: 'block_id', block_id: above }, created_time: minute(own.at), last_edited_time: minute(own.changedAt), created_by: bareUser(own.by), last_edited_by: bareUser(own.changedBy), has_children: has, in_trash: isGone, type, [type]: more,
    })
    if (row) return common({ cells: one.rows![row.at]!.map((cell) => this.richSent(cell)) })
    const words = { rich_text: this.richSent(one.rich), color: one.data.color ?? 'default' }
    switch (one.type) {
      case 'child': {
        const child = this.at.page(one.data.id!)
        const database = this.at.database(one.data.id!)
        const parent = !child || child.parent === null ? {} : { parent: 'page' in child.parent ? { type: 'page_id', page_id: child.parent.page } : { type: 'data_source_id', data_source_id: child.parent.source, database_id: this.at.source(child.parent.source)!.database } }
        if (child) return { ...common({ title: plainOf(child.title) }), ...parent, created_time: minute(child.at), last_edited_time: minute(child.changedAt), created_by: bareUser(child.by), last_edited_by: bareUser(child.changedBy), in_trash: child.trashed }
        return { ...common({ title: database!.title }), created_time: minute(database!.at), last_edited_time: minute(database!.at), created_by: bareUser(database!.by), last_edited_by: bareUser(database!.by), in_trash: database!.trashed }
      }
      case 'media': {
        const caption = this.richSent(one.rich)
        if (one.data.kind === 'bookmark' || one.data.kind === 'embed') return common({ caption, url: one.data.source })
        if (one.data.id === undefined) return common({ caption, type: 'external', external: { url: one.data.source } })
        return common({ caption, type: 'file', file: { url: this.at.fileAddress(one.data.id), expiry_time: new Date(this.at.now() + HOUR).toISOString() }, name: one.data.name ?? this.at.files.find(({ id }) => id === one.data.id)!.name })
      }
      case 'todo': return common({ ...words, checked: one.data.checked === 'true' })
      case 'code': return common({ caption: [], rich_text: words.rich_text, language: one.data.language ?? 'plain text' })
      case 'heading': return common({ ...words, is_toggleable: one.children.length > 0 })
      case 'callout': return common({ ...words, icon: one.data.icon === undefined ? null : { type: 'emoji', emoji: one.data.icon } })
      case 'equation': return common({ expression: plainOf(one.rich) })
      case 'table': return common({ table_width: one.rows![0]!.length, has_column_header: one.data['header-row'] === 'true', has_row_header: one.data['header-column'] === 'true' })
      case 'divider':
      case 'columns':
      case 'column':
      case 'unknown': return common({})
      case 'contents': return common({ color: one.data.color ?? 'default' })
      case 'synced': return common({ synced_from: null })
      default: return common(words)
    }
  }
  private person(key: string): Shape {
    const { name, email } = personOf(key)
    return { ...bareUser(key), type: 'person', name, avatar_url: null, person: { email } }
  }
  private bot(key = this.who.key): Shape {
    return { object: 'user', id: botId(key), name: key === CONNECTION ? 'Nexgile Agents' : `Token of ${personOf(key).name}`, avatar_url: null, type: 'bot', bot: { owner: key === CONNECTION ? { type: 'workspace', workspace: true } : { type: 'user', user: this.person(key) }, workspace_id: WORKSPACE, workspace_name: 'Acme', workspace_limits: { max_file_upload_size_in_bytes: 5_368_709_120 } } }
  }
  private commentAt(id: string): Comment {
    const found = UUID.test(id) ? this.at.comments.find((one) => one.id === dashed(id)) : undefined
    if (!found || !this.at.mayPage(this.at.page(found.page)!, this.who.key)) throw noSuch('comment', dashed(id))
    return found
  }
  private commentSent(one: Comment): Shape {
    const isPerson = PEOPLE.some(({ key }) => key === one.by)
    return {
      object: 'comment', id: one.id, parent: one.block === null ? { type: 'page_id', page_id: one.page } : { type: 'block_id', block_id: one.block }, discussion_id: one.discussion, created_time: minute(one.at), last_edited_time: minute(one.at), created_by: bareUser(one.by), rich_text: this.richSent(one.rich),
      display_name: isPerson ? { type: 'user', resolved_name: personOf(one.by).name } : { type: 'integration', resolved_name: 'Nexgile Agents' }, original_content_deleted: false, has_pending_attachments: false, ...(one.files.length > 0 && { attachments: one.files.map((id) => ({ category: 'image', file: { url: this.at.fileAddress(id), expiry_time: new Date(this.at.now() + HOUR).toISOString() } })) }),
    }
  }
  private uploadAt(id: string): Stored {
    const found = UUID.test(id) ? this.at.files.find((one) => one.id === dashed(id) && one.by === this.by) : undefined
    if (!found) throw noSuch('file upload', dashed(id))
    return found
  }
  private uploadSent(one: Stored): Shape {
    return { object: 'file_upload', id: one.id, created_time: minute(one.at), last_edited_time: minute(one.at), created_by: { id: bareUser(this.by).id, type: this.who.kind === 'personal' ? 'person' : 'bot' }, expiry_time: one.isUsed ? null : new Date(one.at + HOUR).toISOString(), in_trash: false, status: one.state, filename: one.name || null, content_type: one.type || null, content_length: one.state === 'uploaded' ? one.bytes.byteLength : null, ...(one.state === 'pending' && { upload_url: `https://${API}/v1/file_uploads/${one.id}/send` }), request_id: this.request }
  }
}

export function createNotion(around: Around): AppService {
  const { limits, now } = around
  let world: World | null = null
  let grants = new Grants(now)
  const here = () => (world ??= new World(() => now().getTime(), around))
  const says = (status: number, code: string, message: string, more: Shape = {}, headers?: Record<string, string>): Answer => ({ status, ...(headers && { headers }), body: { object: 'error', status, code, message, ...more, request_id: uuidOf(`notion/request/${around.next()}`) } })
  const tooMany = (seconds: number, reason = 'public_api_request_rate_limit'): Answer => says(429, 'rate_limited', 'You have been rate limited. Please try again later.', { additional_data: { rate_limit_reason: reason, retry_after: seconds } }, { 'retry-after': String(seconds) })
  const personal = (person: string) => `ntn_${deskToken('notion', person)}`

  /** "Authorization: Bearer ntn_…": a personal token, the one of the connection, or one of its sign-in. */
  function signedIn(call: AppCall): Asking | Answer {
    const given = bearerOf(call.headers.authorization)
    const owner = PEOPLE.find(({ key, outside }) => !outside && given === personal(key))
    if (owner) return { key: owner.key, kind: 'personal' }
    if (given === personal(CONNECTION)) return { key: CONNECTION, kind: 'connection' }
    const found = grants.look(given)
    return typeof found === 'string' ? says(401, 'unauthorized', 'API token is invalid.') : { key: found.grant.person!.key, kind: 'sign_in' }
  }

  async function api(call: AppCall): Promise<Answer> {
    if (call.path === '/v1/oauth/authorize' && (call.method === 'GET' || call.method === 'POST')) return authorize(call)
    if (call.path === '/v1/oauth/token' && call.method === 'POST') return token(call)
    const who = signedIn(call)
    if ('status' in who) return who
    const version = call.headers['notion-version']
    if (version === undefined) return says(400, 'missing_version', 'Notion-Version header failed validation: Notion-Version header should be defined, instead was `undefined`.')
    if (version !== VERSION) return says(400, 'validation_error', `Notion-Version header failed validation: this made-up copy plays \`"${VERSION}"\`, instead was \`"${version}"\`.`)
    const wait = limits.take(`notion/${who.kind}/${who.key}`, PER_MINUTE, PER_MINUTE / 60)
    if (wait !== null) return tooMany(wait)
    if (/^\/v1\/data_sources\/[^/]+\/query$/.test(call.path)) { const late = limits.take(`notion/query/${who.kind}/${who.key}`, QUERIES * 3, QUERIES); if (late !== null) return tooMany(late, 'public_api_endpoint_rate_limit') }
    const asked = new Asked(here(), who, call)
    const found = asked.routes.flatMap(([method, pattern, run]) => { const at = method === call.method ? partsOf(call.path, pattern) : null; return at ? [{ at, run, names: Object.keys(at).length }] : [] }).toSorted((a, b) => a.names - b.names)[0]
    if (!found) return says(400, 'invalid_request_url', 'Invalid request URL')
    try {
      return await found.run(found.at)
    } catch (error) {
      if (error instanceof No) return says(error.status, error.code, error.message, error.more)
      throw error
    }
  }

  /** "https://api.notion.com/v1/oauth/authorize?owner=user&client_id=…&redirect_uri=…&response_type=code": somebody chooses the pages, and there are no rights to name. */
  function authorize(call: AppCall): Answer {
    const { query } = call
    const redirectUri = query.get('redirect_uri') ?? ''
    if (query.get('client_id') !== DEV_NOTION.clientId) return html(400, 'Unknown connection', '<h1>Unknown connection</h1><p>The client_id is not one of this Notion.</p>')
    if (!isLoopback(redirectUri)) return html(400, 'Unknown address', '<h1>Unknown address</h1><p>The redirect_uri is not one that was entered for the connection.</p>')
    if (query.get('response_type') !== 'code' || query.get('owner') !== 'user') return backTo(redirectUri, { error: 'invalid_request', state: query.get('state') })
    const as = agreedAs(call)
    if (as === null) return agreePage(call, 'Notion: choose the pages', 'Nexgile Agents', ['read, write and comment on the pages that you choose'])
    if (as === 'denied') return backTo(redirectUri, { error: 'access_denied', state: query.get('state') })
    return backTo(redirectUri, { code: grants.code('made-up-notion-code-', grants.grant({ clientId: DEV_NOTION.clientId, person: as, scopes: [], audience: 'notion' }), { redirectUri, challenge: query.get('code_challenge'), seconds: 600 }), state: query.get('state') })
  }
  /** Its documents know a body of JSON alone here, with the program in "Authorization: Basic". */
  function token(call: AppCall): Answer {
    const says_ = (status: number, error: string, description: string): Answer => ({ status, headers: { 'cache-control': 'no-store' }, body: { error, error_description: description, request_id: uuidOf(`notion/request/${around.next()}`) } })
    const given = /^Basic (.+)$/.exec(call.headers.authorization ?? '')?.[1]
    if (given === undefined || Buffer.from(given, 'base64').toString() !== `${DEV_NOTION.clientId}:${DEV_NOTION.clientSecret}`) return says_(401, 'invalid_client', 'Client authentication failed.')
    const sent = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (!isRecord(sent)) return says(400, 'invalid_json', 'Error parsing JSON body.')
    const field = (name: string) => (typeof sent[name] === 'string' ? sent[name] : '')
    const other = Object.keys(sent).find((name) => !['grant_type', 'code', 'redirect_uri', 'refresh_token', 'external_account'].includes(name))
    if (other !== undefined) return says(400, 'validation_error', `body failed validation: body.${other} should be not present.`)
    if (field('grant_type') === 'refresh_token') {
      const old = grants.refresh.get(field('refresh_token'))
      if (!old || old.replaced || old.ended || old.grant.ended) return says_(400, 'invalid_grant', 'Invalid refresh token.')
      // "each renewal gives a new refresh token", and the ones before it end
      old.replaced = true
      for (const one of grants.access.values()) if (one.grant === old.grant) one.ended = true
      return issued(old.grant)
    }
    if (field('grant_type') !== 'authorization_code') return says_(400, 'unsupported_grant_type', 'This grant type is not known here.')
    const found = grants.redeem(field('code'), { clientId: DEV_NOTION.clientId, redirectUri: field('redirect_uri') })
    if (typeof found === 'string') return says_(400, 'invalid_grant', `Invalid code: ${found}.`)
    return issued(found)
  }
  function issued(grant: Parameters<Grants['issue']>[1]): Answer {
    const { key, name, email } = grant.person!
    // no word about an end: a program finds out when a token is refused
    return {
      status: 200, headers: { 'cache-control': 'no-store' },
      body: { access_token: grants.issue(null, grant, 365 * 86_400), token_type: 'bearer', refresh_token: grants.issueRefresh('nrt_made-up-', grant), bot_id: botId(key), workspace_icon: null, workspace_name: 'Acme', workspace_id: WORKSPACE, owner: { type: 'user', user: { object: 'user', id: userId(key), type: 'person', name, avatar_url: null, person: { email } } }, duplicated_template_id: null, request_id: uuidOf(`notion/request/${around.next()}`) },
    }
  }

  function file(call: AppCall): Answer {
    const xml = (status: number, code: string): Answer => ({ status, headers: { 'content-type': 'application/xml' }, body: `<Error><Code>${code}</Code></Error>` })
    // "Only one auth mechanism allowed", as the store says it
    if (call.headers.authorization !== undefined) return xml(400, 'InvalidArgument')
    const [, id, name] = /^\/secure\.notion-static\.com\/([0-9a-f-]{36})\/([^/]+)$/.exec(call.path) ?? []
    const found = here().files.find((one) => one.id === id && encodeURIComponent(one.name) === name)
    const made = Number(call.query.get('X-Amz-Date'))
    if (!found || !call.query.has('X-Amz-Signature')) return xml(403, 'AccessDenied')
    if (now().getTime() - made > HOUR) return xml(403, 'AccessDenied')
    return call.method === 'GET' ? { status: 200, headers: { 'content-type': found.type || 'application/octet-stream' }, body: found.bytes } : xml(405, 'MethodNotAllowed')
  }

  // ── What a test can do in it ────

  const pageIn = (input: Input, field = 'page'): Page => {
    const asked = textIn(input, field)
    const found = here().pages.find((one) => one.id === asked || plainOf(one.title) === asked)
    if (!found) throw new BadCommand(`${field} is the number or the title of one that is there`)
    return found
  }
  const sourceIn = (input: Input): Source | undefined => {
    const asked = maybeText(input, 'database')
    if (asked === undefined) return undefined
    const found = here().sources.find((one) => one.id === asked || one.title === asked)
    if (!found) throw new BadCommand(`database is one of ${here().sources.map(({ title }) => title).join(', ')}`)
    return found
  }
  /** "connection": the program itself, as whoever has its token. */
  const who = (input: Input) => (input.person === CONNECTION ? CONNECTION : personOf(input.person ?? 'mia').key)
  /** `{ "Status": "Done", "Effort": 3 }`, by the names of the fields. */
  const valuesIn = (input: Input, source: Source): Map<string, unknown> => {
    if (input.values === undefined) return new Map()
    if (!isRecord(input.values)) throw new BadCommand('values is an object by the names of the fields')
    return new Map(Object.entries(input.values).map(([name, value]): [string, unknown] => {
      const prop = source.props.find((one) => one.name === name)
      if (!prop) throw new BadCommand(`${name} is no field of ${source.title}`)
      const option = (one: unknown) => { const found = prop.options.find((each) => each.name === one); if (!found) throw new BadCommand(`${name} is one of ${prop.options.map((each) => each.name).join(', ')}`); return found.id }
      if (value === null) return [prop.id, null]
      switch (prop.type) {
        case 'select':
        case 'status': return [prop.id, option(value)]
        case 'multi_select': return [prop.id, (value as unknown[]).map(option)]
        case 'rich_text': return [prop.id, text(String(value))]
        case 'date': return [prop.id, { start: String(value), end: null, time_zone: null }]
        case 'people': return [prop.id, (value as unknown[]).map((one) => userId(personOf(one).key))]
        case 'relation': return [prop.id, (value as unknown[]).map((one) => pageIn({ page: one }).id)]
        default: return [prop.id, value]
      }
    }))
  }
  const written = (markdown: string): Block[] => {
    let blocks: Block[]
    try { blocks = readMarkdown(markdown).blocks } catch (error) { throw new BadCommand(error instanceof Error ? error.message : String(error)) }
    if (JSON.stringify(blocks).includes('"type":"child"')) throw new BadCommand('a page or a database below another one is made with "below"')
    return blocks
  }
  const DOCS = 'https://developers.notion.com'

  return {
    name: 'notion',
    label: 'Notion',
    hosts: [API, FILES, APP],
    // the store of files has other customers too
    takes: (call) => call.host !== FILES || call.path.startsWith('/secure.notion-static.com/'),
    handle(call) {
      if (call.host === FILES) return file(call)
      return call.host === API ? api(call) : html(404, 'Nothing here', '<h1>Nothing here</h1>')
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return tooMany(retryAfter)
      if (kind === 'token_ended') {
        grants.end(bearerOf(call.headers.authorization))
        return says(401, 'unauthorized', 'API token is invalid.')
      }
      return says(500, 'internal_server_error', 'Unexpected error occurred.')
    },
    state: () => ({ ...here().state(), sign_ins: [...grants.access.values()].map(({ grant, ended }) => ({ person: grant.person!.email, ended: ended || grant.ended })) }),
    signIns: () => ({ client_id: DEV_NOTION.clientId, client_secret: DEV_NOTION.clientSecret, redirect_uri: 'any address of this machine', connection_token: personal(CONNECTION), personal_tokens: Object.fromEntries(PEOPLE.filter(({ outside }) => !outside).map(({ key }) => [key, personal(key)])) }),
    guide: {
      follows: [`${DOCS}/reference/authentication`, `${DOCS}/guides/get-started/authorization`, `${DOCS}/reference/versioning`, `${DOCS}/reference/post-search`, `${DOCS}/reference/query-a-data-source`, `${DOCS}/reference/filter-data-source-entries`, `${DOCS}/reference/page-property-values`, `${DOCS}/reference/post-page`, `${DOCS}/reference/patch-page`, `${DOCS}/reference/move-page`, `${DOCS}/reference/create-database`, `${DOCS}/reference/update-database`, `${DOCS}/reference/property-object`, `${DOCS}/reference/update-data-source-properties`, `${DOCS}/reference/list-data-source-templates`, `${DOCS}/guides/data-apis/creating-pages-from-templates`, `${DOCS}/reference/block`, `${DOCS}/reference/patch-block-children`, `${DOCS}/reference/update-a-block`, `${DOCS}/reference/delete-a-block`, `${DOCS}/reference/get-users`, `${DOCS}/reference/retrieve-page-markdown`, `${DOCS}/reference/update-page-markdown`, `${DOCS}/guides/data-apis/notion-flavored-markdown`, `${DOCS}/reference/create-a-comment`, `${DOCS}/guides/data-apis/uploading-small-files`, `${DOCS}/reference/webhooks`, `${DOCS}/reference/webhooks-events-delivery`, `${DOCS}/reference/request-limits`, `${DOCS}/reference/status-codes`],
      read: '2026-12-31',
      notPlayed: ['Versions of the API before 2026-12-01', 'Databases of a type that Notion knows, and more than one table in a new database', 'Views, agents, teamspaces and guests', 'Adding columns, synced blocks and tables of contents as blocks, and deleting a row of a table', 'The commands update_content and anchors of a text', 'Files over 20 MB and files from an address', 'Editing a comment, and comments that are done', 'Buttons, verifications and the values of places', 'Formulas but for numbers, texts, if and format, and some functions of a rollup', 'Which values Notion keeps when a field changes its kind: its documents say that some cannot be read, and here most are lost', 'That events about one page are put together for a minute', 'An answer 503 after a change was saved'],
      refusals: [
        { what: 'No token, or a wrong one', answer: '401 unauthorized', document: `${DOCS}/reference/status-codes` },
        { what: 'No "Notion-Version", or another one', answer: '400 missing_version and 400 validation_error', document: `${DOCS}/reference/versioning` },
        { what: 'A page, a database or a comment that is not there, or that the sign-in may not see', answer: '404 object_not_found', document: `${DOCS}/reference/status-codes` },
        { what: 'A change by somebody who may only read', answer: '403 restricted_resource', document: `${DOCS}/reference/capabilities` },
        { what: 'The list of people with a personal token', answer: '403 restricted_resource', document: `${DOCS}/reference/get-users` },
        { what: 'A body that is no JSON, and a field that is not known', answer: '400 invalid_json and 400 validation_error', document: `${DOCS}/reference/status-codes` },
        { what: 'A field that the database does not have, a value of another kind, and a state that is not there', answer: '400 validation_error', document: `${DOCS}/reference/page-property-values` },
        { what: 'A text of more than 2,000 characters in one piece of a field or a comment', answer: '400 validation_error', document: `${DOCS}/reference/request-limits` },
        { what: 'A filter with two conditions, or one that the kind of the field does not have', answer: '400 validation_error', document: `${DOCS}/reference/filter-data-source-entries` },
        { what: 'Markdown that cannot be read, such as an image inside a line of text', answer: '400 validation_error "Markdown errors blocked parsing"', document: `${DOCS}/guides/data-apis/migrate-to-notion-flavored-markdown` },
        { what: 'A new text without the pages below, unless "allow_deleting_content" is there', answer: '400 validation_error', document: `${DOCS}/reference/update-page-markdown` },
        { what: 'A new text for a page that is kept in another place', answer: '400 validation_error', document: `${DOCS}/reference/update-page-markdown` },
        { what: 'A change of a page in the trash, but for taking it out', answer: '400 validation_error', document: `${DOCS}/reference/trash-page` },
        { what: 'A page that is moved below itself', answer: '400 validation_error', document: `${DOCS}/reference/move-page` },
        { what: 'Deleting a comment of somebody else', answer: '404 object_not_found', document: `${DOCS}/reference/delete-a-comment` },
        { what: 'A comment with "rich_text" and "markdown", or for a page and a discussion', answer: '400 validation_error', document: `${DOCS}/reference/create-a-comment` },
        { what: 'A new database without a title among its fields, and one below a page in the trash', answer: '400 validation_error', document: `${DOCS}/reference/create-database` },
        { what: 'A field of a database with a name that is there already, with the settings of two kinds, or with a relation or a field that is not there', answer: '400 validation_error', document: `${DOCS}/reference/update-data-source-properties` },
        { what: 'Another kind for the title, for a place, or a title that is deleted', answer: '400 validation_error', document: `${DOCS}/reference/update-data-source-properties` },
        { what: 'More than 1,000 choices, and a choice with a comma', answer: '400 validation_error', document: `${DOCS}/reference/property-object` },
        { what: 'A formula that cannot be read, or with a field that is not there', answer: '400 validation_error', document: `${DOCS}/reference/property-object` },
        { what: 'A text beside a template, a template that is not there, and the default one of a database without one', answer: '400 validation_error', document: `${DOCS}/guides/data-apis/creating-pages-from-templates` },
        { what: 'More than 100 blocks at once, lists that lie more than two levels deep, and a language that is not known', answer: '400 validation_error', document: `${DOCS}/reference/patch-block-children` },
        { what: 'A block as one of another type', answer: '400 validation_error', document: `${DOCS}/reference/update-a-block` },
        { what: 'A change of a block in the trash, but for taking it out', answer: '404 object_not_found', document: `${DOCS}/reference/update-a-block` },
        { what: 'A file that was not sent yet, or that was made more than an hour ago', answer: '400 validation_error', document: `${DOCS}/guides/data-apis/uploading-small-files` },
        { what: 'A sign-in of an unknown program, a code that was used before, and a token request that is no JSON', answer: 'a page that says so, 400 invalid_grant and 400 invalid_json', document: `${DOCS}/reference/create-a-token` },
        { what: 'A link to a file after an hour, or with a sign-in beside it', answer: '403 and 400', document: `${DOCS}/reference/file-object` },
        { what: 'More than 180 calls in a minute, or more than three questions to a database in a second', answer: '429 rate_limited with Retry-After', document: `${DOCS}/reference/request-limits` },
      ],
    },
    commands: {
      page: {
        takes: '{ "title": "…", "person"?: "mia", "database"?: "Tasks", "below"?: "Handbook", "text"?: "Markdown", "values"?: { "Status": "Done", "Effort": 3 } } makes a page as a person or as "connection", a row when it names a database',
        run(input) {
          onlyFields(input, 'title', 'person', 'database', 'below', 'text', 'values')
          const source = sourceIn(input)
          return { page: here().add({ title: text(textIn(input, 'title')), parent: source ? { source: source.id } : { page: pageIn({ page: input.below ?? 'Handbook' }).id }, blocks: written(maybeText(input, 'text') ?? ''), values: source ? valuesIn(input, source) : new Map() }, who(input)).id }
        },
      },
      template: {
        takes: '{ "title": "…", "database": "Tasks", "text"?: "Markdown", "values"?: { "Status": "Done" }, "is_default"?: true } makes a template for new rows of a database, as people do in Notion',
        run(input) {
          onlyFields(input, 'title', 'database', 'text', 'values', 'is_default')
          const source = sourceIn(input)
          if (!source) throw new BadCommand('a template needs a database')
          const { id } = here().add({ title: text(textIn(input, 'title')), parent: { source: source.id }, blocks: written(maybeText(input, 'text') ?? ''), values: valuesIn(input, source), isTemplate: true }, 'olivia', undefined, false)
          if (input.is_default === true) for (const one of source.templates) one.isDefault = false
          source.templates.push({ page: id, isDefault: input.is_default === true })
          return { template: id }
        },
      },
      slow: {
        takes: '{ "looks": 1 } says how many looks at a page from a template find it still blank, before Notion has filled it',
        run(input) {
          onlyFields(input, 'looks')
          if (typeof input.looks !== 'number' || !Number.isInteger(input.looks) || input.looks < 0) throw new BadCommand('looks is a whole number, 0 or more')
          here().looks = input.looks
          return { looks: here().looks }
        },
      },
      change: {
        takes: '{ "page": "its number or title", "person"?: "mia", "title"?, "text"?: "Markdown", "values"?: { "Status": "Done" } } changes a page as a person',
        run(input) {
          onlyFields(input, 'page', 'person', 'title', 'text', 'values')
          const page = pageIn(input)
          const [title, markdown] = [maybeText(input, 'title'), maybeText(input, 'text')]
          if (title !== undefined) page.title = text(title)
          if (markdown !== undefined) page.blocks = [...written(markdown), ...page.blocks.filter(({ type }) => type === 'child')]
          if (input.values !== undefined) { if (page.parent === null || !('source' in page.parent)) throw new BadCommand('only a row has values'); for (const [id, value] of valuesIn(input, here().source(page.parent.source)!)) if (value === null) page.values.delete(id); else page.values.set(id, value) }
          here().changed(page, who(input), markdown === undefined ? 'page.properties_updated' : 'page.content_updated')
        },
      },
      comment: {
        takes: '{ "page": "its number or title", "text": "Markdown in one line", "person"?: "mia", "answerTo"?: "the number of a comment" } comments on a page as a person',
        run(input) {
          onlyFields(input, 'page', 'text', 'person', 'answerTo')
          const first = input.answerTo === undefined ? undefined : here().comments.find(({ id }) => id === input.answerTo)
          return { comment: here().say(pageIn(input), readInline(textIn(input, 'text')), who(input), first && { discussion: first.discussion, block: first.block }).id }
        },
      },
      trash: { takes: '{ "page": "its number or title", "out"?: true } puts a page into the trash, or takes it out', run(input) { onlyFields(input, 'page', 'out'); const page = pageIn(input); page.trashed = input.out !== true; here().changed(page, 'mia', page.trashed ? 'page.deleted' : 'page.undeleted') } },
      webhook: {
        takes: '{ "request_url": "http://127.0.0.1:…", "types"?: ["page.created"] }: a subscription, whose verification_token goes to the address. With "secret" it is on at once, with this token. An empty address: there is none any more',
        run(input) {
          onlyFields(input, 'request_url', 'types', 'secret')
          if (input.request_url === '') return void (here().hooks = [])
          const secret = maybeText(input, 'secret')
          const hook: Hook = { id: uuidOf(`notion/hook/${here().next(3)}`), url: appAddress(input.request_url, 'request_url'), secret: secret ?? `secret_${createHmac('sha256', 'the secrets of Notion').update(here().next(3)).digest('base64url')}`, types: input.types === undefined ? null : listIn(input, 'types').map(String), isOn: secret !== undefined }
          here().hooks.push(hook)
          if (!hook.isOn) here().greet(hook)
          return { webhook: hook.id }
        },
      },
      verify: {
        takes: '{ "token": "secret_…" }: somebody types the verification_token into Notion, and the subscription with it is on',
        run(input) {
          onlyFields(input, 'token')
          const found = here().hooks.find(({ secret }) => secret === input.token)
          if (!found) throw new BadCommand('token is not the one that was sent')
          found.isOn = true
        },
      },
      revoke: {
        takes: '{ "person": "mia" }: the person takes the access of the connection away',
        run(input) {
          onlyFields(input, 'person')
          const person = personOf(input.person)
          for (const { grant } of grants.access.values()) if (grant.person === person) grant.ended = true
        },
      },
      expire_tokens: { takes: 'nothing: every token of a sign-in ends now. Personal tokens and the refresh tokens stay', run: () => ({ ended: grants.endAll() }) },
    },
    account(person) {
      const grant = grants.grant({ clientId: DEV_NOTION.clientId, person, scopes: [], audience: 'notion' })
      return { access_token: grants.issue(null, grant, 365 * 86_400), refresh_token: grants.issueRefresh('nrt_made-up-', grant), token_type: 'bearer' }
    },
    reset() {
      world = null
      grants = new Grants(now)
    },
  }
}

/** The token that a person has made on the page of their settings, and the one of a connection that sees what was shared with it. */
export const notionToken = (person: string): string => `ntn_${deskToken('notion', person)}`
