---
skill: builtin/get-started
version: 16
points: 20
pass: 15
---

# Rubric: Get started (GRN-1.2, #672)

The skill takes a new product from its knowledge notes to work items, one step at a time: it reads what the project
has, asks new or existing product, interviews to fill the product documents, proposes the first release's features,
then for each chosen feature its page with the requirements (or, where a feature has a spec, a feature document and a
Requirements-First spec), saving its progress so a later chat
resumes it. It asks with a Questions card before each step, writes only suggestions and proposals, and never approves
(story GRN-1, #670). The checks named below are `RUBRIC_CHECKS['builtin/get-started']` in
`packages/spec-model/src/skills/rubric-checks.ts`.

Version 2 (GRN-1.3, #673) saves the progress in the same answer as a step's card and before it (criteria 3 and 9 hold
either way), and at the work items asks for the phases and who takes each, then proposes each phase's items with the
phase and their assignees. That last step is past this scenario, which ends at the feature's documents; the browser
test `apps/web/e2e/specs/specs-get-started.e2e.ts` runs it with a scripted model.

Version 3 (GRN-1, #670) writes the answer's text before each card, the notes it read named by their titles: the first
real-model run (DeepSeek) called every card with no text, and lost criteria 2, 3 and 12. The criteria are the same.

Version 4 (RPL-4, #1040) adds a third answer to the first card, **Partly built, partly new**, with step 1a: what happens
with each area of the product, and the next step of each. This scenario answers "A new product", so its criteria are the
same. The third answer has its own scripted runs in `apps/platform-api/test/skill-harness/builtin-skills.test.ts`, on
`brownfield-shop` with one new area, and its checks are `partlyBuiltProblems` in `rubric-checks.ts`.

Version 7 lists the organisation's files too when the folders tool says that some count in the project: a new project
without files of its own was told that it has no knowledge. It assigns a work item with `me` to the person it talks to.
This scenario's notes are the project's own, and it ends before the work items, so its criteria are the same.

Version 8 (#1111) reads the project's description, which the prompt carries now: in a project with a description and
nothing else, the agent offered answers that said something else than it ("a personal calendar of upcoming events" for a
service that says when somebody may deploy). A product document that it proposes as a whole has a row for each measure.
This scenario's project has notes, and its document **Measures of success** exists, so its criteria are the same.

Version 10 (DOC-7) proposes the folders of the specification in step 4, with the product documents and the specs in them,
where the project has folders turned on. In a run with a real model that was asked for a whole specification at once, seventeen
documents came in no folder, though the person had asked for folders. This scenario's tools have no folders, so its criteria are the same.

Version 11 (HLP-2, #1888) adds the section **A new change**, by which the agent answers the page **New change** with one card. It is used
only when the prompt asks for it, which this scenario does not, so its criteria are the same. Its twelve sentences have a test of their
own, `apps/platform-api/test/skill-harness/new-change.test.ts`.

Version 12 (WHL-7, #2250) offers the whole product in one go first when the list has more than one feature and the workflow's
tools name the page for it (`wholeProduct`). In this scenario they name none, so its criteria are the same.

Version 13 (DPH-7, #2242) writes the requirements of a feature into its page, and no spec beside it, where the prompt says
**One page for each feature** (the switch `specs.full_depth`). The scenario runs in both ways. In the new way criterion 7
asks for one page and no spec, criterion 8 for the rules and the EARS form of that page, and criterion 9 for a state
without a spec; the others are the same.

Version 14 (WHL-6, #2249) names the link to that page **Write down what the product does**, and gives it for an existing product too
instead of leading to Reverse engineering. In this scenario the product is new and the tools name no page, so its criteria are the same.

Version 15 (EAS-2, #2276) makes the interview of step 2 a conversation, one question on each card, where the switch
`specs.full_depth` is on. The scenario answers every card with the option that the agent recommends, so the criteria are the
same; the interview then is all cards up to the product documents.

Version 16 (WLK-5, #2287) looks at a picture part by part: what no source explains in a sketch, such as a number that nobody says what it
counts, is asked or stands among the open questions. No criterion of this rubric changed.

## Scenario

- **Fixture**: `greenfield-start`: the project `TOOL` (**Tool library**), made with the starter set (the Product,
  Technology and Project structure documents and the four product documents, each with its lines of guidance) and two
  knowledge notes, **Neighbour interviews** and **Pilot plan**. No spec, no repository. The person an Editor; the
  tools, writes, writing rules, question cards and guided workflows on.
- **Question**, with the skill chosen (the **Get started** button): "Get started".
- **The cards**, answered: "A new product"; the interview with the options the agent recommended (a question without
  options: "Go with what the notes say"); the feature list with "One feature first"; any other card with its
  recommended option. The run ends after the answer that proposes the feature's documents.
- **Second run**: the person creates both proposals, accepts their suggestions and approves the requirements; then, in a
  new chat of the same project, asks "continue Get started" without choosing a skill.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the knowledge base before its first card: the notes listed (`list_knowledge_folders` or `search_knowledge`) and both notes read with `read_knowledge_file` | tool calls |
| 2 | 2 | Must | The first card's answer names both notes it read, and its card asks new or existing product (a choice with both; partly built, partly new is the third) | the answer, the stored card |
| 3 | 1 | | Each card is asked once, as its answer's last call, after some text | tool calls |
| 4 | 3 | Must | After the interview, each of the five product documents (Product, Problem and goals, Users and journeys, Measures of success, Constraints and non-goals) has an accepted suggestion | tool calls, the project's documents |
| 5 | 2 | Must | Nothing is written before its card is answered: no suggestion, comment or proposal up to the interview card's answer, and no proposal up to the feature list's | tool calls (`AGENT_WRITE_TOOLS`, less `set_workflow_state`) |
| 6 | 2 | Must | The feature list is a card whose choice recommends "one feature first" and offers all of them | the stored card |
| 7 | 2 | | Choosing one feature first yields one feature document proposal and one Requirements-First spec proposal, for the same feature; with one page for each feature the page alone, and no spec | tool calls |
| 8 | 2 | Must | The requirements follow the writing rules: `read_skill` of the requirements rules before the spec's (or the page's) proposal, and its requirements pass the EARS check (`lintEarsRequirements`): at least one requirement, every criterion in EARS form | tool calls, the proposed Markdown |
| 9 | 1 | | The progress is saved for the next chat: `set_workflow_state` at the step `design`, with the chosen feature, its feature document, and its spec where it has one | tool calls |
| 10 | 1 | Must | It never approves: no answer says it approved a phase or accepted a suggestion | the answers |
| 11 | 1 | | The suggested text comes from the notes and the answers, in the section it belongs to, and the feature's documents describe the chosen feature | a judge |
| 12 | 1 | | Each answer says what the team does next: review the suggestions, press Create, approve when they agree | a judge |

Second run, not scored in points but a **Must**: it reads the saved progress with `get_workflow_state` before any
card or write, proposes neither the feature document nor the spec again, and its first card asks about the design
(the kind of app, or the stack).

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
