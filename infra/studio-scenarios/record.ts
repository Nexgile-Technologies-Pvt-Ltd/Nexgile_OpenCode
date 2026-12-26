/** The record of the Runtime "Scenarios", out of its database on this machine: what a check has seen stands there and in no answer to Studio. */
import { SQL } from 'bun'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentsPorts } from '../../scripts/agents-dev.ts'
import { clusterUrl } from '../../scripts/agents-dev/cluster.ts'
import { ROOT } from './studio.ts'

const file = join(ROOT, 'infra/.env.local')
const ports = agentsPorts(process.env, existsSync(file) ? readFileSync(file, 'utf8') : null)
let database: SQL | undefined

export interface Checked { place: string; verdict: string; raisesApproval: boolean; found: Array<{ by?: string; kind: string; rule: string; count: number }>; marks: Array<{ by?: string; kind: string; count: number }>; gaps: unknown[] }
/** What the checks of content said about a run, in their order. A try has the number of its run. */
export async function checksOf(runId: string): Promise<Checked[]> {
  database ??= new SQL(clusterUrl(ports.postgres, 'scenario_runtime'), { max: 2 })
  const rows = await database<Array<{ details: Checked }>>`select details from run_events where run_id = ${runId} and type = 'content.checked' order by number`
  return rows.map(({ details }) => details)
}
