# Fixes on release branches

An urgent fix is often made where the customer is: on the branch of version 5, late in the evening. If nobody brings it to
the main branch as well, the next version has the old error again. Nexgile watches the branches of your releases, too
(RPO-14). It compares a push there with the documents about that release, and it lists the changes that the default branch
does not have.

This page is for people who use the app, for project Admins and Owners, and for developers
(`apps/platform-api/src/specs/release-fixes/`). It changes no code and stops no merge.

## Turn it on

It is a setting of an automation that runs when [code is pushed](automations.md), for example of
[Detect code drift](drift-checks.md#drift-on-push). On its page, under **Code is pushed**, tick **Also check release
branches**, and choose at least one of the two:

- **The branches that the project's releases name.** A [release](releases.md) can say which branch of a repository its code
  is on. The form lists the branches it finds. A branch that a release names later is watched from then on. A release that
  names a tag is not counted, because a tag gets no pushes.
- **Other release branches**, one name or pattern per line, such as `release/*` or `hotfix/**`. For teams whose releases are
  not in Nexgile.

The repository's default branch is never counted as a release branch, and its pushes start the automation as before.
While the setting is off, a push to a release branch starts nothing.

GitHub tells of every push. A GitLab, Azure DevOps or Bitbucket repository needs its
[webhook](../cloud/git-hosts.md#webhooks) for this: without it, only the default branch is looked at every 15 minutes, and
the form says so.

## The comparison with the documents

A push to a release branch starts the automation as a push to the default branch does. With **Detect code drift** the agent
comments on the passages that the code contradicts; it reports no [difference](drift-checks.md#differences) here, because one is
about the default branch. It compares the code with these documents:

- For a file that a document **about that release** links, with this document
  ([A document about a release](design-documents.md#a-document-about-a-release)).
- For the other files, with the project's own documents. They describe the default branch, so a difference can be right. The
  comment says so.

The comment names the branch: "On `release/5`, the limit is 5 attempts since commit 7c2e9a4; this document says 10." The
run's page names the branch, too.

A push that makes a release branch starts no run, since its code is not new. A deleted branch starts none either.

## The list

**Fixes on release branches** is on the project's Releases page. Everyone who can see the project reads it. A change is on
the list within a minute of the push. For each one it says

- the commit and the release branch, and other release branches that have the same change;
- the releases that name the branch;
- **Not on main**, or **The code on main is different, please look** when that cannot be told;
- the files, each with a link to the line on the Git host.

When no automation checks a branch that a release names, the list names that branch, because its fixes are not found.

**Each change is listed once**, however many pushes follow and on however many release branches it is made.

### When a fix counts as being on the main branch

Nexgile compares what the change says, not its commit. A fix that was picked onto the main branch with another commit is
there, also when the file was moved, the lines are elsewhere in it, or it was indented in another way. A new file counts as
there when the main branch got one of the same name with the same lines in another folder. If a person adapted a longer fix,
one line in five may differ.

Not listed at all: changes to tests, to texts, to generated files, to version numbers and to lock files, a merge of the main
branch into the release branch, and what a release branch had when it was made.

### What closes a fix

- **It reaches the main branch.** The next push there closes the entry by itself, and the list says with which commit.
- **It is taken back** on its release branch.
- **Not needed.** A person says so, with a reason that everyone can read. It is not reported again. **Open again** puts it
  back on the list.

**Show closed fixes** lists the last 20.

When the release branch is deleted, its open fixes stay, because the main branch still does not have them. The list says
that the branch is gone, and the fixes still close when the main branch gets them.

## Make a work item

**Make a work item** makes one with the title "Bring fix 7c2e9a4 from release/5 to main". Its description names both
commits, the files and what was found in each. A person presses it: nothing is made by itself. It is made once, also when
two people press at the same time. When the main branch gets the change, the entry closes; the work item keeps its status,
because it is yours.

The list is the answer for [urgent fixes](urgent-fixes.md), too: one that was made on a watched release branch stands here until
the main branch has it.

## The notice

The project's Owners and Admins get one notice when a fix is still missing on the main branch after a day. It comes at
06:00 UTC, at most once a day for a project, and names each fix once. Nobody is told about a fix that has a work item, was
closed, or cannot be compared. Each person can turn the notice off in their notification settings.

## Who may do what

| | Viewer, Commenter | Editor | Admin, Owner |
|---|---|---|---|
| Read the list and the closed fixes | yes | yes | yes |
| Make a work item, Not needed, Open again | no | yes | yes |
| Turn on **Also check release branches** in an automation | no | yes | yes |
| Get the notice | no | no | yes |

## How it works

- A push to a watched branch queues one look (`specs.release_fixes.look`) for each project the repository is connected to. It
  goes from the commit of the last look along the branch's own commits back to where it left the default branch, and compares
  each commit's change with the default branch's files.
- A change is kept as hashes of its lines (`release_fixes`, [database.md](../cloud/database.md)), never as code. So a later
  push to the default branch is compared without the commit, which the host may not have any more
  (`specs.release_fixes.recheck`).
- Only pushes that come after the setting was turned on are looked at. A push of more than 20 commits is compared as the
  newest 20 and one change for the rest. A release branch whose first push has more than 20 commits of its own is only
  remembered.
- When the host limits calls or fails, the look runs again later, at the point where it stopped. A comparison that the host
  fails to make four times is left out, so that it does not hold up the rest.
- The kill switch `specs.release_fixes` turns off the setting, the looks, the list and the notice; `specs.repo_sync` pauses the
  looks. While `specs.code_releases` is off, releases name no branches and only the patterns count
  ([kill-switches.md](../runbooks/kill-switches.md)).

## Limits

- 200 open fixes for a project; more are not taken in until some are closed.
- 20 files named for a fix, 500 characters for a reason.
- 20 patterns for an automation.
