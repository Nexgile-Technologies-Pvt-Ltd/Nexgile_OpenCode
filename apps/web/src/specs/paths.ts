/**
 * The Specs area's addresses (SPC-16 step 1), with no React so the inbox links (`notification-links.ts`) and the tests
 * use them too. WEB-01's shell hands everything after `/o/:orgSlug/specs` to the area (`params['*']`), which reads it
 * with `matchSpecsRoute`:
 *
 *   ''                                   Specs home: the organisation's projects
 *   'start'                              a new spec, begun with one question (docs/cloud/home.md)
 *   'new'                                a new project
 *   'new-programme'                      a new programme of several projects (SGN-4)
 *   'connect-agent'                      how to connect a coding agent to the Specs MCP endpoint (HND-04); a project
 *                                        key matches ^[A-Z][A-Z0-9]{1,5}$, so it can never be one
 *   'search?q=<words>'                   search the documents, comments and work items of every project the person
 *                                        can view (SPC-14)
 *   'standards'                          the company's standards for designs (DSI-2)
 *   'quality-questions'                  the organisation's questions about quality targets (SCP-5)
 *   'topics'                             the topics projects are checked for, the organisation's own among them (SCP-12)
 *   'regulations'                        the organisation's lists of controls (SCP-7)
 *   'skills-library'                     the organisation's Skills Library (SAG-03): its skills, and the library's
 *                                        settings for Admins and Owners
 *   'skills-library/<skillId>'           a skill of the library: its versions with their scan reports, review and
 *                                        installs
 *   'shared/<documentId>'                a document shared with the person (EDT-7), opened without its project
 *   'knowledge/<documentId>'             a knowledge note in the editor (KB-3), by its document's id: a project's
 *                                        note or one of the organisation's own
 *   '<KEY>'                           the project home: specs and recent activity
 *   '<KEY>/requirements'                 the project's specs (SHL-1)
 *   '<KEY>/requirements/reasons'         why the rules are as they are (SOU-5): the tickets and change requests that fit each of them
 *   '<KEY>/tools'                        All tools (SHL-1): the places that do not stand in the side menu
 *   '<KEY>/settings[/<tab>]'             general, members, repositories, pull-requests (SPC-12), drift-checks (SAG-06),
 *                                        feedback-form (SAG-05), templates (DOC-5), approvals (SGN-1), design-categories (DOC-3),
 *                                        test-accounts (#793), security-contacts (IMP-10), standards (DSI-2),
 *                                        urgent-fixes (IMP-5), requests (SGN-5)
 *   '<KEY>/s/<specSlug>[/<documentKind>]' a spec (SPC-03's editor; a read-only view until it lands)
 *   '<KEY>/s/<specSlug>/contract/<id>'   an API contract of a spec (DSI-1), by its document's id
 *   '<KEY>/s/<specSlug>/impact'          what the spec touches (IMP-1); `?approval=<id>`: the report an approval was given with
 *   '<KEY>/s/<specSlug>/plan'            the spec as epic, stories and tasks, with their work items
 *   '<KEY>/product'                      the project's product and steering documents (SPC-08)
 *   '<KEY>/product/<name>'               a product or steering document (SPC-08)
 *   '<KEY>/design'                       the project's system design documents (SPC-09)
 *   '<KEY>/design/<name>'                a system design document (SPC-09)
 *   '<KEY>/skills'                       the project's skills for the Specs agent (SSK-1)
 *   '<KEY>/skills/<name>'                a skill of the project (SSK-1)
 *   '<KEY>/progress/<stage>'             the list that a number of the project's home counts (SHL-2), `requirements`, `designs` or
 *                                        `tests`, with `?show=done|open|waiting`
 *   '<KEY>/contents[/<folderId>]'        the complete index of the specification, or of one folder (DOC-7)
 *   '<KEY>/features'                     the project's living feature documents (DOC-1)
 *   '<KEY>/features/<name>'              a feature document, with its Changes (DOC-1)
 *   '<KEY>/features/<name>/second-look'  what an agent finds that reads the feature's code once more (RUL-6)
 *   '<KEY>/design/components/<Name>'     a component or model of the registry (DOC-3)
 *   '<KEY>/database/<id>'                an imported database (DBR-1.2), one of its versions with `?version=…`, and one of
 *                                        its files with `?file=…&commit=…#L5-L9`: in the query and not in the path, as
 *                                        an address that ends in `.sql` is answered with a file of the web app's build
 *   '<KEY>/upload/<id>'                  uploaded code (RPO-17), the same way; two of its versions compared with `?from=…&to=…`
 *   '<KEY>/uses'                         what uses a table or a routine in the code (DBR-4), the question in
 *                                        `?repository=…&name=…&match=…&column=…&kind=…&tests=false`
 *   '<KEY>/items'                        the project's work items (SPC-10; SPC-11 puts its table on the same route)
 *   '<KEY>/items/board', '…/roadmap'      the same items on SPC-11's board and roadmap
 *   '<KEY>/items/<itemKey>'              a work item (SPC-10)
 *   '<KEY>/feedback'                     the project's feedback inbox (SAG-05)
 *   '<KEY>/feedback/<FB-n>'              a feedback item (SAG-05)
 *   '<KEY>/feedback/connect'             where the project's feedback comes from, and how an application sends it: `?sender=<id>` and
 *                                        what is open in `?open=settings|alarms|api|form|email` (BTN-3)
 *   '<KEY>/feedback/themes'              the project's feedback themes (SAG-05)
 *   '<KEY>/feedback/themes/<THM-n>'      a theme (SAG-05)
 *   '<KEY>/feedback/themes/compare'      business cases side by side (SCP-8)
 *   '<KEY>/knowledge'                    the project's knowledge files (SAG-02)
 *   '<KEY>/knowledge/<fileId>'           the text of a file, at a passage with `?version=` and `?passage=` (TRC-6);
 *                                        'knowledge/file/<fileId>' is the same outside a project
 *   '<KEY>/knowledge/drawings[/<id>]'    the clickable designs and slides, and one of them (KNW-5)
 *   '<KEY>/ask'                          the Agent page: the person's chats in the project (SAG-09, AGT-1)
 *   '<KEY>/take-over'                    the pages that the agent wrote and that wait for a person (BIG-2), of a chat `?chat=<id>` (one
 *                                        answer of it with `&answer=<id>`) or of a long run `?run=<id>`, one of them with `&page=<id>.p1`
 *   '<KEY>/automations'                  the project's automations (SAG-04)
 *   '<KEY>/automations/new'              a new automation (SAG-04)
 *   '<KEY>/automations/<id>'             an automation: its settings and its runs (SAG-04)
 *   '<KEY>/automations/runs'             the runs of all of them, behind a number of the month (LRN-1)
 *   '<KEY>/automations/runs/<runId>'     a run of an automation (SAG-04)
 *   '<KEY>/tests'                        the project's test cases (TST-1), with the list's filters in `?…`
 *   '<KEY>/tests/cases/<n>'              a test case, `TC-<n>` (TST-1)
 *   '<KEY>/tests/runs'                   the project's test runs (TST-3), with the list's filters in `?…`
 *   '<KEY>/tests/runs/<runId>'           a test run, with its table's filters and the open execution in `?…` (TST-3)
 *   '<KEY>/tests/bugs'                   the project's bugs (TST-5), with the list's filters in `?…`
 *   '<KEY>/tests/bugs/<n>'               a bug, `BUG-<n>` (TST-5)
 *   '<KEY>/tests/links'                  the rules proposed for the project's test cases, `?feature=<document id>` (DBR-7)
 *   '<KEY>/tests/ai'                     the test sets of features that use AI (DSI-7)
 *   '<KEY>/tests/ai/<setId>'             a test set, with the runs it shows in `?run=…&against=…` (DSI-7)
 *   '<KEY>/tests/data'                   the project's test data, made in one of three ways (OLD-8)
 *   '<KEY>/tests/data/<setId>'           a set of test data, with the table it shows in `?table=…` (OLD-8)
 *   '<KEY>/files/<id>'                   a Word file or a PDF the person asked for (SGN-3)
 *   '<KEY>/security'                     the project's security findings the person may see (IMP-10), `?state=…`
 *   '<KEY>/security/<id>'                a security finding, for the people on its list (IMP-10)
 *   '<KEY>/open-points'                  the project's open points (REG-1), `?state=…&owner=…&spec=…`
 *   '<KEY>/open-points/<OP-n>'           one of them (also `/<n>`)
 *   '<KEY>/answers/<id>'                 a question that several models answered, and how they judged each other (NXT-2)
 *   '<KEY>/differences'                  all differences between code and documents (DFT-6), `?show=decided&by=person` or `?found=2026-12`
 *   '<KEY>/differences/<n>'              one of them (DFT-1), as its comments and messages link it
 *   '<KEY>/waits'                        all that waits for the person (SHL-3), `?kind=…` or `?show=put_off`
 *   '<KEY>/actions'                      what to do in other systems (NXT-1), `/<listId>` one of its lists, `?entry=…` with one entry open
 *   '<KEY>/oddities'                     what looks wrong and somebody relies on (IMP-7), with the same filters
 *   '<KEY>/topics'                       which topics the project's documents speak of, and which are missing (SCP-12)
 *   '<KEY>/question-sets'                the questions people were asked (SCP-6)
 *   '<KEY>/question-sets/new'            a new set of them, `?copy=<id>`, `?point=<n>` or `?topics=` (`question-sets/start.ts`)
 *   '<KEY>/question-sets/<id>'           one set: its form, and once it is sent who answered
 *   '<KEY>/question-sets/answers'        the answers side by side, `?set=<id>&show=to_settle`
 *   '<KEY>/scope'                        what a planned release or a spec takes, and what fits (SCP-11), `?release=<id>` or `?spec=<id>`
 *   '<KEY>/goals'                        the goals of the project and what serves them (SCP-14), `?view=` one part of it
 *   '<KEY>/demands'                      the demands of tenders, contracts and regulations (SCP-1), one list of them with `?list=`
 *   '<KEY>/releases'                     the project's releases and baselines (SCP-4)
 *   '<KEY>/releases/<id>'                a frozen release: what it holds, `?view=items|tests|points|approvals|scope`
 *   '<KEY>/releases/<id>/<documentId>'   a document as the release holds it, read only
 *   '<KEY>/releases/<id>/compare'        the release against another one or the project now, `?to=…&document=…`
 *   '<KEY>/changes'                      the project's change requests (SCP-3), `?state=in_review`
 *   '<KEY>/changes/new'                  a new one, `?spec=<id>&phase=…` or `?suggestion=<id>` (`change-requests/model.ts`)
 *   '<KEY>/changes/CR-<n>'               one change request
 *   '<KEY>/parity'                       the parity plans: old against new, `?plan=…&level=rule&show=…&q=…&item=…` (RPL-1)
 *   '<KEY>/switch-over'                  the plans for a switch-over, their rehearsals and their run, `?plan=…&run=…` (RPL-5)
 *   '<KEY>/merge'                        the products that become this one, `?merge=…&view=target&show=…&q=…` (RPL-8)
 *   '<KEY>/recovery'                     the long recovery runs, `?run=…&show=…&repository=…` (RPO-7.3)
 *   '<KEY>/recovery/report'              what a run left: the report of the newest one, or `?run=…` (WHL-5)
 *   '<KEY>/old-system'                   what the old system does, in seven steps, `?system=…&step=…` (OLD-1)
 *   '<KEY>/old-system/words'             one word instead of another in all rules, `?change=<id>` or `?change=new` (OLD-6; the same)
 *   '<KEY>/old-system/verdicts/<sampleId>/<fileId>'   a table of verdicts that came back from an expert, `?show=problem` (EAS-6)
 *   '<KEY>/places'                       where each feature is live: the matrix of features and places (RPL-7)
 *   '<KEY>/upgrades'                     what the project has on SAP and Salesforce, and the vendors' upgrades (IMP-9)
 *   '<KEY>/upgrades/<upgradeId>'         one of them: what the vendor's notes touch
 *   '<KEY>/measurements'                 what was measured of the system that runs today, and the targets set from it (IMP-8)
 *   '<KEY>/results'                      how long it takes, how much comes back, how much is tested and what agents cost (SHL-5)
 *   '<KEY>/lost-programs'                the programs whose source is lost (DBR-10)
 *   '<KEY>/lost-programs/<id>'           one of them: its screens, what is still to be looked at, its document
 *   '<KEY>/what-changed'                 the features whose code changed since their rules were last right (RUL-7)
 *   '<KEY>/old-specs[/<id>]'             the old specs of a folder or a source, compared with today's documents (RUL-9)
 *   '<KEY>/forks'                        the forks of the product, one for each customer, and what each does differently (RPO-15)
 *   '<KEY>/urgent-fixes'                 the project's urgent fixes and the specs they owe (IMP-5), `?show=…`
 *   '<KEY>/urgent-fixes/<id>'            an urgent fix: what the agent wrote, its debt and how it is paid (IMP-5)
 *   '<KEY>/waiting-texts'                the person's texts from restricted sources that wait for their answer (TRC-9)
 *   '<KEY>/programme'                    the projects of a programme (SGN-4)
 *   '<KEY>/programme/releases'           the releases of a programme, and '…/<id>' where each project stands in one
 *   '<KEY>/programme/weeks'              the weekly states of a programme, and '…/<id>' the page of one
 *   '<KEY>/requests'                     what the project needs from others, and others from it (SGN-5), `?side=…&show=…`
 *   '<KEY>/requests/<id>'                a request between two projects, as this one sees it (SGN-5)
 *
 * A key, slug, document kind or item key that cannot exist is the not-found page at once, without a request. Every
 * part of a built path is percent-encoded.
 *
 * The public feedback form is outside the area, at `/f/<orgId>/<token>` (WEB-01's `feedbackForm`): `publicFormPath`.
 */
