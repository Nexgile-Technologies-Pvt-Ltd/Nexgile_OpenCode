/**
 * USE-10 (#2474): the routes of Ask (schemas: `@nexgile/platform-client` schemas/company-map-ask.ts). Whoever has `data.ask` asks, and only the sources that are open for them; the
 * list holds their own questions alone. A program of theirs asks in the same way (USE-2 #2466): `companyMap.ask` takes their sign-in of a computer and a token of theirs. Each question to a source is in its record and in the audit log as from a chat (`data.asked`), so nothing is written a second time here.
 */
import type { OrgTx } from '@nexgile/db'
import { MAP_ASK_LIMITS, type MAP_ASK_ROUTES, type MAP_PLACE_ROUTES, type MapAskLine } from '@nexgile/platform-client'
import { isServiceToken } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { mayGoOn } from '../../cowork/code-questions/may-go-on.ts'
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import { actingPerson } from '../../http/acting.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment } from '../../http/moments.ts'
import { chatConnection } from '../../modules/ai-settings/cowork.ts'
import { askTheMap } from './answer.ts'
import { mayComeWithAToken, placesToAsk } from './places.ts'
import { type Asker, firstExamples, sourcesFor } from './sources.ts'
import * as asked from './store.ts'

/** An empty line says that the answer goes on, before a proxy gives up. */
const PULSE_MS = 10_000
const CLOSED_FOR_TOKENS = 'An administrator of the organisation keeps other programs out of the company map, so a token asks nothing in words. In the app, and in our own program after nexgile login cloud, you can ask.'
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

type Routes = typeof MAP_ASK_ROUTES & typeof MAP_PLACE_ROUTES

