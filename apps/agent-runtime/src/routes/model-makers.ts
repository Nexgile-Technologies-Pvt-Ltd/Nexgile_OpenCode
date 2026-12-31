/**
 * What a maker of models has for somebody with a key (BLD-1, #2200): the list of its models, and a try of one of them, before anything is saved. For
 * administrators alone, who type the key: no answer, no address and no line of the log ever holds it.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { MODEL_QUESTIONS, type ModelPrices, modelChoice } from '@nexgile/agent-runtime/models'
import { MAKER_IDS } from '@nexgile/agent-spec/model-makers'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import type { LookedAtMaker, MakerModelHere } from '../maker-desk.ts'
import type { Runtime } from '../runtime.ts'
import { settingRefusal } from './area-settings.ts'
import { ConnectionName, Keys, wrongKey } from './model-connections.ts'
import { ModelLine, NotAllowed } from './models.ts'
import { personOf } from './people.ts'

const CHANGES = { feature: 'models', who: { kind: 'roles', roles: ['administrator'], people: true } } as const
/** A long list comes page by page. */
const LOOK_MS = 40_000
/** Five questions, and a model that thinks takes its time. Whoever needs longer saves the connection, and tests it there. */
const TRY_MS = 90_000

/** A connection that nobody has saved, as `models.save_connection` takes it. */
const Unsaved = z.strictObject({
  /** The name that it is going to have. */
  name: ConnectionName,
  /** As the settings file writes it, with `stored` in place of its key. */
  value: z.record(z.string(), z.unknown()),
  /** For this question alone: nothing of it is kept. */
  keys: Keys,
})
/** In US dollars for a million tokens. */
const Rates = { input: z.string(), output: z.string(), cacheRead: z.string(), cacheWrite: z.string(), above: z.array(z.object({ inputTokens: z.number(), input: z.string(), output: z.string(), cacheRead: z.string(), cacheWrite: z.string() })) }
const Problem = z.object({ code: z.string(), message: z.string() })

export const ModelOfMaker = z.object({
  /** The name that is sent. */
  model: z.string(),
  title: z.string().nullable(),
  /** Null, here and below: nobody says it. */
  reads: z.number().nullable(),
  answers: z.number().nullable(),
  tools: z.boolean().nullable(),
  shape: z.boolean().nullable(),
  pictures: z.boolean().nullable(),
  /** The price with which this Runtime counts. `source`: who says it, and when somebody read it. */
  price: z.object({ input: z.string(), output: z.string(), source: z.object({ day: z.string(), page: z.string() }).nullable() }).nullable(),
  /** What the maker says today, where that is another price, or the only one. Whoever takes the model into a role can write it there. */
  now: z.object(Rates).nullable(),
  /** The last day on which it answers. */
  ends: z.string().nullable(),
  /** The maker says that it is there for tries, and can go without a word. */
  onlyTries: z.boolean(),
  /** The list of this Runtime has it: then sizes and prices are from there. */
  isKnown: z.boolean(),
  notAllowed: NotAllowed.nullable(),
})
const LookedAt = z.object({
  /** `no_list`: the maker gives none, and these are the ones that the list of this Runtime has. `not_allowed`: the rules of the organisation forbid it, so nothing was sent. */
  state: z.enum(['list', 'no_list', 'not_allowed', 'failed']),
  maker: z.enum(MAKER_IDS).nullable(),
  /** Today in the area. */
  today: z.string().nullable(),
  /** Why there is no list, in the words of the maker. */
  problem: Problem.nullable(),
  notAllowed: NotAllowed.nullable(),
  models: z.array(ModelOfMaker),
  /** So many more of the list make no texts. */
  others: z.number(),
  /** Not cut. */
  isWhole: z.boolean(),
  /** The maker gives its list only to somebody with a key. Without that, a wrong key is found out by a try. */
  provesKey: z.boolean(),
})

const shownPrice = (prices: ModelPrices | null, source: MakerModelHere['source']): z.input<typeof ModelOfMaker>['price'] => prices && { input: prices.input, output: prices.output, source }
const shownModel = ({ model, title, contextTokens, maxOutputTokens, tools, shape, sees, prices, source, now, ends, onlyTries, isKnown, notAllowed }: MakerModelHere): z.input<typeof ModelOfMaker> => ({
  model, title, reads: contextTokens, answers: maxOutputTokens, tools, shape, pictures: sees, price: shownPrice(prices, source), now: now && { ...now, above: [...now.above] }, ends, onlyTries, isKnown, notAllowed,
})
const NOTHING = { today: null, problem: null, notAllowed: null, models: [], others: 0, isWhole: true, provesKey: false }
function shown(looked: LookedAtMaker): z.input<typeof LookedAt> {
  const { maker } = looked
  if (looked.kind === 'not_allowed') return { ...NOTHING, state: 'not_allowed', maker, notAllowed: looked.notAllowed }
  const { answer, today } = looked
  if (answer.kind === 'failed') return { ...NOTHING, state: 'failed', maker, today, problem: { code: answer.code, message: answer.message } }
  const models = answer.models.map(shownModel)
  return answer.kind === 'no_list' ? { ...NOTHING, state: 'no_list', maker, today, problem: { code: 'no_list', message: answer.message }, models } : { ...NOTHING, state: 'list', maker, today, models, others: answer.others, isWhole: answer.isWhole, provesKey: answer.provesKey }
}
function said(runtime: Runtime, area: string, connection: string, by: string, looked: LookedAtMaker): z.input<typeof LookedAt> {
  const answer = shown(looked)
  runtime.log.info('maker_looked_at', { area, connection, by, maker: answer.maker, state: answer.state, models: answer.models.length, ...(answer.problem && { code: answer.problem.code }) })
  return answer
}
const within = (request: Request): AbortSignal => AbortSignal.any([request.signal, AbortSignal.timeout(LOOK_MS)])