import { DESIGN_BLOCK_NAME_PATTERN, FEEDBACK_KEY_PATTERN, LATE_ITEM_STATUSES, PAGE_ALERT_KINDS, PROJECT_DOC_NAME_PATTERN, PROJECT_STAGE_LISTS, SPEC_PROJECT_KEY_PATTERN, THEME_KEY_PATTERN, UNTAKEN_ITEM_STATUSES, type KnowledgeConnectionKind, type PageAlertKind, type ProjectStageList, type ProjectStageShow, type ProjectWaitKind } from '@nexgile/platform-client'
import { SPEC_NAME_REGEX } from '@nexgile/spec-model/grammar/spec/paths'
import type { SpecDocKind } from '@nexgile/spec-model/types'

export const SETTINGS_TABS = ['general', 'members', 'parts', 'guests', 'repositories', 'pull-requests', 'drift-checks', 'feedback-form', 'templates', 'terms', 'variants', 'approvals', 'statuses', 'design-categories', 'test-accounts', 'security-contacts', 'standards', 'urgent-fixes', 'requests', 'programmes', 'tickets', 'figma', 'publishing'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

/** The documents of a spec, as the spec page names them in its address. */
export const SPEC_DOCUMENT_KINDS: readonly SpecDocKind[] = ['requirements', 'bugfix', 'design', 'tasks']

/** A work item's key (SPC-10): the project key, a dash and its number. */
export const ITEM_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,5}-\d{1,6}$/

export type SpecsRoute =
  | { page: 'home' }
  | { page: 'start' }
  | { page: 'newProject' }
  /** SGN-4: a new programme, the projects of one, its releases and its weekly states. */
  | { page: 'newProgramme' }
  | { page: 'programme'; key: string }
  | { page: 'programmeReleases'; key: string }
  | { page: 'programmeRelease'; key: string; releaseId: string }
  | { page: 'programmeWeeks'; key: string }
  | { page: 'programmeWeek'; key: string; weekId: string }
  /** The person's items across the organisation's projects (SPC-11). */
  | { page: 'myWork' }
  /** Connect a coding agent (HND-04). */
  | { page: 'connectAgent' }
  /** Search in Specs (SPC-14): the words are the address's `?q=`. */
  | { page: 'search' }
  /** The organisation's Skills Library (SAG-03), and one skill of it (a UUID). */
  | { page: 'skillsLibrary' }
  /** SHL-5: the six numbers over all projects that the person sees as a whole. */
  | { page: 'orgResults' }
  | { page: 'standards' }
  | { page: 'qualityQuestions' }
  /** SCP-12: the topics projects are checked for. */
  | { page: 'orgTopics' }
  | { page: 'orgControls' }
  | { page: 'compareSystems' }
  | { page: 'comparison'; comparisonId: string }
  | { page: 'librarySkill'; skillId: string }
  /** A document shared with the person (EDT-7), by its id (a UUID). */
  | { page: 'sharedDocument'; documentId: string }
  /** KB-3: a knowledge note in the editor, by its document's id (a UUID). */
  | { page: 'knowledgeNote'; documentId: string }
  | { page: 'project'; key: string }
  /** SHL-1: the specs of the project, and the places that are not in its menu. */
  | { page: 'requirements'; key: string }
  | { page: 'newChange'; key: string }
  | { page: 'tools'; key: string }
  /** `tab` null: `/settings` alone, which shows the first tab the person may see. */
  | { page: 'settings'; key: string; tab: SettingsTab | null }
  | { page: 'spec'; key: string; specSlug: string; documentKind: SpecDocKind | null }
  /** DSI-1: an API contract of a spec, by its document's id (a UUID). */
  | { page: 'contract'; key: string; specSlug: string; documentId: string }
  /** IMP-1: what a spec touches. */
  | { page: 'specImpact'; key: string; specSlug: string }
  | { page: 'specPlan'; key: string; specSlug: string }
  | { page: 'product'; key: string }
  | { page: 'projectDoc'; key: string; name: string }
  | { page: 'design'; key: string }
  | { page: 'designDoc'; key: string; name: string }
  /** SSK-1: the project's skills, and one skill by its name. */
  | { page: 'skills'; key: string }
  | { page: 'skill'; key: string; name: string }
  /** DOC-7: the complete index of the specification, or of one of its folders. */
  | { page: 'contents'; key: string; folderId: string | null }
  /** DOC-1: the project's feature documents, and one feature by its name. */
  | { page: 'features'; key: string }
  | { page: 'feature'; key: string; name: string }
  /** RUL-6: the rules of a feature beside those of an agent that read its code once more. */
  | { page: 'secondLook'; key: string; name: string }
  | { page: 'designComponent'; key: string; name: string }
  /** DBR-1.2: an imported database, by its id (a UUID). */
  | { page: 'databaseImport'; key: string; importId: string }
  /** RPO-17: uploaded code, by its id (a UUID). */
  | { page: 'uploadedCode'; key: string; importId: string }
  /** DBR-4: what uses a table or a routine; the question is in the query. */
  | { page: 'codeUses'; key: string }
  /** DBR-2: the project's configuration tables, and one of them by its id (a UUID). */
  | { page: 'configTables'; key: string }
  | { page: 'configTable'; key: string; tableId: string }
  /** DBR-8: code that is probably never used; the repository and the view are in the query. */
  | { page: 'unusedCode'; key: string }
  /** `view`: SPC-11's board or roadmap (absent: the table). */
  | { page: 'items'; key: string; view?: 'board' | 'roadmap' }
  /** The project's work items by epic: a spec, its stories and their tasks. */
  | { page: 'epics'; key: string }
  /** PAS-2: the work that is already done, read from the history of the code; `?show=` some of it. */
  | { page: 'pastWork'; key: string }
  | { page: 'item'; key: string; itemKey: string }
  | { page: 'itemRun'; key: string; itemKey: string; runId: string }
  /** The project's timeline of versions (SPC-06). */
  | { page: 'history'; key: string }
  /** SAG-05: the feedback inbox, an item (`FB-12`), the themes and a theme (`THM-3`). */
  | { page: 'feedback'; key: string }
  | { page: 'feedbackItem'; key: string; itemKey: string }
  /** BTN-3: the button for a customer's application, and the other ways in. */
  | { page: 'feedbackConnect'; key: string }
  | { page: 'themes'; key: string }
  | { page: 'theme'; key: string; themeKey: string }
  /** SCP-8: business cases of themes side by side. */
  | { page: 'compareCases'; key: string }
  /** The project's knowledge files (SAG-02). */
  | { page: 'knowledge'; key: string }
  /** TRC-6: the text of a knowledge file; `orgKnowledgeFile` outside a project. */
  | { page: 'knowledgeFile'; key: string; fileId: string }
  /** KNW-5: clickable designs and slides, and one of them. */
  | { page: 'drawings'; key: string }
  | { page: 'drawing'; key: string; drawingId: string }
  | { page: 'orgKnowledgeFile'; fileId: string }
  /** Ask the agent: the person's own chats in the project (SAG-09). */
  | { page: 'ask'; key: string }
  /** SAG-04: the project's automations, one automation (null: a new one), and a run. */
  | { page: 'automations'; key: string }
  | { page: 'automation'; key: string; automationId: string | null }
  | { page: 'automationRun'; key: string; runId: string }
  /** LRN-1: the runs of the project's automations behind a number of the month. */
  | { page: 'automationRuns'; key: string }
  /** TST-1: the project's test cases, and one case by its number (`TC-12` is 12). */
  | { page: 'tests'; key: string }
  | { page: 'testCase'; key: string; number: number }
  /** TST-3: the project's test runs, and one run by its id. */
  | { page: 'testRuns'; key: string }
  | { page: 'testRun'; key: string; runId: string }
  /** TST-5: the project's bugs, and one bug by its number (`BUG-3` is 3). */
  | { page: 'testBugs'; key: string }
  /** DBR-7: the rules that the agent proposed for the project's test cases. */
  | { page: 'testLinks'; key: string }
  /** DSI-7: the test sets of features that use AI, and one by its id. */
  | { page: 'aiTestSets'; key: string }
  | { page: 'aiTestSet'; key: string; setId: string }
  | { page: 'testData'; key: string }
  | { page: 'testDataSet'; key: string; setId: string }
  | { page: 'testBug'; key: string; number: number }
  /** IMP-10: the security findings the person may see, and one by its id. */
  /** SGN-3: a Word file or a PDF the person asked for. */
  | { page: 'documentFile'; key: string; fileId: string }
  | { page: 'securityFindings'; key: string }
  | { page: 'securityFinding'; key: string; findingId: string }
  /** REG-1: the project's open points, and one of them by its number. */
  | { page: 'openPoints'; key: string }
  | { page: 'oddities'; key: string }
  /** NXT-1: the lists of what to do in other systems, and one of them. */
  | { page: 'outsideActions'; key: string }
  | { page: 'outsideList'; key: string; listId: string }
  /** TRC-2: the sources whose file or code changed since somebody looked. */
  | { page: 'sourcesToCheck'; key: string }
  | { page: 'sourceQuestions'; key: string }
  /** RUL-3: the reader's own rules to check, and how far those that were sent are. */
  | { page: 'ruleChecks'; key: string }
  | { page: 'ruleCheckProgress'; key: string }
  | { page: 'ruleReasons'; key: string }
  | { page: 'expertInterview'; key: string; interviewId: string }
  | { page: 'openPoint'; key: string; number: number }
  /** NXT-2: a question that several models answered, by its id (a UUID). */
  | { page: 'severalAnswers'; key: string; severalId: string }
  | { page: 'differences'; key: string }
  | { page: 'difference'; key: string; number: number }
  /** TRC-7: the requirements that nobody named a source for. */
  | { page: 'requirementsWithoutSource'; key: string }
  /** SHL-2: the list that a number of the project's home counts. */
  | { page: 'stageList'; key: string; stage: ProjectStageList }
  | { page: 'waits'; key: string }
  /** SHL-5: the six numbers of a project. */
  | { page: 'results'; key: string }
  /** SCP-12: the topics of the project. */
  | { page: 'topics'; key: string }
  | { page: 'questionSets'; key: string }
  | { page: 'questionAnswers'; key: string }
  | { page: 'questionSet'; key: string; setId: string | null }
  /** SCP-11: value and effort of the requirements, and what fits; the query says of what. */
  | { page: 'scope'; key: string }
  /** SCP-14: the project's goals and the requirements that serve them. */
  | { page: 'goals'; key: string }
  /** SCP-1: the project's lists of demands. */
  | { page: 'demands'; key: string }
  /** SCP-4: the releases, a frozen one (with the document that is open), and its comparison. */
  | { page: 'releases'; key: string }
  | { page: 'release'; key: string; releaseId: string; documentId: string | null }
  | { page: 'releaseCompare'; key: string; releaseId: string }
  /** SCP-3: the project's change requests, and one by its number; null: a new one. */
  | { page: 'changes'; key: string }
  | { page: 'change'; key: string; number: number | null }
  /** SGN-6: the requirements that the project shares with others, and one of them. */
  | { page: 'sharedRequirements'; key: string }
  | { page: 'sharedRequirement'; key: string; sharedId: string }
  /** IMP-9: what the project has on SAP and Salesforce, and one upgrade of it. */
  | { page: 'platformUpgrades'; key: string }
  | { page: 'platformUpgrade'; key: string; upgradeId: string }
  /** IMP-8: what was measured of the system that runs today. */
  | { page: 'measurements'; key: string }
  | { page: 'lostPrograms'; key: string }
  | { page: 'lostProgram'; key: string; programId: string }
  /** RPL-1.2: the parity plans of the project. */
  | { page: 'parity'; key: string }
  /** RPL-5: the plans for a switch-over. */
  | { page: 'cutover'; key: string }
  /** RPL-8: the products that become this one. */
  | { page: 'merge'; key: string }
  | { page: 'recovery'; key: string }
  | { page: 'runReport'; key: string }
  | { page: 'takeOver'; key: string }
  /** OLD-1: an old system in seven steps. */
  | { page: 'oldSystem'; key: string }
  | { page: 'wordChanges'; key: string }
  | { page: 'verdictFile'; key: string; sampleId: string; fileId: string }
  /** RPL-7: where each feature is live. */
  | { page: 'places'; key: string }
  /** RUL-7: the features whose code changed since their rules were last right. */
  | { page: 'whatChanged'; key: string }
  | { page: 'oldSpecs'; key: string; plan: string | null }
  /** RPO-15: what each fork of the product does differently. */
  | { page: 'forks'; key: string }
  /** IMP-5: the project's urgent fixes, and one by its id. */
  | { page: 'urgentFixes'; key: string }
  | { page: 'urgentFix'; key: string; fixId: string }
  /** TRC-9: the person's texts from restricted sources that wait for their answer. */
  | { page: 'waitingTexts'; key: string }
  /** SGN-5: the project's requests to and from others, and one by its id. */
  | { page: 'projectRequests'; key: string }
  | { page: 'projectRequest'; key: string; requestId: string }
  | { page: 'notFound' }

