/** The next version of a knowledge base with other settings (KBS-4): whether it answers at once, and what the record says. */
import { dayOf } from '../ledger/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { EARLIER_SETTINGS } from '../search/index.ts'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { type AreaTx, type BaseRow, getArea, getVersion, letAnswer, type MadeBy, type SearchSettings, type VersionRow } from '../store/index.ts'
import { saidOfDays } from './days.ts'
import { actorOf, ofVersion } from './of-version.ts'
import { tellBaseOwners } from './owners.ts'

/** What of the settings is different, with what it was and what it is. */
export function settingsChanged(before: SearchSettings | null, after: SearchSettings | null): { before: JsonObject; after: JsonObject } {
  // a base from before there were settings keeps none when its documents are only read again
  if (after === null) return { before: {}, after: {} }
  const from = before ?? EARLIER_SETTINGS
  const names = (Object.keys(after) as Array<keyof SearchSettings>).filter((name) => !Bun.deepEquals(from[name], after[name]))
  const only = (settings: SearchSettings) => JSON.parse(JSON.stringify(Object.fromEntries(names.map((name) => [name, settings[name]])))) as JsonObject
  return { before: only(from), after: only(after) }
}

/**
 * `base`: as it was before this version came. Where the owner has to approve, it answers at once only when the owner wants it so and nothing else waits:
 * the documents are those that they have approved, so that approval still holds.
 */
export async function settingsAnswer(tx: AreaTx, clock: Pick<Clock, 'now'>, base: BaseRow, version: VersionRow, { madeBy, mayApprove }: { madeBy: MadeBy; mayApprove: boolean }): Promise<boolean> {
  const at = clock.now()
  const answers = !base.needsApproval || (mayApprove && base.latest === base.inUse)
  if (answers) {
    const inUse = await getVersion(tx, base.id, base.inUse)
    const until = inUse?.approvedUntil ?? null
    const holds = base.needsApproval && until !== null && until >= dayOf(at, (await getArea(tx))!.timeZone)
    await letAnswer(tx, base.id, version.number, at, holds ? { by: madeBy.id, at, note: inUse!.note, until } : null)
  }
  await tellBaseOwners(tx, at)
  await addAreaEvent(tx, clock, { type: 'base.version', v: 1, actor: actorOf(madeBy), details: { ...ofVersion(base, version), ...(await saidOfDays(tx, base, version)), change: null, answers, settings: settingsChanged(base.settings, version.settings) } })
  return answers
}
