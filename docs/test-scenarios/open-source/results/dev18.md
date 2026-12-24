# dev18: cortexproject/cortex

<!-- Made by "bun run oss:harness report dev18" from dev18.json. Do not edit by hand. -->

The product tested with [cortexproject/cortex](https://github.com/cortexproject/cortex) at `75d4776aaea2` (Go), which replaces
[ganglia/monitor-core](https://github.com/ganglia/monitor-core) (C, Python). How it is done: [README](../README.md).

17 pages pass, 11 were repaired, 0 are blocked, 146 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 149 of 149 | 0 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 12 of 12 | 47 of 47 | 0 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 0 of 9 | 8 of 40 | 0 of 317 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings (in depth) | 0 of 13 | 15 of 60 | 0 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 45 of 139 | 0 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people | 0 of 10 | 10 of 124 | 0 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 25 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 11 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases | 0 of 15 | 10 of 110 | 0 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 0 of 13 | 2 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over | 0 of 12 | 1 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 5 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 11 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 0 of 122 |

## Accounts, organisations, roles and sign-in

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/sign-in](../../../../docs/cloud/sign-in.md) | pass | Sessions of nine people in browsers of their own, code sign-in with a wrong, an old and a used code, several devices listed and one signed out, signed out in one tab and the other tab left for the sign-in page within 3 seconds with the way back, sign-in again for a sensitive step |
| [cloud/signing-in](../../../../docs/cloud/signing-in.md) | fixed (`79bd95243`) | Sign-up by email code and by the development account, name asked, invitation used twice, by the wrong person, late and withdrawn, signing in again came back to the wrong place (repaired on main by a colleague meanwhile); phone in the dark and keyboard |
| [cloud/single-sign-on](../../../../docs/cloud/single-sign-on.md) | fixed (`f54706e64`) | Domain proven, OIDC and SAML with two stand-in providers, test sign-in, activation, first sign-in, enforcement, a personal token under enforcement (now refused with the reason), certificate change, provider deleted, metadata for the provider read, viewer 403; the result of a test was repeated after every reload |
| [cloud/single-sign-on-entra-id](../../../../docs/cloud/single-sign-on-entra-id.md) | pass | Every step of the guide on our screens with a stand-in that answers as Entra ID does; a real tenant belongs in #1104 |
| [cloud/single-sign-on-google-workspace](../../../../docs/cloud/single-sign-on-google-workspace.md) | pass | Every step of the guide on our screens with a SAML stand-in (certificate, ACS address, entity id, NameID email); a real Workspace belongs in #1104 |
| [cloud/single-sign-on-okta](../../../../docs/cloud/single-sign-on-okta.md) | pass | The company's own way in: every step of the guide with a stand-in for Okta, first sign-in as Igor, name taken over from the provider; a real Okta belongs in #1104 |
| [cloud/organisations-and-roles](../../../../docs/cloud/organisations-and-roles.md) | fixed (`8b751500d`) | Nine members with four roles, role changed, removed, last owner refused to leave, ownership handed on, second organisation, deleted and restored; whoever left kept the roles on projects when invited again (repaired; rows written before the repair are not cleaned by a migration) |
| [cloud/organisation-settings](../../../../docs/cloud/organisation-settings.md) | fixed (`86f1f7d98`) | 19 pages as owner, admin, editor and viewer, at a desk and on a dark phone, each walked with the Tab key; names empty, too long, Arabic, script; after a removal the focus jumped to the top of the page, two activity sentences had lost their words |
| [cloud/api-tokens](../../../../docs/cloud/api-tokens.md) | fixed (`cc73f6352`) | Made with too few and all scopes, used, ended, revoked while in use, of a person who left (401 within a minute), under enforced single sign-on a personal token was offered that nothing would accept |
| [cloud/oauth](../../../../docs/cloud/oauth.md) | pass | A program registered, the consent page walked with the keyboard, cancelled (access_denied), allowed read only, a tool that writes answers 403 with the scope it needs, code used twice revokes the grant, refresh rotated, the old refresh token again within and after 10 seconds, revoked; its token works for /mcp alone |
| [cloud/notifications](../../../../docs/cloud/notifications.md) | pass | Kinds sent and read in the inbox and by email, preferences per person, digest, unsubscribe link, guests and deputies; three findings were repaired on main by colleagues at the same time (who and how many, unsubscribe from all) |
| [cloud/notifications-and-tokens](../../../../docs/cloud/notifications-and-tokens.md) | pass | The person's own page: read, unread, 30 unread lines, tokens made and revoked, commands of the guide typed as they stand (one failed and is repaired on main by a colleague) |
| [specs/roles](../../../../docs/specs/roles.md) | pass | The guide's table of 22 actions compared with what the API allows five people, 110 answers, no difference; nine kinds of action done as six kinds of person, a guest gets 404; Stella made owner, commenter, removed while the project was open |
| [specs/guests](../../../../docs/specs/guests.md) | fixed (`f51b27c9a`) | One document, a whole spec, a project; steps with a guest, sent back, signed, questions answered, change request decided, last day, review after three months, paused and given back, one guest, several and a mail domain ended, a member's last day; six defects repaired (among them: guests saw the names of other companies' guests) |
| [specs/deputies](../../../../docs/specs/deputies.md) | fixed (`33a077d1a`) | Wrong days, too long, a role too low, the same twice, ended by the deputy, set for somebody else by an admin; an approval signed for Paula: the signing dialog did not say for whom |
| [specs/handover](../../../../docs/specs/handover.md) | fixed (`69efbe634`) | A project's things passed on by kind and all at once, to a viewer (refused), to nobody, taken from the home page; a connection asked for, declined, asked again and accepted; the person removed, left by date and deleted; whose the last thing was got lost |

