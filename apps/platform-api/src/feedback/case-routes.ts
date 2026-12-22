/**
 * The routes of a theme's business case (SCP-8, `SPECS_THEME_CASES_ROUTES`): written and decided by people who may triage
 * the project's feedback, read by everyone who may read it. The rules are cases.ts. While `specs.theme_cases` is off the
 * writes answer 403 `feature_disabled` and the cases stored can still be read.
 */
import type { SPECS_THEME_CASES_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { traceProject } from '../specs/http.ts'
import { feedbackProjectResource, feedbackThemeResource } from './authz.ts'
import { caseOfTheme, decideCase, listCases, removeCase, saveCase, setCaseResult } from './cases.ts'
import { FEEDBACK_READS, TRIAGE_WRITES } from './limits.ts'
import { FEEDBACK_OWN_AUDIT } from './public-form.ts'
import { feedbackEnv, personOf } from './routes.ts'
import { readTheme, type ThemeRow } from './store.ts'

async function lockedTheme(ctx: RequestContext, tx: OrgTx, themeId: string): Promise<ThemeRow> {
  const theme = await readTheme(tx, themeId, { forUpdate: true })
  if (!theme) throw new ApiError('not_found')
  traceProject(ctx, theme.projectId)
  return theme
}

export function themeCaseHandlers(deps: AppDeps): Handlers<typeof SPECS_THEME_CASES_ROUTES> {
  const answer = async (tx: OrgTx, themeId: string) => {
    const found = await caseOfTheme(tx, themeId, deps.now())
    if (!found) throw new ApiError('not_found')
    return { case: found }
  }
  const write = { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource } as const
  return {
    'specs.themeCases.list': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return { items: await listCases(orgScope(ctx).tx, params.projectId, query, deps.now()) }
      },
    },

    'specs.themeCases.save': {
      authz: write,
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await saveCase(tx, feedbackEnv(deps, ctx), personOf(ctx), await lockedTheme(ctx, tx, params.themeId), body)
        return answer(tx, params.themeId)
      },
    },

    'specs.themeCases.remove': {
      authz: write,
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await removeCase(tx, feedbackEnv(deps, ctx), personOf(ctx), await lockedTheme(ctx, tx, params.themeId))
        return undefined
      },
    },

    'specs.themeCases.decide': {
      authz: write,
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await decideCase(tx, feedbackEnv(deps, ctx), personOf(ctx), await lockedTheme(ctx, tx, params.themeId), body)
        return answer(tx, params.themeId)
      },
    },

    'specs.themeCases.result': {
      authz: write,
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await setCaseResult(tx, feedbackEnv(deps, ctx), personOf(ctx), await lockedTheme(ctx, tx, params.themeId), body)
        return answer(tx, params.themeId)
      },
    },
  }
}
