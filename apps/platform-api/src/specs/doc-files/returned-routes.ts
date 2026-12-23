/**
 * The routes of a Word file that came back (SGN-3.3; paths, bodies and answers in
 * packages/platform-client/src/schemas/specs-returned-files.ts). `returned.ts` does the work.
 *
 * While the kill switch `specs.returned_files` is off, the binder refuses both (its `gates.routes`); what was added stays.
 */
import { RETURNED_FILE_LIMITS, type SPECS_RETURNED_FILE_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { commentsEnv } from '../comments.ts'
import { actorOf, OWN_AUDIT, sharedDocumentResource, WRITES } from '../http.ts'
import { suggestionsEnv } from '../suggestions.ts'
import { addReturnedItems, readReturnedFile, type ReturnedEnv } from './returned.ts'
import { translator } from './words.ts'

/** Each file is read by a process of its own. */
const FILES: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: RETURNED_FILE_LIMITS.perHour, windowSeconds: 3600 }]

export function returnedFileHandlers(deps: AppDeps): Handlers<typeof SPECS_RETURNED_FILE_ROUTES> {
  const env = (): ReturnedEnv => ({ db: deps.db, comments: commentsEnv(deps), suggestions: suggestionsEnv(deps), t: translator() })
  return {
    'specs.returnedFiles.read': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: 'reads the file and changes nothing' },
      handle: (ctx, { params, bodyStream }) => readReturnedFile(env(), params.orgId, actorOf(ctx).userId, params.documentId, bodyStream ?? null),
    },

    'specs.returnedFiles.add': {
      authz: { action: 'specs.document.comment', orgFrom: 'params.orgId', resource: sharedDocumentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      handle: async (ctx, { params, body }) => ({ items: await addReturnedItems(env(), params.orgId, actorOf(ctx), params.documentId, body.items) }),
    },
  }
}
