# dev12: macrozheng/mall-swarm

<!-- Made by "bun run oss:harness report dev12" from dev12.json. Do not edit by hand. -->

The product tested with [macrozheng/mall-swarm](https://github.com/macrozheng/mall-swarm) at `04c442fe3183` (Java, with Chinese comments and documents), which replaces
[macrozheng/mall](https://github.com/macrozheng/mall) (Java). How it is done: [README](../README.md).

54 pages pass, 15 were repaired, 0 are blocked, 105 are not checked yet.

| Group | Pages | Routes used | Channels used |
| --- | --- | --- | --- |
| Accounts, organisations, roles and sign-in | 16 of 16 | 139 of 149 | 9 of 16 |
| Connecting code: Git hosts, uploads, templates, specs in a repository | 12 of 12 | 46 of 47 | 10 of 18 |
| Cloud workspaces: chats, terminal, browser, files, AI connections | 0 of 9 | 34 of 40 | 222 of 313 |
| What Nexgile knows of the code: index, graph, history, search, owners, findings | 12 of 13 | 57 of 60 | 8 of 9 |
| Writing specs together: documents, designs, contracts, templates, versions, files | 0 of 14 | 71 of 140 | 1 of 10 |
| The agent: Ask the agent, drafting, skills, automations, MCP, questions for people | 0 of 10 | 37 of 124 | 41 of 152 |
| Approval and rules: signatures, publishing, labels, personal data, controls, audit | 0 of 11 | 24 of 96 | 0 of 0 |
| Knowledge: files, document systems, sources, feedback, designs in Figma, old specs | 17 of 17 | 178 of 178 | 0 of 0 |
| From spec to merged code: work items, trackers, cloud runs, pull requests, releases | 0 of 15 | 24 of 110 | 0 of 10 |
| Reading existing code: reverse engineering, features, rules and their evidence | 10 of 13 | 74 of 80 | 0 of 0 |
| Replacing an old system: batch jobs, lost programs, parity, data, switch-over (in depth) | 2 of 12 | 19 of 110 | 0 of 0 |
| Several projects and products: programmes, requests, forks, variants, places, goals | 0 of 9 | 8 of 86 | 0 of 0 |
| Test cases, test runs and bugs; plans, limits, operation of the cloud | 0 of 7 | 29 of 72 | 0 of 0 |
| The desktop app and what it shares with the web app: editor, artifacts, pages, settings | 0 of 16 | 0 of 0 | 38 of 122 |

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

## What Nexgile knows of the code: index, graph, history, search, owners, findings

| Page | Result | What was checked |
| --- | --- | --- |
| [cloud/code-graph](../../../../docs/cloud/code-graph.md) | fixed (`fb4bca349`) | Graph of mall-swarm built and compared with grep: Spring and Feign callers, MyBatis XML statements and Chinese file names; missing links repaired |
| [cloud/code-history](../../../../docs/cloud/code-history.md) | pass | Asked when and why the delete rule came in: right commit, date in the workspace's time zone, exact lines before and after, the method's first commit of 2018 checked with git log, and an honest 'no further rationale is recorded' |
| [specs/search](../../../../docs/specs/search.md) | pass | 18 searches in Chinese, English, full-width letters, emoji, excluded words, filters, SQL and HTML text in 0.3 s each: right results in both projects, a class name finds the design that links its file, opening a result lands on the section, box and page, phone 390 px, member of one project |
| [specs/code-uses](../../../../docs/specs/code-uses.md) | fixed (`fb4bca349`) | Asked as admin and viewer, on a phone too, for tables, a column, a queue, a routine that four things share, a file with 2,043 uses, Chinese words, a mistyped name and markup. The SQL in MyBatis XML files was not seen (1 use of oms_order, now 52); every one of the 951 links agrees with a word count of the files. Limit to GitHub access refuses as written. |
| [specs/code-owners](../../../../docs/specs/code-owners.md) | pass | owners set by folder, owners file read, wrong entries refused, impact report and Request review name the owner of the code and who stands in |
| [specs/unused-code](../../../../docs/specs/unused-code.md) | fixed (`a720896ae`) | Looked at 705 files of mall-swarm: list went from 135 names to 5, each compared with grep and really unused; gateway log and JaCoCo file imported, one method put back, a viewer reads without buttons |
| [specs/new-code](../../../../docs/specs/new-code.md) | fixed (`2146e7d59`) | New module of four Java files on the list two seconds after the push, files shown, document written by the agent in 100 s with every statement right, folder left out with a reason and put back, linked to a document, notices with 0 days refused and 7 saved, viewer only reads; the proposed document came as one big suggestion |
| [specs/api-callers](../../../../docs/specs/api-callers.md) | pass | Own order contract with 4 routes: both Feign callers of /sso/login found in mall-swarm and nothing else (compared with grep), gateway log imported, files with mail addresses and phone numbers refused by column, caller by hand, 5 breaking changes against the repository's file with who is touched, plan for 2.0 saved, viewer only reads |
| [specs/export-api-logs](../../../../docs/specs/export-api-logs.md) | pass | Opened /guides/api-logs from the import dialog and as a viewer: columns, days, what to leave out and queries; my gateway export made by its table was imported, and files with people were refused as it says |
| [specs/security-findings](../../../../docs/specs/security-findings.md) | pass | Twelve findings of the recovery run compared with the code: all are there, one says 'without any login' although the gateway asks for one; telling work item title refused, work item made, a viewer added by name, mail says nothing, admin sees no trace on the item, in the search or the menu, contacts named and taken back |
| [specs/removed-files](../../../../docs/specs/removed-files.md) | pass | Rule of 30 days on a source, legal deletion of an uploaded and a pushed file, list without names, places where 52 characters still stand, script refused |
| [specs/second-look](../../../../docs/specs/second-look.md) | pass | Second look on Order lifecycle service operations: 12 rules compared with OmsOrderServiceImpl and the order settings service, all right; suggestions wait in the document, a contradiction became an open point, viewer reads only |

## Knowledge: files, document systems, sources, feedback, designs in Figma, old specs

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/knowledge](../../../../docs/specs/knowledge.md) | fixed (`4faa7a18c`) | Files in every format with Chinese names, folders, labels, validity, recordings, emails, search; Chinese files now say their language |
| [specs/knowledge-sources](../../../../docs/specs/knowledge-sources.md) | pass | Both scripts of the page run with a service token: new, unchanged, changed, gone, empty folder, foreign source refused, legally deleted left out |
| [specs/sources](../../../../docs/specs/sources.md) | fixed (#1284, `855963977`) | Requirement sources from files, passages, connected documents and old specs; comment notice opened the wrong place, repaired |
| [specs/share-a-source](../../../../docs/specs/share-a-source.md) | pass | Relay share connected on the organisation's page, for all then for chosen projects, readers changed with the second yes; search finds it in MALL and not in MALOLD; project admin asked for documents (500 characters limit, changed), organisation admin shared from the question; a requirement resting on a sentence says No longer shared and comes back |
| [specs/old-specs](../../../../docs/specs/old-specs.md) | fixed (#1288, `febd84640`) | Folder with one Chinese requirements document of 2019 compared with today's documents: first run was lost when the database was away (repaired), continued with a higher amount; four differences and five statements only in the old one, all nine right, the code lines named are right; budget below the spent amount refused |
| [specs/missing-topics](../../../../docs/specs/missing-topics.md) | pass | Own topic in Chinese added, only that topic checked by the agent, answer rests on a restricted file and waited for the person, viewer reads only |
| [specs/past-versions](../../../../docs/specs/past-versions.md) | fixed (`03968f12b`) | Signature table read by the agent, by hand, CSV with bad rows, versions of connected copies, proof gone after legal deletion; picker said none behind 25 files, repaired |
| [specs/figma-frames](../../../../docs/specs/figma-frames.md) | pass | Frame pasted as a web page turns the kind; picture beside the criterion; moved frame says nothing; changed words are told as Pay now is now 下单并支付 with both pictures, on Sources to check too; deleted frame keeps its last picture; whole file and unready frame refused; viewer sees pictures |
| [specs/feedback](../../../../docs/specs/feedback.md) | pass | Public form on a phone in Chinese with wrong email, 201 characters, script text, sign-in only, rotated link, switched off; stranger and other organisation refused; inbox search and filters, bulk triage with a clash; Suggest themes, quotes, details, brief over 8 KB; case drafted by the agent, decided later/no/yes, compared, result; agent triage of a hostile message and a work item in Chinese; viewer reads only; refused file vanishes is #1291 of dev209 |
| [specs/connect-confluence](../../../../docs/specs/connect-confluence.md) | pass | Cloud and Data Center connected, Chinese spaces and pages with attachments, readers taken over, changes and deleted pages followed by sync |
| [specs/connect-figma](../../../../docs/specs/connect-figma.md) | pass | Connection by the made-up token (scopes, too much rights) from the settings; project's Figma page: wrong link, a file the account does not see, right link, file asked again, removed with the frame kept; ready-only switch refuses an unmarked frame |
| [specs/connect-google-drive](../../../../docs/specs/connect-google-drive.md) | pass | Connected with a service account file, Chinese and emoji folders, same people as in Drive, folders chosen, sync after change, withdrawn when gone |
| [specs/connect-notion](../../../../docs/specs/connect-notion.md) | pass | Notebook connected, pages and a database with Chinese titles copied, readers chosen by hand, change and removal followed |
| [specs/connect-relay](../../../../docs/specs/connect-relay.md) | pass | Own relay from source: pairing once, code reused refused, unreadable source named, pause, resume, out of contact, removed with its copies, refused afterwards |
| [specs/connect-sharepoint](../../../../docs/specs/connect-sharepoint.md) | pass | Manual site connected, sensitivity labels mapped, readers taken over, versions and removed files followed, wrong credential refused with a clear text |
| [specs/connect-slack](../../../../docs/specs/connect-slack.md) | pass | Group chat connected, a Chinese thread saved as knowledge, its readers are the members of the channel, deleted message followed |
| [specs/connect-teams](../../../../docs/specs/connect-teams.md) | pass | Team connected, a thread saved into the project, copy withdrawn and deleted when it was gone there, bot answers |

## Reading existing code: reverse engineering, features, rules and their evidence

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/recovery-runs](../../../../docs/specs/recovery-runs.md) | pass | One run of 391 files in 39 minutes for 1.40 dollars, 28 documents created and compared, what is in no area, a second plan with areas along the code owners, filter by owner, plan discarded, area left out with a reason, renamed area with markup |
| [specs/features](../../../../docs/specs/features.md) | pass | Spec linked to two features, five proposed rule changes compared with the code and accepted, one dismissed, one linked by hand; marks and new wording on the phone, Connected tab and graph; tree with keys, drag, filter, views; Chinese title without a name, double click, rename; feature retired with approval, brought back; viewer sees no buttons |
| [specs/rule-checks](../../../../docs/specs/rule-checks.md) | pass | Rules sent to Chen Yu and Li Qiang, answered on phone and with keys 1 to 4, two people needed, disagreement became an open point, software-changed question answered, 6 rules passed on to Zhang Min; viewers not offered; reminder mail not waited for |
| [specs/feature-rechecks](../../../../docs/specs/feature-rechecks.md) | fixed (`c4f1aa6fd`) | Three looks after real pushes: a renamed variable keeps 8 rules, a new limit gives a changed rule and a deleted service a gone one, a comment costs nothing; new wording suggested and accepted, answered with the keyboard, viewer without buttons; the link opened the document but not the suggestion |
| [specs/oddities](../../../../docs/specs/oddities.md) | pass | Find oddities read mall-swarm: 12 of 12 findings hold in the code; one kept until 2027-06-30 with a planned test, one dismissed, one decided, and the list filters by state |
| [specs/feature-flags](../../../../docs/specs/feature-flags.md) | pass | Imported a list of flags with a Chinese name twice (Chinese headings refused with the reason, an unknown state kept as not known), the changed view, search, viewer and phone looked at; mall-swarm reads none of them and the page says so |
| [specs/config-tables](../../../../docs/specs/config-tables.md) | pass | tables imported from CSV and Excel, five refused files, phone numbers and keys left out, a row as a source, a newer export asks to check, removed, tables found in the code |
| [specs/measurements](../../../../docs/specs/measurements.md) | pass | Imported a November with Singles' Day and a slower December with Chinese names, nine wrong files refused, targets with margins suggested, accepted and checked again after the second month; viewer, phone, own numbers worked out by hand |
| [specs/quality-targets](../../../../docs/specs/quality-targets.md) | pass | Web shop questions answered in the window and by the agent on cards, vague words and wrong numbers refused, own question added, one changed, hidden and taken back, Checks tab names targets without proof; viewer reads the questions only |
| [specs/open-points](../../../../docs/specs/open-points.md) | pass | every kind of point accepted, decided, confirmed, wrong with suggested changes and a follow-up, rule kept, bug filed from a rule, questions kept as assumptions, dates, links, phone |

## Replacing an old system: batch jobs, lost programs, parity, data, switch-over

| Page | Result | What was checked |
| --- | --- | --- |
| [specs/parity](../../../../docs/specs/parity.md) | pass | All 477 rules of 40 features decided on screen: agent run, pairs, by hand, split, dropped by a second person, proofs, CSV, Word, PDF, viewer, phone; only a role on one side was not tried |
| [cloud/database-export](../../../../docs/cloud/database-export.md) | pass | MySQL 8.4 export with 76 tables by the documented rights and command, import, version 2, triggers, damaged files refused, agent cites the trigger with file and line |
