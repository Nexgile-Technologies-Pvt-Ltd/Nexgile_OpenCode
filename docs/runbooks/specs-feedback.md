---
owner: SAG-05
last_reviewed: 2026-12-03
alerts: [SpecsFeedbackFormSpam, SpecsFeedbackFormErrors]
---
# Public feedback form: spam waves and failures

Status: Proposed with SAG-05 (#483). Alerts: `SpecsFeedbackFormSpam` and `SpecsFeedbackFormErrors` (both ticket), in
`infra/observability/alerts/specs-feedback.yaml`. Kill switch: `specs.feedback_form` ([kill-switches.md](kill-switches.md)).

## What it means

Each spec project has a feedback inbox. Items arrive from these places: the project's public form, a customer's own
application with a sender's key ([below](#messages-from-customers-applications); these two are the only writes in the
product without a sign-in), the API with a PLT-14 token that has `feedback:write`, coding agents through MCP,
[monitoring](#alarms-from-customers-monitoring), [forwarded emails](#feedback-by-email), and members in the app. Only the public form is behind these alerts and the switch `specs.feedback_form`.

The form lives at `/f/<orgId>/<token>` on the web app. Its two routes, `GET` and `POST
/api/v1/orgs/:orgId/feedback-forms/:token` (`specs.feedback.publicForm`, `specs.feedback.publicSubmit`, in
`apps/platform-api/src/feedback/public-form.ts`), apply their own rules:

- `Origin` must be the web app's (403 `csrf_invalid`).
- The token must be a form of that organisation that is turned on (404 otherwise; a rotated link is 404 at once).
- The hidden `website` field must be empty. When it is filled, the answer is 201 and nothing is stored.
- With anonymous posts off, the sender must be a signed-in member with the session's CSRF token.
- Limits: 5 posts per address an hour, 2,000 per organisation a day, and 500 items per form a UTC day (429 with
  `Retry-After`). A route rule of 30 posts a minute per address sits in front of them.
- Field limits apply (422 `invalid_feedback`).

Every refusal is logged as `feedback.form_rejected` and counted in `feedback_form_rejected_total{reason}`. The reasons
are `origin`, `disabled`, `honeypot`, `sign_in`, `csrf`, `rate_limited` and `validation`.

- **`SpecsFeedbackFormSpam`**: more than 1,000 posts were refused at a rate limit in the last hour, across all forms.
  This is almost always one form link that a bot found. The limits already hold the wave: at most 500 items a day
  reach that project's inbox. The ticket is so someone rotates the link and cleans up the inbox.
- **`SpecsFeedbackFormErrors`**: more than 2% of the requests of the two public routes answered 5xx over 30 minutes
  (at least 50 requests). People outside the organisation cannot send feedback. Member, API and MCP intake are
  separate routes and are not in this ratio.

What the form never keeps: the sender's address (IP). It is used for the limits and PLT-01's access line only. An
outsider's name and email are shown only to people who may triage, and leave the item after 365 days
([privacy-requests.md](privacy-requests.md)).

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Refusals by reason: `sum by (reason) (increase(feedback_form_rejected_total{job="nexgile-platform-api"}[1h]))`.
- Items stored by source: `sum by (source) (increase(feedback_items_total{job="nexgile-platform-api"}[1h]))`.
- Public routes by status: `sum by (route, status) (increase(http_requests_total{job="nexgile-platform-api",route=~"specs.feedback.public(Form|Submit)"}[30m]))`.
- Answer time: `histogram_quantile(0.95, sum by (le, route) (rate(feedback_form_request_seconds_bucket[30m])))`
  (`read`, `post`; the target is under 0.5 s at p95).
- Logs (platform-api): Loki `{service_name="nexgile-platform-api"} | event =~ "feedback.*"`. Lines carry `org_id`,
  `project_id`, `item_id` and the reason or source, never a title, a body, a name, an email or an address:
  `feedback.form_rejected` (`reason`, `status`), `feedback.item_created` (`source`), `feedback.form_changed`,
  `feedback.form_rotated`, `feedback.attachment_refused`, `feedback.attachments_swept`. The access lines of the two routes carry the address, as every access line does.

## First 5 minutes

1. Which organisation? Group the refusals:
   `sum by (org_id) (count_over_time({service_name="nexgile-platform-api"} | json | event="feedback.form_rejected" [1h]))`.
   The project is in the stored items' `feedback.item_created` lines (`project_id`), or in the database as the
   organisation: `begin; set local app.org_id = '<org>'; select project_id, count(*) from feedback_items where
   source = 'web_form' and created_at > now() - interval '1 hour' group by 1; rollback;`.
2. `SpecsFeedbackFormSpam`: is the wave from a few addresses (the access lines of `specs.feedback.publicSubmit` by
   `client_ip`), or spread? The rate limits hold it either way. Decide whether to rotate the link (below).
3. `SpecsFeedbackFormErrors`: which route, which status, and what do the `request_failed` lines say (the request id
   joins them to the `request` access line)?
   - 503 or timeouts across platform-api are not this page: follow [slo-api.md](slo-api.md).
   - 500s only here: look for the error line with the route id and the request id. A failing `feedback_forms` or
     `feedback_items` query, or the audit write, fails the post (the transaction rolls back, nothing is half-stored).

## Mitigations

### Spam on one form

1. Tell the organisation's owners. They (or anyone who may triage the project, Editors and above) can press
   **Rotate link** in the project's Feedback → Form settings. The old link answers 404 at once. They share the new
   link where it belongs, not where the bot found it. Support can do the same as the organisation's owner would:
   `POST /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-form/rotate` (`feedback.form_rotated` in the audit
   log).
2. The form can also be turned off there (`enabled: false`): the link answers 404, and nothing else changes.
3. Clean the inbox. Items stay until they are deleted, so remove the spam with the organisation's agreement, as the
   organisation, in one transaction (links first, since they have no foreign key):

   ```sql
   begin;
   set local app.org_id = '<org>';
   delete from feedback_links where org_id = '<org>' and from_kind = 'item' and from_id in (
     select id from feedback_items where org_id = '<org>' and project_id = '<project>' and source = 'web_form'
       and created_at between '<from>' and '<to>' and status = 'new');
   delete from feedback_items where org_id = '<org>' and project_id = '<project>' and source = 'web_form'
     and created_at between '<from>' and '<to>' and status = 'new';
   commit;
   ```

   Their attachments and proposals go with them; the `specs.feedback.created` activity rows stay (ids only).

### Spam on many forms

Turn every public form off with the kill switch, which leaves member, API and MCP intake working:

```sh
bun run admin flags kill specs.feedback_form --reason "<ticket>" --operator <your email>
```

Both public routes then answer 403 `feature_disabled` and the form page says "This form is closed for now". Turn it
back on with `bun run admin flags set specs.feedback_form --enabled true --reason "<ticket>" --operator <your email>`.
One organisation can be turned off with `--deny-org <slug>` instead.

### Form failing

1. If the 5xx come from one dependency (the database, the audit sink), follow its runbook; the form recovers with it.
2. If they come from the form's own code (a deploy), turn the form off with the kill switch above while the deploy is
   rolled back. Senders then see the closed text instead of an error.
3. After the fix, check that `feedback_items_total{source="web_form"}` grows again and the ratio is back under 2%.

## Files on feedback items

Feedback senders may add up to 5 files to an item within an hour of sending it (screenshots, logs, PDF or JSON, 10 MiB
each), through `POST .../feedback/:itemId/attachments` (`specs.feedback.addAttachment`, behind the `cloud.uploads`
kill switch with SPC-17's attachments). The browser or the API client puts the bytes straight into object storage
(PLT-17's `feedback_attachment` class) and a job, `feedback.attachments.inspect`, checks them before anyone else can
see the file: the type must match the bytes, an image must be at most 20,000 pixels a side and 100 million pixels, and
no secret (a key or a token) may be in it. A refused file is deleted at once and shows its reason to the sender only.

- Counts: `sum by (type) (increase(feedback_attachments_total[1d]))` and
  `sum by (reason) (increase(feedback_attachments_refused_total[1d]))` (`type_not_allowed`, `secret_in_attachment`,
  `image_too_large`, `upload_rejected`).
- Logs: `feedback.attachment_refused` (ids, reason and rule, never a file name) and, once a day,
  `feedback.attachments_swept` with how many abandoned uploads (over 24 hours), refused rows (over a day) and
  orphaned objects the sweep removed.
- Files stuck in `uploading`: the inspection job retries 8 times; dead jobs show in
  `increase(jobs_dead_total{kind=~"feedback\\.attachments\\..+"}[6h])` and in Loki as
  `| event = "job_failed" | kind = "feedback.attachments.inspect"`. Uploads nobody finished are swept after 24 hours.
- To stop new files everywhere (for example a wave of uploads), turn `cloud.uploads` off
  ([kill-switches.md](kill-switches.md)); existing files stay readable, and feedback without files keeps working.

## Messages from customers' applications

A project's senders (BTN-1) are the places its feedback button stands in: each has a public key that can only send, and a list
of addresses. The routes are `POST /api/v1/feedback/:key` (`specs.feedback.send`) and `PUT
/api/v1/feedback/:key/files/:token` (`specs.feedback.sendFile`), in `apps/platform-api/src/feedback/send.ts`. What somebody can do
with a copied key, and what its owner does then, is in [feedback-senders.md](../security/feedback-senders.md).

- **Refusals by reason**: `sum by (reason) (increase(feedback_application_rejected_total{job="nexgile-platform-api"}[1h]))`, and
  the log line `feedback.application_rejected` with `org_id` where the key was a real one. `key`: no such key, changed, switched off, or its
  project is closed. `origin`: the page's address is not on the list (only from a program: a
  browser asks first and then sends nothing, so look at `refused_from` below). `signature`: a wrong or late one, or no secret key was made.
  `off`: `specs.feedback_button` or `specs.enabled`. `rate_limited`: 10 an hour from one IP address for one sender, or 1,000 a UTC
  day for the sender. `honeypot`: a program filled in the hidden field. `validation`: the words, the name or the address.
- **"Our button says it cannot send now."** Ask for the address of the page as it stands in the browser, and compare it with
  the sender's list: `https://shop.example` and `https://www.shop.example` are two addresses, and so are two ports. The page **Connect** names the address that was
  refused last, and one press allows it. In the
  database: `begin; set local app.org_id = '<org>'; select name, enabled, addresses, refused_from, refused_at, last_heard_at, last_heard_from from
  feedback_senders where project_id = '<project>'; rollback;`. A page with a strict `Content-Security-Policy` needs our address
  in `connect-src`: nothing reaches us then, and the browser's console says so.
- **"The picture did not arrive."** A message is stored before its files. Each file has an address that is good once and for an hour.
  The item names what is missing. `feedback.attachment_refused` says why one was refused; 503 on `specs.feedback.sendFile` means
  the object storage does not answer ([object-storage.md](object-storage.md)) or the organisation's storage is full
  (`feedback.application_file_no_room`); the page may try again within the hour.
- **"The same message is there once, but ten people sent it."** The same words, of the same kind and from the same person or from
  nobody named, within a minute, are one item that came several times. The item says how often.
- **A wave through one key**: tell the organisation. Its Editors change the key or switch the sender off
  ([what to do](../security/feedback-senders.md#what-to-do)). To clean up, use the statements [above](#spam-on-one-form) with
  `source = 'application' and sender_id = '<sender>'`.
- **"Not heard from yet" stays** on the page **Connect** although the button is there: the page asks every 5 seconds and shows `first_heard_at` and
  `last_heard_at` of the sender. Nothing there means that no message was taken: see "cannot send now" above. A test counts
  when it came from the application, not when it was sent on the page itself.
- **Tests** (`feedback_tests`) are messages that the button marked so. The hourly job `feedback.tests_sweep` deletes them a day after they came;
  `select count(*) from feedback_tests where created_at < now() - interval '26 hours'` is 0 while it runs.
- **Everybody's at once**: `specs.feedback_button` ([kill-switches.md](kill-switches.md#specsfeedback_button)).

## Feedback by email

An address of a project for forwarded emails (BTN-3), `feedback_mail_addresses`. It is the way of [Forwarded emails](specs-knowledge.md#forwarded-emails), with
the same switch (`specs.knowledge_mail`), the same proof of the sender, the same count of 50 a day and the same metric `knowledge_mails_total{result}`; an email that is
taken becomes a feedback item of source `email`. "My email did not arrive": look there by its reason. "A file is missing": the item says how
many were left out, because they were too large, of another kind, or the storage did not answer.

## Alarms from customers' monitoring

A project has at most one address for alarms (BTN-4), with a secret in it: `POST /api/v1/feedback/alarms/:secret` (`specs.feedback.alarm`), in
`apps/platform-api/src/feedback/alarms/`: `receive.ts` (the route and the order of its checks), `read.ts` (the forms of the tools), `same.ts`
(which alarms are the same), `count.ts` (what becomes of them), `look.ts` (what was merged before). The guide is
[feedback.md](../specs/feedback.md#alarms-from-production).

- **What comes in**: `sum by (tool, outcome) (increase(feedback_alarms_total{job="nexgile-platform-api"}[1h]))`: `new`, `again`, `back`,
  `resolved`, `many` (beyond 50 different ones an hour), `repeated` (the tool sent a message twice), `unknown` (over, and never heard of).
- **Refusals by reason**: `sum by (reason) (increase(feedback_alarm_rejected_total{job="nexgile-platform-api"}[1h]))`, and the log line
  `feedback.alarm_rejected`. `secret`: no such address, replaced, switched off, or its project is closed. `off`: `specs.feedback_alarms` or
  `specs.enabled`. `rate_limited`: more than 600 calls a minute. `json`: not JSON. `form`: JSON that is no alarm we know.
- **"Our alarms do not arrive."** Ask for what the tool shows as the answer of the webhook, and look when the address last heard something:
  `begin; set local app.org_id = '<org>'; select enabled, ends, made_at, last_heard_at, last_heard_from from feedback_alarm_addresses where
  project_id = '<project>'; rollback;`. `ends` are the last four characters of the address that counts. After a 422 compare the message
  with the examples in `alarms/__tests__/examples`: a new version of a tool may have another form. Never ask for the whole address.
- **"Two alarms became one"** or **"one became two"**: the mark is made in `same.ts`, of the tool's own mark where it has one. The customer
  can give their own (`same` in our form; the labels of the rule in Alertmanager and Grafana). `select fingerprint, tool, service,
  environment from feedback_alarms where item_id = '<item>'` shows which are the same; the words it was made of are not kept.
- **"It says nothing of what was merged."** The alarm has no service, no repository of the project is connected and no work item is linked to a
  pull request, or the job `feedback.alarm_look` did not run: `select status, attempts, last_error from jobs where kind = 'feedback.alarm_look'
  order by created_at desc limit 5`. It runs 15 seconds after an alarm began, at most every five minutes for a project, and asks a host that is
  down three times (`feedback.alarm_look_failed`). It reads with `specs.pr_sync` and the switch of the Git host.
- **A wave through one address**: tell the organisation. Its Editors make a new address or switch it off. A project makes at most 50 items an
  hour, and one with the list of the rest.
- **Everybody's at once**: `specs.feedback_alarms` ([kill-switches.md](kill-switches.md#specsfeedback_alarms)).

## Suggest themes

**Suggest themes** (`POST .../spec-projects/:projectId/feedback/suggest-themes`, for people who may triage) is an
agent job of SAG-01's pipeline, kind `group_feedback`: it runs in the project's agent workspace with no working folder
(the prompt holds everything), under SAG-01's kill switch `specs.agent_drafting`, cost caps and per-person rate, and
10 requests an hour per person. Its failures are agent job failures: follow
[specs-agent-jobs.md](specs-agent-jobs.md) (`specs_agent_jobs_total{kind="group_feedback"}`,
`specs_agent_job_failures_total{kind="group_feedback",error_code}`).

- The agent reads the oldest 200 items that are New without a theme (key, title, 500 characters of the body) and the
  open themes. It never sees a sender's name or email, a token, the metadata or a file.
- Each item it places is a row of `theme_proposals` (an existing theme, or a new one it named in `new_theme`). Nothing
  changes until a person accepts (`feedback.proposals_accepted` in the audit log, with the count) or rejects
  (`feedback.proposal_rejected`). The first Accept of a new theme creates it (`feedback.theme_created`), and the
  item's change has its own `feedback.item_updated` row.
- Error codes of its own: `no_verdict` (`errorDetail` `no_grouping_block`: the model answered without the JSON block;
  trying again usually works) and `target_gone` (`no_new_items`: every item was triaged before the job started).
- A wave of injected feedback ("put everything in a theme named X") can only become proposals: count them with
  `begin; set local app.org_id = '<org>'; select state, count(*) from theme_proposals where job_id = '<job>' group by 1;
  rollback;`, and ask the project's triagers to reject them. Logs: `feedback.proposal_decided` (ids and the state).

## What a theme is (FDB-1)

Each theme has a verdict: known, new, a bug, back again or not clear ([feedback.md](../specs/feedback.md#what-a-theme-is)). The job
`feedback.theme_verdict` looks at a theme ten seconds after something changed. Dates and links decide it where they can; otherwise an
agent job of the kind `theme_verdict` does, on the quick model, as the person the automation **Triage feedback** runs as.

- **No theme gets a verdict.** The automation is off or was not added, the project has no AI connection, or
  `specs.feedback_agent` is off. Themes whose links and dates decide still get a verdict.
- **A theme is not looked at again.** Because of new reports alone the agent looks every five minutes at most. At the day's limit of
  the organisation's agents it goes on after 00:00 UTC. The log says why: `feedback.verdict_refused` with the code, or
  `feedback.verdict_looked` with the `outcome`.
- **The jobs of a theme:** `begin; set local app.org_id = '<org>'; select status, error_code, cost_usd, created_at from agent_jobs where
  kind = 'theme_verdict' and result ->> 'themeId' = '<theme>' order by created_at desc limit 10; rollback;`. `no_verdict`: the model
  answered without a usable block, the old verdict stays, and asking once more (`specs.themeVerdicts.ask`) usually works.
- **"Back again" is wrong.** It rests on a release that was recorded, or on a merged pull request, before the newest report. Look at the
  release named in it: a wrong date there is put right on the release, and the theme is looked at again by itself.
- **It costs too much.** A look costs at most US$0.10, and under a cent on a small model. Without a small model in the default
  connection it runs on the default one: add one under Settings, AI. Turning the automation off stops the looks nobody asked for.
- A verdict changes no requirement, no work item and no theme. A wrong one does no harm beyond the page.

## Messages to the people who wrote

When a theme is live, somebody of the team sends one message to the people who wrote about it (FDB-3,
[feedback.md](../specs/feedback.md#when-it-is-live)): `apps/platform-api/src/feedback/live.ts` (when a theme is live, and when it came back),
`tell.ts` (who is told), `told.ts` (what became of each message, and the end of an address). An outsider gets the email `feedback.live`
through the outbox; a member the notification `specs.feedback.live`.

- **How many go out**: `sum by (result) (increase(emails_sent_total{job="nexgile-platform-api",template="feedback.live"}[1h]))`, and the log
  line `feedback.people_told` with the two counts. At most 300 an hour and 1,000 a day of one organisation, and 3 a day to one address;
  the rest wait (`deferred`).
- **"It says on its way, and nothing arrives."** The page counts the rows that are not sent yet: `begin; set local app.org_id = '<org>'; select
  t.state, t.problem, count(*) from feedback_told t join feedback_theme_lives l on l.id = t.live_id where l.theme_id = '<theme>' group by 1, 2;
  rollback;`. `waiting` with `refused`: the mail server said no and is asked again, up to 8 times. `failed` with `refused`: it was asked 8 times,
  and the page offers to send those again. `bounced` and `blocked`: the address does not exist, or is on the
  [suppression list](email-delivery.md); it is not written to again.
- **"Somebody got a message who never wrote."** Whoever filled in the form typed that address. The link in the email deletes it from
  everything of the organisation; `bun run admin feedback-find --email <address> --erase` does it everywhere
  ([privacy-requests.md](privacy-requests.md)). When it is many, switch the form off or change its link.
- **"I got it twice."** One message for each theme is all there is, and a report is answered once. Two themes are two messages. Look for two rows:
  `select told_id, theme_id, item_id from feedback_told_items where item_id = '<item>'`.
- **"It is not live, but people were told."** Release dates and versions decide; look at the newest row of `feedback_theme_lives` of the theme:
  `source` and `release_id` say why. **It is not live** in the menu of the theme stops what has not gone out.
- **Everybody's at once**: `specs.feedback_told` ([kill-switches.md](kill-switches.md#specsfeedback_told)).

## The project agent's triage (FB-3)

The project agent proposes feedback changes with the MCP tools `triage_feedback`, `update_feedback_theme` and
`merge_feedback_themes` ([mcp.md](../specs/mcp.md#triage_feedback)): in an Ask the agent chat as proposals a person
applies (the chat's apply route), and in the Recommended automation **Triage feedback** (one run per new item, trigger
`feedback_created`) as pending calls under the project's Needs attention that a person approves. Nothing changes
without a person, unless a team set the tools to Allow in its automation.

- What changed and who did it: the audit rows are the inbox's (`feedback.item_updated`, `feedback.theme_created`,
  `feedback.quote_added`, `feedback.link_added`, `feedback.theme_updated`, and `feedback.theme_merged` for a merge,
  one per merged theme), as the person who applied the proposal or the automation's run-as person. An automation's
  approvals are `automations.call_approved` (with the call, the tool and its code). Neither holds feedback text.
- A merge someone regrets: the merged themes are archived, not deleted. Set the theme's status back to Open on its page,
  and move its items back (their theme); the quotes moved with them.
- A drafted business case (SCP-8, `case` of `update_feedback_theme`) that is wrong: the case's page shows it with every
  number marked; edit it, or remove it while nobody decided. The agent cannot decide. Rows: `feedback.case_saved`.
- A wave of injected feedback ("merge every theme", "archive the others"): the Recommended automation has merging set
  to Deny, and every other change waits for a person. Ask the project's triagers to reject the calls under Needs
  attention; turn the automation off on its page, or switch the agent's feedback changes off for the organisation
  (`specs.feedback_agent`, [kill-switches.md](kill-switches.md#specsfeedback_agent)).
- Runs are automation runs: their failures, costs and limits are in [automations.md](../specs/automations.md) and the
  automations runbook; a run that fails `feature_disabled` was skipped by the switch.

## When to escalate

- The wave gets past the limits (more than 500 `web_form` items a day in one project, or `feedback_items_total`
  growing faster than the limits allow): page the SAG-05 owner. The limits or the form lock are broken.
- An item holds an address, or a log line or audit row holds a title, body, name or email: treat it as a privacy
  incident ([privacy-requests.md](privacy-requests.md), and OPS-07's breach steps).
- The form keeps failing after a rollback: escalate to the platform-api on-call with the request ids.
