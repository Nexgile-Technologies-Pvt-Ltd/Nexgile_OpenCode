/** CMP-6 (#2438): the routes of the notes and terms beside the company map (schemas: `@nexgile/platform-client` schemas/company-map-notes.ts; docs/cloud/company-map-notes.md). */
import type { COMPANY_NOTE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { keyOfName } from '../needs.ts'
import { deciderOf } from '../routes.ts'
import { viewerOf } from '../viewer.ts'
import { askWriter, type DecideEnv, decideNote } from './decide.ts'
import { knownWord, notesPage, placeIn } from './view.ts'

const READ = { action: 'company_map.read', orgFrom: 'params.orgId' } as const
const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
/** A form asks while somebody types. */
const WORDS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const DECISIONS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const ASKS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const OWN_ROWS = { none: 'writes its own company_map.* rows in the transaction of the decision' } as const

export function companyNoteHandlers(deps: AppDeps): Handlers<typeof COMPANY_NOTE_ROUTES> {
  const env: DecideEnv = { audit: deps.auditSink, now: deps.now, notifier: deps.notifier }
  return {
    'companyMapNotes.list': {
      authz: READ, rateLimit: READS, audit: null,
      handle(ctx, { query: { state, entry, query, cursor, limit } }) {
        const after = placeIn(cursor)
        if (after === undefined) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is none of this list' }] })
        return notesPage(orgScope(ctx).tx, viewerOf(ctx), { ...(state && { state }), ...(entry !== undefined && { entry: keyOfName(entry) }), ...(query !== undefined && { query }) }, { after, limit })
      },
    },
    // the service asks for the right of each decision, as for every entry (routes.ts)
    'companyMapNotes.decide': { authz: READ, rateLimit: DECISIONS, audit: OWN_ROWS, handle: async (ctx, { params, body }) => ({ note: await decideNote(env, orgScope(ctx).tx, deciderOf(ctx), params.noteId, body) }) },
    'companyMapNotes.ask': { authz: READ, rateLimit: ASKS, audit: OWN_ROWS, handle: async (ctx, { params }) => ({ note: await askWriter(env, orgScope(ctx).tx, deciderOf(ctx), params.noteId) }) },
    'companyMapNotes.known': { authz: READ, rateLimit: WORDS, audit: null, handle: async (ctx, { query }) => ({ entry: await knownWord(orgScope(ctx).tx, viewerOf(ctx), query.word) }) },
  }
}
