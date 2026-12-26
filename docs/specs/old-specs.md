# Old specs, all of them

"There are 300 old specs in SharePoint. Some hold rules the product really has, many are wrong." **Compare old specs** on the
**Knowledge** page compares a whole folder or a whole connected source with today's documents, over as many runs of the
agent as it takes, and nobody has to start each run (RUL-9). To compare a few files in a chat there is the skill
[Compare old specs](skills.md#compare-old-specs).

It never says which side is right, and it changes no document. A difference is an [open point](open-points.md) that somebody decides.

## Choosing the files

Choose a folder, with everything in the folders below it, or a [connected source](knowledge-sources.md); also one of the organisation
that the project may read. **Look at the files** sorts them, which takes no agent and costs nothing:

- An **empty** file is left out, and so is one whose text **cannot be read**: a scan with next to no text, for example.
  One whose text is still being read waits.
- A file whose [label](confidentiality-labels.md) keeps it from the agent is left out too.
- Of [near-copies](knowledge.md) only the newest is compared whole. Of the others the agent reads only what the newest does not have.

The page then says how many files are left, in about how many runs, and what they will cost. Nothing has started yet.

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

### Going on, and stopping

**Stop** starts no more runs. The run that is at work ends, and what it found counts. **Continue** goes on with the next file.
It also takes in files that are new or have changed, and tries those again that could not be compared.

The comparison pauses, and says why:

| Why | How it goes on |
| --- | --- |
| The amount has no room for another run | Press **Continue** with a higher one |
| The limit of the agent's jobs for a day is reached | by itself |
| 100 proposed open points wait in the project already | by itself, once some are decided or dismissed |
| Three runs failed one after another | Press **Continue** |
| The agent cannot work: no AI connection, something is turned off, or the person who started it may no longer edit the documents | Press **Continue** once that is settled |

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

**Delete** takes the comparison away. The files and the open points stay.

## Limits

- One comparison of a folder or source in a project, and 50 comparisons in a project.
- 1,000 files in one comparison. The page says how many did not fit: compare their folders by themselves.
- What it may cost: 1 to 10,000 US dollars. A run that has begun ends, so it can be a little more. A run whose machine went away
  before it said what it cost counts with all that it was allowed to use, so the page can show more than the runs did cost.
- 60 differences and 60 statements that no document has, of one file in one run. A file that has as many says that there may be more.
- A file is tried three times before it counts as not compared.

## Who may do what

Everyone who reads the project's documents sees the page, with the files that they may read themselves: a file with
[readers of its own](knowledge-sources.md) is neither listed nor counted for others. Everybody of the project reads an open point, so a difference in
such a file, or in one with a [confidentiality label that asks first](restricted-sources.md), gets none by itself. Who may edit the documents chooses a folder or source, starts,
stops and deletes. Marking a file as replaced needs the right to manage the knowledge files. The agent reads only what the person
who started it may read. Guests of a project do not see the page. No API token and no automation starts a comparison.

## What is kept

The result of each file, the statements that were found with their quotes, and the cost. When a file is deleted, what was found in it goes with
it; when its text is [removed](removed-files.md) as well. The project's activity and the audit log say that somebody made, started,
stopped or deleted a comparison and how many files a run compared, never a file's name or a statement.
