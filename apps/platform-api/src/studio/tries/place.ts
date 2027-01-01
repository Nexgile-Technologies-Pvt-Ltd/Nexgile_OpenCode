/**
 * Where a person can talk with an agent of a package (MDL-4, `STUDIO_TRY_PLACE_ROUTES`; docs/agents/try-a-draft.md, "From the models of a Runtime"), or improve it
 * from what went wrong (EVA-4, docs/agents/improve.md). The Console of a Runtime knows its own number and the package, and nothing of organisations and
 * projects. Only what this person sees is looked at, so everything else is the same 404: a Runtime of somebody else, a project that is shut to them, and an
 * organisation in which this part is off.
 */
import type { STUDIO_PLACES_FOR, STUDIO_TRY_PLACE_ROUTES, StudioTryPlace } from '@nexgile/platform-client'
import type { Tx } from '@nexgile/db'
import { standingIn } from '../../authz/own-roles.ts'
import { allowsInProject,  studioProjectGrant } from '../../authz/studio-project.ts'
import type { FlagKey } from '../../flags/registry.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { projectOf } from '../case-tests/store.ts'
import { actorOf } from '../projects/routes.ts'

const READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** The page to which the link leads needs all of them. */
const PARTS: Readonly<Record<(typeof STUDIO_PLACES_FOR)[number], readonly FlagKey[]>> = { try: ['studio.enabled', 'studio.gaps.cht', 'studio.gaps.mdl'], improve: ['studio.enabled', 'studio.gaps.qua'] }

interface Mine {
  id: string
  slug: string
}
/** The organisations of this person. */
const mine = (tx: Pick<Tx, 'named'>, userId: string) => tx.named('studio.try_place.organisations')<Mine>`
  select o.id, o.slug from memberships m join organizations o on o.id = m.org_id
  where m.user_id = ${userId} and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null order by o.id`

export function studioTryPlaceHandlers(deps: AppDeps): Handlers<typeof STUDIO_TRY_PLACE_ROUTES> {
  return {
    'me.tryPlace.find': {
      authz: async () => 'allow',
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }): Promise<StudioTryPlace> {
        const { userId } = actorOf(ctx)
        for (const { id: orgId, slug } of await deps.db.withUser(userId, (tx) => mine(tx, userId), { name: 'studio.try_place.mine' })) {
          if (deps.flags.firstDisabled(PARTS[query.for], { orgId, userId }) !== null) continue
          const projectId = await deps.db.withOrg(
            orgId,
            async (tx) => {
              // the digest of no release: whatever was released last from this package, else the project that has it
              const found = await projectOf(tx, query.runtime, { package: query.package, digest: '' })
              const who = found === null ? null : await standingIn(tx, userId)
              return found !== null && who && allowsInProject({ ...who, studioProject: await studioProjectGrant(tx, found, userId, who) }, 'studio.project.view') ? found : null
            },
            { userId, name: 'studio.try_place.find' },
          )
          if (projectId !== null) {
            deps.addressLists.require(ctx.principal, orgId)
            return { orgSlug: slug, projectId }
          }
        }
        throw new ApiError('not_found')
      },
    },
  }
}
