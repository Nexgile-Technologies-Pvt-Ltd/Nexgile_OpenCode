# dev24: StackStorm/st2

<!-- Made by "bun run oss:harness report dev24" from dev24.json. Do not edit by hand. -->

The product tested with [StackStorm/st2](https://github.com/StackStorm/st2) at `d7293fed0f21` (Python), which replaces
[IBM/IBM-Z-zOS](https://github.com/IBM/IBM-Z-zOS) (REXX, JCL, assembler, Python). How it is done: [README](../README.md).

18 pages pass, 10 were repaired, 0 are blocked, 146 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 139 of 149 | 4 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 12 of 12 | 46 of 47 | 0 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 0 of 9 | 14 of 40 | 19 of 317 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 0 of 13 | 15 of 60 | 0 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 37 of 139 | 1 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people (in depth) | 0 of 10 | 8 of 124 | 10 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 15 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 11 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases | 0 of 15 | 6 of 110 | 0 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 0 of 13 | 2 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over | 0 of 12 | 1 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 6 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 9 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 10 of 122 |

## Accounts, organisations, roles and sign-in

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/sign-in](../../../../docs/cloud/sign-in.md) | pass | Email codes (wrong, old, sent again), sessions of two browsers, signing out everywhere, asked to sign in again for settings that matter, an account deleted and the sign-in after it refused |
| [cloud/signing-in](../../../../docs/cloud/signing-in.md) | fixed (`6503e91b`) | Sign-up from nothing, from an invitation and from a guest link, second link of the same invitation, sign in again by code while signed in, subprocessor list with confirmation, waitlist, legal page |
| [cloud/single-sign-on](../../../../docs/cloud/single-sign-on.md) | fixed (`d2846f2e`) | OpenID Connect and SAML with providers of my own: seven forged SAML answers refused, wrong secret, provider down, joining, removed person, enforcement, owner's way past it, domain taken by another organisation, domain removed while enforced |
| [cloud/single-sign-on-entra-id](../../../../docs/cloud/single-sign-on-entra-id.md) | pass | Both ways of the guide against the settings page with stand-in providers: every field, address and refusal of the text exists on the screen; a real tenant is in 1104 |
| [cloud/single-sign-on-google-workspace](../../../../docs/cloud/single-sign-on-google-workspace.md) | pass | The steps on our side with a stand-in SAML provider: metadata pasted and as a file, ACS and entity id, missing email attribute, expired answer; a real Workspace is in 1104 |
| [cloud/single-sign-on-okta](../../../../docs/cloud/single-sign-on-okta.md) | pass | The steps on our side with OIDC and SAML stand-ins: redirect address, test sign-in with the attributes received, turn on, turn off signs people out; a real Okta is in 1104 |
| [cloud/organisations-and-roles](../../../../docs/cloud/organisations-and-roles.md) | pass | Every role against the settings and the project, ownership passed on and back, last owner cannot leave, last day of a member ran out (token refused at once), organisation deleted and restored from the email |
| [cloud/organisation-settings](../../../../docs/cloud/organisation-settings.md) | pass | Each page as owner and editor: name, address, time zone, allowed hosts with six bad lines, switches for the agent, personal data rules, export downloaded and read, twelve pages at 390 px; the short address was repaired by dev172 |
| [cloud/api-tokens](../../../../docs/cloud/api-tokens.md) | fixed (`814c549c`) | Personal and service tokens with every scope, what a role may not give, use, revoke, expiry, token of a member whose last day passed answers 401, list read again when it changes |
| [cloud/oauth](../../../../docs/cloud/oauth.md) | pass | Discovery, registration with bad and javascript addresses, consent, read-only consent, wrong verifier, refresh with rotation, a program connected over MCP with 22 tools, revoked under Connected apps |
| [cloud/notifications](../../../../docs/cloud/notifications.md) | fixed (`e48e5c8e`) | Bell, inbox, archive, each kind on and off per organisation, reset, emails, unsubscribe while signed out with a changed link; bell sentences missing from the first strings |
| [cloud/notifications-and-tokens](../../../../docs/cloud/notifications-and-tokens.md) | pass | The page step by step as a member and as an owner: unread count over two organisations, filters, email settings, tokens made and ended |
| [specs/roles](../../../../docs/specs/roles.md) | pass | Owner, admin, editor, commenter, viewer, organisation viewer, stranger and signed out against every button of the project's pages and the calls behind them |
| [specs/guests](../../../../docs/specs/guests.md) | fixed (`6b206f17`) | Guest for one document, a whole spec and a whole project: approve, send back, comment, role changed, last day, extended, ended, confirming, mail domains, resend, withdraw, agent switched off; four repairs |
| [specs/deputies](../../../../docs/specs/deputies.md) | fixed (`b8b04ff5`) | Set by the person and by an owner with the keyboard only, both names on an approval, end before start, same person twice refused, changed, ended; first press on Save was lost |
| [specs/handover](../../../../docs/specs/handover.md) | pass | Passed on work items, reviews, approvals and connections, refused for somebody without the role with the reason, member removed with the list of what stays, connections asked of the new person |

## Connecting code: Git hosts, uploads, templates, specs in a repository

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/connect-a-repository](../../../../docs/cloud/connect-a-repository.md) | pass | Workspace of st2 made on the screen, trusted, stopped, started, deleted; links outside refused; five repositories at most; editor, viewer, owner, phone |
| [cloud/github-app](../../../../docs/cloud/github-app.md) | pass | Second installation, link of another person, used, cancelled, spoofed; suspend, uninstall; a person's GitHub account linked, refused twice, limit of agents switched |
| [cloud/git-hosts](../../../../docs/cloud/git-hosts.md) | fixed (`990698332`) | Six hosts connected side by side, wrong addresses, 2,100 projects, narrower sign-in, quiet project in use, roles, phone |
| [cloud/azure-devops](../../../../docs/cloud/azure-devops.md) | pass | Secret, certificate and token, each with wrong ones first; service hooks with right, wrong, repeated and 30 MB events; export and merge with a reviewer's change |
| [cloud/bitbucket](../../../../docs/cloud/bitbucket.md) | fixed (`93308d3c4`) | Workspace connected, sign-in replaced by one that reads less, repositories gone are counted, workspaces stop, export opens a request |
| [cloud/bitbucket-server](../../../../docs/cloud/bitbucket-server.md) | pass | Project SHOP with a read-only token: list, export refused with the missing permission named, roles, removal |
| [cloud/gitlab](../../../../docs/cloud/gitlab.md) | fixed (`990698332`) | Tokens ending, revoked, narrow; signed webhooks of push and merge requests; more than 2,000 projects; export and merge request |
| [cloud/git-server](../../../../docs/cloud/git-server.md) | pass | Ten kinds of wrong addresses, add, take out, remove by typed name, read by nobody else |
| [cloud/git-relay](../../../../docs/cloud/git-relay.md) | pass | Relay paired once, stopped, back, token refused, repository and push right taken out of its file, export through it |
| [cloud/code-upload](../../../../docs/cloud/code-upload.md) | pass | Thirteen broken or dangerous archives refused with their reason, two versions compared, network cut in the middle, deleted, viewer reads |
| [specs/repository](../../../../docs/specs/repository.md) | fixed (`18ef0d56e`) | Export and import on five hosts, conflicts by region and by hand, merge with a reviewer's change, downloads, folders, code owners |
| [specs/repository-templates](../../../../docs/specs/repository-templates.md) | pass | Six templates right and wrong, five bad name rules, repository started, not granted, given up, connected with its first item |
