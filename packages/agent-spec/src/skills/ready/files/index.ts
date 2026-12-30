// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillId } from '../ids.ts'
import type { ReadySkillFiles } from '../index.ts'

export const READY_SKILL_FILES: Readonly<Record<ReadySkillId, () => Promise<{ default: ReadySkillFiles }>>> = {
  'reading-invoices': () => import('./reading-invoices.ts'),
  'excel-files': () => import('./excel-files.ts'),
  'meeting-minutes': () => import('./meeting-minutes.ts'),
  'letters-to-customers': () => import('./letters-to-customers.ts'),
  'comparing-offers': () => import('./comparing-offers.ts'),
  'plain-language': () => import('./plain-language.ts'),
  'research-with-sources': () => import('./research-with-sources.ts'),
  'rule-tables': () => import('./rule-tables.ts'),
  'word-files': () => import('./word-files.ts'),
  'powerpoint-files': () => import('./powerpoint-files.ts'),
  'pdf-files': () => import('./pdf-files.ts'),
  'tables-from-texts': () => import('./tables-from-texts.ts'),
  'complaints': () => import('./complaints.ts'),
  'translation': () => import('./translation.ts'),
  'summaries': () => import('./summaries.ts'),
  'reading-contracts': () => import('./reading-contracts.ts'),
  'travel-costs': () => import('./travel-costs.ts'),
  'checking-data': () => import('./checking-data.ts'),
  'it-tickets': () => import('./it-tickets.ts'),
  'questions-to-a-database': () => import('./questions-to-a-database.ts'),
  'test-plans': () => import('./test-plans.ts'),
  'planning-a-project': () => import('./planning-a-project.ts'),
  'weekly-reports': () => import('./weekly-reports.ts'),
  'job-advertisements': () => import('./job-advertisements.ts'),
  'onboarding': () => import('./onboarding.ts'),
}
