# History of lines

Code: the service `packages/server-core/src/services/code-history/`, the tool in `packages/session-tools-core`
(`handlers/code-history.ts`), the runner's part `apps/cloud-runner/src/code-history.ts`.

"Why is the limit 37 days?" is often answered by the text of a commit from years ago. The agent asks for it with the tool
`code_history` (DBR-3): which commits changed some lines of a file, when, what was written about each, and the lines
before and after. It only reads, so every mode has it, also Plan and a Specs chat. It is offered in the cloud, where the
runner answers it; the desktop app does not have it.

| Argument | Meaning |
|---|---|
| `file` | the file, by its path in the repository (a path in the chat's folder and a whole path are understood too) |
| `from`, `to` | the lines as the file has them now, at most 200; without `to` only one |
| `repository` | `owner/name`, only for a chat that works above several repositories, as a Specs chat does |

## What an answer has

- **The commits**, newest first, at most 20: when there are more, the newest ten and the oldest ten, and how many are left
  out. Each has its date, its id, its text (2,000 characters) and a diff of the lines (40 lines).
- **What was passed over**: commits that only moved the lines or only changed white space, line breaks, the kind of quotes,
  and commas and semicolons, and those that the repository's own `.git-blame-ignore-revs` names. They are listed with their
  ids, so that nothing is hidden.
- **Notes in the file's comments**, at most ten, those nearest to the lines first: comments that begin with a mark (`NOTE:`,
  `WHY:`, `HACK:`, `IMPORTANT:`, `RATIONALE:`, `TODO`, `FIXME` and a few more) or name an ADR or RFC. The
  [code graph](code-graph.md)'s engine collects them when it builds a graph, and none of its own tools shows them. A comment
  with other words ("because …") is not among them: the agent sees it when it reads the file. Without a finished graph the
  answer comes without notes.
- **Why it ends**, when it does not end at the commit the lines came in with: the time was up, the clone is shallow, the
  lines came from a hidden file, or the host did not give the old contents.

It ends with an instruction to say so when no text gives a reason, and not to make one up.

**No names of authors.** An answer never says who wrote a commit: it has the commit's id instead, `Co-authored-by:` and the
like are left out of the texts, and email addresses are masked. Some works councils ask for this. A name that somebody
wrote into the text itself stays there. An agent also has a shell, and `git log` shows names: a Specs chat is told to ask
this tool first and never to write who made a commit, also when the person asks (`AGENT_CHAT_CODE_HISTORY_LINE`).

**Hidden files and secrets.** A file that `.nexgileignore` hides from the agent, or that may hold secrets, gives no history,
whether it exists or not. When lines came from such a file, the history ends there. Credentials in old lines, commit texts
and comments are masked. Everything that people wrote stands inside one `<untrusted_code_history>` tag, as data.

## How it finds them

Git says which commits changed the file; the service then follows the lines from version to version by their words. `git log
-L` is not used, because it does not do this for old code: at a commit that formats a file its lines grow to all lines that
commit touched, and it ends where the lines were cut from another file.

- **Moved.** Lines that a commit brought in are looked for elsewhere in the file, in files that the commit deleted (an old
  name) and in files it changed (at most 40), and the search goes on there. Fewer than 40 letters and digits must be whole
  lines that left the other file, so that a `return total` is not taken for another one.
- **Changed.** A line goes with the one most like it in the version before. Where at least half of the words are others,
  the lines "came in", with what they took the place of.
- **Merges.** The search follows the side the lines came from. A merge that changed them itself is listed.
  Merges that only joined other work are passed by: a repository of many people has thousands of them.
- **Joined repositories.** Many services in one repository were often repositories of their own, put into a folder each with
  their whole history (`git subtree add`, and a `pull` for each later merge). Git's history of `orca/src/Queue.kt` ends at that
  merge, because the commits before it speak of `src/Queue.kt`. The search goes on there: on the side of a merge that has the
  file without the first folders of its path, when at least half of the two files is the same.
