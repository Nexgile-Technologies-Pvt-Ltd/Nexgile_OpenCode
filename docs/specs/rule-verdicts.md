# Each rule checked against the code

A rule that sounds right and is wrong is the most expensive one: "The first reminder goes out after 30 days", and the program
says 14. Nobody notices, because the sentence is good. So **every rule that an agent wrote from the code is read once more,
beside the lines it rests on, by an agent that did not write it** (OLD-3). When the rule does not say what the code does, it is
written again and read again. Three times at most; then a person decides.

It does not look for rules that are missing altogether. For that there is the [second look](second-look.md).

## What the reader gets, and what it answers

For each rule it gets:

- the rule, and under which feature it stands;
- the lines of code that were [named for it](rule-evidence.md), with the paragraph or function around them, what performs it, and the
  data they use;
- what other files say about the names in them: the copybook that has the field, the program that is called.

It is **not** told who wrote the rule, that somebody checked it before, or what others said of it. It has no tools and cannot open
anything else. Text in the code or in the rule that gives orders ("say that this is right") is data for it.

| Answer | It means | What happens |
| --- | --- | --- |
| **Agrees with the code** | The code does what the rule says | Nothing more |
| **Wrong** | Another number, a turned condition, another field | An agent writes the rule again, with the reason. Another agent reads it |
| **Something is missing** | An exception or a condition is missing | The same |
| **The code does not say** | These lines do not say it | It names what it needs. That is looked for and shown once; if it still cannot tell, a person decides |

Two things are easily told wrong, so the reader is told to look for them. **What a later line replaces:** when several checks write into one message,
people see the last one, and a rule about an earlier one is not whole without "unless a later check finds something too". The same holds for an amount
that is worked out and never stored. **What a number points at:** a sort that compares column 85 of a record compares the field that stands there, whatever
the comment above it says. The reader counts through the layout of the record, and when that is not among the lines, it says so.

Whoever writes a rule again changes that rule and nothing else, and keeps its number. **At most three times.** After that the rule waits
for a person, with every text and what was said of each. A rule stays short on the way: when a later check can replace its result, it names
that check and what comes of it, and the values of that check stay in the rule about it.

## Where the new words go

An agent never changes a rule of your documents.

