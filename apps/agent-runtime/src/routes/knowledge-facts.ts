/**
 * The facts out of the documents of a knowledge base (KBS-9, #2002): which kinds are approved, the reading of documents, what waits for a person, two
 * names of one thing, and questions over the links between things. docs/agents/knowledge-facts.md is the page.
 */
import { NEO4J } from '@nexgile/agent-runtime/connectors/fact-graph'
import { addressOfPart } from '@nexgile/agent-runtime/knowledge-bases'
import { type AroundThing, BY_HAND, type FactAnswer, FACT_LIMITS, FactMapSchema, type FactRefusal, FactsRefused, type FactsView, KindSchema, LinkKindSchema, PATH_LIMITS, type ReadStep } from '@nexgile/agent-runtime/knowledge-facts'
import { type FactReadingRow, type FactRow, type ThingRow, unsaveableIn } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Question, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { asked as askedBase, at as placeOf, BasePath, type Context, limit, Maker, makersIn, ONE, VersionNumber, who } from './knowledge-bases.ts'

const feature = 'knowledge_facts' as const
const FACTS = `${ONE}/facts`

const CODES: Record<FactRefusal, HttpErrorCode> = { changed: 'conflict', person_only: 'forbidden', no_kinds: 'conflict', bad_kinds: 'bad_request', is_reading: 'conflict', nothing_to_read: 'conflict', not_paused: 'conflict', too_little: 'bad_request', full: 'conflict', too_slow: 'unavailable' }
export async function asked<T>(work: Promise<T>): Promise<T> {
  try {
    return await askedBase(work)
  } catch (error) {
    if (error instanceof FactsRefused) throw new HttpError(CODES[error.code], error.message, { reason: error.code })
    throw error
  }
}
/** The facts belong to the knowledge bases, and without them there is nothing at these addresses. */
export function at(ctx: Context): ReturnType<typeof placeOf> {
  if (!hasFeature(ctx.runtime.settings, ctx.area, 'knowledge')) throw new HttpError('not_found', 'The facts of a knowledge base need the part "knowledge" beside "knowledge_facts" in this area.')
  return placeOf(ctx)
}

/** `next` of a page of a list: where the following one begins. */
export const cursor = <T>(schema: z.ZodType<T>) =>
  z.string().max(2_000).transform((text, ctx): T => {
    try {
      const read = schema.safeParse(JSON.parse(Buffer.from(text, 'base64url').toString('utf8')))
      if (read.success && !unsaveableIn(read.data)) return read.data
    } catch {}
    ctx.addIssue({ code: 'custom', message: 'is not the "next" of a page before' })
    return z.NEVER
  })
/** A whole number as the database has it in such a place. */
const Place = z.int().min(0).max(2_147_483_647)
export const nextOf = (at: object | null): string | null => at && Buffer.from(JSON.stringify(at)).toString('base64url')

