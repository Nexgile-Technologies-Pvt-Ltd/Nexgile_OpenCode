/**
 * The websites that a knowledge base reads again by itself (KBS-6, #1999): which pages, how often, and what became of each page the last time.
 * Whoever changes the documents of the base sees them, reads them now and pauses them; its owner and an administrator say which there are.
 * docs/agents/knowledge-bases.md is the page.
 */
import { DEEPEST, MOST_PAGES, MOST_PATTERNS, MOST_STARTS, PAGE_GROUPS, type SourceView, whyOfPage, whyOfReading } from '@nexgile/agent-runtime/knowledge-sources'
import type { ReadingRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { Id, Name, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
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
  /** A word for programs: `no_answer`, `busy`, `connection`, `too_long`, `no_room`, `changed`, `paused`. */
  why: z.string().nullable(),
  /** What the site has said, in a word or a number such as 500. */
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
})
const Source = z.object({
  id: Id,
  kind: z.string(),
  title: z.string(),
  website: Website,
  /** Five fields of a schedule, in the time zone of the area. Null: only when somebody asks for it. */
  repeats: z.string().nullable(),
  /** Null: it is paused, or does not repeat. */
  nextAt: Time.nullable(),
  pausedAt: Time.nullable(),
  pausedBy: Somebody.nullable(),
  /** So many readings in a row that came to no good end. */
  failures: z.int(),
  /** Documents of the newest version that it has brought. */
  documents: z.int(),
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
  }).partial(),
}
const NewSource = z.strictObject({
  /** Left out: the name of the first host. */
  title: given.title.optional(),
  /** `0 2 * * *`, or null for only when somebody asks. No more often than once in an hour. Left out: every night at two. */
  repeats: given.repeats.optional(),
  /** What is left out is as usual: every page of these hosts that is at most four clicks away, up to 2,000 of them, and no files. */
  website: given.website.required({ start: true }),
})
const ChangedSource = z.strictObject({ ...given, seen: z.string().max(100) }).partial().refine(({ seen: _, ...all }) => Object.values(all).some((value) => value !== undefined), 'says nothing that shall change')

const SourcePath = BasePath.extend({ source: Id })
const SOURCES = `${ONE}/sources`
const SOURCE = `${SOURCES}/:source`
const ofSource = (ctx: Context & { params: { source: string } }) => [...at(ctx), ctx.params.source] as const
/** What is left out stays as it is. */
const said = <T extends object>(all: T): { [K in keyof T]?: Exclude<T[K], undefined> } => Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as never

type MakerOf = Awaited<ReturnType<typeof makersIn>>
const readingOf = ({ askedBy, counts, source: _source, fromNew: _new, startedAt: _started, rests: _rests, ...reading }: ReadingRow, maker: MakerOf): z.input<typeof Reading> => {
  const { marked = 0, ...pages } = counts ?? {}
  return { ...reading, by: maker(askedBy), message: whyOfReading(reading), pages: counts && pages, marked }
}
const person = (id: string | null) => (id === null ? null : ({ kind: 'person', id } as const))
const somebody = (id: string | null, maker: MakerOf): z.input<typeof Somebody> | null => id === null ? null : { id, name: maker({ kind: 'person', id }).name }

