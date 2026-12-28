/** Whether the owner of a base stands for what it says now (docs/agents/knowledge-bases.md). */
import { dayOf } from '../ledger/index.ts'
import { type AreaTx, type BaseRow, getArea, getVersion, type VersionRow } from '../store/index.ts'

/** The last day on which agents may decide by this version, when that day is not over. Null: they may not. */
export const approvedOn = ({ needsApproval }: Pick<BaseRow, 'needsApproval'>, version: Pick<VersionRow, 'approvedUntil'> | null, day: string): string | null =>
  needsApproval && version?.approvedUntil && day <= version.approvedUntil ? version.approvedUntil : null

export async function isApprovedNow(tx: AreaTx, base: BaseRow, now: Date): Promise<boolean> {
  const version = await getVersion(tx, base.id, base.inUse)
  return approvedOn(base, version, dayOf(now, (await getArea(tx))!.timeZone)) !== null
}
