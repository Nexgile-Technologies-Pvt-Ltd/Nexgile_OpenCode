/**
 * The websites (KBS-6, #1999) and the places in document systems (KBS-8, #2001) that a knowledge base reads again by itself: which pages, how often,
 * and what became of each page the last time. Whoever changes the documents of the base sees them, reads them now and pauses them; its owner and an
 * administrator say which websites there are, and only an administrator chooses a place in a document system.
 * docs/agents/knowledge-bases.md and docs/agents/document-systems.md are the pages.
 */
import { aboutSystem, DEEPEST, LONGEST_SELECTOR, MOST_PAGES, MOST_PATTERNS, MOST_PLACES, MOST_STARTS, NO_BROWSER_WHYS, PAGE_GROUPS, type SourceView, type SystemName, WAYS_TO_READ, whyClosed, whyNoBrowser, whyNoNews, whyOfPage, whyOfReading } from '@nexgile/agent-runtime/knowledge-sources'
import type { ReadingRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Name, Search, Time } from '../http/fields.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { rolesOf } from '../runs/may-see.ts'
import { asked, at, BasePath, type Context, feature, limit, Maker, makersIn, ONE, timeZoneOf, VersionNumber, who } from './knowledge-bases.ts'

/** `name` null: a program with an access key, or nobody knows them here any more. */
const Somebody = z.object({ id: z.string(), name: z.string().nullable() })
const Counts = z.partialRecord(z.enum(PAGE_GROUPS), z.int())
const Reading = z.object({
  number: z.int(),
  /** `in_part`: the site has ended it in the middle. What was read is in the base, and nothing was taken out. `failed`: nothing of the site could be read, and everything is as before. `stopped`: a person has ended it. */
  state: z.enum(['open', 'done', 'in_part', 'failed', 'stopped']),
  /** `system`: by its schedule. */
  by: Maker,
  begunAt: Time,
  endedAt: Time.nullable(),
  /** While the site is left alone for a while: until then nobody asks it. */
  restsUntil: Time.nullable(),
  /** A word for programs: `no_answer`, `busy`, `connection`, `too_long`, `no_room`, `changed`, `paused`, and of a document system `refused` and `place_gone`. */
  why: z.string().nullable(),
  /** What the site has said, in a word or a number such as 500, or what is wrong with the connection to a document system, such as `credential_refused`. */
  aboutWhy: z.string().nullable(),
  message: z.string().nullable(),
  /** There were more pages than the source may take. */
  isCut: z.boolean(),
  /** How many pages came to what. Null: nothing was read, or it goes on. */
  pages: Counts.nullable(),
  /** Pages with what looks like an order to a model. */
  marked: z.int(),
  /** The change of the base with everything that is new. Null: nothing was. */
  change: z.int().nullable(),
  /** Why it began outside of its schedule: `notice`, the system has said that something was changed; `look`, somebody has asked it a short question and something was. Null: it was its time, or a person wanted it. */
  because: z.enum(['notice', 'look']).nullable(),
  /** So many notices came for it. One reading does for all of them. */
  heard: z.int(),
  /** So many documents have other readers since then, and so many groups other members. */
  rights: z.int(),
  groups: z.int(),
})
/** How a source hears of what is new in its system between two readings. */
const News = z.object({
  /** `arrive`: the system sends notices. `asked`: it was asked for them, and none has come yet. `looks`: it sends none, so it is asked a short question every few minutes. `off`: nobody asks between two readings. */
  state: z.enum(['arrive', 'asked', 'looks', 'off']),
  /** A word for programs: `off`, `paused`, `no_notices`, `no_address`, `not_reached`, `rights_missing`, `taken`, `refused`, `connection`, `no_answer`, `ended`, `lost`. Null: nothing is wrong, or nobody has asked the system yet. */
  why: z.string().nullable(),
  /** A word of the system, or what is wrong with the connection. */
  aboutWhy: z.string().nullable(),
  message: z.string().nullable(),
  /** What the system has to reach. Null: it sends no notices for this place. */
  address: z.string().nullable(),
  /** Since when notices arrive, or do not. */
  since: Time.nullable(),
  /** The last one. */
  noticeAt: Time.nullable(),
  /** When they are renewed by themselves. */
  renewsAt: Time.nullable(),
  /** Notices with the right proof, those without it, and those that came twice. Sources of one place share them. */
  taken: z.int(),
  refused: z.int(),
  repeated: z.int(),
  /** The last short question, and the next one. Null: none yet, or only when a notice comes. */
  lookedAt: Time.nullable(),
  lookAt: Time.nullable(),
  /** When it was seen last that other people may read something. */
  rightsAt: Time.nullable(),
})
/** One reading that has brought something. */
const CameIn = Reading.extend({
  /** One of the documents. Null: there is none, or the caller may not read it in its system. */
  title: z.string().nullable(),
  /** `put`: it is new or was changed. `remove`: it is gone. Null: only rights have changed. */
  what: z.enum(['put', 'remove']).nullable(),
  /** From the change there, or from the first notice, to the end of the reading. Null: nobody knows when it was changed. */
  foundAfterMs: z.int().nullable(),
})
const Website = z.object({
  /** With these pages the reading begins. Only their hosts are read. */
  start: z.array(z.string()),
  /** Only pages whose address fits one of these, such as `/guides/*`. Empty: all of them. */
  take: z.array(z.string()),
  /** And none of these. */
  leave: z.array(z.string()),
  /** So many clicks away from a first page, at the most. */
  depth: z.int(),
  /** So many pages, at the most. */
  most: z.int(),
  /** PDF, Office and text files behind links are read too. */
  files: z.boolean(),
  /** The connection of the area whose sign-in goes along, below its address only. Null: none does. */
  connection: z.string().nullable(),
  /** `plain`: as the site gives them. `browser`: each page is opened in a browser that runs its scripts. `auto`: plain first, and in a browser only when a page comes back empty. */
  read: z.enum(WAYS_TO_READ),
  /** An element that must be there before a browser reads the page, as a style sheet names it, such as `main article`. Null: when the text does not change any more. */
  waitsFor: z.string().nullable(),
  /** Elements that are no part of the text, such as `nav, .cookie`. Null: only what every website has, such as a menu. */
  leavesOut: z.string().nullable(),
  /** Hosts beside those of the first pages from which a page may take its scripts and its data in a browser, such as `cdn.example.com`. */
  places: z.array(z.string()),
})
/** How a page was read. */
const How = z.object({
  way: z.enum(['plain', 'browser']),
  /** From the first word to the site to its text. */
  ms: z.int(),
  /** Why it was opened in a browser, or would have been: `empty`, `few`, `awaited`, `route`, `always`. */
  why: z.string().optional(),
  /** So many words the page has without its scripts. */
  words: z.int().optional(),
  /** Hosts from which it wanted something, and which the source does not name. */
  refused: z.array(z.string()).optional(),
  /** False: it still changed when its time was over. */
  isWhole: z.boolean().optional(),
})
const System = z.object({
  /** The connection of the area with whose account it is read. */
  connection: z.string(),
  /** The `id` of the place, as `knowledge_bases.source_places` has given it. */
  place: z.string(),
  /** What it is: `library`, `folder`, `list`, `pages`, `drive`, `space`, `page` or `database`. */
  placeKind: z.string(),
  /** From the top, as people know it: the site, the library and the folders. */
  names: z.array(z.string()),
  url: z.string().nullable(),
  /** `there`: each document has the readers that it has in its system. `base`: whoever may search in the knowledge base may read all of them. */
  rights: z.enum(['there', 'base']),
})
const Source = z.object({
  id: Id,
  /** `website`, `sharepoint`, `google_drive`, `confluence`, `confluence_data_center` or `notion`. */
  kind: z.string(),
  title: z.string(),
  /** Null: it reads a document system. */
  website: Website.nullable(),
  /** Null: it reads a website. */
  system: System.nullable(),
  /** Five fields of a schedule, in the time zone of the area. Null: only when somebody asks for it. */
  repeats: z.string().nullable(),
  /** What is new is asked for between two readings too, with the notices of the system or with a short question every few minutes. Null: it reads a website, and none says what is new. */
  atOnce: z.boolean().nullable(),
  /** Null: it reads a website. */
  news: News.nullable(),
  /** Null: it is paused, or does not repeat. */
  nextAt: Time.nullable(),
  pausedAt: Time.nullable(),
  pausedBy: Somebody.nullable(),
  /** So many readings in a row that came to no good end. */
  failures: z.int(),
  /** Documents of the newest version that it has brought. */
  documents: z.int(),
  /** Of those, the ones that nobody may read for now, because the system does not say who may, with a word for programs and a sentence. */
  closed: z.array(z.object({ why: z.string(), message: z.string(), count: z.int() })),
  /** The last one that has ended. */
  last: Reading.nullable(),
  /** The one that goes on, with how many pages it has asked for and how many it knows by now. */
  open: Reading.extend({ asked: z.int(), known: z.int() }).nullable(),
  madeBy: Maker,
  madeAt: Time,
  /** Of its settings. */
  changedAt: Time,
  /** Send it along with `knowledge_bases.set_source`: when somebody else was faster, nothing is changed. */
  seen: z.string(),
  may: z.object({ /** Read it now, and pause it. */ change: z.boolean(), /** Change it and delete it. */ set: z.boolean() }),
})
const ReportedPage = z.object({
  address: z.string(),
  title: z.string().nullable(),
  group: z.enum(PAGE_GROUPS),
  /** A word for programs. */
  why: z.string().nullable(),
  message: z.string().nullable(),
  /** The page that has the same text, or to which this one leads. */
  sameAs: z.string().nullable(),
  /** Where it leads outside of this site. */
  leadsTo: z.string().nullable(),
  /** What the site has answered, such as 404. */
  status: z.int().nullable(),
  /** The page on which its address was found. Null: it is a first page. */
  foundOn: z.string().nullable(),
  depth: z.int(),
  /** So many readings in a row that could not read it. */
  missed: z.int(),
  /** What looks like an order to a model: `speaks_to_model`, `unseen_text`, `invisible_characters`. */
  marks: z.array(z.string()),
  /** The change of the base in which its text came or went. */
  change: z.int().nullable(),
  leftOutBy: Somebody.nullable(),
  /** Null: nobody has asked for it, or it is of a document system, or it was read by a program of before. */
  how: How.nullable(),
  /** Of a document system: where a person opens it, and the names of its folders. */
  url: z.string().nullable(),
  folder: z.string().nullable(),
})

