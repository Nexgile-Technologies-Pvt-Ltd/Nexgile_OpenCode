/** Whom a note on a picture can name (FLW-8, `STUDIO_NOTE_ROUTES`; docs/agents/notes.md). Only whoever may write a note asks for that. */
import type { STUDIO_NOTE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import { findPeople } from './people.ts'

export function studioNoteHandlers(): Handlers<typeof STUDIO_NOTE_ROUTES> {
  return {
    'studio.notes.people': {
      authz: { action: 'studio.package.edit', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 600, windowSeconds: 60 },
      audit: null,
      handle: (ctx, { params, query }) => findPeople(orgScope(ctx).tx, params.projectId, query.q),
    },
  }
}
