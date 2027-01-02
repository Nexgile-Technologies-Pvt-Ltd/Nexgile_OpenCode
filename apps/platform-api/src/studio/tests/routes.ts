/**
 * The routes of a project's tests (EVL-4, `STUDIO_TESTS_ROUTES`; docs/agents/test-sets.md). Every member sees the page, and the cases that
 * are not locked. Owners, Admins and Editors add cases. Who may approve in Studio (Owners, Admins and the members they let) decides who was
 * right, locks cases and reads the locked ones.
 *
 * Sets out of real runs and saved sets (EVA-6, ./runs) stand behind the switch `studio.gaps.qua`. Whoever may change the package proposes to take
 * decided runs into the project, and somebody else who may approve accepts it.
 */
import { personalSpaceAllows, type STUDIO_TESTS_ROUTES } from '@nexgile/platform-client'
import { AuthzRefusal, orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { allowsInProject } from '../../authz/studio-project.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { runExportFileName } from '../../testing/run-csv.ts'
import { studioEnv } from '../env.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { noProjectRight } from '../rights.ts'
import { keepSaved, lookSaved, saveSet } from './runs/files.ts'
import { acceptSet, askForSet, changeOf, declineSet, takeBackAsk } from './runs/service.ts'
import { casesOf, createSet, decide, keepPast, lock, lookPast, makeAgain, removeSet, testFiles, testsOf, updateSet, withRelease } from './service.ts'

/** Each of them reads the whole package. */
const PAGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A file of 10,000 rows works for seconds. A person who maps its columns looks again after each choice. */
const FILES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const DECIDE = { action: 'studio.entry.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioTestsHandlers(deps: AppDeps): Handlers<typeof STUDIO_TESTS_ROUTES> {
  const env = { ...studioEnv(deps), notifier: deps.notifier }
  /** Whether the caller may read locked cases. */
  const readsLocked = (ctx: RequestContext): boolean => allowsInProject(standingIn(ctx), 'studio.entry.approve') && personalSpaceAllows('studio.entry.approve')

  return {
    'studio.tests.get': {
      authz: VIEW, rateLimit: PAGES, audit: null,
      handle: (ctx, { params }) => testsOf(orgScope(ctx).tx, params.projectId, readsLocked(ctx)),
    },
    'studio.tests.make': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => makeAgain(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body.base),
    },
    'studio.tests.files': {
      authz: VIEW, rateLimit: PAGES, audit: { none: 'reading the locked cases writes studio.tests.locked_read; reading the others changes nothing' },
      handle(ctx, { params, query }) {
        const hasLocked = query.part !== 'open'
        if (hasLocked && !readsLocked(ctx) && memberAllows(standingIn(ctx), 'studio.entry.approve')) throw noProjectRight('studio.entry.approve', params.projectId)
        if (hasLocked && !readsLocked(ctx)) throw new AuthzRefusal('studio.entry.approve', 'role', 'forbidden', { message: 'These cases are locked. Only Owners, Admins and Studio approvers read them, so that the people who improve the agent do not know them.' })
        return testFiles(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, query.part)
      },
    },
    'studio.tests.createSet': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => createSet(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body),
    },
    'studio.tests.updateSet': {
      authz: DECIDE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        // what was said while the switch was on goes on, and can be taken back
        if (body.allWithRelease && !deps.flags.isEnabled('studio.gaps.qua', { orgId: params.orgId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'studio.gaps.qua' } })
        return updateSet(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId, body)
      },
    },
    'studio.tests.deleteSet': {
      authz: DECIDE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await removeSet(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId)
        return undefined
      },
    },
    'studio.tests.lookPast': {
      authz: EDIT, rateLimit: FILES, audit: { none: 'reads a file and stores nothing of it' },
      handle: (ctx, { params, body }) => lookPast(orgScope(ctx).tx, params.projectId, params.setId, body),
    },
    'studio.tests.keepPast': {
      authz: EDIT, rateLimit: FILES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => keepPast(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId, body),
    },
    'studio.tests.cases': {
      authz: VIEW, rateLimit: PAGES, audit: null,
      handle: (ctx, { params, query }) => casesOf(orgScope(ctx).tx, params.projectId, params.setId, query, readsLocked(ctx)),
    },
    'studio.tests.decide': {
      authz: DECIDE, rateLimit: { key: 'user', limit: 120, windowSeconds: 60 }, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => decide(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId, params.caseId, body),
    },
    'studio.tests.lock': {
      authz: DECIDE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => lock(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId, body),
    },
    'studio.tests.withRelease': {
      authz: VIEW, rateLimit: PAGES, audit: null,
      handle: (ctx, { params }) => withRelease(orgScope(ctx).tx, params.projectId, params.setId),
    },
    'studio.tests.change': {
      authz: VIEW, rateLimit: PAGES, audit: null,
      handle: (ctx, { params }) => changeOf(orgScope(ctx).tx, params.projectId, params.setId, { userId: actorOf(ctx).userId, mayDecide: readsLocked(ctx) }),
    },
    'studio.tests.ask': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => askForSet(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId, body.as),
    },
    'studio.tests.takeBack': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params }) => takeBackAsk(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId, readsLocked(ctx)),
    },
    'studio.tests.accept': {
      authz: DECIDE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => acceptSet(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId, body.seen),
    },
    'studio.tests.decline': {
      authz: DECIDE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params }) => declineSet(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.setId),
    },
    'studio.tests.saved': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: FILES, audit: OWN_ROWS,
      async handle(ctx, { params, query }) {
        const [by, withLocked] = [actorOf(ctx), readsLocked(ctx)]
        const make = () => deps.db.withOrg(params.orgId, (tx) => saveSet(env, tx, by, params.projectId, params.setId, query, withLocked), { userId: by.userId, name: 'studio.tests.saved' })
        const { title, bytes } = await deps.packagePlaces.hold({ orgId: params.orgId, userId: by.userId, signal: ctx.signal }, make)
        const name = runExportFileName(title)
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return query.as === 'csv'
          ? { body: bytes, contentType: 'text/csv; charset=utf-8', fileName: name }
          : { body: bytes, contentType: 'application/x-ndjson; charset=utf-8', fileName: name.replace(/\.csv$/, '.jsonl') }
      },
    },
    'studio.tests.lookSaved': {
      authz: EDIT, rateLimit: FILES, audit: { none: 'reads a file and stores nothing of it' },
      handle: (ctx, { params, body }) => lookSaved(orgScope(ctx).tx, params.projectId, body, readsLocked(ctx)),
    },
    'studio.tests.keepSaved': {
      authz: EDIT, rateLimit: FILES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => keepSaved(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body, readsLocked(ctx)),
    },
  }
}
