/**
 * The state of an entry that a watch has stopped. Several reasons can hold one entry at the same time: its tool and its database have
 * changed, and its last day is over. It is used again when the last of them is gone, and never when a person has stopped it.
 */
import { type AreaTx, BY_ITS_DAYS, holdEntryStates, listEntryStates, listFindings, listOpenToolChanges, setEntryState } from '../store/index.ts'
import { reasonOfFinding, reasonOfTool } from './words.ts'

const BY = 'watch:'

/** Brings the state of an entry to what its open reasons say. `digest` is of the content that is in use now. */
export async function settleEntry(tx: AreaTx, { package: name, entry, digest }: { package: string; entry: string; digest?: string }, at: Date): Promise<'stopped' | 'free' | 'same'> {
  await holdEntryStates(tx)
  const [state] = await listEntryStates(tx, name, [entry])
  const isOutdated = state?.state === 'outdated'
  // what a person has decided is not a matter of a watch
  if (isOutdated && !state.changedBy?.startsWith(BY)) return 'same'
  const [tool] = await listOpenToolChanges(tx, { package: name, entry, account: null, limit: 1 })
  const findings = tool ? [] : await listFindings(tx, { only: [{ package: name, entry }], states: ['stopped'] })
  // the days hold up only those versions whose days are over: another reason holds up all of them, so it goes first
  const finding = findings.find(({ kind }) => kind !== 'dates') ?? findings[0]
  const row = { package: name, entry, digest: digest ?? state?.digest ?? '', at, endsAt: state?.endsAt }
  if (tool || finding) {
    const [by, reason] = tool ? [`${BY}tools`, reasonOfTool(tool)] : [finding!.kind === 'dates' ? BY_ITS_DAYS : `${BY}${finding!.kind}`, reasonOfFinding(finding!)]
    if (!isOutdated || state.reason !== reason || state.changedBy !== by || state.digest !== row.digest) await setEntryState(tx, { ...row, state: 'outdated', reason, by })
    return isOutdated ? 'same' : 'stopped'
  }
  if (!isOutdated) return 'same'
  await setEntryState(tx, { ...row, state: 'approved', by: state.changedBy })
  return 'free'
}
