/**
 * The routes of Studio: a table of its own, because the web app loads it alone for Studio's pages (`createClient`'s `routesOf`). Making the
 * schemas of every route takes a browser nearly half a second, and Studio needs a sixth of them. `routes.ts` holds these too.
 */
import { STUDIO_ROUTES } from './schemas/studio.ts'
import { STUDIO_ACCESS_ROUTES } from './schemas/studio-access.ts'
import { STUDIO_ONE_PERSON_ROUTES } from './schemas/studio-one-person.ts'
import { STUDIO_BRANCH_ROUTES } from './schemas/studio-branches.ts'
import { STUDIO_PROMOTION_ROUTES } from './schemas/studio-promotions.ts'
import { STUDIO_WAY_ROUTES } from './schemas/studio-ways.ts'
import { STUDIO_LOCK_ROUTES } from './schemas/studio-locks.ts'
import { STUDIO_UNIT_ROUTES } from './schemas/studio-units.ts'
import { STUDIO_UNIT_RULE_ROUTES } from './schemas/studio-unit-rules.ts'
import { STUDIO_NOTE_ROUTES } from './schemas/studio-notes.ts'
import { STUDIO_PACKAGES_ROUTES } from './schemas/studio-packages.ts'
import { STUDIO_ASSISTANT_ROUTES } from './schemas/studio-assistant.ts'
import { STUDIO_DOCUMENT_ROUTES } from './schemas/studio-documents.ts'
import { STUDIO_AGENT_ROUTES } from './schemas/studio-agents.ts'
import { STUDIO_ALL_RUNTIMES_ROUTES } from './schemas/studio-all-runtimes.ts'
import { STUDIO_BUILDERS_ROUTES } from './schemas/studio-builders.ts'
import { STUDIO_USE_ROUTES } from './schemas/studio-use.ts'
import { STUDIO_REGISTRY_ROUTES } from './schemas/studio-registry.ts'
import { STUDIO_PART_ROUTES } from './schemas/studio-parts.ts'
import { STUDIO_PIPELINE_ROUTES } from './schemas/studio-pipeline.ts'
import { STUDIO_PROGRESS_ROUTES } from './schemas/studio-progress.ts'
import { STUDIO_PROTECT_ROUTES } from './schemas/studio-protect.ts'
import { GIVEN_CHECKER_ROUTES, STUDIO_GIVEN_ROUTES } from './schemas/studio-given.ts'
import { STUDIO_STORE_ROUTES } from './schemas/studio-store.ts'
import { STUDIO_CONTENT_RULES_ROUTES } from './schemas/studio-content-rules.ts'
import { STUDIO_RULE_MEASURE_ROUTES } from './schemas/studio-rule-measures.ts'
import { STUDIO_RULE_SETS_ROUTES } from './schemas/studio-rule-sets.ts'
import { STUDIO_RULE_PAPERS_ROUTES } from './schemas/studio-rule-papers.ts'
import { STUDIO_RULES_PERIOD_ROUTES } from './schemas/studio-rules-period.ts'
import { STUDIO_RULE_TRY_ROUTES } from './schemas/studio-rule-tries.ts'
import { STUDIO_CASE_TEST_ROUTES } from './schemas/studio-case-tests.ts'
import { STUDIO_TREND_ROUTES } from './schemas/studio-test-trend.ts'
import { STUDIO_CLASS_ROUTES } from './schemas/studio-classes.ts'
import { STUDIO_JUDGE_ROUTES } from './schemas/studio-judges.ts'
import { STUDIO_ROUND_ROUTES } from './schemas/studio-rounds.ts'
import { STUDIO_FINDING_ROUTES } from './schemas/studio-agent-findings.ts'
import { STUDIO_ALL_FINDINGS_ROUTES } from './schemas/studio-findings-of-all.ts'
import { STUDIO_IMPROVE_ROUTES } from './schemas/studio-improve.ts'
import { STUDIO_MODEL_CHOICE_ROUTES } from './schemas/studio-model-choice.ts'
import { STUDIO_SYSTEMS_ROUTES } from './schemas/studio-systems.ts'
import { STUDIO_HOSTED_ROUTES } from './schemas/studio-hosted.ts'
import { STUDIO_HOSTED_COPIES_ROUTES } from './schemas/studio-hosted-copies.ts'
import { HOSTED_OPERATOR_ROUTES, STUDIO_HOSTED_WATCH_ROUTES } from './schemas/studio-hosted-watch.ts'
import { STUDIO_TRIAL_ROUTES, TRIAL_OPERATOR_ROUTES } from './schemas/studio-trials.ts'
import { STUDIO_ANSWER_ROUTES } from './schemas/studio-answers.ts'
import { STUDIO_TABLES_ROUTES } from './schemas/studio-tables.ts'
import { STUDIO_COMPANY_MAP_ROUTES } from './schemas/studio-company-map.ts'
import { STUDIO_DECISION_TABLE_ROUTES } from './schemas/studio-decision-tables.ts'
import { STUDIO_TEXT_ROUTES } from './schemas/studio-texts.ts'
import { STUDIO_SKILL_ROUTES } from './schemas/studio-skills.ts'
import { STUDIO_SKILL_SOURCE_ROUTES } from './schemas/studio-skill-source-routes.ts'
import { STUDIO_READY_SKILL_ROUTES } from './schemas/studio-ready-skills.ts'
import { STUDIO_GIT_ROUTES } from './schemas/studio-git.ts'
import { STUDIO_MAIL_DESIGN_ROUTES } from './schemas/studio-mail-designs.ts'
import { STUDIO_TOOL_TEXTS_ROUTES } from './schemas/studio-tool-texts.ts'
import { STUDIO_MAP_ROUTES } from './schemas/studio-map.ts'
import { STUDIO_LINK_ROUTES } from './schemas/studio-link.ts'
import { STUDIO_PROJECT_ROUTES } from './schemas/studio-projects.ts'
import { STUDIO_RUNTIME_ROUTES } from './schemas/studio-runtimes.ts'
import { STUDIO_RELEASE_ROUTES } from './schemas/studio-releases.ts'
import { STUDIO_TESTS_ROUTES } from './schemas/studio-tests.ts'
import { STUDIO_TRIES_ROUTES } from './schemas/studio-tries.ts'
import { STUDIO_TRY_FILE_ROUTES } from './schemas/studio-try-files.ts'
import { STUDIO_TOUR_ROUTES } from './schemas/studio-tours.ts'
import { STUDIO_TRY_PIN_ROUTES } from './schemas/studio-try-pins.ts'
import { STUDIO_TRY_PLACE_ROUTES } from './schemas/studio-try-place.ts'

