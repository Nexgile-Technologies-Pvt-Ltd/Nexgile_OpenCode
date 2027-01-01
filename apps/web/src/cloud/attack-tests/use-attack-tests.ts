/** What the attack tests page reads from the platform (SCN-6). */
import type { AttackTest, AttackTestAgreement, AttackTestHole, AttackTestRow, AttackTestStatus, AttackTestTarget, PlatformClient } from '@nexgile/platform-client'
import { useAnswer, type Read } from '../use-answer'
import { useRows, type Rows } from '../use-rows'

export type AttackTestsClient = Pick<PlatformClient, 'call'>

const OPEN: ReadonlySet<AttackTestStatus> = new Set(['queued', 'running', 'stopping'])
export const isAtWork = ({ status }: Pick<AttackTestRow, 'status'>): boolean => OPEN.has(status)

/** The targets this person may see, the newest first. */
export const useTargets = (client: AttackTestsClient, orgId: string): Read<readonly AttackTestTarget[]> =>
  useAnswer(orgId, (signal) => client.call('attackTests.targets.list', { params: { orgId } }, { signal }))

export const useTarget = (client: AttackTestsClient, orgId: string, targetId: string | null): Read<AttackTestTarget> =>
  useAnswer(targetId, (signal) => client.call('attackTests.targets.get', { params: { orgId, targetId: targetId! } }, { signal }))

/** The agreement of a target, or null when none was accepted yet. */
export const useAgreement = (client: AttackTestsClient, orgId: string, targetId: string | null): Read<AttackTestAgreement | null> =>
  useAnswer(targetId, (signal) => client.call('attackTests.agreement.get', { params: { orgId, targetId: targetId! } }, { signal }))

/** The runs, the newest first: of one target, or of every target this person may open. */
export const useRunRows = (client: AttackTestsClient, orgId: string, targetId: string | null): Rows<AttackTestRow> =>
  useRows(targetId ?? 'all', (query, signal) => client.call('attackTests.list', { params: { orgId }, query: { ...(query.cursor && { cursor: query.cursor }), ...(targetId && { targetId }) } }, { signal }), ({ id }) => id)

export const useRun = (client: AttackTestsClient, orgId: string, runId: string | null): Read<AttackTest> =>
  useAnswer(runId, (signal) => client.call('attackTests.get', { params: { orgId, runId: runId! } }, { signal }))

/** What a run got in by. Nothing is asked while it has shown nothing. */
export const useHoles = (client: AttackTestsClient, orgId: string, run: Pick<AttackTestRow, 'id' | 'counts' | 'status'> | null): Read<readonly AttackTestHole[]> => {
  const runId = run !== null && run.counts.findings > 0 ? run.id : null
  // a hole has its place in the list when the run is over
  return useAnswer(runId && `${runId} ${run!.counts.findings} ${run!.status}`, async (signal) => (await client.call('attackTests.holes', { params: { orgId, runId: runId! } }, { signal })).items)
}

/** The run that stands in the first card: the one at work, or else the newest. */
export const firstOf = (rows: readonly AttackTestRow[]): AttackTestRow | null =>
  rows.find(isAtWork) ?? [...rows].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null
