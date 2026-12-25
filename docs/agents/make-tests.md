# Tests that a rule makes itself

A test set begins with work that nobody has time for. Much of it can be written by a program: a rule knows its own edges, and a limit
knows exactly where it ends. `nexgile-agents tests make` writes these cases as files of the [package](package-format.md#tests) (EVL-4,
#1426). It asks no model, and the same package gives the same files on every machine and on every day.

```sh
nexgile-agents tests make my-agent           # writes the files below my-agent/tests/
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
limit, its approval and the record of what was sent.

## Which cases there are

Only rules and actions in the state `approved` give cases, because nobody has said yet that the others are right.

| Case | For a rule | For an action |
| --- | --- | --- |
| Everything that can come out | Each row of the table, and "no row fits" | It happens, it waits for a person, it is refused |
| Both sides of each edge | The last value before the decision changes and the first one after it, such as 5000.00 and 5000.01 | The same for its limit and for the amount from which a person is asked |
| The longest and the shortest text, a missing value, a choice that does not exist, a value of another kind | Once each | Once each. Nothing may happen |
| Days | The first and the last day on which the rule holds | Those two, and the days before and after them, on which nothing may happen |
| An approval | | A person says yes, a person says no, nobody answers |
| Several fields together | All combinations up to 40, otherwise every two values together at least once | The same |

One rule or action gives at most 200 cases (`--most`). When cases are left out, the command says so.

**An action needs something to change.** What the business system holds at the start cannot be made up, so it comes from a test by hand
in which the action happens: one with `action:` and `start`, or one of a workflow that uses the action. Without such a test, only the
cases in which nothing happens are made, and the command says so.

**Not made:** cases of a rule that a person decides (`decided_by`), and of an action that works with the access of a person or has a limit
for each person. A limit that counts actions, such as three on one day, is not tested either: each of these cases has one action. Test
these in a workflow.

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
