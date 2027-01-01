# Stacks of pull requests

A large change is easier to read in steps. In a workstream the coordinator can make it a stack (PRQ-10): each part is a thread of its own, its branch stands on
the branch of the part before it, and its pull request goes into that branch. So each pull request shows one step, and its review can begin at once.

The switch of the product is `cloud.stacked_prs`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudstacked_prs)). The desktop app has it
without a switch. It works with GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center. Where this page says "pull request", GitLab's merge
request is meant too. GitLab, Azure DevOps and Bitbucket were tried with made-up services that answer and refuse as the documents of each vendor say, not yet
with a real account.

## Plan it

Ask in the chat of a workstream: "Rebuild the checkout as a stack: first the table, then the route, then the page." The coordinator posts a card with the parts
from below. Nothing starts yet. Under **Edit** you change the words and the order, and take a part off; **Start** starts the stack as the card shows it. Two
people who press at the same moment start it once.

- A stack has at most 12 parts and stays in **one repository**: a branch cannot stand on a branch of another one. For a change in two repositories make a stack
  for each.
- The threads work on the machine of the workspace, because the parts share its copy of the repository.
- "Put a thread on top of the one for the route" adds a part to a stack that stands. Two threads on the same one are two stacks with the same beginning.
- Work that does not build on each other needs no stack: a plan or `/batch` starts ordinary threads, as before.

A part begins when the one below it has a branch with commits. Its thread reads which part is its own, leaves out what belongs to the others, and opens the pull
request itself, because whoever presses **Start** asked for pull requests.

## What the stack shows

The card in the chat, **Stacks** in the Threads panel and the card of each pull request show the same: the parts from below with their lines, and what each one
waits for. Each pull request names its place in its text:

> Part 2 of 3: #220 → **#221** → #222

The line stands after the first paragraph, also in a text made from [the team's template](pull-request-templates.md), and is kept up to date. The words of people
around it are never changed, and where the host allows no longer text the line is left out.

## When something changes

| What happens | What the app does |
| --- | --- |
| A part below gets a commit, after a review for example | brings the parts above up to date, one after the other |
| A part was merged, also with a squash or a rebase | moves the next one to where it went. Its difference shows only its own change |
| The branch below was deleted | gives the pull request its new base. GitHub and some others close it with the branch: then the branch is put back for a moment, the pull request is opened again and gets its base, and the branch goes |
| A conflict with the part below | asks the thread of the upper part to resolve it. The parts above it wait |
| Somebody pushed a commit by hand into a part | keeps it. It counts as that part's change |
| A part was closed without a merge | asks a person: **Take its change along** or **Go on without it** |
| Nothing is left of a part, because the one below has all of it | says so and passes over it. Closing it is for a person |
| Somebody changed the base of a part at the host | leaves that part alone, and says so. When the base is the branch that the stack goes into, it is set back: it would show the changes of the parts below |

**Keeping a stack up to date** in the settings of the workstream says how: with a **merge** (the usual: no commit is written again, comments stay where they are), or
with a **rebase**. With a rebase a branch is written again only while every commit on it comes from its own thread. The push then names the commit that it takes
the place of, so a commit that somebody pushed meanwhile is never lost: the change is merged in its place.

- Only branches of the stack's own threads are touched, never the branch of a person or of another repository. Each push goes with the rights of the thread.
- Where pushes of threads ask first ([approvals](threads-from-outside.md)), these do too: the thread is asked to merge, and its push waits for a person.
- What was cut off, because a workspace stopped or the connection was away, goes on at the next start. Nothing is pushed or said twice.

## Merge it

**Merge stack from below** merges the lowest pull request, moves the next one, waits for its checks, merges it, and so on. Each one is merged only when its checks pass and
the reviews that it needs are there, with the merge method that the host offers. **Stop merging** ends it. It needs the same right as **Merge it** and
**Merge when ready** ([Git hosts](git-hosts.md)): `cowork.merge`, which the built-in roles Editor, Admin and Owner have. The rules of the organisation hold for each part as for a pull
request that stands alone. No agent can press it.

- Bringing a part up to date can make a new commit. The app merges it only after that commit's checks ran. Where a stack has checks and none begin for that
  commit within ten minutes, the app goes on without them, as for a pull request that has no checks; the branch rules of the host still hold.
- A server of Bitbucket lets no access token merge ([bitbucket-server.md](bitbucket-server.md)). The chat says so for each part, a person merges it on its page there, and the
  app then moves the next one.

A part is never merged before the one below it. Its card says so and has no **Merge it** until then. At the host itself somebody can merge a part into the branch below it:
then its change is in that part, and the app goes on from there.

## Take a large branch apart

"Take the branch `big-change` apart into four pull requests" makes a stack out of work that is there. The coordinator reads what the branch changes, and proposes which
part gets which files; a file that several parts need is divided into its single changes. The card shows the files and lines of each part. What you take off goes to the next part.

- **All parts together are exactly that branch.** Git compares the tree of the last part with the tree of the branch before anything starts; a difference of one byte
  refuses the card.
- The branch and its pull request stay as they are. A branch that got a commit after the card was made has to be read again.
- The commits of the parts name who wrote the work. Each part's thread runs its tests and reports what it found; it changes nothing by itself.
- Files that are not committed are in no part. The card says how many there are.

## What to know

- A stack needs Git 2.38 or later in the workspace; the runner's image has it.
- A host that starts checks only for pull requests into the default branch starts none for the upper parts until they are moved there. Let the checks run for every
  branch, or for `nexgile/**`.
- Branch rules that forbid a push or need a review of the last push hold for the upper parts too, each time they are brought up to date.
- With the switch turned off, the threads and pull requests stay and are worked on and merged like any other. No part is merged by itself before the one below it.