async function viewsOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly SourceView[]): Promise<Array<z.input<typeof Source>>> {
  const maker = await makersIn(runtime, area, all.flatMap(({ madeBy, pausedBy, last, open }) => [madeBy, person(pausedBy), last?.askedBy ?? null, open?.askedBy ?? null]))
  return all.map(({ base: _base, timeZone: _zone, asked: isAsked, known, last, open, madeBy, pausedBy, ...source }) => ({
    ...source, website: { ...source.website, start: [...source.website.start], take: [...source.website.take], leave: [...source.website.leave] },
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
    summary: 'The websites that a knowledge base reads again by itself: what is read, how often, when it was read the last time and what was new. For whoever changes its documents.',
    params: BasePath,
    answer: z.object({ /** Of the area: the schedules and the times are in it. */ timeZone: z.string(), sources: z.array(Source), /** The caller may add one. */ mayAdd: z.boolean() }),
    async handle(ctx) {
      const { may } = await asked(ctx.runtime.bases.get(...at(ctx)))
      return { timeZone: timeZoneOf(ctx.runtime, ctx.area), sources: await viewsOf(ctx, await asked(ctx.runtime.sourcesOfBases.list(...at(ctx)))), mayAdd: may.set }
    },
  }),
  route({
    id: 'knowledge_bases.add_source',
    method: 'POST',
    path: SOURCES,
    who,
    feature,
    summary: 'Adds a website to a knowledge base. It is read at once in the background, by the rules of its robots.txt, and then as often as `repeats` says: each page is a document, and only pages that are new, changed or gone make a new version. For the owner of the base and an administrator; only an administrator lets it sign in with a connection.',
    params: BasePath,
    body: NewSource,
    answer: Source,
    status: 201,
    errors: ['conflict', 'too_many'],
    handle: ({ body: { title, repeats, website }, ...ctx }) => viewOf(ctx, ctx.runtime.sourcesOfBases.add(...at(ctx), { ...said({ title, repeats }), ...said(website), start: website.start })),
  }),
  route({
    id: 'knowledge_bases.source',
    method: 'GET',
    path: SOURCE,
    who,
    feature,
    summary: 'One website of a knowledge base, with its last reading and the one that goes on.',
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
    summary: 'Changes the name of a source, how often it is read, or which pages it takes. With other pages it is read once more at once, and pages that it does not take any more go with that reading. For the owner of the base and an administrator.',
    params: SourcePath,
    body: ChangedSource,
    answer: Source,
    errors: ['conflict'],
    handle: ({ body: { seen, title, repeats, website }, ...ctx }) => viewOf(ctx, ctx.runtime.sourcesOfBases.set(...ofSource(ctx), { ...said({ title, repeats }), ...said(website ?? {}) }, said({ seen }))),
  }),
  route({
    id: 'knowledge_bases.delete_source',
    method: 'DELETE',
    path: SOURCE,
    who,
    feature,
    summary: 'The knowledge base does not read this website any more. `documents`: `go` takes out everything that it has brought, in one change that can be undone like any other; `stay` keeps it as it is now. For the owner of the base and an administrator.',
    params: SourcePath,
    query: z.object({ documents: z.enum(['go', 'stay']) }),
    answer: z.object({ /** The one that takes the documents out. Null: there were none, or they stay. */ change: z.int().nullable() }),
    handle: (ctx) => asked(ctx.runtime.sourcesOfBases.remove(...ofSource(ctx), ctx.query.documents)),
  }),
  route({
    id: 'knowledge_bases.read_source',
    method: 'POST',
    path: `${SOURCE}/read`,
    who,
    feature,
    summary: 'Reads the website now, in the background, also while it is paused. When it is being read already, nothing else begins. For whoever changes the documents of the base.',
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
    summary: 'The website is not read any more by itself until somebody lets it go on. A reading that goes on ends, and its documents stay as they are. For whoever changes the documents of the base.',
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
    summary: 'The website is read by itself again, at the next time of its schedule.',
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
        ...found, next: pages.length < most ? null : pages.at(-1)!.address,
        pages: pages.map(({ group: of, why, leftOutBy, ...page }) => ({ ...page, group: of as (typeof PAGE_GROUPS)[number], why, message: whyOfPage(why), leftOutBy: somebody(leftOutBy, maker) })),
      }
    },
  }),
  route({
    id: 'knowledge_bases.take_page_again',
    method: 'POST',
    path: `${SOURCE}/take-again`,
    who,
    feature,
    summary: 'A page whose document somebody has taken out comes back: the website is read now, and from then on it is kept up to date like the others. For whoever changes the documents of the base.',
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
    summary: 'The last readings of a website, the newest first: who asked for each, how it ended, and how many pages were new, changed and gone.',
    params: SourcePath,
    query: z.object({ /** The number of the last one of the page before. */ after: VersionNumber.optional(), limit: limit(20, 100) }),
    answer: z.object({ readings: z.array(Reading) }),
    async handle(ctx) {
      const readings = await asked(ctx.runtime.sourcesOfBases.readings(...ofSource(ctx), { after: ctx.query.after ?? null, limit: ctx.query.limit }))
      const maker = await makersIn(ctx.runtime, ctx.area, readings.map(({ askedBy }) => askedBy))
      return { readings: readings.map((one) => readingOf(one, maker)) }
    },
  }),
]