export const modelMakerRoutes = [
  route({
    ...CHANGES,
    id: 'models.look_at_maker',
    method: 'POST',
    path: '/api/v1/areas/:area/models/look',
    summary: 'Asks a maker of models which ones it has, for a connection that nobody has saved, with sizes and prices from the list of this Runtime. The key is used for this question alone and goes in a header to the address of the connection. Nothing is saved. What the rules of the organisation forbid is not asked.',
    body: Unsaved,
    answer: LookedAt,
    async handle({ runtime, request, area, caller, body: { value, ...body } }) {
      const looked = await runtime.makers.look(area, { ...body, value: value as JsonObject }, within(request))
      if (looked.kind === 'wrong_key') throw wrongKey(looked.part, looked.message)
      if (looked.kind === 'refused') throw settingRefusal(looked)
      return said(runtime, area, body.name, personOf(caller).id, looked)
    },
  }),
  route({
    ...CHANGES,
    id: 'models.look_again',
    method: 'POST',
    path: '/api/v1/areas/:area/models/connections/:connection/look',
    summary: 'Asks the maker behind a connection of the area which models it has now, with the key that the connection has.',
    params: z.object({ area: z.string(), connection: ConnectionName }),
    answer: LookedAt,
    async handle({ runtime, request, area, caller, params: { connection } }) {
      const looked = await runtime.makers.lookAgain(area, connection, within(request))
      if (!looked) throw new HttpError('not_found', 'The area has no such connection to models.')
      return said(runtime, area, connection, personOf(caller).id, looked)
    },
  }),
  route({
    ...CHANGES,
    id: 'models.try_model',
    method: 'POST',
    path: '/api/v1/areas/:area/models/try-unsaved',
    summary: 'Asks one model of a connection that nobody has saved the questions of a test: whether it answers, calls a tool, answers in a shape, reads a picture, and sends its words while it writes them. Nothing of a case is in them. It costs a few tokens at the maker. The key is used for this alone, and nothing is saved.',
    body: Unsaved.extend({ chosen: modelChoice.pick({ model: true, prices: true, contextTokens: true, maxOutputTokens: true, sees: true }) }),
    answer: z.object({
      /** `too_long`: it did not end in time. A connection that is saved can be tested for longer. */
      state: z.enum(['over', 'too_long', 'not_allowed']),
      notAllowed: NotAllowed.nullable(),
      /** Why it does no work at all. */
      problem: Problem.nullable(),
      ms: z.number().nullable(),
      /** The one that the maker names. */
      version: z.string().nullable(),
      /** Of all questions together, in US dollars. Null: nobody knows the price. */
      costUsd: z.string().nullable(),
      lines: z.array(ModelLine.omit({ at: true })),
    }),
    async handle({ runtime, request, area, caller, body: { value, chosen, ...body } }) {
      const answer = await runtime.makers.try(area, { ...body, value: value as JsonObject }, { ...chosen, thinking: 'off' }, { gone: request.signal, within: TRY_MS })
      if (answer.kind === 'wrong_key') throw wrongKey(answer.part, answer.message)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      const first = answer.kind === 'tried' ? answer.tried.first : null
      const problem = first?.kind === 'failed' ? { code: first.code, message: first.message } : null
      runtime.log.info('maker_tried', { area, connection: body.name, model: chosen.model, by: personOf(caller).id, state: answer.kind, ...(problem && { code: problem.code }) })
      const none = { notAllowed: null, problem: null, ms: null, version: null, costUsd: null, lines: [] }
      if (answer.kind === 'too_long') return { ...none, state: 'too_long' as const }
      if (answer.kind === 'not_allowed') return { ...none, state: 'not_allowed' as const, notAllowed: answer.notAllowed }
      const { firstMs, costUsd, lines } = answer.tried
      return { ...none, state: 'over' as const, problem, ms: firstMs, version: first?.model?.version ?? null, costUsd, lines: MODEL_QUESTIONS.flatMap((question) => (lines[question] ? [{ question, ...lines[question] }] : [])) }
    },
  }),
]
