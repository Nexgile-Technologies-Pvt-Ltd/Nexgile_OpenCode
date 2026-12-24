# dev12: macrozheng/mall-swarm

<!-- Made by "bun run oss:harness report dev12" from dev12.json. Do not edit by hand. -->

The product tested with [macrozheng/mall-swarm](https://github.com/macrozheng/mall-swarm) at `04c442fe3183` (Java, with Chinese comments and documents), which replaces
[macrozheng/mall](https://github.com/macrozheng/mall) (Java). How it is done: [README](../README.md).

22 pages pass, 6 were repaired, 0 are blocked, 146 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 137 of 149 | 0 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 12 of 12 | 45 of 47 | 0 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 0 of 9 | 17 of 40 | 0 of 317 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 0 of 13 | 12 of 60 | 0 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 56 of 139 | 0 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people | 0 of 10 | 22 of 124 | 0 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 17 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 12 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases | 0 of 15 | 15 of 110 | 0 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 0 of 13 | 3 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over (in depth) | 0 of 12 | 1 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 5 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 7 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 0 of 122 |

## Accounts, organisations, roles and sign-in

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/sign-in](../../../../docs/cloud/sign-in.md) | pass | Development sign-in as owner and members in Chromium: the list of people, another account, sign out in one tab and in all, going back after sign-in, two people in two profiles at once, on a phone and in the dark theme |
| [cloud/signing-in](../../../../docs/cloud/signing-in.md) | fixed (`dfd02bcb1`) | Sign-up and sign-in by email code for ten people, a wrong and an old code, resend, the link in the email, the legal documents first, an account made another way, sign in again before deleting an account: the page offered the account server, which refuses such an address, and an empty field |
| [cloud/single-sign-on](../../../../docs/cloud/single-sign-on.md) | pass | Domain added, verified by DNS record, removed; OpenID Connect and SAML providers added, tested and turned on; metadata that is none, of another provider and with the next certificate; enforcement, an owner past it, a person made at first sign-in, the audit entries |
| [cloud/single-sign-on-entra-id](../../../../docs/cloud/single-sign-on-entra-id.md) | pass | Each step of the guide compared with the settings page and its messages, with a made-up OpenID Connect provider in the place of Entra ID; no real tenant was used, that is in the list of outside accounts |
| [cloud/single-sign-on-google-workspace](../../../../docs/cloud/single-sign-on-google-workspace.md) | pass | Each step of the guide compared with the settings page and its messages, with a made-up SAML provider in the place of Google Workspace; no real account was used, that is in the list of outside accounts |
| [cloud/single-sign-on-okta](../../../../docs/cloud/single-sign-on-okta.md) | pass | Each step of the guide compared with the settings page, first of the three guides; a made-up provider in the place of Okta, by OpenID Connect and by SAML, also with its next certificate; no real Okta was used |
| [cloud/organisations-and-roles](../../../../docs/cloud/organisations-and-roles.md) | pass | Jade Market with an owner, admins, editors, viewers and guests: invited, sent again, withdrawn, roles changed, the last owner kept, leaving, a member's last day, and every page of the settings as each role; what a viewer may not do is refused by the API too |
| [cloud/organisation-settings](../../../../docs/cloud/organisation-settings.md) | pass | Every page of the settings as owner, admin, editor and viewer: name in Chinese, address, time zone, sizes, data export with its file, personal space, usage, audit log and activity, on a phone too |
| [cloud/api-tokens](../../../../docs/cloud/api-tokens.md) | fixed (`dfd02bcb1`) | Personal and service tokens with each scope, shown once, copied, revoked while in use, of a viewer and of a guest, who reaches one project only; the page did not say what a guest's token reaches |
| [cloud/oauth](../../../../docs/cloud/oauth.md) | pass | An app registered and signed in with consent, consent refused, a wrong redirect address, a code used twice, a wrong verifier, a token refreshed and one revoked, the two metadata addresses, Connected apps and what a removed app may still do |
| [cloud/notifications](../../../../docs/cloud/notifications.md) | pass | The emails of all steps read in the local mailbox: invitation, code, approval, guest, deputy, handover, subprocessor list; unsubscribing from one kind and from all, with a changed link too, in Chinese names |
| [cloud/notifications-and-tokens](../../../../docs/cloud/notifications-and-tokens.md) | fixed (`792b828b8`) | Bell and inbox with every kind of notice so far, read, archived, filtered by organisation; preferences for each organisation and back to one's own default; the notice that somebody does not take a connection did not say which one |
| [specs/roles](../../../../docs/specs/roles.md) | pass | Owner, Admin, Editor, Commenter and Viewer of a project and members without a role: the pages, buttons and API answers of each, a role lowered while a document was open, view-only people of the organisation as project editors |
| [specs/guests](../../../../docs/specs/guests.md) | fixed (`dfd02bcb1`) | A client as Approver and a freelancer as Editor of one project: invitation, another address, code on a phone, approval with name and domain, taken back, second approval, resend and withdraw, allowed domains, review of guests, access ended; the activity said Someone, and a document opened while approved spoke of a changed role |
| [specs/deputies](../../../../docs/specs/deputies.md) | pass | A deputy for the holidays: refused for a person whose role is too low, with the projects and roles named; set, its days changed, ended; approving for somebody with both names; set by an admin for another person |
| [specs/handover](../../../../docs/specs/handover.md) | fixed (`792b828b8`) | Somebody removed with three things, their list for each project, passed on to a viewer (refused with the reason), to an editor and to nobody; connections handed over, one yes and two no: the notice of a no did not name the connection, and the reason spoke of the project's role only |

## Connecting code: Git hosts, uploads, templates, specs in a repository

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/connect-a-repository](../../../../docs/cloud/connect-a-repository.md) | pass | Each of the four hosts and an own Git server from the button to the list of repositories, in the order of the page; what each connection can do compared with the table; an admin sees every button, an editor and a viewer none; phone and dark theme |
| [cloud/github-app](../../../../docs/cloud/github-app.md) | pass | App installed on the made-up GitHub, its list refreshed, a repository made outside added, a pull request that named MALL-1 moved the item to In review and Done, checks and review shown, suspended and back again, own account linked, unlinked and refused to a second person |
| [cloud/git-hosts](../../../../docs/cloud/git-hosts.md) | pass | Wrong and right entries for each host with the words of each refusal, a token taken back: card, email and notice, a new one entered, a host that answers 500 and slowly, repositories added and taken out, a connection removed by typing its name |
| [cloud/azure-devops](../../../../docs/cloud/azure-devops.md) | pass | Seven wrong entries named by field, a certificate that connects, the shop's old system listed from there, service hooks with a made password; no real organisation was used |
| [cloud/bitbucket](../../../../docs/cloud/bitbucket.md) | pass | The old shop system connected from the made-up Bitbucket: tokens of a workspace, a wrong and a read-only one, webhook, a renamed repository and another main branch, specs exported to a folder with a Chinese name and merged; no real workspace was used |
| [cloud/bitbucket-server](../../../../docs/cloud/bitbucket-server.md) | pass | Project of the made-up server connected with a read-only token, which the card says for each thing it cannot do, a wrong token and a wrong address refused with words; the old system listed from there |
| [cloud/gitlab](../../../../docs/cloud/gitlab.md) | pass | Own GitLab on this machine: address with http, a short and a wrong token refused, the group connected, branches read, the same repository reached a second time through a relay |
| [cloud/git-server](../../../../docs/cloud/git-server.md) | pass | GitLab's clone address taken as any other server: a repository that is not there, one of another host, one added and taken out again, the connection removed by typing its name |
| [cloud/git-relay](../../../../docs/cloud/git-relay.md) | pass | The program run on this machine: its file with a wrong name, check, a wrong and a used code, paired, GitLab connected through it, repositories and branches read, the program stopped (the host did not answer) and the relay removed |
| [cloud/code-upload](../../../../docs/cloud/code-upload.md) | fixed (`49d2dabea`) | A zip and two tar files of the old system: not an archive, a path outside, a bomb, Chinese names, two versions whose 365 changed files are the ones Git names; no upload for a viewer or an editor. A name in Chinese gave upload/code-2 and nothing said which one that is |
| [specs/repository](../../../../docs/specs/repository.md) | pass | Import with new, changed, unchanged, wrongly named and conflicting files, resolved by side and by hand, ticks of tasks, export to a folder in Chinese and its pull request; that the one conflict was out of sight below fifty unchanged files was repaired by dev6 (de42399b8) while I did the same |
| [specs/repository-templates](../../../../docs/specs/repository-templates.md) | pass | Four rules for names, five entries of a template with a repository that is missing or no template, one started, created on the made-up GitHub, connected with its pull request and first work item, one given up, templates changed and removed |
