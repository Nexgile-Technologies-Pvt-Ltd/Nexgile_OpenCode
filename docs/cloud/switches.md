# The switches of Cowork: which one first, for whom, and what to watch

For whoever runs Nexgile and decides what people get. Everything new in Cowork came with a switch that is off. This page is a proposal for the order in which
to turn them on: nothing of it has happened by itself. What the parts are, in words for everybody, stands in
[What is new in Cowork](what-is-new-in-cowork.md). How a switch works stands in [Feature flags and kill switches](feature-flags.md).

## How to turn one on

1. **For our own organisation first.** Two people use it for a week, for work that they have to do anyway.
2. **Look at what the last column names**, and at the cost of the week under **Settings**, **Usage and plan**.
3. **For two or three organisations that asked for it**, for two weeks. Tell them which page is new, with the address of its guide.
4. **For everybody.**

```sh
bun run admin flags list                                                                                    # what is on, and for whom
bun run admin flags set cloud.pull_request_page --allow-org <slug> --reason "<why>" --operator <address>   # for one organisation
bun run admin flags set cloud.pull_request_page --percent 100 --reason "<why>" --operator <address>        # for everybody
bun run admin flags kill cloud.pull_request_page --reason "<why>" --operator <address>                     # off for everybody, within seconds
```

Nothing that people wrote, set or connected goes away when a switch goes off. What exactly happens then, switch by switch:
[the runbook of the switches](../runbooks/kill-switches.md).

**Turn on a few together, and not all at once.** When two parts are new in the same week, nobody can say which one the cost came from. The groups below are in an order, and so are
the lines of each group. "Needs" names what has to be there before.

## 1. What only shows, or helps with writing

Nobody outside is reached, nothing starts by itself, and the cost of a model is small or none. One week for our own team, then everybody.

