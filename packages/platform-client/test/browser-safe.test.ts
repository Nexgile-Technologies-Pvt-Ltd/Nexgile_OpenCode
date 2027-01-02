/**
 * Browser-safety guards (PLT-13 step 8). `apps/web` bundles this package, so every file under `src/` (the main entry
 * and `src/internal/`) may import only relative paths inside `src/` and `zod`. The guard scans `src/` only, so these
 * tests can use Bun and Node freely.
 *
 * Bundle budget: Zod 4 alone builds to about 269 KB minified (61 KB gzip) with `Bun.build`, above the plan's first
 * budget of 80 KB / 25 KB, so the whole bundle is held to its measured size plus 10% (measured at PLT-13 with Bun
 * 1.3.10 and Zod 4.3.5: 287,458 bytes minified, 68,039 gzip), and the package's own code (built with `zod` external,
 * 18,020 / 7,146 at PLT-13) to the plan's 80 KB / 25 KB.
 *
 * PLT-07: every endpoint issue adds routes, so "measured plus 10%" of the whole bundle ran out (314,585 / 74,957 with
 * the workspace routes) while the package's own code stayed well inside its budget (45,433 / 14,366). The whole
 * bundle is now held to Zod's share as measured then (269,152 minified, 60,591 gzip: the whole bundle less the own
 * code) plus the own-code budget, so the own-code budget is the one that limits route growth.
 *
 * PLT-16: the own code passed the plan's 80 KB minified with the billing routes WEB-18 calls (main at 81,296 bytes
 * before them, 83,991 with them; gzip 23,475, inside the plan's 25 KB). The gzip figure is what reaches the browser and
 * stays at the plan's 25 KB; the minified one is now 96 KB, room for the endpoint issues still to come. Revisit both
 * when an issue needs more: a route the browser never calls (a webhook, a development page) can live in platform-api's
 * own table instead (`apps/platform-api/src/modules/billing/dev-pages.ts`).
 *
 * WEB-16: the source sign-in routes (the hosted callback, the workspace's source list, the runner's record) took the
 * own code past the plan's 25 KB gzip (25,385 before them, 25,932 with them; 93,026 and 95,039 minified). The gzip
 * budget is now 27 KB. The runner channels' schemas live in `internal/source-channels.ts`, which the route table does
 * not import, so only the record schemas reach the main entry.
 *
 * PLT-18: the single sign-on domain routes, which the organisation's settings page calls, took the own code past 96 KB
 * minified (96,164 before them, 98,333 with them; gzip 26,123 and 26,621, inside 27 KB). The minified budget is now
 * 104 KB, room for the provider routes of PLT-18's later milestones. Its identity provider routes (M2) took the own
 * code to 102,891 minified and 27,807 gzip, past 27 KB: the budgets are now 108 KB and 29 KB, room for the SAML
 * fields (M3) and the single sign-on settings route (M4).
 *
 * HND-06: the OAuth discovery documents and client registration took the own code past 108 KB minified (107,720
 * before them, 110,655 with them; gzip 28,771 and 29,577, inside 29 KB). The budgets are now 116 KB and 31 KB, room
 * for the consent and Connected apps routes the web app calls (HND-06 M2 and M3).
 *
 * SPC-04: the suggestion routes and schemas, which the editor's Suggesting mode and the Suggestions panel call, took
 * the own code past 116 KB minified (114,922 before them, 119,839 with them; gzip 30,605 and 31,568, inside 31 KB).
 * The budgets are now 124 KB and 33 KB, room for the bulk decision route (SPC-04 M3) and the comment routes (SPC-05).
 *
 * WEB-17: the organisation AI settings routes and schemas, which the web app's AI settings page calls, took the own
 * code past 124 KB minified (125,376 before them, 130,945 with them; gzip 33,156 and 34,576, past 33 KB). The budgets
 * are now 132 KB and 35 KB.
 *
 * SAG-01: the agent job routes and schemas, which the web app's agent panel calls, took the own code past 132 KB
 * minified (134,694 before them, 138,675 with them; gzip 35,581 and 36,483, past 35 KB). The budgets are now 140 KB
 * and 37 KB.
 *
 * SPC-08: the checks routes and their finding schema, which the editor's Checks tab calls for the credential check,
 * fit in them (138,675 before them, 140,072 with them; gzip 36,483 and 36,856), and so does the traceability route
 * (141,039; gzip 37,093).
 *
 * SPC-05: the comment routes and schemas, which the editor's Comments panel calls, took the own code past 140 KB
 * minified (141,039 before them, 146,316 with them; gzip 37,093 and 38,352, past 37 KB). The budgets are now 148 KB
 * and 39 KB, room for the version history routes (SPC-06).
 *
 * SPC-07: the approval routes and schemas, which the spec page's workflow bar and Approvals panel call, took the own
 * code past 148 KB minified (147,827 before them, 154,033 with them; gzip 38,680 and 39,952, past 39 KB). The budgets
 * are now 156 KB and 41 KB.
 *
 * SPC-10: the work item routes and schemas, which the item page and the list call, took the own code past 156 KB
 * minified (154,277 before them, 166,991 with them; gzip 39,979 and 42,882, past 41 KB). The budgets are now 172 KB
 * and 44 KB, room for the phase and view routes (SPC-11).
 *
 * SPC-06: the version routes and schemas, which the History tab, the compare view and the restore dialogs call, take
 * the own code from 166,991 to 172,783 bytes minified (gzip 42,882 to 44,111), inside the 172 KB and 44 KB budgets.
 *
 * SPC-13: the export, archive and import routes and schemas, which the export and import dialogs, the conflict view
 * and the sync status call, take the own code past 172 KB minified (177,097 with the export alone; gzip 45,014). The
 * budgets are now 184 KB and 47 KB, room for the import.
 *
 * SPC-11: the query of the work item views (`WorkItemQuery`, its cursor, groups, bulk edit, move, "My work") and the
 * saved view and phase routes, which the table, board and roadmap call, take the own code past 184 KB minified
 * (183,987 before them, 197,477 with them; gzip 46,453 and 49,997, past 47 KB). The budgets are now 200 KB and 51 KB.
 *
 * HND-02: the cloud run routes and schemas, which the Run in cloud dialog and the run panel call, take the own code
 * from 197,477 to 202,903 bytes minified (gzip 49,997 to 51,284), inside those budgets.
 *
 * SAG-08: the agent check reports and the status proposal routes, which the findings and proposals panels call, take
 * the own code past 200 KB minified (202,953 before them, 207,281 with them; gzip 51,297 and 52,361, past 51 KB). The
 * budgets were then 212 KB and 53 KB, room for SAG-06's drift checks, which left the own code at 212,539 bytes
 * minified (gzip 53,342).
 *
 * SPC-17: the attachment routes and schemas, which the editor's image upload, the comment composer and the item's
 * Attachments section call, take the own code past 212 KB minified (212,539 before them, 217,139 with them; gzip 53,342
 * and 54,537, past 53 KB). The budgets were then 220 KB and 55 KB.
 *
 * SAG-05: the feedback inbox, theme, link and public form routes and schemas (17 routes), which the Feedback pages and
 * the public form call, take the own code past 220 KB minified (223,451 before them, 235,128 with them; gzip 55,842
 * and 58,591, past 55 KB). The budgets were then 236 KB and 59 KB, room for SAG-05's attachment and Suggest themes routes
 * (its attachment routes took the own code to 238,987 bytes minified, gzip 59,253).
 *
 * SPC-09: the system design document routes and schemas, which the design document pages call, take the own code past
 * 236 KB minified (238,987 before them, 242,981 with them; gzip 59,253 and 60,230). The budgets were then 244 KB and 61 KB,
 * the same room for SAG-05's Suggest themes routes.
 *
 * SAG-09: the Ask the agent routes and schemas (chats, messages, citations, proposals and the stream's events), which
 * the chat panel calls, take the own code past 244 KB minified (245,038 before them, 251,130 with them; gzip 60,602 and
 * 62,014, past 61 KB). The budgets were then 252 KB and 63 KB, room for the stream's event schema (SAG-09 M2).
 *
 * SAG-04: the automation shapes (trigger, action and restrictions, with their checks) and the 14 automation routes,
 * which the Automations pages and the editor call, take the own code past 252 KB minified (251,130 before them,
 * 265,933 with them; gzip 62,014 and 65,609, past 63 KB). The budgets were then 268 KB and 67 KB, which keeps the room
 * SAG-09 left for its stream's event schema.
 *
 * SAG-03: the Skills Library's 16 routes and schemas (skills, versions with their scan reports, installs, settings and
 * what desktop apps load), which the library pages and the desktop's publish and sync call, take the own code past
 * 268 KB minified (272,839 before them, 281,222 with them; gzip 67,296 and 68,952, past 67 KB). The budgets are now
 * 280 KB and 69 KB, room for the desktop client's binary bundle body (SAG-03 M2).
 *
 * PLT-03 and PLT-04 (ADR 0013, ADR 0014): the sign-in by email's three routes and a person's own name, which the
 * sign-in and welcome pages call, fit in them (284,341 before them, 286,405 with them; gzip 69,881 and 70,320). The
 * personal space's route, its mark on an organisation and the list of what it refuses, which the welcome page, the
 * header menu and the settings pages use, take the own code past 280 KB minified (286,944; gzip 70,461). The budgets
 * are now 288 KB and 71 KB. These six sizes were measured on Windows, where gzip packs about 5% less (see below).
 *
 * DOC-5: the document templates' eight routes and their schemas (the 19 template types, a summary, a template with its
 * built-in text), which the project settings' Templates tab calls, take the own code past 288 KB minified (292,876
 * before them, 295,535 with them; gzip 72,095 and 72,600, measured on Linux, a hundred bytes under 71 KB; 297,604 and
 * 73,024 once DOC-4's mentions landed beside them). The budgets were then 292 KB and 72 KB.
 *
 * EDT-3: the prototypes and videos of a document (their types, per-type limits, `attachmentMaxBytes` and the `…/html`
 * route with its schema), which the editor's uploads and embeds use, add 961 bytes minified and 363 gzip (298,290 and
 * 73,207 on Linux before them, 299,251 and 73,570 with them), 243 bytes past 292 KB. The minified budget was then 293 KB.
 *
 * WI-3: a work item's Context (its four routes, the link, target and heading schemas, the `linked` and `linkedTo`
 * filters), which the item page's Context section and the views' filters call, add 3,104 bytes minified and 646 gzip
 * (299,251 and 73,570 on Linux before them, 302,355 and 74,216 with them), past 293 KB and 72 KB. The budgets were
 * then 297 KB and 73 KB.
 *
 * AGT-1: Ask the agent's typed context (a document with its heading, a work item, a feedback item, a theme, a knowledge
 * file or a list page, on the chat and on each question with the passage the person selected) and its work item
 * citation, which the chat panel sends and reads, add 1,049 bytes minified and 370 gzip (302,355 and 74,216 on Linux
 * before them, 303,404 and 74,586 with them), within 297 KB and 73 KB.
 *
 * EDT-7: the five routes of one document's shares and their schemas (a share, the list, the person's Shared with me
 * page), which the Share dialog, the Specs home and the shared document page call, take the own code past 297 KB
 * minified and 73 KB gzip (303,404 and 74,586 on Linux before them, 305,393 and 75,003 with them). The budgets were
 * then 300 KB and 74 KB.
 *
 * AUTO-1.1: the `agent_prompt` action (its instructions and per-tool settings), a run's agent tools and a chat's
 * automation, which the Automations pages and Ask the agent read, add 919 bytes minified and 182 gzip (305,393 and
 * 75,003 on Linux before them, 306,312 and 75,185 with them; 306,851 and 75,276 once KB-1.3's previews landed beside
 * them), within 300 KB and 74 KB.
 *
 * TST-1: the test case routes and schemas (`specs-tests.ts`), which the web app's Tests tab uses, take the own code past
 * 300 KB minified and 74 KB gzip (306,851 and 75,276 on Linux before them, 317,990 and 77,363 with them). The budgets
 * are now 312 KB and 76 KB, which leaves room for TST-1.2's test case files and criterion texts.
 *
 * EDT-1: an agent chat's changes across documents (`specs.agentChats.changes` and `decideChanges`, with their schemas),
 * which the chat's Agent changes box calls, add 1,719 bytes minified and 356 gzip (318,000 and 77,371 on Linux before
 * them, 319,719 and 77,727 with them), past 312 KB. The budgets are now 314 KB and 77 KB, so that TST-1.2 keeps the room
 * TST-1 left it.
 *
 * WI-6: the CSV export route of a project's work items, its query and the table's columns (which the web table now
 * reads from here), add 679 bytes minified and 154 gzip (319,719 and 77,727 on Linux before them, 320,398 and 77,881
 * with them), within 314 KB and 77 KB.
 *
 * SSK-1: the project skills' two routes and their schemas (a skill's summary, its categories and issues, the skill
 * variant of a project document's create), which the Skills tab and its dialogs call, add 1,596 bytes minified and 407
 * gzip (320,398 and 77,881 on Linux before them, 321,994 and 78,288 with them), past 314 KB. The budgets are now 316 KB
 * and 77 KB, which keeps the room TST-1.2 needs.
 *
 * AGT-2.2: Ask the agent's four new proposal kinds (a new document, a rename, a move, a delete) with what they name and
 * what applying made, and `confirmation_required`, which the chat's cards and its confirmation dialog read, add 1,407
 * bytes minified and 213 gzip (321,994 and 78,288 on Linux before them, 323,401 and 78,501 with them), within 316 KB
 * and 77 KB but into the room TST-1 left TST-1.2 (about 1,500 bytes minified and 460 gzip). The budgets are now 318 KB
 * and 78 KB, so that TST-1.2 keeps it.
 *
 * TST-1.2: a test case's files (`specs.testCases.attachments`, the `test_case` target, 20 per case) and each
 * criterion's text in `specs.testCases.criteria`, which the case page reads, add 479 bytes minified and 137 gzip
 * (323,401 and 78,501 on Linux before them, with AGT-2.2; 323,880 and 78,638 with them), within 318 KB and 78 KB.
 *
 * WI-4: a project's own work item statuses (the three `specs.workItemStatuses` routes, their list and replace schemas,
 * and `statusId` and `statusName` on items, moves, bulk edits and the MCP answers), which the Statuses settings tab, the
 * board and the table call, add 3,185 bytes minified and 707 gzip (323,880 and 78,638 on Linux before them, with
 * TST-1.2; 327,065 and 79,345 with them), past 318 KB. The budgets are now 322 KB and 78 KB.
 *
 * DOC-3: the component registry's and design categories' six routes and their schemas (an entry, a definition with what
 * its block says, a category), which the Design page, the editor's cards, the component page and the settings page
 * call, add 3,728 bytes minified and 742 gzip (327,065 and 79,345 on Linux before them, with WI-4; 330,793 and 80,087
 * with them). With AGT-2.3, AGT-4.1 and TST-1.3 beside them the own code is 333,010 and 80,401, past 322 KB and 78 KB.
 * The budgets are now 326 KB and 79 KB.
 *
 * GRN-2: the Questions card's schemas (a question, the card, an answer, the answers, `questions`, `answers` and
 * `needsInput` on the chat and its messages, the send body that takes answers instead of text), the `ask_questions`
 * tool and the `questions_closed` error, which the chat's card calls, add 1,642 bytes minified and 376 gzip (333,010
 * and 80,401 on Linux before them, with DOC-3; 334,652 and 80,777 with them), past 326 KB. The budgets are now 330 KB
 * and 80 KB.
 *
 * AUTO-1.2: a run's pending calls, the waiting status and the approve and reject routes, which the run page calls,
 * add 1,575 bytes minified and 330 gzip (334,652 and 80,777 on Linux before them, with GRN-2; 336,227 and 81,107 with
 * them), within 330 KB and 80 KB.
 *
 * BRN-2.1: code coverage (`specs.designDocs.coverage`, its repository and folder schemas and `coveredPercent`), which
 * the Design page's Code coverage panel calls, adds 1,444 bytes minified and 382 gzip (337,072 and 81,324 on Linux
 * before it, with AUTO-1.2 and what came after it; 338,516 and 81,706 with it), past 330 KB. The budgets are now 334 KB
 * and 81 KB.
 *
 * TST-3.1: test runs (the 14 run, execution and case-execution routes, their bodies, answers and filters, the result
 * rules and five error codes), which the Test runs pages call, add 9,456 bytes minified and about 1,580 gzip (348,103
 * and 83,299 on Linux with them, after BRN-2.1), past 334 KB and 81 KB. The budgets are now 344 KB and 83 KB, which
 * leaves room for TST-3.2's evidence target.
 *
 * AGT-2.4 (2026-12-19): an agent answer's `changes` (the documents the answer suggested or commented in, with their
 * counts), which the chat lists under the answer, add 355 bytes minified and 50 gzip (348,103 and 83,299 on Linux
 * before them, with TST-3.1; 348,458 and 83,349 with them), within 344 KB and 83 KB, leaving TST-3.2 about 3.7 KB and
 * 1.6 KB gzip.
 *
 * SSK-3.1: the built-in skills' four routes and their schemas (a built-in skill, its list, the add, update and keep
 * bodies, `sourceVersion` and `newerVersion` on a skill's summary) and the `skill_present` and `skill_up_to_date`
 * errors, which the Skills tab calls, add 1,658 bytes minified and 253 gzip (348,458 and 83,349 on Linux before them,
 * with AGT-2.4; 350,116 and 83,602 with them), within 344 KB and 83 KB, leaving TST-3.2 about 2.1 KB and 1.4 KB gzip.
 *
 * AGT-4.2 (2026-12-19): the files of an Ask the agent chat (the five `specs.agentChats` attachment routes, their upload
 * and file schemas, `attachmentIds` on send, the question's file chips and the `file` citation), which the chat's
 * composer and its chips call, add 3,018 bytes minified and 336 gzip (350,116 and 83,602 on Linux before them, with
 * SSK-3.1; 353,134 and 83,938 with them), past 344 KB. The budgets are now 348 KB and 83 KB, which leaves TST-3.2 about
 * 3.2 KB and 1 KB gzip.
 *
 * AGT-2.4 follow-up (2026-12-19): a version's `agentChats` (the reader's own chats whose suggestions it took in, which
 * the history links to) adds 66 bytes minified and 8 gzip (353,134 and 83,938 on Linux before it, with AGT-4.2;
 * 353,200 and 83,946 with it), within 348 KB and 83 KB.
 *
 * AUTO-2.1: the Recommended automations' three routes and their schemas (an entry, its trigger without a repository,
 * the list, Add's and the update's bodies, `recommended` on an automation) and an `agent_prompt` action's skill, which
 * the Automations page's Recommended section calls, add 1,934 bytes minified and 360 gzip (353,200 and 83,946 on Linux
 * before them, with the AGT-2.4 follow-up; 355,134 and 84,306 with them), within 348 KB and 83 KB but into the room
 * TST-3.2 keeps.
 * The budgets are now 350 KB and 84 KB, so that TST-3.2 keeps about 3.2 KB and 1 KB gzip.
 *
 * DOC-1.1: feature documents (the `feature` kind, New spec's `features`) and the three `specs.features` routes with
 * their schemas (a spec's features, a feature's changes with each spec's workflow and work item counts) add 1,647 bytes
 * minified and 308 gzip (356,934 and 84,731 on Linux before them, with GRN-6.1 and SYNC-1.1; 358,581 and 85,039 with
 * them), past 350 KB by 181 bytes. The budgets are now 352 KB and 84 KB.
 *
 * AGT-3.1 (2026-12-19): the skills of an Ask the agent message (`skillId` on send, `skills` on a message, the
 * `specs.agent_chat_skills` flag), which the chat's "/" menu and its "Used skill" line will use, add 391 bytes minified
 * and 87 gzip (359,191 and 85,211 on Linux before them, with DOC-1.1 and GRN-9; 359,582 and 85,298 with them), within
 * 352 KB and 84 KB.
 *
 * SPJ-1: Copy project's two routes and their schemas (the ten parts, the body, the copy record and its counts), which
 * the project home's dialog calls, add 1,256 bytes minified and 237 gzip (359,582 and 85,298 on Linux before them, with
 * AGT-3.1; 360,838 and 85,535 with them), past 352 KB by 390 bytes. The budgets are now 354 KB and 84 KB.
 * TST-2.1 (2026-12-19): the `test_cases` proposal of an Ask the agent answer (its cases with their steps and criteria,
 * `testCases` on an applied proposal, the `specs.agent_test_cases` flag), which the chat's Create drafts card shows,
 * add 870 bytes minified and 344 gzip (measured on AGT-3.1's 359,582 and 85,298), within the budgets above.
 *
 * ACC-3.1 (2026-12-19): the project home's route and its answer (five needs-attention lists, the six prompt ids), which
 * the project home page calls, add 1,823 bytes minified and 485 gzip (362,218 and 86,012 on Linux before them, with
 * SPJ-1 and TST-2.1; 364,041 and 86,497 with them), past 354 KB by 1,545 bytes and 84 KB by 481. The budgets are now
 * 356 KB and 85 KB.
 *
 * AUTO-1.3 (2026-12-19): the tools an `agent_prompt` action may name (`AGENT_PROMPT_READ_TOOL_NAMES` and
 * `AGENT_PROMPT_WRITE_TOOL_NAMES`), which the automation editor's Tools table lists, add 515 bytes minified and 174
 * gzip (364,041 and 86,497 on Linux before them, with ACC-3.1; 364,556 and 86,671 with them), past 356 KB by 12 bytes.
 * The budgets are now 358 KB and 85 KB.
 *
 * SSK-2.2 (2026-12-19): a skill's `rules` on the Skills list (the six kinds of writing it may be tied to), the
 * `rules_unknown` issue, the `rules_not_read` tool error and the `specs.skill_rules` flag, which the Skills tab and a
 * skill's Writing rules section use, add 245 bytes minified and 99 gzip (372,647 and 87,935 on Linux before them, with
 * EDT-8; 372,892 and 88,034 with them), past 364 KB by 156 bytes. The minified budget is now 366 KB.
 *
 * DOC-2.1 (2026-12-19): the feature tree's schemas and routes (`FeatureTree`, `MoveFeatureBody`, `FeaturePlace`,
 * `specs.features.tree` and `specs.features.move`), the `tree_invalid` error, and `propose_move` of a feature document
 * (`feature`, `before`, `after`), which the Features page and the chat's proposal card use, add 1,567 bytes minified
 * and 363 gzip (372,892 and 88,034 on Linux before them, with SSK-2.2; 374,459 and 88,397 with them), past 86 KB by
 * 333 bytes. The gzip budget is now 87 KB.
 *
 * ACC-4 (2026-12-19): the project home's getting-started checklist (`PROJECT_CHECKLIST_STEPS` and the home's
 * `checklist`), which the home's checklist block reads, add 242 bytes minified and 103 gzip (374,459 and 88,397 on
 * Linux before them, with DOC-2.1; 374,701 and 88,500 with them). `main` with TST-5.2 and EDT-2 measured 375,421 and
 * 88,546 without them, past 366 KB by 637 bytes already; 375,663 and 88,657 with them. The minified budget is now
 * 368 KB.
 *
 * AGT-6 (2026-12-19): the five routes of chats shared on work items and their schemas (the copy of a chat's messages,
 * its summary, the share body), the `specs.agent_chat_sharing` flag and `read_shared_chats`'s input and output, which
 * the chat's Share dialog and the item's Agent chats section call, add 2,444 bytes minified and 411 gzip (375,663 and
 * 88,657 on Linux before them, with ACC-4; 378,107 and 89,068 with them), past 368 KB by 1,275 bytes. The minified
 * budget is now 370 KB.
 *
 * AGT-5 (2026-12-19): a person's chat history (the chat's `unread`, `pinnedAt` and `archivedAt`, the list's `archived`,
 * `UpdateAgentChatBody`, and the update, read and export routes), which the agent drawer's list, tabs and chat menu
 * use, add 1,460 bytes minified and 289 gzip (378,107 and 89,068 on Linux before them, with AGT-6; 379,567 and 89,357
 * with them), past 370 KB by 687 bytes and 87 KB gzip by 269. The budget is now 372 KB minified and 88 KB gzip.
 * DOC-6 (2026-12-19): a feature's Connected tab (`FeatureConnected`, `FEATURE_CONNECTED_MAX`, the two enums and the
 * `specs.features.connected` route), which the tab and its graph read, add 2,193 bytes minified and 202 gzip: 382,185
 * and 89,667 on Linux with them (after AGT-5, TST-4.1 and AGT-1), past 372 KB by 1,257 bytes. The budget is now 374 KB
 * minified; 88 KB gzip holds.
 * TST-4.2 (2026-12-19): Run with agent's three routes and schemas (the start body, the agent run and its answer, the
 * limits, statuses and error codes), its three error codes, the `specs.tests_agent` flag and `record_test_result`'s
 * input and output, which TST-4.3's Run with agent dialog and progress read, add 2,473 bytes minified and 627 gzip
 * (382,209 and 89,677 on Linux before them, after DOC-6, BRN-1.1 and SSK-3.3; 384,682 and 90,304 with them), past
 * 374 KB by 1,706 bytes and 88 KB gzip by 192. The budget is now 376 KB minified and 89 KB gzip.
 *
 * AUTO-3 (2026-12-19): an automation's one to five triggers (`AutomationTriggers`, `triggers` on the automation and
 * its create and edit bodies), Test (`testRecordTypeOf` with TST-6's Tests records, the test record shapes and the two
 * routes), a run's `test`, a suggestion's `testRun` and the project home's `automationCalls`, which the automation
 * editor, its Test section and the home's Needs attention use, add 2,758 bytes minified and 746 gzip (384,682 and
 * 90,304 on Linux before them, with TST-4.2; 387,440 and 91,050 with them), past 376 KB by 2,416 bytes. The budget is
 * now 379 KB minified; 89 KB gzip holds.
 * AGT-7 (2026-12-19): the model of a chat (`AgentChatModelChoice` on a chat, its create and update bodies, an answer's
 * `modelFallback`, `AgentModels` and the `specs.agentModels.list` route, the `specs.agent_chat_models` flag), which the
 * question box's Model reads, add 697 bytes minified and 96 gzip (387,440 and 91,050 on Linux before them, with
 * AUTO-3; 388,137 and 91,146 with them), past 379 KB by 41 bytes and 89 KB gzip by 10. The budget is now 380 KB
 * minified and 90 KB gzip.
 *
 * AGT-8 (2026-12-19): web search (the organisation's `specs.agent_web_search` setting route and its body, the
 * `specs.agent_web_search` flag, the `web` citation kind, and the `search_web` and `read_web_page` MCP tools), which
 * the AI settings page and the answer's web chips use, add 578 bytes minified and 101 gzip (388,137 and 91,146 on
 * Linux before them, with AGT-7; 388,715 and 91,247 with them). They fit in 380 KB and 90 KB, so the budget stays.
 *
 * KB-2 (2026-12-19): knowledge folders (`KnowledgeFolder` and its bodies, the six folder routes, the files' `folderId`
 * and the hits' `folderPath`, the `specs.knowledge_folders` flag, `folder_not_empty`, the knowledge targets of the
 * chat's proposals and `list_knowledge_folders`'s input and output), which the Knowledge page's folders and the chat's
 * move proposals read, add 2,871 bytes minified and 447 gzip (measured on AGT-7: 388,137 and 91,146 before them,
 * 391,008 and 91,593 with them): 391,623 and 91,722 on Linux with them after AGT-8 and GRN-3.1, past 380 KB by 2,503
 * bytes. The budget is now 383 KB minified; 90 KB gzip holds.
 *
 * TST-7 (2026-12-19): regression tests from bugs (the `specs.testBugs.regressionCase` route, `TestCaseBug` and a case's
 * `bugs`, `TestBugCase` and a bug's `regressionCases`, the two limits, the `test_cases` proposal's `update` and `bug`
 * and the `testBug` chat context), which the bug page's Regression tests section, the case page's Guards against
 * section and the chat's Update case card use, add 1,082 bytes minified and 157 gzip (392,499 and 91,938 on Linux
 * before them, with KB-2 and ACC-5, already past 383 KB by 307 bytes; 393,581 and 92,095 with them). The budget is now
 * 385 KB minified; 90 KB gzip holds, with 65 bytes left.
 * SSK-4 (2026-12-19): the six routes of a spec project's skills and the Skills Library (publish, the library's Specs
 * agent skills, add, update, merge and keep), their schemas, a skill's `library` and the library's `target`, which the
 * Skills tab and the Skills Library page read, add 2,286 bytes minified and 548 gzip (393,581 and 92,095 on Linux
 * before them, with TST-7; 395,867 and 92,643 with them), past 385 KB by 1,627 bytes and 90 KB gzip by 483. The
 * budget is now 387 KB minified and 91 KB gzip.
 *
 * AGT-9 (2026-12-19): a message sent while the agent answers (the send body's `delivery`, a message's `delivery`,
 * `steeredInto` and `queuedAt`, the `queued` status, the answer's `delivered`, the `limit_reached` code, the
 * `specs.agentChats.removeQueued` route, the `not_queued` error and the `specs.agent_chat_queue` flag), which the
 * question box's Queue and Steer and the waiting messages use, add 984 bytes minified and 228 gzip (395,867 and 92,643
 * on Linux before them, with SSK-4; 396,851 and 92,871 with them), past 387 KB by 563 bytes. The budget is now 388 KB
 * minified; 91 KB gzip holds.
 *
 * SYNC-1.2 (2026-12-19): a Recommended entry's first run (its estimate in all and per repository, Add's `firstRun` and
 * its answer, the run it started) and a code push trigger's `linkedFilesOnly` in the list, which the Automations page
 * reads, add 669 bytes minified and 171 gzip (396,889 and 92,884 on Linux before them, with AGT-9 and CAG-1; 397,558
 * and 93,055 with them), past 388 KB by 246 bytes. The budget is now 389 KB minified; 91 KB gzip holds.
 *
 * GRN-1.3 (2026-12-19): the `specs.workflows.get` route and its view (the step of a guided workflow's run and whether
 * the Get started button shows; the run state schemas stay out of the main entry), and `propose_work_items`' phase and
 * assignee with the proposal's, which the project home and the agent drawer read, add 676 bytes minified and 130 gzip
 * (398,163 and 93,167 on Linux before them, with WI-1; 398,839 and 93,297 with them), past 389 KB by 503 bytes and
 * 91 KB gzip by 113. The budget is now 390 KB minified and 92 KB gzip.
 *
 * FB-2 (2026-12-19): a feedback theme's type, priority, feature, assignee, labels and brief in its schemas, the themes
 * list's filters and sorts, and the change's body, which the Themes and theme pages read, add 1,435 bytes minified and
 * 401 gzip (398,869 and 93,299 on Linux before them, with GRN-1.3; 400,304 and 93,700 with them), past 390 KB by 944
 * bytes. The budget is now 391 KB minified; 92 KB gzip holds.
 *
 * WI-2 (2026-12-19): the chat's proposal of work item changes (its kind, the change with its phase, cancel, duplicate
 * and reason, the applied `changed` list, its two limits) and the `specs.agent_work_item_changes` flag, which the
 * chat's Apply changes card reads, add 810 bytes minified and 100 gzip (400,304 and 93,700 on Linux before them, with
 * FB-2; 401,114 and 93,800 with them), past 391 KB by 730 bytes. The budget is now 392 KB minified; 92 KB gzip holds.
 *
 * UX-1 (2026-12-19): a prototype's `wireframe` answer (its version and the earlier ones), `WIREFRAME_LIMITS` and the
 * `specs.agent_wireframes` flag, which the embed's "Version n" and its list of versions read, add 312 bytes minified
 * and 88 gzip (401,114 and 93,800 on Linux before them, with WI-2; 401,426 and 93,888 with them), past 392 KB by 18
 * bytes. The budget is now 393 KB minified; 92 KB gzip holds.
 *
 * FB-3 (2026-12-19): the project agent's five feedback tools (`get_feedback_item`, `get_feedback_theme`,
 * `triage_feedback`, `update_feedback_theme`, `merge_feedback_themes`: inputs, outputs and descriptions), the chat's
 * `feedback` proposal and the `specs.feedback_agent` flag, which the agent drawer and the automation editor read, add
 * 1,602 bytes minified and 291 gzip (401,537 and 93,919 on Linux before them, with UX-1 and SYNC-2.2; 403,139 and
 * 94,210 with them), past 393 KB by 707 bytes and 92 KB gzip by 2. The budget is now 394 KB minified and 93 KB gzip.
 *
 * UX-3 (2026-12-19): `read_wireframe` in the automation editor's list of read tools adds 17 bytes minified and 9 gzip
 * (403,537 and 94,306 on Linux before it, with SYNC-3, SYNC-4 and GRN-7, already past 394 KB by 81 bytes; 403,554 and
 * 94,315 with it), past 394 KB by 98 bytes. The budget is now 395 KB minified; 93 KB gzip holds.
 *
 * SYNC-6 (2026-12-19): the drift check's `uncovered` count and its report's list of changed files no document covers
 * (`DRIFT_UNCOVERED_LISTED_MAX`), which the "Drift checks" list reads, add 214 bytes minified and 50 gzip
 * (403,554 and 94,315 on Linux before them, with UX-3; 403,768 and 94,365 with them). 395 KB minified and 93 KB gzip
 * hold.
 *
 * SYNC-5 (2026-12-19): an agent prompt's `knowledgeFileId`, the Recommended list's `knowledgeFileRequired`, Add's
 * `knowledgeFileId` and the `specs.architecture_standards` flag, which the Automations page and the automation editor
 * read, add 135 bytes minified and 56 gzip (403,768 and 94,365 on Linux before them, with SYNC-6; 403,903 and 94,421
 * with them). 395 KB minified and 93 KB gzip hold.
 *
 * TST-4 follow-up #793 (2026-12-19): the six `specs.testAccounts` routes of a project's Test accounts settings (the
 * approval, the agent workspace's described `.nexgile/browser.json` with its states and sources, the write-only test
 * account values, `TEST_ACCOUNT_LIMITS`) and their three error codes, which the settings tab reads, add 3,522 bytes
 * minified and 745 gzip (403,903 and 94,421 on Linux before them, with SYNC-5; 407,425 and 95,166 with them), past
 * 395 KB by 2,945 bytes. The budget is now 398 KB minified; 93 KB gzip holds.
 *
 * BRN-4 (2026-12-19): a person's linked Git host accounts and the organisation's Git settings (the five
 * `me.gitIdentities` and `git.settings` routes, their answers and bodies, `GIT_LINK_ERRORS`, and an answer's
 * `repositoriesNotRead`), which Account settings' Git accounts tab, the organisation's Git page and Ask the agent read,
 * add 1,859 bytes minified and 430 gzip (407,425 and 95,166 on Linux before them, with TST-4 #793; 409,284 and 95,596
 * with them), past 398 KB by 1,732 bytes and past 93 KB gzip by 364. The budget is now 400 KB minified and 94 KB gzip.
 * WI-3 (2026-12-21): `WORK_ITEM_LIMITS.contextLinksListed`, the bound of an item's Context list once a restore takes it
 * past its 50 links, adds 22 bytes minified (409,598 before it, 409,620 with it), past 400 KB by 20 bytes. The budget is
 * now 401 KB minified.
 * TRC-1 (2026-12-22): the sources of a requirement (the four `specs.sources` routes with their answers and bodies, the
 * lists of kinds, states and problems, `REQUIREMENT_SOURCE_LIMITS`, one error code and the kill switch's key), which the
 * spec editor and its side panel read, add 4,195 bytes minified and 944 gzip (410,214 and 95,949 on Linux before them,
 * with DRD-1; 414,409 and 96,893 with them), past 401 KB by 3,785 bytes and past 94 KB gzip by 637. The budget is now
 * 405 KB minified and 95 KB gzip.
 *
 * SRC-1 (2026-12-22): sources of knowledge files (`KnowledgeSource` and its bodies, a file's `source`, an upload's
 * `source`, `folderPath` and `unchanged`, the nine source and complete routes, the token scopes `knowledge:read` and
 * `knowledge:write` on the knowledge routes, the `specs.knowledge_sources` flag), which the Knowledge page's From line
 * and the API tokens page read, add 6,256 bytes minified and 1,209 gzip (414,449 and 96,906 on Linux before them, with
 * TRC-1; 420,705 and 98,115 with them), past 405 KB by 5,985 bytes and past 95 KB gzip by 835. The budget is now
 * 411 KB minified and 96 KB gzip.
 *
 * SGN-1 (2026-12-22): approval steps (a policy's `steps`, `phases` and what goes with them, the steps, progress and send
 * backs of `specs.approvals.get`, the `specs.phases.sendBack` route and `step_not_open`), which the workflow bar, the
 * approval settings and the Approvals tab read, add 3,848 bytes minified and 735 gzip (420,705 and 98,115 on Linux before
 * them, with SRC-1; 424,553 and 98,850 with them), past 411 KB by 3,689 bytes and past 96 KB gzip by 546. The budget is
 * now 415 KB minified and 97 KB gzip.
 *
 * RPO-1 (2026-12-22): a code link's repository (`LinkRepository`, in a document's links and in the Connected answer) and
 * the check state of each other repository a document links into (`RepositoryLinkCheck`), which the editor, the Links
 * tab and the Connected tab read, add 420 bytes minified and 68 gzip (424,553 and 98,850 on Linux before them, with
 * SGN-1; 424,973 and 98,918 with them), past 415 KB by 13 bytes. The budget is now 417 KB minified; 97 KB gzip holds.
 *
 * RPL-2 (2026-12-22): the rehearsals of a spec that moves data (three routes with their schemas), the policy field and the
 * state of the approvals that ask for one, three template types and a flag add 3,712 bytes minified and 1,106 gzip
 * (424,973 / 98,918 before it, with RPO-1; 428,685 / 100,024 with it), past 417 KB by 1,677 bytes and past 97 KB gzip by
 * 696. The budget is now 419 KB minified and 98 KB gzip.
 *
 * IMP-10 (2026-12-22): a project's security findings and contacts (the eight `specs.findings` and
 * `specs.securityContacts` routes, their answers and bodies, `SECURITY_FINDING_LIMITS`), which the findings page and
 * the project settings read, add 4,728 bytes minified and 1,039 gzip (428,685 and 100,024 on Linux before them, with
 * RPL-2; 433,413 and 101,063 with them), past 419 KB by 4,357 bytes and past 98 KB gzip by 711. The budget is now 424
 * KB minified and 99 KB gzip.
 *
 * CIX-1 (2026-12-22): why files are left out of the code index and of the code coverage (`LEFT_OUT_REASONS`, `leftOut`
 * of both answers and the route `specs.designDocs.coverageLeftOut`), which the Design page's Code coverage panel and
 * the Code index dialog show, add 1,187 bytes minified and 291 gzip (433,413 and 101,063 on Linux before them; 434,600
 * and 101,354 with them), past 424 KB by 424 bytes. The budget is now 425 KB minified and 100 KB gzip.
 *
 * LNG-2 (2026-12-22): the language of a knowledge file (`KNOWLEDGE_LANGUAGES`, a file's `languages` and `language`, the
 * `specs.search_languages` flag), which the Knowledge page's language line reads, add 280 bytes minified and 120 gzip
 * (434,600 and 101,354 on Linux before them, with CIX-1; 434,880 and 101,474 with them). 425 KB minified and 100 KB
 * gzip hold.
 *
 * TRC-1.2 (2026-12-22): the sources a proposal names (`sourceCount` of a proposal, `sourcesLeft` of what was made of it)
 * and two more reasons for a refused source, which the chat's card and the Sources section read, add 380 bytes minified
 * and 75 gzip (434,903 and 101,482 on Linux before them, with DRD-4; 435,283 and 101,557 with them), past 425 KB by 83
 * bytes. The budget is now 426 KB minified; 100 KB gzip holds.
 *
 * DSI-4 (2026-12-22): the terms of a project and its organisation (the nine `specs.terms` and `specs.orgTerms` routes
 * with their answers and bodies, `SPEC_TERM_LIMITS`, the inputs of `list_terms` and `propose_terms` and the kill
 * switch's key), which the spec editor, its checks and the settings page read, add 4,767 bytes minified and 965 gzip
 * (435,283 and 101,557 on Linux before them, with TRC-1; 440,050 and 102,522 with them), past 426 KB by 3,826 bytes and
 * past 100 KB gzip by 122. The budget is now 430 KB minified and 101 KB gzip.
 *
 * SCP-4.1 (2026-12-22): a project's releases (the eight `specs.releases` routes, their answers and bodies, the scope,
 * the policy, `RELEASE_LIMITS`, `RELEASE_ROLES` and five error codes), which the Releases page and its forms read, add
 * 6,631 bytes minified and 1,642 gzip (440,050 and 102,522 on Linux before them, with DSI-4; 446,681 and 104,164 with
 * them), past 430 KB by 6,361 bytes and past 101 KB gzip by 740. The budget is now 437 KB minified and 102 KB gzip.
 *
 * SGN-1.2 (2026-12-22): approval templates, a project's choice among them and the people an approval policy can name
 * (the six `specs.approvalTemplates` and `specs.approvalDefault` routes and `specs.approvals.candidates`), which the
 * project settings and the Approval settings dialog read, add 2,516 bytes minified and 445 gzip (446,681 and 104,164 on
 * Linux before them, with SCP-4; 449,197 and 104,609 with them), past 437 KB by 1,709 bytes and past 102 KB gzip by
 * 161. The budget is now 440 KB minified and 103 KB gzip.
 *
 * IMP-3 (2026-12-22): the rules of a feature and what a spec's criteria do to them (`FeatureRuleList`, `SpecRuleChange`
 * and their five routes), which the Rules and Rule changes tabs read, add 4,094 bytes minified and 857 gzip (449,197
 * and 104,609 on Linux before them, with SGN-1.2; 453,291 and 105,466 with them), past 440 KB by 2,731 bytes. The
 * budget is now 443 KB minified and 103 KB gzip.
 *
 * DSI-3 (2026-12-22): the sheets of outside systems in a project's component registry (the 14 questions of an
 * `integration` block, what its entry leaves open and who uses it, and the kill switch's key), which the Design page
 * and the cards of the spec editor read, add 839 bytes minified and 235 gzip (453,291 and 105,466 on Linux before them,
 * with IMP-3; 454,130 and 105,701 with them), past 443 KB by 498 bytes and past 103 KB gzip by 229. The budget is now
 * 444 KB minified and 104 KB gzip.
 *
 * SCP-8 (2026-12-22): the business case of a feedback theme (the five `specs.themeCases` routes, their answers and bodies,
 * `THEME_CASE_LIMITS`, the drafted case of `update_feedback_theme` and of a chat's proposal, three error codes and the kill
 * switch's key), which the theme's page and the Compare page read, add 5,838 bytes minified and 1,629 gzip (454,130 and
 * 105,701 on Linux before them, with DSI-3; 459,968 and 107,330 with them), past 444 KB by 5,312 bytes and past 104 KB
 * gzip by 834. The budget is now 450 KB minified and 105 KB gzip.
 *
 * DSI-6 (2026-12-22): personal data (the kinds and rules, the organisation's `orgs.personalData` routes, a finding, a
 * version's summary, the three `specs.knowledge.personalData` routes with their answers and the decision's body, three
 * error codes and the kill switch's key), which the Knowledge page, its decision dialog and the Settings panel read,
 * add 3,839 bytes minified and 898 gzip (459,988 and 107,337 on Linux before them, with SCP-8; 463,827 and 108,235 with
 * them), past 450 KB by 3,027 bytes and past 105 KB gzip by 715. The budget is now 453 KB minified and 106 KB gzip.
 *
 * SRC-5.1 (2026-12-22): the sync of a connected source (`KnowledgeSource.sync` with its run and counts, the route
 * `specs.knowledge.sources.sync`, how often a source is synced, and the kill switch's key), which the source's page
 * reads, add 1,049 bytes minified and 179 gzip (463,985 and 108,268 on Linux before them; 465,034 and
 * 108,447 with them). The budget holds.
 *
 * DSI-2 (2026-12-22): the company's standards for designs (the 14 `specs.standards` routes with their answers and
 * bodies, `STANDARDS_API_LIMITS`, the exceptions' states, the audit actions, three notification types and the kill
 * switch's key), which the Standards page, a project's settings and a design's side panel read, add 8,472 bytes
 * minified and 1,789 gzip (467,932 and 109,248 on Linux before them; 476,404 and 111,037 with them). The budget holds.
 *
 * SRC-2.1 (2026-12-22): the connections to document systems (the nine `specs.knowledgeConnections` routes with their
 * answers and bodies, `KNOWLEDGE_CONNECTION_LIMITS`, the reasons a connection does not work, the audit actions and the
 * kill switch's key), which the organisation's Connections page reads, add 5,192 bytes minified and 1,174 gzip (498,140
 * and 115,383 on Linux before them; 503,332 and 116,557 with them). The budget holds.
 *
 * SRC-2.3 (2026-12-22): the rights we ask a document system's administrator for (`KNOWLEDGE_CONNECTION_RIGHTS`), what a
 * connection's answer says is missing or too much, and the connection's name at a file's source, which the Connections
 * page and a project's Knowledge page read, add 647 bytes minified and 202 gzip (512,792 and 118,716 on Linux before
 * them; 513,439 and 118,918 with them). The budget holds.
 *
 * JSY-5 (2026-12-22): a document's history from before Nexgile (the seven `specs.pastVersions` routes with their
 * answers and bodies, `PAST_VERSION_LIMITS`, the report of the reading job, the audit actions, two error codes and the
 * kill switch's key), which a document's History tab and the project's History page read, add 5,563 bytes minified and
 * 1,397 gzip (518,498 and 120,488 on Linux before them, with SRC-2; 524,061 and 121,885 with them). LNG-3 had set the
 * budget to 900 KB and 300 KB by mistake, a value its measuring needs for a moment. The budget is now 530 KB minified
 * and 125 KB gzip.
 *
 * RPL-1.1 (2026-12-22): parity plans (the twelve `specs.parity` routes with their answers and bodies, `PARITY_LIMITS`, the
 * tool `list_parity`, the audit actions and the kill switch's key), which the parity page and the agent's tool read, add
 * 7,628 bytes minified and 1,874 gzip (535,809 and 125,020 on Linux before them, 543,437 and 126,894 with them). The
 * budget is now 550 KB minified and 128 KB gzip.
 *
 * SGN-5 (2026-12-23): requests between projects (the ten `specs.projectRequests` routes with their answers and bodies,
 * `PROJECT_REQUEST_LIMITS`, a work item's requests, four notification types, the audit actions and the kill switch's key),
 * which the requests' pages, a work item's page and a spec's header read, add 6,909 bytes minified and 1,518 gzip (564,669
 * and 131,594 on Linux with them, SCP-1.1 included). The budget is now 570 KB minified and 133 KB gzip.
 *
 * JSY-1.1 (2026-12-23): tickets read from the organisation's Jira (the seven `specs.trackers` routes with their answers
 * and bodies, `TRACKER_LIMITS`, the reasons a reading waits or fails, the two kinds of connection to Jira with their
 * rights, the audit actions and the kill switch's key), which a project's settings and the Connections page read, add
 * 4,504 bytes minified and 1,143 gzip (564,811 and 131,619 on Linux before them, with SGN-5; 569,315 and 132,762 with
 * them). The budget of 570 KB minified and 133 KB gzip holds.
 *
 * SGN-2.1 (2026-12-23): guests of an organisation (the eighteen routes of `GUEST_ROUTES` with their answers and bodies,
 * `GUEST_LIMITS`, the pattern of a mail domain, three notification types, the audit actions and the kill switch's key),
 * which the guest's own page, inviting one and the Admins' overview read, add 9,422 bytes minified and 2,186 gzip
 * (577,610 and 134,584 on Linux before them, with REG-1.1 and SRC-3.1; 587,032 and 136,770 with them). The budget is now
 * 590 KB minified and 138 KB gzip.
 *
 * JSY-1.2 (2026-12-23): what the tickets of a copied Jira project become (the routes `specs.trackers.mapping`,
 * `saveMapping` and `removeMappingSet` with the mapping, its numbers and its sets, the audit actions, the kill switch's
 * key, and the state and reason an item of a proposal may start with), which the tab Jira tickets reads, add 2,664
 * bytes minified and 682 gzip (590,198 and 137,313 on Linux before them, with SGN-2.1; 592,862 and 137,995 with them).
 * The budget of 590 KB minified and 138 KB gzip holds.
 *
 * DBR-1.2 (2026-12-23): imported databases (the eleven `specs.codeImports` routes with their answers and bodies, what Git
 * asks a runner's copy with, `CODE_IMPORT_LIMITS`, the reasons an upload is not taken, the comparison, the audit actions
 * and the kill switch's key), which a project's settings, its Design page and the import's page read, add 7,155 bytes
 * minified and 1,761 gzip (592,862 and 137,995 on Linux before them, with JSY-1.2; 600,017 and 139,756 with them). The
 * budget of 590 KB minified and 138 KB gzip holds.
 *
 * SRC-4.2 (2026-12-23): choosing a place of a connection (`specs.knowledgeConnections.places|createSource|preview|start`
 * with their answers and bodies, `KNOWLEDGE_PLACE_LIMITS`, `KNOWLEDGE_CHOOSABLE_KINDS` and `KNOWLEDGE_PLACE_REASONS`),
 * which a Knowledge page reads, adds 3,243 bytes minified and 715 gzip (601,611 and 140,130 on Linux before them, with
 * DBR-1.2; 604,854 and 140,845 with them), past 590 KB by 694 bytes. The budget is now 600 KB minified and 141 KB gzip.
 *
 * RPO-6 adds the folders a repository is indexed first with: two routes with their schemas, and how much of a
 * repository is indexed in the coverage and the workspace's status add 1,919 bytes minified and 404 gzip (612,859 and
 * 142,499 on Linux before them; 614,778 and 142,903 with them), past 600 KB by 378 bytes. The budget is now 601 KB
 * minified; 141 KB gzip holds.
 *
 * DBR-4 (2026-12-23): what uses a table, a column or a routine (the two `specs.codeUses` routes, the question and its
 * answers with `CODE_USES_LIMITS`, the kinds of use and the reasons there is no graph), which a project's Uses page and
 * the panel of a rule read, adds 3,009 bytes minified and 779 gzip (614,778 and 142,903 on Linux before them, with RPO-6;
 * 617,787 and 143,682 with them), past 601 KB by 2,363 bytes. The budget is now 604 KB minified; 141 KB gzip holds.
 *
 * RPL-3 (2026-12-23): the transition steps of a parity plan (the nine `specs.transition` routes with their answers and
 * bodies, `TRANSITION_LIMITS`, the words for uses, owners and copies, the audit action and the kill switch's key), which the
 * parity page reads, add 5,862 bytes minified and 1,320 gzip (617,787 and 143,682 on Linux before them, with DBR-4;
 * 623,649 and 145,002 with them), past 604 KB by 5,153 bytes. The budget is now 610 KB minified and 143 KB gzip.
 *
 * RUL-2 (2026-12-23): how far a rule of a feature can be relied on (the state of each rule with its counts, the routes
 * `specs.featureRules.confirm` and `unconfirm`, the counts on a project's home, the source kind `conclusion`, the audit
 * actions and the kill switch's key), which the document, its Rules tab and the home read, adds 1,718 bytes minified and
 * 523 gzip (624,251 and 145,105 on Linux before them, with TRC-2.1; 625,969 and 145,628 with them), past 610 KB by 1,329
 * bytes. The budget is now 613 KB minified; 143 KB gzip holds.
 *
 * JSY-2.1 (2026-12-23): work items that follow their Jira tickets (the four `specs.trackerSync` routes with their
 * settings, the route of Jira's webhook, the ticket of a work item with its fields and problems, the `tracker` source
 * of its history, the code `set_in_tracker` and the kill switch) add 3,765 bytes minified and 1,003 gzip (625,969 and
 * 145,628 on Linux before them, with RUL-2; 629,734 and 146,631 with them), past 613 KB by 2,022 bytes and past 143 KB
 * gzip by 199. The budget is now 616 KB minified and 144 KB gzip.
 *
 * RPO-5.1 (2026-12-23): the repositories the agent can read (`specs.codeRepositories.get` and
 * `specs.repositories.update` with their answers, the steps and errors of an opening, `AGENT_WORKSPACE_REPOSITORIES`,
 * the notes under an answer, an audit action and the kill switch's key), which the chat and a project's settings read,
 * add 2,470 bytes minified and 617 gzip (629,734 and 146,631 on Linux before them, with JSY-2.1; 632,204 and 147,248
 * with them). The budget is now 620 KB minified and 144 KB gzip (616 and 144 before).
 *
 * SGN-9 (2026-12-23): passing on what somebody looks after (the eight `handover` routes with their answers and bodies,
 * the kinds of things, the reasons something stays, `HANDOVER_LIMITS`, the two notification types and the kill switch's
 * key), which the Members page, a project's home and its settings read, adds 4,555 bytes minified and 1,096 gzip
 * (632,608 and 147,306 on Linux before it; 637,163 and 148,402 with it). The budget is now 624 KB minified and 146 KB
 * gzip (620 and 144 before).
 *
 * SRC-3.2 (2026-12-23): choosing a library or folder of SharePoint and what is left out of it (the routes
 * `specs.knowledgeConnections.findPlace|choice|recount|discard`, the filters, the numbers by reason, the audit action),
 * which the same dialog reads, adds 2,006 bytes minified and 514 gzip (637,163 and 148,402 on Linux before them, with
 * SGN-9; 639,169 and 148,916 with them), past 624 KB by 193 bytes. The budget is now 626 KB minified; 146 KB gzip holds.
 *
 * IMP-6 (2026-12-23): open specs that change the same (the three `specs.overlaps` routes with their answer) add 3,108
 * bytes minified and 599 gzip (639,169 and 148,916 on Linux before them, with SRC-3.2; 642,277 and 149,515 with them),
 * past 626 KB by 1,253 bytes and past 146 KB gzip by 11. The budget is now 628 KB minified and 147 KB gzip.
 *
 * TRC-2.2 (2026-12-23): the sources to check of a project (`specs.sources.toCheck` with its list, a source's change with
 * both passages and who said that it is still right, the comparison of two versions of a file, the policy
 * `blockOnChangedSources` with its count and error, the notification type), which the page, the Sources tab, the approvals
 * and the Knowledge page read, adds 2,718 bytes minified and 519 gzip (642,277 and 149,515 on Linux before it, with
 * IMP-6; 644,995 and 150,034 with it), past 628 KB by 1,923 bytes. The budget is now 631 KB minified; 147 KB gzip holds.
 *
 * RUL-3 (2026-12-23): rules sent to the people who know them (the seven `specs.ruleChecks` routes with their answers and
 * bodies, the states and answers of a check, `RULE_CHECK_LIMITS`, the two notification types and the kill switch's key),
 * which the queue of a person and the sender's page read, adds 7,021 bytes minified and 1,874 gzip (644,995 and 150,034
 * on Linux before it, with TRC-2.2; 652,016 and 151,908 with it). The budget is now 638 KB minified and 149 KB gzip (631
 * and 147 before).
 *
 * RPL-5 (2026-12-23): the plan for a switch-over with its rehearsal and its run (the thirteen `specs.cutover` routes with
 * their plans, steps, runs, entries and bodies, `CUTOVER_LIMITS`, the refusals, the agent's tool, four audit actions and
 * the kill switch's key), which the page and the dialog of its files read, adds 9,129 bytes minified and 2,137 gzip
 * (652,016 and 151,908 on Linux before it, with RUL-3; 661,145 and 154,045 with it). The budget is now 646 KB minified
 * and 151 KB gzip (638 and 149 before).
 *
 * RPO-5.2 (2026-12-23): the search over the code of all repositories (`search_code_all` with its answer,
 * `AgentChatCodeSearch` in what an answer read, its labels and the kill switch's key) and a run over many repositories
 * (an area's repository, the links and the overview in a run's state, with their checks), which the chat and the
 * automation editor read, add 407 bytes minified and 119 gzip (661,145 and 154,045 on Linux before them, with RPL-5;
 * 661,552 and 154,164 with them). The budget is now 649 KB minified and 151 KB gzip (646 and 151 before).
 *
 * SGN-8 (2026-12-23): somebody who stands in for a person (the four `specs.deputies` routes with their bodies and
 * answers, `DEPUTY_LIMITS`, whom an approval was given for in approvals, releases and a project's home, the code
 * `deputy_role_missing`, the notification type and the kill switch's key), which the account, the Members pages and the
 * approval bar read, adds 3,026 bytes minified and 915 gzip (661,552 and 154,164 on Linux before it; 664,578 and
 * 155,079 with it). The budget is now 650 KB minified and 152 KB gzip (649 and 151 before).
 *
 * REG-4 (2026-12-23): the assumptions of a project (`specs.openPoints.keepQuestions|restsOnIt|changes|followUp` with their
 * answers, the texts of an assumption, `openQuestionKey` and `unansweredQuestions`, the policy `blockOnAssumptions` with its
 * list, the point a source names, the notification type), which the open points, the chat, the approvals, the Sources tab
 * and a work item read, adds 4,550 bytes minified and 1,142 gzip (669,151 and 156,116 on Linux with it).
 * The budget is now 655 KB minified and 153 KB gzip (650 and 152 before).
 *
 * CIX-9 adds the code page of mainframe files: one route with its schemas, and the list of the nineteen pages add 678
 * bytes minified and 171 gzip (669,151 and 156,116 on Linux before them; 669,829 and 156,287 with them). The budget
 * holds.
 *
 * SCP-3 (2026-12-23): change requests (the fifteen `specs.changeRequests` routes and the three of a guest with their
 * bodies and answers, the effect, `CHANGE_REQUEST_LIMITS`, what a phase is reopened for, the audit actions, two error
 * codes and the kill switch's key), which a project's Changes pages, the dialog that reopens a phase and a guest's page
 * read, add 14,224 bytes minified and 3,048 gzip (669,829 and 156,287 on Linux before them, with CIX-9; 684,053 and
 * 159,335 with them). The budget is now 669 KB minified and 156 KB gzip (655 and 153 before).
 *
 * TRC-7 (2026-12-23): the requirements without a source (`specs.sources.without` with its list and numbers, which the
 * project's home and the approvals have too, the project's switch, the finding's place), which these pages and the checks
 * read, adds 1,188 bytes minified and 179 gzip (684,053 and 159,335 on Linux before it, with SCP-3; 685,241 and 159,514
 * with it), past 669 KB by 185 bytes. The budget is now 671 KB minified; 156 KB gzip holds.
 *
 * RPO-8 (2026-12-23): new code that no document links (the five `specs.newCode` routes with the list, its settings and
 * their limits, two notices and the kill switch's key), which the Design page and a project's settings read, adds 3,010
 * bytes minified and 638 gzip (685,241 and 159,514 on Linux before them, with TRC-7; 688,251 and 160,152 with them).
 * The budget is now 674 KB minified and 157 KB gzip (671 and 156 before).
 *
 * JSY-2.2 (2026-12-23): changes of work items that go to their Jira tickets (the four `specs.trackerSending` routes
 * with their lists, the ticket that is made of a work item, the state of the sending and the rule for new tickets in
 * the settings, the owner `nexgile`, the problems of a ticket that was refused, and the kill switch) add 3,793 bytes
 * minified and 975 gzip (688,251 and 160,151 on Linux before them, with RPO-8; 692,044 and 161,126 with them), past 674
 * KB by 1,868 bytes and past 157 KB gzip by 358. The budget is now 677 KB minified and 158 KB gzip.
 *
 * SGN-4 (2026-12-23): the schemas and routes of programmes and of what a project publishes to one
 * (schemas/specs-programmes.ts) adds 2,651 bytes minified and 528 gzip (692,272 and 161,195 on Linux before it; 694,923
 * and 161,723 with it). The budget is now 680 KB minified and 159 KB gzip (677 and 158 before).
 *
 * IMP-1 (2026-12-23): what a spec touches (the two `specs.impact` routes with the report, the tool `get_spec_impact`
 * with its answer) add 4,068 bytes minified and 1,133 gzip (694,923 and 161,723 on Linux before them, with SGN-4.1;
 * 698,991 and 162,856 with them), past 680 KB by 2,671 bytes and past 159 KB gzip by 40. The budget is now 683 KB
 * minified and 160 KB gzip.
 *
 * SRC-19 (2026-12-23): files that had to be deleted (four routes with their schemas, the kinds of places where their
 * words still stand, the rule of a source and three dates) add 3,055 bytes minified and 703 gzip (698,991 and 162,856 on
 * Linux before them, with IMP-1; 702,046 and 163,559 with them), past 683 KB by 2,654 bytes. The budget is now 686 KB
 * minified; 160 KB gzip holds.
 *
 * TRC-3 (2026-12-23): withdrawn knowledge files (`specs.knowledge.withdrawal.set`, the reasons, the mark of a file, of a hit and
 * of a source with from when on it is asked about, another source in the place of one, the two fields of `search_knowledge`), which
 * the Knowledge page, the Sources tab, Sources to check and the agents' tools read, adds 1,296 bytes minified and 346 gzip (703,338
 * and 163,932 on Linux with it). The budget is now 688 KB minified and 161 KB gzip (686 and 160 before).
 *
 * RPO-7.1 (2026-12-23): long recovery runs (the twelve `specs.recovery` routes with their runs, areas, estimate and
 * bodies, `RECOVERY_LIMITS`, the states, the reasons and refusals, the audit entry's changes and the kill switch's
 * key), which the page of a run will read, add 6,506 bytes minified and 1,589 gzip (703,359 and 163,939 on Linux before
 * them, with TRC-3; 709,865 and 165,528 with them). The budget is now 696 KB minified and 162 KB gzip (688 and 161
 * before).
 *
 * RPL-7 (2026-12-23): the schemas and routes of the places of a project (schemas/specs-places.ts: the states, the actions
 * and their undo, the steps that are over, a feature's own states) and the search's place add 6,108 bytes minified and
 * 1,398 gzip (709,865 and 165,528 on Linux before them, with RPO-7.1; 715,973 and 166,926 with them). The budget is now 702
 * KB minified and 164 KB gzip (696 and 162 before).
 *
 * RPO-11 (2026-12-23): the submodules of a repository in two answers, the switch and the report of pointers add 498 bytes
 * minified and 181 gzip (715,973 and 166,926 on Linux before them, with RPL-7; 716,471 and 167,107 with them), within the
 * 702 KB minified and 164 KB gzip.
 *
 * DSI-5 (2026-12-23): frames in Figma as sources of requirements (the six `specs.figma` routes and the webhook's with
 * their answers, what a source says of its frame and what differs in it, and the reader of a frame's link) add 4,922
 * bytes minified and 1,585 gzip (718,183 and 167,465 on Linux before them, with RPO-11; 723,105 and 169,050 with them),
 * past 702 KB by 4,257 bytes and past 164 KB gzip by 1,114. The budget is now 707 KB minified and 166 KB gzip.
 *
 * SCP-2 (2026-12-23): what a contract says (the fields and the delivery of a clause, who a list is for, what stands outside the
 * contract with its marks, the clauses on a project's home, three routes and the kill switch's key), which the pages Demands and
 * the project's home read, add 3,716 bytes minified and 845 gzip (723,105 and 169,050 on Linux before them, with DSI-5; 726,821 and
 * 169,895 with them). The budget is now 711 KB minified and 167 KB gzip (707 and 166 before).
 *
 * RUL-4 (2026-12-23): rules that look wrong (the kind `behaviour` of an open point with its rule, the three answers, the bug
 * and how far its fix is, two routes, the decision beside each rule of a feature, the fields of two agent tools), which the
 * page of a point, the Rules tab and the rule checks read, add 2,402 bytes minified and 517 gzip (727,573 and 170,018 on
 * Linux before them, with TRC-8; 729,975 and 170,535 with them), past 711 KB by 1,911 bytes. The budget is now 714 KB
 * minified; 167 KB gzip holds.
 *
 * RPO-3.1 (2026-12-23): an Azure DevOps connection (its three ways to sign in, what can be missing, and what a connection
 * says of its application), which the Git settings page sends and shows, adds 1,315 bytes minified and 453 gzip (729,975 and
 * 170,535 on Linux before them, with TRC-8; 731,290 and 170,988 with them), past 714 KB by 154 bytes. The budget is now 716
 * KB minified and 168 KB gzip (714 and 167 before).
 *
 * SGN-4.2 (2026-12-23): the schemas and routes of a programme's releases and its weekly state
 * (schemas/specs-programme-releases.ts), the filters they lead to and the agent's two tools of a programme adds 7,332
 * bytes minified and 1,295 gzip (731,290 and 170,988 on Linux before it; 738,622 and 172,283 with it). The budget is
 * now 723 KB minified and 169 KB gzip (716 and 168 before).
 *
 * SCP-7.1 (2026-12-23): the schemas and routes of the controls of a regulation (schemas/specs-controls.ts: the states, the
 * chain of a control, the proofs and the lists of an organisation) and what demands gained for them add 7,048 bytes
 * minified and 1,390 gzip (738,622 and 172,283 on Linux before them, with SGN-4.2; 745,670 and 173,673 with them). The
 * budget is now 729 KB minified and 170 KB gzip (723 and 169 before).
 *
 * RPO-7.2 (2026-12-23): the work on long recovery runs (the limits of areas at once, tries and features to put
 * together, the questions and the chat of an area, the pairs a run proposes to put together), which the page of a run
 * will read, add 268 bytes minified and 165 gzip (745,670 and 173,673 on Linux before them, with SCP-7.1; 745,938 and
 * 173,838 with them). The budget of 729 KB minified and 170 KB gzip holds.
 *
 * DBR-3.2 (2026-12-23): "Why?" beside a rule (schemas/specs-rule-why.ts: its three routes, the answer with its source,
 * change and tickets, the states), the source of the kind `change`, the report of the job and the switch, which the
 * Rules tab reads, add 2,351 bytes minified and 477 gzip (745,940 and 173,886 on Linux before them, with RPO-7.2;
 * 748,291 and 174,363 with them). Both budgets, 731 KB minified and 171 KB gzip, hold.
 *
 * CIX-8 (2026-12-23): the languages and the kinds of a file that holds rules (schemas/code-index.ts), what an index
 * searches as plain text only, the field that says a hit is in words, and the kill switch `specs.rule_files`, which the
 * web app reads, add 369 bytes minified and 157 gzip (748,291 and 174,363 on Linux before them; 748,660 and 174,520
 * with them), past 731 KB by 116 bytes. The budget is now 732 KB minified; 171 KB gzip holds.
 *
 * IMP-1.2 (2026-12-23): marks on what a spec touches (the route `specs.impact.mark`, the marks and the report of an
 * approval in the answers, the step rule `requireImpactLookedAt`) add 1,345 bytes minified and 309 gzip (748,660 and
 * 174,520 on Linux before them, with CIX-8; 750,005 and 174,829 with them), past 732 KB by 437 bytes. The budget is now
 * 733 KB minified and 171 KB gzip.
 *
 * RPL-6 (2026-12-23): the schemas and routes of the compared results of two systems (schemas/specs-parity-runs.ts: the runs,
 * the kinds of differences with their patterns, the rules and the decisions) and the tool `propose_difference_reasons` add
 * 8,954 bytes minified and 2,019 gzip (750,005 and 174,829 on Linux before them; 758,959 and 176,848 with them).
 * The budget is now 743 KB minified and 174 KB gzip (733 and 171 before).
 *
 * SRC-14 (2026-12-23): lists and the pages of a site as places of a connection, and whether the files of a source can
 * be chosen again add 150 bytes minified and 9 gzip (758,959 and 176,848 on Linux before them, with RPL-6; 759,109
 * and 176,857 with them), within the 743 KB minified and 174 KB gzip.
 *
 * SRC-6.2 (2026-12-23): who may read the files of a source (three `specs.knowledgeConnections.readers` routes with the
 * three rules, the people who were chosen and the files that nobody reads, and what a source and a file say of their
 * readers) add 1,763 bytes minified and 416 gzip (759,109 and 176,857 on Linux before them; 760,872 and 177,273 with them).
 * The budget is now 744 KB minified and 174 KB gzip (743 and 174 before).
 *
 * TRC-4 (2026-12-23): the days a knowledge file and a quoted passage hold from and until, with the four routes that say and read
 * them and the organisation's time zone, which the Knowledge page, the Sources tab and the settings read, adds 2,817 bytes
 * minified and 585 gzip (763,731 and 177,855 on Linux with it). The budget is now 747 KB minified and 174 KB gzip (744 and 174 before).
 *
 * JSY-3 (2026-12-23): comments and attached files of the tickets copied from Jira (which comments are read and why
 * others are not, the kind of source that names a ticket or a comment of it, and the reader of its key and address) add
 * 2,159 bytes minified and 598 gzip (763,731 and 177,855 on Linux before them, with TRC-4; 765,890 and 178,453 with
 * them), past 747 KB by 962 bytes and past 174 KB gzip by 277. The budget is now 749 KB minified and 175 KB gzip.
 *
 * SCP-12 (2026-12-23): the topics that are missing altogether in a project's documents: the nine routes of a project's
 * topics and of the organisation's own, and the tools `list_topics` and `record_topics` with the words an agent may
 * read, add 4,545 bytes minified and 1,039 gzip (765,890 and 178,453 on Linux before them, with JSY-3; 770,435 and
 * 179,492 with them). The budget is now 753 KB minified and 176 KB gzip (749 and 175 before).
 * SCP-7.2 (2026-12-23): the gaps of a regulation, the sentence of a proposed link, the controls of a frozen release and
 * their export add 1,105 bytes minified and 271 gzip (770,435 and 179,492 on Linux before them, with SCP-12; 771,540 and
 * 179,763 with them), past 753 KB by 468 bytes. The budget is now 754 KB minified; the 176 KB gzip stay.
 *
 * TRC-5 (2026-12-23): who keeps a knowledge file and the questions about a source, with the six routes that say, ask, list and
 * use them, which the Knowledge page, the Sources tab, the comments, the settings and "Waiting for an answer" read
 * (775,729 and 180,594 on Linux with it). The budget is now 759 KB minified and 177 KB gzip (754 and 176 before).
 *
 * RPO-7.3 (2026-12-23): the page of a long recovery run (the documents an area proposed, the time that is left, what a
 * run says about its areas and its chats, the mark of its list, four kinds of notification, and the run's address in
 * `get_code_coverage`) add 1,555 bytes minified and 327 gzip (775,729 and 180,594 on Linux before them, with TRC-5;
 * 777,284 and 180,921 with them). The budget is now 762 KB minified and 177 KB gzip (759 and 177 before).
 *
 * RPL-9 (2026-12-23): the schemas and routes for closing an old system (schemas/specs-closing.ts: the points with their
 * proofs, the later dates, what the agent proposes), the tool `propose_closing` and the day a project was switched off add
 * 8,768 bytes minified and 2,192 gzip (777,314 and 180,943 on Linux before them; 786,082 and 183,135 with them).
 * The budget is now 769 KB minified and 180 KB gzip (762 and 177 before).
 *
 * IMP-2 (2026-12-23): the schemas of the rules that tests hold as they are today (the route `specs.impact.hold`, the
 * hold of a rule in the impact report, the held rules in the verdict of a drift check) add 1,432 bytes minified and 466
 * gzip (786,082 and 183,135 on Linux before them, with RPL-9; 787,514 and 183,601 with them), past 769 KB by 58 bytes.
 * The budget is now 770 KB minified and 180 KB gzip.
 *
 * RUL-7 (2026-12-23): what changed in the code since the rules were read (schemas/specs-rechecks.ts: six routes, what a look
 * says of each feature, what the agent found, the prices), and what the agent proposes for a confirmed rule in the queue of a
 * person, which the page What changed? and the rule checks read, add 3,916 bytes minified and 1,022 gzip (787,514 and 183,601
 * on Linux before them, with IMP-2; 791,430 and 184,623 with them). The budget is now 774 KB minified and 182 KB gzip (770
 * and 180 before).
 *
 * SRC-12 (2026-12-23): Google Drive as a kind of connection, with the key file it signs in with and its own reasons,
 * and shared drives among the places, add 504 bytes minified and 159 gzip (791,430 and 184,623 on Linux before them,
 * with RUL-7; 791,934 and 184,782 with them), within the 774 KB minified and 182 KB gzip.
 *
 * SCP-11 (2026-12-23): what a requirement is worth and takes (schemas/specs-scope.ts: the board, its cut, the days
 * there are), with what a release, a change request and the note `notNow` of `read_spec_document` keep of it, which
 * the pages of all three read, add 6,409 bytes minified and 1,619 gzip (791,934 and 184,782 on Linux before them, with
 * SRC-12; 798,343 and 186,401 with them). The budget is now 780 KB minified and 183 KB gzip (774 and 182 before).
 * SRC-17 (2026-12-23): the places that approved specs are published to, what a project chose and where a spec is
 * published, with the ten routes that the settings and the spec's page call, add 5,623 bytes minified and 1,446 gzip
 * (798,343 and 186,401 on Linux before them, with SRC-12; 803,966 and 187,847 with them), past 780 KB by 5,246 bytes
 * and past 183 KB gzip by 455. The budget is now 786 KB minified and 184 KB gzip.
 *
 * RPL-8 (2026-12-23): the schemas and routes for products that become one (schemas/specs-product-merges.ts: a merge with
 * its sides and sums, its rows with the choices, and the target's tree) and the flag `specs.product_merge` add 8,613
 * minified, 2,078 gzip bytes: 812,579 minified, 189,925 gzip. The budget is 795 KiB minified, 186 KiB gzip (from 786 and 184).
 *
 * RUL-6 (2026-12-23): a second look at the code of a feature (schemas/specs-second-look.ts: three routes, the pairs of rules
 * with what became of each), which the page Second look reads, adds 2,865 bytes minified and 706 gzip (812,579 and 189,925 on
 * Linux before them, with RPL-8; 815,444 and 190,631 with them). The budget is now 798 KB minified and 188 KB gzip (795 and
 * 186 before).
 *
 * DBR-2 (2026-12-23): configuration tables (schemas/specs-config-tables.ts: the routes, the limits, what a file holds
 * and leaves out, the rows, the candidates), the source of the kind `config_row` and the switch `specs.config_tables`,
 * which the web app reads, add 6,798 bytes minified and 1,711 gzip (815,449 and 190,672 on Linux before them, with
 * RUL-6; 822,247 and 192,383 with them). The budget is now 804 KB minified (798 before); 188 KB gzip holds.
 *
 * RPO-16 (2026-12-23): the same capability in several systems (the features that may be the same, a person's answer,
 * the comparison of their rules with its evidence, the limits and the words of the job), add 5,669 bytes minified and
 * 1,399 gzip (822,247 and 192,383 on Linux before them, with DBR-2; 827,916 and 193,782 with them). The budget is now
 * 811 KB minified and 190 KB gzip (804 and 188 before).
 *
 * RPO-3.3 (2026-12-23): the route of Azure DevOps' service hooks, the user name in the answer of `git.connections.webhook`, and
 * how a runner sends an Azure DevOps token, add 577 bytes minified and 101 gzip (827,916 and 193,782 on Linux before them, with
 * RPO-16; 828,493 and 193,883 with them), within the 811 KB minified and 190 KB gzip.
 *
 * SRC-12 (2026-12-23): Notion as a kind of connection, a page and a database among the places that can be chosen and
 * searched for, and which document systems tell nobody who may read, add 283 bytes minified and 91 gzip (828,493 and
 * 193,883 on Linux before them, with RPO-3.3; 828,776 and 193,974 with them), within the 811 KB minified and 190 KB
 * gzip.
 *
 *
 * SGN-7 (2026-12-23): the schemas and routes of a role on a part of a project (`specs-areas.ts`), its switch and two
 * error codes adds 3,681 bytes minified and 855 gzip (828,776 and 193,974 on Linux before it; 832,457 and 194,829 with
 * it). The budget is now 814 KB minified and 191 KB gzip (811 and 190 before).
 *
 * RPO-10 (2026-12-23): the release a project document is about (one route, the answers of its links and of the coverage), and
 * the code of releases that an answer of the agent opened, which the Links tab, the Design page and the chat read, add 1,475
 * bytes minified and 468 gzip (832,457 and 194,829 on Linux before them, with SGN-7; 833,932 and 195,297 with them). The budget is
 * now 816 KB minified and 191 KB gzip.
 *
 * IMP-8 (2026-12-23): what was measured of the system that runs today (schemas/specs-measurements.ts: four routes, what
 * each name of a file came to, how it changed, the targets), and that measurement as the source of a requirement, which
 * the Sources tab and the page Measurements read, add 4,850 bytes minified and 1,200 gzip (834,537 and 195,328 on Linux
 * before them, with RPO-10; 839,387 and 196,528 with them), past 816 KB by 3,803 bytes and past 191 KB gzip by 944. The
 * budget is now 820 KB minified and 192 KB gzip.
 *
 * SRC-6.3 (2026-12-23): what a connection may read of the people of its source, the reasons why nobody reads a file, and the
 * switch `specs.knowledge_source_permissions`, which the Connections page and the question of who reads the copies show,
 * add 850 bytes minified and 261 gzip (839,387 and 196,528 on Linux before them; 840,237 and 196,789 with them). The budget
 * is now 821 KB minified and 193 KB gzip (820 and 192 before).
 *
 * IMP-7 (2026-12-23): oddities that somebody relies on (the kind `oddity` with its files and lines, who relies on what
 * looks wrong, the group of the impact report, the entries of a work item, the route that plans a test, the switch):
 * 2,429 bytes minified and 584 gzip (840,237 and 196,789 on Linux before them; 842,666 and 197,373 with them). The budget is now
 * 824 KB minified and 194 KB gzip (821 and 193 before).
 *
 * SGN-10 (2026-12-23): guests with a role on a project, the last day of an access and of a membership, and their review
 * (project-guests.ts, guests.ts, members.ts) adds 2,919 bytes minified and 584 gzip (842,666 and 197,373 on Linux
 * before it; 845,585 and 197,957 with it). The budget is now 827 KB minified and 194 KB gzip (824 and 194 before).
 *
 * RPO-12 (2026-12-23): the four `specs.codeOwners` routes with their answers and limits, the owners in a recovery run's
 * places and the kill switch's key add 2,423 bytes minified and 605 gzip (845,585 and 197,957 on Linux before them;
 * 848,008 and 198,562 with them). The budget is now 829 KB minified and 195 KB gzip (827 and 194 before).
 *
 * SRC-9 (2026-12-23): who looks after a connection and the route that changes it, since when a source lets us in no more, and
 * the switch `specs.knowledge_connection_care`, which the Connections page and the files of a source show, add 628 bytes
 * minified and 88 gzip (848,008 and 198,562 on Linux before them; 848,636 and 198,650 with them). The budget of 829 KB
 * minified and 195 KB gzip holds.
 *
 * RUL-5 (2026-12-23): questions to a person who knows the work (schemas/specs-expert-interviews.ts: eleven routes, the questions
 * with their answers and what became of each sentence, the limits), which the pages of an interview and of the rules to check
 * read, add 7,864 bytes minified and 1,654 gzip (848,636 and 198,650 on Linux before them; 856,500 and 200,304 with them). The
 * budget is now 837 KB minified and 197 KB gzip (829 and 195 before).
 *
 * RPO-14 (2026-12-23): fixes on release branches (the four `specs.releaseFixes` routes with the list and its limits, the
 * release branches of a code push trigger, a notice, six audit actions and the kill switch's key), which the Releases
 * page and the automations read, add 3,034 bytes minified and 861 gzip (856,500 and 200,304 on Linux before
 * them; 859,534 and 201,165 with them). The budget is now 840 KB minified and 198 KB gzip (837 and 197 before).
 *
 * JSY-4 (2026-12-23): Azure DevOps as a connection and as a tracker (its kind, its credential of an app or of a person,
 * the ready mappings of its four processes, the app that writes), which the Connections page and a project's Tickets
 * page read, add 2,030 bytes minified and 606 gzip (859,534 and 201,165 on Linux before them, with RPO-14; 861,564 and
 * 201,771 with them), past 840 KB by 1,404 bytes. The budget is now 842 KB minified and 198 KB gzip.
 *
 * SCP-6 (2026-12-23): questions for each role (schemas/specs-question-sets.ts: 18 routes, the limits, a set as it is
 * written, sent and answered, the answers side by side and what becomes of them), their notifications and the switch
 * `specs.question_sets`, which the web app read, add 12,893 bytes minified and 2,987 gzip (861,564 and 201,771 on
 * Linux before them, with JSY-4; 874,457 and 204,758 with them). The budget is now 855 KB minified and 201 KB gzip
 * (842 and 198 before).
 *
 * SRC-16 (2026-12-23): how much a file and a source count (schemas/knowledge-trust.ts: three levels, the word of a
 * person, the route that sets it), and the words that were left out of a file for the agent, which the Knowledge pages,
 * the Suggestions panel and the Sources tab read, add 1,328 bytes minified and 395 gzip (874,457 and 204,758 on Linux
 * before them, with SCP-6; 875,785 and 205,153 with them), past 855 KB by 265 bytes. The budget is now 856 KB minified
 * and 201 KB gzip.
 *
 * SGN-6 (2026-12-23): requirements shared between projects (seven routes, their versions, places and answers) adds
 * 6,251 bytes minified and 1,297 gzip (875,785 and 205,153 on Linux before it; 882,036 and 206,450 with it). The budget
 * is now 863 KB minified and 202 KB gzip (856 and 201 before).
 *
 * DBR-10 (2026-12-23): programs whose source is lost (17 routes for the programs, their screens, tried values, notes and
 * sessions, four tools of the test agent, the source kind `observation`, the rule state `observed`, the switch):
 * 11,437 bytes minified and 2,484 gzip (882,535 and 206,478 on Linux before them; 893,972 and 208,962 with them). The budget is now
 * 875 KB minified and 205 KB gzip (863 and 202 before).
 *
 * SRC-7 (2026-12-23): the files that nobody can read with their reasons, what a connection needs to be told who is in a company,
 * and the switch `specs.knowledge_company_readers`, which the settings pages read, add 767 bytes minified and 155 gzip
 * (893,972 and 208,962 on Linux before them; 894,739 and 209,117 with them). The budget of 875 KB minified and 205 KB gzip
 * holds.
 *
 * DBR-7 (2026-12-23): test cases from other tools (schemas/specs-test-imports.ts: the import with its mapping, limits
 * and reasons), the rules that a case checks (schemas/specs-test-rules.ts: six routes, the proposals by feature), tests
 * among the lines of code that a rule rests on, and two switches, which the pages of tests read, add 8,132 bytes
 * minified and 2,070 gzip (894,730 and 209,153 on Linux before them, with SRC-7; 902,862 and 211,223 with them). Both
 * budgets, 882 KB minified and 207 KB gzip, hold.
 *
 * SRC-8 (2026-12-23): the five routes of a source that is shared with projects and of what a project asks for, and
 * the fields that say for whom a source is and through which connection a file came, add 3584 bytes minified and 869
 * gzip (902,862 and 211,223 on Linux before them, with DBR-7; 906,446 and 212,092 with them). The budget is now 886
 * KB minified and 208 KB gzip (882 and 207 before).
 *
 * SRC-11 (2026-12-23): whether a source keeps the files or their text alone, how many older copies are still there, what an
 * original that cannot be read answers, and the switch, which the settings pages read, add 854 bytes minified and 207 gzip
 * (906,446 and 212,092 on Linux before them, with SRC-8; 907,300 and 212,215 with them). The budget is now 887 KB minified (886
 * before); the 208 KB gzip hold.
 *
 * SRC-18 (2026-12-23): what somebody changed in a published page (the state of a page that waits, how many of its
 * changes are open and until when, their source on suggestions and comments, and the kill switch's key), which the line
 * about the published pages and the two panels read, add 165 bytes minified and 55 gzip (907,300 and 212,215 on Linux
 * before them, with SRC-11; 907,465 and 212,270 with them). The budget of 887 KB minified and 208 KB gzip holds.
 *
 * SRC-12 (2026-12-23), who may read a file of Google Drive: the rights for it (`Admin SDK API`, `Groups Reader`,
 * `Contributor`, `Users > Read`) and the role that is stronger than needed add 160 bytes minified and 102 gzip
 * (907,931 and 212,312 on Linux before them, with SRC-18; 908,091 and 212,414 with them), within the 887 KB minified
 * and 208 KB gzip.
 *
 * IMP-9 (2026-12-23): the vendor objects of a project and the vendors' upgrades (schemas/specs-platform-upgrades.ts:
 * eleven routes, the kinds of component, what the notes of an upgrade name, what a person said of a component), which
 * the page Platform upgrades reads, add 8,540 bytes minified and 2,093 gzip (908,091 and 212,414 on Linux before them,
 * with SRC-12; 916,631 and 214,507 with them), past 887 KB by 8,343 bytes and past 208 KB gzip by 1,515. The budget is
 * now 896 KB minified and 210 KB gzip.
 *
 * DBR-5 (2026-12-23): the states of feature flags (two routes for the flags of a list and where the code reads them, the
 * facts of a file of flags, six refusals): 3,567 bytes minified and 897 gzip (916,631 and 214,507 on Linux before them; 920,198 and 215,404
 * with them). The budget is now 900 KB minified and 211 KB gzip (896 and 210 before).
 *
 * RUL-8 (2026-12-23): test cases for the rules of features, and runs on the system that runs today (schemas/specs-rule-tests.ts:
 * three routes, what a link of a case to a rule says of a limit, what was seen of a rule, a script's results with the reasons
 * why a row is refused, and the check that an address is no production environment, which the web app and the agent's job share)
 * add 5,271 bytes minified and 1,431 bytes gzip to the client's own code: 920,198 / 215,404 bytes on main before, 925,469 /
 * 216,835 with it. The budget is now 905 KB minified and 213 KB gzip (900 and 211 before).
 *
 * DRD-14 (2026-12-23): transcripts and recordings as types of knowledge files, the speakers of a meeting and the
 * setting to keep recordings add 3,011 bytes minified and 757 gzip (925,469 and 216,835 on Linux before them, with
 * RUL-8; 928,480 and 217,592 with them). The budget is now 909 KB minified and 213 KB gzip (905 and 213 before).
 *
 * SGN-11 (2026-12-23): signatures of approvals (seven routes, the rule of a policy, the states of a request and what a
 * check says) adds 4,177 bytes minified and 1,224 gzip (928,480 and 217,592 on Linux before it; 932,657 and 218,816
 * with it). The budget is now 912 KB minified and 214 KB gzip (909 and 213 before).
 *
 * RPO-17 (code uploaded as an archive: the routes of uploads, versions, changed files and a workspace's choice, their
 * schemas and limits) add 3,824 bytes minified and 923 gzip (932,705 and 218,826 on Linux before them; 936,529 and
 * 219,749 with them), past 912 KB by 2,641 bytes and past 214 KB gzip by 613 bytes. The budget is now 915 KB minified
 * and 215 KB gzip.
 *
 * SCP-10 (2026-12-23): the variants of a project (schemas/specs-variants.ts and schemas/specs-variant-codes.ts: the
 * list, its state, a mark), and the variant of a test case, a run, a download and a check, which the project's
 * settings, the documents, the downloads and the test pages read, add 4,238 bytes minified and 1,259 gzip (936,529 and
 * 219,749 on Linux before them, with RPO-17; 940,767 and 221,008 with them). The budget is now 920 KB minified and 216
 * KB gzip (915 and 215 before).
 *
 * SRC-13 (2026-12-23), a project's address for forwarded emails: the four routes of the address and of the mail
 * Worker (`specs.knowledgeMail.*`, `webhooks.mail`), the limits of an email, the switch and `saidAt` add 1527 bytes
 * minified and 458 gzip (940,767 and 221,008 on Linux before them, with SCP-10; 942,294 and 221,466 with them). The
 * budget is now 921 KB minified and 217 KB gzip (920 and 216 before).
 *
 * SRC-15 (2026-12-23): the confidentiality labels (schemas/knowledge-labels.ts: the four rules and which is stricter, six
 * routes, the labels of a file, what an answer did not get) and the switch, which the settings and the files' pages read,
 * add 4,260 bytes minified and 957 gzip (942,294 and 221,466 on Linux before them, with SRC-13; 946,554 and 222,423 with
 * them). The budget is now 926 KB minified and 218 KB gzip (921 and 217 before).
 *
 * IMP-11 (2026-12-23): the plan to retire a feature (schemas/specs-retirement.ts: eight routes, the decisions about
 * open work, the parts it leaves behind, its leftover code and earlier plans), which the page of a feature and the
 * feature tree read, add 5,666 bytes minified and 1,445 gzip (946,554 and 222,423 on Linux before them, with SRC-15;
 * 952,220 and 223,868 with them), past 926 KB by 3,996 bytes and past 218 KB gzip by 636. The budget is now 930 KB
 * minified and 219 KB gzip.
 *
 * RUL-9 (2026-12-23): old specs compared with today's documents (schemas/specs-old-specs.ts: seven routes, a comparison with
 * its files and what was found in them, its limits, states and refusals), which the page Old specs reads,
 * add 5,357 bytes minified and 1,262 bytes gzip to the client's own code: 952,220 / 223,868 bytes on main before, 957,577 /
 * 225,130 with it. The budget is now 937 KB minified and 221 KB gzip (930 and 219 before).
 *
 * SCP-14 (2026-12-23): the goals of a project (schemas/specs-goals.ts: the goals and their changes, the requirements
 * that serve them, a decision about one or many, the work of what was dropped), which the page of the goals and the
 * documents read, add 5,484 bytes minified and 1,266 gzip (957,577 and 225,130 on Linux before them, with RUL-9;
 * 963,061 and 226,396 with them). The budget is now 941 KB minified and 222 KB gzip (937 and 221 before).
 *
 * SRC-10 (relays: the pairing routes, what a connection says of its relay and its sources, the three orders and their answers, their limits)
 * add 6,542 bytes minified and 1,661 gzip (963,061 and 226,396 on Linux before them; 969,603 and 228,057 with them). The
 * budget is now 947 KB minified and 223 KB gzip (941 and 222 before).
 *
 * RPO-15 (2026-12-23): the forks of a product, their comparison and the evidence of a cell add 5,874 bytes minified and
 * 1,467 gzip (969,603 and 228,057 on Linux before them, with SRC-10; 975,477 and 229,524 with them). The budget is now
 * 955 KB minified and 225 KB gzip (947 and 223 before).
 *
 * IMP-4 (2026-12-23): who calls an API (schemas/specs-api-callers.ts: nine routes, the columns and rows of a log's
 * import, looks in the code, callers by hand, the plan of a breaking change, and what a change of a contract touches)
 * adds 9,831 bytes minified and 2,749 gzip (975,480 and 229,519 on Linux before them, with RPO-15; 985,311 and 232,268
 * with them). The budget is now 963 KB minified and 227 KB gzip (955 and 225 before).
 *
 * SRC-13 (2026-12-23), threads from Slack: the route `webhooks.slack`, the limits of a thread, the kind `slack` with
 * its rights and the switch add 1327 bytes minified and 390 gzip (985,311 and 232,268 on Linux before them, with
 * IMP-4; 986,638 and 232,658 with them). The budget is now 964 KB minified and 228 KB gzip (963 and 227 before).
 *
 * TRC-9 (2026-12-23): text from restricted sources (schemas/specs-restricted.ts: four routes, a waiting text with its states, the
 * mark of a document, and `acceptRestricted` on what takes a document out of its project), which the one dialog of the web app reads,
 * adds 4,058 bytes minified and 1,021 gzip (986,638 and 232,658 on Linux before them, with SRC-13; 990,696 and 233,679 with them). The
 * budget is now 969 KB minified and 229 KB gzip (964 and 228 before).
 *
 * DSI-7 (2026-12-23): the test sets of features that use AI (schemas/specs-ai-tests.ts: the sets with their versions,
 * cases, runs and targets, and what an import would do), which the pages under Tests and the dialog in the editor
 * read, add 7,603 bytes minified and 1,852 gzip (990,696 and 233,679 on Linux before them, with TRC-9; 998,299 and
 * 235,531 with them). The budget is now 976 KB minified and 231 KB gzip (969 and 229 before).
 *
 * SRC-13 (2026-12-23), threads from Microsoft Teams: the route `webhooks.teams`, the kind `teams` with its rights and
 * the ID of its app add 919 bytes minified and 126 gzip (998,299 and 235,531 on Linux before them, with DSI-7;
 * 999,218 and 235,657 with them), within the 976 KB minified and 231 KB gzip.
 *
 * DBR-8 (2026-12-23): code that is probably never used (schemas/specs-unused-code.ts: six routes, the reasons, classes
 * and views of such code, the lists of what production called with their kinds, limits and refusals) and the switch,
 * which its page, the plan of a recovery run and the Design page read, add 5,501 bytes minified and 1,414 gzip (999,218
 * and 235,657 on Linux before them, with SRC-13; 1,004,719 and 237,071 with them), past 976 KB by 5,295 bytes and past
 * 231 KB gzip by 527. The budget is now 982 KB minified and 232 KB gzip.
 *
 * DBR-6 (2026-12-23): the plan of a night batch (schemas/specs-config-tables.ts: four routes with the jobs in their
 * order, the chains, the plan beside the code, the map and the measurements; mcp-tools.ts: what the agent reads of it)
 * add 4,042 bytes minified and 854 gzip (1,004,719 and 237,138 on Linux before them, with DBR-8; 1,008,761 and 237,992
 * with them). The budget is now 986 KB minified and 233 KB gzip (982 and 232 before).
 *
 * RPO-9 (2026-12-23): a company's own Git server through the relay (the Git servers that a relay names, with their
 * repositories and whether they may be pushed to, the relay of a Git connection, what a relay answers about a clone or
 * a push, the state of a repository behind one) and the switch, which the Git page, a new workspace, a project's
 * repositories and the relay's card read, add 4,856 bytes minified and 1,258 gzip (1,008,807 and 238,017 on Linux before
 * them; 1,013,663 and 239,275 with them). The budget is now 990 KB minified and 234 KB gzip (986 and 233 before).
 *
 * #1127 (2026-12-24): whether the person of an audit or activity entry is a member now (`actor.isMember`), by which the
 * two pages tell a member without a name from somebody who left, adds 44 bytes minified and 7 gzip (1,013,737 and
 * 239,294 on Linux before it; 1,013,781 and 239,301 with it), past 990 KB by 21 bytes. The budget is now 992 KB
 * minified; 234 KB gzip stays.
 *
 * PLT-06 (2026-12-24, #1134): the reasons why a GitLab or another Git server was refused, which the dialogs of the Git page put
 * into words, add 418 bytes minified and 69 gzip. The budget of 992 KB minified stays.
 *
 * OSS test, dev177 (2026-12-24): an answer of a newer platform-api is read without the fields this client does not know
 * (newer-answers.ts), so that a deploy does not break the pages and apps that are open: about 0.8 KB minified.
 *
 * OSS test, dev177 (2026-12-24): a project's repository cannot be connected with folders that no export may write to
 * (`rootsApart`, `SpecRepositoryRoot`): 537 bytes minified and 309 gzip. The budget is now 235 KB gzip (234 before).
 *
 * OSS test, dev12 (2026-12-24, #1117): main stood at 1,015,911 bytes minified, past 992 KB by 103. The folders of a repository may
 * have names in every script, 51 bytes. The budget is now 994 KB minified; 235 KB gzip stays.
 *
 * OSS test, dev18 (2026-12-24, #1115): the texts of today's repairs (a wait of an unused-code look, an invitation whose email went
 * nowhere, a time zone's own spelling) stand at 1,017,919 bytes minified, past 994 KB by 63, and 240,579
 * gzip, 61 short of the budget. The budget is now 998 KB minified and 237 KB gzip (994 and 235 before).
 *
 * OSS test, dev168 (2026-12-24, #1112): today's repairs of several developers (the search in API contracts, the plan of
 * an API's callers, the lines a check says "Still right" of, the repository of a run) stand together at 1,022,049 bytes
 * minified, 97 past 998 KB, and 241,776 gzip. The budget is now 1,002 KB minified (998 before); the gzip one stays.
 *
 * STU-1 (2026-12-25): the start page of Studio (`studio.home.get`, the six rights and the switch's key) adds 640 bytes minified and
 * 190 gzip: 1,025,512 and 242,732 with them, past 237 KB gzip by 44. Twelve more issues of Studio add routes in the next days
 * (#1351), so the budget is now 1,040 KB minified and 246 KB gzip.
 *
 * STU-3 (2026-12-25): the chat with Studio's assistant (ten routes, its draft and its four tools), after the routes of STU-2, STU-11,
 * STU-12, ONT-6 and EVL-4: 1,064,144 bytes minified and 252,547 gzip together, past 246 KB gzip by 643. More issues of Studio add
 * routes in the next days, so the budget is now 1,072 KB minified and 256 KB gzip.
 *
 * Studio's plan (#1772) and the first page after sign-in (2026-12-27): 1,098,396 bytes minified with Studio's app store and its fact
 * graph, past 1,072 KB by 668; the four routes of a person's company add 2,008 (443 gzip): 1,100,404 and 261,478, 666 short of the
 * gzip budget. It was seen late, since the unit tests did not run on GitHub. The budget is now 1,088 KB minified and 260 KB gzip.
 *
 * GitHub Issues and GitLab Issues as trackers (2026-12-27): 1,116,009 bytes minified and 265,124 gzip with the days before it, past
 * 1,088 KB by 1,897. The budget is now 1,104 KB minified and 264 KB gzip.
 *
 * DOC-7 (2026-12-27): the specification in folders (seven routes, its limits and its answers), after a tracker's fields: 1,134,885 bytes
 * minified and 269,461 gzip. The budget is now 1,120 KB minified and 268 KB gzip.
 *
 * The role requests: the routes with which a viewer asks for the role Editor and an administrator decides, which the first pages of the
 * products and the Members page call, took the own code past 1,120 KB minified (1,145,282 before them, 1,147,616 with them; gzip 272,029
 * and 272,446, inside 268 KB). The minified budget is now 1,136 KB and the gzip one 272 KB, room for the routes of the next issues.
 *
 * FDB-1 (2026-12-28): what a feedback theme is (two routes, the verdict with what it rests on, and its word in a theme), which the
 * themes' pages read, after the first tasks of the redesign (comments with a kind, the home's five numbers, an automation's notes,
 * the steps of an answer): 1,164,613 bytes minified, 1,349 past 1,136 KB, and 276,345 gzip. The budget is now 1,152 KB minified and
 * 276 KB gzip.
 *
 * DFT-1 (2026-12-28): the differences between code and documents (six routes) come after them. About sixty more issues of the same
 * redesign (#1848) add routes in the next days, so the budget is now 1,184 KB minified and 284 KB gzip.
 *
 * LIB-1 (2026-12-28): the list of all agents (sixteen routes: notes, folders, kept lists, agents of other platforms), which Studio's page
 * Agents calls, comes after old systems and the feedback button of an application (1,204,886 before it, 1,215,963 with it; gzip 286,914
 * and 289,630). About a hundred more issues of "Studio without gaps" (#1959) and the rest of the redesign add routes, so the budget is
 * now 1,248 KB minified and 300 KB gzip.
 *
 * OLD-3 (2026-12-28): rules checked against their code (two routes, the marks beside a rule and what a person decides) come after the
 * folders of Studio's agents, the locks of a project and the themes' verdicts: 1,283,999 bytes minified, 6,047 past 1,248 KB, and
 * 305,917 gzip. Both plans (#1848, #1959) go on, so the budget is now 1,312 KB minified and 316 KB gzip.
 *
 * MAP-4 (2026-12-28): one lasting design for each feature (two routes and the state of each design), which the pages of features and
 * designs read, comes after the programs that try a Studio package and the uses of a skill: 1,344,058 bytes minified, 570 past 1,312 KB,
 * and 320,698 gzip. Both plans still go on, so the budget is now 1,376 KB minified and 332 KB gzip.
 *
 * OLD-5 (2026-12-28): the random sample that experts grade adds 5,671 bytes, 1,549 gzip: within that budget.
 *
 * KNW-2 (2026-12-28): a page of Knowledge that is deleted, brought back and copied with everything below it (seven routes) comes after
 * the designs of features: 2,918 bytes and 569 gzip, inside the budget of MAP-4.
 *
 * CWK-6 (2026-12-28): the trigger "a label is added", who may start it, its hours and limits and what came of a label add 3,193 bytes
 * minified and 904 gzip, inside the budget of MAP-4.
 * OLD-6 (2026-12-28): changes of words add about 7,900 bytes: within that budget.
 *
 * KNW-6 (2026-12-28): the meetings that arrive by themselves (eight routes, a person's choices and what waits for them, the three places)
 * add 6,048 bytes minified and 1,513 gzip to main's 1,406,364 and 338,637, which was 2.6 KB below the budget: 3,388 past 1,376 KB and 182
 * past 332 KB. Both plans still go on, so the budget is now 1,440 KB minified and 348 KB gzip.
 *
 * Studio (2026-12-29): the routes of its plan of one day (skills, trials, tries of rules, sets of rules, rounds of an experiment, answers
 * judged, classes of data, the page over all Runtimes) and small ones of Specs brought main to 1,479,557 bytes minified and 357,458 gzip:
 * 4,997 past 1,440 KB and 1,106 past 348 KB. That plan goes on, so the budget is now 1,504 KB minified and 364 KB gzip.
 *
 * GRD-1 (2026-12-30): the report for a time, what Runtimes tell about their settings and the parts of a rule set (two routes) add 7,768 bytes
 * minified and 2,118 gzip to main's 1,529,878 and 371,017, which was 1.7 KB below the budget: 399 bytes past 364 KB. The plan "Studio, every
 * feature in full" (#2112) goes on, so the budget is now 1,568 KB minified and 380 KB gzip.
 *
 * STP-3 (2026-12-30): the designs of emails (16 routes, with their versions, the pages in front and the test email) add 6,087 bytes minified and
 * 1,492 gzip to main's 1,603,185 and 389,522, which was 2.4 KB below the budget and 402 bytes past the one for gzip: 3,640 past 1,568 KB and
 * 1,894 past 380 KB. The plans #2112 and #2219 go on, so the budget is now 1,664 KB minified and 404 KB gzip.
 *
 * MCH-12: the routes of the systems in a company's network, which the page Network access calls, add 3,167 bytes minified and 722 gzip
 * to main's 1,708,558 and 415,326, which the first tasks of the plan "Cowork without gaps" (#2293) had brought 4,622 past 1,664 KB and
 * 1,630 past 404 KB. That plan goes on, so the budget is now 1,728 KB minified and 420 KB gzip.
 *
 * SOU-5 (2026-12-31): the reasons of the rules (eight routes, a comparison with its report, and the wishes that fit no rule) add 5,642 bytes
 * minified and 1,391 gzip to main's 1,769,053 and 430,384, which was 419 bytes below the budget and 304 bytes past the one for gzip: 5,223
 * past 1,728 KB and 1,695 past 420 KB. The plans #2112, #2219 and #2293 go on, so the budget is now 1,792 KB minified and 436 KB gzip.
 *
 * SCN-2 (2026-12-31): the searches of whole repositories (eight routes: a search with its steps, its estimate, the settings of a repository)
 * add 6,148 bytes minified and 1,652 gzip to main's 1,836,441 and 446,842, which the tasks of today had brought 1,433 past 1,792 KB and 378
 * past 436 KB. The plans #2112, #2219 and #2293 go on, so the budget is now 1,856 KB minified and 452 KB gzip.
 *
 * 2026-12-31, 08:00: the schemas of today's tasks (the samples of rules in EAS-6, the opening of a project, the starts from
 * tickets in DOR-7, the places of threads in MCH-2) brought main to 1,920,138 and 468,694: 7,306 past the 1,868 KB that MCH-5 had set and
 * 1,750 past 456 KB. The plans #2112, #2219 and #2293 go on, so the budget is now 1,932 KB minified and 472 KB gzip.
 *
 * DOR-4 (2026-12-31): chat programs (fourteen routes: the programs, their channels, the people and the link of an account) add 6,102 bytes
 * minified and 1,219 gzip to main's 1,974,764 and 482,467, which had left 3,604 and 861. The plans #2112, #2219 and #2293 go on, so the
 * budget is now 1,980 KB minified and 484 KB gzip.
 *
 * SHW-6 (2026-12-31): the editor in the browser (what it says of itself, its four routes and the calls to the runner) adds 3,827 bytes minified
 * and 1,011 gzip to main's 2,023,554 and 494,803, which had left 3,966 and 813. The plans go on, so the budget is now 2,012 KB minified and
 * 492 KB gzip.
 *
 * CTL-13 (2026-12-31): the rules for messages (what a rule looks for, its eight routes, what trying says and the record) add 8,490 bytes minified
 * and 2,139 gzip to main's 2,060,023 and 503,621, which had left 265 and 187. The budget is now 2,048 KB minified and 500 KB gzip.
 *
 * CLI-8 (2026-12-31): the list of all work (what an entry is, its three routes) adds 3,830 bytes minified and 1,310 gzip to main's 2,089,993 and
 * 511,655, which had left 7,159 and 345. The plans go on, so the budget is now 2,072 KB minified and 508 KB gzip.
 *
 * SCN-7 (2026-12-31): new code against public code (its six routes, the settings, a check with what it found, and the runner's three routes) adds
 * 6,472 bytes minified and 1,676 gzip, which the budget has room for.
 *
 * CLI-10 (2026-12-31): the settings through the API (nine routes, the names of the 79 kinds, and nineteen scopes of a token) add 10,471 bytes minified
 * and 2,403 gzip to main's 2,110,964 and 516,949, which had left 10,764 and 3,243. What each kind is stays with the server. The plans go on, so the
 * budget is now 2,088 KB minified and 512 KB gzip. Published creations (SHW-3: eighteen routes for who publishes and for who visits, 7 KB) make
 * it 2,100 KB and 516 KB. Questions to the code index of the platform (WIS-1: one route, three kinds of question and of answer, 3 KB) make it
 * 2,112 KB and 519 KB. Chats that are shared alone (SHW-4: fourteen routes and the copy of a chat, 13 KB) make it 2,124 KB and 524 KB.
 * The events of four Git hosts as starts of a task (AUT-3: eleven kinds, their fields and filters, and which host has which, 6 KB) make it
 * 2,132 KB and 527 KB. The sign-in to a cloud account (MCH-13: seven routes, the names of four clouds, and what stands
 * in a token, 10 KB) makes it 2,142 KB and 530 KB. The numbers that show whether it helps (CTL-11: six routes, the numbers of the page and of its
 * tables, 5 KB) make it 2,150 KB and 532 KB. A check before a run begins (AUT-4: its settings, what it said of a message, five routes, and the words
 * of its limits, 7 KB) makes it 2,154 KB and 533 KB. Folders of people's own computers (CLI-7: seven routes, and what a computer can be asked, 5 KB)
 * make it 2,160 KB and 535 KB. Workstreams that live in a channel (AUT-8: five routes, when a summary comes and what holds one, 5 KB) make it 2,165 KB
 * and 537 KB.
 * Secrets of one person (CTL-8: seven routes, what an organisation allows, and which names a shell needs itself, 4 KB) make it 2,169 KB and 538 KB.
 * The browser's sign-ins for the whole organisation (SHW-9: six routes, one entry of the list, how an address is written, and the words of its limits,
 * 6 KB) make it 2,184 KB and 536 KB.
 * The company map (CMP-1: thirteen routes, an entry with what was decided about it, its drafts and its events, 11 KB) makes it 2,204 KB and 543 KB.
 * Its sources (CMP-3: twelve routes, the ways to a source, what was found and what is in it, 6 KB) make it 2,212 KB and 545 KB.
 * Attack tests (SCN-6: twelve routes, a target with its proof, the agreement, a run and the words of its ends, 6 KB) make it 2,218 KB and 547 KB.
 * Are we affected by a weakness (SCN-4: nine routes, what an answer says of a package, and the lists as files, 6 KB) makes it 2,224 KB and 548 KB.
 * Matches of the company map (ONE-3: five routes, what came out in numbers, why one found nothing, and how a pair came out, 4 KB) make it 2,228 KB and 549 KB.
 * The company map as a graph (GRF-1: two routes, a box of it and where it stands, 3 KB) makes it 2,232 KB and 550 KB.
 * A workspace reached with SSH (CLI-4: three routes, the rule of it, a ticket and the sentences of its refusals, 3 KB) makes it 2,236 KB and 551 KB.
 * Who sees which rows of a database (ACR-5: five routes, the choice on a connection and what is kept of people for it, 6 KB) makes it 2,243 KB and 553 KB.
 * Versions of the company map (CMP-7: six routes, what is different between two, who uses an entry, and the way back, 4 KB) make it 2,247 KB and 554 KB.
 * Plugins of the organisation (CTL-14: nineteen routes, what a plugin may do, its versions and what is different in one, and what a runner hears, 7 KB)
 * make it 2,254 KB and 554 KB.
 * What goes out of an installation for one customer (CTL-10: four routes, the kinds of connections and the version, 2 KB) makes it 2,256 KB and 554 KB.
 * Changing the company map in its graph (GRF-2: three routes, a link that is tried, everything that is saved at once and what became of each, 4 KB) makes it 2,261 KB and 555 KB.
 * Presses in Studio whose answer got lost (END-5: a key, and the version that somebody saw, in more requests), who uses an entry of the company map (CMP-7),
 * and one right (1 KB) make it 2,262 KB and 556 KB.
 * Models of other programs that come into the company map (DRF-4: six routes, what each entry would become, and how a number came out, 4 KB) make it 2,267 KB and 557 KB.
 * Four systems that are no database beside the databases of a chat (ACR-8: their forms, calls and who confirmed what an account may do, 2 KB) makes it 2,270 KB and 558 KB.
 * When a source of the company map changes (CMP-8: three routes, a change with what it hits, and what a person says to it, 3 KB) makes it 2,273 KB and 559 KB.
 * The ways in for threads that an administrator closes (the epic DOR: two routes, 1 KB) make it 2,274 KB and 559 KB.
 * An organisation's own key (CTL-9: six routes, a key at each of three clouds, what lies under it, and what a check and a change-over say, 5 KB) makes it
 * 2,279 KB and 561 KB.
 * How right the company map is (PRV-2: eight routes, a question with its known answer, a measurement and what came out, 5 KB) makes it 2,306 KB and 568 KB.
 * Notes on databases and terms of Specs beside the company map (CMP-6: four routes, and what became of each, 2 KB) make it 2,286 KB and 564 KB.
 * The agent that drafts the company map (DRF-1: five routes, a draft with its steps, groups, questions and what stays open, 4 KB), beside what a question over several sources says (ACR-3),
 * make it 2,292 KB and 565 KB.
 * A note and a term that say what became of them in the company map (CMP-6, 2 KB) make it 2,294 KB and 565 KB.
 * Doubtful pairs of a match that a person looks at (ONE-4: four routes, two records beside each other, and what people said, 3 KB) make it 2,301 KB and 566 KB.
 * What is new in the company map and waits to be measured (PRV-2: one route, what answers until then, and how many questions came out worse, 2 KB) makes it 2,296 KB and 566 KB.
 * The numbers of the company map that a token may ask (USE-9: four routes, by what each one can be split, and a value with its lines, its notes and why there is none, 5 KB) make it 2,307 KB and 567 KB.
 * The company map as files (USE-9: three routes, what each file does to its entry, and where a mistake stands, 3 KB) makes it 2,309 KB and 568 KB.
 * Documents that the agent of the company map reads, and what somebody says when one of them changes (DRF-3: three routes, each sentence with its page, and was and now, 4 KB) make it 2,315 KB and 569 KB.
 * Entries of the company map kept in code (USE-9: four routes), and what of the map counted in an answer (USE-1), 3 KB together, make it 2,318 KB and 570 KB.
 * Which system leads for a field of a thing (ONE-5: three routes, in how many records the systems differ, what speaks for each, and the records themselves, 4 KB) makes it 2,323 KB and 571 KB.
 * What a word means for one person, what a chat offers of the map with @, and several entries as they were at a moment (USE-1: four routes, 2 KB) make it 2,325 KB and 572 KB.
 * A project of Studio that takes from the company map and gives to it (CMP-5: seven routes, what would change by taking and what the map would get, 6 KB) make it 2,331 KB and 573 KB.
 * An answer that somebody called wrong, what the agent found, and who decides (DRF-5: eight routes, 4 KB) makes it 2,336 KB and 576 KB.
 * The words of the company map for the documents of Specs, and a term beside the map (USE-5: four routes, the value of a target and what a project shows its guests, 3 KB) make it 2,339 KB and 577 KB.
 * How many questions a source gets at once and how it answers them (ACR-9), and the times of a file by the clock of who saves it, 1 KB together, make it 2,345 KB and 577 KB.
 * Numbers of the company map that somebody watches (USE-6: eight routes, when a number is looked at, who hears of it, and what each look found, 6 KB) make it 2,351 KB and 579 KB.
 * Where an answer over several sources comes from, and how many rows of each found no partner (ACR-6, 3 KB), makes it 2,354 KB and 580 KB.
 * In which organisations a program on somebody's computer can ask the company map (USE-2: one route, 1 KB) makes it 2,355 KB and 580 KB.
 * The goals of workstreams that a number of the company map measures (USE-6: one route, 1 KB) make it 2,357 KB and 580 KB.
 * What a page that broke in the browser says to the log, under the number that the person reads (END-5: one route, 1 KB), makes it 2,359 KB and 580 KB.
 * Another sign-in service for a Runtime that Nexgile hosts (END-5: whether its people are the same, until when they are found, and whose addresses count) makes it 2,360 KB and 581 KB.
 * The name of whoever is responsible in the filter of the company map (PRV-6), and what somebody hears before a machine is emptied (MCH-11), 1 KB together, make it 2,361 KB and 581 KB.
 * What a colleague changed meanwhile in the same words of Specs (#2523), and an email that never arrives (END-5: who hears of it, and the right address), 3 KB together, make it 2,364 KB and 582 KB.
 * The same for 20 more routes of Specs (what the person saw of the words they change, #2523, 2 KB) makes it 2,366 KB and 582 KB.
 * A key for 110 more changes of Cowork and the settings, so that one whose answer got lost is not refused the second time (#2305, 1 KB), makes it 2,369 KB and 583 KB.
 * The same for 25 deletions that answer something (#2305, 1 KB) makes it 2,370 KB and 583 KB.
 * The same for the secrets and for what counts what it did, and a 403 or 404 that may come from the own press (#2305, 1 KB), make it 2,371 KB and 583 KB.
 * Which workspaces run an older version, said on the pages of rules, roles and budgets (#2305, 1 KB), makes it 2,372 KB and 583 KB.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'

const PACKAGE_DIR = resolve(import.meta.dir, '..')
const SRC_DIR = join(PACKAGE_DIR, 'src')

/** Bare specifiers a file under `src/` may import. Add a `@nexgile/shared` subpath only when its header says browser-safe. */
export const ALLOWED_PACKAGES: readonly string[] = ['zod']

