/**
 * Whether a project says who said something in a meeting (KNW-4, `spec_projects.speaker_names`): on the cards of a meeting, in the
 * list of sources and among the connections of a requirement. Without the names the time stays, and it is "a participant". The text
 * of the file is not changed: whoever may open it reads the names there.
 */
import type { OrgTx } from '@nexgile/db'
import { headingWithoutName } from '@nexgile/file-readers/transcript-text'

export async function keepsSpeakerNames(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.project.speaker_names')<{ kept: boolean }>`select speaker_names as kept from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return row?.kept !== false
}

/** The headings above a passage, without who speaks in a block of a transcript. */
export const pathWithoutNames = (path: readonly string[]): string[] => path.map(headingWithoutName)
