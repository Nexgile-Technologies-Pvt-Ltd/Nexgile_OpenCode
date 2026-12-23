/**
 * DBR-6: the made-up night of 60 batch jobs (`packages/spec-model/src/__tests__/night-batch.ts`) for the runs of **Reverse
 * engineering**: the repository with the JCL of its jobs and their programs, and the plan of its scheduler, which somebody
 * imported. Two things do not fit: the plan forgets that `PAYCALC` reads what `PAYEXT` writes, and the program of `PAYRPT` is
 * not in the code. No folder holds the files.
 */
import { JOB_COLUMNS, jobRow } from '@nexgile/spec-model/job-plan'
import { nightJcl, nightWith } from '../../../../packages/spec-model/src/__tests__/night-batch.ts'
import { FIXTURE_REPOSITORY_OWNER, fixtureId, loadSkillFixture, type SkillFixture } from './fixtures.ts'
import type { SkillConfigTable } from './harness.ts'

export const NIGHT_JOBS = nightWith({ PAYCALC: { waitsForJobs: ['PAYTIM'] } })

/** The project `RUL` with the repository of the night in place of its own. */
export function nightFixture(): SkillFixture {
  const { 'cobol/PAYRPTP.cbl': _, ...files } = nightJcl(NIGHT_JOBS)
  return {
    ...loadSkillFixture('brownfield-rules'),
    repository: `${FIXTURE_REPOSITORY_OWNER}/night-demo`,
    repositoryId: fixtureId('batch-jobs', 'night-demo'),
    repositoryFiles: Object.keys(files).sort(),
    repositoryOverlay: files,
  }
}

export const NIGHT_PLAN: SkillConfigTable = {
  name: 'Night plan',
  jobs: true,
  takenOn: '2026-12-03',
  key: ['job'],
  columns: [...JOB_COLUMNS],
  rows: NIGHT_JOBS.map(jobRow),
}
