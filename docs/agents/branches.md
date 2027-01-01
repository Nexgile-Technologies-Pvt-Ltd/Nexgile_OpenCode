# Branches of a project

Several people work on one project of Studio, or one person tries something large. So that nobody disturbs the draft of the others, a project can have branches. Each branch is a draft of its own: with its
own versions, canvas, code, chats, tries and tests. Nothing that is changed on one branch is ever on another.

Switch: `studio.gaps.lib` ([kill switches](../runbooks/kill-switches.md)). While it is off, nobody sees or makes a branch. What somebody has said about a branch holds all the same: a protected one stays protected, and one that may
not be released is not released.

The code is in `apps/platform-api/src/studio/branches`, the schemas are in `packages/platform-client/src/schemas/studio-branches.ts`, the page in `apps/web/src/studio/branches`.

## The page

**Project → Git** lists the branches: who changed each one last and what, how many versions it is ahead of the main one and behind it, whether it is protected, and whether it may be released. From nine branches on it can be searched. In the
head of the project a button says on which branch you are, and changes to another one. The page that you are on stays the same: from the canvas of one branch you come to the canvas of the other.

A project with one branch looks as it always did. Its only branch is called `main`, or as its branch in Git.

*Bring into…* at a branch brings what it has [into another one](bring-into.md), directly or as a pull request. When the organisation has said through which steps its work goes, the list says which step each branch is, and above it stands how far the work is on
[its way from development to live](ways.md).

## Make a branch

**+ Branch** asks for a name and for the branch it begins from. It begins with the files of the newest version of that one, or of an older version that you choose.

A name is one that Git takes too: letters of every language, digits, `-`, `_`, `.` and `/`, at most 200 letters. Two branches of a project cannot have the same name in small and capital letters, and none can be the folder of another
one (`price` and `price/new`), because Git cannot keep both.

| It takes along | It begins without |
| --- | --- |
| the files of the version, with their [notes](notes.md) | chats with the [assistant](assistant.md), and tries |
| the [business map](business-map.md) with what people have approved, as it stood in that version | reports of tests, talks with [simulated users](simulated-users.md), [measured judges](judges.md) |
| the [test sets](test-sets.md), locked ones too, and the cases of classes | [releases](studio-releases.md), and changes that a Runtime has [tried](improve.md) |
| where the project came from in the [app store](app-store.md), and its [shared texts](shared-texts.md) | [locks](project-locks.md) |

Title, description, [unit](units.md) and [members](project-members.md) are those of the project. Whoever sees the project sees all of its branches, and nobody gets a right with a branch that they did not have.

## Make a repository