## Connecting code: Git hosts, uploads, templates, specs in a repository

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/connect-a-repository](../../../../docs/cloud/connect-a-repository.md) | pass | Six kinds of host connected from the page as owner and administrator; a viewer and an editor read it without buttons, a guest gets 404, signed out 401; nothing connected yet, 17 repositories, a repository taken away on the host and given back; on a dark phone and with the keyboard alone (52 stops) |
| [cloud/github-app](../../../../docs/cloud/github-app.md) | pass | Installed for chosen repositories; request to the owners, given up, a used link, an unknown state, a made-up code, an installation of another company (refused, only the account's name is said); suspended and given free again: list, export and import say it and what to do; events without or with a wrong signature 401; removed by its typed name (almost the name and capitals are refused) |
| [cloud/git-hosts](../../../../docs/cloud/git-hosts.md) | pass | GitHub, GitLab, Bitbucket Cloud and server, Azure DevOps and an own server side by side, wrong address, token without rights, ended token, host that does not answer; the limit to each person's own GitHub repositories turned on and off, one's account linked, the same account linked twice (refused), given up on GitHub |
| [cloud/azure-devops](../../../../docs/cloud/azure-devops.md) | pass | Certificate, client secret and personal token with the stand-in, wrong tenant, key that does not fit, secret ended; service hooks: password made, made again (the old one 401 at once), the same event twice taken once, broken bodies 400, the form's Test 202; a real organisation belongs in #1104 |
| [cloud/bitbucket](../../../../docs/cloud/bitbucket.md) | pass | Cloud workspace with a token, wrong and too small scopes, webhook right and wrong; read only repository says so; a real workspace belongs in #1104 |
| [cloud/bitbucket-server](../../../../docs/cloud/bitbucket-server.md) | pass | Server with an HTTP token, wrong address, certificate not known, project without right; code opened read only and disconnected from the project again |
| [cloud/gitlab](../../../../docs/cloud/gitlab.md) | pass | The old system on GitLab with a group token, wrong token, own certificate, webhook secret right and wrong; refresh; the same host a second time through the relay |
| [cloud/git-server](../../../../docs/cloud/git-server.md) | pass | A bare server over https with name and password, wrong password, address without .git, one that is no repository, private address refused |
| [cloud/git-relay](../../../../docs/cloud/git-relay.md) | pass | Paired with a malformed, a wrong, the right and a used code; key file readable by its owner only; a repository that is not there is named; stopped for minutes: the card says since when and what waits, and it catches up; webhook on the relay with right and wrong secret; clear text while the relay is switched off for the company |
| [cloud/code-upload](../../../../docs/cloud/code-upload.md) | fixed (`375d2eb22`) | ganglia as an archive, its fixes as second version (67 changed files, the same as diff finds); 13 broken or dangerous archives each refused with its reason; names with accents, CON, upper and lower case; a password in the code shown as [REDACTED]; the reason of a refused archive vanished when somebody else uploaded, links were not counted |
| [specs/repository](../../../../docs/specs/repository.md) | fixed (`50a28213d`) | Export as pull request, merged, status in sync, SHA-256 of the signed text the same as the file's; import of new, changed, merged and conflicting files, nine kinds of refused files, a colleague writing at the same moment; folders not counted compared with find (vendor 9,359 files); editor exports only, viewer downloads only, guest 404; an import was refused for ever once a document had changed since its preview |
| [specs/repository-templates](../../../../docs/specs/repository-templates.md) | fixed (`7a395316d`) | A repository made from a template by a project administrator, rule for names with each fault, without access of the App, given up, unprotected branch said; the first pull request held every spec instead of the project's documents, a template's address on another host was taken as one of the chosen account |
