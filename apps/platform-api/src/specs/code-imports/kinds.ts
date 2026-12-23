/**
 * Which repositories are not code (DBR-1.2): an imported database is one of a project's repositories, but it has no place
 * where a team's code has one. Uploaded code (RPO-17) is code like that of a Git host. The name says which it is: the
 * platform gives it, with the folder of its kind, and nobody changes it.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_IMPORT_FOLDERS } from '@nexgile/platform-client'

const FOLDER = `${CODE_IMPORT_FOLDERS.database}/`

export const isDatabaseCopy = (r: { provider: string; fullName: string }): boolean => r.provider === 'import' && r.fullName.startsWith(FOLDER)

/** The same in SQL, for the row `r` of `repositories`. */
export const databaseCopySql = (tx: OrgTx, r = tx.fragment`r`) => tx.fragment`(${r}.provider = 'import' and starts_with(${r}.full_name, ${FOLDER}))`
