/** ONE-3 (#2443): what matching needs of the running service: the databases of Cowork, the store of the map, and the switch. */
import { dataEnv } from '../../data-connections/env.ts'
import { standingIn } from '../../authz/own-roles.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { Viewer } from '../access.ts'
import { countingEntries, seenEntry } from '../counting.ts'
import { COMPANY_MAP_FLAG, sourcesEnv } from '../sources/env.ts'
import { matchEntries, type MapTexts } from './entries.ts'
import type { MatchEnv } from './work.ts'

/** The texts of the map for somebody, with the rights that they have at this moment. What they may not see is not there. */
export const mapTexts = ({ now }: { now: () => number }): MapTexts => ({
  async text(tx, reader, kind, id, which) {
    const standing = await standingIn(tx, reader.userId)
    if (!standing) return null
    // a match is ordered by a signed-in person, also where a job makes it: what somebody has only written is read for nobody else
    const viewer: Viewer = { userId: reader.userId, standing, isPerson: true }
    if (which === 'counts') return (await countingEntries(tx, viewer, { now: now(), keys: [{ kind, id }] })).entries[0]?.content ?? null
    const seen = await seenEntry(tx, viewer, { kind, id })
    return seen?.content ?? null
  },
})

export function matchEnv(deps: AppDeps): MatchEnv {
  const data = dataEnv(deps)
  return { ...data, matchesOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }), entries: matchEntries(sourcesEnv(deps), mapTexts(data)) }
}
