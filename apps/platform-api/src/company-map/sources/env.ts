/** What the sources of the company map need of the running service (CMP-3). */
import type { OrgTx } from '@nexgile/db'
import { DATA_FLAG, type DataEnv, dataEnv } from '../../data-connections/env.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { Viewer } from '../access.ts'
import { entriesPerSource } from '../counting.ts'
import { COMPANY_MAP_FLAG } from '../flag.ts'

export { COMPANY_MAP_FLAG }

/** How many entries of the map rest on each of these keys, as far as this person sees them. `viewer` null: all there are, for the audit log. */
export type CountEntries = (tx: OrgTx, keys: readonly string[], viewer: Viewer | null) => Promise<Map<string, number>>

export interface SourcesEnv extends Pick<DataEnv, 'db' | 'now' | 'log' | 'audit' | 'encryptForOrg' | 'decryptForOrg'> {
  /** The company map. */
  isOn: (orgId: string) => boolean
  /** The databases of Cowork. While they are off nobody can ask one, and so no way leads over them. */
  isDataOn: (orgId: string) => boolean
  countEntries: CountEntries | null
}

export function sourcesEnv(deps: AppDeps): SourcesEnv {
  const { db, now, log, audit, encryptForOrg, decryptForOrg } = dataEnv(deps)
  return { db, now, log, audit, encryptForOrg, decryptForOrg, isOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }), isDataOn: (orgId) => deps.flags.isEnabled(DATA_FLAG, { orgId }), countEntries: entriesPerSource }
}
