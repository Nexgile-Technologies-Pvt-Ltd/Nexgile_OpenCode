# Business or technical

Most of the code of an old system is not about the business. A program that works out a premium also opens files, reads the
next record, takes checkpoints and writes a log. Only a part says what the company decided: who may sign a contract, what it
costs, which day counts. Whoever writes down the rules of the old system needs that part, and nobody should pay for rules
about opening a file (OLD-2).

So the code is cut into **pieces**, and each piece gets one kind:

| Kind | It means | An example |
| --- | --- | --- |
| **Business** | It decides or works out something that people outside of IT would name | "Nobody above 60 may sign a new contract" |
| **Technical** | It only serves the machine | Open a file, read the next record, take a checkpoint |
| **Both** | It has a rule and, beside it, a task of its own for the machine | It refuses a customer below 18, closes the file and goes on |

You start the sorting, answer what the agents leave to you and look at all pieces in the step "Sort" of
[What the old system does](old-systems.md).

## The pieces

A piece is what a programmer would call one thing: a paragraph of a COBOL program, a function or a method, a step of a job.
What stands between them, the data of a program for example, is a piece too, so every line of code is in exactly one. A piece
of more than 250 lines is cut into parts, so that no rule is lost at the end of 3,000 lines.

Cutting the code takes no agent and costs nothing. Left out are tests, documents, settings and data, and everything that
[`.nexgileignore` or the project's rules](design-documents.md#code-coverage) leave out. A file that is too large or has no text is counted, and
the numbers say how many there are.

A repository is in one sorting at most, so a piece has one kind.

## Two agents, each without the other

Somebody says what the agents may cost, and starts them. Two agents then read each piece:

1. The first is asked **what in the code is about the business**.
2. The second is asked **what somebody would write anew** if they built the system on other machines.

They read the same code and answer two different questions. **Neither is told that there is another one**, nor what it said.

- Both say the same: the piece has its kind, with one sentence that says why.
- They do not, or one of them gave no usable answer when it was asked twice: a **third agent** reads the code and both
  reasons. It decides when it is sure and agrees with one of the two.
- Else a **person** decides. So does a person when neither of the first two answered. Nothing decides for them, however long it waits.

The agents see the code of the pieces and nothing else: no tools and no files, passwords and keys are covered, and what stands in the code is data
to them. A comment that says "this is technical" is a hint at most.

## What a person says

A person can say what any piece is, before the agents or after them, and that counts more than what the agents said. The answer lists
the pieces that are called alike, such as `9000-CLOSE-FILES` and `0900-CLOSE-FILES`, or that say the same, and that have another
kind. The person takes them along, or leaves them. Nothing follows by itself.

Two people can go through the same list. When both answer about one piece at the same moment, the first answer stands. The second person
reads who said what, and can still say otherwise with another press.

## What follows from it

A [long recovery run](recovery-runs.md) writes rules only out of the pieces that are about the business, or about both. For the technical ones each area
has one line in one of its designs, so that nothing is left out in silence. A piece that nobody has settled yet counts as
business. Each area uses what is known when its turn comes, so what you say later changes the areas that are still to be written.

## When the code changes

After a push only the files that changed are read again, and in them only the pieces that say something else are sorted
again: a change of one paragraph sorts one paragraph. A piece that only moved, in its file or to another one, keeps its
kind and what a person said of it. Code that stands word for word at another place is not paid for twice; what a person said of the one
is not said of the other.

A sorting that is done goes on by itself with new code, for as much as is left of its budget. One that is stopped, or that was never started, only
counts what waits.

## Going on, and stopping

**Stop** starts no more agents. Those at work end, and what they say counts. The sorting pauses by itself, and says why:

| Why | How it goes on |
| --- | --- |
| The budget has no room for another job | Start it again with a higher one |
| The limit of the agent's jobs for a day is reached | by itself |
| Three jobs failed one after another | Start it again |
| The agent cannot work: no AI connection, something is turned off, or the person who started it may no longer edit the documents or open the repository | Start it again once that is settled |

Starting again also asks the agents once more about pieces for which none of them had a usable answer, and reads repositories
that could not be read.

## What it costs

Before the start there is a range for what waits, and the budget that is offered is its upper end. The range comes from what the agent's last
jobs with the same model cost, whatever they were about, or else from the price that was entered for the model. Only when neither says it, it
goes from a small model to a large one, and is twenty times as high at its upper end. After three jobs of the sorting it is worked out from what they cost. In our own
measurement with a small model for the first two agents and a large one for the third, 100,000 lines of code would cost 9 to
14 US dollars ([the numbers](../../apps/platform-api/bench/old-systems/README.md)). It depends on the model and the code.

## How often it is right

In the same measurement 98 % of 200 pieces were what a person had said they are, and 88 % of 111 pieces of systems that nothing had
been adjusted to. Most mistakes are on the safe side: a technical piece counts as business. A rule that was called technical came to 1 in 108.
So look through the pieces that wait for you, and at a few of the technical ones, before you rely on it.

## Limits

- 20 sortings in a project, 200 repositories in one, 50,000 files with code in a repository.
- 1 to 10,000 US dollars. A job starts only when what it may cost fits in the budget. A job whose machine went away before it said what it cost
  counts with all that it was allowed to use.
- One place of the organisation's agent jobs is always left for other work, and a sorting never has more than 8.
- A person decides about 200 pieces at once.

## Who may do what

Everyone who reads the project's documents sees the sorting, its numbers and its pieces. Who may edit the documents starts,
stops and deletes it, and says what a piece is. The code of a piece is shown only to who may open its repository, and the agents
read only what the person who started them may open, where the organisation asks for that
([ask-the-agent.md](ask-the-agent.md#whose-access-the-agent-reads-with)). Guests of a project do not see it, and no API token starts one.

## What is kept

For each piece its name, its place and its lines, what the agents and the person said, and a digest of the code. **The code itself is not kept.**
The project's activity and the audit log say that somebody made, started, stopped or deleted a sorting, or decided about how many
pieces, never a path, a name or a word of the code.
