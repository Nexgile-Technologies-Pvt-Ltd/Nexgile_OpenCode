/**
 * What a workspace's runner cannot say of a text itself (CTL-13), on PLT-15's internal listener (schemas: `@nexgile/platform-client` internal/message-checks.ts):
 *
 * POST /internal/v1/runner/message-rules/service    runner.messageService    1,200 a minute per runner instance
 * POST /internal/v1/runner/message-rules/subjects   runner.messageSubjects   600 a minute per runner instance
 *
 * The organisation and the workspace come from the runner's credential, never from the request; a rule and a person count only in that organisation. Nothing of
 * a text goes into an answer that it did not come from, a table, a log or an error.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { MessageChecks, type MessageServiceCall } from './check.ts'
import { memberNamed } from './store.ts'
import { messageRulesOn } from './switch.ts'

type Routes = typeof ROUTES

export function messageRuleRunnerHandlers(deps: AppDeps, call: MessageServiceCall = {}): {
  'runner.messageService': HandlerDef<Routes['runner.messageService']>
  'runner.messageSubjects': HandlerDef<Routes['runner.messageSubjects']>
} {
  const checks = new MessageChecks(deps, call)
  const who = async (ctx: RequestContext, userId: string | undefined) => {
    const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    const person = userId && messageRulesOn(orgId) ? await deps.db.withOrg(orgId, (tx) => memberNamed(tx, userId), { name: 'message_rules.person' }) : null
    return { orgId, workspaceId, person, signal: ctx.signal }
  }
  return {
    'runner.messageService': {
      authz: runnerRoute, rateLimit: { key: 'runner', limit: 1200, windowSeconds: 60 }, audit: { none: 'it changes nothing; how often a service answered stands beside its rule' },
      async handle(ctx, { body: { ruleId, text, place, userId } }) {
        const of = await who(ctx, userId)
        if (!messageRulesOn(of.orgId)) return { said: 'away', problem: 'the rules for messages are switched off' }
        const { rule: _, ms: __, ...said } = await checks.askService(ruleId, text, { ...of, place })
        return said
      },
    },
    'runner.messageSubjects': {
      authz: runnerRoute, rateLimit: { key: 'runner', limit: 600, windowSeconds: 60 }, audit: { none: 'it changes nothing; the model is counted with the usage of the organisation' },
      async handle(ctx, { body: { ruleIds, text, place, userId } }) {
        const of = await who(ctx, userId)
        return { about: messageRulesOn(of.orgId) ? await checks.askSubjects(ruleIds, text, { ...of, place }) : null }
      },
    },
  }
}
