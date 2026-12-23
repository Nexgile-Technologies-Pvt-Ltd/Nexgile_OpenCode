# Rules and the code they come from

"Where in the code does this rule come from?" A rule of a feature document can have an **id**, and rest on **lines of
code**: the file, the lines and the commit, with the lines themselves beside it (RUL-1). The server has read the file
and compared the lines before it keeps them, so evidence that was made up never gets in. After each push the evidence
follows its lines, and a rule whose code was changed is named to the people who look after it.

## Ids of rules

Every list item and paragraph under **Requirements** and under **Behaviour and rules** of a
[feature](features.md) is a rule. A rule may begin with an id:

```markdown
- REQ-BIL-014: A refund above 500 euros needs a second person.
```

`REQ-`, a prefix for the feature, a number. The prefix is the one the feature's rules have already; else it comes from
the feature's name, with a number behind it while another feature has the same letters.

**Number the rules** in the **Rules** tab gives an id to every rule without one, as one suggestion that a person
accepts or rejects. Everyone who may suggest sees the button while a rule has none. A feature nobody numbers stays as
it is: it is read, exported and updated as before.

An id is **never given twice in a project**, also when two people press at the same moment, when its rule was deleted,
or when the suggestion that brought it was rejected. The platform gives the numbers:

| What an agent does | What happens |
| --- | --- |
| proposes a new feature whose text has ids that were given before | the document gets the next numbers, in its text and its evidence; the answer names them |
| suggests a change that begins a line with an id of another rule, or leaves out the id of a rule that stays | the call is refused (`invalid_input`) and says which id is free, or which one is missing |
| answers with a feature's whole text (the update after a finished spec, a drift check) | a rule that stays keeps its id, whatever the answer made of it; an id it made up is taken out; a new rule gets the next number when the feature's rules have ids. A rule that the spec **replaces** makes room for another one, with an id of its own |

## Evidence

Evidence is a [source](sources.md) of the kind `code`. It names:

