# Old specs, all of them

"There are 300 old specs in SharePoint. Some hold rules the product really has, many are wrong." **Old specs**, in the menu of the
page **Knowledge**, compares a whole folder or a whole connected source with today's documents, over as many runs of the
agent as it takes, and nobody has to start each run (RUL-9). To compare a few files in a chat there is the skill
[Compare old specs](skills.md#compare-old-specs).

It never says which side is right, and it changes no document. A person decides each difference: here, [sorted by
kind](#where-code-and-handbook-differ), or as an [open point](open-points.md).

## Choosing the files

Choose a folder, with everything in the folders below it, or a [connected source](knowledge-sources.md); also one of the organisation
that the project may read. **Look at the files** sorts them, which takes no agent and costs nothing:

- An **empty** file is left out, and so is one whose text **cannot be read**: a scan with next to no text, for example.
  One whose text is still being read waits.
- A file whose [label](confidentiality-labels.md) keeps it from the agent is left out too.
- Of [near-copies](knowledge.md) only the newest is compared whole. Of the others the agent reads only what the newest does not have.

The page then says how many files are left, in about how many runs, and what they will cost. Nothing has started yet.
Until three runs have ended the cost is a first guess, and the page says so; after that it goes by what the runs did cost. While the project has no
rules of the code yet, the page says that looking for them in the files will cost more.

## Comparing

**Start the comparison** asks what all runs together may cost. The agent then takes up to ten files at a time. The next run
starts by itself when one has ended, on the account of the person who pressed the button. A long file is read in parts,
over several runs.

For each statement of an old file the agent says one of these:

| Today's documents | What becomes of it |
| --- | --- |
| say **otherwise** | An [open point](open-points.md#a-rule-that-looks-wrong) with both quotes, to assign and decide. When several files say the same, it is **one** point that names each of them |
| say the same | nothing |
| say **nothing** about it | It is listed under **Only in the old specs**. The agent looks for it once in the code of the project's first repository: **The code does it** or **The code does otherwise**, each with the lines, or **Not found in the code** |

A statement counts only when its words stand in the file, today's words in the document and the lines in the code. What the agent named
without that is left out, and the file says how many there were. An open point that is there already gets the old statement
as another side. A point somebody decided stays decided.

One sentence of an old file can speak against several rules. Each is a difference with an open point of its own, and
[one decision can answer them together](open-points.md#the-same-sentence-beside-something-else). Once a person said at one of them that the
sentence is out of date, the comparison makes no more points about it: another difference with this sentence stays in the list, which names the
point, the person and the day.

### The rules of the code

Then it goes the other way (OLD-4). Each rule of the feature documents that names its lines of code, and of which no file said
anything yet, is looked for in the old files, 30 rules in a run: a file **says the same**, also in other words or units ("24 months" and
"2 years"), it **says otherwise**, or **no file speaks of it**. Then the rule is only in the code. A sentence counts only when it stands in the file.

A rule that gets other words is looked for again when the comparison goes on; until then nothing is decided about its difference. The
comparison comes to it only when lines of code are named for the new words. When there are none, the difference says so: somebody says
at the rule's sources that the code does what it says now (**Still right**, [rule-evidence.md](rule-evidence.md)), and **Continue** is there. So it is for rules that were written after the
comparison. The page of its [old system](old-systems.md) says how many they are and offers to go on. A difference about a
rule that was taken away says that too; its open point can still be decided.

A rule is looked for again when its words change, or when a file changes. After a run that failed the next one takes ten rules, then
three. A rule that was tried three times counts as not looked for, and **Continue** tries it again. The runs count towards the same amount.
The switch [`specs.old_specs_from_code`](../runbooks/kill-switches.md#specsold_specs_from_code) turns this direction off by itself.

### Going on, and stopping

**Stop** starts no more runs. The run that is at work ends, and what it found counts. **Continue** goes on with the next file.
It also takes in files that are new or have changed, and tries those again that could not be compared.

The comparison pauses, and says why:

| Why | How it goes on |
| --- | --- |
| The amount has no room for another run | Press **Continue** with a higher one |
| The limit of the agent's jobs for a day is reached | by itself |
| Three runs failed one after another | Press **Continue** |
| The agent cannot work: no AI connection, something is turned off, or the person who started it may no longer edit the documents | Press **Continue** once that is settled |

While 100 proposed open points wait in a project, a difference gets none of its own. The comparison goes on: the difference is in the
list all the same, and can be decided there.

**A file that changes** after it was compared is compared again, by itself, and no other file is. New files in the folder
wait until somebody presses **Continue**. After **Stop** nothing goes on by itself.

**A label** that a file gets after it was compared: with "Not for AI" what was found in it stays, and the agent does not read the
file again. With "Do not copy" everything that the comparison quotes from it is deleted, and the file counts as left out.

## The result

Each file has one result, and together they are all files:

| Result | It means |
| --- | --- |
| **Says otherwise** | with how many differences |
| **Says the same** | about everything that today's documents cover |
| **Covered by no document** | nothing it says is in any document of today: a missing feature, or a dead one |
| **Near-copy** | with the file it is a copy of. What only it says is in the lists too |
| **Left out**, **Not compared**, **Waiting** | with the reason |

A number leads to the statements of that file. The two lists, **Differences** and **Only in the old specs**, hold those of all files.
A file you are done with can be **marked as replaced** there: from then on the agents and the search
name it as such ([knowledge.md](knowledge.md)).

**Delete** takes the comparison away. The files, the open points and what people decided stay.

## Where code and handbook differ

The page of a comparison, and the step **Compare** of the page
[What the old system does](old-systems.md), sort the differences by kind. A bar for each kind says how many wait for a decision, the longest first,
and leads to them:

| Kind | It means | For example |
| --- | --- | --- |
| **Another number or value** | another number, amount, percentage or length of time | the code sends a reminder after 14 days, the handbook says 20 |
| **Another field or condition** | it depends on something else, or has another exception or edge | "more than 10,000" and "from 10,000"; 80 % of the value today, and 80 % of the sum insured |
| **Another date or period** | another day, it holds from another day, or it happens in another rhythm | from 1 January 2019, and from 1 April 2019 |
| **Only in the code** | a rule with its lines that no old file speaks of | |
| **Only in the handbook** | an old file says it, and neither a document of today nor the code does | |

The agent that reads both sides names the kind. When it does not, the days and numbers that only one side has decide it. The same quantity in another
unit is never a difference: 24 months are 2 years, a month is 30 days, 10 thousand is 10,000. How many rules say the same stands below the bars.

Each difference shows its two sides beside each other: the rule of today with its document and its lines of code, and the sentence of the
old file with its heading, its page and the year of the file. When the rule has a condition that the old sentence does not
mention, a line says so: **As the agent read it, this says nothing about** the age of the customer. A rule that is known not to be what the
code does today stands under **In today's document**, not under **In the code**, with [what is known of the code](drift-checks.md#in-files) below it (QAL-2). The ones with the largest amount of money come first. The kind and the
state are in the address of the page, so a link leads to the same list.

From six differences on, the list has a search and, when they are about more than one document of today, a choice of the document with the
number of its differences. The search takes up to ten words, which all have to be there: in the question, the sentence of the old file, its
heading, the file's name, the rule of today, its document or the path of its code. It looks through all pages of the list, and
never in the words of a file that the reader may not open. Both stand in the address too. The question is a press to choose the difference, as its box is. When two
differences of the list have the same question, each says behind it where it stands.

The page is the one that the sentence begins on. Of a file that was read before this existed, only the page is known on which each passage of
some paragraphs begins: the difference then names a page only when the whole passage is on it. A new version of the file has them all.

The two sides also stand where the rule is: at the rule in its feature document, at a rule that is
[read beside its code](rule-verdicts.md), and on the page of the old file under **What was decided about this file**.

### Deciding

Choose one or more, up to 100 at a time, and say:

| | What happens |
| --- | --- |
| **The code is right** | The rule stays. The page of the old file says at the sentence that it is out of date, with the reason |
| **The handbook is right** | A [bug](tests.md#bugs) is filed for each one: the code should do what the handbook says. The rule stays until the code is changed |
| **Ask the expert** | A rule goes into the [queue of the rules](rule-checks.md) that this person checks, anything else becomes their open point. When they say that the rule is right, it is decided. With any other answer the difference waits again, with the answer beside it |

The first two need a reason in a few words. A decision is written for all that are chosen or for none. What somebody else decided
meanwhile stands, and the page says for how many. **Take back** opens it again. The page of the [open point](open-points.md#a-rule-that-looks-wrong)
of a difference has the same three answers; there the first two can also answer the other points about the same sentence.

A decided difference **does not come back**: a decision belongs to the two sides and not to the comparison, so it also holds after
another run or in a new comparison. It ends when one side says something else.

## Limits

- One comparison of a folder or source in a project, and 50 comparisons in a project.
- 1,000 files in one comparison. The page says how many did not fit: compare their folders by themselves.
- What it may cost: 1 to 10,000 US dollars. A run that has begun ends, so it can be a little more. A run whose machine went away
  before it said what it cost counts with all that it was allowed to use, so the page can show more than the runs did cost.
- 60 differences and 60 statements that no document has, of one file in one run. A file that has as many says that there may be more.
- A file is tried three times before it counts as not compared, and a rule three times before it counts as not looked for.
- 30 rules in one run of the other direction. 100 differences in one decision, and a reason of 2,000 characters.

## Who may do what

Everyone who reads the project's documents sees the page, with the files that they may read themselves: a file with
[readers of its own](knowledge-sources.md) is neither listed nor counted for others. Everybody of the project reads an open point, so a difference in
such a file, or in one with a [confidentiality label that asks first](restricted-sources.md), gets none by itself. Who may edit the documents chooses a folder or source, starts,
stops, deletes and decides about differences. Marking a file as replaced needs the right to manage the knowledge files. The agent reads only what the person
who started it may read. Guests of a project do not see the page. No API token and no automation starts a comparison or decides a difference.

A sentence of a file that somebody may not read is not shown to them, nor its heading, page or name: they see that there is a difference, its kind
and what the code does, and somebody who can open the file decides it. The numbers are the same for everybody. An expert can only be asked
about sentences that everybody of the project may read.

## What is kept

The result of each file, the statements that were found with their quotes, which rules were looked for, and the cost. Of a decision: who made it,
when, why, and the words of the rule; of the old sentence only a digest, so a file that is taken away leaves no words here. When a file is deleted, what was found in it goes with
it; when its text is [removed](removed-files.md) as well. The project's activity and the audit log say that somebody made, started,
stopped or deleted a comparison and how many files a run compared, never a file's name or a statement.
