# The state files

The skill keeps its state in `.nexgile/work/<KEY>/` at the top of the repository, one folder per work item. Each file
is short Markdown that a person can read in the pull request. Replace the words in angle brackets; leave out a section
that has nothing to say.

## plan.md

```markdown
# <KEY>: <title>

Item: <url> (read at version <version>)
Branch: <branch>

## Goal

<One or two sentences, in your words: what changes for the people who use it.>

## Team rules

<The rules of the project's Agent operating guide that apply to this item, quoted, each with its section, such as
"> Commit messages start with the work item's key. (Branches and commits)". Or, without a guide:
"The project has no Agent operating guide: this skill's defaults apply.">

## Acceptance criteria

| # | Criterion, as the item gives it | How it is met | How it is checked |
| --- | --- | --- | --- |
| 1 | <criterion> | <the change that meets it> | <a test, a command, or a step by hand> |

## Approach

<The files and modules that change and why. What stays out of this item.>

## Risks and open questions

- <A risk, or a question, with the comment that asked it when there is one.>
```

## checklist.md

```markdown
# <KEY> checklist

- [ ] Read the item and its context (context.md)
- [ ] Claimed: In progress
- [ ] Plan written
- [ ] <one line per step of the approach>
- [ ] Criterion 1: <criterion, short>
- [ ] Read my own diff once
- [ ] Checked by an agent that did not build it: check 1
- [ ] Check: `<command>`: <result>
- [ ] Pull request opened: <address>
- [ ] Pull request linked to the item
- [ ] In review, with a note
```

Tick a line (`- [x]`) when it is done, and add lines as the work shows what it needs. A line that cannot be done says
why, after the text: `- [ ] Check: bun test (fails: the fixture server needs Docker, reported in the note)`.

## context.md

```markdown
# <KEY> context

## Read

- Item <KEY>, version <version>
- <document kind> of <spec>, revision <revision>: <what matters in it>
- Comment thread on <document>: <the decision>
- Chat <title> shared by <name>: <what was decided>
- Knowledge file <name>, version <version>: <what matters in it>
- Code: <paths>, and the repository's instructions in <file>

## Decisions and assumptions

- <What you decided or assumed, and why.>

## Questions asked

- <The question, where it was asked, and the answer once there is one.>
```

## review-log.md

```markdown
# <KEY> review log

## Read once, by the builder

Diff: <branch point>..<commit>, <n> files

| # | Criterion | Met? | Where |
| --- | --- | --- | --- |
| 1 | <criterion> | yes / no / partly | <file and test> |

Findings:

- <What is wrong or missing, and the fix (commit), or "none".>

## Check 1, by an agent that did not build it

Diff: <branch point>..<commit>, <n> files

- stops, criterion 2, <file>:<line>: <what is wrong, and how it shows>. <The fix (commit), or "not a problem because …".>

## Check 2

...
```

`<commit>` is the last commit that was read, written once when that reading is done. Commits made after it, such as the
one that adds this log, do not change it: never amend the line to name them.
