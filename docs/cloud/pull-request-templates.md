# The team's template for pull requests

Many teams keep a template for the description of a pull request: headings, a checklist, a place for the ticket. Every pull request that Nexgile opens follows
it (PRQ-11): the one of **Create PR**, the one that a thread opens itself, those of a run in the cloud, of a change across several repositories, and of
`/batch`. There is nothing to switch on. A repository without a template sees no change.

## Where Nexgile looks

It looks in the places that the Git host names in its documents, on the default branch. A template that is new on a branch counts once it is merged.

| Host | Places, in this order |
| --- | --- |
| GitHub | `pull_request_template.md` in `.github/`, in the root or in `docs/`; then the files of a folder `PULL_REQUEST_TEMPLATE/` in these three; then the templates of the owner's public repository `.github` |
| GitLab | The description template of the project's settings; then `.gitlab/merge_request_templates/Default.md`; then the other files of that folder; then the templates of the project's groups |
| Azure DevOps | The template for the target branch, `pull_request_template/branches/<branch>.md`; then `pull_request_template.md`; then the files of `pull_request_template/`. Each in `.azuredevops/`, `.vsts/`, `docs/` or the root |
| Bitbucket | `.bitbucket/pull_request_template.md` |

- The file ends in `.md` or `.txt`, and large and small letters are the same.
- **Of several templates** Nexgile takes the one that fits the title of the change: `bug_fix.md` for "Fix the price", `feature.md` for "Add a farewell". The
  description says which one it took.
- **Bitbucket's own setting.** Bitbucket also has a default description in a repository's settings. Its API does not give it, so Nexgile cannot follow it.
  Put the same text into `.bitbucket/pull_request_template.md`.
- **GitLab's setting** is given only to a token that may change the project (role **Maintainer**). With a smaller role, use the file.

## How it is filled

- The headings stay, in their order.
- Comments (`<!-- … -->`) and words to the author, such as "Please describe your change", are taken out.
- What came of the work, what was changed, how it was tested and what was assumed stand under the headings that ask for them. The headings may be in English,
  German, French, Spanish, Italian, Portuguese or Dutch.
- **A box is ticked only when it is known to be true**: it has the same words as a line under "Done when" that was met, or it says that tests or documents were
  added and they are among the changed files. All other boxes are for a person.
- A field that nobody can fill says "Not known", in the language of the template. Nexgile never fills in passwords, keys or environment variables that a template
  asks for.
- The line that ties the pull request to its work item always stays.
- GitLab's words such as `%{source_branch}` and quick actions such as `/label` and `/assign` work. A quick action that would merge, approve or close the merge
  request is taken out.

A template is a layout, no instruction: an order to the agent that stands in it is not followed.

**What a person wrote stays.** Nexgile brings a description under the template once, right after it opened the pull request. It does not touch the pull
requests of people, nor a text that a person approved word for word, nor what somebody changes later.

## On the card

**Show text** on the card of a pull request shows what it says at the Git host now. **Your template** stands beside a text that has all headings of the team's
template, in their order. A picture in the text is a link, so that opening the card loads nothing from other servers.

## When it cannot be used

The pull request is opened with Nexgile's own text, and its last line says why: the template is too large (more than 100,000 characters), is not text, or could
not be read. A description that would be longer than the host allows (4,000 characters at Azure DevOps) is cut; the work item stays.

## For developers

| File | What it does |
| --- | --- |
| `packages/shared/src/threads/pr-template.ts` | Which file it is, and how it is filled. Pure: `templatePath`, `fillTemplate`, `underTemplate`, `threadPrDescription` |
| `packages/server-core/src/threads/pr-template.ts` | Reads it with Git from the default branch: `repositoryTemplate`, `descriptionFor` (a text that the app writes), `putUnderTemplate` (one that an agent wrote), `cardPrText` (the text on a card) |
| `packages/server-core/src/threads/github.ts`, `apps/cloud-runner/src/gitlab/thread-gitlab.ts`, `apps/cloud-runner/src/host-pull-requests.ts` | `prTemplate` of each host |
| `packages/server-core/src/threads/pr-template-ways.test.ts` | Goes through every way in which a pull request is opened, on each host. A new way belongs into its list |

It was tried with the made-up hosts of the [local stack](local-stack.md) and GitHub's own command line, not yet with an account at each host.
