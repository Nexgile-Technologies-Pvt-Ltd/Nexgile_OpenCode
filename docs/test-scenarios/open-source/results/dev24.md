# dev24: StackStorm/st2

<!-- Made by "bun run oss:harness report dev24" from dev24.json. Do not edit by hand. -->

The product tested with [StackStorm/st2](https://github.com/StackStorm/st2) at `d7293fed0f21` (Python), which replaces
[IBM/IBM-Z-zOS](https://github.com/IBM/IBM-Z-zOS) (REXX, JCL, assembler, Python). How it is done: [README](../README.md).

106 pages pass, 69 were repaired, 0 are blocked, 0 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 148 of 149 | 10 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 12 of 12 | 47 of 47 | 16 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 9 of 9 | 39 of 40 | 256 of 315 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 13 of 13 | 60 of 60 | 9 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 14 of 14 | 141 of 141 | 10 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people (in depth) | 10 of 10 | 124 of 124 | 139 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 11 of 11 | 96 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 17 of 17 | 178 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases | 15 of 15 | 110 of 110 | 9 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 13 of 13 | 80 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over | 12 of 12 | 110 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 9 of 9 | 86 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 8 of 8 | 72 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 16 of 16 | 0 of 0 | 120 of 122 |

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

## Cloud workspaces: chats, terminal, browser, files, AI connections

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/workspaces-and-runners](../../../../docs/cloud/workspaces-and-runners.md) | fixed (`e57d6c74f`) | Create, start, idle stop, scheduled wake, crash and crash loop, resize, time zone, share, stop and delete with the page open elsewhere, name typed wrong, fourth running workspace refused with the reason, link of a deleted workspace; every role and a person of another organisation |
| [cloud/working-in-a-workspace](../../../../docs/cloud/working-in-a-workspace.md) | pass | As owner, editor, viewer: five chats at once in the small workspace, two people saving one file, allowed hosts narrowed and tried by the agent, Python 3.11 and 3.12, npm, yarn, pnpm and C built, rename, links with route, waking, crash, offline and signed out |
| [cloud/browser-and-terminal](../../../../docs/cloud/browser-and-terminal.md) | fixed (`4ef6feb3b`) | Terminal, several shells, a server of the terminal opened by the agent and by hand, files given to a page, copy link, pick, issues, environment with test account, kept sign-in used and forgotten, as owner, editor and viewer; three defects repaired |
| [cloud/files-in-the-browser](../../../../docs/cloud/files-in-the-browser.md) | fixed (`d57c157ad`) | Tree, editor, preview, search, upload, download, rename, move, delete, conflicts of two people, large, empty, broken and oddly named files, as owner, editor, viewer; a settings file now opens in the editor |
| [cloud/features-in-the-browser](../../../../docs/cloud/features-in-the-browser.md) | pass | Uploads, downloads, terminal, Browser panel, previews, all shortcuts, blocked notifications, creation in the panel and in its own tab, export as page and PDF, frames site away and Retry, settings files, read-only shortcuts and the notes of what is only in the desktop app |
| [cloud/scheduled-tasks](../../../../docs/cloud/scheduled-tasks.md) | fixed (`38ba784c5`) | Form with wrong day, 29 February, past and empty time, double press, Plan and Auto; time zones of browser and workspace; a stopped workspace woke on time; edit, run now, history, one thread continued, GitHub event trigger; coordinator as owner makes a task, as editor is refused; viewer reads only; the switch cloud.tasks.start held runs and was counted missed |
| [cloud/sources](../../../../docs/cloud/sources.md) | fixed (`d81d12ba4`) | Marketplace, catalog and declared servers, sign-in by link (denied, somebody else, twice, blocked window), sign out, tool permissions and a 197k-token answer, API key refused, delete, as owner, editor and viewer; an editor could add a source through the agent, repaired |
| [cloud/ai-connections](../../../../docs/cloud/ai-connections.md) | fixed (`d92d3fa96`) | First connection as owner, editor and viewer, Skip for now, wrong key, no answer, wrong model, 402 429 500, 20 tests then refused, offline while a form is open keeps what was typed, second connection becomes the default, profiles, shared connection for chosen workspaces only |
| [cloud/organisation-ai](../../../../docs/cloud/organisation-ai.md) | fixed (`f9d0f06b4`) | Shared connections with chosen workspaces, last error with where, replace key, delete, allowed models and MCP servers with refusals in the workspace, default permissions, default connection, members' own connections, Nexgile's model on, off, twice in a hurry and beside a default; owner, editor refused, viewer reads |

## What Nexgile knows of the code: index, graph, history, search, owners, findings

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/code-index](../../../../docs/cloud/code-index.md) | fixed (`ee18dd1cf`) | Index of st2 (2,850), the mainframe (497 with .s files as assembler) and a delivery of 57,801 files compared with the files on disk; reasons for what is left out, stopped workspace, viewer without Rebuild, folders to index first with odd names and two people at once, repositories opened when needed, code page set and back |
| [cloud/code-graph](../../../../docs/cloud/code-graph.md) | fixed (`c415d1a58`) | Graph of st2 and of the mainframe: time, size, memory, questions answered from it, unused code and callers compared with the code, after a push, while a repository is missing |
| [cloud/code-history](../../../../docs/cloud/code-history.md) | pass | Three questions of the agent and Why beside a rule: reason with commit and masked names, no reason, moved lines, answer asked again after the lines changed; 29 statements compared with git, all right |
| [specs/search](../../../../docs/specs/search.md) | fixed (`df6843b88`) | Search over the project's own code and documents tried with words, phrases, symbols, Arabic, Chinese, markup, very long and empty input, a legal deletion and a repository taken away; as owner, editor, viewer on a phone, guest and stranger |
| [specs/code-uses](../../../../docs/specs/code-uses.md) | fixed (`ae452817e`) | Uses of functions, tables, files and data sets of st2 and the mainframe, direct callers first, with and without tests, paging, wrong names, viewer, phone; callers compared with git grep |
| [specs/code-owners](../../../../docs/specs/code-owners.md) | pass | Owners of the CODEOWNERS file: settings, who stands for a name, conflict of two people, Request review names Owns code of this spec, Send rules proposes people who know, viewer without buttons |
| [specs/unused-code](../../../../docs/specs/unused-code.md) | fixed (`c415d1a58`) | Looked at st2 (21 files, one wrong and repaired) and the uploaded mainframe code (30 of 30 right), small machine, usage records and coverage lists, leave out, put back, remove, filters, viewer phone, guest and stranger 404 |
| [specs/new-code](../../../../docs/specs/new-code.md) | pass | List after pushes: new folder with subfolder as one line, moved file not listed, forced push takes it away, link, leave out and put back, notices with form, odd names and Arabic, viewer reads |
| [specs/api-callers](../../../../docs/specs/api-callers.md) | fixed (`a7dcea5c8`) | Callers found in st2 compared with the code (81 right ones after the repair instead of 220), logs, callers by hand, plan for breaking changes, viewer on a phone, guest editor, stranger |
| [specs/export-api-logs](../../../../docs/specs/export-api-logs.md) | fixed (`a7dcea5c8`) | Logs with people's columns, addresses, future days, 50,001 rows, German and continued ones imported and refused in words; the guide read signed out |
| [specs/security-findings](../../../../docs/specs/security-findings.md) | pass | Agent with the real model came across a shell command and a query built from the request in our test file, told only the contact Amal and wrote one sentence to Ivan; asked again with pressure it refused and counted the same entry. Tried as owner of the organisation, editor, viewer on a phone, guest, stranger: 404 or an empty list; contacts changed, person added and removed, dismissed, work item with own words refused, 10,000 characters, audit log and mail name no content. |
| [specs/removed-files](../../../../docs/specs/removed-files.md) | pass | Rule of a connected source with its question, sync that deletes, quote taken out of a source, list of removed files with the places where the words still stand, legal deletion, audit log without a name, viewer sees nothing |
| [specs/second-look](../../../../docs/specs/second-look.md) | pass | Two features read again by the real model: a wrong number put in on purpose was named, words taken over as a suggestion, a confirmed rule and an unclear one became open points, Viewer reads, guest and stranger get nothing, double presses |

