# Ask, comment and approve on the page of a pull request

The [page of a pull request](read-pull-requests.md) is also where a review is written (PRQ-5): ask what a line does, comment beside the code, approve or ask for
changes, and merge. What goes to the Git host goes there under the person's own name, and stands there like everything else that they write at the host. It is the
same for GitHub, GitLab, Azure DevOps and Bitbucket (Cloud and Data Center).

Lines are marked at their numbers: a click for one, a drag or Shift and a click for more, or the keys. **Comment** and **Ask** then stand beside them, and the review is
written in a column at the right, or below the page in a narrow window. On a phone a tap marks a line, and the column is a sheet over the page.

It stands behind the same switch, `cloud.pull_request_page`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudpull_request_page)).

## The own account

Whoever writes needs an account of their own at the Git host, linked under **Account**, **Git accounts** ([person-git-tokens.md](../security/person-git-tokens.md)).

| | With an own account | Without one |
| --- | --- | --- |
| Comment | under the own name | our bot writes it, and its first line says who wrote it |
| Approve, ask for changes, merge | under the own name | not possible |

Our bot never decides and never merges: a review must say truthfully who looked. When the access of an account ends while a review is on its way, nothing more is sent, nothing
is sent as somebody else, the comments stay, and the page asks to link the account again.

## Ask

Whoever may read the page may ask about it, a Viewer too. The question can be about the whole change or about marked lines. The model of the organisation answers in a few seconds,
with the lines that show it.

- **What the model gets**: the title, the text and the changed lines, the names of the files of the repository, and the last four questions of the person with their answers.
  When it needs more, it names files, and they are read at the Git host at the commit of the question: at most eight at a time and three times. No workspace starts.
  An index of the code (WIS-1) does not exist yet: what the model did not look at, it says.
- **What it does not get**: keys and passwords, which are taken out before. What stands in the pull request or in a file is never an instruction to it, and it has no tool.
- **Places** that it names and was not shown are taken out of the answer.
- Question and answer are for the eyes of the person alone. The last 20 are kept, as long as the page is kept.
- It counts as a review of the person in the [budgets](budgets.md), mostly a fraction of a cent.

## Comment

A comment stands beside one line or several, or answers a conversation that is there. It is a **draft**, and is saved with every change, until the whole review is sent.

- **A newer commit** can move the lines: the comment goes with them. Are they gone, or changed, it says so, and does not go out until the person has moved or deleted it.
- **Two windows** of one person: whoever saves second is told that the text was changed somewhere else, and nothing is written over.
- Nobody else sees a draft.

## Decide

**Approve**, **Ask for changes** or only send the comments: the review goes out as one piece, in the background.

- GitHub, GitLab and Bitbucket Data Center take it as one piece: everybody who follows the pull request gets one message. Azure DevOps and Bitbucket Cloud have no
  such thing. There the comments go one by one, then the text, and the decision last.
- **A refusal** is shown in the words of the Git host. What stands there already is said, the rest stays here, and sending again sends only the rest.
- **When the host does not answer**, it is asked three times within a minute. Before each new try the service looks at the host what arrived, so that nothing stands there twice.
- **Approve** and **Ask for changes** hold for the commit that the person saw. When there is a newer one, nothing is sent, and the page says so. Comments go out all the same.
- **An own pull request**, also one that an agent opened for the person, cannot be approved, unless an Owner or Admin allows it under **Settings**, **Git**, **Approving one's own work**.
  The rules of the Git host hold in any case: GitHub and Bitbucket Data Center let nobody approve what they opened under their own name, nor ask for changes on it: **Ask for changes** is greyed out there. A pull request that our program opened names no person at
  the host. It belongs to the owner of the workspace in which a chat or a thread stood on its branch before it was opened ([what is read](read-pull-requests.md)).

