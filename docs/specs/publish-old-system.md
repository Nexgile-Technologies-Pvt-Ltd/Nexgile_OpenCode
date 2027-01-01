# Publish what an old system does

The rules of an old system leave Nexgile here: to the team that builds the new system, to a supplier, or to an auditor. They get a
document to read, a table to filter, or data for a program, and every rule brings its proof along (OLD-7).

It is the last step, **Publish**, of [What the old system does](old-systems.md), and the button **Publish** at the top of that page.

## Choosing

| | |
| --- | --- |
| **Which rules** | All of them, **only confirmed ones**, or **only what differs**: rules that the handbook says in another way, or not at all |
| **Areas** | All, or the ones you tick |
| **As** | **Pages**, **Excel**, **PDF** and **JSON**, each on its own or together |

Beside the choice stands what the files will hold: how many rules in how many areas, how many of them are confirmed, how many differ from the
handbook, and [how sure the experts are](rule-checks.md#how-sure-can-we-be). You can publish before anybody has confirmed a rule. The files then say "0 of 8,420 are confirmed" at
the beginning.

Everybody who can read the project's documents can publish. The files are made in the background, for 10,000 rules in about half a minute, and you get
a message when they are ready. When two people ask for the same choice at the same moment, both get the same files.

These files have the rules, and not the pages they stand on. Whole pages with all of their text are another file: **Download** below the form
makes it, as [one Markdown file](repository.md#download-as-one-file), [Word or PDF](word-and-pdf.md), also in a project that has no requirement page yet.

## The four forms

All four hold the same rules, word for word.

| Form | For whom | What it is |
| --- | --- | --- |
| **Pages** | Reading in a browser | A ZIP file: one page for each area, a page of the differences, one of the sample, and one that leads to them. Unpack it and open `index.html`, or put the folder on any web server. The pages load nothing from elsewhere |
| **Excel** | Filtering and sorting | One row for each rule. Further sheets hold the areas, the differences, the sample with its grades, and every place in the code |
| **PDF** | Reading and printing | The figure of the experts with its range comes first, then the rules area by area. More than 4,000 rules come as several volumes in a ZIP file |
| **JSON** | A program | [One described form](#the-json-file) with a version number |

**What each file begins with:** when it was made, the versions of the documents and the commits of the code it rests on, how many rules are in which state,
the share of right rules with its range and how the sample was drawn, and the check number.

**What stands with each rule:** its id, area and text, what its code is about, how sure it is, the lines of code with their file and commit, the
passage of the handbook, the kind of difference, who confirmed it and when, and its test cases. **Somebody says otherwise** stands with a rule that an expert
called wrong, with their words when they said what is right. It goes when the open point about it is decided, or when the rule has other words. A decision to
repair the code leaves it: until then the rule is what the code does. While a sample is graded, its answers stand in no file.

**Where the code does something else today, the rule says so.** Whoever reads the file cannot look it up in the project. So **Careful** stands right below
the words of the rule, and at the beginning how many rules have it. It says what is known:

- A person decided that the code is wrong, about [a difference between code and documents](drift-checks.md) or at an open point. The file names what the code
  does today, and the cards and bugs that will change it. When the rule still says what the code does, the file says what is right instead.
- The code says something else, and nobody has decided yet which of the two is right.
- The check of the rule beside its code found other words, and nobody has accepted them yet. The file says that, and not the new words: words that nobody accepted are no rule.
- The lines of code were changed, and nobody has compared them with the rule since.

It stands a second time at each difference from the handbook that such a rule has: the words that were compared there are those of the comparison. What was decided there
speaks of the handbook ("The rule holds, and the handbook is out of date"), because the code can be wrong about another thing of the same rule. The state
of such a rule is "Read earlier in the code".

Where the organisation [lets people read code only in repositories that they can open](../cloud/code-index.md#who-sees-code), the files say that the code does something else and
not what: everybody who reads the documents can download them.

It goes when the code is changed, or the rule is. A rule with one of the first three never says that the code agrees with it.

**A rule for which the check found other words** that nobody accepted yet says **The check found other words, which nobody accepted yet** as well. The file has the
words of today as the rule, and its first page says of how many rules that is so. The step "Publish" says it before you press, with the way to the new words.

**A rule that was reworded since its code was read**, for example because a meeting decided another number, says **Reworded since its code was read**. What
it said then and the lines of that code stand with it, because the code may still do that. Once lines are named for the new words they stand under
**Lines of code** as for any other rule.

Where the tickets and change requests of the project were [compared with its rules](rule-evidence.md#why-the-rules-are-as-they-are), a rule also says why it is as it
is: the ticket, how well it fits, whether a person said so, and its days. What stands in a file of Knowledge that only some may open is left out for everybody.

In Excel a text never becomes a formula: one that begins with a sign such as `=` gets an apostrophe before it. A text that is longer than a cell can hold
(32,767 signs) ends with a sentence that says so, and is whole in the other forms. On paper each page begins with the headings. A sheet that is too wide for one
page goes on beside it, with the first column again.

## Who stands in the files

- **People.** Files do not name people. They say "Expert 1", and the same expert has the same number in the whole file. Who manages the project
  can switch on **Name people in files**.
- **What you may not open.** Passages of a handbook that you have no right to open are left out, and the files say how many. Somebody who may open less than you did
  sees that you published, and cannot download your files.
- **Restricted sources.** When the documents rest on [restricted sources](confidentiality-labels.md), you are asked before anything leaves.
- **Passwords and keys.** When a text looks like one, nothing is published. The page leads to the rule, so that you can take it out.

## What is new since the last time

The list under the form shows what was published: when, by whom, and which rules. When the same choice was published before, it also says what is different: "Since
number 4 of 12 December: 14 new and 3 with other words." **Show them** lists those rules.

- **New**: the rule was not in the files before.
- **Other words**: its text has changed.
- **Another state**: the text is the same, but somebody confirmed it or called it wrong since, or its lines of code, its passage of the handbook or a difference
  changed. Lines that only moved into another file or folder are no change, though each file names the place where they stand now.
- **Gone**: it is not in the text any more, or no longer part of this choice.

**The files are kept for 30 days.** After that the list still says what was published, and a new publishing gives the files again. The list holds the newest 100.

## Is this file still the one we published?

**The check number** stands in every file. It follows from the content alone, so the same rules in the same state give the same number, whenever and by whomever they are published.
A file that is made twice from the same state is the same, byte for byte.

**Check a file**, under the list, compares a file with the ones that were published here in the last 30 days. Your browser reads the file. It is not uploaded.

## The JSON file

Its form is described in [publish-old-system.schema.json](publish-old-system.schema.json) (JSON Schema, draft 2020-12), and
[publish-old-system.example.json](publish-old-system.example.json) is a small one.

- `version` is 1. It changes when a member goes away or means something else. A member that is only added does not change it.
- `rules[].id` stays the same when the words of a rule change. Use it to find a rule again in the next file. `ref` is the id that people see.
- `rules[].newWords` is `true` for a rule whose words are not what the check of its code came to: other words wait in its document, and nobody accepted
  them. `checked` is `waits` then. Every other rule does not have this member.
- `rules[].otherwise` says who called the rule wrong. It is empty for most rules. A rule can be `agrees` in `checked` and have one: the code says it, and an expert
  says that it is not right.
- `rules[].codeToday` says why a rule is not to be read as what the code does today. It is empty for a rule that nothing speaks against. `does` holds what the
  code does as far as it is written down, `right` what is right where the rule itself is wrong, and `work` the cards that will change the code. Its
  `projectDifferences` are the numbers of the page **Code and documents**, not those of `differences[]`.
- `rules[].sources` counts what else the document names for a rule: a meeting, a file, a decision. Their words are not in the files, because not everybody may
  read them; the page of the rule and its [evidence](connections.md#save-it-as-evidence) have them.
- `rules[].codeRead` holds what a rule said when its code was read, and those lines, while it says something else now. It is `null` for every other rule.
- `differences[].today.text` holds the words that were compared with the handbook. `changed` is true when the rule has other words by now, which
  are in `rules[].text`: nobody compared these yet. The other files say it under **Since the comparison**, with the words of now.
- `differences[].today.other` is true when the code does something else by now than the rule says, or nobody can say that it does not. The rule's
  `codeToday` says why, and the other files say it there as well as beside the rule.
- `rules[].area` is an `areas[].id`, `rules[].differences` holds numbers of `differences[]`, and `differences[].rule` is a `rules[].id`.
- `check` is the SHA-256 of the object without `check` and `madeAt`, with the names in order and without spaces. For example with
  [jq](https://jqlang.org):

  ```sh
  jq -cjS 'del(.check, .madeAt)' rules.json | sha256sum
  ```

## Limits

A publishing holds at most 30,000 rules, and a person can ask for 30 in an hour. [All limits](../cloud/limits.md).

Approved specifications are published to Confluence and other places in [another way](publishing.md). This page is about the rules of an old system.

## For administrators

`specs.old_system_files` switches the making of new files off for one organisation or for all
([kill switches](../runbooks/kill-switches.md)). What was published can still be downloaded.
