/** Whether a stop goes by a name that its area has now: for the route, and for the command on the server (#2096). */
import { everyModel } from '@nexgile/agent-runtime/models'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { type Covered, coveredBy, goesByName, type NamesNow, type NewStop } from '@nexgile/agent-runtime/stops'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { errorWords, type Log } from './log.ts'

/** The stop holds already, so nobody waits longer than this to hear about its name. */
const WAIT_MS = 3_000

export interface NamesOf {
  releases: Pick<StoredReleases, 'everyInUse'>
  areaSettings: Pick<AreaSettingsNow, 'look' | 'of'>
  log: Pick<Log, 'warn'>
}

async function namesNow({ releases, areaSettings }: NamesOf, area: string): Promise<NamesNow> {
  // another copy of the Runtime may have added a connection a moment ago
  await areaSettings.look()
  return {
    ...(await releases.everyInUse(area)),
    connections: [...Object.keys(areaSettings.of(area, 'connections')), ...Object.keys(areaSettings.of(area, 'modelConnections'))],
    models: Object.entries(areaSettings.of(area, 'models')).flatMap(([role, choice]) => everyModel(choice).map(({ model }) => ({ role, model }))),
  }
}

/** Never fails: the stop is set, and that is what counts. */
export async function coveredNow(of: NamesOf, area: string, { covers, id }: Pick<NewStop, 'covers' | 'id'>, waitMs = WAIT_MS): Promise<Covered> {
  if (!goesByName(covers)) return coveredBy({ covers, id }, null)
  let late: ReturnType<typeof setTimeout>
  const unknown = new Promise<null>((resolve) => {
    late = setTimeout(resolve, waitMs, null)
  })
  const names = namesNow(of, area).catch((err: unknown) => {
    of.log.warn('stop_name_not_looked_at', { area, ...errorWords(err) })
    return null
  })
  return coveredBy({ covers, id }, await Promise.race([names, unknown]).finally(() => clearTimeout(late)))
}