export const Number = z.string().regex(/^[1-9]\d{0,17}$/, 'is not the number of something in this list')
export const FACTS_PATH = FACTS
const Kind = KindSchema
const Link = LinkKindSchema
const Thing = z.object({ id: z.string(), kind: z.string(), name: z.string(), /** Every other name that a person has said to mean the same. */ also: z.array(z.string()) })
const Side = z.object({ /** The thing, whatever this document calls it. */ id: z.string(), kind: z.string(), name: z.string(), /** As this document writes it. */ written: z.string() })
const State = z.enum(['draft', 'approved', 'refused', 'gone'])
export const Fact = z.object({
  id: z.string(),
  from: Side,
  link: z.string(),
  to: Side,
  /** The words of the document that say it. They come from outside. */
  words: z.string(),
  /** Where they stand: the headings above them, or the page. */
  place: z.string(),
  part: z.int(),
  /** `draft`: no person has compared it with the document yet. `gone`: the document said it once, and does not say it any more. */
  state: State,
  /** Whoever has approved or refused it. Null: nobody yet. */
  decided: z.object({ by: Maker, at: Time, /** The rule for trusted sources has approved it, and this person has made the rule. */ byRule: z.boolean() }).nullable(),
  /** In percent: how sure the model was that has read it, as it says itself. Null: nobody knows. */
  sure: z.int().nullable(),
  foundAt: Time,
  document: z.object({ name: z.string(), title: z.string(), version: z.int(), /** Where the original stands, at this place. Null: only here. */ address: z.string().nullable() }),
  /** Another approved fact says something that cannot be true at the same time. */
  contradicts: z.boolean(),
})
/** What a graph of the customer says about something: its properties that agents may see. They come from outside. */
const Shown = z.record(z.string(), z.string())
/** A fact on the way to an answer. One that stands in a graph of the customer has no document, and names that graph in its place. */
const FactOfAnswer = Fact.extend({
  document: Fact.shape.document.nullable(),
  foundAt: Time.nullable(),
  /** Of the path, from 1. Null: it says otherwise than one that lies on the way. */
  step: z.int().nullable(),
  graph: z.object({ /** Such as `Neo4j, database "plant"`. */ title: z.string(), from: Shown, to: Shown, link: Shown }).nullable(),
})
const Reading = z.object({
  number: z.int(),
  /** `paused`: it waits, `why` says for what. */
  state: z.enum(['open', 'paused', 'done', 'stopped']),
  why: z.enum(['person', 'no_money', 'no_model', 'no_price', 'away', 'full']).nullable(),
  mostUsd: z.string(),
  usd: z.string(),
  documents: z.int(),
  documentsRead: z.int(),
  parts: z.int(),
  partsRead: z.int(),
  calls: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
  /** New facts, and so many of them the rule for trusted sources has approved. */
  found: z.int(),
  approved: z.int(),
  /** The same document had said them before. */
  known: z.int(),
  /** A model wrote them down, and their kind is not approved, or their words are not in the document. */
  dropped: z.int(),
  /** Texts that the rules of the area keep from a model. */
  keptBack: z.int(),
  /** Texts to which no answer came that can be read. */
  unread: z.int(),
  by: Maker,
  at: Time,
  endedAt: Time.nullable(),
})
const Step = z.object({ from: Kind, link: Link, /** It is gone the other way round. */ isBack: z.boolean(), to: Kind })
const Named = z.object({ id: z.string(), kind: z.string(), name: z.string() })
export const NotAsked = z.array(z.string())
/** `empty`: no link is approved yet. `begins`, `fills`: the facts are being written there. `goes`: they are taken away there. `classed`: a document has a class that may not lie there. */
export const GraphState = z.enum(['empty', 'begins', 'fills', 'ready', 'goes', 'classed'])
const View = z.object({
  may: z.object({ ask: z.boolean(), /** Approve and join. */ decide: z.boolean(), /** Let a model read documents. */ read: z.boolean(), /** Say which kinds are approved. */ set: z.boolean(), /** Say which sources are trusted. */ trust: z.boolean() }),
  /** Of the base: the one that answers. 0: there is none yet. */
  version: z.int(),
  kinds: z.array(Kind),
  links: z.array(Link),
  /** The ids of sources, and `hand` for what people and programs bring: nobody has to look at their facts. */
  trusted: z.array(z.string()),
  /** Of the kinds. 0: nobody has approved any yet. Send it along with a change. */
  kindsVersion: z.int(),
  /** Whoever changed the kinds last, and whoever has made the rule for trusted sources. */
  changed: z.object({ by: Maker, at: Time }).nullable(),
  trustedBy: Maker.nullable(),
  /** So many facts, also of those that wait, have each link. */
  factsOfLinks: z.record(z.string(), z.int()),
  counts: z.object({ approved: z.int(), draft: z.int(), gone: z.int(), all: z.int(), most: z.int(), pairs: z.int() }),
  readings: z.array(Reading),
  /** Documents that nobody has read for facts yet, by the source that has brought them. Null: people and programs. */
  toRead: z.array(z.object({ source: z.string().nullable(), documents: z.int(), parts: z.int(), words: z.int() })),
  sources: z.array(z.object({ id: z.string(), title: z.string() })),
  /** The facts of a new version are being compared with its texts right now. */
  isComparing: z.boolean(),
  hasModel: z.boolean(),
  limits: z.object({ links: z.int(), answers: z.int(), /** Milliseconds. */ ms: z.int() }),
  /**
   * A graph of the customer that is asked together with the facts (KNW-4): what of it an administrator has opened, by the names that people know. `same`: kinds of the base whose
   * things are nodes over there, too. Null: none is asked.
   */
  theirs: z.object({ /** Such as `Neo4j, database "plant"`. */ title: z.string(), kinds: z.array(Kind), links: z.array(Link), same: z.array(z.string()) }).nullable(),
  /** The facts lie in a Neo4j of the customer as well. Null: only in the database of the Runtime. */
  graph: z.object({ title: z.string(), /** `ready`: questions are answered there. Until then they are answered here. */ state: GraphState, /** So many of ours were changed over there, and wait for a person. */ differences: z.int() }).nullable(),
})