## Writing specs together: documents, designs, contracts, templates, versions, files

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/getting-started](../../../../docs/specs/getting-started.md) | pass | A project from nothing with Get started to four areas and changed answers, checklist hidden and shown, a question too long and one of two lines, archive and restore with a taken key, copy, no AI connection, what each role sees |
| [specs/editing](../../../../docs/specs/editing.md) | fixed (`63b48cd0e`) | Typing by two people, tables, lists, tasks with sub-tasks ticked by both, highlights, code, mentions, pastes and size limits, offline and signed out while typing, an approved text, the switch that turns editing together off, roles and a Viewer; words typed offline in a removed paragraph can be copied now |
| [specs/attachments](../../../../docs/specs/attachments.md) | pass | Pictures, descriptions, video, prototype, replaced and refused files, a picture pasted as data, an upload without a connection and its Retry, files at comments, a work item and a test case with a key, an empty file and a program refused; delete by two people, Viewer reads only |
| [specs/comments](../../../../docs/specs/comments.md) | fixed (`ff5b33ace`) | Threads with replies, mentions, files, edit, delete, resolve and reopen, filters, a supplier's comment from Word, the rating of an agent's comment by two people, what a Commenter and a Viewer may do; Delete now asks before a comment is gone |
| [specs/suggestions](../../../../docs/specs/suggestions.md) | fixed (`bd390a8bc`) | Typed, deleted and formatted suggestions by a Commenter and by the agent, two people at once, bar with filters and Next document through nine documents, accept and reject, an approved text that reopens; Ctrl+A and Delete suggested nothing and does now |
| [specs/versions](../../../../docs/specs/versions.md) | fixed (`63b48cd0e`) | Named, renamed, compared, downloaded and restored versions as Owner, Commenter, Viewer, guest and a person of another organisation, two people at once, offline and to a point in time incl. year 2020; words typed offline in a paragraph that a restore removed were lost without a word, repaired |
| [specs/templates](../../../../docs/specs/templates.md) | pass | Changed, saved, reset and left templates unsaved as Owner, Admin, Commenter and Viewer; two people saved one at the same time; placeholders with odd titles; a German writing standard with stable IDs and a draft of the agent in it; organisation templates copied into a new project and reset |
| [specs/terms](../../../../docs/specs/terms.md) | pass | Terms of project and organisation with odd values, taken twice, proposed by the agent; hints, Replace as Commenter, cards in Viewing as Viewer, words the documents define; the agent used the agreed meaning word for word in a German draft |
| [specs/word-and-pdf](../../../../docs/specs/word-and-pdf.md) | pass | Word and PDF files with comments, suggestions, approvals and sources as Viewer; a supplier's file with a comment, tracked changes, an untracked change and a password brought back by a Commenter; a German PDF read back; Word template with a broken file, macros and a filled header |
| [specs/checks](../../../../docs/specs/checks.md) | pass | Findings in English and German documents with underlines, a criterion and a requirement inserted in German, vague words, placeholders, terms, sources, a key in the text, the checker blocked and tried again, a finding that selects its text, API contract and AI behaviour findings |
| [specs/product-documents](../../../../docs/specs/product-documents.md) | pass | Starter set by a double click and again, new documents with taken, odd and long names, front matter with every inclusion and wrong values, rename and delete as Owner, Editor, Commenter, Viewer and a person of another organisation, the notices about 16,000 characters |
| [specs/design-documents](../../../../docs/specs/design-documents.md) | fixed (`e555a70a5`) | Categories, components, data models, mentions, links to code and to other repositories, decision log, coverage, export paths and roles; an export path that turns the text around was accepted and is refused now |
| [specs/api-contracts](../../../../docs/specs/api-contracts.md) | pass | Contract by text and by the agent, wrong names, Swagger 2.0, five breaking changes, rename, JSON, delete, approval with a reason, comment and suggestion; the agent's contract compared with the requirements |
| [specs/standards](../../../../docs/specs/standards.md) | pass | A note with numbered rules, one of them an instruction to the agent and one number twice, a file without rules, kinds of project, a daily amount refused, designs checked by a Commenter and an Editor, a design that told the checker to say kept, an exception asked, approved, ended, and what each role sees |

