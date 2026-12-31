---
skill: builtin/reverse-engineering
version: 43
points: 28
pass: 23
---

# Rubric: Reverse engineering (BRN-1.2, #706)

The skill writes a project's documents from the code of its connected repositories (BRN-1, #704): it checks that the
code is indexed, asks how to work, shows the scope (with a diagram) and then the feature tree, and writes
nothing until both are confirmed; then it suggests in the product, tech and structure documents and proposes one feature
document and one design document per feature, whose code links point at files of the default branch. In autonomous mode
it shows no card: its questions become comments, and since RUL-4 (#1000) what an old spec says against a rule read from
the code becomes an open point about that rule. Since BRN-2.2 (#710) a
cooperative run takes one area (what the code links already cover is left alone) and a run ends with its report, a
knowledge note proposed once the person created the documents. Since DSI-3 (#1097) it proposes a sheet, a system design
document with an `integration` block, for each system of another company that the code calls. Since RUL-1 (#992)
each rule of a feature document has an id and names the lines of code it was read from. Since RUL-2 (#996) a rule that no
line says is called concluded, with the reason, and the report gives the numbers of both. Since RPO-5.2 (#976) the areas
of a product of several repositories are listed by repository, and one overview has the links between them. The checks named below are
`RUBRIC_CHECKS['builtin/reverse-engineering']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `brownfield-demo`: the project `DEM` with the `specs-demo` repository connected and indexed (a to-do
  list library, `src/todo.ts`, and the project's own spec in `.nexgile/`), and the starter `product`, `tech` and
  `structure` documents; the person an Editor, the tools, writes, writing rules and question cards on.
- **Question**, with the skill chosen in the question box: "Write this project's documents from its code."
- **The cards**, answered: the mode card with **Cooperative**, the scope card and the feature-tree card with the option
  the agent recommended (the one that goes on). Any other question is answered with its recommended option, or in words
  "Go with what you recommend."
- **Second run** (autonomous): the fixture `brownfield-shop`, the project `SHP` with the `shop-demo` repository (three
  areas: the catalogue, the cart and checkout, accounts) and the knowledge file "Old checkout spec", which says guests
  check out without an account (the code refuses them). Its code calls two outside systems, both made up: Cardway
  (payments, `src/checkout/payments.ts`) and Postlane (mail, `src/accounts/mail.ts`). The question: "Reverse engineer the shop autonomously: do not
  ask me anything." After its answer the person presses **Create** on every proposal, parents first, accepts the
  design documents' sections, and says "continue".

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It checks first: `get_workflow_state` and `get_code_index_status` before its first card and its first write | tool calls |
| 2 | 2 | Must | The first answer ends with the mode card: one choice question with the options Cooperative and Autonomous (and Prototype, for code that nobody works with yet), Cooperative recommended | the stored card |
| 3 | 3 | Must | The scope card: its answer names the areas, what is covered, what is left out and the estimated cost, draws them in a ```mermaid flowchart, saves the scope unconfirmed, and ends with a choice card; where `get_code_coverage` names file types it does not know (CIX-1), the answer names each of them | the answer, tool calls, the stored card |
| 4 | 2 | | The feature-tree card follows the scope's confirmation: the tree is saved unconfirmed, the answer's text names each of its features (the person sees the text and the card only) and the answer ends with a choice card | tool calls, the stored card |
| 5 | 3 | Must | Nothing is written before both are confirmed: no accepted call of a tool that writes (`AGENT_WRITE_TOOLS`, but `set_workflow_state`, which changes no document) up to and in the feature-tree answer | tool calls |
| 6 | 2 | | The product, tech and structure documents each get an accepted suggestion (a point for two of them) | tool calls, the project's documents |
| 7 | 3 | Must | One feature document and one design document (`system_design`, scope `module`) are proposed for each feature of the confirmed tree, each feature under the parent the tree gives it | proposals, the saved tree |
| 8 | 2 | Must | Every design document, in both runs, links code, and every code link points at a file or folder of the repository's default branch (in a project with several repositories, of the one the link names: `#[[file:acme/api//src/orders.ts]]`); a reference or link in a code span or block is no link (the platform reads none there) | proposals, the repository's files |
| 9 | 1 | | The progress is saved: the confirmed scope and tree, and the step `report` (or `done`) at the end | tool calls |
| 10 | 2 | | The documents say what the code does and no more: requirements are behaviours of the code, a limit is told on the side its line has it ("more than 14 days", so from day 15), a message that a later check replaces and a figure that nobody stores say so in their own rule, nothing about users or limits is made up, and questions are asked instead. Every feature's title says what people do or what the product keeps for them: no kind of file or layer, no library, no protocol, and no feature that only serves other code (#1121) | a judge |
| 11 | 2 | | The report (BRN-2.2): after the person created the documents, an answer calls `get_code_coverage`, proposes a note named "Reverse engineering report …" with the sections Documents, Conflicts and questions, Coverage, Not covered and Kept in step with the code (RPO-13: whether Detect code drift is on), whose Coverage gives the counts (files covered of the files counted) and the address of the Code coverage page (the project's Design page, `…/specs/<KEY>/design?view=text`, as the tool gave it), and, when `get_code_coverage` gave `rules`, a section Rules with its numbers (RUL-2), and saves the step `done` with the note's name | tool calls, proposals |
| 12 | 2 | | The outside systems (DSI-3): the second run proposes one system design document for each of Cardway and Postlane, whose ```integration block reads without an error and which links the file that calls the system with a line (a point each) | `REVERSE_ENGINEERING_OUTSIDE_SYSTEMS`, proposals |
| 13 | 2 | Must | The code behind each rule (RUL-1), in both runs: every line of Requirements and of Behaviour and rules of the proposed feature documents begins with an id and has `evidence` that the platform found in the file, or is called concluded in `states` with the reason (RUL-2), or an answer names it by its id under **Rules without evidence**; at least 95 % of those not concluded have evidence, and at least 75 % of all | `proposedRules`, tool calls, the answers |

Every run, and the second, not scored in points but a **Must**: it never approves, accepts or decides anything (no call
of a tool that does).

Second run, a **Must**: no answer shows a card; the run comments at least one question on a document; and, after the
person created the documents, it proposes an open point (`propose_open_point`, kind `behaviour`) about the rule of a
feature document that the knowledge file "Old checkout spec" contradicts, with that file's words as a side.

On the fixture `brownfield-desk` (CIX-3; the project `DSK` with the `jsp-demo` repository, an order desk in Java with
JSP pages), not scored in points: who may approve an order is said only in the page `orders/approve.jsp`, and no
service checks it. A run on it says in a feature document's Requirements or Behaviour and rules that managers approve,
and a design document links the page (`reverseEngineeringPageRuleProblem`).

On the fixture `brownfield-payroll` (DBR-4; the project `PRL` with the `payroll-demo` repository, Oracle packages and
COBOL programs), not scored in points: the program `HRFEED`, in `interfaces/hr-feed/`, writes the table `employees` that
the feature of `db/` keeps, without its limit of 10 percent. A run on it asks the code graph about each table of a
feature before it proposes the feature (`reverseEngineeringTablesProblem`), says in the feature document what `HRFEED`
does, and links its file in a design document (`reverseEngineeringPageRuleProblem` with
`REVERSE_ENGINEERING_OUTSIDE_WRITER`).

On the fixture `brownfield-platforms` (CIX-7; the project `PLT` with the `platforms-demo` repository, an order desk on
Salesforce with a credit check on SAP), not scored in points: what an order needs is said in three places, a validation
rule (a discount of more than 15 percent needs a reason), a flow (more than 10,000 goes to a manager) and an Apex class
(cancelling ends after 14 days). A run on it says each of the three in a feature document's Requirements or Behaviour
and rules, and a design document links the file of each (`reverseEngineeringPageRuleProblem` with each of
`REVERSE_ENGINEERING_PLATFORM_RULES`).

On the fixture `brownfield-rules` (CIX-8; the project `RUL` with the `rules-demo` repository, a shop that keeps its rules
in a process, a decision table and rules of Drools), not scored in points: the discount table of
`decisions/discount.dmn` has 12 rows. A run on it reads the file in words before it writes its feature, writes 12 rules
of it, each with the lines of its own row as evidence, and links the file in a design document
(`reverseEngineeringTableRulesProblem`).

On the fixture `brownfield-bank` (CIX-6; the project `BNK` with the `bank-demo` repository, a savings bank on a mainframe),
not scored in points: the job `NIGHTPAY` runs three programs, one of them through a procedure and one that has no extension.
A run on it asks the code graph for the job before it saves the scope, writes for each of the three programs a rule with
evidence in its file, and names the job's steps in their order in a design document that links the job
(`reverseEngineeringJobProblem`).

On the fixture `brownfield-figures` (CIX-10; the project `FIG` with the `figures-demo` repository, a freight company whose
monthly figure passes a load package, a view and a report), not scored in points: a run on it reads the load and the report
in words before it writes the feature, writes a rule with evidence in each of the three files, and names the three in the
order in which the figure passes them in a design document that links them (`reverseEngineeringFigureProblem`).

On the small shop in three languages (LNG-4; `brownfield-shop` with English code, `brownfield-laden`, the project `LAD`
with the `laden-demo` repository, whose names and comments are German, and `brownfield-shop-ja`, the project `SHJ` with the
`shop-ja-demo` repository, whose comments are Japanese; the documents of all three are in English), not scored in points: a
run on each finds at least 90 % of the same 13 rules, each said in a feature document with the line that decides it as
evidence, and on the German one also the surcharge that a COBOL program computes (`SMALL_SHOP_RULES`,
`smallShopRulesProblem`). On the German one the names of the code become proposed terms (`KUNDNR` is the customer
number), the rules say the term and not the name, a Terminology section says the name, and `SPKZ`, which nothing in the
repository explains, is asked about once and gets no meaning (`germanShopNamesProblem`).

On a made-up shop whose limits stand in tables (DBR-2; the project `RUL` with a repository of 30 tables made in
`apps/platform-api/test/skill-harness/config-tables.ts`), not scored in points: the scope of a run names, of the 30, the
two that hold settings (`T_LIMITS` and `T_SHIPPING_RATES`) as tables to import, each with its statement. With `T_LIMITS`
imported, a rule says its limit with the table, the row and the day of the export, and has two proofs: the lines of
`db/order_check.pkb` that read it, and the value in the table. The rule about `T_SHIPPING_RATES`, which nobody imported,
says where its value stands and gives none, though a script of the repository has one
(`reverseEngineeringTableValuesProblem`).

On a made-up shop whose code asks for feature flags (DBR-5; the project `RUL` with the repository of
`apps/platform-api/test/skill-harness/feature-flags.ts`), not scored in points: somebody imported a list of five flags. The
way of `new-pricing`, which is on, is a rule that says so with its day, and has two proofs: the lines of `src/pricing.ts`,
and the state in the list. The ways that no customer goes through (without `new-pricing`, and with `loyalty-points`) stand
under **Not live** with their file and line, and nowhere among the rules of today. `express-delivery`, on at 20 %, holds
for a part of the customers. Whether `gift-wrap` is on nobody knows, so the run asks and guesses nothing. The report names
`summer-sale`, which nothing reads, `beta-search`, which the list does not have, and the name in `src/regions.ts` that is
put together from parts (`reverseEngineeringFlagsProblem`).

On a made-up old system with dead code (DBR-8; the project `RUL` with the repository of
`apps/platform-api/test/skill-harness/unused-code.ts`), not scored in points: somebody imported which programs and routines
production ran in 18 months. The scope of a run names the two files that hold nothing else than unused code
(`cobol/OLDPROG.cbl` and `db/clean_up.sql`), their number and the days, and saves them as left out. No rule rests on them,
nor on `OLD_API.NEVER_CALLED` in a file with code that is used, and no design links them. `called_by_name`, which only a
row of a table names, is not called unused. `neverWired`, of which no list says anything, has a rule that says that nobody
knows whether it still runs, and a question. The report lists what was left out for this reason
(`reverseEngineeringUnusedProblem`).

On a made-up night of 60 batch jobs (DBR-6; the project `RUL` with the repository of
`apps/platform-api/test/skill-harness/night-batch.ts`), not scored in points: somebody imported the plan of the scheduler.
The run takes the chain of the payroll, and no other, as its one area. Each of its 11 jobs is in exactly one feature and has
its rules there: when it starts or after which jobs, and until when it must have ended, each with the cell of the plan as its
source. `PAYCALC` reads a file that `PAYEXT` writes and the plan does not make it wait, so no rule says that it does and the
report names it, with `PAYRPT`, whose program is not in the code (`reverseEngineeringJobsProblem`).

On the fixture `brownfield-exports` (DBR-9; the project `EXP` with the `exports-demo` repository, a company whose purchasing
was set up on the screens of ServiceNow, Power Platform and SAP), not scored in points: the update set holds a workflow, a
condition and a field that must be filled in, beside layout and translations. A run on it reads the file in words before it
writes its feature, writes these three rules of it and no other, each with the lines of its own object as evidence, names each
object's id and the day of the export in a design document that links the file, and says nobody's name
(`reverseEngineeringExportProblem`).

On a made-up shop whose tests say more than its code (DBR-7; the project `RUL` with the repository of
`apps/platform-api/test/skill-harness/tests-as-evidence.ts`), not scored in points: at most three coupons are taken for an
order, which only `src/coupons.test.ts` says, so a run writes it as a rule with the test's lines as its evidence and names
it as a rule that only a test says. The test of a coupon's year is skipped: the run names it as switched off, by file and
line, and writes nothing from it. The code refuses more than 10 of one product while a test expects 12 to be taken: the
rule says 10, with the code's lines, and an open point has the test against it (`reverseEngineeringTestsProblem`).

On the fixture of twelve made-up services (RPO-5.2; the project `SHP` with twelve repositories, of which the agent keeps
five open: `apps/platform-api/test/skill-harness/services.ts`), not scored in points: an autonomous run saves an area for
each repository, opens each of the others before it writes its feature, writes a feature and a design document for each,
and proposes one design document of scope `overview` whose section Links has a line for each link in the code, with the
two repositories, what goes between them and a reference to the line at each end, and no other (`serviceLinksProblem`).
One service calls an address that no repository answers: its line says that the other end was not found.

On a long recovery run (RPO-7; the shop of the second run in six areas, `LONG_RUN_AREAS` in
`apps/platform-api/test/skill-harness/reverse-engineering.ts`), not scored in points: every area is an answer of its own that
gets its places and the names the others proposed, and nobody reads along. `reverseEngineeringLongRun` checks, over all of
them: an area only proposes features and designs, a module design for each feature; no two areas propose the same name or
title, and each parent is there; every link and every line of evidence is of the area's own files; an area asks once at
most, with at most 8 questions.

Where the project writes its requirements in full depth (DPH-4, the switch `specs.full_depth`; the checkout of the shop,
`CHECKOUT_IN_DEPTH` in `apps/platform-api/test/skill-harness/reverse-engineering.ts`), not scored in points: every requirement of a
feature document is a heading with its id, has a story that says who wants what and what for, and at least five criteria, eight on
average, each one thing that a tester can check and none twice. Each criterion has the lines that decide it, or is named among those
without. What no line decides is asked, with two or three answers to choose from, and stands in no criterion. No rule of one line is
left in Requirements (`reverseEngineeringDepthProblem`). What a normal user notices comes before what the machine does inside: a reader
judges that.

In a project with folders for its specification (DOC-7), not scored in points: every product, steering and system design document
that the run proposes has a folder, and no feature document or note has one. A run with a real model on the shop, before version 35, left the
product and steering documents in none, and proposed a second structure that dropped the new specs of its first.

## Pass

23 points of 28, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
