# dev39: spinnaker/spinnaker

<!-- Made by "bun run oss:harness report dev39" from dev39.json. Do not edit by hand. -->

The product tested with [spinnaker/spinnaker](https://github.com/spinnaker/spinnaker) at `26f6fa2ab56b` (Java, Kotlin, Groovy, TypeScript), which replaces
[Netflix/asgard](https://github.com/Netflix/asgard) (Groovy, GSP). How it is done: [README](../README.md).

38 pages pass, 41 were repaired, 0 are blocked, 96 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 132 of 149 | 10 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 12 of 12 | 46 of 47 | 16 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections (in depth) | 10 of 10 | 38 of 40 | 260 of 313 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 13 of 13 | 51 of 60 | 9 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 14 of 14 | 122 of 140 | 1 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people | 0 of 10 | 31 of 209 | 45 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 19 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 0 of 17 | 31 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases | 1 of 15 | 21 of 110 | 2 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 13 of 13 | 67 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over | 0 of 12 | 2 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 8 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 15 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 46 of 122 |

## Accounts, organisations, roles and sign-in

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/sign-in](../../../../docs/cloud/sign-in.md) | pass | Session list with device and network, one and all others ended, recent sign-in asked for owner change after 5 minutes, deleted account refused with its own words |
| [cloud/signing-in](../../../../docs/cloud/signing-in.md) | fixed (`8486616c1`) | Code by email, own account, company sign-in, signed in again for an action (the page now says the action is still to do), other sessions signed out, linked GitHub account and unlinked, account deleted |
| [cloud/single-sign-on](../../../../docs/cloud/single-sign-on.md) | fixed (#1111, `8de377698`) | Domain, two providers side by side, test, enforcement, break-glass, turning off, all by hand with stand-ins; the specs agent and connected apps were refused under enforcement; the person nobody added is told so |
| [cloud/single-sign-on-entra-id](../../../../docs/cloud/single-sign-on-entra-id.md) | pass | OpenID Connect stand-in with the settings of the guide: wrong issuer, secret and audience, missing email, cancelled, second provider with a new secret |
| [cloud/single-sign-on-google-workspace](../../../../docs/cloud/single-sign-on-google-workspace.md) | fixed (#1111, `640516f7c`) | SAML with a stand-in: set up, certificate change old, both, new, expiry warning, wrong metadata refused in words; a removed person landed on Page not found |
| [cloud/single-sign-on-okta](../../../../docs/cloud/single-sign-on-okta.md) | pass | OpenID Connect stand-in: sign-in by email address goes straight to the provider; the same errors in words |
| [cloud/organisations-and-roles](../../../../docs/cloud/organisations-and-roles.md) | fixed (#1111, `2c052738b`) | Roles, invitations, last owner, transfer, personal space, deletion and restore by hand; a second deletion after a restore ended nothing |
| [cloud/organisation-settings](../../../../docs/cloud/organisation-settings.md) | pass | Name, time zone (Asia/Tokyo), ownership passed on and back, web search, pictures, secrets in files refused, personal data rules, network, secrets, audit log rows of each change |
| [cloud/api-tokens](../../../../docs/cloud/api-tokens.md) | pass | Guest's personal token and a service token: scopes, refusals, not copied question, last used, revoke by the person and the organisation; works at once |
| [cloud/oauth](../../../../docs/cloud/oauth.md) | pass | Claude Code, Cursor and Codex stand-ins: consent, read only, cancel, list, revoke at once, sign in again under the company's own sign-in |
| [cloud/notifications](../../../../docs/cloud/notifications.md) | pass | In the app and by email, per organisation; unsubscribe from the link of an email; deputies told with the reason |
| [cloud/notifications-and-tokens](../../../../docs/cloud/notifications-and-tokens.md) | pass | Read beside the two pages above; the same behaviour |
| [specs/roles](../../../../docs/specs/roles.md) | pass | Each role's pages, the view-only role over the project role, last Owner, sharing; a Viewer sees no action they cannot take |
| [specs/guests](../../../../docs/specs/guests.md) | fixed (#1111, `49ac3ffb2`) | Customer as Approver of one spec, contractor as Editor of the project: invite, wrong values, accept, comment, edit, send back, approve, rules by domain, agent, tokens, MCP; an Approver nobody asks and a connected tool were told wrong things |
| [specs/deputies](../../../../docs/specs/deputies.md) | pass | Set by the person (Tokyo days), by the organisation, ended by the deputy; refused for a too low role naming each project; Mia for Eddie in an approval, its notices, the text changed after it |
| [specs/handover](../../../../docs/specs/handover.md) | fixed (`8486616c1`) | Passed on a person's four things from Members, a view-only person's two from the project, given back; an approval template no longer goes to somebody who may only view (its step could never be done) |

## Connecting code: Git hosts, uploads, templates, specs in a repository

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/connect-a-repository](../../../../docs/cloud/connect-a-repository.md) | fixed (`1d7f619df`) | Spinnaker and a second repository connected, workspace made with it, trusted, stopped, started, switched; the notice of a refreshed list goes away again |
| [cloud/github-app](../../../../docs/cloud/github-app.md) | pass | Installation attached and detached, repositories listed and synced, own account linked, push and pull request webhooks, a person without access told so while the limit was on |
| [cloud/git-hosts](../../../../docs/cloud/git-hosts.md) | pass | GitHub, GitLab, Bitbucket, Azure DevOps and a plain server side by side in one organisation: connect, rotate the token, remove, daily check, sign-ins that end soon in the inbox |
| [cloud/azure-devops](../../../../docs/cloud/azure-devops.md) | pass | Certificate, client secret and personal token; wrong tenant and missing rights named; the daily check told the owner that the certificate no longer fits |
| [cloud/bitbucket](../../../../docs/cloud/bitbucket.md) | fixed (`ba3afd0ab`) | Workspace token with an end date, repositories listed and connected, pushes read; the inbox now names the connection whose sign-in ends and the day |
| [cloud/bitbucket-server](../../../../docs/cloud/bitbucket-server.md) | pass | Project token of a Data Center server, private certificate, refused rights, webhook, removed and connected again |
| [cloud/gitlab](../../../../docs/cloud/gitlab.md) | pass | Read-only and read-write token, private certificate, webhook with its secret, merge request of a spec, read-only token refused for an export |
| [cloud/git-server](../../../../docs/cloud/git-server.md) | pass | Plain server by address and token, repository added and taken out, wrong address and wrong token each with its reason |
| [cloud/git-relay](../../../../docs/cloud/git-relay.md) | pass | Relay started as a container, server written into its file, connected through it, relay stopped and started again while a page was open |
| [cloud/code-upload](../../../../docs/cloud/code-upload.md) | pass | Asgard's source as an archive, a second version compared with the first, left-out folders and binary files listed, indexed and searched |
| [specs/repository](../../../../docs/specs/repository.md) | fixed (`940bb2a04`) | Export as a pull request, a reviewer's change taken back in, a conflict decided per block, a stale preview refused, downloads as zip, Word and PDF; a push to main is now said on the spec's page |
| [specs/repository-templates](../../../../docs/specs/repository-templates.md) | pass | Template of a repository added and edited, name rule for new ones, new repository started and given up, refused names explained |

## Cloud workspaces: chats, terminal, browser, files, AI connections

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/workspaces-and-runners](../../../../docs/cloud/workspaces-and-runners.md) | fixed (#1111, `d99558c24`) | By hand: made, sized, stopped, slept, woken, crashed, filled the disk of and deleted workspaces; one shared with a viewer and an editor; egress rules; builds with Gradle, npm, pip and uv. 115 integration tests, 147 runner test files. Fixed among others: size and settings could not be chosen, projects could not be built, a stopped workspace's gateway stayed. Not checked: Fly.io and Kubernetes hosts |
| [cloud/working-in-a-workspace](../../../../docs/cloud/working-in-a-workspace.md) | fixed (#1111, `f7fe332d1`) | Every chat tool, questions, approvals, modes, threads with worktrees, coordinator, check and second opinion, workflows, board, hooks, permissions, trust, memory, debugger, Office previews, code context, long and archived chats, search, on a phone too. Several people at once. More than 60 repairs. Not checked: background shells of a Claude connection (its key may not be typed) |
| [cloud/browser-and-terminal](../../../../docs/cloud/browser-and-terminal.md) | fixed (#1111, `803729e40`) | Terminal (200,000 lines, paste over 64 KB, emoji, kill, viewer), browser panel (picker, console, network, recording, replay, test accounts, saved secrets, sites, sign-ins, refused addresses), a recorded test and a thread's journey with its video. Fixed: secrets in accounts, repository's browser file in subfolders, refused address, stopped command |
| [cloud/files-in-the-browser](../../../../docs/cloud/files-in-the-browser.md) | fixed (#1111, `787c14d1f`) | Explorer, editor, Quick Open, search and replace, diffs, uploads and downloads, files that are not UTF-8, a crash during an upload, drafts with files after a reload, Office and picture previews. Fixed: characters lost in files that are not UTF-8, unsaved changes dropped, Retry after a crash, Word previews that left parts out |
| [cloud/features-in-the-browser](../../../../docs/cloud/features-in-the-browser.md) | fixed (#1111, `ada811381`) | Compared the table with the web app and used by hand the channels of part 3 that answer in a browser; the others are listed as unreachable with their reason. Fixed: desktop words and buttons in the browser (Finder, default app), the trust line, links to settings pages. Not checked: channels only a Claude connection uses |
| [cloud/scheduled-tasks](../../../../docs/cloud/scheduled-tasks.md) | fixed (#1111, `38ba784c5`) | Clock-change nights (02:30 left out in spring, quarter-hourly paused in autumn, next run in the past), access level of a /schedule task; roles, time zone, wake, run now, history, failure, once, delete by hand |
| [cloud/sources](../../../../docs/cloud/sources.md) | fixed (#1111, `2d9e1d58c`) | Catalog, own stdio server in a repository's .nexgile/mcp.json with approval, public API and API with a key, folder sources, viewer and editor rights, OAuth sign-in in e2e. Found: a workspace's secret did not reach a server that asks for it by name; an open chat kept the old server; the page of a source with a short-lived token renewed it without end. |
| [cloud/ai-connections](../../../../docs/cloud/ai-connections.md) | fixed (`3dd95fa68`) | Wrong key at the real DeepSeek (form and chat), read-only list for a viewer, 4 browser tests. Not checked: Bedrock, Foundry and Vertex keys, the sign-ins (not offered) |
| [cloud/organisation-ai](../../../../docs/cloud/organisation-ai.md) | fixed (`3dd95fa68`) | Shared connection with a dead key, last error, model removed during a chat, allowed models, starting permission, no own connections, delete, as a member. Not checked: 51 connections, two admins at once by hand, Nexgile's own model |
| [cloud/secrets-and-keys](../../../../docs/cloud/secrets-and-keys.md) | fixed (#1111, `0df60c848`) | Added, replaced, let expire and deleted organisation and workspace secrets by hand; a workspace's own value won; editors and viewers were kept out. A command that printed a secret put its value into the chat and to the AI provider: masked now. |

## What Nexgile knows of the code: index, graph, history, search, owners, findings

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/code-index](../../../../docs/cloud/code-index.md) | fixed (`a07e7d0ae`) | Under Specs agent the index of both agents: Spinnaker 15,538 files ready, 267 left out with their reasons, Asgard 721; Rebuild index took 10 seconds. The Spring registration files, spring.factories, META-INF/services and .graphqls schemas were left out, so nobody could be told what starts a Java class that no code names; now they are read, and the agent answers it with the file. |
| [cloud/code-graph](../../../../docs/cloud/code-graph.md) | pass | Asked the agent who calls ExecutionRepository.store in orca: 9 of 9 production callers right, with two that my own search had missed (DualExecutionRepository and the migration agents), tests left out as asked. Graph of 15,493 files built in 8 minutes in the 8 GB workspace, an update after a push in under 2 minutes, uses on a page for a Viewer |
| [cloud/code-history](../../../../docs/cloud/code-history.md) | fixed (`e3b78587b`) | Asked the agent since when and why a default stands in Orca; the history ended at the merge that joined the repository of Orca into the monorepo; repaired, the agent now names the commit of 2020 with its reason; five files checked against git blame |
| [specs/search](../../../../docs/specs/search.md) | fixed (`e674055d7`) | 26 queries as owner, viewer, another organisation (404) and guests, box and page, desktop and phone; a guest with a role on a project was sent away from the page of all results: repaired |
| [specs/code-uses](../../../../docs/specs/code-uses.md) | fixed (`ce9d222f1`) | ExecutionLauncher 110 uses and RunTaskHandler.handle 3 sure and 40 possible, checked by hand. Tables were unknown: Spinnaker makes them with Liquibase and asks with jOOQ. Now 106 tables, 468 links, 32 of 32 samples right; correlation_ids has 4 changes and 2 reads, delivery_config 2 and 34, columns found by name. Viewer reads, ambiguous names ask which one |
| [specs/code-owners](../../../../docs/specs/code-owners.md) | pass | CODEOWNERS of Spinnaker's fork read (8 patterns, 3 bad lines counted), two teams given to a person, taken off again; a viewer sees them without fields |
| [specs/unused-code](../../../../docs/specs/unused-code.md) | fixed (`96501bd8c`) | Look, import of an access log and of a list of a scheduler, wrong day refused, short period warned, put back, leave out again, remove a list; viewer reads, guest has no page. The log of one service condemned the routes of all others (236 to 66 claims) and a list of scripts was never understood: both repaired. Of 40 random claims checked in the code 30 are right; 9 wrong ones are anonymous classes of Groovy and one a DGS scalar: repaired in CodeGraph PR 16. |
| [specs/new-code](../../../../docs/specs/new-code.md) | fixed (`3d6cc8b52`) | New folder listed after a push, left out with a reason, put back, linked to a document, written up by the agent (accurate) and gone from the list; build scripts are no longer called new code, a link keeps a space around it |
| [specs/api-callers](../../../../docs/specs/api-callers.md) | fixed (`487db62a9`) | Contract of Gate's freeze routes against real Spinnaker: 112 calls found, two logs, callers by hand (duplicate, change, remove), plan written, refused, removed, demanded by the approval; a route never searched for says so |
| [specs/export-api-logs](../../../../docs/specs/export-api-logs.md) | pass | Two gateway logs from the guide's queries imported, one replaced and one removed; the days they cover together |
| [specs/security-findings](../../../../docs/specs/security-findings.md) | fixed (`ccb4b2ea9`) | The agent read a new Kotlin controller with a SQL query built from a parameter and a file name from the path, told only the security contact, and said nothing of it in the answer (twice). Contact, Owner, guest and the colleague who asked: only the contact has the page, 404 for the rest. Work item refuses the weakness in its title; fixed one reopened, dismissed one stays. Repaired: a contact who may only read could do nothing and nobody was told; warning boxes had no colour. |
| [specs/removed-files](../../../../docs/specs/removed-files.md) | pass | Roster file quoted as a source of a design, repeated by the agent, a work item and a second file; deleted for legal reasons by the owner: dialog counted 1 version and 1 quote, the source says The passage was removed, the agent no longer knows the file, Removed files lists exactly the three places, 403 for editor and viewer |
| [specs/second-look](../../../../docs/specs/second-look.md) | pass | Second look at the 36 rules of Automated ASG deployment for 0.15 USD: 31 found again, 22 only there, and the wrong number that I had planted (three days for two) was named as another number; its words taken over became a suggestion with their lines, which I accepted, and the page says so; one rule taken over; Ask which is right made an open point; the Viewer sees it all without buttons. |

## Writing specs together: documents, designs, contracts, templates, versions, files

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/getting-started](../../../../docs/specs/getting-started.md) | pass | CAL and CHCOPY (Olivia, Eddie): the Get started chat, the checklist, the home, name and key with their refusals, archive and restore of a project, a spec created, renamed, deleted and restored |
| [specs/editing](../../../../docs/specs/editing.md) | pass | CHCOPY and CAL (Olivia, Adam, Eddie): Markdown as typed, two people at once with cursors, undo of the own words only, offline words merged, tables with the menu and alignment, task lists, highlight, modes by keys, numbers of criteria kept, mentions, pasted Markdown, code, web text and 300 KB, 11 of the page's parts; not looked at: the kill switch, sign-out while typing, a newer version of the app |
| [specs/attachments](../../../../docs/specs/attachments.md) | fixed (`d56492b07`) | CAL exceptions-to-a-freeze and CAL-9 (Eddie, Mia, Victor): pictures, a prototype, a video, files on a work item and on comments, with the refusals by name. A CSV file of Excel with umlauts was refused, and a click on a picture of a comment downloaded it: both repaired |
| [specs/comments](../../../../docs/specs/comments.md) | pass | CAL exceptions-to-a-freeze (Eddie, Mia, Victor): threads, a reply edited and deleted, a mention with its notification, resolved and reopened, files on replies (five at most; credential, SVG, empty and wrong types refused by name), a thread whose text went away and came back with a restore. A click on a picture saved the file and left an empty tab: repaired |
| [specs/suggestions](../../../../docs/specs/suggestions.md) | pass | CAL and DEPOLD (Eddie, Mia, Victor): the agent's and a commenter's suggestions, accepted, rejected with a note, outdated by a restore, filters by author and source shown; a commenter can take the own one back and decide none |
| [specs/versions](../../../../docs/specs/versions.md) | fixed (`2db806bb9`) | CAL (Eddie, Olivia): a version named, compared, restored, downloaded, the spec back to a point in time and forward again with its comments and pictures, the project's history. A compare marked whole paragraphs: repaired |
| [specs/templates](../../../../docs/specs/templates.md) | fixed (`73c67a7a8`) | CAL and CHCOPY (Olivia): own templates of the project and the organisation, taken back, used in a new spec. The prefix of an own template in German and French: repaired |
| [specs/terms](../../../../docs/specs/terms.md) | pass | CAL and the organisation (Olivia): terms added, changed, deleted, own word among the words not to use refused, a word twice refused, terms from documents, hints in documents, project before organisation |
| [specs/word-and-pdf](../../../../docs/specs/word-and-pdf.md) | pass | CAL freezes-and-windows (Olivia): Word and PDF exported, comments read back from a Word file |
| [specs/checks](../../../../docs/specs/checks.md) | fixed (`263dc0e09`) | CAL (Eddie): the Checks tab of requirements, design, tasks and contract. Three wrong warnings repaired and looked at again |
| [specs/product-documents](../../../../docs/specs/product-documents.md) | fixed (`8e20b8c53`) | CAL (Eddie, Olivia): new, taken and invalid names, front matter, inclusion and file patterns. The file name did not follow the title: repaired |
| [specs/design-documents](../../../../docs/specs/design-documents.md) | fixed (`30befe483`) | CAL and CHCOPY (Eddie, Olivia): the scopes, cards of components, models and integrations with their mistakes, own categories, decisions, export paths. Two documents could write one file: repaired |
| [specs/api-contracts](../../../../docs/specs/api-contracts.md) | fixed (`744dc0ff4`) | CAL (Eddie, Olivia): from a file and a text, broken and old files, replaced, renamed, deleted, approved with the design. A route for a requirement that does not exist: now a warning |
| [specs/standards](../../../../docs/specs/standards.md) | fixed (`0dfb27f0e`) | Northwind standards on CAL (Olivia, Eddie): rules from a note, a check, an exception asked and given. An exception went to another rule when the list was numbered again: repaired |

## From spec to merged code: work items, trackers, cloud runs, pull requests, releases

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/impact](../../../../docs/specs/impact.md) | fixed (`b17e59b7a`) | Impact of a spec on Asgard: 6 files, 39 rules, neighbours, looked at, look again after a change. Repaired: a rule's lines in a class named the class's first member, and rules with an unknown test were called untested |

## Reading existing code: reverse engineering, features, rules and their evidence

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/reverse-engineering](../../../../docs/specs/reverse-engineering.md) | pass | Asgard's deployment code read by the agent: 5 features with rules, each with its lines, accepted by hand; the report note, the product documents, open points; a second run asks for the scope |
| [specs/recovery-runs](../../../../docs/specs/recovery-runs.md) | pass | The agent read 85 files in three areas of Asgard by itself in 16 minutes for 0.53 USD, area by area with its costs, questions and what was left out; 34 documents proposed and created; the Viewer sees the run and not the chats. Compared with the code by hand: the 36 deployment rules and part of the push rules; right, one lacked a condition. |
| [specs/features](../../../../docs/specs/features.md) | pass | 17 feature documents of Asgard in a tree, two levels, with their rules, places in the code and the panel Rules; suggestions accepted one by one and all at once. |
| [specs/rule-evidence](../../../../docs/specs/rule-evidence.md) | pass | Each rule leads to its lines at the commit read; a rule whose number I changed showed No evidence, and after the correction 2 places named for the earlier wording; Confirm in a name with its date; Why? found the comment of 2013 with its commit and lines, checked in the history. |
| [specs/rule-checks](../../../../docs/specs/rule-checks.md) | pass | Five rules of Asgard sent to two people, both needed: Mia answered on a computer (right, with the code shown, two corrections), Eddie on a phone (right, not my area handed to Olivia, does not know, not right and the software is wrong too); a Viewer cannot be named and the page says why; the correction became a suggestion and counted once accepted; the contradiction became an open point, decided as Fix the code with a bug; progress by person and feature fits every answer. |
| [specs/feature-rechecks](../../../../docs/specs/feature-rechecks.md) | fixed (`826ad525d`) | On the features of the old deployment tool: marked a feature as current, changed and moved files, saw what changed, kept, took back and rechecked the evidence. Found and repaired: a file that came back exactly as it was read still showed its rules' evidence as lost. |
| [specs/hold-behavior](../../../../docs/specs/hold-behavior.md) | fixed (`8db73e8d8`) | Asgard: 5 of 37 rules held, one by hand: 3 work items, a draft test case, two tasks of the plan that wait, Start anyway, viewer; a pull request with an empty test, one with a call that does not exist, one that changes the product, then the change itself. Repaired: a warning on the tasks the product writes itself |
| [specs/oddities](../../../../docs/specs/oddities.md) | fixed (`a91e84637`) | One added by hand (a wrong file refused and named), kept on purpose until a day with a test planned that names 998, 999 and 1000; six proposed by the agent, checked against the code: four right, one with a wrong number, one wrong about the way Groovy divides; the skill now asks for one case worked out by hand. |
| [specs/feature-flags](../../../../docs/specs/feature-flags.md) | fixed (`a142ab79a`) | 13 flag names imported three times with the changes shown; where the code reads them; the list of flags without a known state had nine names that are none, from tests; after another import the page says that it looks again. |
| [specs/config-tables](../../../../docs/specs/config-tables.md) | fixed (`251ff2f47`) | Two tables of made-up settings, new versions, refused files, a rule that rests on a row, the agent's suggestion after a row changed |
| [specs/measurements](../../../../docs/specs/measurements.md) | pass | Two months of made-up values and 11 refused files; delete, import with an API token, a token that may only read, the same file twice, measured again and beyond the limit, Still right; the agent asked for each margin and suggested two targets with the right numbers |
| [specs/quality-targets](../../../../docs/specs/quality-targets.md) | pass | The catalogue's questions by hand with units, limits and what is already set; targets out of measured values; the agent's cards |
| [specs/open-points](../../../../docs/specs/open-points.md) | pass | A rule that looks wrong with a dated decision behind it, given to Mia; the contradiction of two people as a point with the rule, its lines and the other words, decided as Fix the code, which filed a bug with the rule, the reason and the day; filters and counts right; the point that the second look asked. |

## Not reachable on a local stack

| Route or channel | Why |
| --- | --- |
| `LLM_Connection:setWorkspaceDefault` | The client has a method for it, but no page of the web app calls it. |
| `ai.hostedModel.put` | Nexgile's own model is not configured on a local stack: called as the owner it answers 404 'not offered to this organisation', as editor and viewer 403, as another organisation's owner 404. |
| `browser-empty-state:launch` | It places or shows the desktop app's own browser window; the web app draws the runner's live picture and has no such window. |
| `browser-pane:click` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:dock` | It places or shows the desktop app's own browser window; the web app draws the runner's live picture and has no such window. |
| `browser-pane:fill` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:focus` | It places or shows the desktop app's own browser window; the web app draws the runner's live picture and has no such window. |
| `browser-pane:screenshot` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:scroll` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:select` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:snapshot` | No client calls it: the agent's own browser tool works on the runner without this channel, and the web app has no method for it. |
| `browser-pane:undock` | It places or shows the desktop app's own browser window; the web app draws the runner's live picture and has no such window. |
| `chatgpt:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:completeOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:completeOAuthFromUrl` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:getAuthStatus` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `chatgpt:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `copilot:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `copilot:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `copilot:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace: the page does not show it. |
| `drafts:delete` | The client has a method for it, but no page of the web app calls it. |
| `drafts:get` | The client has a method for it, but no page of the web app calls it. |
| `file:exists` | The client has a method for it, but no page of the web app calls it. |
| `file:readAttachment` | The client has a method for it, but no page of the web app calls it. |
| `file:readUserAttachment` | A browser gives no path of a picked file: the draft keeps the file's bytes, so nothing asks for its path again (tried with a picture and a Word file over a reload). |
| `git:createWorktree` | No screen calls it: threads make their worktrees on the runner themselves. |
| `git:listRepos` | No screen calls it: the repositories of a workspace come from the workspace's own record. |
| `oauth:complete` | The app has no method for it: it is for other clients of the runner. |
| `pi:getApiKeyProviders` | The client has a method for it, but no page of the web app calls it. |
| `projects:deleteAsset` | The client has a method for it, but no page of the web app calls it. |
| `projects:listAssets` | The client has a method for it, but no page of the web app calls it. |
| `projects:uploadAsset` | The client has a method for it, but no page of the web app calls it. |
| `repositories.branches.list` | No screen calls it: every branch field of the web app is typed, and the source control pane reads the branches from the checkout. It is in the REST API for tokens. |
| `resources:export` | Send to workspace needs a second workspace in the same window; the web app opens one workspace, so its menu does not offer it. |
| `resources:import` | Send to workspace needs a second workspace in the same window; the web app opens one workspace, so its menu does not offer it. |
| `server:getActiveSessions` | The app has no method for it: it is for other clients of the runner. |
| `server:getHealth` | The app has no method for it: it is for other clients of the runner. |
| `server:getStatus` | The app has no method for it: it is for other clients of the runner. |
| `server:getWorkspaces` | The app has no method for it: it is for other clients of the runner. |
| `session:getModel` | The client has a method for it, but no page of the web app calls it. |
| `sessions:export` | The client has a method for it, but no page of the web app calls it. |
| `sessions:getBackgroundTaskOutput` | Only a chat with a Claude connection has background commands and tasks with a chip; with DeepSeek they run in the terminal panel, and a Claude key may not be typed here. |
| `sessions:getMetadata` | Only the desktop's companion window (Crafty) calls it. |
| `sessions:getNotes` | The client has a method for it, but no page of the web app calls it. |
| `sessions:import` | The client has a method for it, but no page of the web app calls it. |
| `sessions:killShell` | The app has no method for it: it is for other clients of the runner. |
| `sessions:setNotes` | The client has a method for it, but no page of the web app calls it. |
| `sessions:stopBackgroundTask` | Only a chat with a Claude connection has background commands and tasks with a chip; with DeepSeek they run in the terminal panel, and a Claude key may not be typed here. |
| `shell:openFile` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `shell:openUrl` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `shell:showInFolder` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `system:versions` | The client has a method for it, but no page of the web app calls it. |
| `tasks:list` | The client has a method for it, but no page of the web app calls it. |
| `tasks:validate` | The client has a method for it, but no page of the web app calls it. |
| `window:getMode` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `window:getWorkspace` | The browser answers it itself (a download, a new tab, the path shown), so the call never leaves the page. |
| `workspaces.rpc` | The WebSocket of an open workspace: it carried every chat, terminal and file of this test, but a socket upgrade is not written as a request line, so the count stays 0. |
