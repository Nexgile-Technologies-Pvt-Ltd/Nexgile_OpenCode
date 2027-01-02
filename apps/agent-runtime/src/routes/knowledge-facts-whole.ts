/**
 * All facts of a knowledge base at once (KNW-5, #2159): the whole graph as a picture, the same as lists, what somebody should look at in it, the shortest way between two things, and all of it as
 * a file. docs/agents/knowledge-facts.md, "The whole graph", is the page.
 */
import { CONFIRMED } from '@nexgile/agent-runtime/store'
import { FactId, type NamedThing, PICTURE_LIMITS, SAVED_FORMATS, savedAsGraphMl, savedAsJson, type WholeFilter, WHOLE_LIMITS } from '@nexgile/agent-runtime/knowledge-facts'
import { z } from 'zod'
import { download } from '../http/downloads.ts'
import { Day, Search } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { savedAs } from '../inbox/given-file.ts'
import { asked, at, cursor, Fact, FACTS_PATH, factsOf, nextOf, NotAsked, Number as FactNumber } from './knowledge-facts.ts'
import { BasePath, limit, who } from './knowledge-bases.ts'

const feature = 'knowledge_facts' as const
const WHOLE = `${FACTS_PATH}/whole`

/** Several of them, with commas between them. */
const several = (most: number) => z.string().max(6_000).transform((text) => [...new Set(text.split(','))]).pipe(z.array(FactId).min(1).max(most))
/** Where something stands in the picture: the kind, and how to come there from it. */
const Place = z.string().max(700).regex(/^[a-z][a-z0-9_-]{0,62}(?:\.(?:[ht][1-9]\d{0,17}|r|n[1-9]\d?)){0,40}$/, 'is no place of a picture')
const Filter = {
  /** Kinds, with commas between them: at least one of the two things of a fact is of one of them. */
  kind: several(40).optional(),
  /** Relations, with commas between them. */
  link: several(80).optional(),
  /** The name of a document in the base. */
  document: z.string().min(1).max(500).optional(),
  /** Facts that were found from this day of the calendar of the area on, */
  since: Day.optional(),
  /** and up to this one, with all of it. */
  until: Day.optional(),
  /** In percent: the model that has read them was at least so sure. Leaves out facts of which nobody knows it. */
  sure: z.coerce.number().int().min(0).max(100).optional(),
  /** `yes`: approved. `person`, `rule`: by a person, or by the rule for trusted sources. `no`: they wait for a person. `all`: approved, or they wait. */
  confirmed: z.enum(CONFIRMED).default('yes'),
}
type Chosen = z.output<z.ZodObject<typeof Filter>>
const filterOf = ({ kind, link, document, since, until, sure, confirmed }: Chosen): WholeFilter =>
  ({ kinds: kind ?? [], links: link ?? [], document: document ?? null, sinceDay: since ?? null, untilDay: until ?? null, sure: sure ?? null, confirmed })

const Named = z.object({ id: z.string(), kind: z.string(), name: z.string() })
const named = ({ id, kind, name }: NamedThing): z.input<typeof Named> => ({ id, kind, name })
/** The database was too slow, or there are too many facts: the numbers and the picture are those of a part. */
const isPart = z.boolean()