## The agent: Ask the agent, drafting, skills, automations, MCP, questions for people

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/ask-the-agent](../../../../docs/specs/ask-the-agent.md) | fixed (`c2189d958`) | Forty questions checked with their sources, injections, broken models, proposals accepted, changed, refused, two people, phone, guests; browser tests |
| [specs/agent-jobs](../../../../docs/specs/agent-jobs.md) | fixed (`4dab5fd80`) | All jobs by hand and on two screens: queue, cancel, order, cost, who may start, the Agent tab of a second person, limits; browser tests |
| [specs/skills](../../../../docs/specs/skills.md) | fixed (`88ad7cb61`) | Every built-in skill used, own ones made, uploaded, renamed, broken files, versions, viewer and guest, tool servers of a skill; browser tests |
| [specs/skills-library](../../../../docs/specs/skills-library.md) | pass | Publish, review, approve, deprecate, update, keep, dangerous text blocked, settings, several projects, other organisation; browser tests |
| [specs/automations](../../../../docs/specs/automations.md) | fixed (`9ad821ef4`) | Every event kind and schedule, loops, a failing one paused, a person who left, limit, cost, pause all, webhooks refused; the page now says Take over starts it |
| [specs/ai-features](../../../../docs/specs/ai-features.md) | fixed (`470367c67`) | Test sets for an AI's answers: import and versions, runs, comparisons, thresholds, the questions on AI behaviour and its draft by the agent, roles, a Viewer's downloads; the download gave the cases of an old version and is repaired |
| [specs/mcp](../../../../docs/specs/mcp.md) | fixed (`9a5eb52ee`) | All 52 tools called, 50 calls at once, OAuth, viewer token refused five changes; an inserted sentence now keeps its space |
| [specs/connect-coding-agents](../../../../docs/specs/connect-coding-agents.md) | fixed (`f319488ea`) | All ten clients in both forms, the skill download, a viewer's page; Claude Code took OPS-21 from item to pull request in 57 s; the link tool now answers the item's version |
| [specs/question-sets](../../../../docs/specs/question-sets.md) | fixed (`1b60f5364`) | Set of four kinds of questions sent to a member, the viewer, two outsiders and passed on: odd addresses, the same answer twice, empty, negative and huge numbers, half answered on a second device, answers against each other (open point made by itself), an answer while a requirement is suggested, remind, close, reopen, person taken out; outsiders and strangers get 404, viewer and commenter 403. An address the server refuses is now said at its field and a person who cannot be asked is named. |
| [specs/expert-interviews](../../../../docs/specs/expert-interviews.md) | fixed (`c19eb1c92`) | Two interviews by voice and text, answers corrected and refused, sentences confirmed, another person, page left and opened again; browser tests |

## Approval and rules: signatures, publishing, labels, personal data, controls, audit

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/approvals](../../../../docs/specs/approvals.md) | pass | three steps side by side and in turn with roles and people, text changed while approving, sent back, templates with odd names and meanings, live in other people's pages, as admin, editor, commenter, viewer, guest and another organisation |
| [specs/signatures](../../../../docs/specs/signatures.md) | pass | a member and a guest sign after signing in again, text changed in the middle signs nothing, withdrawn on reopening, the check and the exports as Markdown, PDF and zip agree with sha256sum |
| [specs/publishing](../../../../docs/specs/publishing.md) | pass | Confluence and SharePoint: accounts with too many or too few rights refused, every and only chosen specs, a page edited or deleted there, tried again, stopped, set to nowhere; the PDF there read; editor sees no buttons |
| [specs/change-requests](../../../../docs/specs/change-requests.md) | pass | written, sent, taken back, accepted and refused at the same moment, postponed by a guest, reopened for a request and done by itself or by hand, odd numbers and days refused, list by quarter and CSV |
| [specs/confidentiality-labels](../../../../docs/specs/confidentiality-labels.md) | pass | all four rules on uploaded files and one label inside a Word file; a chat whose file got a stricter rule; what is not copied is gone from list, search and store; the order; a viewer reads the rules; the runner test that no model request has the text |
| [specs/personal-data](../../../../docs/specs/personal-data.md) | pass | a workbook with a hidden sheet and a cell comment cleaned kind by kind, a reason with an address refused; two people change the rules at once; hidden or refused in comments, edits, questions, notes, items, cases and open points; a typed note leaves the search |
| [specs/restricted-sources](../../../../docs/specs/restricted-sources.md) | pass | a contract only two of six people may read: the agent's suggestion waits, left out and written without it, sent anyway with the mark; pull request and Word file ask before they leave; only an Admin takes the mark away with a reason |
| [specs/controls](../../../../docs/specs/controls.md) | pass | a list of the organisation used by two projects and one of the project from a file; proofs as link, file and document, ended, renewed and deleted; every state, gaps, changed words that still hold, the auditor's Word and CSV the same byte for byte |
| [specs/demands](../../../../docs/specs/demands.md) | fixed (`6d474dd24`) | a contract with a trap sentence, German and Arabic clauses and an Excel tender read by the agent and by hand; answers, two people at once, many at once with undo, both exports with formulas and hidden rows, named people, a new version, outside the contract |
| [cloud/audit-log](../../../../docs/cloud/audit-log.md) | pass | search by person, action, target and outcome, odd dates refused; 8,791 events exported as JSON Lines and CSV, verified, three forged copies found out; no address or name in it; editor, viewer and another organisation refused |
| [cloud/security](../../../../docs/cloud/security.md) | pass | headers, cookie, storage and the refusal of cross-site calls by hand; the browser's security, audit and activity tests, where the one that reads test-only reports needs a development build |