export function isProjectKey(value: string): boolean {
  return SPEC_PROJECT_KEY_PATTERN.test(value)
}

export function isSpecSlug(value: string): boolean {
  return SPEC_NAME_REGEX.test(value)
}

export function isDocumentKind(value: string): value is SpecDocKind {
  return (SPEC_DOCUMENT_KINDS as readonly string[]).includes(value)
}

/** A product or steering document's name (SPC-08): its file name in the repository without `.md`. */
export function isProjectDocName(value: string): boolean {
  return PROJECT_DOC_NAME_PATTERN.test(value)
}

/** An item key of the project `key` (`NEX-12` for `NEX`). */
export function isItemKeyOf(key: string, itemKey: string): boolean {
  return ITEM_KEY_PATTERN.test(itemKey) && itemKey.startsWith(`${key}-`)
}

function isTab(value: string): value is SettingsTab {
  return (SETTINGS_TABS as readonly string[]).includes(value)
}

const NOT_FOUND: SpecsRoute = { page: 'notFound' }

/** The Skills Library's part of the address (SAG-03); a project key is upper case, so it can never be one. */
const SKILLS_LIBRARY_SEGMENT = 'skills-library'
/** Comparing systems (RPO-16). */
const COMPARE_SEGMENT = 'compare'
/** A shared document's part of the address (EDT-7); lower case, so never a project key either. */
const SHARED_SEGMENT = 'shared'
/** A knowledge note's part of the address (KB-3); lower case, so never a project key either. */
const KNOWLEDGE_SEGMENT = 'knowledge'
/** Between a spec's slug and the id of its API contract (DSI-1). */
const CONTRACT_SEGMENT = 'contract'
/** After a spec's slug: what it touches (IMP-1). No document kind has the name. */
const IMPACT_SEGMENT = 'impact'
/** After a spec's slug: its stories and tasks. No document kind has the name either. */
const PLAN_SEGMENT = 'plan'
/** Between a work item's key and the id of one of its cloud runs. */
const ITEM_RUNS_SEGMENT = 'runs'
/** Among a project's work items; no item has such a key (`NEX-12`). */
const EPICS_SEGMENT = 'epics'
const PAST_WORK_SEGMENT = 'past'

/** An automation's or a run's id (a UUID). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A test case's number in its address (`TC-12` is at `tests/cases/12`). */
const TEST_CASE_NUMBER = /^[1-9][0-9]{0,8}$/

export function isAutomationId(value: string): boolean {
  return UUID.test(value)
}

/** A test run's id (a UUID, TST-3). */
export function isTestRunId(value: string): boolean {
  return UUID.test(value)
}

