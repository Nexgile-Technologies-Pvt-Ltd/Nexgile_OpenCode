# Compared results: what the old and the new system answer differently

For some weeks two systems compute the same invoices. A comparison finds 3,000 differences a night: 2,950 are there for a
known reason (a new way to round, a date in another format), and 50 are not. Nobody can read 3,000 lines each morning. RPL-6
sorts out the differences people expect, puts the others together by what they have in common, and asks for one decision for each
kind.

Open a [parity plan](parity.md) and choose **Compared results** (`…/specs/<KEY>/parity?view=runs`).

**What it does not do:** it runs neither system, fetches nothing from them, and compares no raw data. The two systems are
compared with your own tools, on the same input, and only the differences come here.

## Upload a run

**Upload a run** takes the differences of one day: a CSV file, an Excel workbook (`.xlsx`), or the same as JSON.

| Column | What it has |
| --- | --- |
| `case` | A number or a code for the case, such as an invoice number: letters, digits and `. _ - / # :`, at least one digit, no spaces, up to 64 characters. **Never a name** |
| `field` | What was compared: `Shipping cost` |
| `old`, `new` | The two values as text, up to 200 characters. Empty means that this system has no value |
| `group` (may be left out) | One group the case belongs to, such as a country or a kind of customer |

```csv
case,field,old,new,group
1001,Shipping cost,4.90,0.00,AT
1002,Tax,1.30,1.31,
```

- **Compared cases** is how many cases were compared in all, also those that are equal. Without it "7,000 of 10,000 are equal"
  cannot be said.
- The first line names the columns, in any order. The separator can be a comma, a semicolon or a tab. A file that
  Excel saved as CSV is read as it is. Of a workbook the first sheet with these columns is read, with the amounts as they are kept, not
  as they are rounded for the eye.
- **A number of more than 15 digits does not survive a spreadsheet**: of case `400000012345678901` it keeps `400000012345679000`, and two
  cases can become one. Such a file is refused with the line. Upload it as the other program wrote it, or import the column as text.
- **Amounts are compared as decimals**, never as floating-point numbers: 0.1 + 0.2 is 0.3 here. `4.9` and `4.90` are equal. Say when the
  file writes `4,90`: the page reads it from the file and you can change it; a script has to say it, or such amounts are compared as text.
  In JSON an amount is a text (`"4.90"`); a number is refused, because a program may have changed it already.
- A line whose two values are the same counts as equal and is not kept.
- **A column or a field that looks like names or email addresses is refused, with its name.** So is a column that is not in the table
  above. The finder can miss something: whoever makes the file leaves out what is about people.

One day has one run. **The same file for the same day counts once.** Another file for a day that has a run takes its place
only after a question; decisions stay.

### From a script

The same upload works each night with an API token that has the scope `specs:write`
([../cloud/api-tokens.md](../cloud/api-tokens.md)). The person needs a role that edits the
project; a service token needs the role Admin.

```sh
curl --fail-with-body -X POST \
  -H "Authorization: Bearer $NEXGILE_TOKEN" -H 'Content-Type: text/csv' --data-binary @differences.csv \
  "https://<your address>/api/v1/orgs/$ORG/spec-projects/$PROJECT/parity/$PLAN/runs?day=2026-12-20&cases=10000"
```

`decimal=comma` is for amounts such as `4,90`, `replace=true` for another file of the same day (409 `parity_run_exists` without it).
For JSON send `Content-Type: application/json` and a list of `{"case", "field", "old", "new", "group"}`. The answer has the numbers of
the run (201), and `already: true` when it was here. A refused file answers 400 `validation_failed` with `details.reason`, the name of the
column and the number of the line, never a value.

## Expected differences

An expected difference says: in this **field**, when this is true of the two values, for these **groups** (or all), for this **reason**.

