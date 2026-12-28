/**
 * The routes of KNW-2 (schemas/knowledge-tree.ts). A place is named by a project's id, by the id of the caller's own private area, or by
 * `org`; who may read it and add to it is decided there (`knowledge.read`, `knowledge.manage`), and what a request names has to be in it:
 * anything else, and what the caller may not read, is 404.
 */
import type { KNOWLEDGE_TREE_ROUTES, KnowledgeTreeRef } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { traceProject } from '../../specs/http.ts'
import { KNOWLEDGE_ORG_RESOURCE, KNOWLEDGE_PLACE_RESOURCE } from '../authz.ts'
import { createNote, fileJson, lockKnowledge, readsAs, requireFile, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { freeName } from '../sources.ts'
import { becomePage, folderToWriteIn, moveInTree, roomForPage } from './place.ts'
import { readItem, readLevel, setPositions } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

type InPlace = { params: { orgId: string; placeId: string } }
const projectOf = (placeId: string): string | null => (placeId === 'org' ? null : placeId)
const placeOf = ({ params: { orgId, placeId } }: InPlace) => (placeId === 'org' ? { type: KNOWLEDGE_ORG_RESOURCE, id: orgId, orgId } : { type: KNOWLEDGE_PLACE_RESOURCE, id: placeId, orgId })

const OWN_ROWS = 'writes specs.knowledge.file_added, file_filed, folder_created and folder_moved in the transaction of the change (never a name)'

/** Somebody else gave the folder a page meanwhile. */
class HasPage extends Error {
  constructor(readonly pageId: string) {
    super('the folder has a page')
  }
}

export function treeHandlers(deps: AppDeps, env: { context(ctx: RequestContext): KnowledgeContext; actor(ctx: RequestContext): KnowledgeActor }): Handlers<typeof KNOWLEDGE_TREE_ROUTES> {
  const documentsOn = (orgId: string, userId: string) => deps.flags.isEnabled('specs.knowledge_documents', { orgId, userId })
  const clock = () => new Date(deps.now())
  const trace = (ctx: RequestContext, placeId: string) => {
    if (placeId !== 'org') traceProject(ctx, placeId)
  }

  /** Nothing new is written while knowledge is turned off; the folders' own switch closes the routes themselves. */
  const checkOn = (ctx: RequestContext, orgId: string) => {
    if (deps.flags.isEnabled('specs.knowledge', { orgId, userId: env.actor(ctx).userId })) return
    throw new ApiError('feature_disabled', 'Knowledge files are turned off for now.', { details: { flag: 'specs.knowledge' } })
  }

  const store = (ctx: RequestContext, orgId: string, placeId: string, page: { name: string; markdown: string; keep: string | null }, inTree: NonNullable<Parameters<typeof createNote>[5]>['inTree']) => {
    const actor = env.actor(ctx)
    // an empty page is a line without words: what is stored has at least one byte
    const input = { orgId, projectId: projectOf(placeId), name: page.name, markdown: page.markdown || '\n', documents: documentsOn(orgId, actor.userId), now: clock, personalData: { person: ctx.principal.kind !== 'api_token', keep: page.keep } }
    return createNote(deps.db, env.context(ctx), deps.objects, actor, input, { inTree })
  }

  return {
    'specs.knowledge.tree.level': {
      authz: { action: 'knowledge.read', orgFrom: 'params.orgId', resource: placeOf },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        trace(ctx, params.placeId)
        return readLevel(orgScope(ctx).tx, projectOf(params.placeId), query)
      },
    },

    'specs.knowledge.tree.createPage': {
      // its own transactions: the text is stored as an object between them
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: placeOf, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        trace(ctx, params.placeId)
        checkOn(ctx, params.orgId)
        const projectId = projectOf(params.placeId)
        let position: string | null = null
        const file = await store(ctx, params.orgId, params.placeId, { name: body.name, markdown: body.markdown, keep: body.keepPersonalData ?? null }, {
          async room(tx) {
            const at = await roomForPage(tx, env.context(ctx), env.actor(ctx), projectId, body)
            position = at.position
            return { folderId: at.folderId, name: await freeName(tx, projectId, body.name, null) }
          },
          made: (tx, id) => setPositions(tx, [{ kind: 'file', id, position }]),
        })
        ctx.log.info('Knowledge page added', { event: 'knowledge.page_added', file_id: file.id, project_id: projectId })
        return { file, documentId: file.documentId, folderId: file.folderId }
      },
    },

    'specs.knowledge.tree.write': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: placeOf, transaction: 'authz-only' },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        trace(ctx, params.placeId)
        checkOn(ctx, params.orgId)
        const projectId = projectOf(params.placeId)
        const { folderId } = params
        const who = env.actor(ctx)
        const looks = <T>(fn: (tx: OrgTx) => Promise<T>) => deps.db.withOrg(params.orgId, fn, { name: 'knowledge.tree.write', ...readsAs(who) })
        const pageThere = async (pageId: string) => {
          const file = await looks(async (tx) => fileJson(await requireFile(tx, pageId)))
          return { file, documentId: file.documentId, folderId }
        }
        const now = await looks((tx) => folderToWriteIn(tx, projectId, folderId))
        if (now.pageId !== null) return pageThere(now.pageId)
        try {
          const file = await store(ctx, params.orgId, params.placeId, { name: now.name, markdown: body.markdown, keep: body.keepPersonalData ?? null }, {
            async room(tx) {
              const at = await folderToWriteIn(tx, projectId, folderId)
              if (at.pageId !== null) throw new HasPage(at.pageId)
              return { folderId, name: await freeName(tx, projectId, at.name, null) }
            },
            made: (tx, id) => becomePage(tx, folderId, id),
          })
          ctx.log.info('Knowledge folder has a page', { event: 'knowledge.folder_written', folder_id: folderId, file_id: file.id, project_id: projectId })
          return { file, documentId: file.documentId, folderId }
        } catch (err) {
          if (err instanceof HasPage) return pageThere(err.pageId)
          throw err
        }
      },
    },

    'specs.knowledge.tree.move': {
      authz: { action: 'knowledge.manage', orgFrom: 'params.orgId', resource: placeOf },
      rateLimit: CHANGES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        trace(ctx, params.placeId)
        const projectId = projectOf(params.placeId)
        const { tx } = orgScope(ctx)
        await lockKnowledge(tx)
        const { folderId } = await moveInTree(tx, env.context(ctx), env.actor(ctx), projectId, body)
        const item = await readItem(tx, projectId, folderId, body.item)
        return { item, folderId }
      },
    },
  }
}