const given = {
  title: Name,
  repeats: z.string().max(100).nullable(),
  website: z.strictObject({
    start: z.array(z.string().max(2000)).max(MOST_STARTS),
    take: z.array(z.string().max(500)).max(MOST_PATTERNS),
    leave: z.array(z.string().max(500)).max(MOST_PATTERNS),
    depth: z.int().min(0).max(DEEPEST),
    most: z.int().min(1).max(MOST_PAGES),
    files: z.boolean(),
    connection: z.string().min(1).max(200).nullable(),
    read: z.enum(WAYS_TO_READ),
    waitsFor: z.string().max(LONGEST_SELECTOR).nullable(),
    leavesOut: z.string().max(LONGEST_SELECTOR).nullable(),
    places: z.array(z.string().max(300)).max(MOST_PLACES),
  }).partial(),
  system: z.strictObject({
    /** A connection of the area of the kind `document_system`. */
    connection: z.string().min(1).max(200),
    place: z.string().min(1).max(2000),
    /** Left out: as in the system. Notion does not say who may read a page, so there everybody who searches in the base reads all of them. */
    rights: z.enum(['there', 'base']),
  }).partial(),
  /** Of a document system: ask for what is new between two readings too, so that it is there within minutes. */
  atOnce: z.boolean(),
}
const NewSource = z.strictObject({
  /** Left out: the name of the first host, or of the place. */
  title: given.title.optional(),
  /** `0 2 * * *`, or null for only when somebody asks. No more often than once in an hour. Left out: every night at two, and every hour where the system says what has changed. */
  repeats: given.repeats.optional(),
  /** What is left out is as usual: every page of these hosts that is at most four clicks away, up to 2,000 of them, and no files. */
  website: given.website.required({ start: true }).optional(),
  /** A place in a document system in the place of a website. */
  system: given.system.required({ connection: true, place: true }).optional(),
  /** Left out: true for a document system. No website says what is new, so with one it is refused. */
  atOnce: given.atOnce.optional(),
}).refine(({ website, system }) => (website === undefined) !== (system === undefined), 'has either a "website" or a "system"')
  .refine(({ system, atOnce }) => atOnce === undefined || system !== undefined, 'has "atOnce" only with a "system": no website says what is new')
