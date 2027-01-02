/**
 * The name of a file about a whole organisation begins with it (END-5): whoever works for several has the files of all of them in one
 * folder, where "members-2026-12-31.csv" says of none of them whose people it lists.
 */
import type { OrgTx } from '@nexgile/db'

/** The organisation as its addresses name it: small letters, digits and hyphens. */
export async function slugForFile(tx: OrgTx): Promise<string> {
  const [org] = await tx.named('orgs.file_name')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  return org!.slug
}
