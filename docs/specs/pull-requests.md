# Pull requests and work items

How a pull request on GitHub, Azure DevOps or Bitbucket, or a merge request on GitLab, links itself to the work items it
names, how an item's status follows its pull requests, and the project settings that control it, for support and for the web app's help link. The web app side is
`apps/web/src/specs/prs/`; the service, its jobs and its API are the "Pull requests that follow work items" section
of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#pull-requests-that-follow-work-items) (SPC-12).
When it stops working, the runbook is [docs/runbooks/specs-pr-sync.md](../runbooks/specs-pr-sync.md).

It works for repositories that the organisation's Git connections can read (organisation settings, Git) and that are
connected to the project (project settings, Repositories). Nexgile reads pull requests with the GitHub App's installation
token, or with the access token of the GitLab, Azure DevOps or Bitbucket connection, never with a person's own sign-in.
A Git server that Nexgile only clones from has no pull requests it could follow; the settings say so beside such a
repository. This page says "pull request" for GitLab's merge requests too.

What the hosts do differently:

| | GitHub | GitLab | Azure DevOps | Bitbucket |
|---|---|---|---|---|
| Written as | `acme/shop#12` | `acme/shop!12` | `acme/Web/shop!12` | `acme/shop#12` |
| Checks | check runs and statuses | the newest pipeline | builds and statuses, and those a branch policy asks for | build statuses of the newest commit |
| Review | reviews and required reviews | approvals, and "requested changes" | votes, and the policies on reviewers | approvals, "changes requested", and merge checks on approvals |
| How a change arrives | at once, from the App | with [a webhook](../cloud/git-hosts.md#webhooks) at once, else within about an hour | the same | the same |
| The comment needs | the App's "Pull requests: write" | a token with the scope `api` | a token that may contribute to pull requests | a token that may read pull requests |

## How a pull request links to an item

A pull request is linked to an item when it names the item's key (`NEX-12`):

| Where | How the key is written | Example |
|---|---|---|
| Title | upper case, as people write it | `NEX-12 Lock the account after 5 failed sign-ins` |
| Description | upper case, outside fenced code blocks (between ```` ``` ```` lines) | `Fixes NEX-12 and NEX-14.` |
| Head branch | any case, between `/`, `-`, `_` or the ends of the name | `nex-12-lockout`, `feature/NEX-12` |

- A description also names items the pull request does not do, such as "NEX-16 stays a separate task". When the title, the
  branch or the description says which items the pull request does, the other keys of the description are not linked, so
  a merge never marks work as Done that nobody has started. The description says it with a closing word before the key
  (`Fixes`, `Closes`, `Resolves`, `Implements`, `Completes`, `Finishes` or `Work item:`), also for several keys
  (`Fixes NEX-12 and NEX-14`) and for the list under a line that ends in such a word. When nothing says it, every key of
  the description is linked.
- The pull request of an [export of documents](repository.md) lists the work items of its specs in its description. That
  list links nothing and its merge finishes nothing: the pull request holds the documents, not the work. A key somebody
  writes into its title counts as in any other pull request.
- **A story that an agent builds in the cloud** ([run-in-cloud.md](run-in-cloud.md#stories)). The run links its pull
  request to every task of the story. A task that the description leaves out loses that link, and is Ready again when
  the run had moved it: one that the description names without a closing word ("NEX-16 belongs to the other repository
  and is not changed here"), and one that it does not name at all while it lists two or more items as done. A
  description without such a list leaves nothing out. The run does not link the task again; a person can, with **Link
  a pull request**.
- **A pull request that takes another one back** (the **Revert** button of the Git host, or a title such as
  `Revert "NEX-12 Lock the account"`, `revert: NEX-12 lock the account` or `Revert NEX-12`) is linked to the item of that one as
  "Takes the change back". It does none of the item's work: [what happens then](#when-a-change-is-taken-back). It is found by the
  key in the title that it quotes, and by the number that the button writes into the description or the branch (`Reverts acme/api#42`,
  `This reverts merge request !42`, `revert-42-lockout`), so also where the first pull request was linked by hand. A key beside the quoted title (`NEX-20 Revert "NEX-12 …"`),
  after a closing word in the description (`Fixes NEX-20`), or in a branch that a person named, is work that the pull request does.
  One that takes a revert back (`Revert "Revert "…""`, `Reapply "…"`) does the work again.
- The key's project must be connected to the pull request's repository, and the item must exist. A key of another
  project, of another organisation, or in lower case in the title or description is not linked.
- At most 20 items are linked from one pull request; an item has at most 50 links.
- A pull request that is already linked to the item (by hand, by an agent's thread or by an MCP client) is not linked
  a second time.
- Removing the key from the pull request later does not unlink it. To unlink, use **Unlink** on the item page. A pull
  request a person unlinked is never linked to that item again by its mentions.
- A pull request can also be linked by hand: **Link a pull request** on the item page, with its address on its Git host. The address of
  one of its tabs, such as Files changed, will do.

The item page lists each linked pull request with its state (Open, Draft, Merged, Closed), its checks (Pending,
Passing, Failing), its review (No review, Review required, Changes requested, Approved), its branch, its author, when it last
changed, and how it was linked. Titles, branches and logins are shown as text. A pull request that merged or closed
while its checks still ran shows none: nobody tells how they ended. Azure DevOps does not say when an open pull request
last changed, so none is shown there.

## How the status follows

When **Move items with their pull requests** is on (the default), each change of a linked pull request applies these
rules. Each move is in the item's History as a change from its Git host, with the pull request (`GitHub · acme/api#42`,
`GitLab · acme/shop!12`),
and the task's checkbox in `tasks.md` follows as for any status change.

| Pull request | Item before | Item after |
|---|---|---|
| a linked pull request is a draft | Backlog, Ready | In progress |
| a linked pull request is open and not a draft (opened, ready for review, reopened) | Backlog, Ready, In progress | In review |
| every linked pull request is merged (at least one), and **Done when merged** is on | any except Done | Done |
| a pull request closes without merging and no other linked one is open | In review | In progress |
| a pull request that takes the item's change back is merged, and **Done when merged** is on | Done | In progress; In review when another pull request of the item is open |
| anything else | Done | unchanged; the page says "Done, with an open pull request" when one is open |
| every linked pull request is merged (at least one), and **Done when merged** is on | Blocked by an agent, an automation or another program | Done: who merged the work has settled what the program could not do |
| anything | Blocked by a person, or Canceled | unchanged; the pull request's state still shows |

A linked pull request that closed without a merge does not count for "every linked pull request is merged": an item with
one merged and one closed pull request is Done.

### When a change is taken back

A pull request that takes another one back moves nothing while it is open, and nothing when it is closed without a merge. The page of a
Done item says that it may be taken back, and by which pull request. When it is merged:

- An item that is Done goes on: In progress, or In review when another pull request of it is open. This happens once. Whoever sets
  Done afterwards has the last word, for a change that is not wanted any more. One that waited In review for a person goes on too.
- With **Done when merged** or **Move items with their pull requests** off, a Done item stays Done, and its page says that its change was taken back.
- An item that somebody opened again already keeps its status.
- What was merged before it does not count as merged any more: neither for the rules above, nor for an agent that wants to set Done, nor for
  [whether feedback about the item is answered](feedback.md). A pull request that is merged after it does the work again.
- The assignee and whoever created the item are told, in the inbox and by email (**Change of a work item taken back**), once for each
  pull request; for several items at once in one notice.
- The check of a pull request against its work items leaves it out: it is not asked whether it does what the item says.

With **Done when merged** off, merged pull requests leave the item In review, for teams that close items themselves. An item
that was not In review yet, because its pull request was merged before its opening arrived here, moves there.
An agent, an automation or an MCP client can set Done only once a linked pull request is merged.

Changes arrive from a webhook within seconds. Every 6 hours Nexgile also reads again every linked pull request
that is open or a draft and changed in the last 30 days, so a change whose webhook never arrived is applied then, once.

GitLab, Azure DevOps and Bitbucket differ in two ways:

- They have no app that sends every change by itself. An administrator adds a webhook under organisation settings, Git
  (how: [GitLab](../cloud/gitlab.md), [Azure DevOps](../cloud/azure-devops.md), [Bitbucket Cloud](../cloud/bitbucket.md),
  [Bitbucket Data Center](../cloud/bitbucket-server.md)). For a repository no webhook told of in the last day, Nexgile asks the host every
  hour for its open pull requests and those merged since, as long as somebody used one of its projects in the last 14
  days.
- They do not tell when a build ends. While the checks of an open pull request are pending, Nexgile asks again after 1, 3, 5,
  10, 20 and 40 minutes and then twice an hour apart.

## The comment on the pull request

With **Comment on pull requests** on (off by default), Nexgile writes one comment on each linked pull request listing
its items (`NEX-12 Lock the account after 5 failed sign-ins`, with a link to each item's page) and edits that same
comment when the links change. Item titles are written as plain text. On a pull request that takes another one back, each item says so.

The comment puts the items' keys and titles into the pull request, where everyone who can read the repository sees them; the
settings page says so next to the switch. It needs the GitHub App's "Pull requests: write" permission on the
installation, or an access token of the connection that may comment (the table above): without it the settings page names
the repositories where no comment can be posted, and nothing is posted there.

## Project settings

Project settings, **Pull requests** (people who can manage the project change the switches; people who can manage its
repositories can re-scan):

- **Move items with their pull requests**, **Done when merged** and **Comment on pull requests**, as above.
- **Videos of runs**: for how many days the video of a [run in the cloud](run-in-cloud.md#the-video-of-it) is kept, and whether its first picture stands in
  the pull request of a private repository.
- **Last delivery**: when the last webhook about a pull request of one of the project's repositories arrived
  (pushes do not count; deliveries are kept 7 days).
- **Re-scan**, for each connected repository: reads its 500 most recently updated open pull requests and those merged
  in the last 30 days again, links what they name, and applies the status rules to open ones, so an old merge never
  closes an item. A pull request that was linked while it was open, or whose link says "Not read yet", and is merged now
  moves its items as its webhook would have. A repository can be re-scanned once every 10 minutes. The same read runs once when a repository is
  connected to the project.

## When the Git host is not reachable

- A pull request its host no longer returns (deleted repository, lost access), whose installation was suspended or
  removed, or whose connection's access token was refused or expired, keeps its last state and shows "Not reachable since <date>". Item statuses do not change. Once access comes
  back, it is read again: at once when the App may read the repository again, at the latest after 6 hours where a new token was
  entered. What happened to it meanwhile is applied then.
- A repository that is renamed, or moved to another account or group, keeps its links: they get the new name and address
  within seconds, and its open pull requests are read again at once.
- A repository disconnected from the project stops all reads and status moves for it; its links keep their last state.
- An administrator can switch the whole sync off (the `specs.pr_sync` kill switch). While it is off, nothing moves;
  when it is back on, the next reading of each pull request applies its state as it is then, once.

## Privacy

Links keep the Git host's data about each pull request: its repository, number, title, head branch, author's login, state and
times. They are deleted with the item or the project ([data inventory](../privacy/data-inventory.md)).

A run in the cloud writes into its own pull request how its change was tried out: each "Done when" line with its result, its test cases and its time in
the video. Everyone who can read the pull request sees that, so in a public repository the lines have their numbers instead of their words
([the video of it](run-in-cloud.md#the-video-of-it)).