export const wholeFactRoutes = [
  route({
    id: 'knowledge_facts.whole',
    method: 'GET',
    path: WHOLE,
    who,
    feature,
    summary: 'All facts of a base as one picture: a circle for each kind of things, and lines for what joins them, each with how many there are. A circle that is open has groups or things inside. At most 2,000 circles and lines, the strongest lines first. Only what the caller may read is counted.',
    params: BasePath,
    query: z.object({
      ...Filter,
      /** Places that are open, with commas between them, those that matter most first. */
      open: z.string().max(12_000).transform((text) => text.split(',')).pipe(z.array(Place).max(PICTURE_LIMITS.open)).optional(),
      /** Things that somebody looks for, with commas between them: everything around each of them is opened. */
      thing: z.string().max(1_000).transform((text) => text.split(',')).pipe(z.array(FactNumber).max(PICTURE_LIMITS.things)).optional(),
    }),
    answer: z.object({
      version: z.int(),
      things: z.int(),
      facts: z.int(),
      circles: z.array(z.object({
        place: z.string(),
        /** The place of the circle in which it lies. Null: it is a kind. */
        inside: z.string().nullable(),
        kind: z.string(),
        /** `around`: things that belong to `thing`. `names`: those from the one name to the other. `rest`: the others. */
        what: z.enum(['kind', 'around', 'names', 'rest', 'thing']),
        thing: Named.nullable(),
        names: z.tuple([z.string(), z.string()]).nullable(),
        things: z.int(),
        /** Facts of which at least one thing is in here. */
        facts: z.int(),
        /** Something is inside that can be shown. */
        opens: z.boolean(),
        isOpen: z.boolean(),
      })),
      /** Between places. From a place to itself: between the things in it. */
      lines: z.array(z.object({ from: z.string(), to: z.string(), link: z.string(), facts: z.int() })),
      /** Lines for which there is no room. */
      left: z.object({ lines: z.int(), facts: z.int() }),
      /** Some of the places stay closed, because there would be too many circles. */
      isCrowded: z.boolean(),
      isPart,
      /** Where the things are that somebody looks for: the circle of each, or the innermost one that has it. One that is not among these facts is not here. */
      at: z.array(z.object({ thing: FactNumber, place: z.string() })),
    }),
    async handle(ctx) {
      const { open, thing, ...filter } = ctx.query
      const { circles, ...picture } = await asked(ctx.runtime.facts.whole.picture(...at(ctx), filterOf(filter), { open: open ?? [], things: thing ?? [] }))
      return { ...picture, circles: circles.map((circle) => ({ ...circle, thing: circle.thing && named(circle.thing) })) }
    },
  }),
  route({
    id: 'knowledge_facts.whole_things',
    method: 'GET',
    path: `${WHOLE}/things`,
    who,
    feature,
    summary: 'The things of the picture as a list, or those of one place in it, each with how many of these facts name it.',
    params: BasePath,
    query: z.object({
      ...Filter,
      place: Place.optional(),
      /** Only things of this kind. `kind` also has those that a fact joins with one. */
      of: FactId.optional(),
      search: Search.optional(),
      sort: z.enum(['facts', 'name']).default('facts'),
      after: cursor(z.strictObject({ at: z.int().min(1).max(10_000_000) })).optional(),
      limit: limit(WHOLE_LIMITS.page, 200),
    }),
    answer: z.object({ things: z.array(Named.extend({ facts: z.int() })), count: z.int(), isPart, next: z.string().nullable() }),
    async handle(ctx) {
      const { place, of, search, sort, after, limit: most, ...filter } = ctx.query
      const { things, next, ...rest } = await asked(ctx.runtime.facts.whole.things(...at(ctx), filterOf(filter), { place: place ?? null, kind: of ?? null, find: search ?? null, by: sort, after: after?.at ?? 0, limit: most }))
      return { ...rest, things: things.map((thing) => ({ ...named(thing), facts: thing.facts })), next: nextOf(next === null ? null : { at: next }) }
    },
  }),
  route({
    id: 'knowledge_facts.whole_facts',
    method: 'GET',
    path: `${WHOLE}/facts`,
    who,
    feature,
    summary: 'The facts of the picture with their words and documents, in the order in which they were found.',
    params: BasePath,
    query: z.object({ ...Filter, /** The kinds on both sides: the facts of one line of the picture. */ from: FactId.optional(), to: FactId.optional(), after: cursor(z.strictObject({ id: FactNumber })).optional(), limit: limit(WHOLE_LIMITS.page, 200) }),
    answer: z.object({ facts: z.array(Fact), /** On all pages. Null: this is not the first one. */ count: z.int().nullable(), next: z.string().nullable(), notAsked: NotAsked }),
    async handle(ctx) {
      const { from, to, after, limit: most, ...filter } = ctx.query
      const { facts, next, ...rest } = await asked(ctx.runtime.facts.whole.facts(...at(ctx), { ...filterOf(filter), from: from ?? null, to: to ?? null }, { after: after?.id ?? null, limit: most }))
      return { ...rest, facts: await factsOf(ctx, facts), next: nextOf(next === null ? null : { id: next }) }
    },
  }),
  route({
    id: 'knowledge_facts.whole_looks',
    method: 'GET',
    path: `${WHOLE}/looks`,
    who,
    feature,
    summary: 'What somebody should look at in all approved facts: names that can mean the same thing, relations that contradict each other, things to which no approved fact leads, and kinds with one thing alone.',
    params: BasePath,
    answer: z.object({
      /** Two names that can mean the same. 1,000: so many, or more. */
      pairs: z.int(),
      contradictions: z.object({ count: z.int(), /** The first fifty. */ first: z.array(z.object({ thing: Named, link: z.string(), /** On which side of the relation it stands. */ side: z.enum(['from', 'to']), /** So many stand on the other side, where there can be only one. */ others: z.int() })) }),
      alone: z.object({ count: z.int(), first: z.array(z.object({ thing: Named, /** What there is to it: a fact that waits for a person, one that its document does not say any more, or one that somebody has refused. */ why: z.enum(['waits', 'gone', 'refused']), fact: Fact, /** The document of this fact, for `knowledge_facts.of_document`. */ document: z.uuid() })) }),
      single: z.array(z.object({ kind: z.string(), thing: Named })),
      isPart,
    }),
    async handle(ctx) {
      const { pairs, contradictions, alone, single, isPart: part } = await asked(ctx.runtime.facts.whole.looks(...at(ctx)))
      const facts = await factsOf(ctx, alone.first.map(({ fact }) => fact))
      return {
        pairs, isPart: part,
        contradictions: { count: contradictions.count, first: contradictions.first.map((one) => ({ ...one, thing: named(one.thing) })) },
        alone: { count: alone.count, first: alone.first.map(({ thing, why, document }, i) => ({ thing: named(thing), why, fact: facts[i]!, document })) },
        single: single.map(({ kind, thing }) => ({ kind, thing: named(thing) })),
      }
    },
  }),
  route({
    id: 'knowledge_facts.whole_way',
    method: 'GET',
    path: `${WHOLE}/way`,
    who,
    feature,
    summary: 'The shortest way between two things over these facts, whichever way round each of them is said.',
    params: BasePath,
    query: z.object({ ...Filter, /** The numbers of two things. */ start: FactNumber, end: FactNumber }),
    answer: z.object({
      /** Null: with these filters there is nothing about it. */
      start: Named.nullable(),
      end: Named.nullable(),
      /** Null: no fact leads there. */
      steps: z.array(z.object({ fact: Fact, /** It is gone against its direction. */ isBack: z.boolean(), /** What it leads to. */ to: Named })).nullable(),
      isPart,
      notAsked: NotAsked,
    }),
    async handle(ctx) {
      const { start, end, ...filter } = ctx.query
      const { steps, ...way } = await asked(ctx.runtime.facts.whole.way(...at(ctx), filterOf(filter), start, end))
      const facts = await factsOf(ctx, (steps ?? []).map(({ fact }) => fact))
      return { ...way, start: way.start && named(way.start), end: way.end && named(way.end), steps: steps && steps.map(({ isBack, to }, i) => ({ fact: facts[i]!, isBack, to: named(to) })) }
    },
  }),
  route({
    id: 'knowledge_facts.whole_file',
    method: 'GET',
    path: `${WHOLE}/file`,
    who,
    feature,
    summary: 'All these facts and their things as a file for other programs. That somebody has taken it stands in the record of the area.',
    params: BasePath,
    query: z.object({ ...Filter, format: z.enum(SAVED_FORMATS).default('json') }),
    answer: { own: 'A file. As JSON: `kinds`, `links`, `facts` with the words of the documents, and `things` with every name of each. As GraphML: a node for each thing and an edge for each fact.', type: ['application/json', 'application/graphml+xml'] },
    async handle(ctx) {
      const { format, ...filter } = ctx.query
      const saved = await asked(ctx.runtime.facts.whole.save(...at(ctx), filterOf(filter), format))
      const [body, type] = format === 'json' ? [savedAsJson(saved), 'application/json'] : [savedAsGraphMl(saved), 'application/graphml+xml; charset=utf-8']
      return new Response(download(body), { headers: { ...savedAs(`facts-${saved.base.id}-v${saved.version}.${format}`), 'content-type': type } })
    },
  }),
]
