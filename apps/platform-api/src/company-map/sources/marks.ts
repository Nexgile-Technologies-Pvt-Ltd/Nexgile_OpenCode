/**
 * CMP-3 (#2435): which connections lead to the same database. Each has marks: digests of its system, machine and database under a secret of the organisation
 * (`@nexgile/agent-runtime/connectors/sql/alone`, marks.ts). Those of Cowork are made here at each look and kept nowhere; a Runtime tells its own.
 */
import { isOnlyHere, marksOf, type SourceMarks, SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { onlyReads, type OrgTx } from '@nexgile/db'
import type { DataEnv } from '../../data-connections/env.ts'
import { settingsOf } from '../../data-connections/place.ts'
import type { ConnectionRow } from '../../data-connections/store.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { textArray } from '../../modules/directory/store.ts'
import { keepSecretOfMarks, secretOfMarks } from './store.ts'

/** What binds the stored secret to its column (modules/keys/sealed-columns.ts). */
export const MARKS_LABEL = 'company-source-marks'

export type Marks = SourceMarks & { isOnlyHere: boolean }

/** Made when somebody needs it first. */
export async function secretFor(env: Pick<DataEnv, 'encryptForOrg' | 'decryptForOrg' | 'now'>, tx: OrgTx): Promise<Uint8Array> {
  const read = async (): Promise<Uint8Array | null> => {
    const kept = await secretOfMarks(tx)
    return kept && new Uint8Array(Buffer.from(new TextDecoder().decode(await env.decryptForOrg(tx, { label: MARKS_LABEL, id: tx.orgId }, unpackEncrypted(kept))), 'base64url'))
  }
  const before = await read()
  if (before) return before
  const made = crypto.getRandomValues(new Uint8Array(32))
  // while the database takes no changes, one for this look alone: no Runtime has another one, and the marks of Cowork are kept nowhere
  if (await onlyReads(tx)) return made
  await keepSecretOfMarks(tx, packEncrypted(await env.encryptForOrg(tx, { label: MARKS_LABEL, id: tx.orgId }, Buffer.from(made).toString('base64url'))), new Date(env.now()))
  return (await read())!
}

/** Every name that a relay has for the system that a database is behind. */
async function hostsBehind(tx: OrgTx, systemIds: readonly string[]): Promise<Map<string, string[]>> {
  if (systemIds.length === 0) return new Map()
  const rows = await tx.named('company_sources.relay_hosts')<{ id: string; hosts: string[] }>`select id, to_jsonb(hosts) as hosts from relay_systems where org_id = ${tx.orgId} and id = any(${textArray(systemIds)}::uuid[])`
  return new Map(rows.map(({ id, hosts }) => [id, hosts]))
}

export async function marksOfConnections(tx: OrgTx, secret: Uint8Array, rows: readonly ConnectionRow[]): Promise<Map<string, Marks>> {
  const behind = await hostsBehind(tx, rows.flatMap(({ relaySystemId }) => relaySystemId ?? []))
  return new Map(rows.flatMap((row) => {
    try {
      const settings = settingsOf(row)
      const hosts = (row.relaySystemId !== null && behind.get(row.relaySystemId)) || ('host' in settings && settings.host !== undefined ? [settings.host] : [])
      return [[row.id, { ...marksOf(settings, secret, hosts), isOnlyHere: isOnlyHere(hosts) }] as const]
    } catch (error) {
      // settings of another release that nobody can read: it fits nothing, and its own page says what is wrong
      if (error instanceof SqlFailure || (error instanceof Error && error.name === 'ZodError')) return []
      throw error
    }
  }))
}