export const STUDIO_AREA_ROUTES = {
  ...STUDIO_ROUTES,
  ...STUDIO_ACCESS_ROUTES,
  ...STUDIO_ONE_PERSON_ROUTES,
  ...STUDIO_BRANCH_ROUTES,
  ...STUDIO_PROMOTION_ROUTES,
  ...STUDIO_WAY_ROUTES,
  ...STUDIO_LOCK_ROUTES,
  ...STUDIO_UNIT_ROUTES,
  ...STUDIO_UNIT_RULE_ROUTES,
  ...STUDIO_PART_ROUTES,
  ...STUDIO_PIPELINE_ROUTES,
  ...STUDIO_NOTE_ROUTES,
  ...STUDIO_PACKAGES_ROUTES,
  ...STUDIO_ASSISTANT_ROUTES,
  ...STUDIO_DOCUMENT_ROUTES,
  ...STUDIO_STORE_ROUTES,
  ...STUDIO_GIVEN_ROUTES,
  ...GIVEN_CHECKER_ROUTES,
  ...STUDIO_TEXT_ROUTES,
  ...STUDIO_SKILL_ROUTES,
  ...STUDIO_SKILL_SOURCE_ROUTES,
  ...STUDIO_READY_SKILL_ROUTES,
  ...STUDIO_AGENT_ROUTES,
  ...STUDIO_REGISTRY_ROUTES,
  ...STUDIO_ALL_RUNTIMES_ROUTES,
  ...STUDIO_USE_ROUTES,
  ...STUDIO_BUILDERS_ROUTES,
  ...STUDIO_PROGRESS_ROUTES,
  ...STUDIO_PROTECT_ROUTES,
  ...STUDIO_GIT_ROUTES,
  ...STUDIO_CASE_TEST_ROUTES,
  ...STUDIO_TREND_ROUTES,
  ...STUDIO_JUDGE_ROUTES,
  ...STUDIO_ROUND_ROUTES,
  ...STUDIO_IMPROVE_ROUTES,
  ...STUDIO_FINDING_ROUTES,
  ...STUDIO_MODEL_CHOICE_ROUTES,
  ...STUDIO_ALL_FINDINGS_ROUTES,
  ...STUDIO_CLASS_ROUTES,
  ...STUDIO_TRIAL_ROUTES,
  ...STUDIO_HOSTED_ROUTES,
  ...STUDIO_HOSTED_COPIES_ROUTES,
  ...STUDIO_HOSTED_WATCH_ROUTES,
  ...HOSTED_OPERATOR_ROUTES,
  ...TRIAL_OPERATOR_ROUTES,
  ...STUDIO_CONTENT_RULES_ROUTES,
  ...STUDIO_RULE_SETS_ROUTES,
  ...STUDIO_RULE_PAPERS_ROUTES,
  ...STUDIO_RULES_PERIOD_ROUTES,
  ...STUDIO_RULE_TRY_ROUTES,
  ...STUDIO_RULE_MEASURE_ROUTES,
  ...STUDIO_SYSTEMS_ROUTES,
  ...STUDIO_TABLES_ROUTES,
  ...STUDIO_ANSWER_ROUTES,
  ...STUDIO_DECISION_TABLE_ROUTES,
  ...STUDIO_COMPANY_MAP_ROUTES,
  ...STUDIO_MAIL_DESIGN_ROUTES,
  ...STUDIO_MAP_ROUTES,
  ...STUDIO_TOOL_TEXTS_ROUTES,
  ...STUDIO_PROJECT_ROUTES,
  ...STUDIO_RUNTIME_ROUTES,
  ...STUDIO_LINK_ROUTES,
  ...STUDIO_RELEASE_ROUTES,
  ...STUDIO_TESTS_ROUTES,
  ...STUDIO_TRIES_ROUTES,
  ...STUDIO_TRY_FILE_ROUTES,
  ...STUDIO_TOUR_ROUTES,
  ...STUDIO_TRY_PIN_ROUTES,
  ...STUDIO_TRY_PLACE_ROUTES,
} as const
