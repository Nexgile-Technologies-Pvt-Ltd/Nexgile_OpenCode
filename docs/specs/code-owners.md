# Code owners

A repository often says already who looks after which part of it: the file `CODEOWNERS`, which GitHub and GitLab use to ask for
reviews. Specs reads it (RPO-12) and uses it as a proposal: which people may know whether the text about invoices is right.

Nobody is told anything, gets a right or has to approve something because of this file. People are told when a person sends rules
for checking or asks for a review, as before.

## Where you see it

- **A long recovery run** ([recovery-runs.md](recovery-runs.md)): its plan divides the code along the folders of the owners, so
  that an area is one team's as far as possible. Each area names its owners with the number of their files, and you can show
  the areas of one owner, or those that nobody is named for.
- **Send rules for checking** ([rule-checks.md](rule-checks.md)): the people behind the owners of a feature's code are among those
  who are proposed.
- **Request review** of a phase of a spec ([approvals.md](approvals.md)): whoever owns code that the spec's documents or its
  features link to comes first, with the owner's name beside them. Nobody is ticked for you.

In both, the code that a requirement names as its [source](sources.md) counts like a link. That is how a recovery run writes a feature.

## Who an owner is here

The file has names such as `@acme/billing`, `@octocat` or an address. The page of a recovery run, and **Settings → Repositories →
Code owners** of the project (for its owners and admins), list them with the people of the project they stand for:

| | |
| --- | --- |
| a person chose people | these, for the whole project, in every repository that has the name. It is asked once |
| nobody chose, and it is an account (`@octocat`) in a file on GitHub | whoever linked this GitHub account under **Settings → Account** |
| nobody chose, and it is an address | the person of the project with this address |
| anything else, such as a team | nobody yet: the name is shown with a field to choose people |

Editors and above choose, up to 20 people for an owner. Everybody on the project can open the page and read it; Editors,
Commenters and Viewers see there which repositories are connected, and only Admins and Owners change those. Somebody who left the project does not count any more, whoever chose them.
When you take the last person off, the linked account or the address counts again. When two people choose for the same owner at
the same time, the second is told so and sees what the first one chose.

## Which file, and how it is read

The file is read at the head of the default branch: when a run is planned, after a push, once a day while a document links code
of the repository, and when you press **Read again**. The first that exists counts:

| Host | Places | Rules |
| --- | --- | --- |
| GitHub | `.github/CODEOWNERS`, `CODEOWNERS`, `docs/CODEOWNERS` | the last line that matches a file names its owners; a line without an owner says that nobody owns it. `!`, `[ ]` and an escaped `#` do not work there, and a line with something that is no owner is passed over |
| GitLab | `CODEOWNERS`, `docs/CODEOWNERS`, `.gitlab/CODEOWNERS` | each section has its own last match, so a file can have owners from several; a heading's owners are those of its lines without one; `!` takes files out of a section |
| Azure DevOps, Bitbucket, imported repositories | as GitHub | as GitHub. The hosts themselves do not use this file; Bitbucket's own, `.bitbucket/CODEOWNERS`, has other rules and is not read |
| [Another Git server](../cloud/git-server.md) | none | Nexgile does not read the files of such a server, so its repositories have no code owners |

Lines that say nothing are counted, and the settings say how many. A file of more than 1 MB is not read; of a larger file than
10,000 lines with a pattern the first ones count, and in one section at most 1,000 patterns that begin with a wildcard.

A name from the file is text, whatever it says. It is shown and compared with accounts; it is not in the agent's instructions, in
a log or in the audit log.

## The areas of a run

Without owners an area is a folder with everything below it, and small neighbours are put together. With owners two things are
added:

- a folder that has room in one area is still divided when a folder in it is mostly somebody else's and has at least a tenth of
  the files of an area;
- neighbours become one area only when the same people own most of both. One with less than a tenth of an area joins its
  neighbour whoever owns it, because an area costs something however few files it has.

The list **Code owners** above the areas counts what the run works on: an owner of whom every area was left out is not in it,
and nobody has to say who that is.

A pattern for a kind of file, such as `*.sql`, divides nothing: the area then names both owners. You can still divide areas and put
them together by hand.

## Limits and the switch

At most 2,000 owners are listed. The kill switch is `specs.code_owners`
([../runbooks/kill-switches.md](../runbooks/kill-switches.md)): while it is off nothing is read or proposed, and runs are planned
as before; what people chose is kept.