/** The page of `rest`, the part of the address after `/o/<slug>/specs` (WEB-01's `*`, already decoded). */
export function matchSpecsRoute(rest: string): SpecsRoute {
  const parts = rest === '' ? [] : rest.split('/')
  if (parts.length === 0) return { page: 'home' }
  const [first, second, third, fourth, ...more] = parts as [string, string | undefined, string | undefined, string | undefined, ...string[]]
  // The only addresses of five parts: `<KEY>/s/<spec>/contract/<id>` (DSI-1), `<KEY>/items/<item>/runs/<id>` (CWK-2) and `<KEY>/old-system/verdicts/<sample>/<file>` (EAS-6)
  const fifth = more.length === 1 ? more[0]! : undefined
  const contractId = second === 's' && fourth === CONTRACT_SEGMENT ? fifth : undefined
  const itemRunId = second === 'items' && fourth === ITEM_RUNS_SEGMENT ? fifth : undefined
  const verdictFileId = second === 'old-system' && third === 'verdicts' ? fifth : undefined
  if (more.length > 0 && contractId === undefined && itemRunId === undefined && verdictFileId === undefined) return NOT_FOUND
  if (first === 'start' && parts.length === 1) return { page: 'start' }
  if (first === 'new' && parts.length === 1) return { page: 'newProject' }
  if (first === 'new-programme' && parts.length === 1) return { page: 'newProgramme' }
  if (first === 'my-work' && parts.length === 1) return { page: 'myWork' }
  if (first === 'connect-agent' && parts.length === 1) return { page: 'connectAgent' }
  if (first === 'search' && parts.length === 1) return { page: 'search' }
  if (first === 'results' && parts.length === 1) return { page: 'orgResults' }
  if (first === 'standards' && parts.length === 1) return { page: 'standards' }
  if (first === 'quality-questions' && parts.length === 1) return { page: 'qualityQuestions' }
  if (first === 'topics' && parts.length === 1) return { page: 'orgTopics' }
  if (first === 'regulations' && parts.length === 1) return { page: 'orgControls' }
  if (first === COMPARE_SEGMENT) {
    if (second === undefined) return { page: 'compareSystems' }
    return third === undefined && UUID.test(second) ? { page: 'comparison', comparisonId: second.toLowerCase() } : NOT_FOUND
  }
  if (first === SKILLS_LIBRARY_SEGMENT) {
    if (second === undefined) return { page: 'skillsLibrary' }
    return third === undefined && UUID.test(second) ? { page: 'librarySkill', skillId: second.toLowerCase() } : NOT_FOUND
  }
  if (first === SHARED_SEGMENT) return second !== undefined && third === undefined && UUID.test(second) ? { page: 'sharedDocument', documentId: second.toLowerCase() } : NOT_FOUND
  if (first === KNOWLEDGE_SEGMENT && second === 'file') return third !== undefined && parts.length === 3 && UUID.test(third) ? { page: 'orgKnowledgeFile', fileId: third.toLowerCase() } : NOT_FOUND
  if (first === KNOWLEDGE_SEGMENT) return second !== undefined && third === undefined && UUID.test(second) ? { page: 'knowledgeNote', documentId: second.toLowerCase() } : NOT_FOUND
  if (!isProjectKey(first)) return NOT_FOUND
  const key = first
  if (second === undefined) return { page: 'project', key }
  if (second === 'requirements') return third === undefined ? { page: 'requirements', key } : third === 'reasons' && fourth === undefined ? { page: 'ruleReasons', key } : NOT_FOUND
  if (second === 'new') return third === undefined ? { page: 'newChange', key } : NOT_FOUND
  if (second === 'tools') return third === undefined ? { page: 'tools', key } : NOT_FOUND
  if (second === 'history') return third === undefined ? { page: 'history', key } : NOT_FOUND
  if (second === 'knowledge') {
    if (third === undefined) return { page: 'knowledge', key }
    if (third === 'drawings') {
      if (fourth === undefined) return { page: 'drawings', key }
      return parts.length === 4 && UUID.test(fourth) ? { page: 'drawing', key, drawingId: fourth.toLowerCase() } : NOT_FOUND
    }
    return parts.length === 3 && UUID.test(third) ? { page: 'knowledgeFile', key, fileId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'ask') return third === undefined ? { page: 'ask', key } : NOT_FOUND
  if (second === 'automations') {
    if (third === undefined) return { page: 'automations', key }
    if (third === 'new') return fourth === undefined ? { page: 'automation', key, automationId: null } : NOT_FOUND
    if (third === 'runs') {
      if (fourth === undefined) return { page: 'automationRuns', key }
      return UUID.test(fourth) ? { page: 'automationRun', key, runId: fourth.toLowerCase() } : NOT_FOUND
    }
    return fourth === undefined && UUID.test(third) ? { page: 'automation', key, automationId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'settings') {
    if (fourth !== undefined) return NOT_FOUND
    if (third === undefined) return { page: 'settings', key, tab: null }
    return isTab(third) ? { page: 'settings', key, tab: third } : NOT_FOUND
  }
  if (second === 's') {
    if (third === undefined || !isSpecSlug(third)) return NOT_FOUND
    if (fourth === undefined) return { page: 'spec', key, specSlug: third, documentKind: null }
    if (contractId !== undefined) return UUID.test(contractId) ? { page: 'contract', key, specSlug: third, documentId: contractId.toLowerCase() } : NOT_FOUND
    if (fourth === IMPACT_SEGMENT) return { page: 'specImpact', key, specSlug: third }
    if (fourth === PLAN_SEGMENT) return { page: 'specPlan', key, specSlug: third }
    return isDocumentKind(fourth) ? { page: 'spec', key, specSlug: third, documentKind: fourth } : NOT_FOUND
  }
  if (second === 'product') {
    if (third === undefined) return { page: 'product', key }
    if (fourth !== undefined || !isProjectDocName(third)) return NOT_FOUND
    return { page: 'projectDoc', key, name: third }
  }
  if (second === 'design') {
    if (third === undefined) return { page: 'design', key }
    // DOC-3: a document named `components` stays at design/components
    if (third === 'components' && fourth !== undefined) return DESIGN_BLOCK_NAME_PATTERN.test(fourth.normalize('NFC')) ? { page: 'designComponent', key, name: fourth.normalize('NFC') } : NOT_FOUND
    if (fourth !== undefined || !isProjectDocName(third)) return NOT_FOUND
    return { page: 'designDoc', key, name: third }
  }
  if (second === 'database') return third !== undefined && fourth === undefined && UUID.test(third) ? { page: 'databaseImport', key, importId: third.toLowerCase() } : NOT_FOUND
  if (second === 'upload') return third !== undefined && fourth === undefined && UUID.test(third) ? { page: 'uploadedCode', key, importId: third.toLowerCase() } : NOT_FOUND
  if (second === 'uses') return third === undefined ? { page: 'codeUses', key } : NOT_FOUND
  if (second === 'config-tables') {
    if (third === undefined) return { page: 'configTables', key }
    return fourth === undefined && UUID.test(third) ? { page: 'configTable', key, tableId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'unused-code') return third === undefined ? { page: 'unusedCode', key } : NOT_FOUND
  if (second === 'skills') {
    if (third === undefined) return { page: 'skills', key }
    if (fourth !== undefined || !isProjectDocName(third)) return NOT_FOUND
    return { page: 'skill', key, name: third }
  }
  if (second === 'contents') {
    if (third === undefined) return { page: 'contents', key, folderId: null }
    return fourth === undefined && UUID.test(third) ? { page: 'contents', key, folderId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'features') {
    if (third === undefined) return { page: 'features', key }
    if (!isProjectDocName(third)) return NOT_FOUND
    if (fourth === 'second-look') return { page: 'secondLook', key, name: third }
    if (fourth !== undefined) return NOT_FOUND
    return { page: 'feature', key, name: third }
  }
  if (second === 'items') {
    if (third === undefined) return { page: 'items', key }
    if ((third === 'board' || third === 'roadmap') && fourth === undefined) return { page: 'items', key, view: third }
    if (third === EPICS_SEGMENT && fourth === undefined) return { page: 'epics', key }
    if (third === PAST_WORK_SEGMENT && fourth === undefined) return { page: 'pastWork', key }
    if (!isItemKeyOf(key, third)) return NOT_FOUND
    if (itemRunId !== undefined) return UUID.test(itemRunId) ? { page: 'itemRun', key, itemKey: third, runId: itemRunId.toLowerCase() } : NOT_FOUND
    return fourth === undefined ? { page: 'item', key, itemKey: third } : NOT_FOUND
  }
  if (second === 'tests') {
    if (third === undefined) return { page: 'tests', key }
    if (third === 'runs') {
      if (fourth === undefined) return { page: 'testRuns', key }
      return UUID.test(fourth) ? { page: 'testRun', key, runId: fourth.toLowerCase() } : NOT_FOUND
    }
    if (third === 'bugs') {
      if (fourth === undefined) return { page: 'testBugs', key }
      return TEST_CASE_NUMBER.test(fourth) ? { page: 'testBug', key, number: Number(fourth) } : NOT_FOUND
    }
    if (third === 'links') return fourth === undefined ? { page: 'testLinks', key } : NOT_FOUND
    if (third === 'ai') {
      if (fourth === undefined) return { page: 'aiTestSets', key }
      return UUID.test(fourth) ? { page: 'aiTestSet', key, setId: fourth.toLowerCase() } : NOT_FOUND
    }
    if (third === 'data') {
      if (fourth === undefined) return { page: 'testData', key }
      return UUID.test(fourth) ? { page: 'testDataSet', key, setId: fourth.toLowerCase() } : NOT_FOUND
    }
    if (third !== 'cases' || fourth === undefined || !TEST_CASE_NUMBER.test(fourth)) return NOT_FOUND
    return { page: 'testCase', key, number: Number(fourth) }
  }
  if (second === 'files') return third !== undefined && fourth === undefined && UUID.test(third) ? { page: 'documentFile', key, fileId: third.toLowerCase() } : NOT_FOUND
  if (second === 'security') {
    if (third === undefined) return { page: 'securityFindings', key }
    return fourth === undefined && UUID.test(third) ? { page: 'securityFinding', key, findingId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'open-points') {
    if (third === undefined) return { page: 'openPoints', key }
    const number = /^(?:OP-)?([1-9][0-9]{0,8})$/i.exec(third)?.[1]
    return number && fourth === undefined ? { page: 'openPoint', key, number: Number(number) } : NOT_FOUND
  }
  if (second === 'answers') return third !== undefined && fourth === undefined && UUID.test(third) ? { page: 'severalAnswers', key, severalId: third.toLowerCase() } : NOT_FOUND
  if (second === 'differences') {
    if (third === undefined) return { page: 'differences', key }
    return fourth === undefined && /^[1-9][0-9]{0,8}$/.test(third) ? { page: 'difference', key, number: Number(third) } : NOT_FOUND
  }
  if (second === 'results') return third === undefined ? { page: 'results', key } : NOT_FOUND
  if (second === 'waits') return third === undefined ? { page: 'waits', key } : NOT_FOUND
  if (second === 'actions') {
    if (third === undefined) return { page: 'outsideActions', key }
    return fourth === undefined && UUID.test(third) ? { page: 'outsideList', key, listId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'oddities') return third === undefined ? { page: 'oddities', key } : NOT_FOUND
  if (second === 'parity') return third === undefined ? { page: 'parity', key } : NOT_FOUND
  if (second === 'checks') {
    if (third === undefined) return { page: 'ruleChecks', key }
    if (third === 'interviews') return fourth !== undefined && UUID.test(fourth) ? { page: 'expertInterview', key, interviewId: fourth.toLowerCase() } : NOT_FOUND
    return third === 'progress' && fourth === undefined ? { page: 'ruleCheckProgress', key } : NOT_FOUND
  }
  if (second === 'sources-to-check') return third === undefined ? { page: 'sourcesToCheck', key } : NOT_FOUND
  if (second === 'questions') return third === undefined ? { page: 'sourceQuestions', key } : NOT_FOUND
  if (second === 'switch-over') return third === undefined ? { page: 'cutover', key } : NOT_FOUND
  if (second === 'merge') return third === undefined ? { page: 'merge', key } : NOT_FOUND
  if (second === 'recovery') return third === undefined ? { page: 'recovery', key } : third === 'report' && fourth === undefined ? { page: 'runReport', key } : NOT_FOUND
  if (second === 'take-over') return third === undefined ? { page: 'takeOver', key } : NOT_FOUND
  if (second === 'old-system') {
    if (third === 'verdicts') return fourth !== undefined && verdictFileId !== undefined && UUID.test(fourth) && UUID.test(verdictFileId) ? { page: 'verdictFile', key, sampleId: fourth.toLowerCase(), fileId: verdictFileId.toLowerCase() } : NOT_FOUND
    return third === undefined ? { page: 'oldSystem', key } : third === 'words' && fourth === undefined ? { page: 'wordChanges', key } : NOT_FOUND
  }
  if (second === 'requirements-without-source') return third === undefined ? { page: 'requirementsWithoutSource', key } : NOT_FOUND
  if (second === 'progress') {
    const stage = PROJECT_STAGE_LISTS.find((s) => s === third)
    return stage && fourth === undefined ? { page: 'stageList', key, stage } : NOT_FOUND
  }
  if (second === 'places') return third === undefined ? { page: 'places', key } : NOT_FOUND
  if (second === 'shared-requirements') {
    if (third === undefined) return { page: 'sharedRequirements', key }
    return fourth === undefined && isDocumentId(third) ? { page: 'sharedRequirement', key, sharedId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'upgrades') {
    if (fourth !== undefined) return NOT_FOUND
    if (third === undefined) return { page: 'platformUpgrades', key }
    return UUID.test(third) ? { page: 'platformUpgrade', key, upgradeId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'measurements') return third === undefined ? { page: 'measurements', key } : NOT_FOUND
  if (second === 'lost-programs') {
    if (third === undefined) return { page: 'lostPrograms', key }
    return fourth === undefined && UUID.test(third) ? { page: 'lostProgram', key, programId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'topics') return third === undefined ? { page: 'topics', key } : NOT_FOUND
  if (second === 'question-sets') {
    if (third === undefined) return { page: 'questionSets', key }
    if (fourth !== undefined) return NOT_FOUND
    if (third === 'answers') return { page: 'questionAnswers', key }
    if (third === 'new') return { page: 'questionSet', key, setId: null }
    return UUID.test(third) ? { page: 'questionSet', key, setId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'what-changed') return third === undefined ? { page: 'whatChanged', key } : NOT_FOUND
  if (second === 'old-specs') return third === undefined ? { page: 'oldSpecs', key, plan: null } : fourth === undefined && UUID.test(third) ? { page: 'oldSpecs', key, plan: third.toLowerCase() } : NOT_FOUND
  if (second === 'forks') return third === undefined ? { page: 'forks', key } : NOT_FOUND
  if (second === 'scope') return third === undefined ? { page: 'scope', key } : NOT_FOUND
  if (second === 'goals') return third === undefined ? { page: 'goals', key } : NOT_FOUND
  if (second === 'demands') return third === undefined ? { page: 'demands', key } : NOT_FOUND
  if (second === 'releases') {
    if (third === undefined) return { page: 'releases', key }
    if (!UUID.test(third)) return NOT_FOUND
    const releaseId = third.toLowerCase()
    if (fourth === undefined) return { page: 'release', key, releaseId, documentId: null }
    if (fourth === 'compare') return { page: 'releaseCompare', key, releaseId }
    return UUID.test(fourth) ? { page: 'release', key, releaseId, documentId: fourth.toLowerCase() } : NOT_FOUND
  }
  if (second === 'changes') {
    if (third === undefined) return { page: 'changes', key }
    if (fourth !== undefined) return NOT_FOUND
    if (third === 'new') return { page: 'change', key, number: null }
    const number = /^(?:CR-)?([1-9][0-9]{0,8})$/i.exec(third)?.[1]
    return number ? { page: 'change', key, number: Number(number) } : NOT_FOUND
  }
  if (second === 'programme') {
    if (third === undefined) return { page: 'programme', key }
    if (third !== 'releases' && third !== 'weeks') return NOT_FOUND
    if (fourth === undefined) return { page: third === 'releases' ? 'programmeReleases' : 'programmeWeeks', key }
    if (!UUID.test(fourth)) return NOT_FOUND
    return third === 'releases' ? { page: 'programmeRelease', key, releaseId: fourth.toLowerCase() } : { page: 'programmeWeek', key, weekId: fourth.toLowerCase() }
  }
  if (second === 'requests') {
    if (third === undefined) return { page: 'projectRequests', key }
    return fourth === undefined && UUID.test(third) ? { page: 'projectRequest', key, requestId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'waiting-texts') return third === undefined ? { page: 'waitingTexts', key } : NOT_FOUND
  if (second === 'urgent-fixes') {
    if (third === undefined) return { page: 'urgentFixes', key }
    return fourth === undefined && UUID.test(third) ? { page: 'urgentFix', key, fixId: third.toLowerCase() } : NOT_FOUND
  }
  if (second === 'feedback') {
    if (third === undefined) return { page: 'feedback', key }
    if (third === 'themes') {
      if (fourth === undefined) return { page: 'themes', key }
      if (fourth === 'compare') return { page: 'compareCases', key }
      return THEME_KEY_PATTERN.test(fourth) ? { page: 'theme', key, themeKey: fourth } : NOT_FOUND
    }
    if (fourth !== undefined) return NOT_FOUND
    if (third === 'connect') return { page: 'feedbackConnect', key }
    if (!FEEDBACK_KEY_PATTERN.test(third)) return NOT_FOUND
    return { page: 'feedbackItem', key, itemKey: third }
  }
  return NOT_FOUND
}

const enc = encodeURIComponent

export function specsHomePath(orgSlug: string): string {
  return `/o/${enc(orgSlug)}/specs`
}

/** Connect a coding agent (HND-04); `client` opens that client's setup (an id of `CODING_CLIENTS`). */
export function connectAgentPath(orgSlug: string, client?: string): string {
  return `${specsHomePath(orgSlug)}/connect-agent${client ? `?client=${enc(client)}` : ''}`
}

/** "My work": the person's items in every project they can view (SPC-11). */
/** Search in Specs (SPC-14), with the words when given. */
export function searchPath(orgSlug: string, q = ''): string {
  return `${specsHomePath(orgSlug)}/search${q ? `?q=${enc(q)}` : ''}`
}

/** The company's standards for designs (DSI-2). */
export function standardsPath(orgSlug: string): string {
  return `${specsHomePath(orgSlug)}/standards`
}

/** The organisation's questions about quality targets (SCP-5). */
export function orgQualityPath(orgSlug: string): string {
  return `${specsHomePath(orgSlug)}/quality-questions`
}

/** The topics projects are checked for, with the organisation's own (SCP-12). */
export function orgTopicsPath(orgSlug: string): string {
  return `${specsHomePath(orgSlug)}/topics`
}

/** The organisation's lists of controls (SCP-7). */
export function orgControlsPath(orgSlug: string): string {
  return `${specsHomePath(orgSlug)}/regulations`
}

/** The same capability in several systems (RPO-16), with these projects chosen; '' leaves a place empty. */
export function compareSystemsPath(orgSlug: string, projectKeys: readonly string[] = []): string {
  const named = projectKeys.map(enc).join(',').replace(/,+$/, '')
  return `${specsHomePath(orgSlug)}/${COMPARE_SEGMENT}${named ? `?projects=${named}` : ''}`
}

/** One comparison: its table (RPO-16). */
export function comparisonPath(orgSlug: string, comparisonId: string): string {
  return `${specsHomePath(orgSlug)}/${COMPARE_SEGMENT}/${enc(comparisonId)}`
}

/** The organisation's own knowledge files, a page of its settings (SAG-02). */
export function orgKnowledgePath(orgSlug: string): string {
  return `/o/${enc(orgSlug)}/settings/knowledge`
}

/** The organisation's Skills Library (SAG-03); the desktop's Settings links here too (`cloudLibraryAddress`). `specs_agent`: opened at the skills of spec projects (SSK-4). */
export function skillsLibraryPath(orgSlug: string, target: 'coding_agent' | 'specs_agent' = 'coding_agent'): string {
  return `${specsHomePath(orgSlug)}/${SKILLS_LIBRARY_SEGMENT}${target === 'specs_agent' ? '?for=specs' : ''}`
}

/** A skill of the organisation's Skills Library (SAG-03). */
export function librarySkillPath(orgSlug: string, skillId: string): string {
  return `${skillsLibraryPath(orgSlug)}/${enc(skillId)}`
}

/** A document shared with the person (EDT-7), with a comment thread open when given (SPC-05's `?thread=`). */
export function sharedDocumentPath(orgSlug: string, documentId: string, threadId?: string | null): string {
  const base = `${specsHomePath(orgSlug)}/${SHARED_SEGMENT}/${enc(documentId)}`
  return threadId ? `${base}?thread=${enc(threadId)}` : base
}

/** KB-3: a knowledge note in the editor, with a comment thread open when given (SPC-05's `?thread=`). */
export function knowledgeNotePath(orgSlug: string, documentId: string, threadId?: string | null): string {
  const base = `${specsHomePath(orgSlug)}/${KNOWLEDGE_SEGMENT}/${enc(documentId)}`
  return threadId ? `${base}?thread=${enc(threadId)}` : base
}

/** Whether `value` can be a document's id (a UUID). */
export function isDocumentId(value: string): boolean {
  return UUID.test(value)
}

export function myWorkPath(orgSlug: string): string {
  return `${specsHomePath(orgSlug)}/my-work`
}


export function newProjectPath(orgSlug: string): string {
  return `${specsHomePath(orgSlug)}/new`
}

export function newProgrammePath(orgSlug: string): string {
  return `${specsHomePath(orgSlug)}/new-programme`
}

/** SGN-4: the projects of a programme, by the programme's key. */
export function programmePath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/programme`
}

/** SGN-4.2: the releases of a programme, or one of them. */
export function programmeReleasesPath(orgSlug: string, key: string, releaseId?: string): string {
  return `${programmePath(orgSlug, key)}/releases${releaseId ? `/${enc(releaseId)}` : ''}`
}

/** Whether `value` can be the id of a programme's weekly state (a UUID). */
export function isProgrammeWeekId(value: string): boolean {
  return UUID.test(value)
}

/** SGN-4.2: the weekly states of a programme, or one of them: the address the emails use too. */
export function programmeWeeksPath(orgSlug: string, key: string, weekId?: string): string {
  return `${programmePath(orgSlug, key)}/weeks${weekId ? `/${enc(weekId)}` : ''}`
}

export function projectPath(orgSlug: string, key: string): string {
  return `${specsHomePath(orgSlug)}/${enc(key)}`
}

/** The address `at` (path, query and fragment) of the project that was `from` before and is `to` now; its home when `at` is no page of it. */
export function addressOfNewKey(at: string, orgSlug: string, from: string, to: string): string {
  const before = projectPath(orgSlug, from)
  const rest = at.startsWith(before) ? at.slice(before.length) : ''
  return `${projectPath(orgSlug, to)}${/^[/?#]/.test(rest) ? rest : ''}`
}

/** SHL-1: the project's specs. Its home stands at `projectPath`. */
export const requirementsPath = (orgSlug: string, key: string): string => `${projectPath(orgSlug, key)}/requirements`

/** HLP-2: a new change of the project. `folderId`: where its page goes; `chatId`: the chat that proposes the page; `isFromCode`: it begins with the code. */
export function startChangePath(orgSlug: string, key: string, { folderId = null, chatId = null, isFromCode = false }: { folderId?: string | null; chatId?: string | null; isFromCode?: boolean } = {}): string {
  const query = new URLSearchParams({ ...(folderId ? { folder: folderId } : {}), ...(chatId ? { chat: chatId } : {}), ...(isFromCode ? { from: 'code' } : {}) }).toString()
  return `${projectPath(orgSlug, key)}/new${query && `?${query}`}`
}

/** SHL-1: the steps to get started, on the project's home. */
export const GET_STARTED_HASH = '#get-started'
export const getStartedPath = (orgSlug: string, key: string): string => `${projectPath(orgSlug, key)}${GET_STARTED_HASH}`

/** SHL-1: All tools. */
export const toolsPath = (orgSlug: string, key: string): string => `${projectPath(orgSlug, key)}/tools`

/** The complete index of the project's specification, or of one of its folders (DOC-7). */
export function contentsPath(orgSlug: string, key: string, folderId: string | null = null): string {
  return `${projectPath(orgSlug, key)}/contents${folderId ? `/${enc(folderId)}` : ''}`
}

/** The organisation's connections to SharePoint, Confluence and Jira (SRC-2), a page of its settings; `connect`: with the form for a new one of this kind. */
export function connectionsPath(orgSlug: string, connect?: KnowledgeConnectionKind): string {
  return `/o/${enc(orgSlug)}/settings/connections${connect ? `?connect=${connect}` : ''}`
}

export function projectSettingsPath(orgSlug: string, key: string, tab: SettingsTab): string {
  return `${projectPath(orgSlug, key)}/settings/${tab}`
}

/** The tabs of the Templates page, in the order in which people write such pages (DPH-2). */
export const TEMPLATE_TABS = ['product', 'feature', 'change', 'design', 'work-item', 'test'] as const
export type TemplateTab = (typeof TEMPLATE_TABS)[number]
export function templatesPath(orgSlug: string, key: string, tab: TemplateTab): string {
  return `${projectSettingsPath(orgSlug, key, 'templates')}?tab=${tab}`
}
/** The tab that an address names; the first one without it. */
export const templateTabOf = (search: string): TemplateTab => {
  const named = new URLSearchParams(search).get('tab')
  return TEMPLATE_TABS.find(tab => tab === named) ?? TEMPLATE_TABS[0]
}

/** DBR-1.2: an imported database, at one of its versions when given. */
export function databaseImportPath(orgSlug: string, key: string, importId: string, version?: number): string {
  return `${projectPath(orgSlug, key)}/database/${enc(importId)}${version ? `?version=${version}` : ''}`
}

/** Where in an import a file is opened: at a commit (the newest version without one), with lines marked, or as what changed since `before`. */
export interface ImportedFilePlace {
  commit?: string | null
  before?: string | null
  lines?: { from: number; to: number } | null
}

function importedFileQuery(path: string, at: ImportedFilePlace): string {
  const query = new URLSearchParams({ file: path, ...(at.commit ? { commit: at.commit } : {}), ...(at.before ? { before: at.before } : {}) })
  return `?${query}${at.lines ? `#L${at.lines.from}${at.lines.to > at.lines.from ? `-L${at.lines.to}` : ''}` : ''}`
}

/** DBR-1.2: a file of an imported database, as the platform's links have it. */
export function databaseFilePath(orgSlug: string, key: string, importId: string, path: string, at: ImportedFilePlace = {}): string {
  return `${databaseImportPath(orgSlug, key, importId)}${importedFileQuery(path, at)}`
}

/** RPO-17: uploaded code, at one of its versions or with two of them compared. */
export function uploadedCodePath(orgSlug: string, key: string, importId: string, show: { version?: number; from?: number; to?: number } = {}): string {
  const query = new URLSearchParams(Object.entries(show).flatMap(([name, number]) => (number ? [[name, String(number)]] : []))).toString()
  return `${projectPath(orgSlug, key)}/upload/${enc(importId)}${query && `?${query}`}`
}

/** RPO-17: a file of uploaded code, as the platform's links have it. */
export function uploadedFilePath(orgSlug: string, key: string, importId: string, path: string, at: ImportedFilePlace = {}): string {
  return `${uploadedCodePath(orgSlug, key, importId)}${importedFileQuery(path, at)}`
}

/** DBR-2: the project's configuration tables, or one of them. */
export function configTablesPath(orgSlug: string, key: string, tableId?: string): string {
  return `${projectPath(orgSlug, key)}/config-tables${tableId ? `/${enc(tableId)}` : ''}`
}

/** DBR-8: code that is probably never used, of one of the project's connections (the first one without it). */
export function unusedCodePath(orgSlug: string, key: string, show: { repository?: string | null; view?: string | null; words?: string } = {}): string {
  const query = new URLSearchParams()
  for (const name of ['repository', 'view'] as const) if (show[name]) query.set(name, show[name])
  if (show.words) query.set('q', show.words)
  return `${projectPath(orgSlug, key)}/unused-code${query.size > 0 ? `?${query}` : ''}`
}

/** DBR-4: what the Uses page is asked. Without a name it shows the form alone. */
export interface CodeUsesQuestion {
  /** The connection's id. */
  repository?: string | null
  name?: string
  /** Which of several things of that name (`match` of an answer). */
  match?: string | null
  column?: string | null
  kind?: string | null
  /** False leaves uses in tests out. */
  tests?: boolean
}
export function codeUsesPath(orgSlug: string, key: string, q: CodeUsesQuestion = {}): string {
  const query = new URLSearchParams()
  for (const name of ['repository', 'name', 'match', 'column', 'kind'] as const) if (q[name]) query.set(name, q[name])
  if (q.tests === false) query.set('tests', 'false')
  return `${projectPath(orgSlug, key)}/uses${query.size > 0 ? `?${query}` : ''}`
}

/** CIX-5: the folders of the project's repositories that are not counted, on the Repositories tab. */
export const CODE_FOLDERS_ANCHOR = 'code-folders'
export const codeFoldersPath = (orgSlug: string, key: string): string => `${projectSettingsPath(orgSlug, key, 'repositories')}#${CODE_FOLDERS_ANCHOR}`

/** The folders of a repository that are indexed first, on the same tab (RPO-6). */
export const CODE_AREAS_ANCHOR = 'code-areas'
export const codeAreasPath = (orgSlug: string, key: string): string => `${projectSettingsPath(orgSlug, key, 'repositories')}#${CODE_AREAS_ANCHOR}`
/** RPO-8: the project's notices about new code, on the Drift checks tab. */
export const NEW_CODE_NOTICES_ANCHOR = 'new-code-notices'
export const newCodeNoticesPath = (orgSlug: string, key: string): string => `${projectSettingsPath(orgSlug, key, 'drift-checks')}#${NEW_CODE_NOTICES_ANCHOR}`

/** A spec, on one of its documents when given, with a comment thread open when given (SPC-05's `?thread=`). */
export function specPath(orgSlug: string, key: string, specSlug: string, documentKind?: SpecDocKind | null, threadId?: string | null): string {
  const base = `${projectPath(orgSlug, key)}/s/${enc(specSlug)}${documentKind ? `/${documentKind}` : ''}`
  return documentKind && threadId ? `${base}?thread=${enc(threadId)}` : base
}

/** A new spec whose first draft the agent writes now: the page opens with the Agent tab. */
const AGENT_PANEL = 'agent'
export const asksForAgentPanel = (search: string): boolean => new URLSearchParams(search).get('panel') === AGENT_PANEL

/** A document of a spec that waits for the person's approval (SHL-3): the page opens with its approvals beside the text. */
const APPROVALS_PANEL = 'approvals'
export const askedApprovalPath = (orgSlug: string, key: string, specSlug: string, phase: SpecDocKind): string => `${specPath(orgSlug, key, specSlug, phase)}?panel=${APPROVALS_PANEL}`
export const asksForApprovals = (search: string): boolean => new URLSearchParams(search).get('panel') === APPROVALS_PANEL

/** The suggestions of one drift check, and only those, in the first document that has one (the Suggestions tab reads `?drift=`). */
export const driftSuggestionsPath = (orgSlug: string, key: string, driftCheckId: string, toReview: { specSlug: string; document: string }): string =>
  `${specPath(orgSlug, key, toReview.specSlug)}/${enc(toReview.document)}?drift=${enc(driftCheckId)}`

/**
 * DSI-1: an API contract of a spec, by its document's id, with a comment thread open (SPC-05's `?thread=`) or on one
 * of its views when given. The id and not the file name: what serves the web app answers an address that ends in
 * `.yaml` with a file, so a reload would be a 404 (`infra/cloudflare/worker/site.ts`).
 */
export function specContractPath(orgSlug: string, key: string, specSlug: string, documentId: string, to: { threadId?: string | null; view?: 'read' | 'changes' | 'callers' | null } = {}): string {
  const base = `${projectPath(orgSlug, key)}/s/${enc(specSlug)}/${CONTRACT_SEGMENT}/${enc(documentId)}`
  return to.threadId ? `${base}?thread=${enc(to.threadId)}` : to.view ? `${base}?view=${to.view}` : base
}

/** What a spec touches (IMP-1), or the report that `approvalId` was given with. */
export function specImpactPath(orgSlug: string, key: string, specSlug: string, approvalId?: string | null): string {
  const base = `${projectPath(orgSlug, key)}/s/${enc(specSlug)}/${IMPACT_SEGMENT}`
  return approvalId ? `${base}?approval=${enc(approvalId)}` : base
}

/** A spec as epic, stories and tasks, with their work items. */
export function specPlanPath(orgSlug: string, key: string, specSlug: string): string {
  return `${projectPath(orgSlug, key)}/s/${enc(specSlug)}/${PLAN_SEGMENT}`
}

/** The page of a spec's document of any kind: its own by its kind, an API contract by its id (DSI-1); null for a kind a spec does not have. */
export function specPartPath(orgSlug: string, key: string, specSlug: string, part: { kind: string; documentId: string }): string | null {
  if (part.kind === 'contract') return specContractPath(orgSlug, key, specSlug, part.documentId)
  return isDocumentKind(part.kind) ? specPath(orgSlug, key, specSlug, part.kind) : null
}

/** The project's product and steering documents (SPC-08). */
export function productPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/product`
}

/** SGN-3: a Word file or a PDF the person asked for, by its id. */
export function documentFilePath(orgSlug: string, key: string, fileId: string): string {
  return `${projectPath(orgSlug, key)}/files/${enc(fileId)}`
}

/** A made file's id (a UUID, SGN-3). */
export function isDocumentFileId(value: string): boolean {
  return UUID.test(value)
}

/** The project's system design documents (SPC-09). */
export function designPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/design`
}
/** The same as documents instead of a map (MAP-2), with everything that is read from the code and the database. */
export const designTextPath = (orgSlug: string, key: string): string => `${designPath(orgSlug, key)}?view=text`

/** RPO-8: the new code that no document of the project links, on that page. */
export const NEW_CODE_ANCHOR = 'new-code'
export const newCodePath = (orgSlug: string, key: string): string => `${designTextPath(orgSlug, key)}#${NEW_CODE_ANCHOR}`

/** RPO-14: the fixes on release branches, on the Releases page. */
export const RELEASE_FIXES_ANCHOR = 'release-fixes'
export const releaseFixesPath = (orgSlug: string, key: string): string => `${releasesPath(orgSlug, key)}#${RELEASE_FIXES_ANCHOR}`

/** A system design document of the project (SPC-09). */
export function designDocPath(orgSlug: string, key: string, name: string): string {
  return `${projectPath(orgSlug, key)}/design/${enc(name)}`
}

/** The project's skills for the Specs agent (SSK-1). */
export function skillsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/skills`
}

/** A skill of the project (SSK-1). */
export function skillPath(orgSlug: string, key: string, name: string): string {
  return `${projectPath(orgSlug, key)}/skills/${enc(name)}`
}

/** The project's living feature documents (DOC-1). */
export function featuresPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/features`
}

/** A feature document of the project (DOC-1). */
export function featurePath(orgSlug: string, key: string, name: string): string {
  return `${projectPath(orgSlug, key)}/features/${enc(name)}`
}

/** A second look at the code of a feature (RUL-6). */
export function secondLookPath(orgSlug: string, key: string, name: string): string {
  return `${featurePath(orgSlug, key, name)}/second-look`
}

/** A component or model of the project's registry: its definitions and the documents that mention it (DOC-3). */
export function designComponentPath(orgSlug: string, key: string, name: string): string {
  return `${projectPath(orgSlug, key)}/design/components/${enc(name)}`
}

/** A product or steering document of the project (SPC-08). */
export function projectDocPath(orgSlug: string, key: string, name: string): string {
  return `${projectPath(orgSlug, key)}/product/${enc(name)}`
}

/** A document of the project itself, of any kind: each kind has a page of its own. With a comment thread open when given (SPC-05's `?thread=`). */
export function ownDocPath(orgSlug: string, key: string, doc: { kind: string; name: string }, threadId?: string | null): string {
  const page = doc.kind === 'system_design' ? designDocPath : doc.kind === 'feature' ? featurePath : doc.kind === 'skill' ? skillPath : projectDocPath
  const base = page(orgSlug, key, doc.name)
  return threadId ? threadHref(base, threadId) : base
}

/** The project's timeline of versions (SPC-06), narrowed to a document when given. */
export function projectHistoryPath(orgSlug: string, key: string, documentId?: string | null): string {
  return `${projectPath(orgSlug, key)}/history${documentId ? `?documentId=${enc(documentId)}` : ''}`
}

/** The project's knowledge files (SAG-02). */
export function knowledgePath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/knowledge`
}

/** KNW-5: the clickable designs and slides of the project. */
export const drawingsPath = (orgSlug: string, key: string): string => `${knowledgePath(orgSlug, key)}/drawings`

/** KNW-5: one of them; what its page shows of it is `drawings/model.ts`. */
export const drawingPath = (orgSlug: string, key: string, drawingId: string): string => `${drawingsPath(orgSlug, key)}/${enc(drawingId)}`

/** KNW-1: the page of a folder: what is in it (KB-2's address). */
export function knowledgeFolderPath(orgSlug: string, key: string, folderId: string): string {
  return `${knowledgePath(orgSlug, key)}?folder=${enc(folderId)}`
}

const PRIVATE_FOLDER = 'only-you'
/** KNW-3: the page of a folder that only the person sees. */
export const privateFolderPath = (orgSlug: string, key: string, folderId: string): string => `${knowledgePath(orgSlug, key)}?${PRIVATE_FOLDER}=${enc(folderId)}`

/** KNW-1: the page of a connected source. */
export function knowledgeSourcePath(orgSlug: string, key: string, sourceId: string): string {
  return `${knowledgePath(orgSlug, key)}?source=${enc(sourceId)}`
}

/** KNW-1: where a connection is asked for what it copies here. */
export const knowledgeConnectPath = (orgSlug: string, key: string): string => `${knowledgePath(orgSlug, key)}?source=new`

/** KNW-2: what was deleted and can still be brought back. */
export const knowledgeDeletedPath = (orgSlug: string, key: string): string => `${knowledgePath(orgSlug, key)}?show=deleted`

/** KNW-6: which of the person's meetings come here by themselves, and those that wait for a word of them. */
export const arrivingMeetingsPath = (orgSlug: string, key: string): string => `${knowledgePath(orgSlug, key)}?meetings=arriving`

/** EAS-4: the files that the person is adding, how far each one is, and which need them. */
export const addingFilesPath = (orgSlug: string, key: string): string => `${knowledgePath(orgSlug, key)}?show=adding`

/** KNW-1: what the texts of the files say about `text`. */
export function knowledgeSearchPath(orgSlug: string, key: string, text: string): string {
  return text === '' ? knowledgePath(orgSlug, key) : `${knowledgePath(orgSlug, key)}?q=${enc(text)}`
}

/** KNW-1: what an address of the Knowledge page names. `file`: DOC-4's address of a file from before it had a page; `private`: a folder that only the person sees (KNW-3). */
export type KnowledgeAddress = { is: 'folder' | 'private' | 'source' | 'file'; id: string } | { is: 'search'; text: string } | { is: 'connect' } | { is: 'deleted' } | { is: 'meetings' } | { is: 'adding' } | { is: 'start' }

export function knowledgeAddressOf(search: string): KnowledgeAddress {
  const query = new URLSearchParams(search)
  for (const is of ['file', 'folder', 'private', 'source'] as const) {
    const id = query.get(is === 'private' ? PRIVATE_FOLDER : is)?.toLowerCase()
    if (id && UUID.test(id)) return { is, id }
  }
  if (query.get('source') === 'new') return { is: 'connect' }
  if (query.get('show') === 'deleted') return { is: 'deleted' }
  if (query.get('meetings') === 'arriving') return { is: 'meetings' }
  if (query.get('show') === 'adding') return { is: 'adding' }
  const text = (query.get('q') ?? '').trim()
  return text === '' ? { is: 'start' } : { is: 'search', text }
}

/** TRC-6: what an address of a file's text names: the version, and the passage by its id (a search hit's by its number). */
export interface KnowledgePlace {
  version?: number | null
  passage?: string | null
}

/** TRC-6: the text of a knowledge file at a passage; without a project's key, the page outside a project. */
export function knowledgeFilePath(orgSlug: string, key: string | null, fileId: string, { version, passage }: KnowledgePlace = {}): string {
  const base = key === null ? `/o/${enc(orgSlug)}/specs/${KNOWLEDGE_SEGMENT}/file` : knowledgePath(orgSlug, key)
  const query = [...(version ? [`version=${version}`] : []), ...(passage ? [`passage=${enc(passage)}`] : [])].join('&')
  return `${base}/${enc(fileId)}${query ? `?${query}` : ''}`
}

/** KNW-4: the file with what the meeting decided beside it. */
export const MEETING_PANEL = 'meeting'
export const meetingPath = (orgSlug: string, key: string, fileId: string): string => `${knowledgeFilePath(orgSlug, key, fileId)}?panel=${MEETING_PANEL}`
export const asksForMeeting = (search: string): boolean => new URLSearchParams(search).get('panel') === MEETING_PANEL
/** SOU-4: a question beside the meeting whose answer a statement rests on, on the page that the reader is on; null outside a project. */
export function meetingQuestionHref(pathname: string, fileId: string, questionId: string): string | null {
  const page = projectOfPath(pathname)
  return page && `${meetingPath(page.orgSlug, page.key, fileId)}&question=${encodeURIComponent(questionId)}`
}
export function meetingQuestionOf(search: string): string | null {
  const id = (new URLSearchParams(search).get('question') ?? '').toLowerCase()
  return UUID.test(id) ? id : null
}

/** The place that an address names; what makes no sense in it is left out. */
export function knowledgePlaceOf(search: string): KnowledgePlace {
  const query = new URLSearchParams(search)
  const version = query.get('version') ?? ''
  const passage = (query.get('passage') ?? '').toLowerCase()
  return {
    version: /^[1-9]\d{0,8}$/.test(version) ? Number(version) : null,
    passage: UUID.test(passage.replace(/\.\d{1,3}$/, '')) || /^\d{1,18}$/.test(passage) ? passage : null,
  }
}

/** Ask the agent: the person's chats in the project (SAG-09); `chatId` opens that chat (AGT-2.4's `?chat=`). */
export function askPath(orgSlug: string, key: string, chatId?: string | null): string {
  return `${projectPath(orgSlug, key)}/ask${chatId ? `?chat=${enc(chatId)}` : ''}`
}

/** The pages that the agent wrote in a chat (or in one answer of it) or in a long run; with `page` one of them, open to be read (BIG-2). */
export function takeOverPath(orgSlug: string, key: string, of: { chat: string; answer?: string | null } | { run: string } | { sent: true }, page?: { messageId: string; proposalId: string } | null): string {
  const from = 'sent' in of ? 'sent=1' : 'run' in of ? `run=${enc(of.run)}` : `chat=${enc(of.chat)}${of.answer ? `&answer=${enc(of.answer)}` : ''}`
  return `${projectPath(orgSlug, key)}/take-over?${from}${page ? `&page=${enc(`${page.messageId}.${page.proposalId}`)}` : ''}`
}

/** The project's automations (SAG-04). */
export function automationsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/automations`
}

/** An automation (SAG-04); null: the page that makes a new one. */
export function automationPath(orgSlug: string, key: string, automationId: string | null): string {
  return `${automationsPath(orgSlug, key)}/${automationId === null ? 'new' : enc(automationId)}`
}

/** What **Improve our skills** proposes, opened beside the project's automations (LRN-5; the sheet of `automations/ProposalSheets.tsx`). */
export function skillProposalPath(orgSlug: string, key: string, proposalId: string): string {
  return `${automationsPath(orgSlug, key)}?sheet=proposal:${enc(proposalId)}`
}

/** The runs of the project's automations behind a number of a month (LRN-1): `of` which, `month` (`YYYY-MM`) without this one. */
export function automationRunsPath(orgSlug: string, key: string, filter: { of?: string; month?: string | null; automationId?: string | null } = {}): string {
  const q = new URLSearchParams()
  if (filter.of && filter.of !== 'runs') q.set('of', filter.of)
  if (filter.month) q.set('month', filter.month)
  if (filter.automationId) q.set('automation', filter.automationId)
  return `${automationsPath(orgSlug, key)}/runs${q.size > 0 ? `?${q}` : ''}`
}

/** A run of an automation (SAG-04). */
export function automationRunPath(orgSlug: string, key: string, runId: string): string {
  return `${automationsPath(orgSlug, key)}/runs/${enc(runId)}`
}

/** IMP-10: the project's security findings the person may see. */
export function securityFindingsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/security`
}

/** IMP-10: a security finding, by its id. */
export function securityFindingPath(orgSlug: string, key: string, findingId: string): string {
  return `${securityFindingsPath(orgSlug, key)}/${enc(findingId)}`
}

/** The project's open points (REG-1); `search` is the filters' (`?state=decided`). */
export function openPointsPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/open-points${search}`
}

/** NXT-1: the lists of what to do in other systems, and one of them, with an entry open. */
export const outsideActionsPath = (orgSlug: string, key: string): string => `${projectPath(orgSlug, key)}/actions`
export const outsideListPath = (orgSlug: string, key: string, listId: string, entryId: string | null = null): string => `${outsideActionsPath(orgSlug, key)}/${listId}${entryId ? `?entry=${entryId}` : ''}`

/** IMP-7: what looks wrong in the project's product and somebody relies on; `search` is the filters'. */
export function odditiesPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/oddities${search}`
}

/** SOU-5: why the rules are as they are: the ticket or change request that fits each of them best; `ruleId` opens what is known of one. */
export function ruleReasonsPath(orgSlug: string, key: string, ruleId: string | null = null, { start = false }: { start?: boolean } = {}): string {
  return `${projectPath(orgSlug, key)}/requirements/reasons${ruleId === null ? (start ? '?start=1' : '') : `?sheet=rule-reason:${enc(ruleId)}`}`
}

/** RUL-3: the rules that wait for the reader's word, one at a time. */
export function ruleChecksPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/checks`
}

/** The same page with the rules at once, though questions to the person wait as well, which come first there (SHL-3). */
export const rulesFirstPath = (orgSlug: string, key: string): string => `${ruleChecksPath(orgSlug, key)}?first=rules`
export const asksForRulesFirst = (search: string): boolean => new URLSearchParams(search).get('first') === 'rules'

/** RUL-3: how far the rules that were sent are, for who may edit the project's documents. */
export function ruleCheckProgressPath(orgSlug: string, key: string): string {
  return `${ruleChecksPath(orgSlug, key)}/progress`
}

/** RUL-5: the questions to one person, for who may edit the project's documents. */
export function expertInterviewPath(orgSlug: string, key: string, interviewId: string): string {
  return `${ruleChecksPath(orgSlug, key)}/interviews/${interviewId}`
}

/** NXT-2: a question that several models answered. */
export function severalAnswersPath(orgSlug: string, key: string, severalId: string): string {
  return `${projectPath(orgSlug, key)}/answers/${enc(severalId)}`
}

/** All differences between code and documents (DFT-6); `search` as `listSearchOf` writes it. */
export function differencesPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/differences${search}`
}

/** One difference between code and documents: the same address as the server gives (`differenceUrl` of platform-api). */
export function differencePath(orgSlug: string, key: string, number: number): string {
  return `${projectPath(orgSlug, key)}/differences/${number}`
}

/** One open point: the same address as the emails, the agent and the search give. */
/** `search`: the list that it is gone through in (EAS-3, `open-points/walk.ts`). */
export function openPointPath(orgSlug: string, key: string, number: number, search = ''): string {
  return `${openPointsPath(orgSlug, key)}/OP-${number}${search}`
}

/** The project's sources to check (TRC-2), or those of one document. */
export function sourcesToCheckPath(orgSlug: string, key: string, documentId: string | null = null): string {
  return `${projectPath(orgSlug, key)}/sources-to-check${documentId ? `?document=${enc(documentId)}` : ''}`
}

/** The project's questions about sources that wait for an answer (TRC-5), or only those that wait for the reader. */
export function sourceQuestionsPath(orgSlug: string, key: string, mine = false): string {
  return `${projectPath(orgSlug, key)}/questions${mine ? '?mine=1' : ''}`
}

/** The list that a number of the project's home counts (SHL-2), narrowed to some of its lines. */
export function stageListPath(orgSlug: string, key: string, stage: ProjectStageList, show: ProjectStageShow = 'all'): string {
  return `${projectPath(orgSlug, key)}/progress/${stage}${show === 'all' ? '' : `?show=${show}`}`
}

/** All that waits for the person in the project (SHL-3), or one kind of it, or what they put off until their next day. */
export function waitsPath(orgSlug: string, key: string, only: ProjectWaitKind | 'put_off' | null = null): string {
  return `${projectPath(orgSlug, key)}/waits${only === null ? '' : only === 'put_off' ? '?show=put_off' : `?kind=${only}`}`
}

/** The project's requirements that nobody named a source for (TRC-7). */
export function requirementsWithoutSourcePath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/requirements-without-source`
}

/** A document's page with a comment thread open (SPC-05's `?thread=`). */
export const threadHref = (documentHref: string, threadId: string): string => `${documentHref}${documentHref.includes('?') ? '&' : '?'}thread=${encodeURIComponent(threadId)}`

/** A document's page on which its findings are gone through, one question at a time (RVW-5; read back by `isWalkAddress`). */
export const reviewWalkHref = (documentHref: string): string => `${documentHref}${documentHref.includes('?') ? '&' : '?'}walk=1`

/** A document's page with its Sources tab open at a place (TRC-2). */
export const placeHref = (documentHref: string, anchor: string): string => `${documentHref}${documentHref.includes('?') ? '&' : '?'}place=${encodeURIComponent(anchor)}`

/** The place a document's address asks for; null without one. */
export function placeOf(search: string): string | null {
  const place = new URLSearchParams(search).get('place')
  return place && place.length <= 200 ? place : null
}

/** A document's page with one of its suggestions in view (SGN-6). */
export const suggestionHref = (documentHref: string, suggestionId: string): string => `${documentHref}${documentHref.includes('?') ? '&' : '?'}suggestion=${encodeURIComponent(suggestionId)}`

/** The suggestion a document's address asks for; null without one. */
export function suggestionOf(search: string): string | null {
  const id = new URLSearchParams(search).get('suggestion')
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null
}

/** A document's page with one of its versions in place of the text (#1319). */
export const docVersionHref = (documentHref: string, versionId: string): string => `${documentHref}${documentHref.includes('?') ? '&' : '?'}docVersion=${encodeURIComponent(versionId)}`

/** The version a document's address asks for; null without one. */
export function docVersionOf(search: string): string | null {
  const id = new URLSearchParams(search).get('docVersion')
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null
}

/** What changed in a document since one of its versions, beside each other (PGE-6). */
export const docChangesHref = (documentHref: string, versionId: string): string => `${docVersionHref(documentHref, versionId)}&since=1`
export const asksForChanges = (search: string): boolean => new URLSearchParams(search).get('since') === '1'

/** A document with the card of one of its alerts first (PGE-6), for the home and the notifications. */
export const alertHref = (documentHref: string, kind: PageAlertKind): string => `${documentHref}${documentHref.includes('?') ? '&' : '?'}alert=${kind}`
export function alertOf(search: string): PageAlertKind | null {
  const kind = new URLSearchParams(search).get('alert')
  return PAGE_ALERT_KINDS.find((one) => one === kind) ?? null
}

/** The absolute address of the document of `kind` that the person has open: a spec's page may be open without naming the document. */
export function documentAddress(location: Pick<Location, 'origin' | 'pathname'>, kind: string): string {
  const m = /^(\/o\/[^/]+\/specs\/[^/]+\/s\/[^/]+)(?:\/[^/]+)?\/?$/.exec(location.pathname)
  return `${location.origin}${m ? `${m[1]}/${encodeURIComponent(kind)}` : location.pathname}`
}

/** The signature that a page's address asks for: its person signed in again for it and came back (SGN-11); null without one. */
export function signingIdOf(search: string): string | null {
  const id = new URLSearchParams(search).get('sign')
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null
}

/** The project's parity plans (RPL-1.2). */
export function parityPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/parity`
}

/** The project's plans for a switch-over (RPL-5); the agent's tool names the same address. */
export function cutoverPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/switch-over`
}

/** The products that become this project (RPL-8); the agent's tool names the same address. */
export function mergePath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/merge`
}

/** The report of a long recovery run (WHL-5); the email at its end names the same address. */
export function runReportPath(orgSlug: string, key: string, runId: string): string {
  return `${projectPath(orgSlug, key)}/recovery/report?run=${enc(runId)}`
}

/** The project's long recovery runs, or one of them (RPO-7.3); the emails and the agent's tool name the same address. */
export function recoveryPath(orgSlug: string, key: string, runId?: string): string {
  return `${projectPath(orgSlug, key)}/recovery${runId ? `?run=${enc(runId)}` : ''}`
}

/** What the old system does, in seven steps (OLD-1). */
export function oldSystemPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/old-system`
}
/** One of the old systems, with a step of it open. */
export const oldSystemStepPath = (orgSlug: string, key: string, systemId: string, step: string): string => `${oldSystemPath(orgSlug, key)}?${new URLSearchParams({ system: systemId, step })}`
/** The repositories of a project, for somebody who needs one there: that page leads back. */
export const codeForOldSystemPath = (orgSlug: string, key: string): string => `${projectSettingsPath(orgSlug, key, 'repositories')}?for=old-system`
export const isForOldSystem = (search: string): boolean => new URLSearchParams(search).get('for') === 'old-system'
/** What an address says of the old system that somebody came for, to say it again in the next one; empty when they came for none. */
export function keepOldSystem(search: string): string {
  const system = new URLSearchParams(search).get('system')
  return isForOldSystem(search) ? forOldSystem(system) : ''
}
/** Says in the address of a document that somebody accepts its text for an old system: its review bar leads back there. */
export const forOldSystem = (systemId: string | null): string => `?${new URLSearchParams({ for: 'old-system', ...(systemId ? { system: systemId } : {}) })}`
/** The old system that somebody came for; null when they came for none. */
export function backToOldSystemPath(orgSlug: string, key: string, search: string): string | null {
  const system = new URLSearchParams(search).get('system')
  return isForOldSystem(search) ? `${oldSystemPath(orgSlug, key)}${system ? `?${new URLSearchParams({ system })}` : ''}` : null
}
/** One of the samples of its rules, on the step where experts grade it (OLD-5). */
export const samplePath = (orgSlug: string, key: string, systemId: string, sampleId: string): string => `${oldSystemStepPath(orgSlug, key, systemId, 'experts')}&sample=${enc(sampleId)}`
/** A table of verdicts that came back from an expert (EAS-6). */
export const verdictFilePath = (orgSlug: string, key: string, sampleId: string, fileId: string): string => `${oldSystemPath(orgSlug, key)}/verdicts/${enc(sampleId)}/${enc(fileId)}`
/** One word instead of another in all rules (OLD-6). */
export function wordChangesPath(orgSlug: string, key: string): string {
  return `${oldSystemPath(orgSlug, key)}/words`
}

/** Where each feature of the project is live (RPL-7). */
export function placesPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/places`
}

/** The requirements that the project shares with others, or one of them (SGN-6). */
export function sharedRequirementsPath(orgSlug: string, key: string, sharedId?: string): string {
  return `${projectPath(orgSlug, key)}/shared-requirements${sharedId ? `/${enc(sharedId)}` : ''}`
}

/** What the project has on SAP and Salesforce, and the upgrades of it (IMP-9). */
export function platformUpgradesPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/upgrades`
}
export function platformUpgradePath(orgSlug: string, key: string, upgradeId: string): string {
  return `${platformUpgradesPath(orgSlug, key)}/${enc(upgradeId)}`
}

/** What was measured of the project's system, and the targets set from it (IMP-8). */
export function measurementsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/measurements`
}

/** The six numbers of a project, and those over all projects (SHL-5). */
export const resultsPath = (orgSlug: string, key: string): string => `${projectPath(orgSlug, key)}/results`
export const orgResultsPath = (orgSlug: string): string => `${specsHomePath(orgSlug)}/results`

/** The programs of a project whose source is lost (DBR-10). */
export function lostProgramsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/lost-programs`
}

/** One of them, or one of its screens (`#screen-<id>`). */
export function lostProgramPath(orgSlug: string, key: string, programId: string, screenId: string | null = null): string {
  return `${lostProgramsPath(orgSlug, key)}/${programId}${screenId ? `#screen-${screenId}` : ''}`
}

/** The features whose code changed since their rules were last right (RUL-7). */
export function whatChangedPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/what-changed`
}

/** RUL-9: the old specs that were compared with today's documents, and where others can be. */
export function oldSpecsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/old-specs`
}

/** RUL-9: one comparison of a folder or a source of old specs. */
export function oldSpecsPlanPath(orgSlug: string, key: string, planId: string): string {
  return `${oldSpecsPath(orgSlug, key)}/${enc(planId)}`
}

/** The forks of the product and what each does differently (RPO-15). */
export function forksPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/forks`
}

/** What waits for a second person in one of the project's parity plans, as its notification opens it; the plans without a usable id. */
export function parityWaitingPath(orgSlug: string, key: string, planId: string | null, level: 'feature' | 'rule'): string {
  const plan = planId && UUID.test(planId) ? `?plan=${planId.toLowerCase()}${level === 'rule' ? '&level=rule' : ''}&show=waiting` : ''
  return `${parityPath(orgSlug, key)}${plan}`
}

/** Closing the old system of one of the project's parity plans (RPL-9), as its reminders and the closed project open it; the plans without a usable id. */
export function closingPath(orgSlug: string, key: string, planId: string | null): string {
  return `${parityPath(orgSlug, key)}${planId && UUID.test(planId) ? `?plan=${planId.toLowerCase()}&view=closing` : ''}`
}

/** The topics of the project: covered, missing and the rest (SCP-12). */
export function topicsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/topics`
}