const ChangedSource = z.strictObject({ ...given, seen: z.string().max(100) }).partial().refine(({ seen: _, ...all }) => Object.values(all).some((value) => value !== undefined), 'says nothing that shall change')

const SourcePath = BasePath.extend({ source: Id })
const SOURCES = `${ONE}/sources`
const SOURCE = `${SOURCES}/:source`
const ofSource = (ctx: Context & { params: { source: string } }) => [...at(ctx), ctx.params.source] as const
/** What is left out stays as it is. */
const said = <T extends object>(all: T): { [K in keyof T]?: Exclude<T[K], undefined> } => Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as never

type MakerOf = Awaited<ReturnType<typeof makersIn>>
const readingOf = ({ askedBy, counts, kind, source: _source, fromNew: _new, startedAt: _started, rests: _rests, ...reading }: ReadingRow, maker: MakerOf): z.input<typeof Reading> => {
  const { marked = 0, ...pages } = counts ?? {}
  return { ...reading, by: maker(askedBy), message: whyOfReading({ kind, ...reading }), pages: counts && pages, marked }
}
const person = (id: string | null) => (id === null ? null : ({ kind: 'person', id } as const))
const somebody = (id: string | null, maker: MakerOf): z.input<typeof Somebody> | null => id === null ? null : { id, name: maker({ kind: 'person', id }).name }