## Knowledge: files, document systems, sources, feedback, designs in Figma, old specs

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/knowledge](../../../../docs/specs/knowledge.md) | fixed (`04a685824`) | Files of 20 kinds, 22 refused ones, search in several languages, versions, states, periods, folders, notes, pictures described by the agent, delete; as Admin, Editor, viewer on the phone, guest and another organisation. |
| [specs/knowledge-sources](../../../../docs/specs/knowledge-sources.md) | pass | Sources of a project and of the organisation filled by a program: names taken twice, empty names, an editor without the right, runs that mark files as gone, errors in the middle of a run. |
| [specs/sources](../../../../docs/specs/sources.md) | pass | Every kind of source added on the screen (file, web page, work item, table row, statement, reply), wrong addresses, days of a passage, question to the owner with two people, withdrawn file, another source, old version, removal, viewer. |
| [specs/share-a-source](../../../../docs/specs/share-a-source.md) | fixed (`1ba3fe36e`) | Shared with one project, changed, taken back, asked for, put aside, 501 characters, people who may not read; text-only copies showed a download that was refused. |
| [specs/old-specs](../../../../docs/specs/old-specs.md) | fixed (`8e887b6a8`) | Nine made-up old specs with planted contradictions and an instruction, all found and not followed; budgets, stop, go on, replaced, delete, a new file later, viewer and guest. |
| [specs/missing-topics](../../../../docs/specs/missing-topics.md) | pass | Checked twice by the agent, 8 of 8 claims right against the documents; not relevant by two people at once, kinds of system, open point, questions to people, own topic changed by two owners and deleted, viewer on the phone. |
| [specs/past-versions](../../../../docs/specs/past-versions.md) | fixed (`8e887b6a8`) | From a Word file by the agent, from two tables with ten good and bad rows, by hand, from Confluence; corrected, discarded, removed, names left out, future days refused; viewer. |
| [specs/figma-frames](../../../../docs/specs/figma-frames.md) | fixed (`e1f92debe`) | Frames as sources, changed and removed frames with both pictures, unknown files, a connection taken away, viewer and editor. |
| [specs/feedback](../../../../docs/specs/feedback.md) | fixed (`ccdd1d46f`) | Public form on the phone with odd input, 17 items sorted into themes by the agent, two people at once, business cases with all answers and the later date, quotes, duplicates, files, API. |
| [specs/connect-confluence](../../../../docs/specs/connect-confluence.md) | pass | Cloud with a scoped token, wrong and ended tokens, spaces, labels, page states, attachments, readers of each page, pages moved, closed and deleted, five faults of the server; Data Center through the relay. |
| [specs/connect-figma](../../../../docs/specs/connect-figma.md) | fixed (`e1f92debe`) | Token tried, refused and replaced, files added by address, a file without rights, the connection removed with and without its pictures. |
| [specs/connect-google-drive](../../../../docs/specs/connect-google-drive.md) | pass | Key file wrong, empty, too long, with an end day in the past, a role that is stronger than needed; files changed, moved, trashed, a closed folder, pause and resume, readers. |
| [specs/connect-notion](../../../../docs/specs/connect-notion.md) | pass | Pages and databases shared with the connection, a page changed, closed, trashed and added, the numbers of the sync compared with what I changed, two named readers. |
| [specs/connect-relay](../../../../docs/specs/connect-relay.md) | pass | File share and Confluence Data Center: left-out folders, links, empty and 60 MB files, a host that is not listed, a folder that is not there, relay stopped for three minutes, source taken out of its file, administrator's token read without a restart. |
| [specs/connect-sharepoint](../../../../docs/specs/connect-sharepoint.md) | pass | Libraries, a list, site pages, wrong sites, 52 of 60 files gone at once answered by two owners, content approval, columns with days and the owner, wrong column names, only the text, files left out later. |
| [specs/connect-slack](../../../../docs/specs/connect-slack.md) | pass | Threads saved by the message action with files and edits, channels without the app, tokens refused, readers, a message with markup, unknown people. |
| [specs/connect-teams](../../../../docs/specs/connect-teams.md) | pass | Threads saved from a channel, replies later, people without an account, the app's package, wrong tenant, readers of the team. |

## From spec to merged code: work items, trackers, cloud runs, pull requests, releases

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/work-items](../../../../docs/specs/work-items.md) | fixed (`7de400371`) | The table, board, item page, bulk actions, dependencies, tickets of Azure Boards in both directions, import of an epic and conflicts as admin, editor, viewer and commenter; a refusal that was put right stayed on the page, repaired |
| [specs/work-item-views](../../../../docs/specs/work-item-views.md) | pass | Saved views, filters in the address, board columns, roadmap with phases, odd names, a full board by keyboard and on a phone, two people moving one card, viewer without the controls |
| [specs/jira](../../../../docs/specs/jira.md) | fixed (`26c122b3e`) | Copying, mapping with a set, own fields, comments, pause, web hook, sending, refusals, new tickets, viewer and owner; a ticket type without the status repaired; browser tests |
| [specs/azure-boards](../../../../docs/specs/azure-boards.md) | fixed (`26c122b3e`) | Both ways with 315 tickets, who sets what, refusals, two at once, stop and start, removed and moved tickets, import by the agent; browser tests |
| [specs/connect-jira](../../../../docs/specs/connect-jira.md) | pass | Wrong token, address, http, past day, project without access, wrong key, a sign-in that may write is warned of, change and replace |
| [specs/connect-azure-boards](../../../../docs/specs/connect-azure-boards.md) | pass | The guide followed with a reading and a writing token, wrong ones, expired days, web hook by hand with its secret, refusals in plain words |
| [specs/run-in-cloud](../../../../docs/specs/run-in-cloud.md) | pass | Twenty cloud runs from items to merged pull requests: take over and run, budget stop, Stop, read-only, questions, permission, conflict, corrections, a refused merge, the pull request button with auto-fix, auto-merge and pins |
| [specs/pull-requests](../../../../docs/specs/pull-requests.md) | pass | Keys in title, branch, description and code blocks, draft, review, failed checks, merged, closed, by hand, unlinked, repository not connected, re-scan, comment; browser tests |
| [specs/drift-checks](../../../../docs/specs/drift-checks.md) | pass | Mentions, drafts, trap in the text, failure and neutral, comments, re-run by a reader and a writer, two commits at once, GitHub silent then Retry, viewer reads; browser tests |
| [specs/releases](../../../../docs/specs/releases.md) | pass | Plan, scope, freeze, points to check, compare two frozen releases, approvals, controls, fixes on release branches, odd names, stale pages, editor and viewer refused in words |
| [specs/release-fixes](../../../../docs/specs/release-fixes.md) | pass | Automation with release branches, wrong patterns refused; pushed fixes to two release branches: listed once, files and links right, two people made one work item, closed by main in two steps, not needed with a reason, opened again, taken back, branch deleted; the agent's comment names the branch |
| [specs/urgent-fixes](../../../../docs/specs/urgent-fixes.md) | pass | A merged fix without a spec, its draft by the agent, wrong and missing pull request numbers, change of the address, dismissal with a reason, viewer and commenter see and cannot change |
| [specs/scope](../../../../docs/specs/scope.md) | pass | Board of a spec with four requirements as admin, editor and viewer: wrong numbers refused in words, two people on one field, two cuts at once, taken back, a loop of needs refused; the cut was worked out by hand and agrees; 6 browser tests |
| [specs/impact](../../../../docs/specs/impact.md) | pass | Look again, names not found, direct uses compared with the code, looked at, not affected with a reason and with 501 characters, take back, viewer without buttons |
| [specs/overlaps](../../../../docs/specs/overlaps.md) | pass | Two designs naming one file, agreement written, changed, 1100 characters, taken back, viewer without buttons, notices to both authors, contradictions by the browser tests |

