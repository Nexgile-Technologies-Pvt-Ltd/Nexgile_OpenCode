/** Installs the made-up company of ONT-8: Stockly, and beside it the returns desk. */
import { readFileSync } from 'node:fs'
import { SQL } from 'bun'
import { RETURNS_DESK_SQL } from '@nexgile/agent-ontology/bench'
import { installStockly } from '../../../../../infra/dev/fake-business/stockly.ts'

/** `adminUrl`: a database of this machine that holds nothing else. `installStockly` refuses every other one. */
export async function installCompany(adminUrl: string): Promise<void> {
  await installStockly(adminUrl)
  const sql = new SQL(adminUrl, { max: 1 })
  try {
    await sql.unsafe(`begin;\ndrop schema if exists service cascade;\n${readFileSync(RETURNS_DESK_SQL, 'utf8')}commit;`)
  } finally { await sql.close() }
}