/** The person of a sign-in or of a token of theirs. */
const personOf = (ctx: RequestContext): string => {
  const { principal } = ctx
  return principal.kind === 'oauth' || (principal.kind === 'api_token' && !isServiceToken(principal)) ? principal.userId : actingPerson(ctx)
}
const conflict = (message: string) => new ApiError('conflict', message, { details: { reason: 'id_taken' } })
export const encodeCursor = (at: Date, id: string): string => Buffer.from(JSON.stringify([at.toISOString(), id]), 'utf8').toString('base64url')
export function decodeCursor(cursor: string | undefined): { at: string; id: string } | undefined {
  if (cursor === undefined) return undefined
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (isMoment(at) && typeof id === 'string' && UUID.test(id)) return { at, id }
  } catch {
    // said below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

export function mapAskHandlers(deps: AppDeps, env: DataEnv = dataEnv(deps)): { [Id in keyof Routes]: HandlerDef<Routes[Id]> } {
  const authz = { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
  const inOrg = <T>(ctx: RequestContext, orgId: string, name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return deps.db.withOrg(orgId, run, { userId: personOf(ctx), name: `map_ask.${name}` })
  }
  const askerOf = (ctx: RequestContext): Asker => ({ userId: personOf(ctx), manages: memberAllows(ctx.org!.standing, 'data.manage') })
  /** Nobody waits for it, and it is their own: what the source was asked stays in its record. */
  const forgets = { authz, rateLimit: { key: 'user', limit: 60, windowSeconds: 60 }, audit: { none: 'a person takes away their own words; what a source was asked stays in its record (data.asked)' } } as const

  return {
    'companyMap.places': {
      authz: async ({ principal: { kind } }) => (kind === 'user' || kind === 'oauth' || kind === 'api_token' ? 'allow' : 'deny'), rateLimit: { key: 'user', limit: 120, windowSeconds: 60 }, audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return placesToAsk(deps, env, ctx)
      },
    },
    'companyMap.ask.start': {
      authz: { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      async handle(ctx, { params: { orgId } }) {
        const { standing } = ctx.org!
        const may = { connect: memberAllows(standing, 'data.manage'), setModel: memberAllows(standing, 'org.update') }
        const nothing = { may, sources: [], examples: [] }
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!memberAllows(standing, 'data.ask')) return { waits: 'right', ...nothing }
        if (!env.isOn(orgId)) return { waits: 'off', ...nothing }
        const asker = askerOf(ctx)
        return inOrg(ctx, orgId, 'start', async (tx) => {
          const at = new Date(deps.now())
          const { sources, waiting } = await sourcesFor(tx, asker, '', at)
          if (sources.length === 0) return { waits: waiting > 0 ? ('ready' as const) : ('source' as const), ...nothing }
          const hasModel = (await chatConnection(tx, undefined, { userId: asker.userId })) !== null
          return { waits: hasModel ? null : ('model' as const), may, sources: sources.map(({ row }) => ({ name: row.name, about: row.about })), examples: await firstExamples(tx, asker, sources, at) }
        })
      },
    },
    'companyMap.ask': {
      // each asks a model several times and a source of a customer twice
      authz, rateLimit: { key: 'user', limit: 20, windowSeconds: 60 }, audit: { none: 'every question to a source is written there with what became of it (data.asked); its words are its person\'s alone' },
      async handle(ctx, { params: { orgId }, body }) {
        // whoever made the token of a service does not ask, and it has no rights of its own by which a source would be opened
        if (isServiceToken(ctx.principal)) throw new ApiError('forbidden', 'The token of a service asks no question in words: it has no person whose sources would be open for it. Use a token of a person, or one that asks numbers (company_map:ask).', { details: { reason: 'no_person' } })
        const asker = askerOf(ctx)
        const { id, question, follows, timeZone = 'UTC', modelId, rules } = body
        await inOrg(ctx, orgId, 'check', async (tx) => {
          if (ctx.principal.kind === 'api_token' && !(await mayComeWithAToken(tx))) throw new ApiError('forbidden', CLOSED_FOR_TOKENS, { details: { reason: 'closed' } })
          const row = await asked.askedById(tx, id)
          if (question === undefined) {
            // one of somebody else is not there, like one that nobody has
            if (row?.personId !== asker.userId) throw new ApiError('not_found', 'You have no question with this id any more.')
            return
          }
          if (row && (row.personId !== asker.userId || row.follows !== follows)) throw conflict('Another question has this id.')
          if (!row && follows !== null && (await asked.chainOf(tx, asker.userId, follows)).length === 0) throw new ApiError('not_found', 'The question that this one goes on from is not there any more.', { details: { reason: 'before' } })
        })
        ctx.responseHeaders.set('X-Accel-Buffering', 'no')
        const gone = new AbortController()
        const encoder = new TextEncoder()
        return {
          contentType: 'application/x-ndjson',
          body: new ReadableStream<Uint8Array>({
            async start(controller) {
              const write = (line: string) => { if (!gone.signal.aborted) controller.enqueue(encoder.encode(`${line}\n`)) }
              const pulse = setInterval(() => write(''), PULSE_MS)
              try {
                await askTheMap(deps, env, {
                  orgId, ...asker, id, question, follows, timeZone, modelId, rules,
                  mayGoOn: () => mayGoOn(deps, ctx.principal, orgId, 'data.ask'), signal: AbortSignal.any([ctx.signal, gone.signal]), emit: (line: MapAskLine) => write(JSON.stringify(line)),
                })
              } finally {
                clearInterval(pulse)
                if (!gone.signal.aborted) controller.close()
              }
            },
            cancel: () => gone.abort(),
          }),
        }
      },
    },
    'companyMap.ask.questions': {
      authz, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: (ctx, { params: { orgId }, query }) => inOrg(ctx, orgId, 'questions', async (tx) => {
        const after = decodeCursor(query.cursor)
        const found = await asked.pageOfAsked(tx, { personId: actingPerson(ctx), limit: query.limit + 1, ...(query.query ? { query: query.query } : {}), ...(after ? { after } : {}) })
        const rows = found.slice(0, query.limit)
        const words = (text: string) => text.slice(0, MAP_ASK_LIMITS.questionChars)
        return {
          items: rows.map(({ id, question, before, state, createdAt }) => ({ id, question: words(question), follows: before && { id: before.id, question: words(before.question) }, result: state === 'running' || state === 'failed' ? null : state, at: createdAt.toISOString() })),
          nextCursor: found.length > query.limit ? encodeCursor(rows.at(-1)!.createdAt, rows.at(-1)!.id) : null,
        }
      }),
    },
    'companyMap.ask.forgetAll': { ...forgets, handle: (ctx, { params: { orgId } }) => inOrg(ctx, orgId, 'forget_all', async (tx) => ({ forgotten: await asked.forgetAsked(tx, actingPerson(ctx)) })) },
    'companyMap.ask.forget': {
      ...forgets,
      handle: (ctx, { params: { orgId, questionId } }) => inOrg(ctx, orgId, 'forget', async (tx) => {
        const forgotten = await asked.forgetAsked(tx, actingPerson(ctx), questionId)
        // one of somebody else is not there, like one that nobody has
        if (forgotten === 0) throw new ApiError('not_found', 'You have no question with this id any more.')
        return { forgotten }
      }),
    },
  }
}
