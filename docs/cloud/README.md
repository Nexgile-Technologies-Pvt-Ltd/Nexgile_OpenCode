# Cloud guides

Every guide for the cloud product — platform-api and the web app — in one place. These pages are for the person who uses Nexgile Code and for the one who runs it. Each is grouped by what it is about; within a group they read in a sensible order. The machine-readable list of what each feature needs is [`../cloud-features.md`](../cloud-features.md); the order in which to turn on the switches is in [switches.md](switches.md), and how they work in [feature-flags.md](feature-flags.md) and [`../runbooks/kill-switches.md`](../runbooks/kill-switches.md).

## Getting started

- [Home: the first page of an organisation](home.md)
- [Setting an organisation up](setup.md)
- [Organisations, members and roles](organisations-and-roles.md)
- [Who may do what, and what it may cost](company-control.md): the guide that the app shows for budgets, roles, groups, rule sets, and everybody's own pages
- [Roles and rights](roles.md)
- [Who sees which repository](repository-rights.md)
- [Organisation settings](organisation-settings.md)
- [Organisation AI settings](organisation-ai.md)
- [Supported browsers](supported-browsers.md)
- [Go on without our cloud service](leaving.md): what is in the export of an organisation, and what takes it
- [On a phone, by voice and in other languages: what an administrator decides](phone-voice-languages.md)
- [On your phone: the app, and messages while it is closed](on-the-phone.md)
- [Phone apps in a workspace](phone-apps.md)

## Signing in and identity

