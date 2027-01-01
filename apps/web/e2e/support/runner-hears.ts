import { literal, systemSql } from '../specs/support/chat-turns.ts'
import { expect } from './fixtures.ts'

/**
 * Waits until the runner of a workspace asked the platform once more after now. With the answer to its heartbeat it hears that a feature was switched on or off,
 * so up to half a minute passes. A second is added, for a heartbeat that the platform was just answering.
 */
export async function runnerHears(workspaceId: string): Promise<void> {
  const last = async () => {
    const [rows] = JSON.parse(await systemSql([
      `select coalesce(extract(epoch from max(last_heartbeat_at)), 0)::float8 as last, extract(epoch from now())::float8 as now from runner_instances where workspace_id = ${literal(workspaceId)}`,
    ])) as [Array<{ last: number; now: number }>]
    return rows[0]!
  }
  const { now } = await last()
  await expect.poll(async () => (await last()).last, { timeout: 90_000, intervals: [2_000], message: 'the workspace asked the platform after the switch' }).toBeGreaterThan(now + 1)
}
