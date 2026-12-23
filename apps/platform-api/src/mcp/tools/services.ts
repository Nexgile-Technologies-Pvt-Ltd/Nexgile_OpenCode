/**
 * The SPC service contexts of an MCP call (HND-01 step 3): the same audit sink, clock, limits, notifier and metrics as
 * the SPC routes give them (`workItemsContext`, `suggestionsEnv`), with the call's log, and the actor of a change with
 * the request's id, address and user agent and the client's name on suggestion badges.
 */
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { suggestionsEnv, type SuggestionActor, type SuggestionsEnv } from '../../specs/suggestions.ts'
import type { SpecsContext } from '../../specs/store.ts'
import type { WorkItemActor, WorkItemsContext } from '../../specs/work-items/service.ts'
import { commentsEnv, type CommentsEnv } from '../../specs/comments.ts'
import { agentTurnOf } from '../agent-turn.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'

/** SPC-10's service context for a call (the routes' `workItemsContext`, with the call's log). */
export function workItemsContextOf(deps: McpToolDeps, ctx: McpToolContext): WorkItemsContext {
  const app = deps.app
  return {
    audit: app.auditSink,
    now: app.now,
    onLimit: (limit) => app.metrics.specsLimitReached.inc({ limit }),
    onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    rateLimits: app.rateLimitStore,
    logger: ctx.log,
    notifier: createSpecsNotifier(app.notifier),
  }
}

/** The service context of specs and project documents for a call (the routes' `specsContext`, with the call's log). */
export function specsContextOf(deps: McpToolDeps, ctx: McpToolContext): SpecsContext {
  const app = deps.app
  return {
    audit: app.auditSink,
    limits: app.config.specs,
    now: app.now,
    onLimit: (limit) => {
      app.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Specs limit reached', { event: 'specs.limit_reached', limit })
    },
    onActivityJob: (subscriber) => app.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
}

/** SPC-04's environment for a call. */
export function suggestionsEnvOf(deps: McpToolDeps): SuggestionsEnv {
  return suggestionsEnv(deps.app)
}

/**
 * The actor of a change: the person through the MCP client, with the request for the audit row; for an Ask the agent
 * turn (AGT-2), the person through their chat's agent, with the chat and the answer on the badge.
 */
export function changeActorOf(ctx: McpToolContext): WorkItemActor & SuggestionActor {
  const turn = agentTurnOf(ctx)
  const automation = turn?.automation
  if (turn && automation) {
    // AUTO-1: shown "Automation <name> (runs as <person>)", with the run and its chat
    return {
      ...ctx.actor,
      meta: ctx.meta,
      sourceDetails: {
        automationId: automation.automationId,
        automationName: automation.name.slice(0, 200),
        runId: automation.runId,
        agentChatId: turn.chatId,
        agentChatMessageId: turn.messageId,
        // AUTO-3: shown "Test run" beside the automation's name
        ...(automation.test ? { testRun: true } : {}),
      },
    }
  }
  if (turn) return { ...ctx.actor, meta: ctx.meta, sourceDetails: { agentChatId: turn.chatId, agentChatMessageId: turn.messageId } }
  return {
    ...ctx.actor,
    meta: ctx.meta,
    sourceDetails: {
      clientName: (ctx.client?.name ?? ctx.principal.clientName).slice(0, 200),
      ...(ctx.client?.version ? { clientVersion: ctx.client.version.slice(0, 50) } : {}),
    },
  }
}

/** SPC-05's environment for a call (the routes' `commentsEnv`). */
export function commentsEnvOf(deps: McpToolDeps): CommentsEnv {
  return commentsEnv(deps.app)
}