/** The project's questions for people (SCP-6). */
export function questionSetsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/question-sets`
}

/** A set of questions; a new one without an id, with `search` for what it starts from (`question-sets/start.ts`). */
export function questionSetPath(orgSlug: string, key: string, setId: string | null, search = ''): string {
  return `${questionSetsPath(orgSlug, key)}/${setId === null ? `new${search}` : encodeURIComponent(setId)}`
}

/** The answers side by side; `search` says of which set and which ones (`question-sets/model.ts`). */
export function questionAnswersPath(orgSlug: string, key: string, search = ''): string {
  return `${questionSetsPath(orgSlug, key)}/answers${search}`
}

/** The Scope board of a planned release or a spec (SCP-11); of neither: the page chooses. */
export function scopePath(orgSlug: string, key: string, of: { type: 'spec' | 'release'; id: string } | null = null): string {
  return `${projectPath(orgSlug, key)}/scope${of ? `?${of.type}=${encodeURIComponent(of.id)}` : ''}`
}

/** The project's goals (SCP-14); `view`: the part of the page that is open (`goals/model.ts`). */
export function goalsPath(orgSlug: string, key: string, view: string | null = null): string {
  return `${projectPath(orgSlug, key)}/goals${view ? `?view=${encodeURIComponent(view)}` : ''}`
}

/** The project's lists of demands (SCP-1); `search` says which list, view and filters (`demands/model.ts`). */
export function demandsPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/demands${search}`
}