const newsOf = (kind: string, news: SourceView['news']): z.input<typeof News> | null => news && { ...news, message: whyNoNews(aboutSystem(kind as SystemName).title, news.why, news.aboutWhy) }

async function viewsOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly SourceView[]): Promise<Array<z.input<typeof Source>>> {
  const maker = await makersIn(runtime, area, all.flatMap(({ madeBy, pausedBy, last, open }) => [madeBy, person(pausedBy), last?.askedBy ?? null, open?.askedBy ?? null]))
  return all.map(({ base: _base, timeZone: _zone, asked: isAsked, known, last, open, madeBy, pausedBy, website, closed, news, ...source }) => ({
    ...source, atOnce: news && source.atOnce, news: newsOf(source.kind, news), website: website && { ...website, start: [...website.start], take: [...website.take], leave: [...website.leave], places: [...website.places] },
    closed: Object.entries(closed).map(([why, count]) => ({ why, message: whyClosed(why), count })),
    madeBy: maker(madeBy), pausedBy: somebody(pausedBy, maker), last: last && readingOf(last, maker), open: open && { ...readingOf(open, maker), asked: isAsked, known },
  }))
}
const viewOf = async (ctx: Pick<Context, 'runtime' | 'area'>, source: Promise<SourceView>) => (await viewsOf(ctx, [await asked(source)]))[0]!

