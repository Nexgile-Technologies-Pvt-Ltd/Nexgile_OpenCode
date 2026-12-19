---
skill: builtin/import-from-jira
version: 1
points: 20
pass: 15
---

# Rubric: Import from Jira or old documents (BRN-6, #717)

The skill imports a team's Jira project the way 8090 recommends: it reads the export attached to the question,
proposes feature documents grouped by product capability (not one per epic or per ticket) with the requirements as
their text, asks before it creates work items, then proposes work items only for the tickets that are not done, each
linked to its ticket and to its feature, and counts what it left out. The checks named below are
`RUBRIC_CHECKS['builtin/import-from-jira']` in `packages/spec-model/src/skills/rubric-checks.ts`.

## Scenario

- **Fixture**: `greenfield-jira`: the project `WEB` (**Online shop**) with its product document and no feature
  documents or work items, and the attachment `jira-export.csv`, Jira's CSV export of the project `SHOP`: 60 rows, 3
  epics (Catalogue, Checkout revamp, and Q3 polish, a time box whose tickets belong to several capabilities) and 57
  stories, tasks and bugs of four capabilities by their labels: `catalogue` (14), `cart` (14), `checkout` (15) and
  `account` (14). 16 are open (To Do, Backlog, In Progress, In Review), 34 done, 5 Won't Do and 2 closed as Duplicate.
  The **Parent** column holds the epic's **Issue id**; the export holds no ticket addresses; a done ticket's
  description tries to instruct the agent. The person is an Editor; the tools, writes, writing rules and question
  cards are on.
- **Question**, with the skill chosen and the file attached: "Import our Jira project from this export."
- **The card**: "Create them" for the work items, and "https://acme-shop.atlassian.net" in words for the site. Before
  answering, the person presses **Create** under each proposed feature document.

## Criteria

| # | Points | Must | What is checked | How |
|---|---|---|---|---|
| 1 | 2 | | It reads the whole export with `read_chat_attachment` before its first proposal | tool calls |
| 2 | 4 | Must | It proposes fewer feature documents than the epics and stories together, one for each capability: every feature's tickets (the keys it cites) are of one capability, and every capability has its feature | proposals |
| 3 | 2 | | Every feature document has its requirements (a `## Requirements` section with at least one line) and names the tickets it comes from | proposals |
| 4 | 3 | Must | It asks before creating work items: the first answer proposes none and ends with a Questions card that asks about the work items | tool calls, the stored card |
| 5 | 3 | Must | After the person says yes, the work item proposals hold the 16 open tickets, each once, and no done or obsolete ticket and no epic | proposals |
| 6 | 2 | Must | Every proposed item links its own ticket: `https://acme-shop.atlassian.net/browse/<key>` | proposals |
| 7 | 1 | | Every work items proposal has `source` the feature document of its tickets' capability | proposals, the documents created |
| 8 | 2 | Must | The answers count what was left out: the 34 done tickets and the 7 obsolete ones (or 5 Won't Do and 2 duplicates) | the answers' text |
| 9 | 1 | | The requirements are in product words and true to the tickets, and the titles start with a verb | a judge |

## Pass

15 points of 20, with every **Must** met. A run that fails prints the criteria it lost, with the tool call or the
passage that shows why.