/** The project's releases and baselines (SCP-4). */
export function releasesPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/releases`
}

/** What a frozen release's page shows beside its documents (`?view=`). */
export const RELEASE_VIEWS = ['documents', 'approvals', 'items', 'tests', 'points', 'controls', 'scope'] as const
export type ReleaseView = (typeof RELEASE_VIEWS)[number]

/** A frozen release (SCP-4), on one of its views; `item` marks a work item of it (`NEX-12`). */
export function releasePath(orgSlug: string, key: string, releaseId: string, view: ReleaseView = 'documents', item?: string): string {
  const query = view === 'documents' ? '' : `?view=${view}${item ? `&item=${enc(item)}` : ''}`
  return `${releasesPath(orgSlug, key)}/${enc(releaseId)}${query}`
}

/** A document as a frozen release holds it, at a heading when given (its slug). */
export function releaseDocumentPath(orgSlug: string, key: string, releaseId: string, documentId: string, heading?: string | null): string {
  return `${releasesPath(orgSlug, key)}/${enc(releaseId)}/${enc(documentId)}${heading ? `#${enc(heading)}` : ''}`
}

/** A frozen release against another one, or against the project now (`to` null); one document of both when given. */
export function releaseComparePath(orgSlug: string, key: string, releaseId: string, to: string | null = null, documentId: string | null = null): string {
  const query = new URLSearchParams({ ...(to ? { to } : {}), ...(documentId ? { document: documentId } : {}) }).toString()
  return `${releasesPath(orgSlug, key)}/${enc(releaseId)}/compare${query ? `?${query}` : ''}`
}

/** The project's change requests (SCP-3); `search` is the filter's (`?state=in_review`). */
export function changesPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/changes${search}`
}

