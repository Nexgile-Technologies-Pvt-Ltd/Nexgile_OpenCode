# Pull requests and work items

How a pull request on GitHub links itself to the work items it names, how an item's status follows its pull
requests, and the project settings that control it, for support and for the web app's help link. The web app side is
`apps/web/src/specs/prs/`; the service, its jobs and its API are the "Pull requests that follow work items" section
of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#pull-requests-that-follow-work-items) (SPC-12).
When it stops working, the runbook is [docs/runbooks/specs-pr-sync.md](../runbooks/specs-pr-sync.md).

It works for repositories that the organisation's GitHub App installation can read (organisation settings, Git) and
that are connected to the project (project settings, Repositories). Nexgile reads pull requests with the App's
installation token, never with a person's GitHub sign-in. Merge requests on GitLab and pull requests on Azure DevOps,
Bitbucket and other Git servers are not linked to items yet: the settings say so beside such a repository, and offer no
re-scan there.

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
- The key's project must be connected to the pull request's repository, and the item must exist. A key of another
  project, of another organisation, or in lower case in the title or description is not linked.
- At most 20 items are linked from one pull request; an item has at most 50 links.
- A pull request that is already linked to the item (by hand, by an agent's thread or by an MCP client) is not linked
  a second time.
- Removing the key from the pull request later does not unlink it. To unlink, use **Unlink** on the item page. A pull
  request a person unlinked is never linked to that item again by its mentions.
- A pull request can also be linked by hand: **Link a pull request** on the item page, with its address on GitHub. The address of
  one of its tabs, such as Files changed, will do.

The item page lists each linked pull request with its state (Open, Draft, Merged, Closed), its checks (Pending,
Passing, Failing), its review (No review, Review required, Changes requested, Approved), its branch, its author, when it last
changed on GitHub, and how it was linked. Titles, branches and logins are shown as text. A pull request that merged or closed
while its checks still ran shows none: GitHub no longer tells how they ended.

## How the status follows

When **Move items with their pull requests** is on (the default), each change of a linked pull request applies these
rules. Each move is in the item's History as a change from GitHub, with the pull request (`GitHub · acme/api#42`),
and the task's checkbox in `tasks.md` follows as for any status change.

| Pull request | Item before | Item after |
|---|---|---|
| a linked pull request is a draft | Backlog, Ready | In progress |
| a linked pull request is open and not a draft (opened, ready for review, reopened) | Backlog, Ready, In progress | In review |
| every linked pull request is merged (at least one), and **Done when merged** is on | any except Done | Done |
| a pull request closes without merging and no other linked one is open | In review | In progress |
| anything | Done | unchanged; the page says "Done, with an open pull request" when one is open |
| every linked pull request is merged (at least one), and **Done when merged** is on | Blocked by an agent, an automation or another program | Done: who merged the work has settled what the program could not do |
| anything | Blocked by a person, or Canceled | unchanged; the pull request's state still shows |

A linked pull request that closed without a merge does not count for "every linked pull request is merged": an item with
one merged and one closed pull request is Done.

With **Done when merged** off, merged pull requests leave the item In review, for teams that close items themselves. An item
that was not In review yet, because its pull request was merged before its opening arrived here, moves there.
An agent, an automation or an MCP client can set Done only once a linked pull request is merged.

Changes arrive from GitHub's webhooks within seconds. Every 6 hours Nexgile also reads again every linked pull request
that is open or a draft and changed in the last 30 days, so a change whose webhook never arrived is applied then, once.

## The comment on the pull request

With **Comment on pull requests** on (off by default), Nexgile writes one comment on each linked pull request listing
its items (`NEX-12 Lock the account after 5 failed sign-ins`, with a link to each item's page) and edits that same
comment when the links change. Item titles are written as plain text.

The comment puts the items' keys and titles into the pull request, where everyone who can read the repository sees them; the
settings page says so next to the switch. It needs the GitHub App's "Pull requests: write" permission on the
installation: without it the settings page names the repositories where no comment can be posted, and nothing is
posted there.

## Project settings

Project settings, **Pull requests** (people who can manage the project change the switches; people who can manage its
repositories can re-scan):

- **Move items with their pull requests**, **Done when merged** and **Comment on pull requests**, as above.
- **Last delivery**: when the last GitHub webhook about a pull request of one of the project's repositories arrived
  (pushes do not count; deliveries are kept 7 days).
- **Re-scan**, for each connected repository: reads its 500 most recently updated open pull requests and those merged
  in the last 30 days again, links what they name, and applies the status rules to open ones, so an old merge never
  closes an item. A pull request that was linked while it was open and is merged now moves its items as its webhook
  would have. A repository can be re-scanned once every 10 minutes. The same read runs once when a repository is
  connected to the project.

## When GitHub is not reachable

- A pull request GitHub no longer returns (deleted repository, lost access), or whose installation was suspended or
  removed, keeps its last state and shows "Not reachable since <date>". Item statuses do not change. Once access comes
  back, the next change or re-scan reads it again.
- A repository disconnected from the project stops all reads and status moves for it; its links keep their last state.
- An administrator can switch the whole sync off (the `specs.pr_sync` kill switch). While it is off, nothing moves;
  when it is back on, the next reading of each pull request applies its state as it is then, once.

## Privacy

Links keep GitHub data about each pull request: its repository, number, title, head branch, author's login, state and
times. They are deleted with the item or the project ([data inventory](../privacy/data-inventory.md)).