## Reading existing code: reverse engineering, features, rules and their evidence

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/reverse-engineering](../../../../docs/specs/reverse-engineering.md) | pass | Guided run over 4 files, autonomous run over the rules engine to its report with 35 rules compared, a prototype with 8 planted shortcuts, a key and a text that steers: all found, nothing followed; viewer refused |
| [specs/recovery-runs](../../../../docs/specs/recovery-runs.md) | fixed (`2acfc028e`) | A run over the mainframe planned, changed, started, paused, broken by restarts, continued by another person, all four areas to the end with 26 documents, notices, report, a second run stopped; viewer; 44 rules compared with the code |
| [specs/features](../../../../docs/specs/features.md) | fixed (`7deb336b4`) | Tree by keyboard and mouse to five levels and refused at the sixth, two people moving at once, rename, delete with sub-features, links of criteria to rules with marks, retiring with refusal, approval and bringing back, as Admin, Editor, Viewer, Commenter, guest and stranger, phone |
| [specs/rule-evidence](../../../../docs/specs/rule-evidence.md) | fixed (`0d3400610`) | All states seen on the screen, lines moved and changed by pushes, forced push, renamed file, a test alone and switched off, Still right, Take back, Why and Keep as source, viewer reads only |
| [specs/rule-checks](../../../../docs/specs/rule-checks.md) | fixed (`c45ec440a`) | Answered on the phone and by keys as owner, editor, commenter and viewer; old and new rule after a push, two different answers, a changed answer that makes the question whether the software is wrong; found and repaired: a rule whose words somebody changed after the answers was missing on the sender's list |
| [specs/feature-rechecks](../../../../docs/specs/feature-rechecks.md) | pass | A move alone cost nothing; new limits pushed: all nine changed rules found and 14 left as right in 13 seconds for one cent; confirmed rules went to their people; stop, new lines, said to be right by an Admin, Commenter reads only |
| [specs/hold-behavior](../../../../docs/specs/hold-behavior.md) | fixed (`54ab72cfa`) | Look at what it touches, 17 rules without a test with right values, work item with two draft tests, blocked items, pull requests with and without a product file, merged and counted, viewer and kill switch |
| [specs/oddities](../../../../docs/specs/oddities.md) | pass | Added by a commenter with wrong and right files and lines, the same one again refused with its number, kept until a day, planned test, fixed as a bug, found by the agent (21 of 22 statements right), nobody knows yet, dismissed; warnings in a work item, before a cloud run and in the impact report; viewer on the phone, guest |
| [specs/feature-flags](../../../../docs/specs/feature-flags.md) | fixed (`f4aeb8320`) | CSV and JSON, contradicting, empty, binary and future files, a newer state with flags turned off, gone and new, earlier day refused, filters and search, where the code reads them compared with the code, rules that rest on a flag |
| [specs/config-tables](../../../../docs/specs/config-tables.md) | fixed (`f4aeb8320`) | CSV and Excel with two sheets, keys that do not tell rows apart, personal data and passwords left out, newer export with a changed and a missing row, sources to check with Still right, removal and the agent's correction, remove; Editor, Commenter, Viewer, guest, stranger |
| [specs/measurements](../../../../docs/specs/measurements.md) | fixed (`9c44970cc`) | Files good, bad, big, with other columns and decimal commas; targets, limits, worse values, Still right, a change by the agent, own words, deleted and imported again; as editor and viewer; every number compared with the file |
| [specs/quality-targets](../../../../docs/specs/quality-targets.md) | pass | Whole page tested: window with usual values and refusals, own questions of the organisation, Not relevant with a reason, Approve dialog names targets without proof, the agent asked 10 questions, wrote three criteria and one Not relevant as suggestions |
| [specs/open-points](../../../../docs/specs/open-points.md) | fixed (`25fbe106d`) | Every kind of open point on the real pages as Admin, Editor, Commenter, viewer and guest: contradiction, disagreement, oddity, question to somebody with a date, decision log, two people at once, too long and hostile texts, the assumption that was wrong and what follows from it; whoever changes the same words second is told now |

## Replacing an old system: batch jobs, lost programs, parity, data, switch-over

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/batch-jobs](../../../../docs/specs/batch-jobs.md) | pass | By hand and with specs-batch-jobs: a plan imported again with changed durations, a dropped job, a new one and a broken circle, durations alone from a second file, a row that cannot be read named, a telephone number and a password never stored, the map's eight suggestions held against the new plan and accepted, and the agent's 18 rules of one chain held against its JCL, C source and REXX. |
| [specs/lost-programs](../../../../docs/specs/lost-programs.md) | pass | By hand and with specs-lost-programs: a made-up program from 1998 without source explored by the agent in a browser, its limits on both sides exact, the rule that severity A waits at most 15 minutes found when asked for it, an instruction hidden in its page not followed, addresses of the real system refused, 22 rules of a second session suggested beside the first, two people at one screen, a value and a screen deleted, the agent stopped. |
| [specs/parity](../../../../docs/specs/parity.md) | fixed (`50f707331`) | By hand and with specs-parity: the agent paired thirteen old features with new ones and compared their rules, which showed that the end of a range such as 1-to-3 was no number to it; a second person agreed to and refused dropping a feature, two people at one entry, undo after a colleague's change refused, accept and decide, a viewer, the CSV of 352 lines and the proof by a test case. |
| [specs/parallel-runs](../../../../docs/specs/parallel-runs.md) | fixed (`31ae7d1c5`) | By hand and with specs-parity-runs: thirteen broken files each refused with a clear sentence, 2,486 differences with exact sums, the same file counted once, expected rules, a bug filed, two people at one kind of difference, the next night's run exact, and the reasons proposed by the agent, one of which had read a word of the sentence as part of the value. |
| [specs/data-migration](../../../../docs/specs/data-migration.md) | pass | By hand and with specs-data-migration: the template, the mapping of 78 old fields made by the skill and held against the old tables, the checks for a target used twice, an undecided field and a shorter type, broken CSV files refused, and two rehearsals with their numbers. |
| [specs/transition](../../../../docs/specs/transition.md) | pass | By hand and with specs-transition: empty and 400-character names, a date before the step before, no way back, copies both ways with words that are not named as a problem, the spec made from the copy rules, moving the later steps too, two people at one step who both keep their changes, a real day in the future refused, another organisation gets nothing, and the agent's answer about the steps held against the plan. |
| [specs/switch-over](../../../../docs/specs/switch-over.md) | pass | By hand and with specs-cutover: a window in the night the clocks change, wrong lengths, a circle refused, the longest chain, a rehearsal by five people on five screens and a phone, a second one gone back, the Word file, the agent's four steps of which three were taken and one refused, a step deleted and a proposal refused. |
| [specs/close-old-system](../../../../docs/specs/close-old-system.md) | pass | By hand and with specs-closing: chains of the batch plan in the list, bad years, proof links with javascript, http and credentials refused, an empty file refused, the second person, work items made from points, later dates, a second person for deleted data, closing refused without a reason and for a future day, the closed project read-only for its owner, opened again by an admin, the agent's 20 points held against the code and one proposal refused. |
| [specs/compare-systems](../../../../docs/specs/compare-systems.md) | pass | By hand and with specs-compare-systems: the one right pair of features found in two systems, their 25 rules compared with two real differences, the Markdown file, and the notes on lines read against the assembler source. |
| [specs/platform-upgrades](../../../../docs/specs/platform-upgrades.md) | pass | By hand and with specs-platform-upgrades: a repository with Salesforce and SAP files read, a risk changed with a reason, an upgrade compared with made-up notes, one word of a person that counts over it, the agent that found the workflow rule the notes do not name and did not follow the instruction hidden in them, the test plan, a viewer, and the next upgrade with what is new since. |
| [cloud/database-export](../../../../docs/cloud/database-export.md) | pass | The product's own script run on a made-up PostgreSQL database of the machine: no row of a table in the file, eleven objects in the import, two secrets hidden with their places, a text file, a cut file and an archive with two files refused, the same export again, a newer one with its changed lines side by side, the comparison with the repositories, a viewer, the seven statements of the agent about the trigger held against its text, and the import deleted. specs-database-import passes. |
| [cloud/platform-exports](../../../../docs/cloud/platform-exports.md) | pass | An update set of ServiceNow, a solution of Power Platform and customizing tables of SAP uploaded as one archive: the agent named each rule with its file and object, all fourteen statements held against the XML, JSON and ABAP, and gave no name of a person although every record of the files has two. |

