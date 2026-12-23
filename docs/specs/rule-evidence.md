# Rules and the code they come from

"Where in the code does this rule come from?" A rule of a feature document can have an **id**, and rest on **lines of
code**: the file, the lines and the commit, with the lines themselves beside it (RUL-1). The server has read the file
and compared the lines before it keeps them, so evidence that was made up never gets in.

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
- **A person** who may edit the document, through the sources API (`target.kind` `code`).

### What is seen

The **Sources** tab shows each piece with its file, lines, repository, routine and commit, and the code; the file's name
opens it on the host at that commit. Lines of code are shown only to people with a role in the document's project,
checked at each read: a person the document is shared with sees that there is a source, and nothing of the code.

## In a repository

An export writes the sources of all features into `.nexgile/features/sources.json`, code as repository, path, lines and
commit, never the code itself ([repository.md](repository.md#sources)). An import reads it back: its evidence
is not checked yet, and compared soon after.

## Limits and the kill switch

The limits are in [limits.md](../cloud/limits.md). The kill switch is `specs.rule_evidence`
([kill-switches.md](../runbooks/kill-switches.md#specsrule_evidence)): ids and evidence that are there stay and are
shown; nothing new is numbered, taken or checked.