- the **repository** (`owner/name`, connected to the project; the project's first one when none is named), the **path**,
  the **first and last line** (at most 20 lines and 4,000 characters) and the **commit** (the newest of the default
  branch when none is named);
- the lines, copied from the file;
- optionally the **routine** they are in, and a **part**: a word for what they show, when a rule rests on several places
  ("the limit", "the exception").

A rule can have several pieces. As every source it stands beside the document, follows its rule when that is reworded,
moved or renumbered, waits with a suggestion until a person accepts it, and is kept with each version.

### Checked before it is kept

The server reads the file at the commit from GitHub or GitLab, or from an
[imported database](../cloud/database-export.md#import-it), and compares: spaces, tabs and line ends do not count,
every other sign does. What it keeps are the file's own lines, with credentials masked. Each file is read once a call,
whatever number of pieces name it.

| What the file says | `problem` |
| --- | --- |
| The project has no such repository, or this answer may not read it | `repository_not_connected` |
| The repository has no such commit, or no such file at it | `commit_not_found`, `file_not_found` |
| The file has fewer lines | `lines_outside` |
| The words stand at other lines (`details.places` says where) | `lines_wrong` |
| The words are not in the file | `quote_not_found` |
| More than 20 lines or 4,000 characters, or too few signs to tell a place | `too_many_lines`, `lines_too_long`, `quote_too_short` |
| The file is larger than 5 MB | `file_too_large` |

**The host does not answer** (an outage, a rate limit, 8 seconds gone): nothing is refused. The evidence is kept as
**not checked yet**, with what was copied, and the job `specs.evidence.check` compares it later, for about four hours.
If the words then stand at exactly one other place of the file, that place is taken; if they are not there, the
evidence says so and stays, so that a person sees what was claimed.

### Who gives it

- **Agents**, in a chat and through the MCP server: `evidence` of
  [`suggest_spec_change`](mcp.md#suggest_spec_change) and [`propose_document`](mcp.md#propose_document), up to 200
  pieces a call, each for the rule's id. One that is wrong refuses the whole call and is named with the reason and the
  right lines, so that the agent corrects it. The answer also counts the rules that have none.
  [Reverse engineering](reverse-engineering.md) names the lines of every rule it writes, and lists in its answer those
  that no lines say.
- **A person** who may edit the document, through the sources API (`target.kind` `code`).

### What is seen

The **Sources** tab shows each piece with its file, lines, repository, routine and commit, and the code; the file's name
opens it on the host at that commit. Lines of code are shown only to people with a role in the document's project,
checked at each read: a person the document is shared with sees that there is a source, and nothing of the code.

## After a push

Each push to the default branch of a connected repository, on GitHub and on GitLab, is compared with the evidence of
the project's documents (job `specs.evidence.push`, one per project and commit). Only evidence in files the push
changed is looked at; a push that touches none of them reads no file. In a GitLab repository
without a webhook a push is noticed within 15 minutes ([pushes](../cloud/git-hosts.md#pushes)).

| Where the lines are now | What becomes of the evidence |
| --- | --- |
| Where they were, or further up or down in the file | It gets the new line numbers and the new commit. Nobody is told anything |
| In another file: the file was renamed, or split and the push put the lines into another one | The same, at the new place |
| Other lines stand in their place | **Changed**: the old lines stay, and the new ones are kept beside them, at most 20 |
| Nothing stands in their place, or the file is gone | **Gone**: the old lines stay |

- Spaces, tabs and line breaks never count, so a reformatted file changes nothing. Lines that could stand anywhere
  (`return false`) are not looked for in another place.
- The changed lines of a file that was split into two are found where they went, piece by piece; what is found nowhere
  is marked.
- Evidence that is changed or gone is followed further: when a later push brings the old lines back, it is right again.
- **A forced push** that takes the commit of the evidence out of the branch: the stored lines stay, and the Sources tab
  says that the commit is gone. Evidence whose lines still stand in the branch gets the branch's newest commit.
- Evidence an agent read on a branch that is not merged yet is taken over once its lines arrive on the default branch.
- When the host does not answer, the job tries again for about four hours; the next push catches up with what was
  missed.

### Sources to check

A mark in the text whose code was changed or taken away has an exclamation mark, and says "1 to check" to a screen
reader. The **Sources** tab counts them, and **Show only these** leaves out the others. Each shows the lines **As it was
named** and **As it is now** beside each other (one above the other where there is little room), with the lines that
differ marked by `-` and `+` and by colour, and a link to each of the two on the host.

**Still right** says that the rule holds with the new lines: they become the evidence, and the mark goes away in every
open page. Everyone who may edit the document has the button; on an approved document, those who decide its suggestions. When a
push changed the lines again after the page was loaded, nothing is confirmed and the page shows the newest lines. When
the rule is no longer right, change its text, or remove the source and add the right one.

The agent of **Detect code drift** ([drift-checks.md](drift-checks.md#drift-on-push)) is given the rules whose code a
push touched by their ids, so it compares those first, and a feature whose evidence is in a changed file is checked also
when no link of the document covers the file ([mcp.md](mcp.md#list_linked_documents)).

### Files with evidence

Under the list, the Sources tab of a feature says how many of the files its links cover hold evidence, "7 of 8 linked
files hold code that a rule rests on", and names those without. It is for information only: a file without evidence may
hold a rule that nobody has written down. Pictures, lock files and the project's own documents are
left out, as in the [code coverage](design-documents.md).

## API

| Route | |
| --- | --- |
| `POST /api/v1/orgs/:orgId/documents/:documentId/rule-ids` | **Number the rules**: a suggestion with the ids |
| `POST /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/confirm` | **Still right**: `{ changedAt }`, the `code.changedAt` of the lines the person saw. 409 `conflict` with `details.reason` `changed_again` when a push changed them since, `no_lines` when there are none to take over |
| `GET /api/v1/orgs/:orgId/documents/:documentId/code-files` | the linked files with and without evidence, by repository; at most 100 names each |

The sources themselves are read and written with the routes of [sources.md](sources.md#api): `code` of a source has its
`state` (`checked`, `unchecked`, `wrong`, `changed`, `gone`), `changedAt`, `commitGone`, and `now` with the new lines.

## In a repository

An export writes the sources of all features into `.nexgile/features/sources.json`, code as repository, path, lines and
commit, never the code itself ([repository.md](repository.md#sources)). An import reads it back: its evidence
is not checked yet, and compared soon after.

## Limits and the kill switch

The limits are in [limits.md](../cloud/limits.md). The kill switch is `specs.rule_evidence`
([kill-switches.md](../runbooks/kill-switches.md#specsrule_evidence)): ids and evidence that are there stay and are
shown; nothing new is numbered, taken or checked, and pushes are not followed. When it is turned on again, the next
push catches up.
