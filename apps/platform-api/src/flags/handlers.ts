/**
 * The flag and waitlist routes (OPS-16 steps 3 and 5).
 *
 * GET  /api/v1/orgs/:orgId/flags   flags.org      members of the organisation (anyone else 404, signed out 401)
 * GET  /api/v1/me/flags            flags.me       signed in; evaluated without an organisation
 * POST /api/v1/waitlist            waitlist.join  public, 5 per hour per address; always 202 with the same body
 *
 * The flag answers hold one boolean per key for the caller and nothing else: no rules, no lists of organisations,
 * no other organisation's values. `flags.org` has one more for each system of a connection that is opened by itself
 * (SWI-2, `tryPlaceKey`): `specs.arriving_meetings.zoom_meetings`.
 */
import { TRY_PLACES, TRY_SWITCHES, tryPlaceKey, type ROUTES } from '@nexgile/platform-client'
import { joinWaitlist } from '../beta/allowlist.ts'
import { memberIdOf } from '../authz/authorize.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { GIVEN_FLAG } from '../studio/given/env.ts'
import { TRIALS_FLAG } from '../studio/hosted/service.ts'

type Routes = typeof ROUTES

export function flagHandlers(deps: AppDeps): {
  'flags.org': HandlerDef<Routes['flags.org']>
  'flags.me': HandlerDef<Routes['flags.me']>
  'waitlist.join': HandlerDef<Routes['waitlist.join']>
} {
  /** What this installation has no place for, or nobody who does it, is off for everybody, whatever its switch says (HST-1, LIB-4). */
  const offered = <Flags extends Record<string, boolean>>(flags: Flags): Flags => ({
    ...flags, ...(!deps.config.trials && !deps.config.hosted && { [TRIALS_FLAG]: false }), ...(deps.config.givenCheckers.length === 0 && { [GIVEN_FLAG]: false }),
  })
  return {
    'flags.org': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 120, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const who = { orgId: params.orgId, userId: memberIdOf(ctx.principal) }
        const places = Object.fromEntries(TRY_PLACES.map((place) => [tryPlaceKey(place), deps.flags.isPlaceOn(TRY_SWITCHES[place], place, who)]))
        return { flags: { ...offered(deps.flags.flagsFor(who)), ...places } }
      },
    },
    'flags.me': {
      authz: async (ctx) => (memberIdOf(ctx.principal) ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 120, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { flags: offered(deps.flags.flagsFor({ userId: memberIdOf(ctx.principal) })) }
      },
    },
    'waitlist.join': {
      authz: { public: 'people without an account ask to join the beta (the sign-in page shows the form)' },
      // Within OPS-13's bound for account creation: 5 an hour from one address.
      rateLimit: [
        { key: 'ip', limit: 5, windowSeconds: 3600 },
        { key: 'global', limit: 600, windowSeconds: 3600 },
      ],
      audit: 'waitlist.joined',
      async handle(ctx, { body }) {
        const created = await joinWaitlist(deps.db, body, new Date(deps.now()))
        // The log says whether it was new; the answer never does.
        ctx.log.info('Waitlist entry received', { event: 'waitlist_joined', created })
        return { status: 'received' as const }
      },
    },
  }
}