type Factual = Omit<FactRow, 'document' | 'foundAt'> & { document: FactRow['document'] | null; foundAt: Date | null; contradicts?: boolean }
const sideOf = ({ id, kind, name, main }: FactRow['from']): z.input<typeof Side> => ({ id, kind, name: main, written: name })
const documentOf = ({ name, title, version, about }: FactRow['document'], place: string): z.input<typeof Fact>['document'] => ({ name, title, version, address: addressOfPart(about, place) })
export async function factsOf(ctx: Pick<Context, 'runtime' | 'area'>, all: ReadonlyArray<FactRow & { contradicts?: boolean }>): Promise<Array<z.input<typeof Fact>>> {
  return (await allFactsOf(ctx, all)).map((one, i) => ({ ...one, foundAt: all[i]!.foundAt, document: documentOf(all[i]!.document, one.place) }))
}
async function allFactsOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly Factual[]): Promise<Array<Omit<z.input<typeof FactOfAnswer>, 'step' | 'graph'>>> {
  const maker = await makersIn(runtime, area, all.map(({ decidedBy }) => (decidedBy === null ? null : { kind: 'person', id: decidedBy })))
  return all.map(({ id, from, link, to, words, place, part, state, decidedBy, decidedAt, byRule, sure, foundAt, document, contradicts = false }) => ({
    id, from: sideOf(from), link, to: sideOf(to), words, place, part, state, sure, foundAt, contradicts, decided: decidedBy === null ? null : { by: maker({ kind: 'person', id: decidedBy }), at: decidedAt!, byRule },
    document: document && documentOf(document, place),
  }))
}
async function readingsOf({ runtime, area }: Pick<Context, 'runtime' | 'area'>, all: readonly FactReadingRow[]): Promise<Array<z.input<typeof Reading>>> {
  const maker = await makersIn(runtime, area, all.map(({ madeBy }) => madeBy))
  return all.map(({ madeBy, madeAt, why, base: _base, rests: _rests, ...one }) => ({ ...one, why: why as z.input<typeof Reading>['why'], by: maker(madeBy), at: madeAt }))
}
const thingOf = ({ id, kind, name, also }: ThingRow): z.input<typeof Thing> => ({ id, kind, name, also })
const stepOf = ({ from, link, isBack, to }: ReadStep): z.input<typeof Step> => ({ from, link, isBack, to })

async function viewOf(ctx: Context, view: FactsView): Promise<z.input<typeof View>> {
  const { map: { kinds, links, trusted, version, changedBy, changedAt, trustedBy, facts }, readings, ...rest } = view
  const personOf = (id: string) => ({ kind: 'person' as const, id })
  const lies = await ctx.runtime.graphDesk.now(ctx.area, ctx.params.base)
  const maker = await makersIn(ctx.runtime, ctx.area, [changedBy, trustedBy].map((id) => (id === null ? null : personOf(id))))
  return {
    ...rest, kinds, links, trusted, kindsVersion: version, changed: changedBy === null ? null : { by: maker(personOf(changedBy)), at: changedAt! }, trustedBy: trustedBy === null ? null : maker(personOf(trustedBy)),
    factsOfLinks: facts, readings: await readingsOf(ctx, readings), limits: { links: PATH_LIMITS.links, answers: PATH_LIMITS.answers, ms: PATH_LIMITS.ms }, graph: lies && { title: NEO4J, state: lies.state, differences: lies.differences },
  }
}
const now = async (ctx: Context) => viewOf(ctx, await asked(ctx.runtime.facts.view(...at(ctx))))

const MostUsd = z.number().positive().max(FACT_LIMITS.mostUsd)
const PairState = z.enum(['open', 'same', 'two'])
const ReadingPath = BasePath.extend({ number: VersionNumber })

