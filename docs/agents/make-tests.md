# Tests that a rule makes itself, and tests from past cases

A test set begins with work that nobody has time for. Much of it can be written by a program: a rule knows its own edges, and a limit
knows exactly where it ends. `nexgile-agents tests make` writes these cases as files of the [package](package-format.md#tests) (EVL-4,
#1426). It asks no model, and the same package gives the same files on every machine and on every day.

```sh
nexgile-agents tests make my-agent           # writes the files below my-agent/tests/
nexgile-agents test my-agent                 # runs them, and those by hand (tests.md)
nexgile-agents tests make my-agent --check   # on a build server: ends with 1 when a rule has changed and its tests were not made again
```

```yaml
id: refund-allowed-5bfb30c0a5
title: "refund-allowed: amount 5000.01, status paid"
description: The row "too-much" decides.
rule: refund-allowed
made_from:
  entry: rule:refund-allowed
  digest: sha256:…
  test: sha256:…
at: 2027-01-15T12:00:00Z
input: { amount: "5000.01", status: paid }
expect:
  state: done
  output: ["${output.allowed} == false", "${output.reason} == 'Finance decides about more than 5000 euros.'"]
```

Such a test runs one rule or one action alone, as a workflow of one step. The action goes through the real [gateway](gateway.md): its
limit, its approval and the record of what was sent. All of them pass with the package from which they were made. One that does not
has found something: read [An action needs something to change](#which-cases-there-are) first.

## Which cases there are

Only rules and actions in the state `approved` give cases, because nobody has said yet that the others are right.

| Case | For a rule | For an action |
| --- | --- | --- |
| Everything that can come out | Each row of the table, and "no row fits". Of a [variant](decision-tables.md#variants-for-a-region-a-customer-or-a-plan), the rows that are not as in the basis | It happens, it waits for a person, it is refused |
| Both sides of each edge | The last value before the decision changes and the first one after it, such as 5000.00 and 5000.01 | The same for its limit and for the amount from which a person is asked |
| The longest and the shortest text, a missing value, a choice that does not exist, a value of another kind | Once each | Once each. Nothing may happen |
| Days | The first and the last day on which the rule holds, and the days before and after them, on which it decides nothing | The same four days. On the day before and the day after nothing may happen |
| An approval | | A person says yes, a person says no, nobody answers |
| Several fields together | All combinations up to 40, otherwise every two values together at least once | The same |

One rule or action gives at most 200 cases (`--most`). When cases are left out, the command says so. A package has room for 1,000 tests. When the new ones do not fit, nothing is written, and the command names the number for `--most` that fits.

**An action needs something to change.** What the business system holds at the start cannot be made up, so it comes from a test by hand
in which the action happens: one with `action:` and `start`, or one of a workflow that uses the action. Without such a test, only the
cases in which nothing happens are made, and the command says so. The cases change the amounts up to the edges, and the system has to
hold that much: when a person is asked above 500 euros, give the invoice of your test a total of more than 500, or the system refuses.

**Not made:** cases of a rule that a person decides (`decided_by`), and of an action that works with the access of a person or has a limit
for each person. A limit that counts actions, such as three on one day, is not tested either, and nor is what
[several small ones](approvals.md#a-large-amount-in-small-parts) are together: each of these cases has one action. An action that asks about
[another bank account than before](approvals.md#another-bank-account-than-before) gets a case for the first one, because
nothing is known at the beginning of a test.
Write these tests by hand: `person` names for whom the action happens, and a workflow can have several actions.

## The expected result comes from the rule

So these tests do not find a rule that says the wrong thing from the start: they write down what it says. They find

- **what changes later.** Somebody writes "less than" in the place of "at most": the test at exactly 5000.00 fails;
- **holes.** The command names each input that fits the schema and for which the rule has no answer;
- **surprises.** A person who reads the list sees what the rule does at its edges. In our example it allows a refund of 0.00 and of −0.01,
  because nobody wrote a smallest amount.

## When a rule changes

Every made test holds the digest of the rule from which it was made. The digest covers what decides, and not the title, the notes, the
owner or the source. Run the command again after a change:

- **changed:** the same input, and now something else is expected. These come first, with both results. Look at them: this is what the change
  of the rule does.
- **removed:** its edge is not there any more. When the rule decides otherwise today, the line says how.
- **new:** the new edges.

The same case keeps its file, so the difference in Git is only what is different. The tests of a rule that is a draft again stay until
somebody approves it.

**A test by hand is never touched.** A made test that you have changed is yours from then on, without any other sign: the command leaves it
alone, and says when the rule behind it has changed. Take `made_from` out of the file when you do not want to hear that any more. To have
the made one back, delete the file.

## What no test touches

`untouched(pkg, tests)` names the rules, the rows of tables, the actions, the agents, the workflows and the steps that no test touches. A test
of a rule is run for it, so its row is known. A workflow is not run: a test that expects the result `booked` has surely gone through
every step that stands before that end, through an action that it expects, and through a step in which somebody answers. When two ends have
the same result, only what both need counts. So a step can be called untouched although a test went through it, never the other way round.

# Tests from past cases

A company has settled such cases for years, and its people know more than the rule says. A table of those cases, with what went in and what
somebody decided, becomes tests. Studio keeps such cases in [test sets](test-sets.md), and saves each of them [as a file](test-sets.md#a-set-as-a-file) that it can take in again. `readPastFile` and `readPastCases` of `packages/agent-spec/src/make-tests/past` read it. They ask no model.

## The file

CSV or JSON, up to 20 MB, 10,000 rows and 200 columns.

| What | How it is read |
| --- | --- |
| Separator | `,` `;` a tab or a bar: found out from the first rows, or the line `sep=;` of Excel. A person can name it |
| Character set | UTF-8 and UTF-16, with or without a mark at the start. Everything else is read as Windows-1252; for another one (1250, 1251, …) a person names it |
| A cell with quotation marks | It may hold separators, line breaks and doubled quotation marks. A mark that is never closed costs its own line, not the rest of the file |
| JSON | A list, an object that holds one list, or one case in each line. The fields of an inner object have names with dots: `customer.country` |
| A formula, or an error such as `#REF!` | Nothing is ever calculated: the row is not used, and says why. `="00123"`, with which programs protect leading zeros, is read as `00123` |
| Amounts and days | A person confirms how the file writes them: `1.234,56` or `1,234.56`, `31.12.2026` or `12/31/2026`. A proposal is made from the values; where they do not tell, such as in `26/12/31`, the person is asked. A sign or a short word for the currency may stand beside an amount: `₹12,34,567.00`, `5,00 zł`, `(5.00 USD)`. An amount in another currency than that of the field is refused. A moment without a zone is one of UTC |
| A file that somebody gave | The column holds its text, of at most 100,000 characters. The test of an agent or a workflow [gives a file](package-format.md#a-file-in-a-test) with this text, `letter.txt` for the field `letter` |

**Each row that gives no case has a reason**, with its line in the file and its column: `broken`, `empty`, `formula`, `not_readable`,
`does_not_fit` or `older_rule`. No row is left out in silence.

## What a person says about it

Which rule, agent or workflow decides such cases now; which column holds which field, what the words of the table mean (`"genehmigt"` is
`true`), what the business systems held at that time, the day of the decision, and which columns hold personal data. A first proposal comes
from the names of the columns.

## Personal data

It is replaced before anything is stored, in three ways:

1. **The columns that a person names** are replaced as a whole. The same value is looked for in every text of the row, also as "Miller, Jane"
   and "Mr. Miller". One person has one made-up name in the whole file, so a rule that compares the customer with the payer still does.
2. **What has a shape** is found by the finder that the caller gives: email addresses, account, card and telephone numbers and more.
3. **What may still be a name** in free text is only shown: after a greeting, before the end of a letter, two words with capital letters (in
   German not at the beginning of a sentence, where every noun has one). No
   pattern finds every name, so a person looks at the cases before they are kept. In a script without capital letters nothing is
   found, and it says so. A name that this person sees can be given for the whole file, and is then replaced in every row.

The made-up values come from ranges that nobody has. A value that the decision needs, such as a day of birth in a field for a day, is not
replaced, and a note names the column. A message about an unusable row may quote its cell: show it to the person who uploaded the file, and
do not store it.

## What the people of then decided

- **An older rule.** A case from before the first day of today's rule, or after its last one, is left out with the reason `older_rule`. A
  person can say that the rule was the same before somebody wrote it down (`same_since`).
- **The same input twice.** With the same decision it is one case. With two decisions it is a question for the owner of the cases.
- **Today's rule decides otherwise.** The case says which row decides now and what. The person of then may have been wrong, or the rule is:
  somebody says who was right, and the test expects that.
