/**
 * The routes of what a theme is (FDB-1, `SPECS_THEME_VERDICT_ROUTES`): people who may triage the project's feedback ask for
 * it, everyone who may read the feedback reads it. The rules are verdict-work.ts. While `specs.feedback_agent` is off the
 * agent is not asked (403 `feature_disabled`); what the dates say is still worked out, and what is stored is still read.
 */
import type { SPECS_THEME_VERDICT_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, traceProject } from '../specs/http.ts'
import { feedbackThemeResource } from './authz.ts'
import { FEEDBACK_READS, TRIAGE_WRITES } from './limits.ts'
import { FEEDBACK_OWN_AUDIT } from './public-form.ts'
import { readTheme, type ThemeRow } from './store.ts'
import { registerThemeVerdictKind } from './theme-verdict-kind.ts'
import { agentProblemOf, lookAtTheme, verdictEnvOf } from './verdict-work.ts'
import { verdictHistory, verdictState } from './verdicts.ts'

async function themeOf(ctx: RequestContext, tx: OrgTx, themeId: string): Promise<ThemeRow> {
  const theme = await readTheme(tx, themeId)
  if (!theme) throw new ApiError('not_found')
  traceProject(ctx, theme.projectId)
  return theme
}

export function themeVerdictHandlers(deps: AppDeps): Handlers<typeof SPECS_THEME_VERDICT_ROUTES> {
  registerThemeVerdictKind()
  const env = verdictEnvOf(deps)
  return {
    'specs.themeVerdicts.ask': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const theme = await themeOf(ctx, tx, params.themeId)
        const actor = actorOf(ctx)
        await lookAtTheme(tx, env, theme.id, { kind: 'person', userId: actor.userId, ...(actor.meta ? { meta: actor.meta } : {}) })
        return verdictState(tx, theme.id, agentProblemOf(tx, env, theme.projectId))
      },
    },

    'specs.themeVerdicts.list': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return { items: await verdictHistory(tx, (await themeOf(ctx, tx, params.themeId)).id) }
      },
    },
  }
}