export const knowledgeFactRoutes = [
  route({
    id: 'knowledge_facts.view',
    method: 'GET',
    path: FACTS,
    who,
    feature,
    summary: 'The facts of a knowledge base: which kinds of things and links are approved, how many facts there are and how many wait for a person, and the last readings of its documents. For whoever may search in the base or change its documents.',
    params: BasePath,
    answer: View,
    handle: now,
  }),
  route({
    id: 'knowledge_facts.set_kinds',
    method: 'PUT',
    path: `${FACTS}/kinds`,
    who,
    feature,
    summary: 'Says which kinds of things and links are read out of the documents and asked about, and from which sources nobody has to look at the facts. For the owner of the base and an administrator; only a person says which sources are trusted.',
    params: BasePath,
    body: z.strictObject({ kinds: FactMapSchema.shape.kinds, links: FactMapSchema.shape.links, trusted: FactMapSchema.shape.trusted, /** `kindsVersion` of the answer that the caller has looked at. When somebody else was faster, nothing is changed. */ kindsVersion: z.int().min(0) }),
    answer: View,
    errors: ['conflict'],
    async handle(ctx) {
      const { kindsVersion: version, ...map } = ctx.body
      await asked(ctx.runtime.facts.setMap(...at(ctx), { ...map, version }))
      return now(ctx)
    },
  }),

  // ── Reading documents ──────────────────────────────────────────────────────
  route({
    id: 'knowledge_facts.read',
    method: 'POST',
    path: `${FACTS}/readings`,
    who,
    feature,
    summary: 'A model reads documents of the base for facts of the approved kinds, in the background, and never spends more than this amount. Each document is read once. For the owner, the editors and an administrator.',
    params: BasePath,
    body: z.strictObject({
      /** The ids of sources, and `hand` for what people and programs bring. Null: all of them. */
      sources: z.array(z.union([z.literal(BY_HAND), z.uuid()])).min(1).max(100).nullable().default(null),
      /** The names of documents. Null: all of them. */
      documents: z.array(z.string().min(1).max(500)).min(1).max(1_000).nullable().default(null),
      /** Also those that were read before, for new kinds. */
      again: z.boolean().default(false),
      mostUsd: MostUsd,
    }),
    answer: Reading,
    status: 201,
    errors: ['conflict'],
    async handle(ctx) {
      const { sources, documents: names, again, mostUsd } = ctx.body
      return (await readingsOf(ctx, [await asked(ctx.runtime.facts.begin(...at(ctx), { sources, names, again }, mostUsd))]))[0]!
    },
  }),
  route({
    id: 'knowledge_facts.change_reading',
    method: 'POST',
    path: `${FACTS}/readings/:number`,
    who,
    feature,
    summary: 'Lets a reading wait, go on, also with more money, or end. What was found stays.',
    params: ReadingPath,
    body: z.union([z.strictObject({ do: z.enum(['pause', 'stop']) }), z.strictObject({ do: z.literal('go_on'), /** Null: the amount stays as it is. */ mostUsd: MostUsd.nullable().default(null) })], { error: 'says nothing: {"do": "pause"}, {"do": "stop"}, or {"do": "go_on", "mostUsd": 20}' }),
    answer: Reading,
    errors: ['conflict'],
    handle: async (ctx) => (await readingsOf(ctx, [await asked(ctx.runtime.facts.change(...at(ctx), ctx.params.number, ctx.body))]))[0]!,
  }),

  // ── What was found ─────────────────────────────────────────────────────────
  route({
    id: 'knowledge_facts.waiting',
    method: 'GET',
    path: `${FACTS}/waiting`,
    who,
    feature,
    summary: 'The documents of which facts wait for a person, the ones with the most first.',
    params: BasePath,
    query: z.object({ /** `next` of the page before. */ after: cursor(z.strictObject({ count: Place, document: z.uuid() })).optional(), limit: limit(50, 200) }),
    answer: z.object({ documents: z.array(z.object({ document: z.string(), name: z.string(), title: z.string(), /** The source that has brought it. */ source: z.string().nullable(), count: z.int() })), next: z.string().nullable() }),
    errors: ['conflict'],
    async handle(ctx) {
      const { groups, next } = await asked(ctx.runtime.facts.waiting(...at(ctx), { after: ctx.query.after ?? null, limit: ctx.query.limit }))
      return { documents: groups.map(({ document, name, title, source, count }) => ({ document, name, title, source, count })), next: nextOf(next) }
    },
  }),
  route({
    id: 'knowledge_facts.of_document',
    method: 'GET',
    path: `${FACTS}/documents/:document`,
    who,
    feature,
    summary: 'The facts of one document in the order in which they stand there: those that wait for a person, or others.',
    params: BasePath.extend({ /** As `knowledge_facts.waiting` names it. */ document: z.uuid() }),
    query: z.object({ state: State.default('draft'), after: cursor(z.strictObject({ part: Place, id: Number })).optional(), limit: limit(50, 200) }),
    answer: z.object({ facts: z.array(Fact), next: z.string().nullable() }),
    errors: ['conflict'],
    async handle(ctx) {
      const { facts, next } = await asked(ctx.runtime.facts.ofDocument(...at(ctx), ctx.params.document, { states: [ctx.query.state], after: ctx.query.after ?? null, limit: ctx.query.limit }))
      return { facts: await factsOf(ctx, facts), next: nextOf(next) }
    },
  }),
  route({
    id: 'knowledge_facts.decide',
    method: 'POST',
    path: `${FACTS}/decisions`,
    who: { kind: 'any_role', people: true },
    feature,
    summary: 'A person has compared these facts with their documents, and approves or refuses them. The same request with the states exchanged takes it back. For whoever changes documents and may read them; a program cannot do it.',
    params: BasePath,
    body: z.strictObject({ facts: z.array(Number).min(1).max(FACT_LIMITS.decided), /** What the caller has seen. A fact that somebody else has decided by now stays as it is. */ was: State.exclude(['gone']), /** `draft`: they wait for a person again. */ is: State.exclude(['gone']) }).refine(({ was, is }) => was !== is, { path: ['is'], message: 'is what they are already' }),
    answer: z.object({ changed: z.int() }),
    errors: ['conflict'],
    handle: (ctx) => asked(ctx.runtime.facts.decide(...at(ctx), ctx.body.facts, { was: ctx.body.was, is: ctx.body.is })),
  }),
  route({
    id: 'knowledge_facts.things',
    method: 'GET',
    path: `${FACTS}/things`,
    who,
    feature,
    summary: 'The things of which the documents say something, by name.',
    params: BasePath,
    query: z.object({ /** The beginning of a name, or a name as another document writes it. */ search: Search.optional(), kind: z.string().max(63).optional(), after: cursor(z.strictObject({ key: z.string(), id: Number })).optional(), limit: limit(50, 200) }),
    answer: z.object({ things: z.array(Thing), next: z.string().nullable() }),
    errors: ['conflict'],
    async handle(ctx) {
      const { search, kind, after, limit: most } = ctx.query
      const { things, next } = await asked(ctx.runtime.facts.things(...at(ctx), { ...(search !== undefined && { find: search }), kind: kind ?? null, after: after ?? null, limit: most }))
      return { things: things.map(thingOf), next: nextOf(next) }
    },
  }),
  route({
    id: 'knowledge_facts.around',
    method: 'GET',
    path: `${FACTS}/things/:thing`,
    who,
    feature,
    summary: 'One thing with every approved fact beside it, and the document of each. Of a link with very many, the first ones and how many there are.',
    params: BasePath.extend({ thing: Number }),
    query: z.object({ /** The most facts of each link. */ each: limit(FACT_LIMITS.around, 100) }),
    answer: z.object({ thing: Thing, facts: z.array(Fact), counts: z.array(z.object({ link: z.string(), isBack: z.boolean(), count: z.int() })), /** So many facts about it wait for a person. */ drafts: z.int(), /** Sources of which nobody can say now who may read their documents. */ notAsked: NotAsked }),
    errors: ['conflict'],
    async handle(ctx) {
      const { thing, facts, kindTitle: _, ...rest }: AroundThing = await asked(ctx.runtime.facts.around(...at(ctx), ctx.params.thing, { each: ctx.query.each }))
      return { ...rest, thing: thingOf(thing), facts: await factsOf(ctx, facts) }
    },
  }),

  // ── One thing under two names ──────────────────────────────────────────────
  route({
    id: 'knowledge_facts.pairs',
    method: 'GET',
    path: `${FACTS}/pairs`,
    who,
    feature,
    summary: 'Names that can mean the same thing, or what a person has said about them.',
    params: BasePath,
    query: z.object({ state: PairState.default('open'), after: cursor(z.strictObject({ one: Number, two: Number })).optional(), limit: limit(20, 100) }),
    answer: z.object({
      pairs: z.array(z.object({ one: Thing, two: Thing, /** `spelling`: they are written nearly the same. `said`: a document names both for one thing. */ why: z.enum(['spelling', 'said']), state: PairState, decided: z.object({ by: Maker, at: Time }).nullable() })),
      count: z.int(),
      next: z.string().nullable(),
    }),
    errors: ['conflict'],
    async handle(ctx) {
      const { pairs, count, next } = await asked(ctx.runtime.facts.pairs(...at(ctx), { state: ctx.query.state, after: ctx.query.after ?? null, limit: ctx.query.limit }))
      const maker = await makersIn(ctx.runtime, ctx.area, pairs.map(({ decidedBy }) => (decidedBy === null ? null : { kind: 'person', id: decidedBy })))
      return { pairs: pairs.map(({ one, two, why, state, decidedBy, decidedAt }) => ({ one: thingOf(one), two: thingOf(two), why, state, decided: decidedBy === null ? null : { by: maker({ kind: 'person', id: decidedBy }), at: decidedAt! } })), count, next: nextOf(next) }
    },
  }),
  route({
    id: 'knowledge_facts.decide_pair',
    method: 'POST',
    path: `${FACTS}/pairs/decisions`,
    who: { kind: 'any_role', people: true },
    feature,
    summary: 'A person says that two names mean the same thing, or two things, or takes back what somebody has said. No fact is changed by it.',
    params: BasePath,
    body: z.strictObject({ one: Number, two: Number, /** What the caller has seen. */ was: PairState, is: PairState }).refine(({ was, is }) => was !== is, 'says nothing that shall change'),
    answer: null,
    errors: ['conflict'],
    handle: async (ctx) => void (await asked(ctx.runtime.facts.decidePair(...at(ctx), [ctx.body.one, ctx.body.two], { was: ctx.body.was, is: ctx.body.is }))),
  }),

  // ── Asking ─────────────────────────────────────────────────────────────────
  route({
    id: 'knowledge_facts.ask',
    asks: true,
    method: 'POST',
    path: `${FACTS}/questions`,
    who,
    feature,
    summary: `A question in plain words over the approved facts. A model turns it into a path of approved links, a program checks the path and goes over it: at most ${PATH_LIMITS.links} links, ${PATH_LIMITS.answers} answers and ${PATH_LIMITS.ms / 1000} seconds. It can only read.`,
    params: BasePath,
    body: z.strictObject({ question: Question, limit: z.int().min(1).max(PATH_LIMITS.answers).default(50) }),
    answer: z.object({
      version: z.int(),
      /**
       * Why nobody can say it. Null: there is an answer. `no_facts`: no kinds are approved. `no_name`: no name in the question is one that the facts know. `cannot`: the approved
       * links do not say it. `bad_path`: no path came that can be gone. `nothing`: no fact leads to an end. `too_many`, `too_long`: it goes over too much. `not_asked`: the model did not answer, `why` says the reason.
       * `graph_away`: the path goes over the graph of the customer that is asked together with the facts, and that one does not answer.
       */
      cannot: z.enum(['no_facts', 'no_name', 'cannot', 'bad_path', 'nothing', 'too_many', 'too_long', 'not_asked', 'graph_away']).nullable(),
      why: z.enum(['no_model', 'no_price', 'no_money', 'away', 'late', 'kept', 'for_decision']).nullable(),
      /** What was looked up. Null: there was no path. */
      path: z.object({ start: Named, end: Named.nullable(), steps: z.array(Step) }).nullable(),
      /** Each with the facts that lead to it, in the order of the path. */
      answers: z.array(z.object({ thing: Named, way: z.array(z.string()) })),
      /** Null: nobody can say how many the caller may read. */
      count: z.int().nullable(),
      more: z.boolean(),
      facts: z.array(FactOfAnswer),
      /** Facts beside the path that a document said once and does not say any more. */
      gone: z.int(),
      isUndecided: z.boolean(),
      isComparing: z.boolean(),
      notAsked: NotAsked,
      /** Something of the graph of the customer that is asked together with the facts can be missing. `away`: it does not answer. `kept`: the rules of the area keep a name here. */
      missing: z.enum(['away', 'kept']).nullable(),
    }),
    errors: ['conflict'],
    async handle(ctx) {
      const { facts, path, ...answer }: FactAnswer & { version: number } = await asked(ctx.runtime.facts.ask(...at(ctx), ctx.body.question, { limit: ctx.body.limit, signal: ctx.request.signal }))
      const shown = await allFactsOf(ctx, facts)
      return { ...answer, path: path && { start: path.start, end: path.end, steps: path.steps.map(stepOf) }, facts: shown.map((fact, i) => ({ ...fact, step: facts[i]!.step, graph: facts[i]!.graph ?? null })) }
    },
  }),
]
