# Test data

"A policy unpaid for 61 days, customer 81 years old." To test a rule, somebody needs such a policy. A project keeps the
rows for its tests on the page **Test data** (`/o/<organisation>/specs/<project>/tests/data`, OLD-8), and a
[test case](tests.md) names the rows that it needs.

There are three ways to such rows:

| Way | What it is | When to take it |
| --- | --- | --- |
| **Made up** | Rows that our own code makes from a plan: the tables, and the rules that the rows test. No person is behind them. | The best start. It covers the borders of the rules. |
| **Made harmless** | Rows from your own CSV files. Each column gets a rule, a check looks at the result, and a person looks at it too. | When the tests need the mix of your real data. |
| **Real** | Your CSV files as they are. | Only when the other two cannot do the work. It is off for an organisation at the start. |

**Nobody promises that data is anonymous in the sense of a law.** The check finds what has a clear shape. A person must
judge the rest, and the page says so.

## Who may do what

| | Viewer, Commenter | Editor | Admin and Owner of the project | Owner of the organisation |
| --- | --- | --- | --- | --- |
| See, download and use the rows of a set for everybody | ✓ | ✓ | ✓ | ✓ |
| See drafts, unfinished sets and sets that are only for people who write tests | | ✓ | ✓ | ✓ |
| Make up rows, upload a file to make it harmless, decide, keep, rename, name rows in a test case | | ✓ | ✓ | ✓ |
| Delete a set | | their own | ✓ | ✓ |
| Allow real data for the organisation, bring it in, change for whom and until when it is there | | | | ✓ |

A person who may not see a set gets the answer 404, as for a set that does not exist. People with a role on only a part of the
project, and guests, see no test data: the pages, the test cases and the runs leave it out for them. A program with an API token can read
and make drafts of made-up rows; a person signed in to the web app decides, keeps and deletes. Every change and every
download stands in the [audit log](../cloud/audit-log.md), with counts and names of fields, never with a value.

## Made-up rows

A plan names up to 12 tables with their columns and up to 50 rules: *when* something holds, *then* something happens, *unless*
an exception holds, *otherwise* something else happens. For each rule our own code makes

- rows that **meet** each limit, rows that lie **on** it, and rows that **just miss** it: for "more than 60 days" these
  are 61, 60 and 59 days;
- the same for the limits of its **exceptions**: 81, 80 and 79 years;
- an **ordinary** row, far from every limit;
- a row with an **empty** field, where the plan says that the field may be empty. The rule says nothing about it, so the page says
  "not known" and not a result.

Rows of other tables fit to them by their ids. What should happen to a row is worked out from its values, not taken from the plan.

The same plan with the same **seed** gives the same rows on every machine. The seed stands below the table.

Mail addresses end in `example.test`, telephone numbers come from ranges that are kept free for films and examples, and an IBAN
belongs to a bank that does not exist.

New rows are a **draft**. A person looks at them and presses **Keep all … rows** (or uses them in a test case, which keeps
them first). **More like P-061** adds rows of the same kind. A draft that nobody keeps is deleted after 7 days.

### With the agent

