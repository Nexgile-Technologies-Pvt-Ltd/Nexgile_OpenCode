# A year of a finished product

What happens to a finished product when it is used for a year: a meeting changes three things, a person changes a rule by hand, a merge
changes the code, and a customer writes (issue #2285, plan #2219). After each of them somebody types the old words into the search and
reads every hit. A program walks it, so anybody can do it again:

```sh
export NEXGILE_DEV_RUNNERS=provider
bun run test:e2e:web -- specs/specs-journey-change --project=chromium --trace off
```

## What is in it

The product is a small one, made up for this walk (`apps/web/e2e/specs/support/invoice-year.ts`): a company approves its invoices with it.
It has three changes with requirements and a design, two features, two pages about the product, a test, a work item and code. Each value
stands in several places and is written in several ways: "5,000 euros", "5000 euros", "EUR 5.000", "five thousand euros", "4,999.99". Two
pages have the same number about something else.

| What changes | How | What it touches |
| --- | --- | --- |
| The limit for one approval, from 5,000 to 10,000 euros | A meeting decides it | Requirements, design, a feature, a page, a test, a work item |
| The ledger number within 10 seconds, no longer 5 | The same meeting | Requirements, design |
| No printed copy any more | The same meeting takes a rule back | Requirements, a sentence of the design |
| A reminder in the app, not only by email | A person writes it into the requirement | Its design is out of date |
| Invoices are kept for 7 years, no longer 10, and an export has 100 invoices | A merge changes the code | Two questions: for the first the code is right, for the second the requirement |
| Several invoices are approved at once | A customer writes, and orders the agent about in the same message | A theme, new requirements, a work item |

All of it happens in this order, and once more in another one: the customer, the merge, the person, the meeting.

| Walk | File |
| --- | --- |
| The six changes, in two orders, without an agent | `specs-journey-change-meeting.e2e.ts` |
| Two people in one sentence, somebody who may only suggest, the network that is cut, a meeting that takes back what the last one decided, a change that is taken back a day later | `specs-journey-change-corners.e2e.ts` |
| With an agent, a scripted model in a runner container: it sorts the places, compares requirements with their design, and changes the documents after a merge | `specs-journey-change-agent.e2e.ts` |
| A second run after twenty commits: it reads all of the code again, writes the one feature that is new, and leaves every text alone that a person took over | `specs-journey-change-agent.e2e.ts` |
| The meeting on a phone (390 and 320 pixels wide), and with the keys alone | `specs-journey-change-small.e2e.ts` |

## Where a change leads back to

| Change | From the page to where it comes from | Presses |
| --- | --- | --- |
| What the meeting decided | **A value changed** says "Decided in finance-quarter.vtt, at 1:10"; the sign with the number behind the criterion opens the words of the meeting | 0 to 1 |
| What a person wrote | **History** says who, and when | 1 |
| What a merge changed | **Comments**, **Resolved**: the question with the commit and the file | 2 |
| What a customer wrote | **Connections**, the theme: their message in their own words | 2 |

## What it found, and what was done

| Found | Done |
| --- | --- |
| A value that a meeting decided said "Changed by Eddie Editor" when the suggestion had only the letters that differ | It names the meeting and the minute |
| **Read what changed** on a design that is out of date showed an error: the page tried to compare the design with a version of its requirements | It compares the requirements only |
| The list of a changed value left the page after one day, and with it **Take it back**, although it is kept for 90 days | It stays for seven days, and **What happened** leads to it for 90 |
| When a value was changed everywhere, a design lost its card **The design is out of date**, also when something else in its requirements was still missing in it | The card stays until somebody writes the design. The offer on the home follows the same rule |
| Somebody who wrote on a page while the program looked at its last change waited for the program, and the program for them. The database ended one of them, and a program that wrote got "unavailable" | The look takes its pages first, always in the same order |
| From a requirement it took three presses to read what a customer had written | The theme in the connection map says it, up to three messages |
| A run that somebody started within half a minute after a push read the code from before the push, and could say "Every feature has a page already" | A run asks the repository for its newest commit |
| After twenty commits a second run with a real model called three features new, and only one was: the other two were paragraphs of pages that were there, under names of their own | A feature of which every file says what it said at the last run, and stands behind a page, is left out as written already, with the names of these pages |
| Tried again, five features were called new. The run compared itself with the one that had been stopped before it wrote a page, a file counted as changed when only a comment in it was, and the agent saw the pages by their names alone | A run counts from its first page on, comments and line breaks are no change, and the agent is told which pages speak of the code of each finding and which files changed. What the last run had shared, left out or read in a document stays what it was |
| In one of ten trees the agent put the new code into the page of the product, and nobody would have seen it | What a reader took for a feature and whose code is on no page is a feature of its own below that page, whatever the agent of the tree says |
| On a phone with 320 pixels the tabs of a page were 32 pixels wide | They grow to 44 where there is room |
| When all of a page was decided, the button that closes the bar of the suggestions stood on a line of its own on a phone | It stands beside the words |
