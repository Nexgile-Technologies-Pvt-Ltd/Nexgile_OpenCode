/**
 * The routes that a Runtime in a customer's network calls (STU-12, `STUDIO_LINK_ROUTES`). Nobody is signed in: the first takes a one-time
 * code, and each of the others is signed with the Runtime's own key, which `StudioLinkService.signedIn` checks before a body is read. What
 * a Runtime may do ends at itself: it hears of its own orders, and of the releases and the rules of its organisation, and of nothing else. Only the test
 * Runtime of ours, which an operator marks as such, gets the drafts that other organisations try in it (ours.ts).
 *
 * How often one may call is counted for its address before the signature is looked at, and for the Runtime after it.
 */
import { OrderProgress, StudioLinkAgents, StudioLinkAnswer, StudioLinkAsk, StudioLinkCase, StudioLinkCaseSet, StudioLinkNow, StudioLinkNumbers, StudioLinkPair, StudioLinkSources, StudioLinkSourceTables, StudioLinkUse, StudioLinkProofDays, StudioLinkTestsWanted } from '@nexgile/agent-spec/studio-link'
import type { STUDIO_LINK_ROUTES } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { readJson, signedBytes } from '../../signed-link/body.ts'
import type { SignedIn } from './link-service.ts'

/** Codes tried from one address, and from all together. A code has 80 bits and lives 15 minutes, so this is about noise. */
export const PAIRS_PER_ADDRESS_MINUTE = 10
export const PAIRS_PER_MINUTE = 300
/** A program asks twice a minute when nothing happens, and at once again after an answer. Many Runtimes can stand behind one address. */
export const LINK_REQUESTS_PER_ADDRESS_MINUTE = 6_000
export const LINK_REQUESTS_PER_MINUTE = 600

const OWN_ROWS = 'studio/runtimes writes studio.runtime.paired in the transaction of the change'
const NOTHING = 'the Runtime tells how it is and gets its orders; who ordered something has an audit row of their own (studio.runtime.ordered)'
const CASES = 'studio/case-tests writes studio.case_test.came in the transaction of the change'
const CASE_SETS = 'studio/tests/runs writes studio.tests.set_came in the transaction of the last part'
const TESTS = 'studio/runtimes writes studio.runtime.ordered in the transaction of the order'
const PATH = '/api/v1/studio-link'
const FILE = 'application/octet-stream'

const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> => new Blob([bytes as Uint8Array<ArrayBuffer>]).stream()

