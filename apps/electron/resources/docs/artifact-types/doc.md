# Doc artifacts (`doc`)

A doc is writing people will read, keep editing and pass on as text: a plan, a spec, a project brief, a design doc, meeting notes, an essay-style report that is mostly prose. A report built on figures and findings (research, an audit, a post-mortem, a status) is an html page on its report template instead. It opens as a clean paper page with its title, date and author, a contents list from its headings, and Copy and Download.

A Word document asked for by name ("a Word document", "a .docx") is that file, made with `docx-tool` at an absolute path, not a doc: the app shows it under your answer and previews it. Offer Save as artifact afterwards in one line at most.

## Content format

GitHub-flavoured Markdown, nothing else: no HTML, no front matter.

- `# Title` on the first line, then one line of summary in italics under it.
- `##` headings for sections and `###` under them; the contents list is built from these.
- A memo's or letter's header lines (To, From, Date, Subject) as a list, one per item (`- **To:** Leadership team`): lines in one paragraph run together.
- Short paragraphs, lists where the content really is a list, and pipe tables with a header row where something is compared.
- Inside a doc you may use the app's fenced blocks: ` ```mermaid ` for a diagram, `$$…$$` or ` ```latex ` for maths, ` ```datatable ` for a sortable table, and code fences with a language.

## Rules

- **A title and a one-line summary at the top.** The summary says what the doc decides or reports, not that it exists.
- **Sections with headings.** Every section starts with a `##` heading that names its content ("Rollout plan", not "Section 3").
- **No wall of bullets.** Argue in sentences; use a list only for items that are parallel. A section that is only nested bullets reads as notes, not a document.
- **One idea per paragraph**, about 3 to 5 sentences.
- **A diagram only when it shows a mechanism** (see the artifacts guide, Diagrams), and validate Mermaid with `mermaid_validate` before you save. The app draws `flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `classDiagram`, `erDiagram` and `xychart-beta`; a `gantt`, `timeline`, `journey`, `pie` or `mindmap` block shows as an error in the doc, so put a schedule in a table instead.
- **Real content.** No "TBD" sections in a finished doc and no lorem ipsum.
- Make the doc first and fill it in place when it is long: write the title, summary and section headings, then fill a section or two per update, so the person watches it fill.
- Your reply is one line that names the doc. Do not repeat the doc in the chat.

## Examples

### 1. A project brief

````markdown
# Mobile banking app brief
*Scope, users and launch plan for the first release of the Harbor mobile app.*

## Problem
Harbor customers check balances 4.2 times a week, and 61% of those visits are on a phone browser that was never designed for it…

## Who it is for
| Segment | Share of active users | Main job |
| --- | --- | --- |
| Salaried savers | 54% | Check balance, move money to savings |
| Small business owners | 18% | Approve payments, export statements |

## Release 1 scope
…
````

### 2. A design doc with a diagram

````markdown
# Session token rotation
*Replace 30-day tokens with 15-minute access tokens and a rotating refresh token.*

## Context
…

## Design
The client sends the refresh token once; the server answers with a new pair and marks the old one used.

```mermaid
sequenceDiagram
  Client->>Auth: refresh(token R1)
  Auth->>Store: mark R1 used
  Auth-->>Client: access A2, refresh R2
```

## Risks
…
````

### 3. Meeting notes that decide something

````markdown
# Q3 pricing review notes
*We keep the Team plan at $12 and add an annual discount of 15% from 1 September.*

## Decisions
1. Team plan stays at $12 per seat per month.
2. Annual billing gets 15% off, from 1 September.

## Why
Churn on the Team plan was 2.1% a month in Q2, the lowest of any plan…

## Actions
| Owner | Action | Due |
| --- | --- | --- |
| Billing | Ship annual toggle | 25 Aug |
````