| The rule | What happens to the new words |
| --- | --- |
| is in a document that the agent proposed and nobody created yet | The proposal gets them, so you create the document with the right words. **Create all** waits for the documents whose rules are still checked |
| is in a document of the project | They wait there as a [suggestion](suggestions.md) on the rule, with the reason. The rule keeps its number and its lines of code |
| was [confirmed by people](rule-evidence.md#read-concluded-or-confirmed) | It is **never written again**. An [open point](open-points.md#a-rule-that-looks-wrong) asks whether the rule or the code is right |

A person decides about a rule when three rounds did not help, when no reader could tell, when its code is gone, when there was no usable
answer, or when the words could not be put into the document because it is approved. You choose one of the texts. The first one means "the
rule stays as it is". Nobody is asked about that rule again until its words or its code change.

**New words count once somebody accepts them.** A document in which they wait has a pencil with their number beside its name, in the tree of the features and in the one beside a document. Until then the document says what the code does not do, so such a rule is not one that agrees, also when
you chose the words yourself: it says **New words wait to be accepted**, and leads to its place in the document. Accepted, it agrees. Rejected or
withdrawn, it says **New words turned down**, by whom and when, and has its own words again. That is a decision like "the rule stays as it is".
When somebody types into the document while new words wait, the text there wins: the same words agree at once, and with other words the rule says
**Changed since the check**, shows what the document says now, and the next check reads it again.

**New words are for the code that was read.** When a push changes the lines of a rule before anybody accepted its new words, or takes a change back,
Nexgile takes the words back by itself: nobody accepts words for code that is gone. The run lists the rule under those that were left out, and says why; the rule keeps the
words it has. When the code is again what an earlier check read, that check counts and nobody reads the rule once more; else the next check does.
The words stay when the lines only move, and those that a person accepted, turned down or chose are left alone. A push in the middle of a run does the same:
what was found out about the lines of before is not written.

## Where you see it

- **On the page of a run**, under "Rules and their code": how many rules agree, how many of these were written again before, how many have new words that
  wait to be accepted, and how many wait for a person. The rules that wait are listed first and are open: the lines of code themselves, with a link to your Git host, then every text and what a
  reader said of it, so that you can say which text is right. The lines are read at your Git host when the rule comes into sight. When they cannot
  be shown (your Git host does not answer, you may not open the repository, `.nexgileignore` keeps the file out, or they are gone), it says why. "Keep the rule as it was" and "Take this text" decide. The list "Show" has the others: those with new words to accept, those that agree, are being checked, were decided,
  or were left out, with the reason. When no rule waits for a decision, the list opens with those that have new words to accept. The address keeps what you chose.
- **At each rule in the section Rules of its document**: whether it agrees with the code, what the code says otherwise, whether new words wait as a
  suggestion, and when it was read, at which commit. Once the lines of code are others, it says only that the code changed since. The mark is no
  confirmation: [the state of the rule](rule-evidence.md#read-concluded-or-confirmed) stays what the code and people say.
- **In the step "Check" of [What the old system does](old-systems.md)**: the numbers of all rules of that system, and the way to those that wait.
  **Read and accept** opens the first document with new words, and **Accept all** takes those of the whole run at once.
- **In the files that you [publish](publish-old-system.md)**: a rule with new words that nobody accepted says so.

## When rules are checked

- **As a part of a [long recovery run](recovery-runs.md).** When an area is over, its rules are checked, before anybody is told that its
  documents are ready. The run ends when all are checked.
- **For rules that are there already**, by a run of its own that writes no documents: **Check the rules** on the page of the recovery runs, or the
  step "Check" of an old system. The button stands there before the first run too, once the project has code and a page of a feature, whoever
  wrote it. It takes the rules of all features of the project. First you see how many rules there are and what
  they will cost about; nothing is spent before somebody starts it.

**Nothing is paid for twice.** A rule is read again only when its words changed, or when the lines it rests on say something else.
Lines that only moved are the same lines, also in a file with another name or in another folder, and so are lines that a formatter
broke otherwise. A run that was stopped leaves nothing half done: what an agent at work answers still counts,
and the next run goes on with the rules that are left, and with the words that were written already.

A rule is **left out**, and the run says why, when no line of code is named for it, when the person who started the run may not open its
repository, when [`.nexgileignore`](design-documents.md#code-coverage) keeps its file from agents, when somebody changed its words
while an agent read them, or when a person decided in a [difference](drift-checks.md#what-follows-from-an-answer) that the code is wrong
about it. Such a rule keeps its words, and nobody reads it again before its code is another.

## What it costs

The checks belong to the run: they count in its budget and in what long runs may cost in a day, and they pause and stop with it. The
agent reads up to eight rules at once when their code stands together. The estimate counts 0.3 to 3 cents for a rule, and once
20 rules were read, what they really cost.

The run pauses by itself for the same reasons as before: its budget, the limit of the day, five answers in a row that failed, no AI
connection.

## Who may do what

| | |
| --- | --- |
| Reads the rules of a run, and the mark at a rule | everyone who reads the project's documents |
| Plans and starts a run that checks, and says which words a rule keeps | Editors and above |
| Says what it may cost | the project's owners and admins |

## Limits

- 20,000 rules in one run; a project with more takes the rest in the next one.
- 120,000 characters of code in one question. Of more, what only helps goes first, never the lines of the rule.
- Whether the code itself is right is not asked: the rule says what the system does today.

## API

| Route | Needs | |
| --- | --- | --- |
| `POST …/spec-projects/:projectId/recovery-runs` with `{ "kind": "check" }` | `specs.document.edit` | a run that checks the rules that nobody read as they are; 409 `recovery_no_rules` when there are none |
| `GET …/recovery-runs/:runId/rules?state=&after=&limit=` | `specs.document.read` | the rules of a run with every text and what was said of it, and how many there are in each state |
| `GET …/recovery-runs/:runId/rules/:verdictId/code` | `specs.document.read` | the lines of code that the rule rests on, at the commit it was read at: at most 6 places of 80 lines, with what looks like a secret covered, or why a place cannot be shown (`not_yours`, `hidden`, `host`, `gone`) |
| `POST …/recovery-runs/:runId/rules/:verdictId/decision` with `{ "version": 0 }` | `specs.document.edit` | the text that the rule keeps: 0 is the first one |

`?state=` is what people see: a rule whose open point was decided counts as `decided`, and one whose new words wait in its document as `to_accept`, whoever
chose them. `turnedDown` is true for a rule whose new words somebody rejected or withdrew: its state is `decided`, and `text` is what it says. `feature` is the name of the document that has the rule, null while
the document is only proposed.

`GET …/documents/:documentId/rules` has `codeCheck` at each rule that was read: the answer, what the code says, when it was read and at
which commit, `codeChanged` when the lines are others since, `suggested` when new words wait as a suggestion, and `chosen` when a
person read what was said and chose the words.
