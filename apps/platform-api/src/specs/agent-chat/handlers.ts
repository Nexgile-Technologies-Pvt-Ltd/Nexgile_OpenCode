/**
 * The Ask the agent routes (SAG-09 steps 2 and 11) and the `spec_agent_chat` resolver (a chat's project).
 *
 * Every route needs `specs.project.view` on the project (a chat resolves to its project); the handlers then answer 404
 * for a chat that is not the caller's, so a chat of someone else looks like one that is not there, to project members
 * and outsiders alike. Apply checks the person's own `specs.document.suggest` or `specs.workItem.write` after that.
 *
 * The answer stream (`specs.agentChats.events`, events.ts) is Server-Sent Events for the chat's owner: 60 new streams a
 * minute and 5 open at once per person on an instance.
 *
 * Route rules (step 11): start 30 an hour, send 20 a minute (`Idempotency-Key`, PLT-13, plus the daily turns of
 * step 7), cancel and delete 60 a minute, apply 300 an hour, per person; reads 600 a minute (specs' READS). Start and
 * send are behind the kill switch `specs.agent_chat` (OPS-16's `gates.routes`, and the service checks it again).
 * Audit rows are the module's own (`specs.agent_chat.*`, written with the change).
 *
 * EDT-1's chat changes (`changes.ts`): the list is a read (600 a minute); a decision across documents is 30 a minute
 * per person, each document checked with the person's own `specs.suggestion.decide` and decided through SPC-04's bulk
 * decision, whose activity and audit rows (`specs.suggestion.accepted|rejected`) it writes. Neither is behind the kill
 * switch: deciding what the agent already suggested stays possible when chats are switched off.
 *
 * LIV-6 (`summary.ts`): what the agent still knows of a chat is a read; going on in a new chat is a start (30 an hour), one of the
 * person's answers of the day and behind the kill switch `specs.agent_chat`; correcting its summary is 60 a minute.
 *
 * AGT-6's shared chats (`shares.ts`): the chat's owner lists where it is shared and shares it (`specs.project.view` on
 * the chat, then 404 for a chat that is not theirs); a work item's shared chats are read by everyone who may open the
 * item (`specs.project.view` on it); Unshare is the sharer's or `specs.project.manage`'s (403 otherwise). Share and
 * Unshare 60 an hour per person; Share is behind `specs.agent_chat_sharing`.
 */
import { SPEC_MARKDOWN_CONTENT_TYPE, type AgentChatMessage, type MODEL_WORDS_ROUTES, type SPECS_AGENT_CHAT_ROUTES } from '@nexgile/platform-client'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { wordsNow } from '../../modules/ai-settings/model-words.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { specsResolver } from '../authz.ts'
import { specsCheckOf } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject } from '../http.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { itemResource } from '../work-items/records.ts'
import { workItemsContext } from '../work-items/routes.ts'
import { testsEnv } from '../../testing/routes.ts'
import { chatAttachmentHandlers } from './attachments.ts'
import { decideChatChanges, readChatChanges, turnChanges, type ChatChangesEnv } from './changes.ts'
import { agentChatEnvOf, configuredAgentChatEnv } from './env.ts'
import { AgentChatStreams, CHAT_EVENT_ID } from './events.ts'
import { applyProposal, cancelTurn, deleteChat, sendMessage, startChat, takeBackProposal, type AgentChatEnv, type ChatActor } from './service.ts'
import { chatShares, itemShare, itemShares, shareChat, shareTarget, unshareChat } from './shares.ts'
import { exportChat, markChatRead, updateChat } from './history.ts'
import { chatWordsOn, modelsToChoose, pricedWords } from './models.ts'
import { keepTakenPictures } from '../taken/keep.ts'
import { changeWaiting } from './in-line.ts'
import { removeQueued } from './queue.ts'
import { answerForGuest, helperForGuest } from './guest-limit.ts'
import { helperOf, stopHelper } from './helpers.ts'
import { stepsPage } from './steps.ts'
import { correctSummary, goOnInNewChat, readMemory } from './summary.ts'
import { chatJson, listChats, messageJson, ownChat, readMessages, type AgentChatMessageRow } from './store.ts'
import { askBeforeShowing, askEnv } from '../restricted/ways-out.ts'
import { severalEnvOf, type SeveralEnv } from '../several-answers/env.ts'
import { askSeveral } from '../several-answers/start.ts'