- [Sign-in and sessions](sign-in.md)
- [Signing in to the web app](signing-in.md)
- [Sign in to your cloud without a saved key](cloud-sign-in.md)
- [Single sign-on](single-sign-on.md)
- [Single sign-on with Microsoft Entra ID](single-sign-on-entra-id.md)
- [Single sign-on with Google Workspace](single-sign-on-google-workspace.md)
- [Single sign-on with Okta](single-sign-on-okta.md)
- [What ends by itself](what-ends.md)
- [Browser sign-ins for the whole organisation](browser-sign-ins.md)
- [Sign-in only from your addresses](allowed-addresses.md)
- [Each person signs in to a source with their own account](personal-sign-ins.md)
- [The company's directory](directory.md)

## Working in Cowork

- [What is new in Cowork](what-is-new-in-cowork.md): the guide that the app shows under Help
- [All work: one list of every chat and thread](all-work.md)
- [Talk with the agent](talk-with-the-agent.md)
- [Share one chat, to read or to work in](share-a-chat.md)
- [Move a chat between the computer and the cloud](move-a-chat.md)
- [Let a chat in the cloud use a folder of your own computer](../desktop/share-a-folder.md)
- [When a file of the app breaks](../desktop/files-that-break.md)
- [Look back at a chat](look-back.md)
- [Tidy the memory](tidy-memory.md)
- [Dictation](dictation.md)
- [Workstreams that live in a channel](workstreams-in-chat.md)
- [Goals of a workstream](workstream-goals.md)
- [Published creations](published-creations.md)

## Tasks and threads from outside

- [Work that starts by itself](automations.md): the guide that the app shows
- [Start a task from outside](start-a-task.md)
- [Threads that start outside the app](threads-from-outside.md)
- [Start and follow threads from another AI tool](threads-from-other-tools.md)
- [Give Cowork a task from a script](api-threads.md)
- [Scheduled tasks in the cloud](scheduled-tasks.md)
- [Limits of a scheduled task](task-limits.md)

## Workspaces and runners

- [Workspaces and runners](workspaces-and-runners.md)
- [Working in a workspace](working-in-a-workspace.md)
- [Connecting a repository and working in a cloud workspace](connect-a-repository.md)
- [Databases beside a workspace](databases-in-a-workspace.md)
- [Docker and system packages in a workspace](docker-in-a-workspace.md)
- [SSH into a workspace, and its ports](ssh.md)
- [The screen of a workspace](screen.md)
- [VS Code in the browser](web-editor.md)
- [The terminal and the Browser panel in the web app](browser-and-terminal.md)
- [Files in the browser](files-in-the-browser.md)
- [Features in the browser](features-in-the-browser.md)
- [Let workspaces use systems in your own network](inner-systems.md)
- [Runner control channel](runner-control-channel.md)
- [Runner gateway](runner-gateway.md)
- [Runner hosting](runner-hosting.md)
- [Environments that are built ahead](environments.md)
- [What a workspace runs on](workspace-machines.md), for administrators
- [Machines of your own](own-machines.md)
- [Preview addresses](previews.md)

## Code, repositories and reviews

- [Code index](code-index.md)
- [The code index on the platform](code-index-on-the-platform.md)
- [Code graph](code-graph.md)
- [History of lines](code-history.md)
- [Suggestions while somebody types](code-completion.md)
- [Searches of a whole repository](code-searches.md)
- [Uploading code that is in no Git repository](code-upload.md)
- [Searches for slow places, unused code, missing tests and barriers](quality-searches.md)
- [New code against public code](public-code-check.md)
- [The wiki of a repository](repository-wiki.md)
- [Read a pull request](read-pull-requests.md)
- [Ask, comment and approve on the page of a pull request](review-pull-requests.md)
- [Automatic review of pull requests](automatic-review.md)
- [Approving small pull requests by a rule](approval-rules.md)
- [Commands in the comments of pull requests](pull-request-commands.md)
- [The team's template for pull requests](pull-request-templates.md)
- [A large change as a stack of pull requests](stacked-pull-requests.md)
- [Signed commits](signed-commits.md)
- [Change a page by hand](page-edits.md)

## Git and source connections

- [The GitHub App](github-app.md)
- [Connect GitLab to Nexgile](gitlab.md)
- [Connect Bitbucket to Nexgile](bitbucket.md)
- [Connect a Bitbucket Data Center server to Nexgile](bitbucket-server.md)
- [Connect Azure DevOps to Nexgile](azure-devops.md)
- [GitLab and other Git hosts](git-hosts.md)
- [Connect another Git server to Nexgile](git-server.md)
- [Connect a Git server in your own network to Nexgile](git-relay.md)
- [Sources in the cloud](sources.md)

## Security

- [Security of the web app](security.md)
- [Security findings of the code](security-findings.md)
- [Attack tests on a running app](attack-tests.md)
- [Findings of other scanners, and their repair in groups](other-scanners.md)
- [The audit log](audit-log.md)
- [Secrets and keys](secrets-and-keys.md)
- [Secrets of your own](personal-secrets.md)
- [Message rules: what may go to a model](message-rules.md)
- [Sets of rules](rule-sets.md)
- [Are we affected?](are-we-affected.md)

## The company map

- [The company map](company-map.md)
- [From nothing to the first answer with the company map](company-map-begin.md)
- [Run the company map: the switches, for whom, and what to watch](company-map-run.md)
- [Find, read, decide and write in the company map](company-map-entries.md)
- [Ask: one line for everybody](company-map-ask.md)
- [The company map as a graph](company-map-graph.md)
- [The sources of the company map](company-map-sources.md)
- [Notes and terms in the company map](company-map-notes.md)
- [Bring in a model that the company has](company-map-models.md)
- [The same things in several systems](company-map-same-things.md)
- [Versions of the company map](company-map-versions.md)
- [Watch a number of the company map](company-map-watched-numbers.md)
- [The company map for programs](company-map-as-code.md)
- [Ask the company map from another AI tool](company-map-from-other-tools.md)
- [When a source changes](company-map-changes.md)
- [How right the company map is](company-map-quality.md)
- ["This is wrong" becomes a better map](company-map-wrong-answers.md)
- [The words of the company map](company-map-words.md)
- [Keys that are written differently](company-map-keys.md)

## Data and databases

- [Database](database.md)
- [Exporting the definitions of a database](database-export.md)
- [Databases that a chat can ask](data-connections.md)
- [Questions about data](data-questions.md)
- [One question over several sources](questions-over-several-sources.md)
- [Who sees which rows of a database](data-rows.md)
- [Object storage](object-storage.md)

## Connections: chat and AI

- [Connect Slack to Cowork](slack.md)
- [Connect Microsoft Teams to Cowork](teams.md)
- [Chat programs](chat-programs.md)
- [AI connections in the cloud](ai-connections.md)
- [OAuth for MCP clients and the desktop app](oauth.md)

## Alerts, incidents and tickets

- [Alerts and incidents](alerts-and-incidents.md)
- [Agents in tickets](agents-in-tickets.md)

## Limits, budgets and usage

- [Limits](limits.md)
- [Limits under load](limits-under-load.md)
- [Budgets in money](budgets.md)
- [Capacity and cost](capacity-and-cost.md)
- [Usage, plans and quotas](usage-and-quotas.md)
- [Billing](billing.md)
- [Numbers that show whether it helps](benefit.md)

## Notifications and the API

- [Notifications](notifications.md)
- [Notifications and API tokens](notifications-and-tokens.md)
- [API tokens](api-tokens.md)
- [REST API conventions](rest-api.md)
- [Settings through the API](settings-api.md)

## Settings and feature flags

- [Settings as code](settings-as-code.md)
- [The switches of Cowork: which one first, for whom, and what to watch](switches.md)
- [Feature flags and kill switches](feature-flags.md)
- [A proposal: which switches to turn on first](switches-to-turn-on.md)

## Platform, infrastructure and operations

- [platform-api](platform-api.md)
- [Cloud infrastructure](infrastructure.md)
- [Deploying the cloud services and the web app](deploy.md)
- [Staging on Fly.io](fly.md)
- [Local development stack for the cloud products](local-stack.md)
- [Observability conventions for the cloud and specs services](observability.md)
- [Service-level objectives for the cloud and specs services](slo.md)
- [Backups and disaster recovery](backups.md)
- [An installation for one customer (CTL-10)](single-customer.md)

## More guides

- [Exporting what was set up in ServiceNow, Power Platform and SAP](platform-exports.md)

---
_This index is kept by LST-6 (#2406). When a guide is added under `docs/cloud/`, add its line here._
