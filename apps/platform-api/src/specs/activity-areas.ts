/**
 * To which place of the project's menu a line of its history belongs (#1865), so that a lead who asks "who changed the settings?" does not
 * read thousands of lines. The page **What happened** narrows by these areas, and they have the names of the menu.
 *
 * Every group of verbs (`specs.<group>.`) has its area here; `__tests__/activity-areas.test.ts` fails for a new group without one. What is
 * written about a text (a comment, a new version, a share) belongs where that document is: a design under Designs, a skill under Agents, a
 * note under Knowledge. A picture of a work item belongs to Work.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecActivityArea } from '@nexgile/platform-client'
import { AUDIT_ACTIONS } from '../audit/catalogue.ts'
import { VERBS_TOLD_IN_PROJECT } from '../audit/project-feed.ts'

/** Of the area of the document that the line is about. */
const OF_ITS_DOCUMENT = 'document'

export const AREA_OF_GROUP: Readonly<Record<string, SpecActivityArea | typeof OF_ITS_DOCUMENT>> = {
  agent_chat: 'agents',
  agent_job: OF_ITS_DOCUMENT,
  ai_test_result: 'tests',
  ai_test_set: 'tests',
  alert: OF_ITS_DOCUMENT,
  api_callers: 'requirements',
  approval_default: 'settings',
  approval_policy: 'settings',
  approval_template: 'settings',
  area_member: 'settings',
  area_step: 'requirements',
  attachment: OF_ITS_DOCUMENT,
  automation: 'agents',
  change_request: 'planning',
  closing: 'old_systems',
  code_drift_offer: 'quality',
  code_import: 'old_systems',
  code_owner: 'settings',
  code_sort: 'old_systems',
  code_upload: 'old_systems',
  comment: OF_ITS_DOCUMENT,
  company_map: 'settings',
  config_table: 'old_systems',
  connections: 'requirements',
  contents: OF_ITS_DOCUMENT,
  contract: 'requirements',
  contract_scope: 'requirements',
  control: 'quality',
  control_proof: 'quality',
  cutover: 'old_systems',
  demand: 'planning',
  demand_list: 'planning',
  demands: 'planning',
  design_category: 'designs',
  design_document: 'designs',
  difference: 'quality',
  document: OF_ITS_DOCUMENT,
  document_file: OF_ITS_DOCUMENT,
  drawing: 'knowledge',
  drift: 'quality',
  expert_interview: 'old_systems',
  feature: 'designs',
  feature_comparison: 'old_systems',
  feature_pair: 'old_systems',
  feature_recheck: 'old_systems',
  feature_retirement: 'requirements',
  feedback: 'feedback',
  figma: 'settings',
  finding: 'quality',
  findings: 'quality',
  goals: 'requirements',
  guest: 'settings',
  handover: 'settings',
  impact: 'requirements',
  knowledge: 'knowledge',
  looked_after: OF_ITS_DOCUMENT,
  lost_program: 'old_systems',
  measurement: 'old_systems',
  member: 'settings',
  new_code: 'quality',
  old_specs: 'old_systems',
  old_system: 'old_systems',
  open_point: 'quality',
  org_requirement_cases: 'settings',
  org_template: 'settings',
  org_term: 'settings',
  overlap: 'quality',
  own_topic: 'quality',
  parity: 'old_systems',
  parity_plan: 'old_systems',
  parity_runs: 'old_systems',
  past_version: OF_ITS_DOCUMENT,
  phase: 'requirements',
  places: 'requirements',
  platform_inventory: 'old_systems',
  platform_risk: 'old_systems',
  platform_upgrade: 'old_systems',
  past_work: 'work',
  pr_sync: 'settings',
  private_area: 'settings',
  product_fork: 'old_systems',
  product_merge: 'old_systems',
  programme: 'planning',
  programme_release: 'planning',
  programme_week: 'planning',
  project: 'settings',
  project_document: OF_ITS_DOCUMENT,
  project_request: 'work',
  publishing: 'settings',
  quality_entry: 'settings',
  question: 'quality',
  question_set: 'quality',
  recovery_run: 'old_systems',
  rehearsal: 'old_systems',
  release: 'planning',
  release_fixes: 'planning',
  release_policy: 'planning',
  repo: 'settings',
  repository: 'settings',
  repository_name_rule: 'settings',
  repository_template: 'settings',
  restricted: OF_ITS_DOCUMENT,
  rule: 'requirements',
  rule_change: 'requirements',
  rule_check: 'requirements',
  rule_reasons: 'requirements',
  rule_sample: 'requirements',
  requirement_case: OF_ITS_DOCUMENT,
  requirement_cases: 'settings',
  run_videos: 'settings',
  scope: 'planning',
  search: 'settings',
  security_contacts: 'settings',
  shared_requirement: 'requirements',
  skill: 'agents',
  skill_proposal: 'agents',
  source: OF_ITS_DOCUMENT,
  spec: 'requirements',
  standards: 'settings',
  status_proposal: 'work',
  status_proposals: 'work',
  steering: OF_ITS_DOCUMENT,
  suggestion: OF_ITS_DOCUMENT,
  summary: OF_ITS_DOCUMENT,
  systems: 'settings',
  template: 'settings',
  term: 'settings',
  test_accounts: 'settings',
  test_agent_run: 'tests',
  test_bug: 'tests',
  test_case: 'tests',
  test_case_rules: 'tests',
  test_cases: 'tests',
  test_data: 'tests',
  test_execution: 'tests',
  test_executions: 'tests',
  test_run: 'tests',
  topic: 'quality',
  topics: 'quality',
  tracker: 'settings',
  transition: 'old_systems',
  unused_code: 'old_systems',
  outside_actions: 'work',
  urgent_fix: 'work',
  usage_list: 'old_systems',
  value_change: OF_ITS_DOCUMENT,
  variants: 'settings',
  version: OF_ITS_DOCUMENT,
  versions: OF_ITS_DOCUMENT,
  view: 'work',
  word_change: OF_ITS_DOCUMENT,
  word_template: 'settings',
  work_item: 'work',
  work_item_statuses: 'settings',
  work_items: 'work',
  writing_standard: 'settings',
}

