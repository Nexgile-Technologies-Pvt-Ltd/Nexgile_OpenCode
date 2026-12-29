# What the old system does

A company that replaces an old system has to know first what the old one does: which rules are in its code, whether they are
written down right, and who has said so. That takes months, and every week somebody asks where it stands. This page answers
that: one line of seven steps, from the code to rules that experts trust (OLD-1).

It is the entry **What the old system does** in a project's menu, at `/o/<organisation>/specs/<KEY>/old-system`. A single
run is on the page of [the recovery runs](recovery-runs.md).

## The seven steps

| Step | What happens | Its number | More about it |
| --- | --- | --- | --- |
| **Read** | The code is read and cut into pieces | Programs and jobs | [Business or technical](business-or-technical.md#the-pieces) |
| **Sort** | Agents say which code is about the business, and which only serves the machine | The part that is about the business, in percent of the lines | [Business or technical](business-or-technical.md) |
| **Write** | An agent writes the rules down, area by area | Rules in plain words | [Long recovery runs](recovery-runs.md) |
| **Check** | An agent that did not write a rule reads it beside its code. What is wrong is written again | Rules that agree with the code, and how many of them were written again, wait for a person, name no lines of code or have new words | [Each rule checked](rule-verdicts.md), [Second look](second-look.md) |
| **Compare** | The old handbook is compared with the rules, and the rules are looked for in it | The differences that wait for a decision | [Where code and handbook differ](old-specs.md#where-code-and-handbook-differ) |
| **Experts** | People who know the business grade rules that chance picked | How much of the sample is graded, then the share of right rules with its range. Without a sample: rules that they confirmed | [How sure can we be](rule-checks.md#how-sure-can-we-be) |
| **Publish** | The rules leave as pages, Excel, PDF and data, each with its proof | The rules of the last publishing, and its day | [Publish what an old system does](publish-old-system.md) |

Each step says where it stands:

- **Not begun**.
- **Going on**: agents work, or it goes on by itself, such as on the next day when a limit of the day is reached.
- **Needs you**: nothing goes on until somebody does something, and the step says what. For example, pieces wait for a decision, documents wait to be
  created or their text to be accepted, or the budget is spent.
- **Done**.
- Its numbers cannot be read just now. The other steps keep theirs.

The numbers are the ones that the page of each step shows. Nothing is counted in another way.

**What was not read is named.** Some files are of a kind that nothing here reads, such as the programs of FoxPro (`.prg`) or a form whose
file is not text. The step "Read" says how many they are and which endings they have, because a page that names only what was
read says that this is all there is. If they are code of the old system, their rules are missing in every step after it. The languages that
are read are listed in [the code index](../cloud/code-index.md#what-is-indexed).

## What the page shows

- **Seven cards in a row**, each with its one number, and one that says **Next**: what to do now, what it will cost, and one button.
- **The work of the step you open**, below the cards. "Sort", "Write", "Check" and "Compare" can be started, stopped and paid for right there.
  "Experts" is where the rules of a [sample](rule-checks.md#how-sure-can-we-be) are drawn and graded, with **How sure can we be?** beside them. It also shows what the
  experts said of rules that were sent to them, and leads to those.
- **Where code and handbook differ**, in "Compare": a bar for each [kind of difference](old-specs.md#where-code-and-handbook-differ), which
  leads to the ones that wait for a decision.
- **The rules that wait for a person**, in "Check": each text a rule had, what was said of it, and its lines of code. You take one of the texts, or keep the
  rule as it was. Rules that wait in an earlier run have a link to it. Rules that were checked while they were
  written stand in "Write": **Read the rules beside their code** leads there. Below stands the [second look](second-look.md), which finds what nobody
  wrote down; it is no part of the number on the card once rules were checked.
- **The rules in new words**, in "Check". When somebody changes the words of a rule, its lines of code are named for the words before, and nobody compares
  the two. The step says how many rules that are and leads to the first five. Press **Still right** at the lines when they do what the rule says now: then it is
  checked, by itself where the steps [go on by themselves](#starting-the-steps).
- **Questions one after the other.** Where the agents do not agree whether a piece of code is about the business, a person sees the code and what
  each agent said, and answers with one press. The next piece follows. "Later" puts it at the end.
- **New documents hold the agent's text as suggestions**, and a rule counts once somebody accepts it. "Write" says how many documents wait for that,
  and "0 of 121 rules accepted" where the agents that [read the rules beside their code](recovery-runs.md) counted those that wait.
  **Read and accept** opens the first one; the bar above its text leads on to the next, through the documents of this run and no
  others, and "Document 3 of 28" stays the third while you go on. **Accept all** takes the text of all of them at once, after one
  question with the numbers. It goes document by document, says how far it is and can be stopped. What somebody changed in a suggestion waits for a
  person all the same, and so does what other answers of the agent suggest there. **Undo** takes it back for a day. That a rule is accepted does not say
  that it is right: "Check" holds the rules against the code.
- **New words for a rule that is wrong**, in "Check". Where the check found that a rule does not say what the code does, its new words wait in the
  document, also when you chose them yourself. The step waits for you until somebody accepts or rejects them, and is done after that. It has the same
  **Read and accept** and **Accept all**. The comparison with the handbook is offered after that, and a file that is published before says of which rules
  the new words wait.
- **What was sorted**, filtered by what it is. Everybody who may edit can say otherwise at any time.

A second tab, a reload and a link show the same step: it stands in the address. The page follows the work by itself while agents are at it.

## A system is a group of repositories

Give the old system a name, and say which of the project's repositories are its code. Without a choice it gets every one that belongs
to no other system. A project can have several old systems, such as the policies and the claims of an insurer. Each has its own seven steps,
and a repository belongs to one of them at most.

Where it begins: words about an old system on Home or on the page where a spec begins offer **Find out what it does**, which makes the project,
connects its code and opens this page. In a project the first steps have the way **Have an old system instead?**, and the menu has the entry. A
repository is connected for its code alone here: nothing in it is changed, and the folders for the project's own specs stay out of the way.

Naming a system has its code read and a recovery run planned. **Both cost nothing.** A project has one recovery run at a time, so the
run of a second system is planned once the first one's has ended.

A rule belongs to the system whose code it rests on, or whose recovery run wrote it down. With one system that has all of the project's
repositories, every feature document counts, also one that names no code.

Removing a system takes only the group away. What its steps made stays: the sorting, the runs, the documents and the comparison.

**A program** is what the machine starts or calls: a COBOL program, a PL/I procedure, an Assembler module, a script. **A job** is a job of a mainframe
in JCL. What other programs only include, such as a copybook, is counted as a file and with its lines. In languages
such as Java there are no programs in that sense, only files and lines.

## Starting the steps

When one step ends, the page offers the next one, with what it will cost. Under it stands what **all steps that are left** cost together, from
the sorting to the comparison, so that the whole has a price before the first step starts. Reading the rules beside their code is reckoned as
a part of the writing until there are rules. A comparison counts once its handbook is chosen; until then the line says that it is not in it. The dialog
of **Go on by itself…** shows the same. **No step that costs money starts by itself**, unless somebody
who manages the project presses **Go on by itself…** and says what all steps together may cost. Then:

- The steps start one after the other: the sorting, the recovery run and, once people have created the proposed documents and accepted or declined
  their text, the check of the rules that no run checked yet, and the comparison with the handbook. A comparison that is done goes on when there are rules
  that nobody looked for in the handbook yet: those that were written, or got new words, after it.
- Together they never cost more than that amount, counted from that moment. Each gets what is left. A recovery run gets less by what one
  more area may cost, because it may finish the area it is at when its budget is spent. Of a small amount it gets half, and one area may cost no
  more than the other half. With less than $0.50 left nothing starts.
- They work as the person who allowed it, and only while that person still manages the project.
- What a person stopped or paused stays so, and what failed waits for somebody to look at it.
- **What a person planned by hand waits for that person.** The steps plan one recovery run for a system, and the checks of its rules. Another run, planned with
  **Plan another run**, starts only when somebody starts it, goes on after its amount is spent only when somebody has it go on, and never gets
  another amount than the one they said. A check that somebody planned with an amount of their own waits for its start too. Until then the steps after it wait, and what it cost counts as a part of the whole.
- A push brings new code: it is sorted as long as something is left.
- **Within a few minutes, without a press.** A step begins when the one before it ends or somebody accepted the last text, and every five minutes the server
  looks for one that nothing announced, such as the check of a rule whose lines of code somebody named, or confirmed after they changed its words. While somebody writes in a feature, the steps that read
  the rules wait: two minutes after the last change they begin.

The page says it that way: "It starts by itself within a few minutes. You can leave this page." and **Start it now** for whoever does not want to wait.
Where a person has to do something first, it says that the steps go on after that, and once none is left it says so.

When nothing starts any more, the page says why: the amount is spent, the person may no longer allow it, or the agent
could not start (it has no AI connection, for example). The second look and the questions to experts are always started by people.

A step that was stopped goes on where it was, and nothing is paid for twice.

## No handbook

"Compare" needs something to compare with: files in a folder of the project's knowledge, a connected source, or one file. Without one the step says so.
Nothing else waits for it.

- **Add a file** on the step takes the handbook from your computer. It becomes a file of [Knowledge](knowledge.md), and once its text is read it is chosen:
  press **Add it**. A file whose text cannot be read, or a recording, stays in Knowledge, and the step says that it cannot be compared.
- Do several files belong together? Put them into one folder of Knowledge, or connect the place where they are.

## Limits

- 20 old systems in a project, 200 repositories in one.
- 1 to 10,000 US dollars for the steps that start by themselves.
- The eight languages with the most lines are named, the others are added up.

## Who may do what

Everyone who reads the project's documents sees the systems and their steps. Who may edit the documents names, changes and removes one,
starts its steps, and sees what they cost. What a recovery run may cost, and that steps go on by themselves, is said by who manages the project. No API token does any of it.
