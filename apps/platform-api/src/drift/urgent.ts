/**
 * The drift check of an urgent fix (IMP-5): a pull request recorded as one is merged first and its spec is owed, so its
 * check compares nothing, starts no agent and completes `neutral` with "Urgent, spec owed by 12 March 2027". Its merge
 * writes the draft of the spec (`specs/urgent-fixes/`).
 *
 * A pull request that has the label but is not recorded yet waits for the job that records it, which starts its check
 * over (`trigger: 'urgent'`). When the project's own limit of open debts refused it, the check says so and concludes as
 * the project's setting for a difference (`urgent_blocked`). A fix that was closed while its pull request is still open
 * is checked like any other pull request. With `specs.urgent_fixes` off nothing here applies.
 */
import type { OrgTx } from '@nexgile/db'
import { plainDate } from '@nexgile/spec-model/urgent-fix'
import { projectOfLabel, projectsOfRepository } from '../specs/urgent-fixes/label.ts'
import { enqueueRead } from '../specs/urgent-fixes/queue.ts'
import { countFixes, dayOf, fixesOfPullRequest, isBlocked } from '../specs/urgent-fixes/store.ts'
import type { CheckOutput } from './output.ts'
import type { DriftCheckRow } from './store.ts'

/** What an urgent pull request's check says instead of a verdict. */
export type UrgentReason = 'urgent_fix' | 'urgent_blocked'
export const isUrgentReason = (reason: string | null): reason is UrgentReason => reason === 'urgent_fix' || reason === 'urgent_blocked'

export interface UrgentCheck {
  projectId: string
  reason: UrgentReason
}

interface AskedPullRequest {
  number: number
  labels: readonly string[]
  title: string
  body: string
  headRef: string
}

/** What the head of a pull request gets: an urgent check, `wait` for the job that records it, or null for a normal one. */
export async function urgentCheckOf(
  tx: OrgTx,
  c: { repositoryId: string; pr: AskedPullRequest; /** The job that records urgent fixes read this pull request just now. */ read: boolean; deliveryId: string; now: number },
): Promise<UrgentCheck | 'wait' | null> {
  const projects = await projectsOfRepository(tx, c.repositoryId)
  const fixes = await fixesOfPullRequest(tx, c.repositoryId, c.pr.number)
  const owed = projects.find((p) => fixes.some((f) => f.projectId === p.projectId && f.state === 'open'))
  if (owed) return { projectId: owed.projectId, reason: 'urgent_fix' }
  if (fixes.length > 0) return null
  const asked = await projectOfLabel(tx, projects, c.pr)
  if (!asked) return null
  if (!c.read) {
    await enqueueRead(tx, { repositoryId: c.repositoryId, prNumber: c.pr.number, recheck: true }, `check:${c.deliveryId}`)
    return 'wait'
  }
  const { open } = await countFixes(tx, asked.projectId, dayOf(c.now))
  return isBlocked(asked.settings, open) ? { projectId: asked.projectId, reason: 'urgent_blocked' } : null
}

/** The output of an urgent check, with the date the spec is owed by as it is now. */
export async function urgentOutput(tx: OrgTx, row: Pick<DriftCheckRow, 'projectId' | 'repositoryId' | 'prNumber'>, reason: UrgentReason, detailsUrl: string, now: number): Promise<CheckOutput> {
  const page = detailsUrl.replace(/\/settings\/drift-checks\?.*$/, '/urgent-fixes')
  if (reason === 'urgent_blocked') {
    const { open } = await countFixes(tx, row.projectId, dayOf(now))
    return {
      title: 'Not recorded as urgent: too many specs are owed',
      summary: [
        `This pull request has the label for urgent fixes, but ${open === 1 ? '1 urgent fix of the project still owes its' : `${open} urgent fixes of the project still owe their`} spec, and the project takes no more until some are closed. Nothing was compared.`,
        'Close one of them and use Re-run on this check, or take the label off to have the pull request compared with its spec.',
        '',
        `[Open urgent fixes in Nexgile](${page}?show=open)`,
      ].join('\n'),
    }
  }
  const fix = (await fixesOfPullRequest(tx, row.repositoryId, row.prNumber)).find((f) => f.projectId === row.projectId)
  const by = fix ? ` by ${plainDate(fix.dueOn)}` : ''
  return {
    title: `Urgent, spec owed${by}`,
    summary: [
      'This pull request is recorded as an urgent fix, so it was not compared with a spec and nothing here stops the merge.',
      `The spec is owed${by}. After the merge an agent drafts it from the difference, as suggestions a person decides on.`,
      '',
      `[The urgent fix in Nexgile](${fix ? `${page}/${fix.id}` : page})`,
    ].join('\n'),
  }
}
