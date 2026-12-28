/**
 * The routes of what should happen with a theme (FDB-2, `SPECS_THEME_ANSWER_ROUTES`): people who may triage the project's
 * feedback decide, everyone who may read the feedback reads it. Raising an item and fixing also need the project's
 * `specs.workItem.write`, writing a requirement its `specs.spec.create`. The rules are answers.ts.
 */
import type { SPECS_THEME_ANSWER_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { createSpecsNotifier } from '../notifications/producers.ts'
import { specsCheckOf } from '../specs/authz.ts'
import { actorOf, traceProject } from '../specs/http.ts'
import { workItemsContext } from '../specs/work-items/routes.ts'
import { answersOfTheme, giveAnswer } from './answers.ts'
import { feedbackThemeResource } from './authz.ts'
import { reportsOfTheme } from './evidence.ts'
import { FEEDBACK_READS, TRIAGE_WRITES } from './limits.ts'
import { FEEDBACK_OWN_AUDIT } from './public-form.ts'
import { feedbackEnv, fixWayOf, personOf, projectPlace, runsOnFor, specOfTheme, themeUrl } from './routes.ts'
import { readTheme, type ThemeRow } from './store.ts'

async function themeOf(ctx: RequestContext, tx: OrgTx, themeId: string, opts: { forUpdate?: boolean } = {}): Promise<ThemeRow> {
  const theme = await readTheme(tx, themeId, opts)
  if (!theme) throw new ApiError('not_found')
  traceProject(ctx, theme.projectId)
  return theme
}

export function themeAnswerHandlers(deps: AppDeps): Handlers<typeof SPECS_THEME_ANSWER_ROUTES> {
  const check = specsCheckOf(deps)
  return {
    'specs.themeAnswers.give': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const theme = await themeOf(ctx, tx, params.themeId, { forUpdate: true })
        const person = personOf(ctx)
        const actor = { ...actorOf(ctx), ...person }
        const place = await projectPlace(tx, theme.projectId)
        return giveAnswer(
          tx,
          {
            feedback: feedbackEnv(deps, ctx),
            workItems: workItemsContext(deps, ctx),
            notifier: createSpecsNotifier(deps.notifier),
            mayWriteWorkItems: async () => {
              await check(tx, actor, 'workItem.write', { projectId: theme.projectId })
            },
            fix: await fixWayOf(deps, ctx, tx, theme),
            runsOn: runsOnFor(deps, tx.orgId),
            makeSpec: async (type) => (await specOfTheme(deps, ctx, tx, person, theme, type)).spec.id,
            projectKey: place.projectKey,
            themeUrl: themeUrl(deps.config.publicUrl, place, theme.number),
          },
          actor,
          theme,
          body,
        )
      },
    },

    'specs.themeAnswers.list': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return { items: await answersOfTheme(tx, (await themeOf(ctx, tx, params.themeId)).id) }
      },
    },

    'specs.themeAnswers.reports': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackThemeResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        return reportsOfTheme(tx, await themeOf(ctx, tx, params.themeId), query)
      },
    },
  }
}