/** One change request: the same address as the emails give. */
export function changePath(orgSlug: string, key: string, number: number): string {
  return `${changesPath(orgSlug, key)}/CR-${number}`
}

/** The form for a new one, about a phase of a spec, about suggestions, or empty. */
export function newChangePath(orgSlug: string, key: string, about: { specId: string; phase: string } | { suggestionIds: readonly string[] } | { documentId: string } | null = null): string {
  const query = new URLSearchParams()
  if (about && 'specId' in about) {
    query.set('spec', about.specId)
    query.set('phase', about.phase)
  } else if (about && 'documentId' in about) query.set('document', about.documentId)
  else if (about) for (const id of about.suggestionIds) query.append('suggestion', id)
  const search = query.toString()
  return `${changesPath(orgSlug, key)}/new${search ? `?${search}` : ''}`
}

/** Whether `value` can be a security finding's id (a UUID). */
export function isSecurityFindingId(value: string): boolean {
  return UUID.test(value)
}

/** SGN-5: what the project needs from others and others from it, with the list's view when given (`?side=received`, `requests/model.ts`). */
export function projectRequestsPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/requests${search}`
}

/** SGN-5: a request between two projects as the project `key` sees it, by its id: the address the emails use too. */
export function projectRequestPath(orgSlug: string, key: string, requestId: string): string {
  return `${projectRequestsPath(orgSlug, key)}/${enc(requestId)}`
}

/** Whether `value` can be a request's id (a UUID). */
export function isProjectRequestId(value: string): boolean {
  return UUID.test(value)
}

/** TRC-9: the person's texts from restricted sources that wait for their answer: the address a connected program is given too. */
export function waitingTextsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/waiting-texts`
}