/** Step 11's route rules. */
export const AGENT_CHAT_STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
export const AGENT_CHAT_SENDS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
export const AGENT_CHAT_STREAMS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
export const AGENT_CHAT_CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** One long run leaves more than a hundred pages, and those with a flag are taken over one by one (BIG-3). */
export const AGENT_CHAT_APPLIES: RateLimitRule[] = [{ key: 'user', limit: 120, windowSeconds: 60 }, { key: 'user', limit: 300, windowSeconds: 3600 }]
/** EDT-1: decisions on a chat's changes across documents. */
export const AGENT_CHAT_DECIDES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** AGT-5: "read" marks (each chat opened, each answer that ends while it is shown) and Markdown downloads. */
export const AGENT_CHAT_READ_MARKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
export const AGENT_CHAT_EXPORTS: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }

/** AGT-6: Share and Unshare, per person (each takes a copy of a whole chat, or deletes one). */
export const AGENT_CHAT_SHARES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 3600 }

/** AGT-6: why Share and Unshare write no audit row of the binder's. */
export const SHARE_AUDIT = 'the module audits sharing and unsharing a chat with the copy (specs.agent_chat.shared, specs.agent_chat.unshared)'

/** Why a state-changing chat route writes no audit row of the binder's. */
export const CHAT_AUDIT = 'chats are personal; their answers, applied proposals and deletion are audited by the module (specs.agent_chat.*)'
/** AGT-5: why Rename, Pin, Archive and the read mark write none at all. */
export const CHAT_VIEW_AUDIT = "a person's own view of their own chat (its title, pin, archive and read mark); chat text is never audited"

/** The `spec_agent_chat` resolver: a chat's project (deleted chats too; the handlers answer 404 for them). */
export function registerAgentChatResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_agent_chat')) return
  registry.register(
    specsResolver('spec_agent_chat', async (tx, id) => {
      const rows = await tx.named('specs.authz.agent_chat')<{ projectId: string }>`select project_id as "projectId" from spec_agent_chats where id = ${id} and org_id = ${tx.orgId}`
      return rows[0] ? { projectId: rows[0].projectId } : null
    }),
  )
}

export const agentChatResource = (i: { params: { orgId: string; chatId: string } }): ResourceRef => ({ type: 'spec_agent_chat', id: i.params.chatId, orgId: i.params.orgId })

const chatActor = (actor: ReturnType<typeof actorOf>): ChatActor => ({ userId: actor.userId, ...(actor.meta ? { meta: actor.meta } : {}) })

