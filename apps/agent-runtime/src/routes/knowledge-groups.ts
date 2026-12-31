/**
 * Several knowledge bases that are searched as one (KNW-8, #2162): which groups there are, what somebody finds in one of them and which bases were chosen for the
 * question, and how often its known questions reach the right base. Each base keeps its own rights, and one that is not for the caller is not named.
 * docs/agents/knowledge-bases.md is the page.
 */
import { type GroupMeasurementView, LONGEST_QUESTION, MOST_AGES } from '@nexgile/agent-runtime/knowledge-bases'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { changedSettings, fixedConditions } from '@nexgile/agent-runtime/search'
import { type BasesAsOne, PACKAGE_LIMITS, SEARCH_WAYS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { Day, Id, Question, Time } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { Age, AgeOfSearch, asked, askedAge, askerOf, BaseId, Days, feature, Found, foundOf, Label, limit, Maker, makersIn, NotAsked, timeZoneOf, who } from './knowledge-bases.ts'

const GROUPS = '/api/v1/areas/:area/knowledge-groups'
const AreaPath = z.object({ area: z.string() })
const MeasurementPath = AreaPath.extend({ id: z.uuid() })
const CHOOSING = ['meaning', 'model'] as const

const Bases = z.array(BaseId).min(1).max(PACKAGE_LIMITS.basesAsOne).transform((all) => [...new Set(all)])
/** The bases that are searched as one. */
const Group = z.union([z.strictObject({ label: Label }), z.strictObject({ bases: Bases })], { error: 'is no group: {"label": "service"}, or {"bases": ["travel", "it-help"]}' })
/** The same in an address: `?label=service`, or `?bases=travel,it-help`. */
const InAddress = { label: Label.optional(), bases: z.string().max(4_000).transform((text) => text.split(',')).pipe(Bases).optional() }
const isOne = ({ label, bases }: { label?: string | undefined; bases?: string[] | undefined }): boolean => (label === undefined) !== (bases === undefined)
const ONE_OF = 'names no group: say "label", or "bases" with commas between them'
const groupOf = ({ label, bases }: { label?: string | undefined; bases?: string[] | undefined }): BasesAsOne => (label !== undefined ? { label } : { bases: bases! })

const Choosing = z.object({
  /** `meaning`: by the meaning of what each base says about itself. `model`: a model reads that with the question. Up to four bases are all asked. */
  by: z.enum(CHOOSING),
  /** The most that the choices of a model cost on one day, in US dollars. */
  mostUsd: z.string(),
  /** Null: nobody has said anything, and it is as in a new area. */
  changed: z.object({ by: Maker, at: Time }).nullable(),
  /** What the choices of this day cost. Null: the caller does not hear it. */
  today: z.object({ day: Day, usd: z.string(), choices: z.int() }).nullable(),
  /** For which of the two ways the area has a model. */
  models: z.object({ meaning: z.boolean(), model: z.boolean() }),
  mayChange: z.boolean(),
  /** Send it along with a change: when somebody else was faster, nothing is changed. */
  seen: z.string(),
})
const Numbers = z.object({
  /** Questions that were asked by now. The numbers below are of these. */
  asked: z.int(),
  /** The base whose question it is was among the chosen ones, and it was the first one. */
  right: z.int(),
  first: z.int(),
  /** A right part is among the first five. `alone`: when only the base is asked whose question it is. */
  among: z.int(),
  alone: z.int(),
  /** The first part is a right one. */
  firstPart: z.int(),
  /** The same two numbers with each weight of `ages`, in their order. */
  byAge: z.array(z.object({ firstPart: z.int(), among: z.int() })),
  /** Something was missing, such as a base that gave no answer. */
  lacking: z.int(),
  /** Milliseconds in which 95 of 100 searches were over: in all bases as one, and in the right one alone. */
  p95: z.int().nullable(),
  aloneP95: z.int().nullable(),
})
const Measurement = z.object({
  id: Id,
  /** Those that were searched then. */
  bases: z.array(z.string()),
  by: z.enum(CHOOSING),
  /** How much the age of a document counted when every question was asked again, beside what the settings of each base say. Null: not at all. */
  ages: z.array(Age.nullable()),
  /** `stopped` and `failed`: it is not complete, and its numbers are of what was measured by then. */
  state: z.enum(['open', 'done', 'stopped', 'failed']),
  madeBy: Maker,
  at: Time,
  endedAt: Time.nullable(),
  /** All questions of it. */
  total: z.int(),
  numbers: Numbers,
})
const FoundHere = Found.extend({ /** The base in which it stands. */ base: z.string(), /** The same text in other bases of the group. */ alsoInBases: z.array(z.object({ base: z.string(), name: z.string(), title: z.string() })) })
const BaseForQuestion = z.object({
  id: z.string(),
  title: z.string(),
  /** The version that was searched. 0: none has ever answered, or it is searched in an index of the company. */
  version: z.int(),
  /** `asked`: it was chosen. `left`: others fit this question better. `empty`: there is no document in it. `closed`: the person for whom it is searched may not search there. */
  was: z.enum(['asked', 'left', 'empty', 'closed']),
  /** How well it fits the question by what it says about itself, from 0 to 1. Null: nobody had to compare that. */
  score: z.number().nullable(),
  /** Parts that it gave, and whether it has more. */
  found: z.int(),
  more: z.boolean(),
  by: z.enum(SEARCH_WAYS).nullable(),
  /** Why only words were compared there, although its settings ask for the meaning. Null: nothing was left out. */
  withoutMeaning: z.string().nullable(),
  /** It gave no answer: it took too long, or something went wrong there. The others did not wait for it. */
  trouble: z.enum(['late', 'failed']).nullable(),
  /** For a decision, no agent gets a text of it, because its owner has not approved this version, or not for this day. */
  isHeld: z.boolean(),
  /** What the index of the company could not do, in whole sentences. */
  said: z.array(z.string()),
  notAsked: NotAsked,
  ms: z.int(),
})

type Ctx = Pick<RouteContext<{ area: string }>, 'runtime' | 'area' | 'caller'>
const inside = ({ area, caller }: Ctx) => [area, askerOf(caller, area)] as const
async function measurementsOf<T extends GroupMeasurementView | null>({ runtime, area }: Ctx, all: readonly T[]): Promise<Array<z.input<typeof Measurement> | (null extends T ? null : never)>> {
  const maker = await makersIn(runtime, area, all.map((one) => one?.madeBy ?? null))
  return all.map((one) => {
    if (one === null) return null as never
    const { madeBy, madeAt, bases, ...row } = one
    return { ...row, bases: [...bases], madeBy: maker(madeBy), at: madeAt }
  })
}
const measurementOf = async (ctx: Ctx, one: GroupMeasurementView): Promise<z.input<typeof Measurement>> => (await measurementsOf(ctx, [one]))[0]!
type View = Awaited<ReturnType<Ctx['runtime']['basesAsOne']['desk']['choosing']>>
async function choosingOf({ runtime, area }: Ctx, { changed, ...view }: View): Promise<z.input<typeof Choosing>> {
  const by = changed && { kind: 'person' as const, id: changed.by }
  const maker = await makersIn(runtime, area, [by])
  return { ...view, changed: changed && by && { by: maker(by), at: changed.at } }
}

export const knowledgeGroupRoutes = [
  route({
    id: 'knowledge_groups.list',
    method: 'GET',
    path: GROUPS,
    who,
    feature,
    summary: 'The knowledge bases that are searched as one: all that carry a label, and those that a package names together. Only with the bases in which the caller searches or whose documents they change.',
    params: AreaPath,
    answer: z.object({
      timeZone: z.string(),
      /** All in which the caller searches or whose documents they change, by their titles. */
      bases: z.array(z.object({ id: z.string(), title: z.string(), maySearch: z.boolean(), /** Say which part answers a question. */ mayChange: z.boolean(), /** Change what it says about itself, and see what another person finds. */ maySet: z.boolean() })),
      groups: z.array(z.object({
        /** Null: a package names these bases one by one. */
        label: z.string().nullable(),
        bases: z.array(z.string()),
        /** The packages that search them as one. */
        packages: z.array(z.object({ name: z.string(), title: z.string() })),
      })),
    }),
    async handle(ctx) {
      const { groups, ...rest } = await asked(ctx.runtime.basesAsOne.desk.groups(...inside(ctx)))
      return { ...rest, groups: groups.map(({ place: _, ...group }) => group) }
    },
  }),
  route({
    id: 'knowledge_groups.search',
    asks: true,
    method: 'POST',
    path: `${GROUPS}/search`,
    who,
    feature,
    summary: 'What an agent would find in several knowledge bases that it searches as one: which of them were chosen for the question and why, what each of them gave, and the parts of all in one order. A base in which the caller may not search is not asked and not named.',
    params: AreaPath,
    body: z.strictObject({
      in: Group,
      question: Question,
      /** Left out: as the settings of each base say it. */
      by: z.enum(SEARCH_WAYS).optional(),
      /** Left out: as many as the base gives that gives the most. */
      limit: z.int().min(1).max(50).optional(),
      /** Of these bases another version than the one that answers: `{"refund-rules": 3}`. */
      versions: z.record(BaseId, z.int().min(1).max(2_147_483_647)).optional(),
      /** What somebody else finds: `{"person": "<id>"}`, in the bases that the caller owns, and for an administrator in all. `nobody`: an agent that works for no person. */
      as: z.union([z.literal('nobody'), z.strictObject({ person: Id })], { error: 'is not "nobody", and no person such as {"person": "<id>"}' }).optional(),
      /** Only documents that fit, beside the conditions of the settings: as the read of a package has them. */
      where: changedSettings.shape.where.optional(),
      ...AgeOfSearch,
      /** As somebody searches who decides with it: each document gives its best part first. */
      isForDecision: z.boolean().default(false),
    }),
    answer: z.object({
      chosen: z.object({
        /** `all`: every base, or as many as are asked at once. `meaning`, `model`: those that fit best. */
        by: z.enum(['all', 'meaning', 'model']),
        /** With `all`: why nobody has chosen, such as `no_model`, `away`, `late`, `kept` or `no_money`. Null: there are no more than are asked anyway. */
        why: z.string().nullable(),
        /** The model that has chosen, or that has compared the meaning. */
        model: z.string().nullable(),
        ms: z.int(),
      }),
      /** Those that were asked first, the best one first. */
      bases: z.array(BaseForQuestion),
      /** What an agent gets, the best part first. */
      parts: z.array(FoundHere),
      /** So many parts of all bases fit, each text once. */
      found: z.int(),
      /** There is more than this. */
      more: z.boolean(),
      /** They made room for others, because a better part says nearly the same. */
      alike: z.array(FoundHere),
      /** The model that has read the best parts of all bases again. Null: nobody has. */
      sortedBy: z.string().nullable(),
      /** Why they were not read again, although the area has a model for it: `away`, `late`, `kept`. */
      notSorted: z.string().nullable(),
      /** Of a search as somebody else: the titles of the sources whose documents have the rights of their system. Of those the caller sees only what they may read there themselves. */
      onlyOwn: z.array(z.string()),
      ms: z.int(),
    }),
    errors: ['conflict', 'unavailable'],
    async handle(ctx) {
      const { in: group, question, by, limit: most, versions, as, where, age, ageAsRead, isForDecision } = ctx.body
      const { chosen, bases, parts, alike, ms, ...found } = await asked(ctx.runtime.basesAsOne.searching.search(...inside(ctx), group, {
        question, signal: ctx.request.signal, isForDecision, ...askedAge({ age, ageAsRead }), ...(by !== undefined && { by }), ...(most !== undefined && { limit: most }), ...(versions && { versions }), ...(as !== undefined && { as }),
        ...(where && { where: fixedConditions(where, dayOf(ctx.runtime.clock.now(), timeZoneOf(ctx.runtime, ctx.area))) }),
      }))
      const shown = (all: typeof parts): Array<z.input<typeof FoundHere>> => all.map(({ base, alsoInBases, ...part }) => ({ ...foundOf(part), base, alsoInBases }))
      return { ...found, chosen: { ...chosen, ms: Math.round(chosen.ms) }, bases: bases.map(({ without, ...base }) => ({ ...base, withoutMeaning: without })), parts: shown(parts), alike: shown(alike), ms: Math.round(ms) }
    },
  }),
  route({
    id: 'knowledge_groups.choosing',
    method: 'GET',
    path: `${GROUPS}/choosing`,
    who,
    feature,
    summary: 'How the knowledge bases of this area are chosen when more than four are searched as one, and what that costs.',
    params: AreaPath,
    answer: Choosing,
    async handle(ctx) {
      // which models there are says a setting, and it can have been changed at another copy
      await ctx.runtime.areaSettings.look()
      return choosingOf(ctx, await asked(ctx.runtime.basesAsOne.desk.choosing(...inside(ctx))))
    },
  }),
  route({
    id: 'knowledge_groups.set_choosing',
    method: 'PUT',
    path: `${GROUPS}/choosing`,
    who: { kind: 'roles', roles: ['administrator'] },
    feature,
    summary: 'Says for the whole area whether the meaning of the descriptions chooses the knowledge bases or a model, and how much that model may cost on one day. When the money is used up or the model is away, all of them are asked, up to 20 at once, and each answer says why.',
    params: AreaPath,
    body: z.strictObject({ by: z.enum(CHOOSING), mostUsd: z.number().min(0.01).max(1_000).default(1), /** `seen` of the answer that the caller has looked at. */ seen: z.string().max(64).optional() }),
    answer: Choosing,
    errors: ['conflict'],
    handle: async (ctx) => choosingOf(ctx, await asked(ctx.runtime.basesAsOne.desk.setChoosing(...inside(ctx), { by: ctx.body.by, mostUsd: String(ctx.body.mostUsd) }, ctx.body.seen))),
  }),
  route({
    id: 'knowledge_groups.days',
    method: 'GET',
    path: `${GROUPS}/days`,
    who,
    feature,
    summary: 'How much the age of a document counts in each of these knowledge bases, and how many of its documents have a day by which it can count: of the version that answers, and only of the documents that the caller may see.',
    params: AreaPath,
    query: z.object(InAddress).refine(isOne, ONE_OF),
    answer: z.object({ bases: z.array(z.object({ id: z.string(), /** Null: it does not count. */ age: Age.nullable(), /** Null: the documents stand in an index of the company, and nobody has counted them. */ days: Days.nullable(), /** Send it along with `knowledge_bases.set_settings`. Null: the caller may not change how this base is searched. */ seen: z.string().nullable() })) }),
    handle: async (ctx) => ({ bases: await asked(ctx.runtime.basesAsOne.searching.days(...inside(ctx), groupOf(ctx.query))) }),
  }),
  route({
    id: 'knowledge_groups.measured',
    method: 'GET',
    path: `${GROUPS}/measured`,
    who,
    feature,
    summary: 'How often the known questions of these knowledge bases reach the right one: the newest measurement. For whoever changes the documents of all of them; for others `may` is false.',
    params: AreaPath,
    query: z.object(InAddress).refine(isOne, ONE_OF),
    answer: z.object({
      may: z.boolean(),
      /** Known questions of all these bases with a right part. At most 500 of them are asked. */
      questions: z.int(),
      /** It can be open, or not complete. Null: nothing was measured yet. */
      newest: Measurement.nullable(),
      /** The newest complete one, when that is another one. */
      complete: Measurement.nullable(),
    }),
    async handle(ctx) {
      const { newest, complete, ...now } = await asked(ctx.runtime.basesAsOne.measurements.now(...inside(ctx), groupOf(ctx.query)))
      const [one, other] = await measurementsOf(ctx, [newest, complete])
      return { ...now, newest: one ?? null, complete: other ?? null }
    },
  }),
  route({
    id: 'knowledge_groups.measure',
    method: 'POST',
    path: `${GROUPS}/measurements`,
    who,
    feature,
    summary: 'Asks the known questions of these knowledge bases in all of them as one, and each in its own base alone, in the background. While a measurement of the group is open, that one goes on.',
    params: AreaPath,
    body: z.strictObject({
      in: Group,
      /** Asks every question again with these weights of the age in all bases, to compare them. Null: the age does not count. */
      ages: z.array(changedSettings.shape.age.unwrap()).max(MOST_AGES).optional(),
    }),
    answer: Measurement,
    status: 201,
    errors: ['conflict'],
    handle: async (ctx) => measurementOf(ctx, await asked(ctx.runtime.basesAsOne.measurements.start(...inside(ctx), ctx.body.in, ctx.body.ages))),
  }),
  route({
    id: 'knowledge_groups.measurement',
    method: 'GET',
    path: `${GROUPS}/measurements/:id`,
    who,
    feature,
    summary: 'One measurement of several knowledge bases, and what became of each question: which bases were chosen, and at which place the right part was.',
    params: MeasurementPath,
    query: z.object({
      /** `not_asked`: the right base was not among the chosen ones. `missed`: no right part is among the first five. */
      only: z.enum(['all', 'not_asked', 'missed']).default('all'),
      from: z.coerce.number().int().min(0).max(10_000).default(0),
      limit: limit(50, 500),
    }),
    answer: z.object({
      measurement: Measurement,
      questions: z.array(z.object({
        id: Id,
        question: z.string().max(LONGEST_QUESTION),
        /** The base whose known question it is. */
        base: z.string(),
        /** Null: its turn has not come yet. */
        found: z.object({
          /** The chosen bases, the best one first. */
          asked: z.array(z.string()),
          /** Of the first right part, from 1. Null: it is not among those that an agent gets. */
          place: z.int().nullable(),
          alone: z.int().nullable(),
          /** The same with each weight of `ages`. */
          byAge: z.array(z.int().nullable()),
          /** What was missing, such as `choosing: away`. */
          lacks: z.string().nullable(),
          ms: z.int(),
          aloneMs: z.int(),
        }).nullable(),
      })),
      count: z.int(),
    }),
    async handle(ctx) {
      const { only, from, limit: most } = ctx.query
      const { measurement, ...found } = await asked(ctx.runtime.basesAsOne.measurements.questions(...inside(ctx), ctx.params.id, { only, from, limit: most }))
      return { ...found, measurement: await measurementOf(ctx, measurement) }
    },
  }),
  route({
    id: 'knowledge_groups.stop_measuring',
    method: 'POST',
    path: `${GROUPS}/measurements/:id/stop`,
    who,
    feature,
    summary: 'Ends a measurement of several knowledge bases. What was measured by then stays, and says that it is not complete.',
    params: MeasurementPath,
    answer: Measurement,
    handle: async (ctx) => measurementOf(ctx, await asked(ctx.runtime.basesAsOne.measurements.stop(...inside(ctx), ctx.params.id))),
  }),
]
