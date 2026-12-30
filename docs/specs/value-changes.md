# A changed value is changed everywhere

A meeting decides that the limit for a second approval is 10,000 euros and no longer 5,000. The sentence that says so is changed in a minute. The other
eight places that still say 5,000 (a rule of another feature, a table, a test case, a work item) are not, and three weeks later somebody builds the wrong
one. When a value, a name or a rule changes in a page of a project, the program finds every other place that still has the old one, an agent says where it
means the same, and one press changes them all (SOU-3).

## When it looks

It looks a few seconds after somebody changed a page: typed it, accepted a suggestion, or took what a meeting decided
([knowledge.md](knowledge.md#what-a-meeting-decided)). It looks at requirements, designs, tasks, features, the project's documents and its contracts, and
notices three kinds of changes:

| What changed | Examples |
| --- | --- |
| A value in a sentence, a table or a list | an amount, a share, a number of things, a date, a time of the day, a duration, a range ("5 to 10 days") |
| The name of a feature, or a word of the project's list of [terms](terms.md) | "Approval" is "Release of an invoice" |
| A rule that is gone, or says the opposite | the criterion 004.1 was deleted |

Two values that change in one sentence are two changes. A value that changes back at once is none. While somebody types, it waits until the page is quiet.

## What it finds

Pages and their titles, test cases and test data, work items, terms, comments, drawings, the lines of code of the project's repositories, and what a
released version says. A value is found however it is written: "5,000 euros", "EUR 5k", "5.000 €", "five thousand euros", "4,999.99 euros" in a test of the
edge, "30 days" and "a month". What it finds, it finds without an agent, in a second or two, also in a project with 1,000 pages.

**The same number is not the same thing.** "5,000 euros a month for the hosting" stays. An agent reads the sentences, and nothing but them, and says of
each whether it means the same as the one that changed, another thing, or that it is not sure, with a reason of a few words. It costs less than 3 cents.
Without an AI connection, or when the agent does not answer, everything is found all the same, and you say yourself what means the same.

## Where you see it

After you accepted a suggestion, the tab **A value changed** opens beside the page, before the others. It says what is another one now, who decided it and
when (with the place in the recording, if it was a meeting), and lists every other place with its page and its sentence. After typing in the text the tab
opens by itself only when the side panel is open: nothing moves the lines while you write. As long as something waits, the bar above the page says
**a value changed**, for everybody who may suggest or comment; press it to open the list.

What means the same is ticked. What an agent was not sure of is not, and says why. **Look** opens the page of a place, marks the words, and keeps the list
beside it; the browser's Back leads to where you were. For a day after everything was changed the tab stays, so that you can take it back.

When the code was read for a rule before its value changed, the home of the project names the page under "Waits for you", too. Beside the page there is no
second card for it: the list is there.

## What you can do

- **Change them all**, or only those that you tick. When no agent has read them, **Tick all** ticks every place at once, after you looked through them.
  Nothing is written before you press. Each place gets the new value in the form that it had: "EUR 5k" becomes "EUR 10k", "five thousand" becomes "ten
  thousand".
- **Leave them, with a flag**: each place gets a [comment](comments.md) that says what it contradicts and who decided the new one. The places
  count as open until somebody resolves the comment with the new words in the text.
- **They mean something else**: the places leave the list, and come back only with another change.
- **Make a work item** for the code that still has the old value. It names the files and lines. The program never writes code here.
- **Go back**: everything that was written goes back, except where somebody wrote something else since. A change can be taken back for 90 days.

Each place follows the rights that you have there. Where you may only suggest, a [suggestion](suggestions.md) is made; where you may only comment, a flag;
and in a line of code or a drawing a suggestion does not fit, so it is a flag too.

**What stays.** Work that is done, a page that is approved or signed ([approvals.md](approvals.md)), and a released version say what was true then. They are in the list with
the reason, and are never changed. An approved page can get a flag; open it for editing to change it.

**What moved meanwhile.** Only words that are still what they were are changed, also when the page is open in somebody else's editor. A place that says
something else by now is left alone, and the list says so. When the program stops in the middle, it goes on with the rest by itself; no place is changed twice.

## When an agent changes a value

An agent that suggests another value for one sentence is told at once where else the old one stands, with the sentences, so that the same answer brings
the new one to the places that mean the same. It names the ones that it left, and those that it cannot change with this tool, such as a test case. What it
suggests waits for you as any other [suggestion](suggestions.md). It is told only of pages that the person it works for may open. The list beside the page and
the comparison with the code ([drift-checks.md](drift-checks.md)) read a value with the same functions, so none of them says something else about "5.000 €"
and "five thousand euros".

## Who sees what

You see only places in pages, code and test cases that you may open. Where there are more, the list says how many, and nothing else about them. Somebody
who has a role in a [part of the project](areas.md) only is not told that there are others: the number alone would say that a value stands in a page that
they may not know of. For the same reason no agent reads the rest of the project in their name; their list says "not sure" until somebody else looks at it.
Viewers see the list and change nothing. A personal API token does not reach it: these are decisions in a browser.

## The switch

It is part of [`specs.full_depth`](../runbooks/kill-switches.md#specsfull_depth). Off, nothing is noticed, nothing is kept of a text before its change, and no page has the tab. What was
changed everywhere can still be taken back.
