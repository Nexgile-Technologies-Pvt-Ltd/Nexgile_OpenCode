/**
 * The routes of a project's differences (DFT-1, `SPECS_DIFFERENCE_ROUTES`; docs/specs/drift-checks.md, "Differences").
 * Everyone who can view the project reads them; what an answer needs is checked under the difference's lock (decide.ts).
 * While `specs.drift_differences` is off every route answers 403 `feature_disabled`; nothing is deleted.
 *
 * Which repositories the reader may open is asked at the Git host, where that counts (BRN-4), before a transaction.
 */
import type { OrgTx } from '@nexgile/db'
import type { Difference, SPECS_DIFFERENCE_ROUTES } from '@nexgile/platform-client'
import type { z } from 'zod'
import { decide as mayDo, orgScope, scopesOf } from '../../authz/authorize.ts'
import { compareElsewhere } from '../../automations/offers/routes.ts'
import { envOf } from '../../automations/routes.ts'
import { mergeHosts } from '../../feedback/alarms/merges.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { personScopeCheck } from '../../specs/agent-jobs/person-scope.ts'
import type { SpecsActor } from '../../specs/authz.ts'
import { deputiesNow, standsInFor } from '../../specs/deputies/store.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../../specs/http.ts'
import { namedWords } from '../../specs/named-words.ts'
import { odditiesOn } from '../../specs/open-points/oddities.ts'
import { openPointsEnv } from '../../specs/open-points/routes.ts'
import { openPointsOn } from '../../specs/open-points/service.ts'
import { readerOf } from '../../specs/requirement-sources.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { checksCost, checksNotNow, differenceChecks, keptHosts, switchChecksOn, type ChecksEnv } from './checks.ts'
import { decide, handOver, reopen, takeOverTest, workAgain } from './decide.ts'
import { differencesEnv } from './env.ts'
import { differenceFromSource } from './from-source.ts'
import { lookAfter, lookedAfter } from './looked-after.ts'
import { differenceOverview } from './overview.ts'
import { actionsOf } from './rights.ts'
import { countDifferences, listDifferences, readDifference, type DifferenceRow } from './store.ts'
import { decideTogether } from './together.ts'
import { differencesFor, type DifferenceReader } from './view.ts'
import { differenceWorkEnv, planFor } from './work.ts'

interface Params {
  orgId: string
  projectId: string
}