A project that is in no repository yet can get one of its own: **Project → Git → Make a repository** asks who owns it, how it is called, who sees it, and which folder the project gets. The Git server makes it, Studio writes a README as its
first commit, and then the project as when somebody [connects](git.md#connecting) a repository that is there. Whoever may connect a project may do this.

Making a repository needs a right that nothing else here needs, so the connection of the organisation may lack it. The form names it before anybody presses:

| Git server | Where one can be made | Right of the connection |
| --- | --- | --- |
| GitHub | the organisation that has the App | “Repository creation”, read and write, of the [GitHub App](../cloud/github-app.md#optional-permissions). GitHub makes none in the account of a person for an App |
| GitLab | the group of the connection, and the groups in it that have repositories here | a group token with the scope `api` and a role that may create projects |
| Azure DevOps | the projects that have repositories here | “Create repository” in the project, and for a token the scope “Code (Read, write, & manage)” |
| Bitbucket Cloud | the workspace or the project of the token | “Repositories: Admin” |
| Bitbucket Data Center | the projects that have repositories here | “Project admin” |

What is known beforehand is said beforehand: a right that is missing, a token for one repository alone, an App that is suspended, a token that does not work any more, a Git server behind a [relay](../cloud/git-relay.md). The rest the Git server
says, and the page passes it on: an organisation that forbids new repositories, a name that is taken, a place that decides for all its repositories who sees them.

An answer can get lost. So an empty repository of that name, which is as private as it shall be, counts as made, and the same press twice makes one. One that has files is never touched.

This was tried with made-up servers that keep to the documents of the makers, not with real accounts.

## Branches in Git

When the project is in a [repository](git.md), each of its branches is there too, and each is brought in step by itself. The main branch says which repository and which folder it is; the others are in the same ones.

| What happens | What Studio does |
| --- | --- |
| Somebody makes a branch here | Makes it there, from the commit that has the version it begins from. While the Git server is away, the branch waits here and can be used, and it is made later |
| Somebody makes a branch there and changes the folder of the project | It comes in by itself, with the versions that the main one had up to there, and one with the change |
| Somebody makes one there and leaves the folder alone | It stands in the list "One branch only in Git", and a person takes it in when they want to work on it here. One without the folder is not named |
| Its name cannot be one here, or another one has it in other letters | It stands there too, and gets another name when it is taken in |
| Somebody deletes a branch there | Here it stays, as **gone over there**, until a person decides: it is made again there, or goes here too. The main one can only be made again |
| Somebody deletes a branch here | There it stays, unless the box **Delete “new-form” in the repository too** is ticked. When somebody changed it there meanwhile, it stays all the same. It does not come in again by itself |
| Somebody gives a branch another name here | There it keeps its name. The list says both |

A branch can be taken out of the repository alone, and can go back; and it can have [pull requests](git.md#connecting) while the main one has none.

GitHub tells of each push. For the other servers, and once a day for GitHub too, Studio looks at the list of branches, at most 1,000 of them; it looks into 50 changed ones at once, and goes on a minute later.

## Protected, and may be released

Whoever [manages the project](project-members.md#the-four-rights) says for each branch:

- **Protected.** Only those who may release the project change this branch. That holds for the canvas, the code view, the API, the assistant, tests, the map, another name, deleting it and [what is brought into it](bring-into.md). Everybody else reads it, tries it and
  makes a branch from it. [What goes wrong](improve.md#into-another-branch) can still be looked at, and a change for it goes into another branch. A [note](notes.md) on the picture can still be written, because it is in no release. A commit from [Git](git.md#when-both-changed) waits until somebody who may release the project decides about it.
- **May be released.** Only from such a branch does a release for the real work come. At first that is the main one alone. A release [for tests](studio-releases.md) can be made from every branch.

A [release](studio-releases.md) says from which branch it comes, and the list of releases shows those of all branches, because they share their numbers. A branch is no way around the second person: whoever wrote something
that nobody else has released yet does not approve it on another branch either.

From the second branch of a project on, the branches of the later steps of its [way](ways.md) are protected too, whatever is said here.

## Compare

The words of the list about a branch, such as “4 ahead, 1 behind”, lead to what is different between its newest version and that of the main one: in words, in the picture and in the files, as between [two versions](projects.md#versions). At a change stands the version of this
branch that made it. When none did, the change was made on the other branch, or was taken away there.

## Delete, and bring back

A branch that is not the main one can be deleted, and brought back for 30 days, as a project. The question says how many of its versions the main one does not have. A branch with a published release or a lock cannot be deleted. When
the project is deleted, all of its branches go with it, and they come back with it. What a deleted branch has running in a Runtime is [stopped](projects.md#deleting). The main branch goes only with the whole project.

## For programs

| Route | Who | What it does |
| --- | --- | --- |
| `GET …/studio/projects/:projectId/branches` | who sees the project | all branches, those that were deleted, and what the person may do |
| `POST …/branches` | who may change the project | makes one: `name`, and if wanted `from` (a branch) and `version` |
| `PATCH …/branches/:branchId` | who may change the project | another name; `was` is the one that the person saw |
| `PUT …/branches/:branchId/rules` | who manages the project | `protected` and `mayRelease`; `was` are those that the person saw |
| `DELETE …/branches/:branchId?version=` | who may change the project | deletes it, when `version` is still its newest one; with `&git=true` in the repository too |
| `POST …/branches/:branchId/bring-back` | who may change the project | brings it back |
| `POST …/branches/take-in` | who may change the project | takes in one that is in the repository alone: `name` there, and if wanted another name here with `as` |
| `GET …/git/owners` | people who may [connect](git.md#connecting) the project | where a repository can be made, with the right that it needs and what is missing |
| `POST …/git/repository` | the same | makes a repository and connects the project: `connectionId`, `owner`, `name`, `private`, `folder`, and if wanted `mode` and `history` |

A branch has a number of its own, and every other route of a project takes it as `:projectId`. `GET …/projects/:projectId` says as `branch` which one it is, and lists of projects show only main ones. `GET …/projects/:projectId/compare?of=<branch>&from=3&to=5`
compares version 3 of that branch with version 5 of this one. The list says as `next` into which branch the one of the address goes next, and at each branch its `step`.

What is refused has a `details.reason`: `name_taken` and `name_meets` with the other branch, `changed_meanwhile`, `is_main`, `newer_version`, `is_there` with the branch that it is here, and `protected` with the name of the branch, `step_name` when a branch would get the name of a later [step](ways.md) from somebody who may not release the project, and `step` when a rule is changed that the way of the organisation sets. When no
repository was made, the reason is one of `STUDIO_GIT_NOT_MADE`, with the `right` that it needs and, as `said`, what the Git server wrote.

Limits: 200 branches in a project, 200 letters and 244 bytes for a name ([limits](../cloud/limits.md)). A branch does not count as a project.

## On the record

Audit: `studio.branch.made`, `studio.branch.renamed`, `studio.branch.rules_changed`, `studio.branch.deleted` and `studio.branch.brought_back`, each at the project, with numbers and no names; and `studio.git.repository_made` ([audit log](../cloud/audit-log.md)).

## A new way to change a project

Every version is made in `nextVersion` in `apps/platform-api/src/studio/projects/service.ts`, and that place asks whether the branch is protected. Whatever changes a project without a version calls `refuseChange`
(`studio/branches/check.ts`) while it holds the project's row: it asks for [locks](project-locks.md) too.

A new table with rows of a project has to say what a new branch does with them: `makeBranch` in `studio/branches/service.ts` copies what is copied. Whatever counts or lists projects leaves branches out (`branch_of is null`).

## Tests

`apps/platform-api/src/studio/branches/__tests__`: `branches` has the rights, names, rules, limits and times; `taken-along` what goes along and what does not; `protected-git` commits for a protected branch; `by-chance` lets five people change
six branches 500 times by chance (`SEED=<number>` for other ones) and looks after each change that every branch has exactly its own. In
`apps/platform-api/src/studio/git/__tests__`: `studio-git-branches` has the branches of the repository, and `studio-git-make` makes a repository on all five made-up servers. The comparison is in `studio/comparison/__tests__/studio-compare.integration.ts`.