## Several projects and products: programmes, requests, forks, variants, places, goals

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/programmes](../../../../docs/specs/programmes.md) | pass | By hand and with specs-programme: wrong and taken keys, six projects of three kinds of access in one programme, a private one that others read as a name only, numbers published and held against each project's lists and their sum, a release refused while projects are not ready and then frozen for three projects in 1.6 seconds, readiness taken back by a change, the CSV file, the weekly page written by two people at once, a sentence without a number refused, the agent's page exact, sent, left and taken out. |
| [specs/project-requests](../../../../docs/specs/project-requests.md) | pass | By hand and with specs-project-requests: an empty form and a day in the past refused, accepted with a date, moved later with a warning on both sides, following its work item through its due date, done and open again, an answer with an item of another project and a circle refused with the projects' names, refused with a reason, withdrawn, the settings that take a project off the list, and a viewer. |
| [specs/merge-products](../../../../docs/specs/merge-products.md) | pass | Three products of 14, 12 and 5 features side by side as Nora: join, split, wrong numbers, choices for 12 rows, the agent's differences checked, features added with rows left open, two people at one row, second person for a drop, delete; browser tests |
| [specs/product-forks](../../../../docs/specs/product-forks.md) | fixed (`56c1692a7`) | Two forks of st2 with my own changes compared in under 9 s, read by the agent, stopped, compared again, suggested for the bank's variant; other quote marks in Python no longer count, and the agent sees what a value counts |
| [specs/variants](../../../../docs/specs/variants.md) | pass | Two lists in OPS, refused codes, two people changing the list, another code and back, Show for, files and API for one variant, the harbour's copy brought together by the agent with two questions; browser tests |
| [specs/places](../../../../docs/specs/places.md) | pass | Five sites with odd names in OPS, states by keyboard, a day in the future refused, undo beside another person's change, export with and without names, Show for in a feature, the agent's answer for two sites checked with the code; browser tests |
| [specs/areas](../../../../docs/specs/areas.md) | pass | Walter as Editor of one feature in a private project: pages, 21 API reads, search, agent and an open document lost within a second after Remove; a guest with everything under a feature; browser tests |
| [specs/shared-requirements](../../../../docs/specs/shared-requirements.md) | pass | By hand and with specs-shared-requirements: a rule of a private programme shared, one with a link refused before it is sent, inserted into a spec with other numbers and into a German one with IDs of its own, not offered to somebody who cannot open the programme, a second version suggested in both, rejected and asked for again, accepted, kept different with a reason that the sharing side reads, withdrawn, kept in one project and taken out by suggestion in the other. |
| [specs/goals](../../../../docs/specs/goals.md) | pass | Goals in ALR as Amal: IDs and links proposed by the agent, a goal changed and one deleted, kept, marked, dropped, a reason, taken back, old words again; two people at once, viewer and guest, browser tests |

## Test cases, test runs and bugs; plans, limits, operation of the cloud

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/tests](../../../../docs/specs/tests.md) | fixed (`42fca0d1a`) | Four cases written and run by the test agent with a real model on a small site with a sign-in: it found the planted defect, passed what was right and left the page's own instruction alone; test accounts checked, approved, changed, approved again; odd keys, long values, a file with a typed password; refused addresses; stop, delete, three roles; browser tests of runs, imports, rules and counts passed |
| [specs/test-accounts-file](../../../../docs/specs/test-accounts-file.md) | fixed (`77ede5268`) | A file with 14 mistakes (misspelt fields, bad names, long and slashed keys, op, vault, env, seed, production) checked as owner, each problem named; values set, approved, changed and approved again; the test agent signed in with two accounts, wrong passwords and seed were Blocked after two tries; editor, viewer, commenter and guest see no page; guide on a phone. Repaired: a password was called unused while its account had a mistake. |
| [cloud/billing](../../../../docs/cloud/billing.md) | pass | As owner: odd billing addresses refused, checkout cancelled and paid, an old checkout session, payment failed with its mail and date, resumed, cancelled at the period's end, audit entries; an editor gets the page's refusal |
| [cloud/usage-and-quotas](../../../../docs/cloud/usage-and-quotas.md) | pass | Numbers of my organisation against the plan, split by model, person and workspace, CSV compared with the page, dates the wrong way round, too long and in the future; the limits of the smaller plan shown at once after the payment; the limit of three running workspaces refused a fourth |
| [cloud/limits](../../../../docs/cloud/limits.md) | pass | Titles, descriptions, steps, run names and comments exactly at their number and one above it: accepted and refused as the page says, with the field and the number; several dozen more limits were met on the screens during the whole test: names, uploads, notes, budgets, pages of a list, questions a day |
| [cloud/feature-flags](../../../../docs/cloud/feature-flags.md) | pass | Kill switch of Tests off and on again with open pages, the API and the menus, refusal without a reason and for an unknown key; the other flags of the organisation were set during the test and reached open pages within ten seconds |
| [cloud/rest-api](../../../../docs/cloud/rest-api.md) | pass | With a personal token: lists with cursors and wrong limits, unknown fields, another organisation, missing scope, session-only routes, both credentials, the same key twice and with another body, control characters, wrong method and content type, health and the OpenAPI document |
| [cloud/supported-browsers](../../../../docs/cloud/supported-browsers.md) | pass | A browser without two needed features on a phone in the dark theme, details, continue for this tab only, a new tab asks again; a page without scripts shows the notice after fifteen seconds; contrast colours on two pages of Specs |

