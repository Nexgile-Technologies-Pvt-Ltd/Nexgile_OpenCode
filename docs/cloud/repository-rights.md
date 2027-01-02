# Who sees which repository

An organisation connects its Git hosts once, and chooses the repositories that come to Nexgile. At the host, not everybody may read every one of them. This page
is for an Owner or Admin who wants people to see in Nexgile only what they may read there, for a person whose workspace is closed because of it, and for whoever
reviews how it is done.

<!-- CTL-5 (#2385), behind `cloud.repository_rights` (docs/runbooks/kill-switches.md). The app shows this page at /guides/repository-rights (apps/web/src/guides/guides.ts). -->
<!-- The routes: packages/platform-client/src/schemas/repository-rights.ts. The code: apps/platform-api/src/modules/repository-rights/. -->

## Choose the rule

Under **Settings**, **Git**, the card **Which repositories does a person see?** has two answers:

| Answer | What it means |
| --- | --- |
| **The list that we choose** | The repositories that the connections bring, the same for everybody. This is how it is at first. |
| **What the person may read at the host** | Each person sees and takes only what their own account may read at GitHub, GitLab, Azure DevOps or Bitbucket. The host is asked again at each opening and every hour. |

Before the second answer is saved, the page says how many people have linked an account. Whoever has linked none sees only public repositories from that moment, and the workspaces
in which they work close for them before the page says "saved", also what they have open there. They get a message that asks for it. So tell your people first, and let them link their
accounts. Whoever has linked one stays in until their Git host answered for them, which takes seconds.

An Owner or Admin changes the rule, here or through the [settings API](/guides/settings-api) (`git.repositories`). Each change has an entry in the audit log.

## Link your account

Under **Account**, **Git accounts**, press **Link** beside the Git server, sign in there, and allow the access. Your closed workspaces open at once when that account may read what is in
them. At GitHub, the account that you linked for "Agents read only repositories the person can open" is enough in an organisation with up to 200 private repositories.

For GitLab, Azure DevOps and Bitbucket an Owner or Admin first enters an application of that server, under **Settings**, **Git**. Without one nobody can say what a person may read there, so its private
repositories stay closed for everybody, and the card names the server.

## What the host is asked

| Git host | The question, with the person's own account | It counts as reading |
| --- | --- | --- |
| GitHub | [The repositories of the installation that the person can reach](https://docs.github.com/en/rest/apps/installations#list-repositories-accessible-to-the-user-access-token) | The repository is in the list |
| GitLab | [`projects(ids:)` with `userPermissions`](https://docs.gitlab.com/api/graphql/reference/) | `downloadCode`: from Reporter in a private project |
| Azure DevOps | [The Git repositories of the project](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/repositories/list) | The repository is in the list |
| Bitbucket Cloud | [The person's permissions in the workspace](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-repositories/) | `read`, `write` or `admin` |
| Bitbucket Data Center | [The repositories that the person can see](https://developer.atlassian.com/server/bitbucket/rest/) | The repository is in the list |

- On a page an answer of the last ten minutes counts. An older one is shown, and asked for again behind the page. At a door (somebody opens a workspace, makes one, or starts a thread, also
  with a program that connects to the workspace directly) the host is asked when its answer is older than a minute.
- Whoever has a place in a workspace is asked for again before an hour is over, also while they keep it open.
- **When the host does not answer**, what it said last holds for an hour. Then what is there stays closed, and the page says that the host does not answer. It opens with the next answer.
- A public repository is open to everybody in the organisation, and nobody is asked.
- Where the organisation has more than one GitHub account connected and one of them suspended or removed the App, what is there stays closed. What a person may read at the others counts all the same.
- When somebody unlinks their account, or links another one, everything that the account before could read is closed in the same moment.
- When the last connection to a server goes, or the application with which people sign in there, the accounts of everybody at that server go with it, and nothing of it can be read any more. The
  first 500 places in workspaces close or open in the same moment, and the rest within a minute.

This was tried with made-up services that answer as the documents of the hosts say, not yet with accounts at real ones.

## Which pages keep to it

With the rights of each person, these name and take only what the person may read:

- the choice of repositories for a new workspace, a search over the code, a wiki, an environment and a task that listens to a repository;
- the pull requests, the reviews and their numbers, the wikis, the code index, the findings of the security scans;
- threads and tasks, from whichever door they start: the page, the [API](/guides/api-threads), [Slack](/guides/cowork-slack) and [Teams](/guides/cowork-teams), a comment, a ticket, other AI tools, a schedule
  or a push.

What a person may not read is answered as if it were not there. A page never says how many there are.

It is one limit for all of them: the database gives a page only the rows that its person may read, whatever the page asks for. A test walks over every address of the API as somebody
without rights and fails when one names a repository.

**Administrators read it in the audit log**: that the place of somebody in a workspace closed (`workspace.access_held`), and each time they tried to begin or open something there all the same
(`authz.denied`, with the reason `repository_rights`). A page that is left open and asks again and again is written once an hour.

**Who runs the organisation** still sees every repository where a rule is set for one: the connections, cost limits, machines, sets of rules, sign-ins for clouds. A rule for a repository
that they cannot see would hold unseen. They do not see its code there. The description of an environment is their text, and shown as they wrote it.

**Specs** asks the same question before it shows code or gives it to an agent: the wiki, answers from the code, coverage and checks. The settings of a spec project name its repositories to
the people of the project, as before. The lines of code that a document quotes, such as the
[evidence of a rule](../specs/rule-evidence.md) or the file of an oddity, are part of that document: whoever has a role on the spec project reads them there, also without the
right to read the repository. So give a role on a project only to people who may see its code.

## Workspaces

A person's place in a workspace is closed while there is a repository in it that they may not read. The others keep working in it. The person gets a page that says at which host something
is missing, and never which repository it is.

- **Invite somebody.** You can add a person who may not read everything. The dialog names the repository that is in the way if you may read it yourself, and their place stays closed.
- **Let them in by name.** An Owner of the organisation can allow a person this repository in this workspace. It counts there and nowhere else, and it ends when the Owner takes it back or the
  person leaves the workspace. Both have an entry in the audit log.
- **A right is lost.** The workspace closes for that person at their next opening, and within the hour if they have it open. An
  agent that works there for them merges nothing and uses no source for them any more.
- **A right comes back.** The place opens as it was, with the same role.
- **The owner of a workspace** loses it like everybody else. While it is closed for them, no schedule begins there. An Owner or Admin of the organisation can still stop or delete it.
- **A shared chat** tells of the code that its agent read. So whoever it is shared with needs the right to read what its workspace works with.

The pill on the card says how many workspaces hold a repository that somebody on their list may not read. It opens the list, with the reason for each person.

## Pushes

To read a repository is not to write to it. With the rights of each person, what somebody works on here is pushed only where they may push themselves:

- **In the person's own name**, it is their account that pushes, and the Git host decides.
- **In our bot's name**, the host is asked first, with the account of each person whose work it is: everybody who wrote what the session works on. Our bot pushes when all of them may. What a
  schedule or an event started is the work of the workspace's owner. Our bot merges a pull request for a session, or for who pressed the button, in the same way.
- **On the main branch** a push is a merge here. So all of them also need the right to merge in Nexgile.
- The session holds no access that could push. Its `git push` goes through Nexgile, for each push anew, and the answer of the host is not kept.

A refused push says who may not, at which host, and what to do: link the account, or ask somebody who manages the repository there for the right to push. Nothing was pushed then. The commits stay in
the workspace, and the next `git push` asks again.

A workspace whose program is older than this feature closes and opens like every other one, and its pushes still go out with our bot's access alone. It gets the new program at its next start. So
restart the workspaces that run on the day on which you choose the rights of each person.

Somebody whom an Owner let in by name can read and work, and what the host says of their pushes still counts. Only where the host can say nothing about a person is the Owner's word the answer
for both.

## Programs

- A **service token** belongs to the organisation and to no person. It reads what the connections bring, whatever the rule. Give it only the scopes that it needs. What it starts, it starts for a
  person, and that person's rights count.
- A **personal API token** has the rights of its person.
- A repository that is reached **through a relay**, or that was connected by its address alone, is on a server that can say nothing about a person. Its private repositories stay closed until an
  Owner allows them by name.
- An **import** has no host any more. Its spec project says who sees it.

## Switch it off

The rule back to **The list that we choose** opens every place that was closed, within a minute. The operator's switch `cloud.repository_rights` does the same for everybody at once.

A linked account that nothing else needs is unlinked in the same moment as the rule goes back, and what is kept of it is deleted. With "The person" on commits it
stays, and with "Our bot, the person beside it" their name and address stay. The page says before you choose how many people it is.

## What is kept

For each person and repository: that they may read it or not, and when the host said so. For each person and Git server: when it was asked, and why it did not answer. It is in the export of the
person's data, and it goes when they leave the organisation or unlink the account.
