# dev18: cortexproject/cortex

<!-- Made by "bun run oss:harness report dev18" from dev18.json. Do not edit by hand. -->

The product tested with [cortexproject/cortex](https://github.com/cortexproject/cortex) at `75d4776aaea2` (Go), which replaces
[ganglia/monitor-core](https://github.com/ganglia/monitor-core) (C, Python). How it is done: [README](../README.md).

8 pages pass, 8 were repaired, 0 are blocked, 158 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 149 of 149 | 0 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 0 of 12 | 10 of 47 | 0 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 0 of 9 | 8 of 40 | 0 of 317 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings (in depth) | 0 of 13 | 2 of 60 | 0 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 38 of 139 | 0 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people | 0 of 10 | 9 of 124 | 0 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 24 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 8 of 178 | 0 of 0 |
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