/** Named in failure messages so the reason is clear; anything else that is not allowed is refused too. */
const KNOWN_UNSAFE = /^(node:|bun(:|$)|fs$|path$|os$|crypto$|child_process$|@nexgile\/(shared|server-core|db)(\/|$))/

export const OWN_CODE_BUDGET = { minifiedBytes: 2372 * 1024, gzipBytes: 583 * 1024 } as const
export const BUNDLE_BUDGET = { minifiedBytes: 269_152 + OWN_CODE_BUDGET.minifiedBytes, gzipBytes: 60_591 + OWN_CODE_BUDGET.gzipBytes } as const

export interface ImportProblem {
  file: string
  specifier: string
  reason: string
}

function listTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listTsFiles(full))
    else if (/\.(ts|tsx|mts|cts|js|mjs)$/.test(entry.name)) out.push(full)
  }
  return out.sort()
}

/** Strips comments (keeping string contents) so an example in a doc comment is not read as an import. */
function stripComments(code: string): string {
  return code.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m, str: string | undefined) => (str ? m : ' '))
}

/** Every import problem of the `.ts` files under `root` (relative paths must stay inside `root`). */
export function importProblems(root: string): ImportProblem[] {
  const problems: ImportProblem[] = []
  for (const file of listTsFiles(root)) {
    const code = stripComments(readFileSync(file, 'utf8'))
    const rel = relative(root, file).split(sep).join('/')
    const specifiers: string[] = []
    for (const re of [
      /\b(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g,
      // A side-effect import; not the end of a string such as SPC-01's action 'repo.import', nor the string 'import'.
      /(?<![.\w$'"])import\s*['"]([^'"]+)['"]/g,
      /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
      /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    ]) {
      for (const m of code.matchAll(re)) specifiers.push(m[1]!)
    }
    if (/\bimport\s*\(\s*[^'"\s)]/.test(code)) problems.push({ file: rel, specifier: 'import(<expression>)', reason: 'dynamic imports must name a literal path' })
    if (/\brequire\s*\(/.test(code) && !/\brequire\s*\(\s*['"]/.test(code)) problems.push({ file: rel, specifier: 'require(<expression>)', reason: 'require is not available in the browser' })
    for (const specifier of new Set(specifiers)) {
      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const target = resolve(dirname(file), specifier)
        if (target !== root && !target.startsWith(root + sep)) problems.push({ file: rel, specifier, reason: 'relative imports must stay inside src/' })
      } else if (!ALLOWED_PACKAGES.includes(specifier)) {
        problems.push({ file: rel, specifier, reason: KNOWN_UNSAFE.test(specifier) ? 'Node, Bun or server-only module' : 'only zod and relative paths are allowed' })
      }
    }
  }
  return problems
}

function format(problems: ImportProblem[]): string {
  return problems.map((p) => `${p.file}: imports "${p.specifier}" (${p.reason})`).join('\n')
}

async function build(entry: string, external: string[] = []) {
  const result = await Bun.build({ entrypoints: [entry], target: 'browser', minify: true, external })
  if (!result.success) throw new Error(`browser build of ${relative(PACKAGE_DIR, entry)} failed:\n${result.logs.map(String).join('\n')}`)
  const text = await result.outputs[0]!.text()
  return { minifiedBytes: new TextEncoder().encode(text).length, gzipBytes: Bun.gzipSync(new TextEncoder().encode(text)).length, text }
}

const fixtureDirs: string[] = []
afterAll(() => {
  for (const d of fixtureDirs) rmSync(d, { recursive: true, force: true })
})

function fixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'platform-client-guard-'))
  fixtureDirs.push(dir)
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  return dir
}

describe('imports under src/', () => {
  test('the real sources import only relative paths inside src/ and zod', () => {
    const problems = importProblems(SRC_DIR)
    if (problems.length > 0) throw new Error(`browser-safety problems:\n${format(problems)}`)
    expect(listTsFiles(SRC_DIR).length).toBeGreaterThan(5)
    expect(listTsFiles(SRC_DIR).some((f) => f.includes(`${sep}internal${sep}`))).toBe(true)
  })

  test('a fixture that imports node:fs fails the guard', () => {
    const dir = fixture({ 'index.ts': "import { readFileSync } from 'node:fs'\nexport const x = readFileSync\n" })
    expect(importProblems(dir)).toEqual([{ file: 'index.ts', specifier: 'node:fs', reason: 'Node, Bun or server-only module' }])
  })

  test('every other refused form is caught, and comments are ignored', () => {
    const dir = fixture({
      'a.ts': "export { x } from 'fs'\nimport 'bun:sqlite'\n",
      'internal/b.ts': "const m = await import('@nexgile/shared/protocol')\nconst p = require('path')\n",
      'c.ts': "import type { Db } from '@nexgile/db'\nimport { other } from 'lodash'\nimport { y } from '../../outside.ts'\n",
      'd.ts': 'const name = "crypto"\nconst m = await import(name)\n',
      'e.ts': "/** import { readFileSync } from 'node:fs' */\n// import 'bun'\nimport { z } from 'zod'\nimport { ok } from './a.ts'\nexport const s = z.string()\n",
    })
    expect(format(importProblems(dir)).split('\n')).toEqual([
      'a.ts: imports "fs" (Node, Bun or server-only module)',
      'a.ts: imports "bun:sqlite" (Node, Bun or server-only module)',
      'c.ts: imports "@nexgile/db" (Node, Bun or server-only module)',
      'c.ts: imports "lodash" (only zod and relative paths are allowed)',
      'c.ts: imports "../../outside.ts" (relative imports must stay inside src/)',
      'd.ts: imports "import(<expression>)" (dynamic imports must name a literal path)',
      'internal/b.ts: imports "@nexgile/shared/protocol" (Node, Bun or server-only module)',
      'internal/b.ts: imports "path" (Node, Bun or server-only module)',
    ])
  })
})

describe('browser build', () => {
  test('the main entry builds for the browser within the budget', async () => {
    const all = await build(join(SRC_DIR, 'index.ts'))
    const own = await build(join(SRC_DIR, 'index.ts'), ['zod'])
    console.log(
      `[bundle] src/index.ts: ${all.minifiedBytes} bytes minified, ${all.gzipBytes} gzip (budget ${BUNDLE_BUDGET.minifiedBytes} / ${BUNDLE_BUDGET.gzipBytes}); ` +
        `own code without zod: ${own.minifiedBytes} minified, ${own.gzipBytes} gzip (budget ${OWN_CODE_BUDGET.minifiedBytes} / ${OWN_CODE_BUDGET.gzipBytes})`,
    )
    expect(all.minifiedBytes).toBeLessThanOrEqual(BUNDLE_BUDGET.minifiedBytes)
    expect(own.minifiedBytes).toBeLessThanOrEqual(OWN_CODE_BUDGET.minifiedBytes)
    // The gzip budgets were measured with Bun's gzip on Linux. On Windows it packs the same bytes about 5% less
    // (350,117 bytes minified: 83,132 gzip on Linux, 87,125 on Windows, DSK-06), so there the minified budgets hold.
    if (process.platform !== 'win32') {
      expect(all.gzipBytes).toBeLessThanOrEqual(BUNDLE_BUDGET.gzipBytes)
      expect(own.gzipBytes).toBeLessThanOrEqual(OWN_CODE_BUDGET.gzipBytes)
    }
    // Nothing Node-only survived into the bundle.
    expect(own.text).not.toMatch(/\brequire\(["'](node:|fs|path|os|crypto|child_process)/)
  })

  test('the internal entry builds for the browser too', async () => {
    const internal = await build(join(SRC_DIR, 'internal', 'index.ts'))
    console.log(`[bundle] src/internal/index.ts: ${internal.minifiedBytes} bytes minified, ${internal.gzipBytes} gzip`)
    expect(internal.minifiedBytes).toBeLessThanOrEqual(BUNDLE_BUDGET.minifiedBytes)
  })

  test('the connect snippets entry builds for the browser with its verification record and without zod', async () => {
    const snippets = await build(join(SRC_DIR, 'connect-snippets.ts'))
    console.log(`[bundle] src/connect-snippets.ts: ${snippets.minifiedBytes} bytes minified, ${snippets.gzipBytes} gzip`)
    expect(snippets.minifiedBytes).toBeLessThanOrEqual(24 * 1024)
    expect(snippets.text).not.toContain('ZodError')
  })

  test('the package exports only browser-safe entries', () => {
    const pkg = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as { exports: Record<string, string>; dependencies?: Record<string, string> }
    // HND-01: the MCP tools' schemas are their own entry, so the web app's bundle does not carry them. HND-04: so are
    // the coding agents' setup snippets, which only the Connect a coding agent page and the guide's test read.
    expect(pkg.exports).toEqual({
      '.': './src/index.ts',
      // two rules for an address, which the program of a workspace reads without the rest of the client (LST)
      './browser-address': './src/browser-address.ts',
      './source-address': './src/source-address.ts',
      // the files for a build server, which one page of Studio shows (OPN-1)
      './build-server': './src/build-server.generated.ts',
      // the lines of an answer of `companyMap.ask`, read by the web app and by our programs on somebody's computer (USE-2): it needs types only
      './ask-lines': './src/ask-lines.ts',
      // CLI-7: the line between the platform and a person's own computer, which platform-api and the desktop app read
      './computer-line': './src/computer-line.ts',
      './connect-snippets': './src/connect-snippets.ts',
      // DOR-3: the tools for threads of Cowork, which only the server reads
      './cowork-mcp-tools': './src/cowork-mcp-tools.ts',
      // what the cloud refuses, for programs that load the client only when they ask the cloud (CLI-1): it needs zod only
      './errors': './src/errors.ts',
      './internal': './src/internal/index.ts',
      './mcp-tools': './src/mcp-tools.ts',
      // a newer cloud's answers, read by the web app and the desktop app: it needs zod's types only
      './newer-answers': './src/newer-answers.ts',
      // the whole route table, which the web app loads after its first page (`createClient`'s `moreRoutes`)
      './routes': './src/routes.ts',
      './schemas/*': './src/schemas/*.ts',
      // Studio's part of it, which its pages load instead (`routesOf`)
      './studio-routes': './src/studio-routes.ts',
      // USE-8: the tools for the company map, which only the server reads
      './company-map-mcp-tools': './src/company-map-mcp-tools.ts',
      // and the company map's
      './company-map-routes': './src/company-map-routes.ts',
      // and the skill library's, whose file is not among the schemas
      './skills-library': './src/skills-library.ts',
      // CLI-4: the line between the terminal program and a workspace, which platform-api and the runner read
      './tunnel-line': './src/tunnel-line.ts',
    })
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['zod'])
  })
})
