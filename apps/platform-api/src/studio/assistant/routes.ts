/**
 * The routes of Studio's assistant (STU-3, `STUDIO_ASSISTANT_ROUTES`; docs/agents/assistant.md). Who may change the files of a project may
 * use it, and each person has their own chats: the chat of somebody else is 404, for an Owner too.
 */
import type { STUDIO_ASSISTANT_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { mediaType } from '../../http/middleware/content-type.ts'
import { extractorFor, type KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { mayManageOrgAi } from '../../specs/authz.ts'
import { CHAT_EVENT_ID } from '../../specs/agent-chat/streams.ts'
import { studioEnv } from '../env.ts'
import { openProject } from '../projects/service.ts'
import { actorOf } from '../projects/routes.ts'
import { addDocument, removeDocument, type DocumentsEnv } from './documents.ts'
import { acceptDraft, refuseDraft, viewDraft } from './draft.ts'
import { StudioChatStreams } from './events.ts'
import { deleteChat, overview, ownChat, send, stop, type AssistantEnv } from './service.ts'
import { chatJson, listMessages, messageJson } from './store.ts'
import { assistantTurns } from './turns.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3_600 }
/** Each file is converted while the person waits. */
const FILES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 3_600 }
const SENDS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const STREAMS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
/** The decision has a transaction of its own. The runner, or a stream, is waited for without one. */
const EDIT_APART = { ...EDIT, transaction: 'authz-only' } as const
const AT_THE_END = { none: 'the answer writes studio.assistant.answered when it ends, with its cost' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change' } as const

export function assistantEnvOf(deps: AppDeps): AssistantEnv {
  const turns = assistantTurns({
    runnerCalls: deps.runnerCalls,
    runners: deps.runners,
    mcpUrl: deps.config.specsAgent.mcpUrl,
    enabled: (orgId, userId) => deps.flags.isEnabled('studio.enabled', { orgId, userId }),
  })
  const env: AssistantEnv = {
    ...studioEnv(deps),
    db: deps.db,
    logger: deps.logger,
    config: deps.config.specsAgent,
    usage: deps.usage.recorder,
    hasSystems: (orgId, userId) => deps.flags.isEnabled('studio.gaps.cnx', { orgId, userId }),
    hasScripts: (orgId, userId) => deps.flags.isEnabled('studio.gaps.sbx', { orgId, userId }),
    hasScores: (orgId, userId) => deps.flags.isEnabled('studio.gaps.flw', { orgId, userId }),
    hasFiles: (orgId, userId) => deps.flags.isEnabled('studio.gaps.fil', { orgId, userId }),
    hasSources: (orgId, userId) => deps.flags.isEnabled('studio.gaps.saf', { orgId, userId }),
    startTurn: (turn) => turns.start(env, turn),
    stopTurn: (answer) => turns.stop(env, answer),
  }
  return env
}

export function studioAssistantHandlers(deps: AppDeps): Handlers<typeof STUDIO_ASSISTANT_ROUTES> {
  const env = assistantEnvOf(deps)
  const streams = new StudioChatStreams({ db: deps.db, logger: deps.logger, connections: deps.metrics.studioAssistantSseConnections })
  deps.lifecycle.onShutdown('studio.assistant.streams', () => streams.close())
  let extractor: KnowledgeExtractor | null = null
  const documents: DocumentsEnv = { db: deps.db, now: deps.now, extractor: () => (extractor ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge)) }

  return {
    'studio.assistant.get': {
      authz: EDIT,
      rateLimit: READS,
      audit: null,
      handle(ctx, { params }) {
        const { tx, role } = orgScope(ctx)
        return overview(tx, actorOf(ctx).userId, params.projectId, mayManageOrgAi(role))
      },
    },
    'studio.assistant.start': {
      authz: EDIT_APART,
      rateLimit: STARTS,
      audit: AT_THE_END,
      handle: (ctx, { params, body }) => send(env, params.orgId, actorOf(ctx), params.projectId, null, body),
    },
    'studio.assistant.addDocument': {
      authz: EDIT_APART,
      rateLimit: FILES,
      audit: { none: "nothing of the project changes: the text waits for the person's own next message, and the answer to it is audited" },
      async handle(ctx, { params, query, bodyStream }) {
        const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        return addDocument(documents, params.orgId, actorOf(ctx).userId, params.projectId, { name: query.name, contentType: mediaType(ctx.headers.get('content-type') ?? undefined) ?? '', bytes })
      },
    },
    'studio.assistant.removeDocument': {
      authz: EDIT,
      rateLimit: CHANGES,
      audit: { none: 'the person takes back a document of their own that nobody else saw' },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await openProject(tx, params.projectId)
        await removeDocument(tx, actorOf(ctx).userId, params.projectId, params.documentId)
        return undefined
      },
    },
    'studio.assistant.chat': {
      authz: EDIT,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const chat = await ownChat(tx, actorOf(ctx).userId, params.projectId, params.chatId)
        return { chat: chatJson(chat), messages: (await listMessages(tx, chat.id)).map(messageJson) }
      },
    },
    'studio.assistant.send': {
      authz: EDIT_APART,
      rateLimit: SENDS,
      audit: AT_THE_END,
      handle: (ctx, { params, body }) => send(env, params.orgId, actorOf(ctx), params.projectId, params.chatId, body),
    },
    'studio.assistant.events': {
      authz: EDIT_APART,
      rateLimit: STREAMS,
      audit: null,
      async handle(ctx, { params, query }) {
        const header = ctx.headers.get('last-event-id')?.trim() ?? ''
        const after = CHAT_EVENT_ID.test(header) ? header : (query.lastEventId ?? null)
        const { userId } = actorOf(ctx)
        const body = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await ownChat(tx, userId, params.projectId, params.chatId)
            return streams.open(tx, { chatId: params.chatId, userId, after })
          },
          { userId, name: 'studio.assistant.events_open' },
        )
        return { body }
      },
    },
    'studio.assistant.stop': {
      authz: EDIT_APART,
      rateLimit: CHANGES,
      audit: AT_THE_END,
      async handle(ctx, { params }) {
        const answer = await stop(env, params.orgId, actorOf(ctx), params.projectId, params.chatId)
        return { answer: answer && messageJson(answer) }
      },
    },
    'studio.assistant.delete': {
      authz: EDIT_APART,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteChat(env, params.orgId, actorOf(ctx), params.projectId, params.chatId)
        return undefined
      },
    },
    'studio.assistant.draft': {
      authz: EDIT,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const chat = await ownChat(tx, userId, params.projectId, params.chatId)
        return { draft: await viewDraft(tx, userId, await openProject(tx, params.projectId), chat.id) }
      },
    },
    'studio.assistant.accept': {
      authz: EDIT,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        await ownChat(tx, actor.userId, params.projectId, params.chatId)
        return acceptDraft(env, tx, actor, params.projectId, params.chatId, body)
      },
    },
    'studio.assistant.refuse': {
      authz: EDIT,
      rateLimit: CHANGES,
      audit: { none: 'nothing of the project changes: the person throws a proposal of their own chat away' },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await ownChat(tx, actorOf(ctx).userId, params.projectId, params.chatId)
        return refuseDraft({ now: deps.now }, tx, params.chatId, body)
      },
    },
  }
}
