# What the old system does

A company that replaces an old system has to know first what the old one does: which rules are in its code, whether they are
written down right, and who has said so. That takes months, and every week somebody asks where it stands. This page answers
that: one line of seven steps, from the code to rules that experts trust (OLD-1).

> The page is being built ([#1946](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1946)). Until then its numbers are there
> for the web app only, under `…/spec-projects/:projectId/old-system`. What each step does can be used today, on the pages linked below.

## The seven steps

| Step | What happens | Its number | More about it |
| --- | --- | --- | --- |
| **Read** | The code is read and cut into pieces | Programs and jobs | [Business or technical](business-or-technical.md#the-pieces) |
| **Sort** | Agents say which code is about the business, and which only serves the machine | The part that is about the business, in percent of the lines | [Business or technical](business-or-technical.md) |
| **Write** | An agent writes the rules down, area by area | Rules in plain words | [Long recovery runs](recovery-runs.md) |
| **Check** | A second look reads the code again without knowing the text | Rules that both found | [Second look](second-look.md) |
| **Compare** | The old handbook is compared with the rules | What the handbook says otherwise | [Old specs](old-specs.md) |
| **Experts** | People who know the business confirm the rules | Rules that they confirmed | [Rules for experts](rule-checks.md) |
| **Publish** | The result is handed on | | is still to come |

Each step says where it stands:

- **Not begun**.
- **Going on**: agents work, or it goes on by itself, such as on the next day when a limit of the day is reached.
- **Needs you**: nothing goes on until somebody does something, and the step says what. For example, pieces wait for a decision, documents wait to be
  created, or the budget is spent.
- **Done**.
- Its numbers cannot be read just now. The other steps keep theirs.

The numbers are the ones that the page of each step shows. Nothing is counted in another way.

## A system is a group of repositories

Give the old system a name, and say which of the project's repositories are its code. Without a choice it gets every one that belongs
to no other system. A project can have several old systems, such as the policies and the claims of an insurer. Each has its own seven steps,
and a repository belongs to one of them at most.

Naming a system has its code read and a recovery run planned. **Both cost nothing.** A project has one recovery run at a time, so the
run of a second system is planned once the first one's has ended.

A rule belongs to the system whose code it rests on, or whose recovery run wrote it down. With one system that has all of the project's
repositories, every feature document counts, also one that names no code.

Removing a system takes only the group away. What its steps made stays: the sorting, the runs, the documents and the comparison.

**A program** is what the machine starts or calls: a COBOL program, a PL/I procedure, an Assembler module, a script. **A job** is a job of a mainframe
in JCL. What other programs only include, such as a copybook, is counted as a file and with its lines. In languages
such as Java there are no programs in that sense, only files and lines.

## Starting the steps

When one step ends, the page offers the next one, with what it will cost. **No step that costs money starts by itself**, unless somebody
who manages the project says **Go on by yourself up to $…** Then:

- The steps start one after the other: the sorting, the recovery run and, once people have created the proposed documents, the comparison with the
  handbook.
- Together they never cost more than that amount, counted from that moment. Each gets what is left. A recovery run gets less by what one
  more area may cost, because it may finish the area it is at when its budget is spent.
- They work as the person who allowed it, and only while that person still manages the project.
- What a person stopped or paused stays so, and what failed waits for somebody to look at it.
- A push brings new code: it is sorted as long as something is left.

When nothing starts any more, the page says why: the amount is spent, the person may no longer allow it, or the agent
could not start (it has no AI connection, for example). The second look and the questions to experts are always started by people.

A step that was stopped goes on where it was, and nothing is paid for twice.

## No handbook

"Compare" needs something to compare with: files in a folder of the project's knowledge, or a connected source. Without one the step says so. Nothing else
waits for it.

## Limits

- 20 old systems in a project, 200 repositories in one.
- 1 to 10,000 US dollars for the steps that start by themselves.
- The eight languages with the most lines are named, the others are added up.

## Who may do what

Everyone who reads the project's documents sees the systems and their steps. Who may edit the documents names, changes and removes one,
starts its steps, and sees what they cost. What a recovery run may cost, and that steps go on by themselves, is said by who manages the project. No API token does any of it.
