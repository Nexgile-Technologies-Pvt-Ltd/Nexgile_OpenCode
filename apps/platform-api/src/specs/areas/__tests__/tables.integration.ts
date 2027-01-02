/**
 * SGN-7: the database shows somebody with a role on a part of a project no more than the part, also when a read forgets to ask
 * (docs/adr/0027-project-areas.md). Two things could go round that, and both are listed here by hand:
 *
 * - a table that holds something of a project and has no policy `area_limit`;
 * - a function the platform's login may call that reads as its owner (`security definer`), whose reads no policy limits.
 *
 * A new one of either fails here until it has the policy, or a line that says why it needs none.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { orgsWorld, type OrgsWorld } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
}, 120_000)
afterAll(() => w?.close(), 60_000)

/** Tables that name something of a project, or could, and are shown whole. */
const WITHOUT: Record<string, string> = {
  activity_events: 'about the organisation: people, workspaces, billing; what happens in a project is in spec_activity',
  audit_events: 'read by the organisation\'s Owners and Admins, who have a role on every project',
  audit_names: 'what a thing of Studio was called, for the same readers of the audit log (END-5): the project is one of Studio, and whoever does not see it reads no name of it',
  data_exports: 'read by the person who asked for one, or by Owners and Admins',
  deletion_requests: 'read by the operators, and by Owners for the organisation',
  feature_comparison_features: 'ids only: the policy of feature_comparisons reads here which features it has, and hides the whole when one is hidden',
  file_transfers: 'files of a workspace, which is of one person',
  git_token_credentials: 'the organisation\'s connections to a Git host; Owners and Admins',
  knowledge_never_copied: 'keys of files that must not come back from a source; read by jobs',
  library_skill_versions: 'skills of the organisation\'s library',
  feature_join_rows: 'ids, numbers and the words of links to headings (DPH-7): no answer holds a row of it, only the join and its taking back read it',
  meeting_arrivals: 'the meetings of one person, which nobody else reads (KNW-6): the policy own_rows',
  meeting_choices: 'the same: which of their meetings a person lets into a project',
  org_rule_set_places: 'where a rule set of Cowork holds (CTL-6), by id: the name of an automation comes from `automations`, which has the filter',
  org_word_templates: 'the organisation\'s Word template',
  published_page_edits: 'ids and sums of changes on published pages (SRC-18): written and read by the job that publishes, and counted together with `published_pages`, which has the filter',
  requirement_case_lists: 'the cases that every requirement of the project goes through (DPH-3), which each page of theirs shows; no word of a document',
  relay_orders: 'encrypted orders to a relay and their answers (SRC-10): read by the relay and by the job that waits; its Admins see how many wait',
  shared_requirement_versions: 'published for every project of the organisation (SGN-6); the lists of the publishing project are no route in AREA_ROUTES',
  shared_requirements: 'the same: whether a place of use is one to decide does not depend on who reads it',
  spec_projects: 'its name and key, which the person sees; `specs/reads.ts` and the agent\'s prompt leave out its description for them',
  spec_project_members: 'who works on the project, which every person with a role there sees',
  studio_files: 'a project of Studio, which is no project of Specs and has no parts: whoever may see the project sees all of it (studio/access/)',
  studio_project_people: 'who may see a project of Studio, which each of them sees',
  studio_judge_measurements: 'which project of Studio measured a judge of the organisation (QUA-1): whoever does not see the project gets no number of it (studio/judges/store.ts)',
  studio_judge_tries: 'on which runs of a project of Studio somebody tried a judge that is a program, and what it said (EVA-5): the same as the project',
  studio_judged_runs: 'what judges could look at in the last tests of the project (EVA-5): the same',
  studio_project_locks: 'what is locked in a project of Studio, by whom and why (ORG-4): the same as the project',
  studio_unlock_asks: 'who asks to unlock it: whoever may unlock sees all of them, and the others their own (studio/locks/service.ts)',
  studio_runtime_orders: 'a try or the tests of a project of Studio (STU-12): the same',
  studio_tries: 'the same (STU-10)',
  studio_rounds: 'the same: a round of simulated users with an agent of it (QUA-4)',
  studio_wrong_looks: 'the same: what goes wrong most in the work of its agents (QUA-5)',
  studio_improvements: 'the same: a change for it that a Runtime tries (QUA-5)',
  studio_improve_decisions: 'the same: what people said to these changes (QUA-5)',
  studio_model_tries: 'the same: which models its agents were tried with, and what the tests said of them (BLD-2)',
  studio_agent_watches: 'the same: how often the work of its agents is looked at by itself (EVA-7)',
  studio_watch_months: 'the same: what that has cost in a month (EVA-7)',
  studio_try_days: 'the same: how many tries and tests a person had on a day, and what they cost (SEE-4)',
  studio_findings: 'the same: a mistake that comes again and again in the work of its agents (EVA-7)',
  studio_finding_sends: 'the same: what is on its way to a chat about such mistakes: numbers and names of agents (EVA-8)',
  studio_look_costs: 'the same: what the looks that people began have cost in a month (EVA-8)',
  studio_finding_days: 'the same: how often on each day (EVA-7)',
  studio_finding_runs: 'the same: how many runs an agent of it had on each day (EVA-7)',
  studio_finding_events: 'the same: what became of such a mistake, and what people said (EVA-7)',
  studio_try_pins: 'answers of its tries that somebody keeps for the next ones (FLW-10): the same, and one that is somebody\'s own is told to them alone (studio/tries/pins.ts)',
  studio_branches: 'the same: what a branch of it is called after, and what may be done with it (BLD-8)',
  studio_promotions: 'the same: which branch of it goes into which, with what people wrote about it (BLD-9)',
  studio_promotion_answers: 'the same: who said yes or no to that',
  studio_project_ways: 'the same: which way of the organisation it goes (BLD-9)',
  studio_step_values: 'the same: which places of its files belong to a step of that way, without what stands there (BLD-9)',
  studio_answer_marks: 'the same: whether an answer of its tries was right (DAT-6)',
  studio_versions: 'the same',
  studio_class_cases: 'the same: a case of a step whose right class people say (FLW-6)',
  studio_class_measurements: 'the same: how sure the model of a Runtime was of these cases (FLW-6)',
  studio_case_tests: 'the same: a test that a Runtime proposes for it (QUA-3)',
  studio_test_numbers: 'the same: the numbers of one of its test reports (QUA-6)',
  studio_chats: 'the same; each chat with the assistant is for its own person only (studio/assistant/service.ts)',
  studio_chat_documents: 'the same',
  studio_git_links: 'the same',
  studio_git_commits: 'the same',
  studio_maps: 'the same',
  studio_map_entries: 'the same; the words of a document in it are left out for who cannot open the document (studio/ontology/view.ts)',
  studio_map_decisions: 'the same',
  studio_tool_text_rounds: 'the same: a round of better texts for the calls of one service in its map (TOL-3)',
  studio_test_sets: 'the same',
  studio_test_cases: 'the same; a locked case is read by Owners and Admins only (studio/tests/service.ts)',
  studio_test_reports: 'the same; a report names no locked case (docs/agents/test-report.md)',
  studio_releases: 'the same',
  studio_trial_releases: 'the same: one of its releases that somebody sent to the trial of the organisation (HST-2)',
  studio_store_entries: 'something in the app store of the organisation, which is no project of Specs (studio/store/service.ts)',
  studio_project_origins: 'the same as a project of Studio',
  studio_text_uses: 'the same',
  studio_text_shares: 'the same',
  studio_registry_notes: 'the same',
  studio_registry_values: 'the same',
  studio_registry_value_history: 'the same',
  chat_moves: 'a chat that one person brings into a workspace or takes to their own computer (CLI-5): only this person reads and moves it (modules/chat-moves/service.ts)',
  publication_versions: 'a version of a page that somebody made in a Cowork workspace and published (SHW-3), for whom they chose; it belongs to no project of Specs (modules/publications/service.ts)',
  shared_chat_files: 'a file of a chat of a Cowork workspace that somebody has shared (SHW-4): whoever the chat is shared with reads it, and it belongs to no project of Specs (cowork/shares)',
  cowork_tasks: 'a scheduled task of a Cowork workspace (AUT-1); its project is a folder of the workspace and no project of Specs, and only the people of the workspace see it',
  cowork_task_messages: 'the same: what came in for such a task',
  cowork_chat_homes: 'which workstream of a Cowork workspace lives in which channel (0766): its project is a number of the workspace and no project of Specs, and only the people of the workspace see it',
  ticket_agent_projects: 'which tickets of a tracker start work (DOR-7), without a word of a ticket; its page is no route in AREA_ROUTES',
  ticket_agent_news: 'what a webhook said of a ticket, by ids (DOR-7): read by the job that looks at the ticket',
  ticket_agent_runs: 'which thread of Cowork works on a ticket (DOR-7): read by the jobs that start it and write into the ticket, and by the question whether a proposal may be taken back',
  ticket_agent_comments: 'what the agent wrote into a ticket (DOR-7): read by the same jobs, and by the page of a ticket only to leave these comments out',
  security_source_pages: 'what another scanner answered, until it is read (SCN-3); its project is one of that scanner and no project of Specs, and no route of the findings is in AREA_ROUTES',
  security_source_entries: 'which finding each entry of the scanner became: the same',
  security_packages: 'a package that stands in a lock file of a repository (SCN-4): its file is one of security_package_files and none of Specs, and no route of the packages is in AREA_ROUTES',
  attack_test_agreements: 'what somebody agreed to for an address of the organisation that is tested for holes (SCN-6): its target is that address and nothing of Specs, and no route of these tests is in AREA_ROUTES',
  attack_tests: 'the same: one such test',
  company_map_uses: 'by id, which place works with which entry of the company map (CMP-7): what a place is called is asked of its part for each reader (company-map/versions/places.ts), and no route of the map is in AREA_ROUTES',
  company_map_notes: 'a note on a database or a term that a program read for the company map (CMP-6): the list has the terms of a project only for who reads the whole project (company-map/notes/store.ts), and no route of the map is in AREA_ROUTES',
  company_map_number_goals: 'how the goal of a workstream stands that a number of the company map measures (USE-6): its project is a number of the workspace and no project of Specs, and only the people of the workspace see it',
  company_map_papers: 'by id, which file of Knowledge an entry of the company map names (DRF-3): whether somebody may open the file is asked before a sentence of it is shown (company-map/papers), and no route of the map is in AREA_ROUTES',
  company_draft_papers: 'the same: the files that a run of a draft reads, each by id with what became of it (DRF-3)',
  org_plugin_versions: 'a version of a plugin that the organisation allows or hands out (CTL-14): its file lies in the store of objects and belongs to no project, and no route of the plugins is in AREA_ROUTES',
  object_seals: 'the key of a stored file that the platform encrypted itself (CTL-9): `object_id` is the file; it names nothing of a project, whoever opens the file is asked for the right to it first, and no route in AREA_ROUTES reads it',
  incidents: 'alarms of a project that an agent of Cowork looks into (AUT-6): only who sees the whole project reads one (`viewable` in incidents/view.ts), and no such route is in AREA_ROUTES',
  incident_alarms: 'which alarms such an incident is about: read together with it',
  hosted_code_files: 'the sealed index of the code of a connected repository (WIS-1): `object_id` is the stored file; it names nothing of a project, and no route in AREA_ROUTES reads it',
  settings_marks: 'which setting of the organisation a token keeps in code (CLI-10): read by its settings alone; `item_id` is the id of a setting and names nothing of a project',
  workspace_line: 'which work waits for a workspace or runs in one, by ids (TIM-4): the line shows the name of a project only to whoever may open it (modules/runners/line/)',
  spec_work_item_statuses: 'the names of the project\'s statuses, which every item of theirs has',
}

