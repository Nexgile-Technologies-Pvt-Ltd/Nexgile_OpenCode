/** A setting that has done its work and is taken away by the Runtime itself, in the transaction in which that work ends. */
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addSetting, type AreaTx, getNewestSetting, holdSettings } from '../store/index.ts'
import { settingDigest } from './desk.ts'
import { sealSetting } from './seal.ts'

/**
 * From now on what the settings file says holds again, or nothing. `by`: the person whose own change asked for it, and `approvedBy` the second one who agreed to that. Whoever calls it has done already
 * what the kind does when its setting goes: `apply` is not called. False: there is nothing to take away.
 */
export async function takeSettingAway(tx: AreaTx, { keys, clock }: { keys: RuntimeKeys; clock: Pick<Clock, 'now'> }, { name, by, approvedBy, reason }: { name: string; by: string; approvedBy: string | null; reason: string }): Promise<boolean> {
  const place = await holdSettings(tx)
  const newest = await getNewestSetting(tx, name)
  if (!place || !newest || newest.value === null) return false
  const row = { number: place.next, name, value: null, replaces: newest.number, backTo: 0, by, approvedBy, at: clock.now(), reason }
  await addSetting(tx, { ...row, ...sealSetting(keys, tx.area, row) })
  await addAreaEvent(tx, clock, { type: 'setting.changed', v: 1, actor: { kind: 'system' }, details: { number: row.number, name, value: settingDigest(null), replaces: newest.number, reason, backTo: 0, proposedBy: by } })
  return true
}