export function differenceHandlers(deps: AppDeps): Handlers<typeof SPECS_DIFFERENCE_ROUTES> {
  const scopeOf = personScopeCheck({ db: deps.db, git: deps.git })

  /** Runs `use` in one transaction of the caller, with what they may see and do. */
  const asCaller = async <T>(ctx: RequestContext, params: Params, name: string, use: (tx: OrgTx, reader: DifferenceReader) => Promise<T>): Promise<T> => {
    const { userId } = readerOf(ctx.principal)
    traceProject(ctx, params.projectId)
    const actor: SpecsActor = { userId, source: 'person', scopes: scopesOf(ctx.principal) ?? undefined }
    const scope = await scopeOf({ ...params, userId })
    return deps.db.withOrg(
      params.orgId,
      async (tx) => {
        const { actions, isForParts, isGuest } = await actionsOf(tx, actor, params.projectId)
        const away = await standsInFor(tx, userId, params.projectId, deputiesNow(deps, params.orgId))
        return use(tx, { actions, me: [userId, ...away.map((p) => p.userId)], repositories: isForParts || isGuest ? new Set() : (scope?.readable ?? null), isForParts, isGuest })
      },
      { userId, name },
    )
  }
  const one = async (ctx: RequestContext, tx: OrgTx, { projectId, number }: Params & { number: number }, reader: DifferenceReader): Promise<z.input<typeof Difference>> => {
    const row = await readDifference(tx, projectId, number)
    if (!row) throw new ApiError('not_found')
    const { userId } = readerOf(ctx.principal)
    const planOf = async (of: DifferenceRow) => {
      const mayStart = (await mayDo(tx, ctx.principal, 'workspace.create', { orgId: tx.orgId })).allow
      return planFor(tx, differenceWorkEnv(deps), of, { userId, mayStart })
    }
    const mayTakeTests = async () => deps.flags.isEnabled('specs.tests', { orgId: tx.orgId, userId }) && (await mayOnTests(tx, userId, projectId, 'tests.write'))
    const points = openPointsEnv(deps)
    const hasOddities = openPointsOn(points, tx.orgId, userId) && odditiesOn(points, tx.orgId, userId)
    const namedOf = async (at: { documentId: string; anchor: string }) => (await namedWords(tx, readerOf(ctx.principal), { id: at.documentId, projectId }, at.anchor, 1)).map(({ name, quote, at, fileId }) => ({ name, quote, at, fileId }))[0]
    return (await differencesFor(tx, projectId, [row], reader, { planOf, mayTakeTests, namedOf, hasOddities, deputies: differencesEnv(deps).deputies, now: deps.now() }))[0]!
  }
  /** Changes one difference, and answers it as it is then. */
  const change = (ctx: RequestContext, params: Params & { number: number }, name: string, use: (tx: OrgTx, reader: DifferenceReader) => Promise<void>) =>
    asCaller(ctx, params, name, async (tx, reader) => {
      await use(tx, reader)
      return one(ctx, tx, params, reader)
    })

  /** DFT-6: the checks as they are now, for this reader. */
  const checksFor = async (ctx: RequestContext, projectId: string) => {
    const { tx } = orgScope(ctx)
    const { actions } = await actionsOf(tx, { userId: readerOf(ctx.principal).userId, source: 'person', scopes: scopesOf(ctx.principal) ?? undefined }, projectId)
    const checks = await differenceChecks(tx, checksEnv(ctx), projectId, actions.has('project.manage'))
    // SWI-1: it comes by itself only where it is this person's offer of the day
    const offered = checks.offer ? await compare.now(ctx, projectId) : null
    return checks.offer && offered ? { ...checks, offer: { ...checks.offer, isNew: offered.isOffered, number: offered.number } } : checks
  }
  const checksEnv = (ctx: RequestContext): ChecksEnv => ({ automations: envOf(deps, ctx), catalogue: deps.recommendedAutomations, events: specsContext(deps, ctx) })
  const compare = compareElsewhere(deps)
  const hosts = keptHosts(mergeHosts(deps), () => deps.now())
  const manage = { authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: WRITES } as const

  const authz = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' } as const
  const read = { authz, rateLimit: READS, audit: null } as const
  const write = { authz, rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  return {
    'specs.differences.list': {
      ...read,
      handle: (ctx, { params, query }) =>
        asCaller(ctx, params, 'specs.differences.list', async (tx, reader) => {
          const page = await listDifferences(tx, params.projectId, query, reader.me)
          return { items: await differencesFor(tx, params.projectId, page.rows, reader), nextCursor: page.nextCursor }
        }),
    },

    'specs.differences.counts': {
      ...read,
      handle: (ctx, { params }) => asCaller(ctx, params, 'specs.differences.counts', async (tx, reader) => {
        const { codeWrong: _, textWrong: __, ...counts } = await countDifferences(tx, params.projectId, reader.me)
        return counts
      }),
    },

    'specs.differences.overview': {
      ...read,
      handle: (ctx, { params, query }) => asCaller(ctx, params, 'specs.differences.overview', (tx, reader) => differenceOverview(tx, params.projectId, query, reader)),
    },

    'specs.differences.fromSource': {
      // who may confirm the source: `sourceToJudge`
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, difference } = await differenceFromSource(differencesEnv(deps), ctx.principal, actorOf(ctx), params.orgId, params.documentId, params.sourceId, body)
        traceProject(ctx, projectId)
        return difference
      },
    },

    'specs.differences.decideTogether': {
      ...write,
      handle: (ctx, { params, body }) =>
        asCaller(ctx, params, 'specs.differences.decide_together', (tx, reader) => decideTogether(tx, differenceWorkEnv(deps), actorOf(ctx), reader, params.projectId, body)),
    },

    'specs.differences.checks': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => checksFor(ctx, params.projectId),
    },

    'specs.differences.checksCost': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => {
        const { userId } = readerOf(ctx.principal)
        return checksCost({ db: deps.db, hosts, automations: envOf(deps, ctx), catalogue: deps.recommendedAutomations, logger: deps.logger }, { userId }, params.orgId, params.projectId)
      },
    },

    'specs.differences.switchChecksOn': {
      ...manage,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        await switchChecksOn(orgScope(ctx).tx, checksEnv(ctx), actorOf(ctx), params.projectId, body)
        return checksFor(ctx, params.projectId)
      },
    },

    'specs.differences.checksNotNow': {
      ...manage,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await checksNotNow(orgScope(ctx).tx, checksEnv(ctx), actorOf(ctx), params.projectId)
        await compare.notNow(ctx, params.projectId)
        return checksFor(ctx, params.projectId)
      },
    },

    'specs.differences.get': {
      ...read,
      handle: (ctx, { params }) => asCaller(ctx, params, 'specs.differences.get', (tx, reader) => one(ctx, tx, params, reader)),
    },

    'specs.differences.decide': {
      ...write,
      handle: (ctx, { params, body }) =>
        change(ctx, params, 'specs.differences.decide', (tx, reader) => decide(tx, differenceWorkEnv(deps), actorOf(ctx), reader.actions, params.projectId, params.number, body, { points: openPointsEnv(deps), reader: readerOf(ctx.principal) })),
    },

    'specs.differences.handOver': {
      ...write,
      handle: (ctx, { params, body }) =>
        change(ctx, params, 'specs.differences.handOver', (tx, reader) => handOver(tx, differenceWorkEnv(deps), actorOf(ctx), reader.actions, params.projectId, params.number, body)),
    },

    'specs.differences.reopen': {
      ...write,
      handle: (ctx, { params }) =>
        change(ctx, params, 'specs.differences.reopen', (tx, reader) => reopen(tx, differenceWorkEnv(deps), actorOf(ctx), reader.actions, params.projectId, params.number)),
    },

    'specs.differences.work': {
      ...write,
      handle: (ctx, { params }) =>
        change(ctx, params, 'specs.differences.work', (tx, reader) => workAgain(tx, differenceWorkEnv(deps), actorOf(ctx), reader.actions, params.projectId, params.number)),
    },

    'specs.differences.takeTest': {
      ...write,
      handle: (ctx, { params }) => change(ctx, params, 'specs.differences.takeTest', (tx) => takeOverTest(tx, differenceWorkEnv(deps), actorOf(ctx), params.projectId, params.number, params.testId)),
    },

    'specs.differences.lookedAfter': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => lookedAfter(orgScope(ctx).tx, actorOf(ctx), params.documentId.toLowerCase()),
    },

    'specs.differences.lookAfter': {
      // the text of a page may be locked: who looks after it is asked of the project's right to edit pages (looked-after.ts)
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const documentId = params.documentId.toLowerCase()
        await lookAfter(tx, differencesEnv(deps), actorOf(ctx), documentId, body.userId)
        return lookedAfter(tx, actorOf(ctx), documentId)
      },
    },
  }
}