export function studioLinkHandlers(deps: AppDeps): Handlers<typeof STUDIO_LINK_ROUTES> {
  const link = deps.studioLink
  const signed = { authz: async () => 'allow' as const, rateLimit: { key: 'ip', limit: LINK_REQUESTS_PER_ADDRESS_MINUTE, windowSeconds: 60 }, audit: { none: NOTHING } } as const

  async function signedIn(ctx: RequestContext, method: string, path: string): Promise<SignedIn> {
    const me = await link.signedIn(ctx.headers, method, `${PATH}${path}`)
    const hit = await deps.rateLimitStore.hit(`studio_link.requests:${me.runtimeId}`, me.isOurs ? LINK_REQUESTS_PER_ADDRESS_MINUTE : LINK_REQUESTS_PER_MINUTE, 60)
    if (hit.allowed) return me
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route: 'studio_link' })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
  const bodyOf = async <T extends z.ZodType>(me: SignedIn, stream: ReadableStream<Uint8Array> | undefined, shape: T) => readJson(await signedBytes(stream, me.digest, () => link.wrongBody()), shape)

  return {
    'studioLink.pair': {
      authz: { public: "the program in the customer's network has no account: the one-time code that an Owner or Admin made is its right" },
      rateLimit: [
        { key: 'ip', limit: PAIRS_PER_ADDRESS_MINUTE, windowSeconds: 60 },
        { key: 'global', limit: PAIRS_PER_MINUTE, windowSeconds: 60 },
      ],
      audit: { none: OWN_ROWS },
      handle: async (ctx, { bodyStream }) => link.pair(readJson(new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer()), StudioLinkPair), ctx.clientIp),
    },
    'studioLink.ask': {
      ...signed,
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/ask')
        return { ...(await link.ask(me, await bodyOf(me, bodyStream, StudioLinkAsk), ctx.signal)) }
      },
    },
    'studioLink.numbers': {
      ...signed,
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/numbers')
        return { ...(await link.numbers(me, await bodyOf(me, bodyStream, StudioLinkNumbers))) }
      },
    },
    'studioLink.agents': {
      ...signed,
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/agents')
        return { ...(await link.agents(me, await bodyOf(me, bodyStream, StudioLinkAgents))) }
      },
    },
    'studioLink.now': {
      ...signed,
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/now')
        return { ...(await link.now(me, await bodyOf(me, bodyStream, StudioLinkNow))) }
      },
    },
    'studioLink.proofs': {
      ...signed,
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/proofs')
        return { ...(await link.proofs(me, await bodyOf(me, bodyStream, StudioLinkProofDays))) }
      },
    },
    'studioLink.use': {
      ...signed,
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/use')
        return { ...(await link.use(me, await bodyOf(me, bodyStream, StudioLinkUse))) }
      },
    },
    'studioLink.sources': {
      ...signed,
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/sources')
        return { ...(await link.sources(me, await bodyOf(me, bodyStream, StudioLinkSources))) }
      },
    },
    'studioLink.sourceTables': {
      ...signed,
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/source-tables')
        return { ...(await link.sourceTables(me, await bodyOf(me, bodyStream, StudioLinkSourceTables))) }
      },
    },
    'studioLink.cases': {
      ...signed,
      audit: { none: CASES },
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/cases')
        return { ...(await link.cases(me, await bodyOf(me, bodyStream, StudioLinkCase))) }
      },
    },
    'studioLink.caseSets': {
      ...signed,
      audit: { none: CASE_SETS },
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/case-sets')
        return { ...(await link.caseSets(me, await bodyOf(me, bodyStream, StudioLinkCaseSet))) }
      },
    },
    'studioLink.tests': {
      ...signed,
      audit: { none: TESTS },
      async handle(ctx, { bodyStream }) {
        const me = await signedIn(ctx, 'POST', '/tests')
        return { ...(await link.tests(me, await bodyOf(me, bodyStream, StudioLinkTestsWanted))) }
      },
    },
    'studioLink.release': {
      ...signed,
      async handle(ctx, { params }) {
        const me = await signedIn(ctx, 'GET', `/releases/${params.digest}`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { body: streamOf(await link.release(me, params.digest)), contentType: FILE }
      },
    },
    'studioLink.contentRules': {
      ...signed,
      async handle(ctx, { params }) {
        const me = await signedIn(ctx, 'GET', `/content-rules/${params.digest}`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { body: streamOf(await link.contentRules(me, params.digest)), contentType: FILE }
      },
    },
    'studioLink.mailDesign': {
      ...signed,
      async handle(ctx, { params }) {
        const me = await signedIn(ctx, 'GET', `/mail-designs/${params.digest}`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { body: streamOf(await link.mailDesign(me, params.digest)), contentType: FILE }
      },
    },
    'studioLink.package': {
      ...signed,
      async handle(ctx, { params }) {
        const me = await signedIn(ctx, 'GET', `/orders/${params.orderId}/package`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { body: streamOf(await link.package(me, params.orderId)), contentType: FILE }
      },
    },
    'studioLink.file': {
      ...signed,
      async handle(ctx, { params }) {
        const me = await signedIn(ctx, 'GET', `/orders/${params.orderId}/files/${params.fileId}`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { body: await link.file(me, params.orderId, params.fileId), contentType: FILE }
      },
    },
    'studioLink.progress': {
      ...signed,
      async handle(ctx, { params, bodyStream }) {
        const me = await signedIn(ctx, 'POST', `/orders/${params.orderId}/progress`)
        await link.progress(me, params.orderId, await bodyOf(me, bodyStream, OrderProgress))
        return {}
      },
    },
    'studioLink.answer': {
      ...signed,
      async handle(ctx, { params, bodyStream }) {
        const me = await signedIn(ctx, 'POST', `/orders/${params.orderId}/answer`)
        await link.answer(me, params.orderId, await bodyOf(me, bodyStream, StudioLinkAnswer))
        return {}
      },
    },
  }
}