export function agentChatHandlers(deps: AppDeps): Handlers<typeof SPECS_AGENT_CHAT_ROUTES & Pick<typeof MODEL_WORDS_ROUTES, 'specs.modelWords.get'>> {
  // main.ts configures the process's environment (with the runner side); an app built without it uses its own deps
  let own: AgentChatEnv | null = null
  let severalEnv: SeveralEnv | null = null
  const envOf = (): AgentChatEnv => configuredAgentChatEnv() ?? (own ??= agentChatEnvOf(deps))
  const streams = new AgentChatStreams({ db: deps.db, logger: deps.logger, connections: deps.metrics.specsAgentChatSseConnections })
  let changesEnv: ChatChangesEnv | null = null
  /** AGT-2.4: an answer with what it changed, read in a transaction of its own (the routes that hold none). */
  const answerJson = async (ctx: RequestContext, orgId: string, m: AgentChatMessageRow) =>
    m.role !== 'agent'
      ? messageJson(m)
      : asTold(ctx, messageJson(m, (await deps.db.withOrg(orgId, (tx) => turnChanges(tx, m.chatId, [m.id]), { userId: actorOf(ctx).userId, name: 'specs.agent_chat.turn_changes' })).get(m.id)))
  /** SGN-10: a guest is not told what an answer cost. */
  const asTold = (ctx: RequestContext, m: AgentChatMessage) => (ctx.org?.projectGuest ? answerForGuest(m) : m)
  const changesEnvOf = (): ChatChangesEnv => (changesEnv ??= { db: deps.db, suggestions: suggestionsEnv(deps), check: specsCheckOf(deps), logger: deps.logger })
  deps.lifecycle.onShutdown('specs.agent_chat.streams', () => streams.close())
  return {
    // AGT-4.2: the files of a question (attachments.ts)
    ...chatAttachmentHandlers(deps, agentChatResource),
    // AGT-7: the models a chat may name (models.ts); the kill switch `specs.agent_chat_models` gates it (flags registry)
    'specs.agentModels.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return modelsToChoose(orgScope(ctx).tx, params.projectId)
      },
    },

    // CWK-7: what Recommended, Strong and Quick stand for, for the choice at an item, a run, an automation and a skill; TIM-2: and what each costs
    'specs.modelWords.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const isOn = query.for !== undefined && chatWordsOn(envOf().flagEnabled, { orgId: params.orgId, userId: actorOf(ctx).userId })
        return isOn ? pricedWords(tx, params.projectId, query.for!, envOf().hostedModel ?? null) : wordsNow(tx)
      },
    },

    'specs.agentChats.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const actor = actorOf(ctx)
        try {
          const page = await listChats(orgScope(ctx).tx, {
            projectId: params.projectId,
            userId: actor.userId,
            documentId: query.documentId,
            archived: query.archived,
            limit: query.limit,
            cursor: query.cursor,
          })
          return { items: page.items.map(chatJson), nextCursor: page.nextCursor }
        } catch (err) {
          if (err instanceof RangeError) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
          throw err
        }
      },
    },

    'specs.agentChats.create': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: AGENT_CHAT_STARTS,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params, body }) {
        const chat = await startChat(envOf(), orgScope(ctx).tx, chatActor(actorOf(ctx)), params.projectId, body)
        return { chat: chatJson(chat) }
      },
    },

    'specs.agentChats.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const chat = await ownChat(tx, params.chatId, actorOf(ctx).userId)
        traceProject(ctx, chat.projectId)
        const changes = await turnChanges(tx, chat.id)
        return { chat: chatJson(chat), messages: (await readMessages(tx, chat.id)).map((m) => asTold(ctx, messageJson(m, changes.get(m.id)))) }
      },
    },

    'specs.agentChats.send': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_SENDS,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params, body }) {
        if (body.answers) await keepTakenPictures(deps, params.orgId, actorOf(ctx), params.chatId, body.answers, ctx.log)
        const about = { context: body.context, references: body.references, attachmentIds: body.attachmentIds }
        const sent = body.several ? await askSeveral((severalEnv ??= severalEnvOf(deps)), params.orgId, chatActor(actorOf(ctx)), params.chatId, body.text ?? '', about, body.several.models) : await sendMessage(envOf(), params.orgId, chatActor(actorOf(ctx)), params.chatId, body.text ?? '', {
          ...about,
          ...(body.answers ? { answers: body.answers } : {}),
          skillId: body.skillId,
          delivery: body.delivery,
          planOnly: body.planOnly,
          task: body.task,
        })
        traceProject(ctx, sent.chat.projectId)
        return { messageId: sent.answer.id, question: messageJson(sent.question), answer: messageJson(sent.answer), delivered: sent.delivered, messageCount: sent.chat.messageCount }
      },
    },

    // AGT-9: a message that waits for the answer, taken back (queue.ts)
    'specs.agentChats.removeQueued': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_CHANGES,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params }) {
        const { projectId } = await removeQueued(envOf(), params.orgId, actorOf(ctx).userId, params.chatId, params.messageId)
        traceProject(ctx, projectId)
        return undefined
      },
    },

    'specs.agentChats.changeWaiting': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_CHANGES,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, message } = await changeWaiting(envOf(), params.orgId, actorOf(ctx).userId, params.chatId, params.messageId, body)
        traceProject(ctx, projectId)
        return { message: messageJson(message) }
      },
    },

    'specs.agentChats.events': {
      // an SSE route: the decision has its own transaction, the stream reads in its own (bind-routes)
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_STREAMS,
      audit: null,
      async handle(ctx, { params, query }) {
        const header = ctx.headers.get('last-event-id')?.trim() ?? ''
        const after = CHAT_EVENT_ID.test(header) ? header : (query.lastEventId ?? null)
        const userId = actorOf(ctx).userId
        const body = await deps.db.withOrg(params.orgId, (tx) => streams.open(tx, { chatId: params.chatId, userId, after }), { userId, name: 'specs.agent_chat.events_open' })
        return { body }
      },
    },

    'specs.agentChats.cancel': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_CHANGES,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params }) {
        const out = await cancelTurn(envOf(), params.orgId, chatActor(actorOf(ctx)), params.chatId)
        // a canceled answer keeps what its turn wrote before
        return { canceled: out.canceled, message: out.message ? await answerJson(ctx, params.orgId, out.message) : null }
      },
    },

    'specs.agentChats.delete': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_CHANGES,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params }) {
        await deleteChat(envOf(), params.orgId, chatActor(actorOf(ctx)), params.chatId)
        return undefined
      },
    },

    // AGT-5: Rename, Pin and Archive, the read mark and Download as Markdown (history.ts)
    'specs.agentChats.update': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_CHANGES,
      audit: { none: CHAT_VIEW_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = actorOf(ctx).userId
        const modelsOn = envOf().flagEnabled('specs.agent_chat_models', { orgId: params.orgId, userId })
        const wordsOn = chatWordsOn(envOf().flagEnabled, { orgId: params.orgId, userId })
        const chat = await updateChat({ db: deps.db, now: () => envOf().now(), modelsOn, wordsOn }, params.orgId, userId, params.chatId, body)
        traceProject(ctx, chat.projectId)
        return { chat: chatJson(chat) }
      },
    },

    // LIV-6: how much of the chat the agent still knows, going on in a new chat, and the summary it begins with (summary.ts)
    'specs.agentChats.memory': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, ...memory } = await readMemory(envOf(), params.orgId, actorOf(ctx).userId, params.chatId)
        traceProject(ctx, projectId)
        return memory
      },
    },

    'specs.agentChats.goOn': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_STARTS,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params }) {
        const chat = await goOnInNewChat(envOf(), params.orgId, chatActor(actorOf(ctx)), params.chatId)
        traceProject(ctx, chat.projectId)
        return { chat: chatJson(chat) }
      },
    },

    'specs.agentChats.correctSummary': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_CHANGES,
      audit: { none: CHAT_VIEW_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, message } = await correctSummary(envOf(), params.orgId, chatActor(actorOf(ctx)), params.chatId, body.text)
        traceProject(ctx, projectId)
        return { message: messageJson(message) }
      },
    },

    'specs.agentChats.read': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_READ_MARKS,
      audit: { none: CHAT_VIEW_AUDIT },
      async handle(ctx, { params }) {
        const { projectId } = await markChatRead({ db: deps.db, now: () => envOf().now() }, params.orgId, actorOf(ctx).userId, params.chatId)
        traceProject(ctx, projectId)
        return undefined
      },
    },

    'specs.agentChats.export': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_EXPORTS,
      audit: null,
      async handle(ctx, { params, query }) {
        const file = await exportChat({ db: deps.db, now: () => envOf().now(), publicUrl: deps.config.publicUrl }, params.orgId, actorOf(ctx).userId, params.chatId, query.timeZone)
        traceProject(ctx, file.projectId)
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(file.fileName))
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return { body: file.markdown, contentType: SPEC_MARKDOWN_CONTENT_TYPE }
      },
    },

    'specs.agentChats.apply': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_APPLIES,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params, body }) {
        const applied = await applyProposal(envOf(), {
          orgId: params.orgId,
          chatId: params.chatId,
          messageId: params.messageId,
          proposalId: body.proposalId,
          ...(body.confirm === true ? { confirm: true } : {}),
          acceptRestricted: body.acceptRestricted,
          leaveOutRestricted: body.leaveOutRestricted,
          ...(body.change ? { change: body.change } : {}),
          ...(body.text !== undefined ? { text: body.text } : {}),
          actor: chatActor(actorOf(ctx)),
          workItems: workItemsContext(deps, ctx),
          specs: specsContext(deps, ctx),
          tests: testsEnv(deps, ctx),
        })
        // Create of a document proposal adds its suggestions to what the answer changed
        return { message: await answerJson(ctx, params.orgId, applied.message), proposal: applied.proposal }
      },
    },

    'specs.agentChats.takeBack': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_APPLIES,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params, body }) {
        const back = await takeBackProposal(envOf(), {
          orgId: params.orgId,
          chatId: params.chatId,
          messageId: params.messageId,
          proposalId: body.proposalId,
          actor: chatActor(actorOf(ctx)),
          workItems: workItemsContext(deps, ctx),
          specs: specsContext(deps, ctx),
          tests: testsEnv(deps, ctx),
        })
        return { message: await answerJson(ctx, params.orgId, back.message), proposal: back.proposal }
      },
    },

    // LIV-1: what the agent did for an answer (steps.ts)
    'specs.agentChats.steps': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { projectId, ...page } = await stepsPage(orgScope(ctx).tx, actorOf(ctx).userId, params.chatId, params.messageId, query)
        traceProject(ctx, projectId)
        return page
      },
    },

    // LIV-3: one helper of an answer with what it told the agent, and the stop of it alone (helpers.ts)
    'specs.agentChats.helper': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, helper } = await helperOf(orgScope(ctx).tx, actorOf(ctx).userId, params)
        traceProject(ctx, projectId)
        return ctx.org?.projectGuest ? helperForGuest(helper) : helper
      },
    },

    'specs.agentChats.stopHelper': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_CHANGES,
      audit: { none: CHAT_AUDIT },
      async handle(ctx, { params }) {
        const { projectId, ...out } = await stopHelper(envOf(), params.orgId, actorOf(ctx).userId, params)
        traceProject(ctx, projectId)
        return ctx.org?.projectGuest ? { ...out, helper: helperForGuest(out.helper) } : out
      },
    },

    'specs.agentChats.changes': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { projectId, ...changes } = await readChatChanges(orgScope(ctx).tx, params.chatId, actorOf(ctx).userId)
        traceProject(ctx, projectId)
        return changes
      },
    },

    'specs.agentChats.decideChanges': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_DECIDES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { projectId, ...result } = await decideChatChanges(changesEnvOf(), {
          orgId: params.orgId,
          chatId: params.chatId,
          actor: actorOf(ctx),
          decision: body.decision,
          documentIds: body.documentIds,
          until: body.until === undefined ? undefined : new Date(body.until),
        })
        traceProject(ctx, projectId)
        return result
      },
    },

    // AGT-6: chats shared on work items (shares.ts): the owner's list and Share, the item's list and copy, Unshare
    'specs.agentChats.shares': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await chatShares(orgScope(ctx).tx, actorOf(ctx).userId, params.chatId) }
      },
    },

    'specs.agentChats.share': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: agentChatResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_SHARES,
      audit: { none: SHARE_AUDIT },
      async handle(ctx, { params, body }) {
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const chat = await ownChat(tx, params.chatId, actorOf(ctx).userId)
            await shareTarget(envOf(), tx, actorOf(ctx).userId, chat, body.item)
            const files = await tx.named('specs.agent_chat.share_files')<{ id: string }>`
              select distinct g.id from spec_agent_chat_messages m cross join lateral unnest(m.given_files) g(id) where m.org_id = ${tx.orgId} and m.chat_id = ${chat.id}`
            await askBeforeShowing(tx, askEnv(deps), actorOf(ctx), 'chat', chat.projectId, files.map((f) => f.id), body.acceptRestricted)
          },
          { userId: actorOf(ctx).userId, name: 'specs.agent_chat.share_ask' },
        )
        return { share: await shareChat(envOf(), params.orgId, chatActor(actorOf(ctx)), params.chatId, body.item) }
      },
    },

    'specs.agentChats.itemShares': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await itemShares(orgScope(ctx).tx, actorOf(ctx).userId, params.key) }
      },
    },

    'specs.agentChats.itemShare': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return itemShare(orgScope(ctx).tx, actorOf(ctx).userId, params.key, params.shareId)
      },
    },

    'specs.agentChats.unshare': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_SHARES,
      audit: { none: SHARE_AUDIT },
      async handle(ctx, { params }) {
        await unshareChat(envOf(), params.orgId, chatActor(actorOf(ctx)), params.key, params.shareId)
        return undefined
      },
    },
  }
}