/** Verbs that belong elsewhere than the others of their group. */
export const AREA_OF_VERB: Readonly<Record<string, SpecActivityArea>> = {
  // a phase of the roadmap; the others are the phases of a spec
  'specs.phase.created': 'work',
  'specs.phase.updated': 'work',
  'specs.phase.deleted': 'work',
}

/** The kinds of documents that do not stand under Requirements. */
const AREA_OF_DOCUMENT: Readonly<Record<string, SpecActivityArea>> = { design: 'designs', system_design: 'designs', skill: 'agents', knowledge: 'knowledge' }

const groupOf = (verb: string): string => verb.split('.')[1] ?? ''
export const areaOfVerb = (verb: string): SpecActivityArea | typeof OF_ITS_DOCUMENT | undefined => AREA_OF_VERB[verb] ?? (Object.hasOwn(AREA_OF_GROUP, groupOf(verb)) ? AREA_OF_GROUP[groupOf(verb)] : undefined)

/** Every verb that a project's history can have. */
export const VERBS_OF_A_PROJECT: readonly string[] = [...new Set([...Object.keys(AUDIT_ACTIONS).filter((action) => action.startsWith('specs.')), ...VERBS_TOLD_IN_PROJECT])]

const verbsIn = (area: SpecActivityArea | typeof OF_ITS_DOCUMENT): string => `{${VERBS_OF_A_PROJECT.filter((verb) => areaOfVerb(verb) === area).join(',')}}`

/** Whether a row `a` of `spec_activity` belongs to the area. */
export function isInArea(tx: OrgTx, area: SpecActivityArea) {
  const kinds = Object.entries(AREA_OF_DOCUMENT)
  // of a document that is gone nothing says which kind it was: it stands under Requirements, as most of them did
  const isOfDocument =
    area === 'requirements' ? tx.fragment`not exists (select 1 from spec_documents d where d.org_id = a.org_id and d.id = a.document_id and d.kind = any(${`{${kinds.map(([kind]) => kind).join(',')}}`}::text[]))`
    : tx.fragment`exists (select 1 from spec_documents d where d.org_id = a.org_id and d.id = a.document_id and d.kind = any(${`{${kinds.filter(([, one]) => one === area).map(([kind]) => kind).join(',')}}`}::text[]))`
  const isOfItem = tx.fragment`coalesce(a.data ->> 'target_type' = 'work_item', false)`
  return tx.fragment`(a.verb = any(${verbsIn(area)}::text[]) or (a.verb = any(${verbsIn(OF_ITS_DOCUMENT)}::text[]) and
    ${area === 'work' ? isOfItem : tx.fragment`not ${isOfItem} and ${isOfDocument}`}))`
}