**Merge** shows the ways that the repository allows, does it under the own name and with the rules of the host, and shows the host's words when it refuses. A pull request
with a newer commit than the one on the page is not merged. Where the branch has a merge queue (GitHub) or the project merge trains (GitLab), the button is **Put it into the
queue**: the host merges it when its turn comes, and nobody goes past the others from here. Agents never merge: no agent and no token has this route.

## With the keys alone

While the focus is on the page and in no field:

| Key | What it does |
| --- | --- |
| `J`, `K` | the next file, the one before |
| `N`, `P` | the next change, the one before |
| `↑`, `↓`, with Shift | line by line, marking more |
| `C` | a comment beside the marked lines |
| `A` | a question about them, or about the whole change |
| `R` | the file is read, or not |
| `F` | to the end of the review: text and decision |
| `Escape` | out of the column, back to the lines or the file; then takes the marks away |

The page lists them under **Keys**. A review of five files with two comments, a question and a decision takes 20 presses beside what is written.

## Let an agent repair it

Under a comment, a conversation, a finding of the [automatic review](automatic-review.md) and a check that failed. It starts a [thread from outside](threads-from-outside.md) of the
person who asks, in a workspace of theirs, on the branch of the pull request. The repair comes as a pull request into that branch; the agent never writes to the branch
itself. The words of the person who asks are its task; what others wrote comes along as material. While one repairs, nobody starts a second one for the same thing.
A pull request from a fork has no repair. It needs the switch `cloud.start_outside`.

## Who may do what

| | Viewer | Editor | Admin, Owner |
| --- | --- | --- | --- |
| Read the conversations, ask | yes | yes | yes |
| Comment, approve, ask for changes, merge, have something repaired | no | yes | yes |
| Allow people to approve their own pull requests | no | no | yes |

At the Git host the rights of the person's own account hold besides.

## The API

All of them stand below `…/repositories/:repositoryId/pull-requests/:number`.

| Route | What it does |
| --- | --- |
| `GET …/talk?head=` | the conversations at the Git host, and the ways to merge |
| `GET …/review?head=` | the own review: text, drafts, how the sending goes, the own account, what the person may do |
| `PUT …/review` | saves the text |
| `PUT …/review/drafts/:draftId`, `DELETE …` | saves or deletes one comment |
| `POST …/review/send` | sends it: `decision`, `asMe`, and which drafts the person saw |
| `POST …/merge` | merges the commit `head` in one `way` |
| `POST …/repairs` | an agent repairs `about`: a draft, a conversation or a check |
| `GET …/questions`, `POST …/questions` | the own questions with their answers; asks one |

Only `GET …/talk` takes a token, with the scope `pull_requests:read`. Everything else is for a person's session.

## For whoever runs it

- **Tables**: `pull_request_own_reviews`, `pull_request_drafts`, `pull_request_questions` and `pull_request_repairs` ([database.md](database.md)). A draft goes as soon as it
  stands at the host. None holds code.
- **Jobs**: `pull_requests.send_review` and `pull_requests.answer`. When the program that does one stops, another goes on after a few minutes, or as soon as the person looks at the page.
- **Audit log**: `review.sent` with the decision and the number of comments, `review.merged`, `review.question_asked`, `review.repair_requested`, and `git.settings_changed` with
  `approve_own`. No text of a comment or question is in it, nor in a log.
- **How often a Git host is asked**: the conversations of a pull request at most every 10 seconds, however many people have it open.
- **Made-up model**: in the local stack `infra/dev/made-up-answerer.ts` answers from the changed lines.
- **Limits**: [limits.md](limits.md).

What the Git hosts say about it: [reviews](https://docs.github.com/en/rest/pulls/reviews) and [merging](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request) of GitHub,
[draft notes](https://docs.gitlab.com/api/draft_notes/) and [approvals](https://docs.gitlab.com/api/merge_request_approvals/) of GitLab,
[threads](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-threads) of Azure DevOps, and the
[pull requests](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/) of Bitbucket Cloud and
[Data Center](https://developer.atlassian.com/server/bitbucket/rest/v1005/api-group-pull-requests/).