/** Functions that read as their owner and may be called by the platform's login. */
const AS_OWNER: Record<string, string> = {
  // what this issue decides with
  area_open: 'whether the person has a part at all',
  area_projects: 'the decision itself, for the person of the transaction',
  area_asked_sets: 'the question sets the person of the transaction is asked in (SCP-6)',
  area_projects_of: 'the decision itself: the projects a person has a part of',
  area_documents_of: 'the decision itself',
  area_specs_of: 'the decision itself',
  area_items_of: 'the decision itself',
  area_cases_of: 'the decision itself',
  area_files_of: 'the decision itself',
  area_documents: 'the decision itself, for the person of the transaction',
  area_folders: 'the folders that hold something of the part, and those above them (DOC-7), for the person of the transaction',
  area_labels: 'labels that items and tests of the part have',
  area_phases: 'phases that items of the part are in',
  area_readers_of: 'who reads a feature; called by the routes for people with a role on the whole project (`specs.areas.readers`)',
  area_hidden_files_of: 'what searches leave out',
  // restricted sources (TRC-9)
  left_out_files: 'ids of the files that the transaction itself names, with what is attached to them',
  restricted_files: 'ids, label ids and people ids of the files that a text rests on: the server counts them, and says no name (specs/restricted/files.ts)',
  knowledge_files_there: 'which of these ids still are files',
  // searches: they leave out what the person of the transaction does not see
  hidden_knowledge_files_of: 'files that searches leave out',
  hidden_knowledge_documents: 'the documents of these files, by id, for the policy `limited_people` of the documents, which only takes away',
  hidden_pages_in: 'how many of these pages are right in a folder (KNW-2): a number, for who reads the folder',
  knowledge_search: 'an older form of the search, called by no code',
  knowledge_search_languages: 'asks `hidden_knowledge_files()`',
  knowledge_search_meaning: 'asks `hidden_knowledge_files()`',
  knowledge_search_places: 'the same with a tab for each kind (EAS-5): asks `hidden_knowledge_files()`',
  spec_search: 'an older form of the search, called by no code',
  spec_search_everywhere: 'the same with a tab for each kind (EAS-5): asks the functions above for each hit',
  spec_search_languages: 'asks the functions above for each hit',
  // called only from routes and jobs that are not for people with a part
  demand_list_heads: 'lists of demands: no route of them is in AREA_ROUTES',
  demand_lists_beside: 'lists of demands: no route of them is in AREA_ROUTES',
  hidden_demand_lists_of: 'lists of demands: no route of them is in AREA_ROUTES',
  limit_demand_lists: 'lists of demands: no route of them is in AREA_ROUTES',
  knowledge_similar: 'files alike, found by a job',
  knowledge_file_matches: 'more places in one file, which the route reads first as the person',
  knowledge_readable: 'the lists of readers the person is in (SRC-6), without a name; its own policy asks it',
  shared_sources_beside: 'the shared sources that are not for the person, or not for a project (SRC-8), by id; a role on a part of a project opens none. The policy of the files asks it',
  attached_in_sources: 'the files attached to emails of these sources, by id, for the same policy',
  kept_labels: 'the confidentiality labels of the organisation that keep a file from a model (SRC-15), by id; the policy `kept_from_model` asks it, which only takes away',
  attached_in_labels: 'the files attached to one with such a label, by id, for the same policy',
  kept_file: 'whether a label keeps a file from a model, asked with an id by the same policy on the tables that quote files',
  knowledge_list_people: 'how many people may read a file, asked for a file that the route read first as the person',
  count_knowledge_principals: 'lets PostgreSQL count the table of readers while a large group is stored (SRC-7): takes nothing and answers nothing',
  count_knowledge_principal_members: 'the same for who is in these groups',
  shared_requirement_places: 'counts the places that use a shared requirement, by project, for the publishing project (SGN-6): no route of it is in AREA_ROUTES',
  // the area only for one person (KNW-3)
  private_area_shut: 'whether a project is the private area of somebody else, by its id: yes or no, for the searches that read as their owner',
  private_file_shut: 'whether a file is in the private area of somebody else, by its id: yes or no, for the policies `private_area` of what hangs on a file',
  private_document_shut: 'the same of a document',
  private_areas_open: 'whether the organisation has a private area that is not the reader\'s: yes or no, for the policies `private_area`',
  private_areas_shut: 'the ids of these areas, for the same policies, which only take away',
  decider_name: 'the name, and nothing else, of a person who approved, decided or froze something (#1323), asked for an id in a row that the route read first as the person',
  idempotency_keep: 'writes the answer to a request that carries a key into the row of that request, and says only whether it did (#1687): it reads nothing of a project',
  // guests, who are decided by their own grants
  guest_stay: 'a guest\'s own stay',
  guest_orgs: 'a guest\'s own organisations',
  guest_documents: 'what was given to one guest',
  guest_own_documents: 'what was given to the guest who asks',
  guest_people: 'the names on documents given to the guest who asks',
  guest_projects: 'the projects a guest has a role on (SGN-10)',
  guest_role_projects: 'their names, for the guest who asks',
  guest_role_document: 'whether a document is of such a project, for the guest who asks',
  guest_own_projects: 'the decision itself, for the guest of the transaction',
  guest_requirement_cases: 'the cases of the requirements of one document that was given to the guest who asks (DPH-2), without a reason and without a name',
  guest_open: 'whether the transaction is one of a guest with a role on a project',
  guest_project_people: 'whose names a guest sees: the people of their projects',
  guests_of_project: 'the guests of one project, asked for a project that the route read first as the person',
  no_guest: 'whether the person of the transaction is no guest at all; the policies `members_only` ask it',
  guests_reach: 'which of these documents a guest reads, without a name; the routes ask it for a document that they read first as the person',
  guest_area_documents: 'ids of the documents that a guest is given with a feature; inviting one is for those who manage the project',
  open_comment_threads: 'how many threads of these documents are open, those for members only counted too, for an approval of a document that the route read first as the person',
  guest_agent_use: 'how much a guest has used the agent, asked by the agent for the person who asks it',
  spec_projects_shut_to: 'the ids and keys of the private projects that a person has no role on, not even on a part: for the list of their notifications',
  spec_documents_shared_with: 'the ids of the documents that are shared with a person: for the list of their notifications',
  // projects of Studio that only some people see (ORG-1), which are no projects of Specs
  studio_project_rights: 'the decision itself: which projects of Studio a person has a right on, and which, by id',
  studio_project_right: 'the same for one project, for the check before each request',
  studio_project_shut_to: 'whether one project is shut to a person: yes or no, for the list of their notifications',
  studio_projects_shut: 'the ids of the projects that are shut to the reader, for the policies `project_access`, which only take away',
  studio_projects_open: 'whether the organisation has a project that is shut to the reader: yes or no, for the same policies',
  studio_given_shown: 'what an organisation gives to all others, after the yes of Nexgile: the titles and words of Studio projects, and the name of the organisation (LIB-4)',
  studio_given_files: 'the same: the files of one version that has the yes',
  studio_given_writers: 'the ids of members of the own organisation who wrote in a version that was given: for who may approve what they take',
  studio_given_origin: 'what became of a project from which the own organisation has a copy: its title, its maker, and why it is gone',
  studio_given_uses: 'how many projects of other organisations began with an own one: only the number',
  studio_main_project: 'to which project of the own organisation a branch belongs, by its id (BLD-8)',
  studio_project_grant: 'the decision for one project with whether it stands in a unit, for the check before each request (ORG-3)',
  studio_releases_shut: 'the digests and names of packages of which only projects have a release that are shut to the reader: what a Runtime says of them is left out',
  own_right_held: 'yes or no: whether a person has a right through an own role of the organisation (CTL-3)',
  own_rights: 'the names of the rights that a person has through own roles, names of the code (CTL-3)',
  own_rights_by_person: 'the same for everybody of the organisation at once, by the ids of its people: for the lists of who may do something (#2215)',
  own_roles_of: 'ids of the own roles that a person has, by themselves or through a group (CTL-3)',
  own_token_rights: 'the names of the rights of a service token\'s own roles (CTL-3)',
  people_with_own_right: 'ids of the people who have a right through an own role (CTL-3)',
  org_unit_rights: 'the decision itself: which units of an organisation a person sees, and what they may do there, by id (ORG-3)',
  org_unit_reached_by: 'who may at least do something in a unit, by id, for the list of those who can approve a release',
  org_units_shut: 'the ids of the units that are shut to the reader, for the policies `unit_access`, which only take away',
  org_units_open: 'whether the organisation has a unit that is shut to the reader: yes or no, for the same policies',
  studio_keep_tries: 'adds up what is thrown away of the tries of one Runtime (SEE-4): it answers nothing',
  // ids of rows found by an index that no policy lets the platform's login use (0851): who asks reads the rows themselves under the policies
  comments_of_agent_chat: 'the ids of the comments that an agent wrote in one chat',
  suggestions_of_agent_chat: 'the ids of what an agent suggested in one chat',
  links_of_pull_request: 'the ids of the links of work items to one pull request',
  pages_titled: 'which pages of a source of knowledge have these titles, by the ids that the source gives them',
  runtime_use_of_person: 'the keys of the lines in which a connected Runtime says what one person ran',
  people_with_address: 'the ids of the members and guests with these addresses',
  coding_agent_worked_on: 'whether a coding agent worked on a project that the route read first as the person: yes or no',
  // a step of an organisation's setup, which is nothing of a project
  push_people: 'which of these people have a device that gets messages (EVR-1), by id: it reads nothing of a project',
  my_setup_handovers: 'the steps of a setup handed to the signed-in person, with the name of the organisation: it reads nothing of a project',
  // Studio, which has no parts
  studio_trials_open: 'how many trials there are in the whole installation: a number',
  studio_hosted_open: 'how many hosted Runtimes there are in a region of the installation: a number',
  studio_test_runtime: 'the one Runtime of ours, the same row for every organisation: it names no project, document or person',
}

