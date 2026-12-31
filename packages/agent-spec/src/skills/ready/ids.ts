/** In the order in which a page shows them. The folder of each is `packages/agent-spec/ready-skills/<id>`. */
export const READY_SKILL_IDS = [
  'reading-invoices', 'excel-files', 'meeting-minutes', 'letters-to-customers', 'comparing-offers', 'plain-language', 'research-with-sources', 'rule-tables',
  'word-files', 'powerpoint-files', 'pdf-files', 'tables-from-texts', 'complaints', 'translation', 'summaries', 'reading-contracts', 'travel-costs', 'checking-data',
  'it-tickets', 'questions-to-a-database', 'test-plans', 'planning-a-project', 'weekly-reports', 'job-advertisements', 'onboarding',
] as const
export type ReadySkillId = (typeof READY_SKILL_IDS)[number]
