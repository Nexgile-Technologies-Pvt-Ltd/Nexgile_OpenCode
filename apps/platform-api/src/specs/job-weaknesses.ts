/**
 * IMP-10: the weaknesses that an agent job came across while it wrote rules down from code (`feature_second_look`,
 * `feature_recheck`): to the project's security contacts (findings.ts), as `report_security_finding` does for a chat.
 *
 * These jobs have no tools of the platform, so their answer carries the weaknesses (`@nexgile/spec-model/job-weaknesses`).
 * Nothing of them is kept with the job, whose result the project reads: not that there was one either.
 */
import type { Db } from '@nexgile/db'
import { SECURITY_FINDING_LIMITS, SecurityFindingKindSchema, SecurityFindingSeveritySchema, type SecurityFindingEvidence } from '@nexgile/platform-client'
import type { JobWeakness } from '@nexgile/spec-model/job-weaknesses'
import type { AppDeps } from '../http/deps.ts'
import type { AgentJobRow } from './agent-jobs/store.ts'
import { findingsEnv, reportFinding, type FindingsEnv } from './findings.ts'

export interface WeaknessEnv {
  db: Db
  findings: FindingsEnv
  /** The kill switch `specs.security_findings`: while off, nothing is reported. */
  on: (who: { orgId: string; userId: string }) => boolean
}

export const weaknessEnv = (deps: AppDeps): WeaknessEnv => ({
  db: deps.db,
  findings: findingsEnv(deps),
  on: (who) => deps.flags.isEnabled('specs.security_findings', who),
})

const L = SECURITY_FINDING_LIMITS
const oneLine = (s: string, max: number): string => [...s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()].slice(0, max).join('')
/** Line breaks and tabs stay; no other control character. */
const multiLine = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ')

/** Reports what a job came across, for the person who asked for it. A weakness reported before counts as one more report. */
export async function reportJobWeaknesses(env: WeaknessEnv, job: Pick<AgentJobRow, 'id' | 'orgId' | 'projectId'>, requestedBy: string, found: ReadonlyArray<JobWeakness & { repository: string }>): Promise<void> {
  if (found.length === 0 || !env.on({ orgId: job.orgId, userId: requestedBy })) return
  await env.db.withOrg(
    job.orgId,
    async (tx) => {
      const [project] = await tx.named('specs.job_weaknesses.project')<{ id: string; key: string }>`select id, key from spec_projects where org_id = ${tx.orgId} and id = ${job.projectId}`
      if (!project) return
      for (const w of found) {
        const evidence = w.code.slice(0, L.evidence).map(
          (c): SecurityFindingEvidence => ({
            repository: w.repository,
            path: oneLine(c.path, L.pathChars),
            startLine: c.from,
            endLine: c.from === null ? null : Math.max(c.from, c.to ?? c.from),
            place: c.place === null ? null : oneLine(c.place, L.placeChars),
          }),
        )
        const title = oneLine(w.title, L.titleChars)
        await reportFinding(
          tx,
          env.findings,
          { userId: requestedBy, source: 'agent' },
          project,
          {
            title,
            description: multiLine(w.description).trim() || title,
            // an answer that names no known kind or severity is reported all the same: a person corrects the severity
            kind: SecurityFindingKindSchema.safeParse(w.kind).data ?? 'other',
            severity: SecurityFindingSeveritySchema.safeParse(w.severity).data ?? 'medium',
            evidence,
          },
          `agent-job:${job.id}`,
        )
      }
    },
    { name: 'specs.job_weaknesses.report' },
  )
}
