/** SHW-8: the largest file that a person may put into a workspace: what the installation allows, or less where the organisation chose less. */
import type { OrgTx } from '@nexgile/db'
import { fileLimitBytes, type OrgFileLimit } from '@nexgile/platform-client'

/** `settings.fileLimitMb` of the organisation, in MiB; null: nobody chose one. */
export async function chosenFileLimit(tx: OrgTx): Promise<number | null> {
  const [row] = await tx.named('orgs.file_limit')<{ mb: number | null }>`select (settings->>'fileLimitMb')::int as mb from organizations where id = ${tx.orgId} and deleted_at is null`
  return row?.mb ?? null
}

export const fileLimitOf = async (tx: OrgTx, mostMb: number): Promise<OrgFileLimit> => ({ mb: await chosenFileLimit(tx), mostMb })

export const uploadLimitBytes = async (tx: OrgTx, mostMb: number): Promise<number> => fileLimitBytes(await fileLimitOf(tx, mostMb))
