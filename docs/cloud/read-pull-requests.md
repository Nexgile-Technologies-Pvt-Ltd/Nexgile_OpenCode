# Read a pull request

An agent opens a pull request, and somebody has to read it. Cowork shows the open pull requests of all connected repositories in one list, and each of
them on a page that is made for reading (PRQ-4): what belongs together, in the order in which it makes sense, with what needs no reading at the end.
It is the same for GitHub, GitLab, Azure DevOps and Bitbucket (Cloud and Data Center); a merge request of GitLab is called a pull request here too.

The switch is `cloud.pull_request_page`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudpull_request_page)).

## The list

Every open pull request of the connected repositories, with its repository, who opened it, its checks, its review and its size.

| View | What it shows |
| --- | --- |
| Open | all open ones, drafts too |
| Wait for my review | where the person was asked to look, by name or through a team, and has not answered |
| Mine | those the person opened, and those an agent opened for them |
| By agents | those an agent of the organisation opened, with the person it worked for |

It can be narrowed to a repository, to words of the title, to the checks and to the review, and put in order by the last change, by age or by size. The
address of a pull request at its Git host, put into the search, opens its page.

**What waits for somebody** is known only where their own account at the Git host is known: linked under **Account**, **Git accounts**, used to
sign in, or, at Azure DevOps, with the address that they confirmed here. The list says where it is not known.

**How new it is.** GitHub and the other hosts tell us through their webhooks that something happened; nothing is read then. When somebody opens the
list, the repositories where something happened are read again, a few at a time, and those that were read more than 30 minutes ago (1 minute while their
checks run). While nobody looks, no Git host is asked. The list stands there at once with what is known, and says which repositories could not be read
and why. It holds up to 500 open ones of a repository, those that changed last, and up to 1,000 repositories.

## The page

The page of a pull request shows its text, who opened it and who was asked to look, the checks, how many approvals are missing where the Git host says
so, its commits, and the changed files.

**The files stand in groups**, without a question to a model: what defines data first, then the code by its folders, what uses something behind what it
uses, then settings, pictures and words, then the tests. The last group **needs no reading**: lock files, generated files, files that only moved,
lines that only moved, and changes of nothing but spaces (not in languages where spaces mean something). They can be opened like the others.

**Read** is a mark of one person for one file. It holds for the change, not for the commit: when a new commit comes, only the files whose change is
another one are unread again. A line that only slid down because of a change above it does not count.

**A new commit** while somebody reads does not move the page under them: everything on it belongs to the commit that they opened, and the service
answers `409` with `head_moved` to whoever asks for more of the older one.

What the page does not hold: more than 1,000 files, more than 500 commits, a difference that the Git host itself does not give, and what of one file is longer than
400,000 letters. It says so, with a link to the Git host.

**When the Git host does not answer**, the page shows what was known, with its time and the reason. The differences are code and are not
written down; they stay in the memory of the service for 15 minutes, so an outage can leave a page without them.

## Who may see it

| | Viewer | Editor | Admin, Owner |
| --- | --- | --- | --- |
| Read the list and the pages, mark files as read | yes | yes | yes |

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
| `GET …/:number/picture?head=&file=&side=` | a picture as it is, or as it was with `side=old` |
| `PUT …/:number/read-files` | marks files as read or unread |

`head` is the commit that the page shows. `POST` and `PUT` take a person's session only.

## For whoever runs it

- **Tables**: `pull_request_repositories`, `pull_requests`, `pull_request_pages` and `pull_request_read_files` ([database.md](database.md)). None holds code.
- **Jobs**: `pull_requests.look` reads the lists, for one organisation at a time and at most four repositories at once; `pull_requests.sweep` forgets,
  once a day, what was closed 30 days ago and what nobody opened for 90 days.
- **How often a Git host is asked**: the page is asked for again after 45 seconds (GitHub) or 15 seconds (the others), however many people have it open.
  A host that gave no answer is left alone for 10 seconds by the page, and by the list for 1 minute (no answer), 5 minutes (too many questions, or as long
  as the host says) or 10 minutes (access refused).
- **Permissions**: GitHub's App needs to read pull requests, checks and commit statuses. A connection without them is named in the list with the
  permission that is missing.
- **Limits**: [limits.md](limits.md).
