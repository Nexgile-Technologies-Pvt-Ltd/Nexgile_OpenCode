# Studio and Git

A [project](projects.md) can live in a folder of the customer's own repository. Then each version is one commit there, and a push that
changes the folder is a new version in Studio. The files are the same bytes on both sides, so a release that somebody builds from the
repository has the same digest as one that Studio builds ([releases](release.md)). The [notes on the picture](notes.md) go along as files of
`notes/`, and no release has them. Without Git, a project goes to somebody else as [one file](package-as-file.md).

The code is in `apps/platform-api/src/studio/git`, the schemas are in `packages/platform-client/src/schemas/studio-git.ts`, and the calls to
the hosts are those that Specs uses (`apps/platform-api/src/specs/repo-sync`): GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket
Data Center. A repository of another kind, such as a plain Git server, is refused with the reason `provider_not_supported`.

## Connecting

Whoever runs the organisation (owner or admin, the right `studio.git.manage`) connects a project: a repository that the organisation has
connected already, a folder in it, a branch, and the way in which versions get there. Everybody who may work with the project may look, ask
for a look at the repository, and decide when the two are not in step.

| The way | What happens with a new version |
| --- | --- |
| `branch` | A commit on the branch |
| `pull_request` | A commit on a branch of its own, `nexgile/studio/<project>-<id>-v<version>`, and a pull request to the branch. The next versions come to the same request until somebody merges or closes it |

- The folder can be the whole repository (an empty path). Two projects never have the same folder, nor one inside the other's: each would
  read the other's files as its own.
- Files that no package has (a README, a file whose name starts with a dot) stay as they are, and `others` names them. Nobody touches
  anything outside the folder.
- Of an empty folder, the first commit holds the newest version. With `history: true` each version gets its commit, from the first one on.
- A folder that has a package already becomes the first files of an empty project. When both have files that differ, a person decides.
- A new folder gets a `.gitattributes`, so that Git on Windows does not change the ends of the lines. A folder that has files already keeps
  its own rules.

