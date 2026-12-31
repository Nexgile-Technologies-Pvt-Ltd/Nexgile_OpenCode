/**
 * DPH-4: every way in which an agent's words can become the requirements of a page, in one place, so that all of them follow the same rules:
 * the project's writing rules for requirements with their part "In full depth" and its list of cases (docs/specs/skills.md#requirements-in-full-depth).
 *
 * `__tests__/requirement-ways.integration.ts` goes through {@link REQUIREMENT_WAYS} and reads what the model gets on each. The three lists
 * below it name everything else that an agent does; the test holds them to the code, so a new tool, job or step of a run fails it until
 * somebody says here whether it writes requirements, and gives it the rules when it does.
 */
import type { AgentChatTask } from '@nexgile/platform-client'
import type { SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import type { RecoveryJobKind } from './recovery/work-store.ts'

/**
 * How the rules reach the agent. `in_prompt`: their whole text stands in its message. `held`: the tool that writes answers `rules_not_read`
 * until the agent has read them in this answer (`mcp/turn-rules.ts`). `own_words`: its prompt says the same in its own words, with the list.
 */
export type RulesReach = 'in_prompt' | 'held' | 'own_words'

export interface RequirementWay {
  what: string
  rules: RulesReach
}

export const REQUIREMENT_WAYS = {
  chat: { what: 'A question in the chat: a new page, or a change of one', rules: 'held' },
  chat_about_page: { what: 'A question about the page that is open beside the chat, of a change or of a feature', rules: 'in_prompt' },
  new_change: { what: 'A new change from one or two sentences: its first draft, once the person agreed to the card', rules: 'in_prompt' },
  file: { what: 'A question with a picture or a file', rules: 'held' },
  draft: { what: 'A draft of a whole page, also of a spec that was made from feedback', rules: 'in_prompt' },
  refine: { what: 'A change of a page as somebody asks for it beside the page', rules: 'in_prompt' },
  run_area: { what: 'A part of the code in a long run', rules: 'in_prompt' },
  run_branch: { what: 'A branch of the approved tree in a long run', rules: 'in_prompt' },
  meeting: { what: 'What else a decision of a meeting needs, case by case', rules: 'own_words' },
  depth_check: { what: 'The second agent, which adds what a requirement does not say yet', rules: 'own_words' },
} as const satisfies Record<string, RequirementWay>
export type RequirementWayName = keyof typeof REQUIREMENT_WAYS

/**
 * What a piece of an agent's work does with requirements. `writes`: it writes new ones, on one of the ways above. `one_place`: it changes or
 * adds single sentences that a person decided or that the code says, in the form that the page has, and thinks of no new requirement.
 * `nothing`: none of its words stands in a requirement.
 */
export type RequirementWork = { does: 'writes'; way: RequirementWayName | readonly RequirementWayName[] } | { does: 'one_place' | 'nothing'; because: string }

const nothing = (because: string): RequirementWork => ({ does: 'nothing', because })
const onePlace = (because: string): RequirementWork => ({ does: 'one_place', because })
const FINDS = nothing('It sorts, compares or finds something, and people read what it found.')

/** The kinds of agent jobs (`registerAgentJobKind`). */
export const JOBS_AND_REQUIREMENTS: Readonly<Record<string, RequirementWork>> = {
  draft: { does: 'writes', way: 'draft' },
  refine: { does: 'writes', way: 'refine' },
  check_depth: { does: 'writes', way: 'depth_check' },
  meeting_cases: { does: 'writes', way: 'meeting' },
  feature_update: onePlace('It puts the requirements of a finished change onto the page of the feature as people approved them.'),
  requirement_form: onePlace('It puts the rules of a page into the form of today and keeps what they say.'),
  urgent_fix: onePlace('It says which rules a merged repair changed.'),
  feature_recheck: onePlace('It says which rules changed code no longer keeps.'),
  point_changes: onePlace('It puts the answer to an open point into the places that rest on it.'),
  difference_changes: onePlace('It puts what a person decided about a difference into the places that say the old thing.'),
  report_change: onePlace('It puts what a person decided in the report of a run onto the page that it is about.'),
  rewrite_rules: onePlace('It words a rule again that a reader found wrong, by the code that it rests on.'),
  reword_rules: onePlace('It words rules again with the word that the project decided on.'),
  check_sentences: onePlace('It puts the grammar of a sentence in order in which a word was exchanged.'),
  meeting_points: onePlace('It says in a sentence what was decided in a meeting, and a person puts it onto a page.'),
  expert_answers: onePlace('It says in sentences what a person answered, and that person reads them before they go anywhere.'),
  analyze_requirements: onePlace('It names what is unclear or missing in requirements, with other words for the one place.'),
  design_update: nothing('It changes the page of a design.'),
  check_against_code: FINDS,
  drift_check: FINDS,
  standards_check: FINDS,
  same_value: FINDS,
  outside_actions: nothing('It writes what has to be done in other systems, and a person says yes to each.'),
  check_rules: FINDS,
  check_new_words: FINDS,
  compare_features: FINDS,
  compare_old_specs: FINDS,
  find_rules_in_old_specs: FINDS,
  feature_second_look: FINDS,
  fork_difference: FINDS,
  sort_code: FINDS,
  read_past_versions: FINDS,
  read_past_work: FINDS,
  read_product: FINDS,
  weigh_report: FINDS,
  comment_checks: FINDS,
  group_feedback: FINDS,
  match_tickets: FINDS,
  theme_verdict: FINDS,
  product_tree: nothing('It names the features of a product, before any page of them is written.'),
  change_feature_tree: nothing('It changes the names and places of features, before any page of them is written.'),
  explain_rule: nothing('It answers why a rule is as it is.'),
  review_questions: nothing('It asks questions about a page.'),
  expert_questions: nothing('It asks questions.'),
  describe_chapters: nothing('It describes files of Knowledge.'),
  describe_drawings: nothing('It describes pictures of Knowledge.'),
  several_answers: nothing('It lets several models answer a question. What is written from it a person asks the chat for.'),
  skill_try: nothing('It tries a skill, and nothing of it is kept in the project.'),
}

const CHAT = ['chat', 'chat_about_page', 'new_change', 'file'] as const satisfies readonly RequirementWayName[]
const MEASURED = 'It writes a target into a section that has a form of its own, with numbers that people chose or that were measured.'

/** The tools of the chat and of a run that write (`SPECS_AGENT_WRITE_TOOLS`). `writes`: refused until the rules were read. */
export const TOOLS_AND_REQUIREMENTS: Readonly<Partial<Record<SpecsMcpToolName, RequirementWork>>> = {
  propose_document: { does: 'writes', way: [...CHAT, 'run_area', 'run_branch'] },
  suggest_spec_change: { does: 'writes', way: CHAT },
  suggest_from_copy: { does: 'writes', way: CHAT },
  suggest_quality_targets: onePlace(MEASURED),
  suggest_measured_targets: onePlace(MEASURED),
  propose_wireframe: nothing('It puts a drawing onto a page.'),
  propose_drawing: nothing('It draws.'),
  comment_on_document: nothing('It writes a comment.'),
  add_comment: nothing('It writes a comment.'),
  report_difference: nothing('It names a difference that a person decides.'),
  propose_open_point: nothing('It names a point that a person decides.'),
  propose_demands: nothing('It lists what a contract or a tender demands, in the words of that document.'),
  propose_demand_links: nothing('It links a demand to a requirement that is there.'),
  propose_goal_links: nothing('It links a goal to a requirement that is there.'),
  propose_question_sets: nothing('It writes questions.'),
  propose_terms: nothing('It writes the meaning of a word.'),
  propose_summary: nothing('It writes a summary for people who do not read the pages.'),
  propose_contract: nothing('It writes the description of an interface.'),
  propose_structure: nothing('It arranges pages in folders.'),
  propose_rename: nothing('It changes a title.'),
  propose_move: nothing('It moves something.'),
  propose_delete: nothing('It asks to delete something.'),
  propose_work_items: nothing('It writes work items, which have rules of their own.'),
  propose_work_item_changes: nothing('It changes work items, which have rules of their own.'),
  look_what_follows: nothing('It asks for a list of what to do in other systems.'),
  propose_test_cases: nothing('It writes test cases, which have rules of their own.'),
  propose_test_links: nothing('It links tests.'),
  propose_test_data: nothing('It writes data for tests.'),
  record_topics: nothing('It records which subjects no page speaks of.'),
  record_requirement_cases: nothing('It records which cases a requirement answers.'),
  propose_parity: nothing('It compares an old system with the new one.'),
  propose_difference_reasons: nothing('It gives the reasons of differences between two systems.'),
  propose_cutover: nothing('It writes the plan of a change-over.'),
  propose_closing: nothing('It writes the list for the end of a system.'),
  check_platform_upgrade: nothing('It checks an upgrade.'),
  propose_merge: nothing('It says how products become one.'),
  read_ticket_file: nothing('It reads.'),
  set_workflow_state: nothing('It keeps how far a run is.'),
  file_bug: nothing('It records a bug that a test found.'),
  write_programme_week: nothing('It writes the report of a week.'),
  note_for_next_run: nothing('It keeps a note.'),
  note_only_on_paper: nothing('It names what only documents promise, for a person.'),
  note_learning_patterns: nothing('It keeps what a skill could do better.'),
  propose_improvement: nothing('It proposes another text of a skill.'),
  triage_feedback: nothing('It sorts feedback.'),
  update_feedback_theme: nothing('It words a theme of feedback.'),
  merge_feedback_themes: nothing('It puts themes of feedback together.'),
}

/** What a press on a page asks the chat for (`AGENT_CHAT_TASKS`). */
export const TASKS_AND_REQUIREMENTS: Readonly<Record<AgentChatTask, RequirementWork>> = {
  new_change: { does: 'writes', way: 'new_change' },
  go_on: { does: 'writes', way: CHAT },
  propose_closing: nothing('It writes the list for the end of a system.'),
  propose_cutover: nothing('It writes the plan of a change-over.'),
  propose_difference_reasons: nothing('It gives the reasons of differences between two systems.'),
  check_platform_upgrade: nothing('It checks an upgrade.'),
  propose_merge: nothing('It says how products become one.'),
}

/** The answers that a long run asks for by itself (`RecoveryJobKind`); an area is a part of the code, a branch of the tree, or a page of the design. */
export const RUN_STEPS_AND_REQUIREMENTS: Readonly<Record<RecoveryJobKind, RequirementWork>> = {
  area: { does: 'writes', way: ['run_area', 'run_branch'] },
  merge: nothing('It looks for features that are the same.'),
  sources: nothing('It compares what people wrote with the pages, and people decide.'),
  map: nothing('It looks for the parts of the system.'),
}
