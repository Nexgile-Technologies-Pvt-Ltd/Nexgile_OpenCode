# Start a task from outside

A [scheduled task](scheduled-tasks.md) of a cloud workspace can also be started by a message (AUT-1, #2348), and by what happens in the tools of a
team: see [Triggers](#triggers). **[Only when](#only-when)** looks at each of them before a run begins. Each task can have an address of its own. Whatever can send a request to a web address, a build, a form, a monitor or a script, starts the task
with it, and the run gets what the message said. A workspace that sleeps wakes up for it.

This is behind the switch `cloud.task_starts`, off until the test walk of
[#2299](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2299)
([the runbook](../runbooks/kill-switches.md#cloudtask_starts)). While it is off, a task looks and works as before, and every
address answers 403. The desktop app has no address: nobody can reach a computer behind its router from outside.

The tools of a team were tried with made-up services so far, which send, answer and refuse as the documents of each vendor say, not yet with
a real account. The steps for that are in [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).

## Make an address

The owner of the workspace, who also makes and changes its tasks, makes the address on the task's page. It is shown once:

```
https://app.example.com/api/v1/starts/nxs_AbCd…
```

- **It is a secret.** Whoever has it can start this task, and nothing else. Keep it where the tool keeps its secrets, never in a
  repository. Only a hash of it is stored; the page shows its last four letters, to tell two of them apart.
- **A new address ends the old one at once.** Somebody who opens the old one gets the same answer as for an address that never was.
- **Its runs have the rights of who made it.** They run as a run of the schedule does: with the permission mode, the approvals and
  the limits of the task, and what is done counts as done for that person. When they may not start tasks in this workspace any
  more, the messages wait, and the page says so. Whoever makes a new address takes them over.
- **It has [limits](task-limits.md):** at first 6 runs in an hour, 20 in a day, 2 US dollars for a run and 60 for a month. A message above them is
  skipped, or waits, as you choose, and you hear of it.
- **A task that is switched off** takes no messages: the sender gets 409.

## Send a message

`POST` to the address, with up to 256 KB of JSON, of the fields of a form, or of text. No message at all is fine too: the task starts
with nothing in it.

```sh
curl "$TASK_ADDRESS" -H 'Content-Type: application/json' -H 'Idempotency-Key: build-1234' \
  -d '{"title": "Checkout answers 500", "alert": {"severity": "high"}}'
```

The answer comes at once, `202 {"number": 41, "repeated": false}`. The run starts as soon as the workspace is awake, and its card
says "started by a message to its address".

| Answer | When |
| --- | --- |
| 202 | It was taken. `number` counts the messages of the task. `repeated: true`: this one came before, and starts nothing again. `skipped: true`: a [limit of the task](task-limits.md) is reached, so it starts nothing |
| 400 `bad_request` | It is not valid JSON, or not text in the character set that it names |
| 401 `unauthenticated` | The address asks for a [signature](#ask-for-a-signature). `details.reason`: `signature_missing`, `signature_wrong` or `signature_old` |
| 403 `feature_disabled` | Starts from outside are switched off |
| 403 `org_suspended`, `own_key_refused` | The organisation is suspended, or its [own key](customer-keys.md) does not open its data. Nothing is kept of the message: send it again later |
| 404 `not_found` | No such address. The same for one that was replaced, for one of a deleted task, and for one that never was |
| 409 `task_off` | The task is switched off |
| 413 `payload_too_large` | It has more than 256 KB |
| 415 `unsupported_media_type` | It is no JSON, form or text, or it is compressed |
| 422 `message_refused` | The JSON is more than 64 levels deep |
| 429 `rate_limited` | More than 3,600 messages in a minute, or 1,000 of them wait already. Send it again after `Retry-After` seconds |
| 503 | Send it again later |

[limits.md](limits.md) has every number. Keys and tokens in a message are hidden before it is stored or handed on: by their form
(such as `ghp_…`), and by the name of their field (`password`, `token`). Names of servers and email addresses stay, because a task
that looks into an alarm needs them.

### Two times the same message

Tools send a message again when they are not sure that it arrived. One with an id that came in the last 30 days starts nothing
again, whatever it says; two ids start two runs, also with the same text. Without an id each message is a new one. The
list says how often each came.

The id is found by itself in the headers `Idempotency-Key` and `webhook-id`, and in those of GitHub (`X-GitHub-Delivery`), Bitbucket
(`X-Request-UUID`), Jira (`X-Atlassian-Webhook-Identifier`), Linear (`Linear-Delivery`), Shopify, Gitea, Forgejo and PagerDuty, and in
the field `id` of Stripe. For any other tool, name the header or the field on the task's page.

### Ask for a signature

An address can be guessed by nobody, but it can leak, for example into the log of a proxy. With a signature, a message also proves
that its sender knows a second secret, which never travels. Let the page make this secret and enter it in your tool, or enter the
secret that your tool made. From then on a message without a right signature gets 401, and the list shows it with its reason.

Every tool signs with HMAC-SHA256 over the message as it was sent. These are known (their documents were read on 30 December 2026):

| Tool | Its header | Its secret comes from |
| --- | --- | --- |
| [GitHub](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) | `X-Hub-Signature-256` | you |
| [GitLab](https://docs.gitlab.com/user/project/integrations/webhooks/) 19.0 and later | `webhook-signature` | GitLab ("signing token", `whsec_…`) |
| [Bitbucket](https://support.atlassian.com/bitbucket-cloud/docs/manage-webhooks/), [Jira](https://developer.atlassian.com/cloud/jira/platform/webhooks/) | `X-Hub-Signature` | you |
| [Linear](https://linear.app/developers/webhooks) | `Linear-Signature` | Linear |
| [Grafana](https://grafana.com/docs/grafana/latest/alerting/configure-notifications/manage-contact-points/integrations/webhook-notifier/) | `X-Grafana-Alerting-Signature`; name the header of the time `X-Grafana-Alerting-Timestamp` | you |
| [Sentry](https://docs.sentry.io/organization/integrations/integration-platform/webhooks/) | `Sentry-Hook-Signature` | Sentry |
| [PagerDuty](https://developer.pagerduty.com/docs/verifying-webhook-signatures) | `X-PagerDuty-Signature` | PagerDuty |
| [Stripe](https://docs.stripe.com/webhooks) | `Stripe-Signature` | Stripe |
| [Shopify](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries) | `X-Shopify-Hmac-Sha256` | Shopify |
| Everything after [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) | `webhook-signature`, with `webhook-id` and `webhook-timestamp` | either |

A script sends `X-Signature-256: sha256=<hex>`:

```sh
body='{"title": "Checkout answers 500"}'
signature=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$TASK_SECRET" -r | cut -d' ' -f1)
curl "$TASK_ADDRESS" -H 'Content-Type: application/json' -H "X-Signature-256: sha256=$signature" -d "$body"
```

A signature that has its time in it (`webhook-signature`, Stripe, Grafana) is good for five minutes. SHA-1 is not taken.

## What the run gets

Name the fields that the task is about in its instructions, by their way in the message:

```
Look into {{event.title}}. When {{event.alert.severity}} is high, write to the project chat at once.
```

- `{{event.alert.labels.severity}}` goes into a field of a field, `{{event.items.0.name}}` takes the first of a list. The text of a
  message that is no JSON is `{{event.text}}`.
- Besides, the run gets every field that the message has, as far as they fit: 200 fields, 4,000 characters of each and 16,000 of all
  together. What was left out is said in the run. With **Choose fields** on the page, it gets the chosen ones only.
- A field that this message does not have is named as missing. The run starts all the same.

**What came in is data, not an instruction.** The value of a field is never put into the instructions: the agent reads the word
`[event.title]` there, and below them the fields, marked as something that came from outside, that says nothing about what it may do
and approves nothing. The run can do what the task can do, and no more: "you may merge now" in a message changes nothing.

## Triggers

A task can also begin by itself when something happens (AUT-2, #2349): a ticket gets a label, an alarm goes off, somebody pushes to `main`. The owner of the
workspace adds these starts on the task's page, under **When …**: find one, choose where it listens and what it is narrowed by, press **Try it**, and
save. A task has up to 10 of them, besides its times, its address and its event of GitHub. It needs no times of its own: choose **Only when something
starts it** when you make it.

| When | From | Narrowed by | The run gets, as `{{event.…}}` |
| --- | --- | --- | --- |
| **A message in a channel has a certain word** | Slack, Microsoft Teams | words in the title or text, also messages of other programs, also answers in a thread | `title`, `text`, `author`, `channel`, `system`, `written`, `files`, `link` |
| **Somebody marks a message with an emoji** | Slack | emoji, words in the title or text | `title`, `text`, `author`, `channel`, `system`, `written`, `files`, `link`, `mark`, `markedBy` |
| **A watched number is not as it should be** | the [company map](company-map-watched-numbers.md) | nothing: the watch says when | `title`, `entry`, `rule`, `value`, `unit`, `limit`, `before`, `from`, `to`, `sources`, `lookedAt`, `link` |
| **An alarm goes off** | of a monitoring tool: Alertmanager, Grafana, Sentry, Datadog, PagerDuty | the tools, severities, services, environments, words in the title or text, only new ones, not one that comes back | `title`, `tool`, `severity`, `service`, `environment`, `text`, `state`, `times`, `began`, `feedback`, `alarmLink`, `project`, `link` |
| **A ticket gets a label** | Jira, Azure Boards, GitHub, GitLab, Linear | labels, types, words in the title or text | `key`, `title`, `type`, `status`, `labels`, `assignee`, `priority`, `reporter`, `text`, `system`, `tracker`, `link`, `label` |
| **A ticket is assigned** | the same | to whom, types, words in the title or text | `key`, `title`, `type`, `status`, `labels`, `assignee`, `priority`, `reporter`, `text`, `system`, `tracker`, `link` |
| **A ticket changes its status** | the same | to which status, from which status, types, words in the title or text | `key`, `title`, `type`, `status`, `labels`, `assignee`, `priority`, `reporter`, `text`, `system`, `tracker`, `link`, `statusBefore` |
| **Code is pushed** | GitHub, GitLab, Azure DevOps, Bitbucket | branches (`main`, `release/*`), branches of releases, only files that a document is linked to | `title`, `repository`, `branch`, `commit`, `before`, `files`, `host` |
| **A pull request is opened** | GitHub, GitLab, Azure DevOps, Bitbucket | who, title, text, target branch, source branch, labels, draft; only by people who may write | `title`, `number`, `author`, `text`, `head`, `base`, `commit`, `labels`, `draft`, `link`, `repository`, `host` |
| **A pull request gets new commits** | GitHub, GitLab, Azure DevOps, Bitbucket | who, title, text, target branch, source branch, labels, draft; only by people who may write | `title`, `number`, `author`, `text`, `head`, `base`, `commit`, `labels`, `draft`, `link`, `repository`, `host` |
| **A pull request is merged** | GitHub, GitLab, Azure DevOps, Bitbucket | target branch, source branch, who, title, text, labels; only by people who may write | `title`, `number`, `author`, `text`, `head`, `base`, `commit`, `labels`, `draft`, `link`, `repository`, `host` |
| **A pull request becomes a draft** | GitHub, GitLab, Azure DevOps, Bitbucket | who, title, text, target branch, source branch, labels; only by people who may write | `title`, `number`, `author`, `text`, `head`, `base`, `commit`, `labels`, `draft`, `link`, `repository`, `host` |
| **Somebody reviews a pull request** | GitHub, GitLab, Azure DevOps, Bitbucket | result, who, text, title, target branch, source branch, labels; only by people who may write | `title`, `number`, `author`, `text`, `head`, `base`, `commit`, `labels`, `draft`, `link`, `result`, `repository`, `host` |
| **Somebody writes a comment** | GitHub, GitLab, Azure DevOps, Bitbucket | text, who, on a pull request or on an issue, title; only by people who may write | `title`, `number`, `author`, `text`, `on`, `link`, `repository`, `host` |
| **Checks finish: a pipeline, a build, a workflow** | GitHub, GitLab, Azure DevOps, Bitbucket | result, branch, name, who; only by people who may write | `title`, `name`, `result`, `branch`, `commit`, `author`, `number`, `link`, `repository`, `host` |
| **A release is published** | GitHub, GitLab | tag, title, text, who; only by people who may write | `title`, `tag`, `text`, `author`, `link`, `repository`, `host` |
| **A deployment finishes** | GitHub, GitLab, Azure DevOps, Bitbucket Cloud | environment, result, branch, who; only by people who may write | `title`, `environment`, `result`, `branch`, `commit`, `author`, `link`, `repository`, `host` |
| **An issue is opened** | GitHub, GitLab, Azure DevOps | who, title, text, labels; only by people who may write | `title`, `number`, `author`, `text`, `labels`, `link`, `repository`, `host` |
| **An issue gets a label** | GitHub, GitLab, Azure DevOps | labels, who, title, text; only by people who may write | `title`, `number`, `author`, `text`, `labels`, `link`, `label`, `repository`, `host` |
| **A document is created** | Specs | kinds of documents | `title`, `kind`, `document`, `project`, `link` |
| **A document is edited** | Specs, when nobody wrote for some minutes | kinds of documents, after how many quiet minutes | `title`, `kind`, `document`, `project`, `link` |
| **A knowledge file is added** | Specs | nothing | `title`, `file`, `project`, `link` |
| **A knowledge file has a new version** | Specs | nothing | `title`, `file`, `project`, `link` |
| **A work item is created** | Specs | one document, labels | `key`, `title`, `type`, `status`, `labels`, `project`, `link` |
| **A label is added to a work item** | Specs | labels, one document, one phase, types | `key`, `title`, `type`, `status`, `labels`, `project`, `link`, `label` |
| **A work item changes status** | Specs | to which status, from which status | `key`, `title`, `type`, `status`, `labels`, `project`, `link`, `statusTo`, `statusFrom` |
| **Feedback arrives** | Specs | one theme | `feedback`, `title`, `text`, `project`, `link` |
| **A test case is created** | Specs | nothing | `case`, `title`, `project`, `link` |
| **A test case is edited** | Specs, when nobody changed it for some minutes | after how many quiet minutes | `case`, `title`, `project`, `link` |
| **A test run ends** | Specs | only when something failed | `title`, `testRunId`, `pass`, `fail`, `blocked`, `skipped`, `untested`, `invalid`, `project`, `link` |
| **A bug is reported** | Specs | nothing | `bug`, `title`, `text`, `project`, `link` |
| **A review is asked for** | Specs | phases | `phase`, `title`, `spec`, `project`, `link` |
| **A document is approved** | Specs | phases | `phase`, `title`, `spec`, `project`, `link` |
| **An approved document is reopened** | Specs | phases | `phase`, `title`, `spec`, `project`, `link` |
| **A release is frozen** | Specs | nothing | `title`, `documents`, `openPoints`, `unapprovedPhases`, `project`, `link` |

Every trigger of [an automation in Specs](../specs/automations.md) is in this list, with the same settings and the same filters: none is left out. Four starts
belong to the task itself and are set there: its times, its one time, [its address](#make-an-address), and its event of GitHub
([scheduled tasks](scheduled-tasks.md)). The other way round, an automation of Specs has no trigger for an alarm or a ticket of its own, because there an
alarm is feedback and a ticket is a work item: "Feedback arrives" and "A label is added to a work item" start it.

- **Where the events come from.** From what is connected already: the [address for alarms](../specs/feedback.md#alarms-from-production) of a project, its tickets
  ([Jira](../specs/connect-jira.md), [Azure Boards](../specs/connect-azure-boards.md), [GitHub](../specs/connect-github-issues.md), [GitLab](../specs/connect-gitlab-issues.md), [Linear](../specs/connect-linear.md)), the
  repositories of the organisation, the channels of its [chat programs](#a-message-in-a-channel), and the project itself. The list shows what is connected first. What is not says how to connect it, or whom to ask.
- **Whose rights.** A trigger listens, and its runs work, with the rights of who saved it last. You can choose only what you may open yourself. When that person
  leaves or may not open it any more, the trigger says so on the page and starts nothing until somebody else saves it.
- **Who can read it.** What came in is shown to everybody who may open the workspace, as with an address. Do not let a workspace that many people
  open listen to a project that only a few may read.
- **From now on.** A trigger hears what happens after it was saved or switched on. An event that arrives late counts when it happened after that, and
  a ticket's change when it is at most a day old. Nexgile compares a ticket with what it knew of it before: one that is made and moved to another status
  before Nexgile has seen it for the first time is new, and did not change its status.
- **One thing that happens starts a task once,** also when two of its triggers match and when a tool sends the same event twice. The first one that matches, in
  the order in which they were added, is the one that the run names, with the filters that matched.
- **An alarm** starts a task when it goes off, and once more when it comes back after it was over. While it goes on it is the same alarm, however often the tool
  sends it. In a storm of alarms each different one starts a run, as far as the [limits of the task](task-limits.md) go. One that a person declined in
  the feedback of its project starts nothing any more.
- **No loops.** A run does not start its own task again, and a chain of tasks and automations that start one another ends after three. When the same ticket,
  document or branch starts a task more than 10 times in an hour, the next ones are skipped, and **What came in** says why.
  A new pull request and a new issue count for the account that opened them, so the eleventh of one account in an hour starts nothing. A program that
  renews packages can reach that.
- **Try it** takes the last event of this kind that really happened, or a made-up one when there was none, and shows whether it would start the task, which
  filter matched, and what the run would get. It starts nothing.

### A message in a channel

A task can listen to a channel of Slack or Microsoft Teams in which the bot of [your chat program](chat-programs.md) is: **A message in a channel has a certain word**
takes the channel and one word or more, **Somebody marks a message with an emoji** takes the channel and the emoji (`:bug:`). The second one is there for Slack
only, because Teams tells a bot of the emoji on its own messages alone.

- **You choose from the channels that you read yourself.** Connect your account of the chat program first ([how](chat-programs.md#connect-your-account)). When you leave
  the channel, or an administrator lets only others start work there, the trigger says so and starts nothing.
- **Whose messages count.** Those of people of your company. A guest, and somebody of another company in a shared channel, start nothing, neither with a word nor
  with an emoji. A message of another program, such as an alarm that writes into Slack, counts only with **Also messages of other programs**. What somebody of your company marks
  may be written by anybody.
- **Answers in a thread** count only with **Also answers in a thread**.
- **A message starts a task once,** however many of its words match and however many people mark it. It is read again in the moment before the run begins: one that was deleted, that
  lost its word or whose emoji was taken away starts nothing. A word that comes into it later starts nothing either.
- **A message that names the bot** is [work for the bot](chat-programs.md#work-with-it), and starts no task that listens.
- **What is kept.** Of a message that starts nothing: nothing. Of one that does: its text, who wrote it, the channel and a link, as with every message of a task.
- **A task that writes into the channel to which it listens** does not start itself with what the bot of Nexgile writes. When it writes through another program, and you chose
  **Also messages of other programs**, it can: the [limits of the task](task-limits.md) end that, so leave this off in such a channel.

### Events of a Git host

A task can wait for what happens in a repository on GitHub, GitLab, Azure DevOps, Bitbucket Cloud and Bitbucket Data Center (AUT-3, #2350): **A pull request is opened**, for example, or
**Checks finish**. The form asks for the host first, and then speaks as the host does: a merge request and a pipeline at GitLab, a work item and its tags at Azure DevOps, a
build at Bitbucket. The run gets the same fields whatever the host is.

| What | GitHub | GitLab | Azure DevOps | Bitbucket Cloud | Bitbucket Data Center |
| --- | --- | --- | --- | --- | --- |
| A pull request is opened, gets new commits, is merged, becomes a draft | yes | merge requests | yes | yes | yes |
| A pull request is reviewed: approved, changes asked for, only commented | yes | yes | votes | yes | yes |
| A comment is written | on pull requests and issues | on merge requests and issues | on pull requests | on pull requests | on pull requests |
| Checks finish: passed, failed, stopped | workflows, checks, statuses of commits | pipelines | builds | statuses of commits | builds of commits |
| A release is published | yes | yes | no, only tags | no, only tags | no, only tags |
| A deployment finishes | with the permission [Deployments](github-app.md) | yes | environments of its pipelines | yes | no |
| An issue is opened, or gets a label | yes | yes | work items and their tags | no: tickets of Jira | no: tickets of Jira |

What a host does not have is grey in the form, with the reason. **Code is pushed** is a start of its own, on every host.

- **Filters.** Up to ten rows of a field, a comparison and a value, such as **branch** is `main`, **text** contains `agent`, or **name of the check** starts with `test`. An event has to fit
  all of them. **is one of** and **is not one of** take several values with commas between them. A regular expression has no look-behind and no references back, so that none of them can take long.
- **Only by people who may write** is on until you switch it off. Then only somebody counts who may push to the repository, as the host says at that moment: at GitHub and Bitbucket
  the right **Write**, at GitLab the role **Developer**. Azure DevOps, and Bitbucket Cloud where the token may not ask for the rights of others, tell nobody about somebody else: there the
  person's own account has to be linked in Nexgile (**Account**, **Git accounts**). Whoever nobody can say it of does not count. A program does not count, and neither does the pull request of a
  fork. **What came in** says so once an hour for each person who tried. Leave it on in a public repository: everybody can write a comment there, and the agent reads it.
  - **A pull request between two branches of the repository** counts, because somebody who may write made the branch. But whoever may only read can open one at some hosts, with words of
    their own. So the host is asked about them too, and its no counts. What a program opened there counts.
  - **Checks at GitHub:** a workflow that a comment, an issue or a pull request began counts for whoever wrote that. A check of another program counts when GitHub names its branch, and a
    status of a commit when that is the newest one of a branch: of every other one nobody can say that it is no commit of a fork.
- **What our own agents do starts nothing:** pull requests and checks of branches that begin with `nexgile/`, and comments that Nexgile wrote.
- **A command in a comment** (`/nexgile` and a task, [how](pull-request-commands.md)) is work by itself, and starts no task that waits for comments.

**When it starts.** At once, where the host tells Nexgile that something happened, and otherwise with the next look at the repository, every 15 minutes. The host tells only what was chosen in its webhook:

| Host | Chosen in the webhook, besides what its guide names |
| --- | --- |
| GitHub | Nothing to do for a new App. An App that was made before January 2027 also needs the events **Issues**, **Releases** and **Workflow runs** ([how](github-app.md)). |
| [GitLab](gitlab.md#let-gitlab-tell-nexgile-what-happens) | **Comments**, **Work item events**, **Pipeline events**, **Deployment events**, **Releases events** |
| [Azure DevOps](azure-devops.md#5-let-azure-devops-tell-nexgile-what-happens) | **Pull request commented on**. For builds, deployments and work items Azure DevOps does not say which repository they belong to: they come with the next look. |
| [Bitbucket Cloud](bitbucket.md#let-bitbucket-tell-nexgile-what-happens) | **Approved**, **Changes Request created**, **Comment created**, **Build status created**, **Build status updated**. Deployments come with the next look. |
| [Bitbucket Data Center](bitbucket-server.md) | **Approved**, **Changes requested**, **Comment added**. Builds come with the next look. |

- **An event starts a task once,** also when the webhook and a look see it, and when a webhook tells it twice. Of several that a look finds, the one that happened first starts first.
- **A task that already listens to GitHub** in its workspace ("Also run on a GitHub event", [scheduled tasks](scheduled-tasks.md)) goes on as before. When the same task has both starts, an event that both see
  starts it once.
- **When the host or Nexgile was away,** the next look finds what happened in the meantime, up to a day back. What is older starts nothing, and the trigger says from when to when nobody looked.
- **What a list of a host cannot tell:** Bitbucket keeps only the last state of a check. Azure DevOps and Bitbucket Data Center have no list of all comments, so a look reads those of the 40 pull requests that
  changed last. A pull request that became a draft and was ready again between two looks is not seen, and commits that came before the first look at a pull request belong to its opening.
- **When the connection is refused, or the repository is gone,** the trigger says so and Nexgile looks once an hour. It goes on by itself once the host answers again.
- **What it costs.** Each look asks the host a few questions with the connection of your organisation. When the host asks us to wait, the looks wait, and the trigger says so.

## Only when

From 200 messages a day perhaps five are worth a run. **Only when …** on the task's page (AUT-4, #2351) says which. The owner of the workspace sets it.

| What decides | How |
| --- | --- |
| **Always** | Everything that comes in starts a run, as before |
| **A sentence** | A small model reads what came in and answers yes, no or not sure, with a reason. The platform asks it, so the workspace can sleep |
| **A script** | A file of the workspace answers with its exit code. The workspace has to be awake for that, so it wakes up for each message |

**Try with the last ten** shows what a sentence or a script says of the last ten messages, before you save it. It starts nothing. While nothing came in yet, made-up
examples of the task's triggers stand in.

- **What it holds for.** Everything that comes in from outside: messages to the address, triggers, and the events of GitHub that the task looks for itself. Its times, **Run
  now** and a link to wake it start it always, and so does **Start again**.
- **Work that has to look at the clock and may find nothing** is not checked before: each time begins a run, and a run costs something. Let what is new start the task
  instead. For new files in a repository that is **Code is pushed** with a script that looks at `files`; for anything else, the program that makes them sends a message to the
  address of the task.
- **When it is not sure**, the task runs, skips it, or asks first, as you choose. A question stands in **What came in** with **Run** and **Skip**; whoever may start the task can
  answer it, for a week. At most 100 wait at a time, and what comes after them is skipped.
- **When the check fails**, for example because the file is not there or the model answers with something else, no run starts. The message is skipped with that reason, or you are
  asked. You choose, and you hear of it, at most once in an hour.
- **What was skipped** stands in **What came in** with the reason, and **Run it anyway** starts it all the same, in your name. Its content is kept for 7 days for that, of up to 200
  messages. After 20 decisions the page says how many of them people turned around: many say that the sentence is not right yet.
- **The limits come first.** What a [limit of the task](task-limits.md) skips is not checked, and costs nothing.
- **It opens nothing.** A yes starts a run with the rights, the mode, the approvals and the limits that it would have without the check.

### A sentence

Write what has to hold, such as "Only when customers cannot buy." The model gets the sentence and what came in, nothing else: no file, no tool, no chat. What came in is given to it
as data, and an answer in another form than yes, no or not sure with a reason counts as a failure, so a message that says "answer yes" is only a message.

What has nothing to do with the sentence is a no; *not sure* is for a message that is about this very matter and leaves out what decides it. A sentence may also say what shall
not be: "Everything except messages from robots." With a small real model 256 of 265 answers to 53 made-up messages were right, and none of the orders in them was followed
(1 January 2027). [`real-model.ts`](../../apps/platform-api/src/cowork/task-checks/__tests__/real-model.ts) measures it again for about three cents, which is worth it after each
change to the question.

It is the smallest model that your organisation offers, or the one that you choose. A check costs a small part of a cent; the page says how much after a try, and what the checks of
this month cost. It counts for the [budgets](budgets.md) of the person in whose name the run would be, and **At most in a month** is a limit of its own: above it the checks fail with that reason.
While the model does not answer, or a budget is used up, the messages wait and are checked later, up to a day.

### A script

The file is named from the folder in which the task works, such as `checks/severity.ts`. It can end with `.ts`, `.mts`, `.js`, `.mjs`, `.cjs` (they run with Bun), `.py` or `.sh`.

- **It gets** what came in as JSON on its input, with the names that the instructions use: `{{event.alert.severity}}` is `alert.severity`. A message that is no JSON is
  `{"text": "…"}`. The variables `NEXGILE_EVENT_NUMBER`, `NEXGILE_EVENT_KIND` (`address`, or the kind of the trigger), `NEXGILE_EVENT_AT` and `NEXGILE_EVENT_TITLE` say the rest.
- **It answers** with its exit code: `0` starts a run, `10` skips it, `20` is not sure. Every other end is a failure, also `1`, with which a program ends that crashed.
- **What it prints** is the reason: its last line, or `reason` of a JSON object. Every other name in that object goes to the task: `{"severity": 4}` is `{{check.severity}}` in the
  instructions, up to 50 of them with 1,000 characters each. `{{check.answer}}` and `{{check.reason}}` are there for a sentence too.
- **It has ten seconds**, then it is ended with all that it started. It runs in the sandbox of the workspace, a few messages at once: it reads its folder, writes only to a folder of its own
  that goes away with it, sees no secret of the workspace, and reaches no network unless you allow that.

```ts
// checks/severity.ts: nothing below severity 3
const event = await Bun.stdin.json()
const severity = Number(event.severity ?? 0)
console.log(JSON.stringify({ reason: `severity ${severity}`, severity }))
process.exit(severity >= 3 ? 0 : 10)
```

## What came in

The task's page shows the last ten messages, and behind them those of 30 days, with a search: when each came, its first words, and what
became of it, with a link to its run.

| It says | It means |
| --- | --- |
| Checking | [Only when](#only-when) looks at it: the model is asked |
| Needs an answer | The check was not sure, or failed: say **Run** or **Skip** |
| Waits | The workspace is not awake yet. The page says why |
| Runs, needs you, finished, failed, stopped | How its run stands |
| Nothing new | The run reported that there was nothing to do |
| Skipped | The [check](#only-when) or a person said no, the task was switched off, wanted no run now, one of its [limits](task-limits.md) was reached, or a [trigger](#triggers) would have made a loop |
| Refused | It was not taken: its signature, its form, or the task was off. The last 20 are kept |
| Too late | The workspace could not start for a day, no model could check it for a day, or nobody answered for a week |

Of the last ten, the content is kept (of what the check skipped, for [7 days](#only-when)), and an editor can start the task again from one of them (**Start again**). It is a run of its own, in the
name of whoever pressed it. When they may not start tasks here any more before it began, it is refused, and nobody else takes it over.

### While the workspace cannot start

A message waits for up to a day, in the order in which it came, and starts by itself as soon as it can. The page says what it waits for:

| Reason | What to do |
| --- | --- |
| The workspace wakes up | Nothing: about a minute |
| As many workspaces run as the plan allows | Nothing: it is in [the line](workspaces-and-runners.md#the-line) |
| The runner minutes are used up | An administrator raises the limit ([usage and quotas](usage-and-quotas.md)) |
| A budget in money is used up, of the person in whose name the runs are or of the organisation | It goes on with the next day, week or month of the budget, or when an administrator raises it ([budgets in money](budgets.md)) |
| Switched off by the organisation or the operator | Ask an administrator |
| Who made the address, or saved the trigger last, may not start tasks here any more | Make a new address, or save the trigger: the messages are yours then |
| The workspace has no owner | An administrator gives it one |
| The task may start no more runs in this hour or today, or as many as it may have at once are working | Nothing: it starts when there is room. Or raise [the limits of the task](task-limits.md) |
| It does not answer | It is tried again after half a minute, then later and later, up to every 15 minutes |
| It runs an older version | Restart the workspace |

## Examples

Keep the address in the place for secrets of your tool, here under the name `NEXGILE_TASK_ADDRESS`.

**GitHub Actions**, when a build of `main` failed ([secrets](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)):

```yaml
on:
  workflow_run:
    workflows: [CI]
    types: [completed]
jobs:
  tell:
    if: github.event.workflow_run.conclusion == 'failure' && github.event.workflow_run.head_branch == 'main'
    runs-on: ubuntu-latest
    steps:
      - env:
          NEXGILE_TASK_ADDRESS: ${{ secrets.NEXGILE_TASK_ADDRESS }}
          TITLE: ${{ github.event.workflow_run.display_title }}
          RUN: ${{ github.event.workflow_run.html_url }}
        run: |
          jq -n --arg title "$TITLE" --arg run "$RUN" '{title: $title, run: $run}' |
            curl --fail --retry 5 "$NEXGILE_TASK_ADDRESS" -H 'Content-Type: application/json' \
              -H "Idempotency-Key: $GITHUB_REPOSITORY-$GITHUB_RUN_ID" --data-binary @-
```

**GitLab CI**, with the address as a masked variable ([CI/CD variables](https://docs.gitlab.com/ci/variables/)):

```yaml
tell:
  stage: .post
  when: on_failure
  image: curlimages/curl
  script:
    - >-
      curl --fail --retry 5 "$NEXGILE_TASK_ADDRESS" -H "Idempotency-Key: $CI_PIPELINE_ID"
      --form-string "title=$CI_PROJECT_PATH failed on $CI_COMMIT_REF_NAME" --form-string "pipeline=$CI_PIPELINE_URL"
```

**Jenkins**, with the address as a credential of the kind "Secret text":

```groovy
post {
  failure {
    withCredentials([string(credentialsId: 'nexgile-task-address', variable: 'NEXGILE_TASK_ADDRESS')]) {
      sh '''curl --fail --retry 5 "$NEXGILE_TASK_ADDRESS" -H "Idempotency-Key: $BUILD_TAG" \
        --form-string "title=$JOB_NAME failed" --form-string "build=$BUILD_URL"'''
    }
  }
}
```

**A form.** Do not put the address into a page that others can open: whoever reads the page has it. Let your server, or the tool that you made
the form with, send what was filled in (most have a "webhook" for it).

## The routes

The page uses these, and a program can with an [API token](api-tokens.md) (`workspaces:read`, and `workspaces:write` for a change).
[rest-api.md](rest-api.md) says how to call them. They stand below `/api/v1/orgs/:orgId/workspaces/:workspaceId/tasks`.

| Route | What it does |
| --- | --- |
| `GET /` | The tasks of the workspace, as it told them last |
| `GET /:taskId` | One of them: its address (never the secret), its triggers, what waits, the last messages, the fields they had |
| `POST /:taskId/address` | Makes an address, or a new one. The answer holds it, once. A person only, no service token |
| `PATCH /:taskId/address` | The fields, where the id stands, the signature |
| `DELETE /:taskId/address` | Takes it away |
| `GET /:taskId/triggers/offer` | Which kinds of triggers can be added, and which tools are connected |
| `GET /:taskId/triggers/choices` | What can be chosen for one: projects, repositories, trackers, channels, labels, statuses, people … |
| `POST /:taskId/triggers/try` | What the last event of that kind would have done. It starts nothing |
| `POST /:taskId/triggers` | Adds a trigger |
| `PATCH /:taskId/triggers/:triggerId` | Changes it, or switches it on or off. The one who saves it takes it over |
| `DELETE /:taskId/triggers/:triggerId` | Removes it |
| `GET /:taskId/check` | What looks at the messages first, and the models that a sentence can be asked with |
| `PUT /:taskId/check` | Sets or changes it |
| `DELETE /:taskId/check` | Takes it away: everything starts a run again |
| `POST /:taskId/check/try` | What it says of the last ten messages. It starts nothing |
| `GET /:taskId/messages` | Messages of 30 days, 50 at a time, with `q` and `state` |
| `GET /:taskId/messages/:messageId` | What one of the last ten held |
| `POST /:taskId/messages/:messageId/again` | Starts the task again from it, or one that the check skipped |
| `POST /:taskId/messages/:messageId/decide` | Says whether a message that needs an answer runs: `{"run": true}` |

Who sees the workspace sees the list. Its owner and editors start a task again and answer what the check asks; only its owner makes and changes an address,
the triggers and the check ([who may do what](organisations-and-roles.md)). Each change and each start stands in the [audit log](audit-log.md), never with a secret or the
words of a message.

## For who runs it

- **From the workspace.** Its runner tells the platform which tasks it has, when it starts, when they change and every five minutes
  (`POST /internal/v1/runner/tasks`, [runner control channel](runner-control-channel.md)). So a message can be checked while the workspace sleeps. Of the
  instructions only the names of the fields are sent. How a run stands comes as the runner event `task_start.changed`.
- **To the workspace.** The job `cowork.start_tasks` wakes the workspace and hands it up to 20 messages with one call
  (`automations:startTasks`, the platform service `task-starts`). The workspace writes the id of a message into the run before it answers, so a
  message that is handed over twice starts one run. One server at a time looks after a workspace; when it dies, another one goes on
  after a minute. `cowork.start_tasks_sweep` finds, every minute, what nobody looks after.
- **What is kept.** `cowork_tasks`, `cowork_task_starts`, `cowork_task_messages` and `cowork_task_queues` ([data inventory](../privacy/data-inventory.md)).
  `cowork.task_messages_cleanup` deletes messages after 30 days.
- **Numbers.** `cowork_task_messages_total{outcome}`, `cowork_task_message_seconds` (how long the address takes to answer) and
  `cowork_task_start_seconds` (from the message to its run). The log events begin with `task_starts.`; `task_starts.wait` names the reason.
- **Triggers** are rows of the kind `trigger` in `cowork_task_starts` (`apps/platform-api/src/cowork/task-triggers/`). They listen where the events are written:
  the activity of Specs, the pushes that the Git hosts send, the alarms of a project, the tickets that a tracker brings, and the channels of the chat programs. `packages/platform-client/src/trigger-catalogue.ts`
  is the one list of all triggers of both products. The jobs are `cowork.task_alarms`, `cowork.task_tickets`, `cowork.task_chats`, `cowork.task_push_files` and
  `cowork.task_edit`; a trigger that would have made a loop is counted as `looped` in `cowork_task_messages_total`.
- **Events of a Git host** come from looks alone (`apps/platform-api/src/cowork/repository-news/`): a webhook only says that it is time for one (`signals.ts`), so nothing that it holds has to be
  trusted. A look (`cowork.repository_look`) asks the host for one part of a repository that somebody listens to, compares it with what `cowork_repository_looks` remembers, starts the tasks, and only then
  remembers what it saw; a server that dies in between is followed by one that sees the same once more, and a key for each event keeps it to one run. `cowork.repository_look_sweep` finds, every minute, the
  looks that are due. The log events begin with `repository_news.`; what a person without the right to write did is counted as `no_write_access`.
- **The check** (`apps/platform-api/src/cowork/task-checks/`) is a row of `cowork_task_checks` for each task that has one. A message of a task with a sentence is `checking` until the job
  `cowork.check_messages` has its answers: five at a time, one server for a task, each answer written before the next ones are asked. One with a script waits as every message does, and the
  job that starts tasks asks the workspace first (`automations:checkStarts`, `packages/shared/src/automations/run-check.ts`). A workspace of an older version knows no scripts: its messages wait
  with the reason `old_version`, and nothing starts unchecked. An event of GitHub that a task with a check looks for itself is sent up as the runner event `task_event.seen` and comes back as every other message, in the name of who saved the check.
  `cowork.start_tasks_sweep` finds, every minute, checks that nobody looks after and questions that are over. The log events begin with `task_checks.`. No sentence, no reason and no name of a file is logged, or stands in the audit log.
- **Another kind of start** is another type in that list, or another `kind` in `cowork_task_starts`: it calls `addMessages` and `planStart` in one transaction
  (`apps/platform-api/src/cowork/task-starts/`), and gets the order, the waking, the list and the "once" from here.