| Expected when | Example |
| --- | --- |
| Both are equal after rounding to 0 to 6 places | 100.004 and 100.00, to 2 places. Half goes away from zero |
| The difference is below an amount | 1.30 and 1.31, below 0.05. A difference of 0.05 is not below 0.05 |
| The new value is 0 and the old one is below an amount, or the other way round | 2.30 and 0.00, below 2.50: a small bill that nobody sends any more. 2.30 and 1.30 still waits |
| The values are in a list | old `OPEN`, new `open` or `Open`; one side can be left open |
| Both are the same date, written in another way | 2026/12/14 and 2026-12-14, on every day. 03/04/2026 can be two days, so it never counts; neither does another time or time zone |
| The case is in one of these groups, whatever the values are | the group `Staff`. A group is needed here: a rule for everything would hide what is new |

It can name the feature or rule of the parity list it belongs to, and **the last day it holds**. After that day it applies no more, and its
differences show as new. The first one that fits, in the order they were made, counts a difference. A new or changed one also takes
what waits now; what a changed one no longer covers shows as new from the next run on. The numbers of earlier runs stay as they were found.

## One decision for each kind

What no rule covers is put together by field and pattern:

> Shipping cost, old 4.90, new 0.00. 48 differences, 48 cases, all in group AT

A pattern is the same two values in each case, the same amount more or less in each case, or what kind of difference it is (no
value any more, 0 now, more, less, the same date in another format, different text). An editor decides on one kind, or on up to 50 together:

| Decision | What follows |
| --- | --- |
| **Expected** | Makes an expected difference; the form is filled in with the rule that fits. What the rule does not cover still waits |
| **The new system is wrong** | Files a [bug](tests.md) (`BUG-n`) or names one that exists. The kind is known until the bug is closed. If it comes again after that, it is new, and says so |
| **The old system was wrong** | Keeps the sentence that says what it did wrong, and links to the open point about the rule when one is named (`OP-n` of the old system's project, [a rule that looks wrong](open-points.md#a-rule-that-looks-wrong); only for people who can read that project). The kind is known from now on. When people decide on that point that the rule stays as it is, the new system has to do the same: the kind is new again in the next run, and says so |
| **Not known yet** | Keeps what was checked so far. It still waits, and counts as not decided |

A kind without values in common ("new is more, by different amounts") is wide: once it is decided, every later difference of
that kind counts as known, with any values and in any number of cases. The form says so. Look at the number of differences
that stands beside a decided kind: when it grows from one run to the next, take the decision back and look again.

**Decide again** takes a decision back. When an expected difference is deleted, the kinds that were decided with it wait again, and from
the next run on differences like it show as new.

## By day

Each run has its numbers: cases, equal, expected, known (somebody decided on that kind before), new, and how many kinds of it
still wait. They say what was found on that day and do not change with later decisions; only "to decide" does.

**Runs in a row without a new difference** is the end condition: 10 when nobody changes it. The count starts again after
each run with a new difference. A day without a run neither adds to it nor ends it.

The single differences are kept for **90 days** after they were uploaded, the numbers for good. A run can be deleted with
everything that only it had.

## What the agent suggests

**Ask the agent for reasons** opens Ask the agent with the request filled in. The agent reads the kinds that wait with their numbers and the
expected differences, looks for the evidence in the rules of both systems, and suggests for each kind a state and a reason with
`propose_difference_reasons` ([mcp.md](mcp.md)). It gets no key of a case. Of a kind of
amounts without a value in common it sees the first five pairs of values, so that it notices, for example, that the new amount is always
twice the old one.

A suggestion stands beside the kind, marked as the agent's, and in the form of the decision. **It decides nothing**: a person
does. It goes once somebody decides; what the agent found is written into the new bug's description or the note, where the person can
change it.

## Who may what

Everybody who reads the project reads the page, with the rows. Uploading, deciding and changing need the role to edit its documents, and a
bug also the right to change tests. Each change is in the activity of the project and in the audit log
(`specs.parity_runs.changed`) with numbers, never with a value, a case or a reason. The kill switch is `specs.parity_runs`: while it is off, everything
can be read and nothing changed.

## Limits

| What | Limit |
| --- | --- |
| Differences of a run | 100,000, in a file of up to 24 MiB, with up to 200 fields |
| Expected differences of a plan | 200, each with up to 200 values a side and 50 groups |
| Kinds with a pattern of their own | 200 new ones a run and 5,000 a plan; what is left goes by its kind |
| Runs and kinds on the page | The latest 100 runs, 300 kinds that wait and 300 that are decided |
| One decision | 50 kinds |