| Switch | What people get | Needs | For whom first | What to watch |
| --- | --- | --- | --- | --- |
| [`cloud.pull_request_page`](../runbooks/kill-switches.md#cloudpull_request_page) | [Pull requests in Cowork](read-pull-requests.md): the list, and a page that reads, explains, comments, approves | nothing | everybody in our team who reviews code | a pull request that somebody may not open at their Git host must not open here either; a review must go out once, and in the name of its person |
| [`cloud.person_budgets`](../runbooks/kill-switches.md#cloudperson_budgets) | [Budgets in money](budgets.md) for the organisation, its groups and each person | prices for the models of the organisation | our team, and then **every organisation that gets group 2 or 3**: a budget has to be there before work starts by itself | work that stops although money is left; `usage_budget_gaps_total`, which should not go up |
| [`cloud.push`](../runbooks/kill-switches.md#cloudpush) | [Messages on a phone or computer](on-the-phone.md) while the app is closed | the server reaches the push services of the browsers over HTTPS | everybody in our team with a phone | `push_sends_total{result="refused"}`; people who turn all kinds off, because they got too many |
| [`cloud.handoff`](../runbooks/kill-switches.md#cloudhandoff) | [One list of all work](all-work.md), and [a chat that moves](move-a-chat.md) between the computer and the cloud | the new desktop app for the move | people who use the desktop app and the cloud | a chat that arrives in another state than it left; disks of workspaces that fill up |
| [`cloud.prompt_hints`](../runbooks/kill-switches.md#cloudprompt_hints) | A line that says [what a first message leaves out](working-in-a-workspace.md) | nothing | everybody, above all people who are new | what people say about it. Each one can end it with **Do not show again**, and nobody counts that |
| [`cloud.folder_download`](../runbooks/kill-switches.md#cloudfolder_download) | [A folder as one .zip file](files-in-the-browser.md#large-files) | object storage, as for every large file | everybody whose agents write files: reports, tables, pictures | downloads that fail in the middle; folders that are refused as too large |
| [`cloud.look_back`](../runbooks/kill-switches.md#cloudlook_back) | [Look back at a chat](look-back.md): time, cost, what went wrong, what to do better | an AI connection, for the sentences and the proposals | people who lead a workstream | the cost, which is at most 3 percent of that of the chat; proposals that nobody takes over |
| [`cloud.memory_tidy`](../runbooks/kill-switches.md#cloudmemory_tidy) | [A look through the notes](tidy-memory.md) of a memory | nothing | owners of a workstream that is older than a month | a note that was taken away and then missed: it can be brought back for 30 days |
| [`cloud.page_edits`](../runbooks/kill-switches.md#cloudpage_edits) | [A page changed by hand](page-edits.md) in the Browser panel | nothing | designers, and whoever writes the texts of a page | an agent that writes something else into the code than what was shown |
| [`cloud.dictation_languages`](../runbooks/kill-switches.md#clouddictation_languages) | [Dictation](dictation.md) in one's own language, in every long field | a speech service under **Settings**, **AI**, or the browser's own | people who do not work in English, and people on a phone | minutes of speech under **Usage**; speech that goes to a service which the organisation did not choose |
| [`cloud.languages`](../runbooks/kill-switches.md#cloudlanguages) | [The app in other languages](phone-voice-languages.md) | nothing; a machine translated all of it, and no person has read it yet | our own team, where somebody who grew up with German reads it; then everybody at once, because an invitation is read before one belongs to an organisation | what people report as wrong words; Specs and Studio stay in English |
| [`cloud.adoption_numbers`](../runbooks/kill-switches.md#cloudadoption_numbers) | [Numbers that show whether it helps](benefit.md) | connected repositories in which agents work | Owners and Admins of our own organisation | how often it asks the Git host at night. The first count goes back two months, so nothing is lost by waiting |

## 2. Doors: work that starts outside the app

Each one leads to the same way in, with the rights of a person and the same limits. `cloud.start_outside` goes first: most of this group needs it.

| Switch | What people get | Needs | For whom first | What to watch |
| --- | --- | --- | --- | --- |
| [`cloud.start_outside`](../runbooks/kill-switches.md#cloudstart_outside) | [Threads that start outside the app](threads-from-outside.md): the [API](api-threads.md), [other AI tools](threads-from-other-tools.md), and every agent that repairs a finding | `cloud.person_budgets`, or a day limit for agents | our own team, for two weeks | threads that nobody asked for; how many start in an hour. When all runs of agents are the trouble, `cloud.tasks.start` stops them |
| [`cloud.terminal_program`](../runbooks/kill-switches.md#cloudterminal_program) | [The terminal program](../terminal/cloud.md) and its sign-in with a code | the first release that has the program | developers of our team | sign-ins with a code that somebody did not begin themselves |
| [`cloud.comment_commands`](../runbooks/kill-switches.md#cloudcomment_commands) | [Commands in the comments of pull requests](pull-request-commands.md) | `cloud.start_outside` | one repository of our own | answers that fill a pull request; commands of people without the right to push, which must get no thread |
| [`cloud.task_starts`](../runbooks/kill-switches.md#cloudtask_starts) | [Scheduled tasks that a message starts](start-a-task.md) | nothing | our own build system | the queue of messages, and a tool that sends the same one again and again |
| [`cloud.ticket_agents`](../runbooks/kill-switches.md#cloudticket_agents) | [Agents in tickets](agents-in-tickets.md) | `cloud.start_outside`, a tracker that Specs follows | one project of our own | comments of an agent that answer another program, and tickets that start more than one thread |
| [`cloud.chat_programs`](../runbooks/kill-switches.md#cloudchat_programs) | [Cowork in Slack and Microsoft Teams](chat-programs.md) | `cloud.start_outside`, our registered bot for each program ([#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294)) | one channel of our team, then a customer who asked | what a channel shows to people who may not see the repository; the card that links an account |
| [`cloud.incident_agent`](../runbooks/kill-switches.md#cloudincident_agent) | [An agent that looks into an alarm](alerts-and-incidents.md) | `cloud.start_outside`, alarms of a Specs project | one service of our own, only reading, without the repair | the cost of a night with many alarms; a report that names the wrong cause |

## 3. Agents that read, write and check by themselves

They use a model without anybody asking. So each of them has a limit in money of its own on its page: set it before the switch goes on, and look at it after the first week.

| Switch | What people get | Needs | For whom first | What to watch |
| --- | --- | --- | --- | --- |
| [`cloud.auto_review`](../runbooks/kill-switches.md#cloudauto_review) | [The automatic review of pull requests](automatic-review.md) | an AI connection, and a limit for each month | two repositories of our own with many pull requests | cost for each pull request; the share of comments that people mark as wrong or leave without an answer |
| [`cloud.platform_code_index`](../runbooks/kill-switches.md#cloudplatform_code_index) | [The code index on the platform](code-index-on-the-platform.md): answers about code without a workspace | machines without people, and a place for its files | repositories that many people ask about | `hosted_code_builds_total`; whether its machines take the places of people |
| [`cloud.repository_wiki`](../runbooks/kill-switches.md#cloudrepository_wiki) | [A wiki for each repository](repository-wiki.md) | an AI connection, and a limit for each month | three repositories that new people have to learn | pages that say what is not in the code: every sentence has its lines beside it |
| [`cloud.findings`](../runbooks/kill-switches.md#cloudfindings) | [The page Security](security-findings.md), [other scanners](other-scanners.md) and [Are we affected?](are-we-affected.md) | `cloud.start_outside`, for its repairs | whoever looks after security in our team | who sees a finding: only people who may read its repository |
| [`cloud.weakness_search`](../runbooks/kill-switches.md#cloudweakness_search) | [Searches of a whole repository](code-searches.md) | `cloud.findings`, a limit for each search | one repository of middle size, by hand, before any schedule | cost against what the page said before; findings that a person closes as wrong |
| [`cloud.public_code_check`](../runbooks/kill-switches.md#cloudpublic_code_check) | [New code against public code](public-code-check.md) | a set of fingerprints, and an administrator who turns it on and looks at the rule for each kind of licence | an organisation that gives its code to customers | pull requests that wait although the code is their own |
| [`cloud.workstream_goal`](../runbooks/kill-switches.md#cloudworkstream_goal) | [A goal of a workstream that is a number](workstream-goals.md) | the newest runner image, and a limit for each week | one workstream with a number that a command can measure | hours of machines: a round wakes a workspace that sleeps |
| [`cloud.stacked_prs`](../runbooks/kill-switches.md#cloudstacked_prs) | [A large change as a stack of pull requests](stacked-pull-requests.md) | the newest runner image | whoever reviews changes of more than 1,000 lines | a part that is merged before the one below it, which must never happen |
| [`cloud.code_completion`](../runbooks/kill-switches.md#cloudcode_completion) | [Suggestions while somebody types](code-completion.md) | a small, fast model in the AI connection | people who write code in the app's own editor | how many suggestions are taken, against what they cost |
| [`cloud.voice_talk`](../runbooks/kill-switches.md#cloudvoice_talk) | [Talk with the agent](talk-with-the-agent.md) | `cloud.dictation_languages`, `cloud.handoff`, `cloud.start_outside`, a speech service | people who are on the way a lot | minutes for each person and day; a deed without a clear yes, which must never happen |
| [`cloud.data_agent`](../runbooks/kill-switches.md#clouddata_agent) | [Databases that a chat can ask](data-connections.md) | an account in the database that only reads | one database with numbers that nobody has to hide | the limits of a question, in the warehouse's own bill; columns that should be hidden |
| [`cloud.company_map`](../runbooks/kill-switches.md#cloudcompany_map) | [The company map](company-map.md) | `cloud.data_agent`, and the order of [its own page](company-map-run.md) | one department that asks the same questions every week | what [its own page](company-map-run.md) names |

## 4. The machine, and what people show each other

These need something of whoever runs the platform: room on the hosts, a domain, or a new runner image. Ask there first.

| Switch | What people get | Needs | For whom first | What to watch |
| --- | --- | --- | --- | --- |
| [`cloud.previews`](../runbooks/kill-switches.md#cloudpreviews) | [Preview addresses](previews.md) for an app that runs in a workspace | a domain of its own with a certificate, `PLATFORM_PREVIEWS_ADDRESS` | one organisation, before the other lines that need the domain | `platform_previews_open`, `platform_previews_bytes_total`; an address must open for nobody outside the organisation |
| [`cloud.containers`](../runbooks/kill-switches.md#cloudcontainers) | [Docker in a workspace](docker-in-a-workspace.md) | machines with x86-64, and room on their disks | people whose tests need Docker | memory and disk; the one thing that must never happen is a container outside its engine: then it goes off for everybody at once |
| [`cloud.side_services`](../runbooks/kill-switches.md#cloudside_services) | [Databases beside a workspace](databases-in-a-workspace.md), without Docker | the newest runner image | people whose tests need PostgreSQL, MySQL or Redis only | memory that the rest of the workspace needs |
| [`cloud.environments`](../runbooks/kill-switches.md#cloudenvironments) | [Environments that are built ahead](environments.md) | room for the copies of disks | one repository whose first start takes many minutes | minutes until a new workspace is ready, before and after; places that builds take at night |
| [`cloud.thread_machines`](../runbooks/kill-switches.md#cloudthread_machines) | [Threads on machines of their own](workspaces-and-runners.md) | `RUNNER_HOUR_PRICES_USD`, so that people see what a thread costs, and the newest runner image | one workstream with many threads at the same time | `runner_provider_errors_total`; each such machine costs what a workspace costs |
| [`cloud.desktop_screen`](../runbooks/kill-switches.md#clouddesktop_screen) | [The screen of a workspace](screen.md), for programs that are no web page | the newest runner image | people who build a desktop program | memory; a program that uses the screen for something else than work |
| [`cloud.web_editor`](../runbooks/kill-switches.md#cloudweb_editor) | [VS Code in the browser](web-editor.md) | the domain of `cloud.previews`, whose switch can stay off | developers who do not work in our own editor | `web_editor.start` with `no_memory`; notices about the security of the editor and of extensions |
| [`cloud.published_creations`](../runbooks/kill-switches.md#cloudpublished_creations) | [Creations with an address](published-creations.md) | nothing | one organisation, without **Everybody with the link** | who can open a page; rows that visitors write |
| [`cloud.shared_chats`](../runbooks/kill-switches.md#cloudshared_chats) | [Share one chat](share-a-chat.md) | nothing | whoever explains their work to people without a place in the workspace | a secret in a shared chat, which must never stand there |
| [`cloud.tunnels`](../runbooks/kill-switches.md#cloudtunnels) | [SSH into a workspace, and its ports](ssh.md) | `cloud.terminal_program` | developers who work with an editor on their computer | `tunnel_lines_open`, `tunnel_bytes_total` |
| [`cloud.local_folder`](../runbooks/kill-switches.md#cloudlocal_folder) | [Folders of one's own computer](../desktop/share-a-folder.md) in a chat of the cloud | the new desktop app, and an administrator who allows it | two or three people who know what they share | `computer_lines_open`; a chat must never reach what its person did not open |

## 5. When a company asks for it

They decide who may do what, or connect our cloud with a customer's own systems. None is needed to begin. Turn one on for the organisation that asks, together with somebody from there, because a wrong setting can keep people out or let them see too much.

| Switch | What people get | Needs | For whom first | What to watch |
| --- | --- | --- | --- | --- |
| [`cloud.own_roles`](../runbooks/kill-switches.md#cloudown_roles) | [Roles that an organisation makes itself](roles.md) | workspaces that started with a runner image from after 31 December 2026 | an organisation with a works council or a security office | `authz_denied_total` goes up there: people are refused what they may do |
| [`cloud.rule_sets`](../runbooks/kill-switches.md#cloudrule_sets) | [Sets of rules](rule-sets.md) | nothing | an organisation with two kinds of repositories, such as secret ones and others | work that stops because two sets meet: the strictest counts |
| [`cloud.message_rules`](../runbooks/kill-switches.md#cloudmessage_rules) | [Rules for what may go to a model](message-rules.md) | nothing | an organisation with personal data; the rule only writes down first | how often a rule speaks, before it refuses anything |
| [`cloud.plugin_rules`](../runbooks/kill-switches.md#cloudplugin_rules) | [Rules for plugins](plugin-rules.md) | nothing | an organisation that takes over each version by hand | agents that miss a plugin which they had |
| [`cloud.repository_rights`](../runbooks/kill-switches.md#cloudrepository_rights) | [Who sees which repository](repository-rights.md) | an account of each person at the Git host | an organisation in which not everybody may read all code | workspaces that close for people who may read the repository |
| [`cloud.personal_sign_ins`](../runbooks/kill-switches.md#cloudpersonal_sign_ins) | [Each person signs in to a source](personal-sign-ins.md) | our own clients at Google, Microsoft and Slack ([#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294)) | one source, such as the tracker | a call that goes out as somebody else, which must never happen |
| [`cloud.personal_secrets`](../runbooks/kill-switches.md#cloudpersonal_secrets) | [Secrets of one person](personal-secrets.md) in a shared workspace | workspaces that were started again since the feature came | a workspace in which several people have keys of their own | a value in a result, a log or a record, where it must be hidden |
| [`cloud.org_sign_ins`](../runbooks/kill-switches.md#cloudorg_sign_ins) | [Browser sign-ins for the whole organisation](browser-sign-ins.md) | test environments in the project file | one test environment with a made-up account | accounts that lock themselves, because signing in again fails too often |
| [`cloud.identity_tokens`](../runbooks/kill-switches.md#cloudidentity_tokens) | [Sign in to a cloud without a saved key](cloud-sign-in.md) | `PLATFORM_PUBLIC_URL` or `PLATFORM_IDENTITY_ISSUER` that the customer's cloud can read | one repository with a role that only reads | refusals in the customer's own cloud; what the role there allows |
| [`cloud.settings_api`](../runbooks/kill-switches.md#cloudsettings_api) | [Settings as code](settings-as-code.md) and [through the API](settings-api.md) | nothing | an administrator who already keeps other systems that way | a setting that is changed by hand and by code in turn |
| [`cloud.signed_commits`](../runbooks/kill-switches.md#cloudsigned_commits) | [Signed commits](signed-commits.md) | nothing | an organisation whose Git host asks for signatures | commits that fail because their signature cannot be made |
| [`cloud.person_commits`](../runbooks/kill-switches.md#cloudperson_commits) | [Commits in the person's name](github-app.md#whose-name-stands-on-commits) | an account of each person at the Git host | an organisation that has to show who wrote what | an access of a person that is used outside their own work |
| [`cloud.ip_list`](../runbooks/kill-switches.md#cloudip_list) | [Sign-in only from certain addresses](allowed-addresses.md) | **You are at** on the page shows the address of the person, not that of our proxy | an organisation with one address for its office and its VPN | people who are refused although they stand in the list; watch for a week first, which the page offers |
| [`cloud.customer_keys`](../runbooks/kill-switches.md#cloudcustomer_keys) | [An own key for the data](customer-keys.md) | `PLATFORM_IDENTITY_ISSUER` that the customer's cloud can read, and the steps on [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294) | an organisation that has asked for it in writing: whoever loses the key loses the data | the watch of the key, which locks an organisation whose key does not answer |
| [`cloud.private_network`](../runbooks/kill-switches.md#cloudprivate_network) | [Systems in a company's own network](inner-systems.md) | `specs.knowledge_relay`, `specs.knowledge_connections`, a relay of the customer | one package server | `relay_tunnels_open`, `relay_tunnel_bytes_total` |
| [`cloud.git_relay`](../runbooks/kill-switches.md#cloudgit_relay) | [A Git server in a company's own network](git-relay.md) | `specs.knowledge_relay`, `specs.knowledge_connections`, a relay of the customer | one repository of a customer | `relay_orders_total{kind=~"git.*"}`; the time that a clone takes |
| [`cloud.own_machines`](../runbooks/kill-switches.md#cloudown_machines) | [Machines of one's own](own-machines.md) | a machine on which the customer may install a program | one repository whose code may not leave the company | `own_machines_connected`, `own_machine_calls_total{result="failed"}` |
| [`cloud.phone_emulator`](../runbooks/kill-switches.md#cloudphone_emulator) | [Phone apps](phone-apps.md) in a workspace | machines with `/dev/kvm`, which our cloud does not give: in practice `cloud.own_machines`; workspaces of 8 GB or more | an organisation that has such a machine and builds an Android app | memory and disk of that machine |
| [`cloud.gpu_size`](../runbooks/kill-switches.md#cloudgpu_size) | [A machine with a graphics card](workspaces-and-runners.md) | nodes with a card, `RUNNER_K8S_GPU_CARD`, and the size in the plan | an organisation that pays for it | hours: it costs many times what the other sizes do |
| [`cloud.auto_approve`](../runbooks/kill-switches.md#cloudauto_approve) | [Approving small pull requests by a rule](approval-rules.md) | `cloud.auto_review`, which has run for a month | one repository of our own; the rule only watches for 14 days | each line of its record: would a person have approved this? |
| [`cloud.attack_tests`](../runbooks/kill-switches.md#cloudattack_tests) | [Attack tests on a running app](attack-tests.md) | `cloud.findings`, an address that the organisation has proven to own | our own test system, never one that customers use | an address outside the agreement, which must never be reached |

## Not one of these

- `cloud.beta_allowlist` closes the sign-up to people on a list. It is for a beta, and stays off when everybody may sign up.
- **The switches that are on already**, such as `cloud.ai` or `cloud.terminal`, are there to turn something off in an emergency: [the runbook](../runbooks/kill-switches.md).
- **The parts of Specs and of Studio** have switches of their own, and [an organisation turns on most parts of Studio itself](../agents/new-parts.md).

Whoever adds a switch to Cowork that is off gives it a line here: `apps/platform-api/src/flags/__tests__/switches-page.test.ts` fails without it.