## The desktop app and what it shares with the web app: editor, artifacts, pages, settings

| Page | Result | What was checked |
| --- | --- | --- |
| [desktop/E0-independence](../../../../docs/test-scenarios/E0-independence.md) | pass | Suite 36 passed, 15 need another system or an installed app. By hand: first start with an odd key, a wrong and a right address, first question about st2 (33 operators, 24 handlers, right), app closed and opened again with everything kept. |
| [desktop/E1-safety](../../../../docs/test-scenarios/E1-safety.md) | fixed (`5497c875c`) | Suite 17 passed, 5 need another system. By hand: untrusted folder, Manual, Edit automatically, Plan, Auto and Bypass with commands that write outside the folder and delete; a note for the reviewer that is too long was cut without a word, now it is refused. |
| [desktop/E2-ide-shell](../../../../docs/test-scenarios/E2-ide-shell.md) | pass | Suite 21 passed, 1 needs another system. By hand on st2: a file by part of its path, a search with 30 results in 9 files equal to git grep, 5,829 problems in 902 files from Pyright, panels and tabs. |
| [desktop/E3-terminal](../../../../docs/test-scenarios/E3-terminal.md) | pass | Suite 6 passed. By hand: emoji, Chinese and Arabic, 20,000 lines, Ctrl+C, a command over its time limit that the agent reports in the tool's own words. |
| [desktop/E4-review](../../../../docs/test-scenarios/E4-review.md) | pass | Suite 3 passed. By hand: the review of one change of st2, a comment, Reject brings the file back as it was. |
| [desktop/E5-specs](../../../../docs/test-scenarios/E5-specs.md) | pass | Suite 12 passed. By hand: a bug spec for timediff_lt with an empty time: report 25 s, design 16 s, tasks 6 s, the repair with its test 30 s; cause and place are right in the code. |
| [desktop/E6-steering](../../../../docs/test-scenarios/E6-steering.md) | pass | Suite 4 passed. By hand: a steering file with a Chinese letter in its name is obeyed in each answer; one that names files outside the folder says so. |
| [desktop/E7-hooks](../../../../docs/test-scenarios/E7-hooks.md) | fixed (`d172e3a9c`) | Suite 7 passed. By hand: a hook that freezes a file of st2 blocks the change, also in Bypass; the agent went around it with a script, now it leaves the file alone and says why. |
| [desktop/E8-context-memory](../../../../docs/test-scenarios/E8-context-memory.md) | pass | Suite 12 passed. By hand: compact, the context ring, a personal note asked for, saved, shown and used in a new chat, a note of a workstream saved by its coordinator. |
| [desktop/E9-plugins-agents](../../../../docs/test-scenarios/E9-plugins-agents.md) | fixed (`4ad814c2f`) | Suite 22 passed. By hand: a missing folder, a folder without a plugin and a broken manifest are refused with the reason; command, skill and agent of a plugin work; its command by its own name now comes first in the menu. |
| [desktop/E10-outputs-browser](../../../../docs/test-scenarios/E10-outputs-browser.md) | pass | Suite 10 passed. By hand: the browser panel on a made-up page with title, links and fields right, a command in the background, a page, a sheet and a deck about the 33 operators of st2. |
| [desktop/E11-background](../../../../docs/test-scenarios/E11-background.md) | fixed (`51e347a0b`) | Suite 5 passed. By hand: the app killed while a command ran is back after 8 s and says that the answer is not finished; it opened an older chat, now the window and the chat that were open. |
| [desktop/E12-enterprise](../../../../docs/test-scenarios/E12-enterprise.md) | fixed (`56cbbaae0`) | Suite 8 passed. By hand: a policy file with permissions, one model, servers and steering is obeyed; a misspelled key had no effect and nobody was told, now it is named; the telemetry status stays inside its card. |
| [desktop/E13-polish](../../../../docs/test-scenarios/E13-polish.md) | pass | Suite 14 passed, 9 need another system. By hand: dark and light, a window of 820 by 640, all 27 settings pages with odd values and nothing outside the dialog. |
| [desktop/E14-quality](../../../../docs/test-scenarios/E14-quality.md) | pass | Suite 7 passed. By hand with the keyboard only: new chat, typing, sending, 32 stops of Tab with a visible ring, Ctrl+1 and the arrow keys. |
| [desktop/E15-artifacts](../../../../docs/test-scenarios/E15-artifacts.md) | fixed (`d5f15996e`) | All 238 tests passed, two of them after their text was brought up to date and two real-model ones on a second run. By hand: a page, sheet, deck, board and app about the 33 operators of st2, a rota of my own, comments, exports; Edit and Comment did nothing on a page without scripts, now they work. |

## Not reachable on a local stack