A project that is in no repository yet can get [one of its own](branches.md#make-a-repository), and each branch of a project is [a branch of the repository](branches.md#branches-in-git).

## The page

The view **Git** of a project, `/o/<organisation>/studio/projects/<project>/git` (`apps/web/src/studio/git`), connects the project, says which
version is in the folder and which commit has which version, and asks for a decision where one is needed. It looks again by itself: every 1.5
seconds while something is on its way, every 15 seconds otherwise, and not while nobody sees it. A version that somebody pushed is on the
open page as soon as it is saved, with the findings of the check.

- The form proposes the folder `agents/<title of the project>` and, for a protected branch, a pull request. Repositories on a plain Git server
  and archived ones are in the list and cannot be chosen.
- With `both_changed`, each place stands there with what it was before and what each side made of it. When several files are concerned, each
  has its own choice; the choice under **What should count?** counts for the others, also for those that do not fit into the answer (more than 20 places).
- Who may not connect or decide reads who may.

## What stands in a commit

The commit is made by the connection, as every commit of the platform is: the hosts refuse commits in the name of somebody whom they do not
know. Who made the version stands in its text, with the sentence of the version as the first line, and the last line is
`Nexgile-Studio-Version: <number>`. By that line and by the content a job finds a commit again that it made before it was stopped.

A version with a secret in it (a key, a token) is never written into Git, where it would stay for good. The project stops with `secret` and
the file and the line. The next version without it goes on, and its commit holds the rest of that one too.

## From Git to Studio

A push becomes one version, however many commits it has. The sentence is the first line of the newest commit. `madeBy` is `git`, and the
version names a member only when the host proves who it was: on GitHub, by the account that pushed, if that member linked it. The name in a
commit can be anything, so it is shown beside the commit and proves nothing.

GitHub tells of each push. The other hosts do when a webhook is set up for the repository; without one, `toldOfPushes` is false and the
folder is looked at every 15 minutes. Once a day every folder is looked at, because a message can be lost.

A version from Git is checked as any other: the page of the project shows the findings of [the check](checks.md).

## When both changed

The state at which the two were last in step is the base, and the two changes are joined as [two saves](projects.md#when-two-people-change-the-same-project)
are. Studio gets a version with both, and Git one commit on top of its own that says what it holds. The ends of the lines are no change of
a place. The same change on both sides is no change at all.

Where a program cannot decide, nothing is written on either side. The connection has `state: stopped` and a `problem` with a code:

| Code | What it is about | What a person can do |
| --- | --- | --- |
| `both_changed` | Both changed the same place; `conflicts` names them | Take the file of Studio or of Git, for all files or for each. Or solve it on one side by hand |
| `both_have_package` | The folder has another package at the first look | Take Studio or Git |
| `folder_gone` | Somebody deleted the folder | Take Studio, which puts it back. A project is never emptied by it |
| `history_rewritten` | A forced push took commits away that had been taken over, and the files are others | Take Studio or Git. With the same files (a rebase) nothing is asked |
| `not_readable` | A file is no text in UTF-8, a link, over 1 MB, or no program can read it | Repair it in Git, or take Studio |
| `locked` | Somebody [locked](project-locks.md) the project, or files that the commit changes | Nothing: the commit is taken when somebody unlocks or the time of the lock is over. Or ask to unlock |
| `protected_here` | The branch is [protected](branches.md#protected-and-may-be-released) in Studio, and nobody who may release the project pushed the commit. Or a [branch that was brought into it](bring-into.md#as-a-pull-request) was merged at the host without the yes or the tests that it needs | Whoever may release it takes Git, for this commit alone, or takes Studio. When the protection is taken away, the commit comes in by itself |
| `limit` | The package or the project would be too large | Repair it in Git, or take Studio |
| `request_closed` | The pull request was closed without a merge | Take Studio (another request) or Git. A new version opens another request too |
| `secret` | The newest version has a secret in it | Take it out and save |
| `branch_protected` | The branch takes changes from pull requests only | Connect with `pull_request` |
| `no_right`, `no_access` | The connection may not write, or cannot sign in there any more | Give it the right again, then ask for a look |
| `repository_gone` | It is not there | Bring it back or connect another place |
| `branch_gone` | Somebody deleted the branch, or gave it another name | Let Studio make it again. One that is not the main one can go here too ([branches in Git](branches.md#branches-in-git)) |
| `main_first` | A branch that was made here waits until the one that it was made from is there | Nothing. It passes by itself |
| `repository_too_large` | More than 100,000 files or folders | Use a repository with less |
| `refused` | Another refusal, with the words of the host | As it says |
| `not_answering`, `rate_limited` | The host is away or limits calls | Nothing: it is tried again at `retryAt`, less and less often, at most 30 minutes apart |

A decision names the commit and the version that the person saw (`commit`, `version`). If one of them moved on, the answer is 409 with
`something_changed`, and the job asks again. With `both_changed` the whole file of the chosen side counts; what the other side had is still
in its version or in its commit.

A pull request that conflicts with its branch is solved at the host, or by closing it: Studio opens another one from the newest state.

A merge is made by the host, and it can leave out what Studio wrote last. Studio keeps its words then, and the next pull request brings them:

- Somebody saves at the moment of the merge, and the commit gets to the branch when the request is merged already. What counts as merged is the
  last commit that the host names (`headSha`), not the last one of the branch.
- Studio took a change over from the branch while the request was open, and somebody took it back in Studio. The request says at that place what
  it said when it began, so the host sees no change there and the merge has Git's words again. Nobody wrote them a second time, so they are no
  change. What a reviewer pushed before the merge, and what others change after it, is one.

A renamed repository keeps its connection, because it is known by its id. A project in the bin is left alone and goes on when it comes back;
somebody else can connect its folder meanwhile. Disconnecting ends it on both sides and leaves the files as they are.

## How the job works

`askGit` counts `asked` up in the transaction of the change and queues `studio.git.sync`. One job at a time has a project (`lease_until`), and
works until `done` has caught up with `asked` ([migration 0360](../../packages/db/migrations/0360_studio_git.sql)). In a round it first takes
over what changed in Git and then writes what Git lacks. Every step is kept as soon as the host has done it, so a job that dies goes on
where it was. If somebody pushes while it writes, the host refuses the commit, and the round begins again. After four minutes a job hands
over to the next, so that a hundred versions of one project do not keep others waiting.

Several projects, and people, can work in one repository. A round that lost the race for the branch waits for a moment of its own length
before the next one. After five such rounds the job lets go, and another one goes on two to eight seconds later. Only after six of these jobs
in a row the connection says `not_answering`. A commit beside the folder changes nothing: a version names the commit that changed the folder
last, with its words and its author, and a problem and its decision stay as they are.

`studio.git.sweep` runs every five minutes for jobs that were lost and for hosts that do not tell.

| Route | Right |
| --- | --- |
| `GET …/studio/projects/:projectId/git` | `studio.project.view` |
| `PUT …/git` connects, `DELETE …/git` ends it | `studio.git.manage` |
| `POST …/git/look`, `POST …/git/decide` | `studio.package.edit` |

Each of them also needs the right on the project: to look at it, to manage it, to change it ([members](project-members.md)). Whoever can open the repository reads
the files there, also of a project that only some people see. The page says so. When a folder belongs to such a project, whoever cannot see it hears only that the
folder is taken.

Connecting, disconnecting and each decision are in the audit log, without a text of a package.

## Trying it

`bun run cloud:dev` has a made-up GitHub ([local stack](../cloud/local-stack.md)). The tests are `studio-git*.integration.ts`: ten versions
that are ten commits with the same digest in a clone, a hundred versions, everything in the table above, and the same life on all five hosts.
The page is tested in `apps/web/e2e/studio/git.e2e.ts`.
