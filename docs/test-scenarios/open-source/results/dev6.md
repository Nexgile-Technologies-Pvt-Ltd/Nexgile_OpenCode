# dev6: FudanSELab/train-ticket

<!-- Made by "bun run oss:harness report dev6" from dev6.json. Do not edit by hand. -->

The product tested with [FudanSELab/train-ticket](https://github.com/FudanSELab/train-ticket) at `313886e99bef` (Java (over 40 services), JavaScript, Python, Go), which replaces
[cicsdev/cics-genapp](https://github.com/cicsdev/cics-genapp) (COBOL for CICS, JCL). How it is done: [README](../README.md).

10 pages pass, 6 were repaired, 0 are blocked, 158 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 129 of 149 | 0 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 0 of 12 | 15 of 47 | 0 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 0 of 9 | 11 of 40 | 0 of 317 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 0 of 13 | 2 of 60 | 0 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 34 of 139 | 0 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people | 0 of 10 | 8 of 124 | 0 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 19 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 21 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases (in depth) | 0 of 15 | 8 of 110 | 0 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 0 of 13 | 4 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over | 0 of 12 | 1 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 4 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 5 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 0 of 122 |

## Accounts, organisations, roles and sign-in

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/sign-in](../../../../docs/cloud/sign-in.md) | fixed (#1126, `c4ea9edac`) | Signed out, /o/meridian-rail/specs led to the sign-in page and back; Priya, Vera, Leon and a new person signed in by code; wrong codes, dead codes, a deleted account and the way back after 5 and 15 minutes were tried. The page now says why somebody with an invitation is there. |
| [cloud/signing-in](../../../../docs/cloud/signing-in.md) | fixed (#1126, `c4ea9edac`) | Sign-up by email with bad addresses, the legal page, Welcome with a name, a personal space for Leon, invitations of 12 people (signed out, other address, used, revoked, resent, nonsense), sessions signed out from another browser, account copy and deletion of Leon, refused for Priya as the only owner of Meridian Rail. |
| [cloud/single-sign-on](../../../../docs/cloud/single-sign-on.md) | fixed (#1130, `6503e91b`) | Meridian Rail verified meridian-rail.test; bad domains, gmail.com, punycode refused; OpenID Connect and SAML tested with a wrong secret, wrong key, wrong audience, expired and no email; first sign-in added people, enforcement, full plan, session length, owner back in by code on a phone. |
| [cloud/single-sign-on-entra-id](../../../../docs/cloud/single-sign-on-entra-id.md) | pass | The Entra steps were followed with the fake provider with an issuer per tenant; the domain meridian-rail.test verified first, provider switched while three people were signed in, who had to sign in again; no real Entra tenant was used. |
| [cloud/single-sign-on-google-workspace](../../../../docs/cloud/single-sign-on-google-workspace.md) | pass | The Google steps were followed with the fake provider; gmail.com was refused as a domain, the domain of the company accepted, sign-in with a personal address stayed a code by email; no real Google Workspace was used. |
| [cloud/single-sign-on-okta](../../../../docs/cloud/single-sign-on-okta.md) | pass | The Okta steps were followed with the fake provider as Okta: issuer, client ID and secret, a wrong secret named, a good test, turned on, Chen and Mara came in and got the Editor role; no real Okta tenant was used. |
| [cloud/organisations-and-roles](../../../../docs/cloud/organisations-and-roles.md) | pass | Priya, Rolf, 8 editors and Vera in Meridian Rail: role changes, last owner cannot leave or be demoted, ownership passed to Rolf and back, Rail Lab made, renamed, deleted and restored with the link in the email, Vera refused the restore; a person of acme-dev gets 404. |
| [cloud/organisation-settings](../../../../docs/cloud/organisation-settings.md) | fixed (`c4ea9edac`) | All 19 settings pages of Meridian Rail as owner, editor and viewer, phone and dark: name with 10,000 characters and script, address taken or reserved, time zone, allowed hosts with 10 bad lines, guest rules off and by mail domain, export of 923 kB opened, switches kept after a reload. |
| [cloud/api-tokens](../../../../docs/cloud/api-tokens.md) | pass | Personal token of Priya and a service token of Meridian Rail: no name, 81 characters, no scope, past date; 200 with the scope, 403 without, 401 for /me, 404 for another organisation, 401 at once after Revoke; Vera sees scopes she cannot give greyed with the reason. |
| [cloud/oauth](../../../../docs/cloud/oauth.md) | pass | An MCP client registered by itself, bad redirect addresses refused, consent with Allow, Allow read only and Cancel, wrong verifier and a code used twice 400, refresh, whoami over /mcp, Connected apps with Revoke, then 401 at the next call. |
| [cloud/notifications](../../../../docs/cloud/notifications.md) | pass | Bell and inbox of Priya and Rolf in two tabs: read and archived in one, gone in the other; switches for all and for Meridian Rail alone, reset, mandatory emails locked, without network the switch goes back; 9 kinds of email read in Mailpit. |
| [cloud/notifications-and-tokens](../../../../docs/cloud/notifications-and-tokens.md) | pass | Unsubscribe signed out from the email of a deputy: asked, cancelled, a tampered link refused, done once and for all emails; notification settings and token pages of Priya at 390 px and in dark without sideways scrolling. |
| [specs/roles](../../../../docs/specs/roles.md) | pass | Project RAIL with all 5 roles: Vera, Sam, Emil, Ana and Priya each tried to read, add a work item, a spec, an assumption, change the project and list members; 30 answers agree with the table of the guide. |
| [specs/guests](../../../../docs/specs/guests.md) | fixed (`c4ea9edac`) | Katja approved two documents of Group bookings as a guest and Hugo wrote as a guest Editor of RAIL; guests off, a mail domain not allowed, last day past or too late, member's address; every other address of the organisation answers as not there. Six faults repaired. |
| [specs/deputies](../../../../docs/specs/deputies.md) | fixed (`c4ea9edac`) | Rolf stood in for Priya and approved tasks.md for her, changed to one project and ended by both; Vera set for Emil by an owner; a viewer without the right, end before start, too long, past and the same person twice refused; the activity now names both people. |
| [specs/handover](../../../../docs/specs/handover.md) | pass | Leon left Meridian Rail with 5 things in RAIL: a viewer took one and was refused four with the reason, Emil took the spec, three work items waited on the home page until Fay got them; last day set, removed, Leon's open page closed after 0.3 s. |