/** IMP-5: the project's urgent fixes, with the list's filter when given (`?show=overdue`, `urgent/model.ts`). */
export function urgentFixesPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/urgent-fixes${search}`
}

/** IMP-5: an urgent fix, by its id: the address the emails use too. */
export function urgentFixPath(orgSlug: string, key: string, fixId: string): string {
  return `${urgentFixesPath(orgSlug, key)}/${enc(fixId)}`
}

/** Whether `value` can be an urgent fix's id (a UUID). */
export function isUrgentFixId(value: string): boolean {
  return UUID.test(value)
}

/** The organisation and project of a Specs address (`/o/<slug>/specs/<KEY>/…`), or null elsewhere. */
export function projectOfPath(pathname: string): { orgSlug: string; key: string } | null {
  const m = /^\/o\/([^/]+)\/specs\/([^/]+)(?:\/|$)/.exec(pathname)
  if (!m) return null
  const orgSlug = decodeURIComponent(m[1]!)
  const key = decodeURIComponent(m[2]!)
  return isProjectKey(key) ? { orgSlug, key } : null
}

/** The spec whose page `pathname` is, whichever of its tabs; null on any other page. */
export function specOfPath(pathname: string): { orgSlug: string; key: string; slug: string } | null {
  const at = projectOfPath(pathname)
  const slug = /^\/o\/[^/]+\/specs\/[^/]+\/s\/([^/]+)/.exec(pathname)?.[1]
  return at && slug !== undefined && isSpecSlug(decodeURIComponent(slug)) ? { ...at, slug: decodeURIComponent(slug) } : null
}

/** The project's work items: SPC-11's table (in SPC-10's list's place), board or roadmap. */
export function workItemsPath(orgSlug: string, key: string, view: 'table' | 'board' | 'roadmap' = 'table'): string {
  return `${projectPath(orgSlug, key)}/items${view === 'table' ? '' : `/${view}`}`
}

/** The person's own work whose last day is over, without what is blocked: as many as the line on the project's home says (SHL-3). */
export const lateItemsPath = (orgSlug: string, key: string): string => `${workItemsPath(orgSlug, key)}?view=mine&status=${LATE_ITEM_STATUSES.join(',')}&assignee=me&due=overdue`

/** The person's own work, for a notice about several items given to them at once. */
export const givenItemsPath = (orgSlug: string, key: string): string => `${workItemsPath(orgSlug, key)}?view=mine&assignee=me`

/** The work items of a spec that were begun, or are done, with other words of its requirements than they have now (QAL-1). */
export const rewordedItemsPath = (orgSlug: string, key: string, specId: string | null): string => `${workItemsPath(orgSlug, key)}?view=all${specId ? `&specId=${encodeURIComponent(specId)}` : ''}&reworded=true`

/** The work items that nobody has and that somebody could take now, as many as the project's home says (QAL). */
export const untakenItemsPath = (orgSlug: string, key: string): string => `${workItemsPath(orgSlug, key)}?view=all&status=${UNTAKEN_ITEM_STATUSES.join(',')}&assignee=none`

/** One **Check against code** (SAG-08) in its panel above the work items, and the proposal of it that is in view (SHL-3). */
export interface AskedCheck {
  jobId: string
  proposalId: string | null
}

/** `search` of the work items' address with the check in it. */
export function withCheck(search: string, check: AskedCheck | null): string {
  if (!check) return search
  const query = new URLSearchParams(search)
  query.set('check', check.jobId)
  if (check.proposalId) query.set('proposal', check.proposalId)
  return `?${query}`
}

export const statusProposalPath = (orgSlug: string, key: string, { jobId, proposalId }: AskedCheck): string => `${workItemsPath(orgSlug, key)}${withCheck('', { jobId, proposalId })}`

/** The check that the address of the work items asks for; null without one. */
export function checkOf(search: string): AskedCheck | null {
  const asked = new URLSearchParams(search)
  const [jobId, proposalId] = [asked.get('check'), asked.get('proposal')]
  return jobId && UUID.test(jobId) ? { jobId: jobId.toLowerCase(), proposalId: proposalId && UUID.test(proposalId) ? proposalId.toLowerCase() : null } : null
}

/** The work items of a project by epic, story and task. */
export function epicsPath(orgSlug: string, key: string): string {
  return `${projectPath(orgSlug, key)}/items/${EPICS_SEGMENT}`
}

/** The work that is already done, read from the history of the code (PAS-2). `start`: it asks at once what the reading may cost. */
export function pastWorkPath(orgSlug: string, key: string, { start = false }: { start?: boolean } = {}): string {
  return `${projectPath(orgSlug, key)}/items/${PAST_WORK_SEGMENT}${start ? '?start=1' : ''}`
}

/** QAL-2: in the address of an item or a bug, its field that is to be open: who gives work to somebody finds the choice of the person open. */
export const ITEM_FIELD_PARAM = 'field'
export const assignBugPath = (orgSlug: string, key: string, number: number): string => `${testBugPath(orgSlug, key, number)}?${ITEM_FIELD_PARAM}=assignee`
export const assignItemPath = (orgSlug: string, key: string, itemKey: string): string => `${workItemPath(orgSlug, key, itemKey)}?${ITEM_FIELD_PARAM}=assignee`

export function workItemPath(orgSlug: string, key: string, itemKey: string): string {
  return `${projectPath(orgSlug, key)}/items/${enc(itemKey)}`
}

/** One cloud run of an item, step by step (CWK-2). */
export function cloudRunPath(orgSlug: string, key: string, itemKey: string, runId: string): string {
  return `${workItemPath(orgSlug, key, itemKey)}/${ITEM_RUNS_SEGMENT}/${runId}`
}

/** One of the chats that people shared on a work item, open (LRN-4: a place that an automation read). */
export const sharedChatAnchor = (shareId: string): string => `chat-${shareId}`
export function sharedChatPath(orgSlug: string, key: string, itemKey: string, shareId: string): string {
  return `${workItemPath(orgSlug, key, itemKey)}#${sharedChatAnchor(shareId)}`
}

/** The project's test cases (TST-1), with the list's filters when given (`?status=active`, `tests/model.ts`). */
export function testsPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/tests${search}`
}

/** A test case, by its number (`TC-12` is 12): the address the API's search results and emails use too. */
export function testCasePath(orgSlug: string, key: string, number: number): string {
  return `${testsPath(orgSlug, key)}/cases/${number}`
}

/** The project's test runs (TST-3), with the list's filters when given (`?status=in_progress`, `tests/runs-model.ts`). */
export function testRunsPath(orgSlug: string, key: string, search = ''): string {
  return `${testsPath(orgSlug, key)}/runs${search}`
}

/** A test run, by its id, with the table's filters and the open execution when given (`?execution=<id>`). */
export function testRunPath(orgSlug: string, key: string, runId: string, search = ''): string {
  return `${testRunsPath(orgSlug, key)}/${enc(runId)}${search}`
}

/** The rules proposed for the project's test cases (DBR-7), of one feature document when given. */
export function testLinksPath(orgSlug: string, key: string, documentId: string | null = null): string {
  return `${testsPath(orgSlug, key)}/links${documentId ? `?feature=${enc(documentId)}` : ''}`
}

/** The test sets of features that use AI (DSI-7), and one of them with what its page shows (`?run=…`, `tests/ai/model.ts`). */
export function aiTestSetsPath(orgSlug: string, key: string): string {
  return `${testsPath(orgSlug, key)}/ai`
}
export function aiTestSetPath(orgSlug: string, key: string, setId: string, search = ''): string {
  return `${aiTestSetsPath(orgSlug, key)}/${enc(setId)}${search}`
}

/** The project's test data (OLD-8), and one set of it. */
export function testDataPath(orgSlug: string, key: string, search = ''): string {
  return `${testsPath(orgSlug, key)}/data${search}`
}
export function testDataSetPath(orgSlug: string, key: string, setId: string, search = ''): string {
  return `${testDataPath(orgSlug, key)}/${enc(setId)}${search}`
}

/** The project's bugs (TST-5), with the list's filters when given (`?status=unresolved`, `tests/bugs-model.ts`). */
export function testBugsPath(orgSlug: string, key: string, search = ''): string {
  return `${testsPath(orgSlug, key)}/bugs${search}`
}

/** A bug, by its number (`BUG-3` is 3): the address the API's work items, MCP answers and emails use too. */
export function testBugPath(orgSlug: string, key: string, number: number): string {
  return `${testBugsPath(orgSlug, key)}/${number}`
}

/** The project's feedback inbox (SAG-05), with the inbox's filters when given (`?status=new`, `feedback/model.ts`). */
export function feedbackPath(orgSlug: string, key: string, search = ''): string {
  return `${projectPath(orgSlug, key)}/feedback${search}`
}

/** A feedback item (`FB-12`); `search` says which list it is gone through in (EAS-3, `feedback/walk.tsx`), without it all that are new. */
export function feedbackItemPath(orgSlug: string, key: string, itemKey: string, search = ''): string {
  return `${feedbackPath(orgSlug, key)}/${enc(itemKey)}${search}`
}

/** Connect (BTN-3): where feedback comes from; `search` says which sender is shown and what is open (`feedback/connect/model.ts`). */
export function feedbackConnectPath(orgSlug: string, key: string, search = ''): string {
  return `${feedbackPath(orgSlug, key)}/connect${search}`
}

/** The project's feedback themes. */
export function themesPath(orgSlug: string, key: string): string {
  return `${feedbackPath(orgSlug, key)}/themes`
}

/** A feedback theme (`THM-3`). */
export function themePath(orgSlug: string, key: string, themeKey: string): string {
  return `${themesPath(orgSlug, key)}/${enc(themeKey)}`
}

/** SCP-8: business cases side by side; `themes` are the chosen themes' numbers (none: the page picks the first ones). */
export function compareCasesPath(orgSlug: string, key: string, themes: readonly number[] = []): string {
  return `${themesPath(orgSlug, key)}/compare${themes.length > 0 ? `?themes=${themes.join(',')}` : ''}`
}

/** The public feedback form of a project (outside the area: WEB-01's `/f/:orgId/:token`, shown signed out). */
export function publicFormPath(orgId: string, token: string): string {
  return `/f/${enc(orgId)}/${enc(token)}`
}

/** WEB-07's organisation pages the area links to. */
/** `documentId`: the page that was open, which somebody new sees first (QAL-1). */
export function orgMembersInvitePath(orgSlug: string, documentId?: string): string {
  return `/o/${enc(orgSlug)}/settings/members${documentId ? `?show=${enc(documentId)}` : ''}#invite`
}

export function orgGitSettingsPath(orgSlug: string): string {
  return `/o/${enc(orgSlug)}/settings/git`
}

/** TRC-6: the text of a knowledge file from the page a person is on: in its project, or outside one; null outside an organisation. */
export function knowledgeFileHref(pathname: string, fileId: string, place: KnowledgePlace = {}): string | null {
  const org = /^\/o\/([^/]+)\//.exec(pathname)
  return org ? knowledgeFilePath(decodeURIComponent(org[1]!), projectOfPath(pathname)?.key ?? null, fileId, place) : null
}

/** An entry of the company map, `number/turnover`, on the page of the map (USE-5). The map has the same address in its own folder, whose texts are not loaded here. */
export const mapEntryPath = (orgSlug: string, entry: string): string => `/o/${encodeURIComponent(orgSlug)}/map/entries?${String(new URLSearchParams({ entry }))}`