export const knowledgeSourceRoutes = [
  route({
    id: 'knowledge_bases.sources',
    method: 'GET',
    path: SOURCES,
    who,
    feature,
    summary: 'The websites and the places in document systems that a knowledge base reads again by itself: what is read, how often, when it was read the last time and what was new. For whoever changes its documents.',
    params: BasePath,
    answer: z.object({
      /** Of the area: the schedules and the times are in it. */
      timeZone: z.string(),
      sources: z.array(Source),
      /** The caller may add a website. */
      mayAdd: z.boolean(),
      /** The connections to document systems from which the caller may choose a place. Null: only an administrator who may set up the base does. */
      systems: z.array(z.object({ connection: z.string(), system: z.string(), title: z.string() })).nullable(),
      /** Why no page can be opened in a browser here, with a word for programs and a sentence. Null: it can. */
      noBrowser: z.object({ why: z.enum(NO_BROWSER_WHYS), message: z.string() }).nullable(),
    }),
    async handle(ctx) {
      const { may } = await asked(ctx.runtime.bases.get(...at(ctx)))
      const isChooser = may.set && rolesOf(ctx.caller, ctx.area).has('administrator')
      const missing = await ctx.runtime.sourcesOfBases.withoutBrowser(ctx.area)
      return { noBrowser: missing && { why: missing, message: whyNoBrowser(missing) }, timeZone: timeZoneOf(ctx.runtime, ctx.area), sources: await viewsOf(ctx, await asked(ctx.runtime.sourcesOfBases.list(...at(ctx)))), mayAdd: may.set, systems: isChooser ? ctx.runtime.documentSystems.connectionsOf(ctx.area) : null }
    },
  }),
  route({
    id: 'knowledge_bases.source_places',
    method: 'GET',
    path: `${ONE}/source-places`,
    who: { kind: 'roles', roles: ['administrator'], people: true },
    feature,
    summary: 'What an administrator can choose from in a document system: its sites, drives and spaces, and with `within` what is in one of them. The names are those that the account of the connection sees. Nothing of the texts is read.',
    params: BasePath,
    query: z.object({
      /** A connection of the area of the kind `document_system`. */
      connection: z.string().min(1).max(200),
      /** The `id` of a place. Left out: what there is at the top. */
      within: z.string().min(1).max(2000).optional(),
      /** `next` of the answer before. */
      page: z.string().min(1).max(4000).optional(),
      /** A part of the name, where the system finds places by it (`isSearched`). */
      search: Search.optional(),
    }),
    answer: z.object({
      system: z.string(),
      /** It says who may read each document. False: whoever searches in the knowledge base reads all of what a source takes. */
      hasRights: z.boolean(),
      /** It finds places by a part of their name. */
      isSearched: z.boolean(),
      places: z.array(z.object({
        id: z.string(),
        kind: z.string(),
        name: z.string(),
        url: z.string().nullable(),
        /** `none`: the connection names it, and its account may not read it. */
        access: z.enum(['read', 'none']),
        /** So many rows or pages are in it, where the system says so. */
        holds: z.object({ count: z.int(), more: z.boolean() }).optional(),
      })),
      next: z.string().nullable(),
      /** There may be others that the list cannot name. Search finds them. */
      more: z.boolean().optional(),
    }),
    errors: ['conflict', 'unavailable'],
    handle: ({ query: { connection, within, page, search }, ...ctx }) => asked(ctx.runtime.sourcesOfBases.places(...at(ctx), { connection, within: within ?? null, page: page ?? null, words: search, signal: ctx.request.signal })),
  }),
  route({
    id: 'knowledge_bases.add_source',
    method: 'POST',
    path: SOURCES,
    who,
    feature,
    summary: 'Adds a website, or a place in a document system, to a knowledge base. It is read at once in the background, and then as often as `repeats` says: each page is a document, and only pages that are new, changed or gone make a new version. For the owner of the base and an administrator; only an administrator lets it sign in with a connection, and chooses a place in a document system.',
    params: BasePath,
    body: NewSource,
    answer: Source,
    status: 201,
    errors: ['conflict', 'too_many', 'unavailable'],
    handle: ({ body: { title, repeats, atOnce, website, system }, ...ctx }) =>
      viewOf(ctx, system
        ? ctx.runtime.sourcesOfBases.addSystem(...at(ctx), { ...said({ title, repeats, atOnce }), ...said(system), connection: system.connection, place: system.place })
        : ctx.runtime.sourcesOfBases.add(...at(ctx), { ...said({ title, repeats }), ...said(website!), start: website!.start })),
  }),
  route({
    id: 'knowledge_bases.try_page',
    method: 'POST',
    path: `${ONE}/try-page`,
    who,
    feature,
    summary: 'Reads one page of a website as a source with these settings would, and shows what it takes, and what a browser saw when one was asked. Nothing of it comes into the knowledge base. The rules of a reading hold here too: robots.txt, the pace, the hosts and the sign-in. For the owner of the base and an administrator.',
    params: BasePath,
    body: z.strictObject({
      address: z.string().min(1).max(2000),
      /** What `website` leaves out is as in this source. */
      source: Id.optional(),
      website: given.website.optional(),
    }),
    answer: z.object({
      /** Where the text stands. The page may have led there. */
      address: z.string(),
      /** The addresses that led there, the first one first. */
      led: z.array(z.string()),
      /** Null: the site gave no page. */
      how: How.nullable(),
      /** A word for programs. Null: its text would be a document. */
      why: z.string().nullable(),
      message: z.string().nullable(),
      status: z.int().nullable(),
      leadsTo: z.string().nullable(),
      title: z.string().nullable(),
      /** In Markdown, as the document would have it. */
      text: z.string(),
      words: z.int(),
      /** There is more of the text than what is shown here. */
      isCut: z.boolean(),
      /** So many addresses it leads to. */
      links: z.int(),
      /** What looks like an order to a model: `speaks_to_model`, `unseen_text`, `invisible_characters`. */
      marks: z.array(z.string()),
      /** What the browser saw first, as a JPEG in base64. Null: no browser was asked. */
      picture: z.string().nullable(),
    }),
    errors: ['conflict', 'too_many', 'unavailable'],
    async handle({ body: { address, source, website }, ...ctx }) {
      const found = await asked(ctx.runtime.sourcesOfBases.tryPage(...at(ctx), { ...said(website ?? {}), address, source: source ?? null }, ctx.request.signal))
      return { ...found, message: whyOfPage(found.why, found.address) }
    },
  }),
  route({
    id: 'knowledge_bases.source',
    method: 'GET',
    path: SOURCE,
    who,
    feature,
    summary: 'One source of a knowledge base, with its last reading and the one that goes on.',
    params: SourcePath,
    answer: Source,
    handle: (ctx) => viewOf(ctx, ctx.runtime.sourcesOfBases.get(...ofSource(ctx))),
  }),
  route({
    id: 'knowledge_bases.set_source',
    method: 'PATCH',
    path: SOURCE,
    who,
    feature,
    summary: 'Changes the name of a source, how often it is read, or what it takes. With other pages or another place it is read once more at once, and pages that it does not take any more go with that reading. For the owner of the base and an administrator.',
    params: SourcePath,
    body: ChangedSource,
    answer: Source,
    errors: ['conflict', 'unavailable'],
    async handle({ body: { seen, title, repeats, atOnce, website, system }, ...ctx }) {
      if (website && system) throw new HttpError('bad_request', 'A source reads either a website or a place in a document system.')
      return viewOf(ctx, ctx.runtime.sourcesOfBases.set(...ofSource(ctx), { ...said({ title, repeats, atOnce }), ...said(website ?? {}), ...(system && { system: said(system) }) }, said({ seen })))
    },
  }),
  route({
    id: 'knowledge_bases.delete_source',
    method: 'DELETE',
    path: SOURCE,
    who,
    feature,
    summary: 'The knowledge base does not read this source any more. `documents`: `go` takes out everything that it has brought, in one change that can be undone like any other; `stay` keeps it as it is now, which cannot be with documents that have the rights of another system. For the owner of the base and an administrator.',
    params: SourcePath,
    query: z.object({ documents: z.enum(['go', 'stay']) }),
    answer: z.object({ /** The one that takes the documents out. Null: there were none, or they stay. */ change: z.int().nullable() }),
    errors: ['conflict'],
    handle: (ctx) => asked(ctx.runtime.sourcesOfBases.remove(...ofSource(ctx), ctx.query.documents)),
  }),
  route({
    id: 'knowledge_bases.read_source',
    method: 'POST',
    path: `${SOURCE}/read`,
    who,
    feature,
    summary: 'Reads the source now, in the background, also while it is paused. When it is being read already, nothing else begins. For whoever changes the documents of the base.',
    params: SourcePath,
    answer: Source,
    handle: (ctx) => viewOf(ctx, ctx.runtime.sourcesOfBases.read(...ofSource(ctx))),
  }),
  route({
    id: 'knowledge_bases.pause_source',
    method: 'POST',
    path: `${SOURCE}/pause`,
    who,
    feature,
    summary: 'The source is not read any more by itself until somebody lets it go on. A reading that goes on ends, and its documents stay as they are. For whoever changes the documents of the base.',
    params: SourcePath,
    answer: Source,
    handle: (ctx) => viewOf(ctx, ctx.runtime.sourcesOfBases.pause(...ofSource(ctx), true)),
  }),
  route({
    id: 'knowledge_bases.resume_source',
    method: 'POST',
    path: `${SOURCE}/resume`,
    who,
    feature,
    summary: 'The source is read by itself again, at the next time of its schedule.',
    params: SourcePath,
    answer: Source,
    handle: (ctx) => viewOf(ctx, ctx.runtime.sourcesOfBases.pause(...ofSource(ctx), false)),
  }),
  route({
    id: 'knowledge_bases.source_pages',
    method: 'GET',
    path: `${SOURCE}/pages`,
    who,
    feature,
    summary: 'What became of each page with the last reading: new, changed, the same, gone, closed by the site, not to be read, and why. `group` is one of `new`, `changed`, `same`, `double`, `moved`, `missing`, `gone`, `closed`, `broken`, `unreadable`, `left_out`, or several with a comma between them. For whoever changes the documents of the base.',
    params: SourcePath,
    query: z.object({
      /** One of them, or several with a comma between them: `new,changed,gone`. */
      group: z.string().max(200).transform((text) => text.split(',').map((one) => one.trim())).pipe(z.array(z.enum(PAGE_GROUPS))).optional(),
      /** A part of the address or of the title. */
      search: Search.transform((text) => text.normalize('NFC')).optional(),
      /** Only pages with what looks like an order to a model. */
      marked: z.enum(['true', 'false']).transform((text) => text === 'true').optional(),
      /** `next` of the page before. */
      after: z.string().min(1).max(2000).optional(),
      limit: limit(50, 200),
    }),
    answer: z.object({ /** Of the whole report. */ groups: Counts, marked: z.int(), /** So many fit, on this page and on all others. */ count: z.int(), pages: z.array(ReportedPage), next: z.string().nullable() }),
    async handle(ctx) {
      const { group, search, marked, after, limit: most } = ctx.query
      const { pages, ...found } = await asked(ctx.runtime.sourcesOfBases.report(...ofSource(ctx), { groups: group ?? null, words: search ?? null, isMarked: marked ?? false, after: after ?? null, limit: most }))
      const maker = await makersIn(ctx.runtime, ctx.area, pages.map(({ leftOutBy }) => person(leftOutBy)))
      return {
        ...found,
        pages: pages.map(({ group: of, why, leftOutBy, ...page }) => ({ ...page, group: of as (typeof PAGE_GROUPS)[number], why, message: whyOfPage(why, page.address), leftOutBy: somebody(leftOutBy, maker) })),
      }
    },
  }),
  route({
    id: 'knowledge_bases.take_page_again',
    method: 'POST',
    path: `${SOURCE}/take-again`,
    who,
    feature,
    summary: 'A page whose document somebody has taken out comes back: the source is read now, and from then on it is kept up to date like the others. For whoever changes the documents of the base.',
    params: SourcePath,
    body: z.strictObject({ address: z.string().min(1).max(2000) }),
    answer: null,
    handle: (ctx) => asked(ctx.runtime.sourcesOfBases.takeAgain(...ofSource(ctx), ctx.body.address)),
  }),
  route({
    id: 'knowledge_bases.source_readings',
    method: 'GET',
    path: `${SOURCE}/readings`,
    who,
    feature,
    summary: 'The last readings of a source, the newest first: who asked for each, how it ended, and how many pages were new, changed and gone.',
    params: SourcePath,
    query: z.object({ /** The number of the last one of the page before. */ after: VersionNumber.optional(), limit: limit(20, 100) }),
    answer: z.object({ readings: z.array(Reading) }),
    async handle(ctx) {
      const readings = await asked(ctx.runtime.sourcesOfBases.readings(...ofSource(ctx), { after: ctx.query.after ?? null, limit: ctx.query.limit }))
      const maker = await makersIn(ctx.runtime, ctx.area, readings.map(({ askedBy }) => askedBy))
      return { readings: readings.map((one) => readingOf(one, maker)) }
    },
  }),
  route({
    id: 'knowledge_bases.source_news',
    method: 'GET',
    path: `${SOURCE}/news`,
    who,
    feature,
    summary: 'What came in from a source: only the readings that have brought something, or after which other people may read a document, the newest first, with one of the documents and how long it took until it was found. For whoever changes the documents of the base.',
    params: SourcePath,
    query: z.object({ /** The number of the last one of the page before. */ after: VersionNumber.optional(), limit: limit(20, 100) }),
    answer: z.object({ news: z.array(CameIn) }),
    async handle(ctx) {
      const all = await asked(ctx.runtime.sourcesOfBases.cameIn(...ofSource(ctx), { after: ctx.query.after ?? null, limit: ctx.query.limit }))
      const maker = await makersIn(ctx.runtime, ctx.area, all.map(({ askedBy }) => askedBy))
      return { news: all.map(({ title, what, foundAfterMs, ...one }) => ({ ...readingOf(one, maker), title, what, foundAfterMs })) }
    },
  }),
  route({
    id: 'knowledge_bases.ask_for_notices',
    method: 'POST',
    path: `${SOURCE}/notices`,
    who,
    feature,
    summary: 'Asks the document system of a source for notices once more, in the background: after somebody has opened the address of this Runtime, or has given the account the right for it. For whoever changes the documents of the base.',
    params: SourcePath,
    answer: Source,
    handle: (ctx) => viewOf(ctx, ctx.runtime.sourcesOfBases.askAgain(...ofSource(ctx))),
  }),
]