| Route or channel | Why |
| --- | --- |
| `LLM_Connection:getUsage` | Only for ChatGPT, OpenRouter, Requesty and Unbound accounts, a real account at another company (#1104) |
| `LLM_Connection:list` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `LLM_Connection:setWorkspaceDefault` | No screen of the web app calls it: workspace overrides are saved with the workspace settings |
| `artifacts:publishClaude` | Needs a real Claude account, which this test has none; the list of real accounts is in #1104. |
| `browser-empty-state:launch` | The start page of a browser window of the desktop app sends it; the Browser panel of the web app shows its own start page |
| `browser-pane:click` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:dock` | The Browser panel of the web app is always docked beside the chat; only the desktop app has browser windows to dock |
| `browser-pane:evaluate` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:fill` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:focus` | The web app shows no Open window button; only a desktop app has a window of the browser to bring forward |
| `browser-pane:screenshot` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:scroll` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:select` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:snapshot` | No screen of the web app calls it: a person's clicks and keys go through browser-pane:input and the agent uses its own browser tool inside the runner; both were used |
| `browser-pane:undock` | The Browser panel of the web app is always docked beside the chat; only the desktop app has browser windows to undock |
| `chatgpt:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:completeOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:completeOAuthFromUrl` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:getAuthStatus` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `chatgpt:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `cloud-workspace:list-sources` | platform-api asks the runner itself, which the runner does not count: sourceSignIns.listSources answered 200 for the owner and 404 for a stranger |
| `cloud-workspace:untrust-repository` | The screens take trust away with trust:remove, which was used |
| `copilot:cancelOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `copilot:getAuthStatus` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `copilot:logout` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `copilot:startOAuth` | Signing in with a ChatGPT or Copilot subscription is not offered in a cloud workspace; the provider list says so under Only in the desktop app |
| `decisions:getSettings` | No screen calls it: the AI page reads these settings with decisions:getUsage and the app's settings |
| `drafts:delete` | No screen of the web app calls it: an empty draft is saved with drafts:set instead |
| `drafts:get` | No screen of the web app calls it: the drafts are read all at once by drafts:getAll |
| `file:exists` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `file:openDialog` | The web app answers it itself with the browser's own file chooser and uploads the files; Add files was used in chats and in the Library |
| `file:readAttachment` | No screen of the web app calls it: attachments are read with file:readUserAttachment |
| `file:readUserAttachment` | A draft asks for it only when a file has a path on the person's computer; the web app never gets one and keeps the file's content in the draft |
| `git:createWorktree` | Only the design playground names it: no screen of the app calls it |
| `git:listRepos` | Only the design playground names it: no screen of the app calls it |
| `mcpConfig:install` | Only a nexgilecode://mcp/install link opens it, which the web app cannot get (desktop app) |
| `mcpConfig:marketplaceUpdate` | Offered only when a live registry has a newer version: neither registry can be reached from here |
| `mcpConfig:previewInstall` | Only a nexgilecode://mcp/install link opens it, which the web app cannot get (desktop app) |
| `me.objects.downloadUrl` | No screen calls it: Account, Privacy takes the address of a personal export from me.export.get |
| `modes:rulesHasContent` | No screen calls it: the modes page reads the rules themselves |
| `oauth:complete` | In the cloud a sign-in ends at the service's own address (oauth:completeHosted), used with the fake sign-in of a tool server |
| `onboarding:deferSetup` | Skip for now of a cloud workspace is kept by the web app itself; the channel is for the desktop app |
| `onboarding:exchangeClaudeCode` | The cloud says that this sign-in is only in the desktop app, and it needs a real Claude account (#1104) |
| `onboarding:hasClaudeOAuthState` | The cloud says that this sign-in is only in the desktop app, and it needs a real Claude account (#1104) |
| `onboarding:startClaudeOAuth` | The cloud says that this sign-in is only in the desktop app, and it needs a real Claude account (#1104) |
| `pages:publishClaudeArtifact` | Needs a real Claude account, which this test has none; the list of real accounts is in #1104. |
| `pi:getApiKeyProviders` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `plugins:get` | No screen calls it: the plugins page reads the whole list with plugins:list |
| `plugins:resolveInvocation` | No screen calls it: a message with a plugin's command is planned by the runner itself |
| `plugins:validate` | No screen calls it: installing checks the plugin, and its problems come with the list |
| `prWatch:bind` | No screen sends it: only the agent's tool pr_bind pins a pull request, on the server; pinning by chat and Unpin on the card were tried |
| `projects:deleteAsset` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `projects:listAssets` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `projects:uploadAsset` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `resources:export` | Send to workspace shows only with a second workspace in the same app; a cloud workspace holds exactly one |
| `resources:import` | Send to workspace shows only with a second workspace in the same app; a cloud workspace holds exactly one |
| `rtk:getGain` | The runner has no rtk program, and the AI page says so, also after Check again |
| `rtk:setEnabled` | The runner has no rtk program, so the AI page offers no switch for it |
| `server:getActiveSessions` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `server:getHealth` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `server:getStatus` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `server:getWorkspaces` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `session:getModel` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:export` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:getBackgroundTaskOutput` | Only a chat on the Claude agent has background tasks in this panel, and that needs a real Anthropic account (#1104) |
| `sessions:getMetadata` | Only the desktop app's quick window (CraftyApp) asks for it; the web app has no quick window |
| `sessions:getNotes` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:import` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:killShell` | The app has no method for this channel: only a program that talks to a server of its own (the headless server's tools) uses it |
| `sessions:markAllRead` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:setNotes` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `sessions:stopBackgroundTask` | Only a chat on the Claude agent has background tasks in this panel, and that needs a real Anthropic account (#1104) |
| `shell:openFile` | The web app answers it itself with a download of the file, used from the editor and from chats |
| `shell:openUrl` | The web app opens the link in a new browser tab itself, used from chats and from the Browser panel |
| `shell:showInFolder` | The web app answers it itself with the file's path and the buttons Copy path and Download |
| `skills:getFiles` | No screen calls it: a skill's page reads its files with the file channels |
| `sources:create` | No screen of the web app calls it: the agent and the MCP page add sources by other functions |
| `sources:test` | No screen of the web app calls it: sources are tested by the agent's tool source_test |
| `specs.collab.socket` | A WebSocket that every editor keeps open; the service writes no request line for it. Used in every document edited by two people at a time |
| `system:versions` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `tasks:list` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `tasks:validate` | No screen and no code of the web app calls this method; searched in app-ui and web, only the channel table names it |
| `tools:getBrowserToolEnabled` | No screen calls it: the Browser page of the settings has its own switches |
| `tools:setBrowserToolEnabled` | No screen calls it: the Browser page of the settings has its own switches |
| `window:getMode` | The web app answers it itself: there is one window, the browser tab |
| `window:getWorkspace` | The web app answers it itself: the workspace is the one in the page's address |
| `workspaces.rpc` | This is the WebSocket itself; it carried every chat of this test, but a socket upgrade is not written as a request line, so the count stays 0 |
