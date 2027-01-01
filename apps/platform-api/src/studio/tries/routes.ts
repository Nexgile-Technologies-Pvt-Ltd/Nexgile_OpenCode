/**
 * The routes of the tries of a draft (STU-10, `STUDIO_TRIES_ROUTES`; docs/agents/try-a-draft.md), of the files for them (FIL-1) and of the answers that somebody pinned for them (FLW-10). Every member sees them, and who may edit
 * the package starts, answers and stops them, also those that somebody else started. An answer reaches a made-up person of the try in the
 * Runtime, and no approval of real work.
 */
import type { STUDIO_TRIES_ROUTES, STUDIO_TRY_FILE_ROUTES, STUDIO_TRY_PIN_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { extractorFor, type KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { actorOf } from '../projects/routes.ts'
import { openProject } from '../projects/service.ts'
import { addKeptFile, deleteKeptFile, findKept, keptFiles, textOfKept } from './files.ts'
import { listChats, readChat, sendMessage } from './chats.ts'
import { addPin, deletePin, pinsOf } from './pins.ts'
import { inputOfTry, lookAtTry, sayToTry, startTries, stopTry, tryList, type TryEnv } from './service.ts'

/** The page looks once a second at each of up to four tries, in more than one window. */
export const LOOKS: RateLimitRule = { key: 'user', limit: 1_200, windowSeconds: 60 }
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const ANSWERS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each holds a file of up to 20 MB for a moment. */
const FILES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const FILES_FLAG = 'studio.gaps.fil'
const PINS_FLAG = 'studio.gaps.flw'
const CHAT_FLAG = 'studio.gaps.cht'

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const

export function studioTriesHandlers(deps: AppDeps): Handlers<typeof STUDIO_TRIES_ROUTES & typeof STUDIO_TRY_FILE_ROUTES & typeof STUDIO_TRY_PIN_ROUTES> {
  const env: TryEnv = {
    audit: deps.auditSink, now: deps.now,
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  const objects = () => deps.objects
  const keep = () => ({ objects: deps.objects, audit: deps.auditSink })
  let own: KnowledgeExtractor | null = null
  const extractor = () => (own ??= deps.knowledgeExtractor ?? extractorFor(deps.config.knowledge))
  const requireFiles = (orgId: string, userId: string, ...given: unknown[]): void => {
    if (given.some((files) => files !== undefined) && !deps.flags.isEnabled(FILES_FLAG, { orgId, userId })) throw new ApiError('feature_disabled', 'A try with files is not open yet.', { details: { flag: FILES_FLAG } })
  }
  const requirePins = (orgId: string, userId: string, pins: readonly string[] | undefined): void => {
    if (pins?.length && !deps.flags.isEnabled(PINS_FLAG, { orgId, userId })) throw new ApiError('feature_disabled', 'A try with pinned answers is not open yet.', { details: { flag: PINS_FLAG } })
  }
  const requireChat = (orgId: string, userId: string): void => {
    if (!deps.flags.isEnabled(CHAT_FLAG, { orgId, userId })) throw new ApiError('feature_disabled', 'Talking with an agent of a draft is not open yet.', { details: { flag: CHAT_FLAG } })
  }
  return {
    'studio.tries.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => tryList(orgScope(ctx).tx, params.projectId, query.before ?? null) },
    'studio.tries.start': {
      authz: EDIT, rateLimit: STARTS, audit: { none: 'writes studio.runtime.ordered for each try, in the transaction of the change' },
      handle: async (ctx, { params, body }) => {
        const actor = actorOf(ctx)
        if (body.chat) requireChat(params.orgId, actor.userId)
        requireFiles(params.orgId, actor.userId, body.files, body.from?.files, body.chat?.files)
        requirePins(params.orgId, actor.userId, body.pins)
        const { chat, ...plain } = body
        const { tx } = orgScope(ctx)
        return { tries: await (chat ? sendMessage(env, tx, actor, params.projectId, { ...plain, chat }) : startTries(env, tx, actor, params.projectId, plain)) }
      },
    },
    'studio.tries.chats': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => {
      requireChat(params.orgId, actorOf(ctx).userId)
      return listChats(env, orgScope(ctx).tx, params.projectId, query)
    } },
    'studio.tries.chat': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => {
      requireChat(params.orgId, actorOf(ctx).userId)
      return readChat(env, orgScope(ctx).tx, params.projectId, params.chatId)
    } },
    'studio.tries.look': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params, query }) => lookAtTry(env, orgScope(ctx).tx, params.projectId, params.tryId, query.after) },
    'studio.tries.input': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => inputOfTry(env, orgScope(ctx).tx, params.projectId, params.tryId) },
    'studio.tries.say': {
      authz: EDIT, rateLimit: ANSWERS, audit: { none: 'an answer to a made-up person of a try on test systems: who gave it stands with the try for 30 days' },
      handle: (ctx, { params, body }) => {
        const actor = actorOf(ctx)
        requireFiles(params.orgId, actor.userId, body.what.files)
        return sayToTry(env, orgScope(ctx).tx, actor, params.projectId, params.tryId, body.what)
      },
    },
    'studio.tries.stop': {
      authz: EDIT, rateLimit: ANSWERS, audit: { none: 'writes studio.runtime.order_stopped in the transaction of the change (none when it was over)' },
      handle: (ctx, { params }) => stopTry(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.tryId),
    },
    'studio.tryFiles.list': { authz: VIEW, rateLimit: READS, audit: null, handle: async (ctx, { params }) => {
      await openProject(orgScope(ctx).tx, params.projectId)
      return { files: await keptFiles(orgScope(ctx).tx, params.projectId) }
    } },
    'studio.tryFiles.add': {
      // the bytes come between two short transactions
      authz: { ...EDIT, transaction: 'authz-only' }, rateLimit: FILES, audit: { none: 'writes studio.try_file.added and object.uploaded in the transaction of the change' },
      async handle(ctx, { params: { orgId, projectId }, query, bodyStream }) {
        const actor = actorOf(ctx)
        await deps.db.withOrg(orgId, (tx) => openProject(tx, projectId), { userId: actor.userId, name: 'studio.try_files.project' })
        return addKeptFile(keep(), actor, { orgId, projectId, name: query.name, body: bodyStream ?? new Blob([]).stream() }, (tx) => openProject(tx, projectId))
      },
    },
    'studio.tryFiles.delete': {
      authz: EDIT, rateLimit: ANSWERS, audit: { none: 'writes studio.try_file.deleted and object.deleted in the transaction of the change' },
      async handle(ctx, { params }) {
        await openProject(orgScope(ctx).tx, params.projectId)
        await deleteKeptFile(keep(), orgScope(ctx).tx, actorOf(ctx), params.projectId, params.fileId)
        return {}
      },
    },
    'studio.tryPins.list': { authz: VIEW, rateLimit: READS, audit: null, handle: async (ctx, { params }) => {
      await openProject(orgScope(ctx).tx, params.projectId)
      return { pins: await pinsOf(env, orgScope(ctx).tx, params.projectId, actorOf(ctx).userId) }
    } },
    'studio.tryPins.add': {
      authz: EDIT, rateLimit: ANSWERS, audit: { none: 'an answer that a try gave, for the next tries on test systems: who pinned it stands with the pin' },
      async handle(ctx, { params, body }) {
        await openProject(orgScope(ctx).tx, params.projectId)
        return addPin(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body)
      },
    },
    'studio.tryPins.delete': {
      authz: EDIT, rateLimit: ANSWERS, audit: { none: 'only tries know pins, and the next one asks again' },
      async handle(ctx, { params }) {
        await openProject(orgScope(ctx).tx, params.projectId)
        await deletePin(orgScope(ctx).tx, actorOf(ctx), params.projectId, params.pinId)
        return {}
      },
    },
    'studio.tryFiles.text': {
      authz: { ...EDIT, transaction: 'authz-only' }, rateLimit: FILES, audit: null,
      async handle(ctx, { params: { orgId, projectId, fileId } }) {
        const who = { userId: actorOf(ctx).userId }
        const file = await deps.db.withOrg(orgId, async (tx) => {
          await openProject(tx, projectId)
          return findKept(tx, projectId, fileId)
        }, { ...who, name: 'studio.try_files.get' })
        const text = await textOfKept(objects(), extractor, orgId, file, ctx.signal)
        return { name: file.name, text: await deps.db.withOrg(orgId, (tx) => enforceText(tx, text, 2 * text.length + 100), { ...who, name: 'studio.try_files.personal_data' }) }
      },
    },
  }
}
