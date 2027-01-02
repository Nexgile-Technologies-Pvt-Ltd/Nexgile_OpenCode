# Read a pull request

An agent opens a pull request, and somebody has to read it. Cowork shows the open pull requests of all connected repositories in one list, and each of
them on a page that is made for reading (PRQ-4): what belongs together, in the order in which it makes sense, with what needs no reading at the end.
It is the same for GitHub, GitLab, Azure DevOps and Bitbucket (Cloud and Data Center); a merge request of GitLab is called a pull request here too.

The switch is `cloud.pull_request_page`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudpull_request_page)).

## The list

It stands under **Cowork**, **Overviews**, **Pull requests**. It holds every open pull request of the connected repositories, with its repository, who opened it, its checks, its review and its size.

| View | What it shows |
| --- | --- |
| Open | all open ones, drafts too |
| Wait for my review | where the person was asked to look, by name or through a team, and has not answered |
| Mine | those the person opened, and those an agent opened for them |
| By agents | those an agent of the organisation opened, with the person it worked for |

Whom an agent worked for is known from the thread or the run that has the pull request. For a chat or a thread in a workspace it is known from the branch: when a program
opened a pull request from a branch on which a chat of a workspace stood before, it is the work of the owner of that workspace. This is found while the
[list of all work](all-work.md) is switched on, and it stays when the chat goes on with something else. Where agents work in the name of a person
([whose name](github-app.md#whose-name-stands-on-commits)), the Git host names that person, and the workspace says that an agent opened it: it stands under "By agents" too, and under
"Mine" of the person whose name it has. What was opened from a branch that no workspace told is shown as
an agent's, without a person.

It can be narrowed to a repository, to words of the title, to the checks and to the review, and put in order by the last change, by age or by size. The
address of a pull request at its Git host, put into the search, opens its page.

**What waits for somebody** is known only where their own account at the Git host is known: linked under **Account**, **Git accounts**, used to
sign in, or, at Azure DevOps, with the address that they confirmed here. The list says where it is not known.

**How new it is.** GitHub and the other hosts tell us through their webhooks that something happened; nothing is read then. When somebody opens the
list, the repositories where something happened are read again, a few at a time, and those that were read more than 30 minutes ago (1 minute while their
checks run). While nobody looks, no Git host is asked. The list stands there at once with what is known, and says which repositories could not be read
and why. It holds up to 500 open ones of a repository, those that changed last, and up to 1,000 repositories.

## The page

It stands at `/o/<organisation>/agents/pull-requests/<repository>/<number>` in the web app. The desktop app does not have it.

It shows the text of the pull request, who opened it and who was asked to look, the checks, how many approvals are missing where the Git host says
so, its commits, and the changed files.

**The files stand in groups**, without a question to a model: what defines data first, then the code by its folders, what uses something behind what it
uses, then settings, pictures and words, then the tests. The last group **needs no reading**: lock files, generated files, programs, files that only have
another name, and changes of nothing but spaces (not in languages where spaces mean something). They can be opened like the others. A file whose lines
only changed their place says so, and stands with the ones to read: in another place they may do something else.

**Read** is a mark of one person for one file. It holds for the change, not for the commit: when a new commit comes, only the files whose change is
another one are unread again. A line that only slid down because of a change above it does not count.

**A new commit** while somebody reads does not move the page under them: everything on it belongs to the commit that they opened, and the service
answers `409` with `head_moved` to whoever asks for more of the older one.

**How it is read:**

- The groups stand at the left (on a phone above the files, folded), with how much is read. **All files** puts them in the order of their paths instead.
- The lines stand **side by side** or in **one column**; the browser keeps the choice. A window that is narrower than 48 rem always has one column.
- Files that need no reading, that are read, or that have more than 1,500 changed lines are folded. The lines of a file are asked for when it comes near.
- **Find in the changes** finds words in all differences and in the names of files, also in those that are not on the screen.
- A picture is shown as it was and as it is, beside each other. A program or another file without lines says so, with its link to the Git host.
- **Keys**, while the focus is on the page and in no field, so that no letter that somebody types is taken as an order: `J` the next file, `K` the one
  before, `R` read or unread, and those with which a review is [written](review-pull-requests.md#with-the-keys-alone).
- The address keeps the file and the lines (`#src%2Ftotal.ts:42-43`): it can be sent to somebody, and Back leads to the place before.
- What the [automatic review](automatic-review.md) found stands at its lines. **What to look at** names it once more and says how the review stands: what was read, that
  nothing was found, that it is read now, or why it was left out. **Review again** there has it read once more.
- The text of a pull request comes from outside: HTML in it is shown as letters, a picture in it is a link, and a link whose words name another
  address than its own says where it goes.

### The explanation

When the first person who may start agents opens the page, the model of the organisation writes, in a few seconds: **what changes and why**, **in what order to
read** the files, in groups with a name, **what to look at** because it can go wrong, and **what no changed test covers**. Everybody who may see the page reads
it. A Viewer has none written and reads what is there.

- **Each sentence leads to its lines.** Lines that a sentence names and that are not in the difference are taken out, and a sentence without a line is not
  shown. That the lines are there does not make the sentence true: it is a help to read, and not a review ([automatic-review.md](automatic-review.md)).
- **One for each commit.** It is written once, however many open the page. After a new commit the sentences whose lines are still there stay, at their
  new numbers, and the page says which commit they were written for. **Write it again** has a new one written.
- **What the model gets**: the title, the text and the titles of the commits, and the changed lines with those around them, at most 140,000 letters. In a
  larger pull request the files where a mistake matters most are shown to it, and the page says how many were not. Keys and passwords are taken out before.
  What stands in a pull request is never an instruction to the model, and it has no tool: it can approve nothing and change nothing.
- **What it costs** counts as a review of the person who asked, in the [budgets](budgets.md) too: mostly a fraction of a cent, never more than one question for a
  commit, and two when the first answer cannot be used.
- **Without one** the page is complete, and says in one line why: no model is connected (or only one that needs the network of a workspace), the budget is
  used up, the provider refused or does not answer. An organisation that [uses no AI](organisation-ai.md) has no place for it on the page.

### What is not there

What the page does not hold: more than 1,000 files, more than 500 commits, a difference that the Git host itself does not give, and what of one file is longer than
400,000 letters. It says so, with a link to the Git host.

**When the Git host does not answer**, the page shows what was known, with its time and the reason. The differences are code and are not
written down; they stay in the memory of the service for 15 minutes, so an outage can leave a page without them.

## Who may see it

| | Viewer | Editor | Admin, Owner |
| --- | --- | --- | --- |
| Read the list, the pages and their explanations, mark files as read | yes | yes | yes |
| Have an explanation written | no | yes | yes |

The pull requests are read with the organisation's connection. When the organisation wants
[only repositories that the person can open at the Git host](connect-a-repository.md), any other one answers as if it were not there, in the list, on
the page and for tokens, and a service token, which is nobody at the host, then reads none.

A program reads the same with the scope `pull_requests:read` ([api-tokens.md](api-tokens.md)). It is a scope of its own, because a difference is code:
a token that was made for `repos:read` does not read them.

## The API

| Route | What it does |
| --- | --- |
| `GET …/pull-requests` | the list: `view`, `repositoryId`, `query`, `checks`, `review`, `sort`, `cursor` |
| `POST …/pull-requests/look` | reads the open ones from their Git hosts now, in the background |
| `GET …/pull-requests/find?url=` | the repository and the number behind an address of a Git host |
| `GET …/repositories/:repositoryId/pull-requests/:number` | the page: text, checks, reviewers, state |
| `GET …/:number/commits?head=` | its commits |
| `GET …/:number/files?head=` | the changed files in their groups, with what the person has read |
| `GET …/:number/differences?head=&files=0,1,2` | the differences of up to 20 files |
| `GET …/:number/search?head=&q=` | words in all differences and names of files, up to 200 places |
| `GET …/:number/explanation?head=` | the explanation of this commit, or what still holds of an earlier one |
| `POST …/:number/explanation` | has it written; with `isAgain` once more |
| `GET …/:number/picture?head=&file=&side=` | a picture as it is, or as it was with `side=old` |
| `PUT …/:number/read-files` | marks files as read or unread |

`head` is the commit that the page shows. `POST` and `PUT` take a person's session only.

## For whoever runs it

- **Tables**: `pull_request_repositories`, `pull_requests`, `pull_request_pages`, `pull_request_read_files` and `pull_request_explanations`
  ([database.md](database.md)). None holds code.
- **Jobs**: `pull_requests.look` reads the lists, for one organisation at a time and at most four repositories at once. After five seconds it gives its place to
  the next organisation that waits and orders itself again, so a list of a thousand at a slow host holds up nobody else's; `pull_requests.sweep` forgets,
  once a day, what was closed 30 days ago and what nobody opened for 90 days. `pull_requests.explain` asks the model, three times at most when it does not
  answer. In the local stack a made-up model answers from the changed lines (`infra/dev/made-up-explainer.ts`).
- **Audit log**: `review.explanation_requested`, with who had one written.
- **How good it is**: `apps/platform-api/src/pull-requests/explain/__tests__/real-model.ts` has a real model explain the 60 made-up pull requests of the automatic
  review. On 31 December 2026, with `deepseek-flash`: 235 sentences with 288 places, none of them lines that are not there, for 0.02 US dollars.
- **How often a Git host is asked**: the page is asked for again after 45 seconds (GitHub) or 15 seconds (the others), however many people have it open.
  A host that gave no answer is left alone for 10 seconds by the page, and by the list for 1 minute (no answer), 5 minutes (too many questions, or as long
  as the host says) or 10 minutes (access refused).
- **Permissions**: GitHub's App needs to read pull requests, checks and commit statuses. A connection without them is named in the list with the
  permission that is missing.
- **Limits**: [limits.md](limits.md).
