/**
 * CTL-7 (#2387): when a person's own sign-ins at sources end without them: they leave the organisation (or are removed), the
 * organisation is deleted, or they are disabled. The rows go first, and the sources are told then.
 */
import { registerOnUserDisabled } from '../identity/hooks.ts'
import { auditActorOf, registerOnMemberLeaving, registerOnOrgDeleted } from '../orgs/hooks.ts'
import type { PersonSources } from './service.ts'

export function registerPersonSourceHooks(sources: PersonSources): () => void {
  const removers = [
    // read while the membership is there, since the rows go with it
    registerOnMemberLeaving('person_sources', async (tx, { orgId, userId }) => {
      const taken = await sources.takeEverywhere(tx, userId)
      if (taken.length === 0) return null
      return async (tx, event) => {
        for (const { source } of taken) {
          await sources.record(tx, { orgId, userId: null, meta: event.actor, actor: auditActorOf(event) }, 'person_source.signed_out', source.id, { kind: source.kind, reason: 'left', people: 1, user_id: userId }, event.audit)
        }
        sources.giveAllBack(taken)
      }
    }),
    registerOnOrgDeleted('person_sources', async (orgId, ctx) => {
      const taken = await ctx.db.withOrg(
        orgId,
        async (tx) => {
          const taken = await sources.takeEverywhere(tx, null)
          for (const { source, people } of taken) await sources.record(tx, { orgId, userId: null, meta: null }, 'person_source.signed_out', source.id, { kind: source.kind, reason: 'org_deleted', people })
          return taken
        },
        { name: 'person_sources.org_deleted' },
      )
      sources.giveAllBack(taken)
      // how to give them back stands with the sources, so these go once that is done
      await sources.told()
      await ctx.db.withOrg(orgId, async (tx) => {
        await tx.named('person_sources.org_deleted_places')`delete from person_source_places where org_id = ${tx.orgId}`
        await tx.named('person_sources.org_deleted_sources')`delete from person_sources where org_id = ${tx.orgId}`
      }, { name: 'person_sources.org_deleted_rows' })
      if (taken.length > 0) ctx.log.info('Sign-ins at sources of a deleted organisation ended', { event: 'person_sources.org_deleted', org_id: orgId, sources: taken.length })
    }),
    registerOnUserDisabled('person_sources', async (_tx, event) => async () => sources.endEverywhere(event.userId)),
  ]
  return () => {
    for (const remove of removers) remove()
  }
}
