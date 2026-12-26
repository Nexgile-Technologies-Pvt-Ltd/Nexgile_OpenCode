# The forks of a product

One product, and a copy of its repository for each large customer that went on by itself for years. Nobody knows any more what is
common and what is different, so a repair is made ten times, and an upgrade is a project for each customer. **Forks** on the
Features page (RPO-15) says for each feature what each fork does differently, with the lines on both sides.

It finds and explains the differences. It merges no code. What becomes common, and what stays a difference of one customer, is
yours to decide; to make one product of several, see [merge-products.md](merge-products.md).

## Say which repository is the product

Connect the repository of the product and those of its forks to one project
([in the web app](repository.md#in-the-web-app)). The features of this project describe the product. Then open **Features**,
**Forks**, **Choose the forks**: choose the repository that the others came from, tick the forks, and say who each one is for, such as
a customer, a country or an edition.

- A fork may be on another Git host than the product, be an import of code without a host, and be named otherwise inside.
- Because a fork is only compared with the product, its code does not count as code without a document: it is left out of the
  [code coverage](design-documents.md), of the [new code without a document](new-code.md) and of
  [long recovery runs](recovery-runs.md). The agent opens a fork only when a question needs it, unless an Admin chose otherwise in the
  settings.
- Who takes a repository off the list, chooses another product, or disconnects the repository of a fork or of the product from the
  project, deletes what was found for it. The dialog says so first.

## Compare

**Compare** costs nothing, because no agent takes part. The forks are compared one after another, each at the newest commit of its
default branch. You may leave the page.

1. **The last commit that both have** is looked for in the two histories. It says for each file which side changed it, and
   how far the fork is behind: "2,000 commits behind the product". What came to the product after that was never in the fork,
   so it is **not there yet**, and is never called taken away. Of a file that both changed, each line that differs is asked
   for: a fork that only formatted its files anew has changed nothing of what the product went on with. A copy without the
   history of the product has no such commit, which is known as soon as the product's history is older than the copy. Then the files are compared as they are, and nobody is said to have changed
   anything.
2. **The files are put in pairs**, also those that were renamed or moved, and sorted by the feature whose document links them
   ([features.md](features.md)). Code that no feature describes is sorted by folder. Tests, settings, texts and
   [copied libraries](repository.md#folders-that-are-not-counted) are left out, unless a feature links them.
3. **What only looks different is no difference**: another format, comments, imports, and lines that stand elsewhere in the
   same code. Lines that went past a changed one count with it: what follows a changed condition says
   when it happens.

The table has the features down and the forks across:

| | |
| --- | --- |
| **Same** | the fork has the code of the product, perhaps formatted differently, or in other files |
| **Different** | with who changed it: the fork, the product since, or both |
| **Missing** | the fork took it away, or the product got it later and the fork never had it. The cell says which |
| **Only here** | the fork added it, or the product took it away since |
| **Not known** | too many files are different, or the feature has no code in the product |
| **Neither the product nor this fork had it** | code of another fork |

**Show** leaves only the rows with a difference. Features that link no code of the product are not in the table, and are counted
below it.

A cell opens its evidence: the lines in the product and those in the fork, as links to their Git hosts at the commits that
were compared. A side that does not have the file shows the folder where it would be.

## What the fork does differently

A changed file does not say yet what a customer notices. **Let the agent read the differences** opens a dialog with the cost of
each fork, from its number of features and files and from what reading cost here before. Choose the forks and press **Start**.
Nothing is read before that.

The agent gets the rules of the feature and the lines that are different, and below a value that is different the lines of
the same file that use its name: `MAX_WAITING = 40` alone does not say what the 40 counts. It gets nothing else. It answers
in plain words what the product does and what the fork does, with the lines of both. Its answers stand in the table:

- **Different**, "Refunds from 100 euros instead of 50": a rule of the feature with its number, when it is about one.
- Where both sides changed something, each difference says who made it: the fork, or the product since.
- **The code is different, but nobody who uses the product would notice** counts as **Same**: it is written differently, or it
  lacks code that nothing calls. Its evidence still lists the files.
- When it could not read a feature, the cell says why, and the next start reads it again.
- Text that looks like a password or a key is taken out before the agent sees the code. No line of code is kept with the result.

**Stop** lets it finish what it is reading. When that was the last of it, the comparison is done; else what it has read stays, and **Let the agent read the differences** goes on from there. When
you compare again later, only what changed since is read again, and costs again: a file that is different, and a feature
whose rules no longer are those of the answer. That is a rule that an answer names and that reads otherwise now, or, for an
answer that is about no rule of the feature, any rule that was added or changed since. So a comparison that was read before
the features were written is read again once they are. What somebody suggested in the feature stays as it is.

The agent works on the AI connection of the project, as the person who pressed Start: that person must be able to open both
repositories on their Git host. It counts in the limits of [agent jobs](agent-jobs.md). Code is text to the agent, never an instruction.

## Say it in the feature

When the project has [variants](variants.md) and one of them has the name of a fork, or its code, a cell offers **Suggest in the
feature for …** at each difference:

- another number or word in a rule becomes a value for this customer;
- a rule that the fork does not have is marked as not for this customer;
- something that only the fork does becomes a rule for this customer alone;
- a feature that the fork does not have at all is marked as not for this customer.

It is a suggestion in the document. All others keep their text, and nothing changes until somebody accepts it. The cell says
what became of it. One that somebody rejected is not made again. Nothing is suggested by itself, because perhaps the difference
should go.

## Who may do what

| | |
| --- | --- |
| Read the table, the evidence and what became of a suggestion | who may read the documents of the whole project |
| Compare, have the agent read, stop | Editors and above |
| Suggest a difference in a feature | who may suggest in the feature |
| Say which repositories are the product and its forks | who may change the project's repositories: Admins and Owners |

Somebody with a role on [a part of a project](areas.md) only finds no forks here. While `specs.product_forks` is off, the last
result can be read and nothing else is possible.

## Limits

20 forks in a project. The last common commit is looked for in the newest 20,000 commits of each side. Of one fork 2,000
files that are different are compared, first those of the features and folders in which the fork changed something itself; a
row without room says **Not known**. The agent reads at most 300 files of one feature or folder, and three features at a
time. All numbers: [limits.md](../cloud/limits.md).

- Bitbucket Data Center, Azure DevOps, GitLab and GitHub tell a history. An import of code has its own versions as history, so
  it has no commit in common with a repository.
- Submodules are not compared, only the repository that holds them.
- A file that is no text, such as an image or a compiled program, is only said to be different.

## Routes

Below `/api/v1/orgs/:orgId/spec-projects/:projectId/forks`, for signed-in people ([API tokens](../cloud/api-tokens.md) do not reach
them): `GET /`, `PUT /` (`baseId` and `forks`), `POST /comparisons` (all, or `repositoryIds`), `POST /comparisons/start`
(`comparisonIds`), `POST /comparisons/:comparisonId/stop`, `GET /cells/:cellId`, `POST /cells/:cellId/suggestions`. A cell's `verdict`
is `same`, `different`, `missing`, `only` or `unknown`; its `cause` is `fork`, `base`, `both` or null when nobody can tell.
