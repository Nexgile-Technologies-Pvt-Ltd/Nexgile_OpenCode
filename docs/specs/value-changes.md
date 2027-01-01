# A changed value is changed everywhere

A meeting decides that the limit for a second approval is 10,000 euros and no longer 5,000. The sentence that says so is changed in a minute. The other
eight places that still say 5,000 (a rule of another feature, a table, a test case, a work item) are not, and three weeks later somebody builds the wrong
one. When a value, a name or a rule changes in a page of a project, the program finds every other place that still has the old one, an agent says where it
means the same, and one press changes them all (SOU-3).

## When it looks

It looks a few seconds after somebody changed a page: typed it, accepted a suggestion, or took what a meeting decided
([knowledge.md](knowledge.md#what-a-meeting-decided)). It looks at requirements, designs, tasks, features, the project's documents and its contracts, and
notices these kinds of changes:

| What changed | Examples |
| --- | --- |
| A value in a sentence, a table or a list | an amount, a share, a number of things, a date, a time of the day, a duration, a range ("5 to 10 days") |
| The name of a feature, or a word of the project's list of [terms](terms.md) | "Approval" is "Release of an invoice" |
| A rule that is gone, or says the opposite | the criterion 004.1 was deleted |
| A rule that a [meeting](knowledge.md#what-a-meeting-decided) decided anew, and what it said is not part of the product | "each night in one file" is "at once, after the last approval" now ([below](#a-rule-that-a-meeting-decided-anew)) |

Two values that change in one sentence are two changes. A value that changes back at once is none. While somebody types, it waits until the page is quiet.

## What it finds

Pages and their titles, test cases and test data, work items, terms, comments, drawings, the lines of code of the project's repositories, and what a
released version says. A value is found however it is written: "5,000 euros", "EUR 5k", "5.000 €", "five thousand euros", "4,999.99 euros" in a test of the
edge, "30 days" and "a month". What it finds, it finds without an agent, in a second or two, also in a project with 1,000 pages.

**The same number is not the same thing.** "5,000 euros a month for the hosting" stays. An agent reads the sentences, and nothing but them, and says of
each whether it means the same as the one that changed, another thing, or that it is not sure, with a reason of a few words. It costs less than 3 cents.
Without an AI connection, or when the agent does not answer, everything is found all the same, and you say yourself what means the same.

**Examples beside the old limit are found, too.** With a limit of 5,000 euros a page says "when a clerk corrects the amount from 4,000 to 6,000 euros,
the product asks for two approvers". With 10,000 that is wrong, and nothing in it says 5,000. So the program also takes the sentences, cells, test
cases, work items and terms with a value between the old and the new one, at most 60, and the agent says which of them the limit decides. Only those
are in the list, with what no longer fits, and with an example that does: as far from the new limit as the old one was from the old limit, so 6,000
becomes 12,000, and as round. Where there is no such number, a person writes it. A cost of 6,000 euros a month, or a limit of its own in the next
sentence, is not listed. Nor is an example that no agent has read, or one that is exactly the new value.

**Files in Knowledge stay as they are.** A brief that says "up to 5,000 euros one approval is enough" says what was true when somebody wrote it, and nobody
rewrites it. Below the list stands which files still say the old value, each with its sentence and a link that opens the file there. So you know which
of them a newer file should [replace](knowledge.md), or which one a later reader has to doubt. They do not count among the places that wait for you, and when only a
file still says the old value, there is no list. Not named are the meeting that decided it, other transcripts and recordings, a file that is no longer valid,
one that a newer file replaced, and a file that not everybody in the project may open.

## A rule that a meeting decided anew

"Each night all approved invoices go to the ledger in one file" became "After its last approval an invoice goes to the ledger at once". No value and no name
was exchanged, and the other pages tell the old rule in words of their own: the goal "a nightly ledger file", a journey with "the next morning", a test
that waits for the night. Once somebody took over what the meeting decided, the program picks the sentences, headings, cells, names, test cases and work
items that share two words with the rule, or one that few others have, those that have most of the old rule first, and an agent reads them, at most 120 in one go. It names the ones that still tell the old
rule, says why, and writes how each has to read then, with nothing that the decision does not say. A sentence with a word that only the old rule has ("nightly")
is read first, and the agent has to answer for each: it no longer fits, or why it does. When a large project has more of these than one question holds, the agent goes on
with the next ones, up to about 480 sentences, and the list grows while it reads; you can change what is there already. One that it leaves out is asked about again, and when it says nothing
again, the list shows that sentence as not sure, for a person to read. The sentence that goes on after the rule itself is read with it, whatever its words are: after
"that approval stays valid" the words "Only the next person sees the new amount" rest on the old rule, too. Rules that were decided together are asked about together:
a sentence that tells two of them is in the list of one, and its new words are right with everything that the meeting decided. It takes a few seconds and costs about a
cent.

- The list shows the rule **Before** and **Now**, and below each sentence what it **becomes**, or that it is taken out. A sentence that needs a number, a
  name or a reason that nobody said has no new words: a person writes them.
- **Change them** makes a [suggestion](suggestions.md) in each page, with the rule as its reason. Somebody reads and accepts it there. The name of a page, a test case and a work
  item have no suggestions: they are changed when you press.
- What the meeting itself decided is no place of another of its rules, and neither are the new words that were taken for one of them: no decision takes back
  another one. Only a sentence in which it changed something else, and which still has a word of the old rule from before, is asked about.
- It works the same for a rule that the meeting took back, and for what it said is not part of the product, or not yet: a page that still promises it is named.
  Of "Credit notes, not in the first version" the agent answers for every sentence that names credit notes, also for a tab in a list of four.
- A diagram that is written down in a page is read line by line: "one nightly file" on an arrow gets a flag with the words that it should have.
- A rule that only got another value or name, or one thing more, asks no agent: the value and the name are found as above.
- Only what a meeting decided is looked for in this way, not what somebody words otherwise by hand. Without an AI connection, or without an answer, only the places that have the old
  sentence itself are in the list, and when there are none, there is no list.

## Where you see it

After you accepted a suggestion, the tab **A value changed** opens beside the page, before the others. It says what is another one now, who decided it and
when (with the place in the recording, if it was a meeting), and lists every other place with its page and its sentence. After typing in the text the tab
opens by itself only when the side panel is open: nothing moves the lines while you write. When you went on in the panel meanwhile, in the comments for
example, they stay, and the tab has a mark. A list that you ticked something in, or chose, stays when another one comes: the new
one stands above it. As long as something waits, the bar above the page says
**a value changed**, for everybody who may suggest or comment; press it to open the list.

What means the same is ticked. What an agent was not sure of is not, and says why. A sentence that has the new value beside
the old one ("at most 3 or 4 tools?") is not ticked either: it would say one thing twice, so read it. **Look** opens the page of a place, marks the words, and keeps the list
beside it; the browser's Back leads to where you were. For a week after everything was changed the tab stays, so that you can take it back. Later its
line under [**What happened**](versions.md) opens the page with the same list.

When the code was read for a rule before its value changed, the home of the project names the page under "Waits for you", too. Beside the page there is no
second card for it: the list is there.

## What you can do

- **Change all 11**, or only those that you tick. When no agent has read them, **Tick all** ticks every place at once, after you looked through them.
  Nothing is written before you press. Each place gets the new value in the form that it had: "EUR 5k" becomes "EUR 10k", "five thousand" becomes "ten
  thousand".
- **Leave them, with a flag**: each place gets a [comment](comments.md) that says what it contradicts and who decided the new one. The places
  count as open until somebody resolves the comment with the new words in the text.
- **The other 2 mean something else**: the places that you did not tick leave the list, and come back only with another change.
- **Make a work item** for the code that still has the old value. It names the files and lines. The program never writes code here.
- **Take it back**: everything that was written goes back, except where somebody wrote something else since. A change can be taken back for 90 days.

Each place follows the rights that you have there. Where you may only suggest, a [suggestion](suggestions.md) is made; where you may only comment, a flag;
and in a line of code or a drawing a suggestion does not fit, so it is a flag too.

**What stays.** Work that is done, a page that is approved or signed ([approvals.md](approvals.md)), and a released version say what was true then. They are in the list with
the reason, and are never changed. An approved page can get a flag; open it for editing to change it.

**What moved meanwhile.** Only words that are still what they were are changed, also when the page is open in somebody else's editor. A place that says
something else by now is left alone, and the list says so. When the program stops in the middle, it goes on with the rest by itself; no place is changed twice.

## When an agent changes a value

An agent that suggests another value for one sentence is told at once where else the old one stands, with the sentences, so that the same answer
brings the new one to the places that mean the same. It names the ones that it left, and those that it cannot change with this tool, such as a test
case. What it suggests waits for you as any other [suggestion](suggestions.md). Sentences with a value between the old and the new one are told to it
apart, for it to give an example that fits. It is told only of pages that the person it works for may open. The list beside the page and the
comparison with the code ([drift-checks.md](drift-checks.md)) read a value with the same functions, so none of them says something else about "5.000
€" and "five thousand euros".

## Who sees what

You see only places in pages, code and test cases that you may open. Where there are more, the list says how many, and nothing else about them. Somebody
who has a role in a [part of the project](areas.md) only is not told that there are others: the number alone would say that a value stands in a page that
they may not know of. For the same reason no agent reads the rest of the project in their name; their list says "not sure" until somebody else looks at it, and of a [rule](#a-rule-that-a-meeting-decided-anew) that they took over it has
only the places with the old sentence itself.
A file of Knowledge that you may not open is not in your list and is not counted either.
Viewers see the list and change nothing. A personal API token does not reach it: these are decisions in a browser.

## The switch

It is part of [`specs.full_depth`](../runbooks/kill-switches.md#specsfull_depth). Off, nothing is noticed, nothing is kept of a text before its change, and no page has the tab. What was
changed everywhere can still be taken back.
