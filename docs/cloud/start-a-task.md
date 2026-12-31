# Start a task from outside

A [scheduled task](scheduled-tasks.md) of a cloud workspace can also be started by a message (AUT-1, #2348). Each task can have
an address of its own. Whatever can send a request to a web address, a build, a form, a monitor or a script, starts the task
with it, and the run gets what the message said. A workspace that sleeps wakes up for it.

This is behind the switch `cloud.task_starts`, off until the test walk of
[#2299](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2299)
([the runbook](../runbooks/kill-switches.md#cloudtask_starts)). While it is off, a task looks and works as before, and every
address answers 403. The desktop app has no address: nobody can reach a computer behind its router from outside.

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

## What came in

The task's page shows the last ten messages, and behind them those of 30 days, with a search: when each came, its first words, and what
became of it, with a link to its run.

| It says | It means |
| --- | --- |
| Waits | The workspace is not awake yet. The page says why |
| Runs, needs you, finished, failed, stopped | How its run stands |
| Nothing new | The run reported that there was nothing to do |
| Skipped | The task was switched off, wanted no run now, or one of its [limits](task-limits.md) was reached |
| Refused | It was not taken: its signature, its form, or the task was off. The last 20 are kept |
| Too late | The workspace could not start for a day |

Of the last ten, the content is kept, and an editor can start the task again from one of them (**Start again**). It is a run of its own, in the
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
| Who made the address may not start tasks here any more | Make a new address: the messages are yours then |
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
    - curl --fail --retry 5 "$NEXGILE_TASK_ADDRESS" -H "Idempotency-Key: $CI_PIPELINE_ID"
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
| `GET /:taskId` | One of them: its address (never the secret), what waits, the last messages, the fields they had |
| `POST /:taskId/address` | Makes an address, or a new one. The answer holds it, once. A person only, no service token |
| `PATCH /:taskId/address` | The fields, where the id stands, the signature |
| `DELETE /:taskId/address` | Takes it away |
| `GET /:taskId/messages` | Messages of 30 days, 50 at a time, with `q` and `state` |
| `GET /:taskId/messages/:messageId` | What one of the last ten held |
| `POST /:taskId/messages/:messageId/again` | Starts the task again from it |

Who sees the workspace sees the list. Its owner and editors start a task again; only its owner makes and changes an address
([who may do what](organisations-and-roles.md)). Each change and each start stands in the [audit log](audit-log.md), never with a secret or the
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
- **Another kind of start** (AUT-2, AUT-3) is another `kind` in `cowork_task_starts`: it calls `addMessages` and `planStart` in one transaction
  (`apps/platform-api/src/cowork/task-starts/`), and gets the order, the waking, the list and the "once" from here.