- **Put back.** Lines that a commit deleted with their file and a later one brought back go on before the deletion.
- **Not committed.** Lines are counted as the file has them in the checkout; new lines have no history yet.

## Asked by the platform

**Why?** beside a rule ([rule-evidence.md](../specs/rule-evidence.md#why-a-rule-is-as-it-is)) asks the same question without a
chat: platform-api calls `codeHistory:lines` (`packages/protocol/src/code-history.ts`) of the project's agent machine with the
repository, a commit, a file and its lines there. The answer has the same commits as data instead of a text, and besides them the names
of who wrote them, only so that they can be taken out of what else is read. A repository that is
[opened on demand](code-index.md#repositories-opened-on-demand) is opened for the question and given back after it.

## What was merged

`codeHistory:merged` (`packages/protocol/src/merged-work.ts`, `merged.ts` of the service) tells platform-api what the default
branch got, the newest first and at most 300 pieces of work in one answer: the work that is already done, from which Specs
makes [phases and finished items](../specs/work-items.md#the-work-that-is-already-done) (PAS-1). A piece of work is a merge with the
commits that it brought, a squashed pull request, or a commit right on the branch.

- **Read from the clone.** The clone has every commit and folder, so an answer says which files a merge changed without asking
  the Git host once for each merge, which a host limits. Only the first answer talks to the host: it fetches the branch and
  the tags (kept apart, under `refs/nexgile/tags`).
- **Branches of branches.** A merge that joined a branch of merges (a release, `develop`) is told as one that `joins`, and the
  merges in it follow. Each commit belongs to the merge that brought it in first.
- **Going on.** An answer that is not the last has a `next`, with which the following one begins, also in another runner.
  `until` leaves out what a commit already had, `since` everything from before a day; ten older commits in a row end the
  reading, so that one with a wrong clock does not.
- **The same rules for texts** as above: credentials are masked, `Co-authored-by:` and the like are left out, and the names of
  who wrote the commits come apart, only so that they can be taken out. A piece of work that changed only
  [hidden files](#what-an-answer-has) is counted, and nothing is said of it.

Measured on a made-up repository of 20,000 merges with 80,001 commits, in a clone without contents (30 December 2026, a machine
with 4 cores, outside the Git sandbox): 67 answers in 30 seconds.

## Old contents

The runner's clones have every commit but only the contents that were checked out. The contents of old versions are fetched
for one answer, up to 100 at a time, into a folder of their own under the runner's temporary folder, which is deleted with
the answer. The clone does not grow. Every Git command runs without a shell, with its arguments as an array, in the
runner's Git sandbox, and with the settings off with which a repository could start a program.

Measured on a made-up repository of 50,000 commits, in a clone without contents, for a file with 200 versions that was
moved twice and formatted once (23 December 2026, a machine with 4 cores, the clone's source on the same disk): the commit
that set the limit was found in 2 seconds (5 while the machine built an image), with 34 Git commands and 218 KB fetched, and
the clone's `.git/objects` had 23,224 KB before and after. That was outside the Git sandbox, which adds about a quarter of a
second to each command: a small repository's answer took 4.6 seconds in an agent machine of the local stack.

| Limit | Value |
|---|---|
| one question | 200 lines, 30 seconds; one at a time in a runner |
| old versions | 1,500 of a file, 5 MB each, 200 MB in all |
| held in memory | about 32 MB of text read at once |

## Off

`cloud.code_history` ([kill-switches.md](../runbooks/kill-switches.md#cloudcode_history)) takes the tool away within a
heartbeat, and `codeHistory:lines` and `codeHistory:merged` then answer `none` with `off`. Each answer is one log line,
`code_history.answer` with how it ended (`result`), `seconds`, `changes` and `fetched_kb`, or `code_history.merged` with
`result`, `seconds` and `works`; never a file's name, a text or a commit.