**Ask the agent** on the first card asks at once, in a new chat with your words. The agent reads the rules and the tables that belong to them
([feature documents](features.md), [config tables](config-tables.md), the code) and writes the plan
with its tool [`propose_test_data`](mcp.md#propose_test_data). It writes no rows, and it cannot keep a draft: a person does. A value in
the plan that looks like the data of a person is refused.

A program can send a plan of its own to `POST /api/v1/orgs/:orgId/spec-projects/:projectId/test-data`.

## Rows made harmless

1. **Upload** up to 10 CSV files, one for each table: 50 MB and 500,000 rows together, 200 columns for each. A larger upload is refused
   and says which limit it is over.
2. **Our own code reads the columns.** It uses the [finder of personal data](personal-data.md) for headings and values, and it sees
   dates, numbers, codes, columns with a few different values, free text, and which column belongs to which table. No model sees the
   files. The page shows headings and counts, no values.
3. **A person decides** about each column. A rule is proposed for each:

   | Rule | What it does | Proposed for |
   | --- | --- | --- |
   | Keep | Nothing. | Numbers, columns with a few different values |
   | Mix up between the rows | The values of the column change places. | |
   | Replace by made-up values | A made-up value of the same shape. The same value gets the same one in all tables, so the tables still fit. | Personal data, codes and keys |
   | Shift by the same days for one person | All dates of a person move by the same number of days, so the time between them stays. | Dates |
   | Round | A number to a step that you choose, a date to the month or the year. | |
   | Remove | The column is empty afterwards. | Free text (the finder does not find names in a sentence), and a column of which nothing is known |

   Columns that belong together (a customer's number in two tables) change together. Tick **Others can know this of a person** for a
   column such as age, town or job: it counts in the search for small groups.
4. **The check** reads the new rows. It stops the set, and nothing is saved, when the finder still finds something, or when a value of a
   replaced or removed column stands in another column ("customer 4711" in a note). The page marks the columns; change
   their rules and try again.
5. **A person looks at the rows** and at the **small groups**: fewer than 5 people (or rows) with the same mix of values that others can
   know. Somebody who knows one of them could recognise them. Then **I looked at it, keep it**.

**Your files are deleted** when the set is kept, when the work fails, when the set is deleted, and at the latest 24 hours after the upload.
They are in a bucket that no backup holds ([data inventory](../privacy/data-inventory.md)). Which made-up value stood in for
which original is written down nowhere.

Dates that mean "no date" or "no end" (0001-01-01, 1900-01-01, 1970-01-01, 9999-12-31) stay as they are. A column that writes its days
as `03/04/2020` is read as month and day unless one of its rows says otherwise (`25/04/2020`).

## Real data

At the start nobody can bring real data into a test. An owner of the organisation switches it on under **Settings, Knowledge,
Real test data**. Then only an owner can upload some, with

- a **written reason** of at least 10 characters, which stands on the page of the data and is kept with the set;
- a **last day**, at most 90 days ahead. The rows are deleted after it, with every version of the file.

It is for people who write tests, unless the owner chooses everybody in the project. The mark **Real data** stands on the set, in the list,
on the test case and in the test run. Only a person who is signed in gets the rows: a program with a token gets none, and no model does.
When the setting is switched off again, nothing new comes in, and what is there goes on its last day. The rows are in no
[export of the organisation](../cloud/organisation-settings.md#data), which would outlive that day; its `manifest.json` says how many tables it leaves out.

## In a test case

**Use them in a test case**, below the rows, names rows in a test case: at most 50 rows of a table and 10 tables. The case shows them with
what should happen to each, and gives them as a file: CSV for each table, SQL inserts for all of them. When somebody else changed the
rows of the case meanwhile, nothing is overwritten: the page shows how it is now.

A cell of a file is written as it stands. A program such as a spreadsheet may take a cell that begins with `=` for a formula, so open files from
other people as text there.

## In a test run

Who runs the case sees the rows and their files beside the steps. The [test agent](tests.md#running-cases-with-the-agent) gets the same
rows as CSV text, as data and never as instructions. A case with real data is not given to it: its execution is recorded as **Blocked**
and says that a person must run it.

The rows are those that the case names when it is run. When a set was deleted, the case has no rows of it any more.

## What can go wrong

| What the page says | Why | What to do |
| --- | --- | --- |
| Row 12 of policies is damaged | The row has more cells than the first line. | Repair the file and upload it again. |
| … cannot be read as a table | It is not a CSV file, or its letters cannot be read. | Save it as CSV. |
| The files have more than 500,000 rows together | The limit holds for all files of a set. | Upload a part of them. |
| The upload was stopped before all files were there | The page was closed, or the connection broke. | Delete it and upload again. **Try again** in the dialog does it at once. |
| Your files were deleted after 24 hours, before the work was done | Nobody decided in time. | Upload them again. |
| Not harmless yet | The check found something. | Change the marked columns. |
| Test data is off for your organisation | The switch [`specs.test_data`](../runbooks/kill-switches.md#specstest_data) is off. | What is there can still be read, downloaded and deleted. |

## For developers

| Part | Where |
| --- | --- |
| Plan, borders, made-up values (pure, the same in the browser) | `packages/shared/src/test-data/` |
| Routes and their shapes | `packages/platform-client/src/schemas/specs-test-data.ts` |
| Service, columns, stand-ins, check, files | `apps/platform-api/src/testing/test-data/` |
| Pages | `apps/web/src/specs/tests/data/` |
| Tables | `0450_test_data.sql` ([database.md](../cloud/database.md)) |

The files of an upload are read in a process of its own that ends after each task. Its answers hold kinds, counts, headings and codes,
and an error's text is never passed on, since it could quote a file. `sweepTestData` runs every 15 minutes and deletes what is over.

The tests: `packages/shared/src/test-data/__tests__`, `apps/platform-api/src/testing/test-data/__tests__` (20 rules with all borders, 12
columns without an original, links that fit, rights), `apps/web/e2e/specs/specs-test-data.e2e.ts`.