describe('the filter for people with a role on a part of a project', () => {
  test('is on every table that holds something of a project, or the table says why not', async () => {
    const rows = (await w.t.admin`
      with limited as (select tablename as name from pg_policies where schemaname = 'public' and policyname = 'area_limit')
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relkind in ('r', 'p') and not c.relispartition and c.relname not in (select name from limited)
        and (c.relname = 'spec_projects'
          or exists (select 1 from pg_attribute a where a.attrelid = c.oid and not a.attisdropped
            and a.attname in ('project_id', 'programme_id', 'spec_id', 'document_id', 'item_id', 'work_item_id', 'file_id', 'case_id', 'feature_id', 'target_id', 'object_id', 'subject_id'))
          or exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'f' and (k.confrelid = 'spec_projects'::regclass or k.confrelid::regclass::text in (select name from limited))))
      order by 1`) as Array<{ name: string }>
    expect(rows.map((r) => r.name)).toEqual(Object.keys(WITHOUT).sort())
  })

  test('only takes away, for reads of the platform, and lets everybody without a part through first', async () => {
    const rows = (await w.t.admin`
      select tablename as name, permissive, cmd, roles::text as roles, qual from pg_policies where schemaname = 'public' and policyname = 'area_limit' order by 1`) as Array<{ name: string; permissive: string; cmd: string; roles: string; qual: string }>
    expect(rows.length).toBeGreaterThan(150)
    // A row that is shown with its drawing or not at all may also ask first whether a private area is shut to the reader (0497)
    const lets = /^\(+ SELECT area_open\(\) AS area_open\)(?: AND \( SELECT private_areas_open\(\) AS private_areas_open\)\))? OR /
    for (const { name, permissive, cmd, roles, qual } of rows) {
      expect({ name, permissive, cmd, roles, open: lets.test(qual) }).toEqual({ name, permissive: 'RESTRICTIVE', cmd: 'SELECT', roles: '{nexgile_app}', open: true })
    }
  })

  test('every function that reads as its owner and may be called by the platform has a reason', async () => {
    const rows = (await w.t.admin`
      select distinct p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
      where p.prosecdef and has_function_privilege('nexgile_app', p.oid, 'execute') order by 1`) as Array<{ name: string }>
    expect(rows.map((r) => r.name)).toEqual(Object.keys(AS_OWNER).sort())
  })

  test('the newest form of each search asks what the person may see', async () => {
    const rows = (await w.t.admin`
      select p.proname as name, p.pronargs as args, pg_get_functiondef(p.oid) as text from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
      where p.proname in ('knowledge_search_languages', 'knowledge_search_meaning', 'knowledge_search_places', 'spec_search_everywhere', 'spec_search_languages')`) as Array<{ name: string; args: number; text: string }>
    const newest = (name: string) => rows.filter((r) => r.name === name).sort((a, b) => b.args - a.args)[0]!.text
    for (const name of ['knowledge_search_languages', 'knowledge_search_meaning', 'knowledge_search_places']) expect({ name, asks: newest(name).includes('hidden_knowledge_files()') }).toEqual({ name, asks: true })
    for (const name of ['spec_search_languages', 'spec_search_everywhere']) expect({ name, asks: newest(name).includes('area_') }).toEqual({ name, asks: true })
    expect(((await w.t.admin`select pg_get_functiondef('hidden_knowledge_files()'::regprocedure) as text`) as [{ text: string }])[0].text).toContain('area_hidden_files_of(')
  })
})
