# A proposal: which switches to turn on first

Status: LST-6 (#2406), part of the plan "Cowork without gaps" (#2293). It belongs with
[feature-flags.md](feature-flags.md), which says how a switch works, and the guide index
[README.md](README.md).

Every new part of Cowork ships behind its own switch, off, until the owner turns it on. Today all **61** Cowork
rollout switches (`cloud.*`, not the 16 kill switches) are off. This page proposes an order for turning them on: which
to turn on first, who to turn each on for, and what to watch afterwards.

**This is a proposal. It turns nothing on.** Turning a switch on is the owner's to do, under Settings or with
`bun run admin flags set <key> --allow-org <org> --reason "…" --operator <you>` (or `--percent`, `--enabled`). A
switch is off again within seconds of being turned off, and the data a feature already wrote stays. Read
[feature-flags.md](feature-flags.md) for `allowOrgs`, `percent`, `environments` and the order the rules are read in.

**Two things hold for the whole list:**

- `cloud.ai` is the master AI switch (a kill switch, on). Every switch marked **(AI)** below does nothing for an
  organisation that said it uses no AI (Settings > AI), or wherever an operator turned `cloud.ai` off.
- `cloud.previews` and `cloud.web_editor` do nothing until a preview domain and its certificate are set on the
  platform (`PLATFORM_PREVIEWS_ADDRESS`). Set that first, or these two turn on and still show nothing.

How to read a row: **what it gives** is what a person gets when the switch is on; **watch** is the one thing to keep
an eye on after you turn it on.

---

## Wave 1 — turn on for everyone first

Low risk: these only read, run per person, or keep nothing outside the platform, and each reverses in seconds. Turn
them on for the whole organisation (start with the two test organisations, `acme-dev` and `globex-dev`).

| Switch | What it gives | Watch |
|---|---|---|
| `cloud.prompt_hints` | a hint under the message box when a first message leaves out something important (no model, nothing stored) | nothing — a person can turn it off for good |
| `cloud.push` | phone and computer notifications while the web app is closed, per person | delivery errors in the logs |
| `cloud.findings` | the Security page: one read-only list of what is weak, from every source | nothing — it only reads |
| `cloud.pull_request_page` | pull requests in Cowork, read and acted on in the person's own name | the Git host's rate limits |
| `cloud.public_code_check` | new lines checked against open projects before a pull request | false matches on the card |
| `cloud.languages` | the app in other languages, with English as the fallback | the languages page (who read the machine translations) before you call a language ready |
| `cloud.repository_wiki` **(AI)** | a wiki per repository that the agent keeps up to date | model spend (it counts in budgets) |
| `cloud.code_completion` **(AI)** | inline completions in the code editor, per person | per-person model spend |
| `cloud.folder_download` | a folder of a workspace downloaded as one .zip file | nothing risky |
| `cloud.look_back` **(AI)** | a retrospective of a chat, capped at 3% of its cost | model spend |
| `cloud.memory_tidy` **(AI)** | a review of memory notes; nothing changes without a yes | nothing risky |
| `cloud.adoption_numbers` **(AI)** | read-only numbers on whether agents help | the once-a-day job that reads pull requests from the Git hosts |
| `cloud.page_edits` **(AI)** | by-hand element edits in the Browser panel | nothing risky |

---

## Wave 2 — turn on next, per feature area

More value, but each costs model or machine time, or needs a prerequisite. Turn a group on once its prerequisite is
met, and watch the spend.

**2a — need the preview domain first (`PLATFORM_PREVIEWS_ADDRESS`)**

| Switch | What it gives | Watch |
|---|---|---|
| `cloud.previews` | a preview address for an app running in a workspace | the domain and certificate are set; an address leads nowhere within seconds when off |
| `cloud.web_editor` | VS Code in the browser, per-person settings kept | same preview domain; addresses die in seconds when off |
| `cloud.published_creations` | creations with a shareable address, served from a kept copy | who each creation is shared with (the organisation, named people, or anyone with the link) |

**2b — pull-request automation (turn on in this order)**

| Switch | What it gives | Watch |
|---|---|---|
| `cloud.auto_review` **(AI)** | a read-only agent reviews each pull request and commit; it never approves and never asks for changes | the Settings numbers and the REVIEW.md limits |
| `cloud.auto_approve` **(AI)** — needs `auto_review` | a rule may approve small pull requests after 14 watch-only days; it never merges; the "Agents never approve" lock stays owner-only | the 14-day watch-only record before it approves; an approval is taken back when it stops holding |
| `cloud.weakness_search` **(AI)** — needs `findings` | whole-repository weakness scans into the Security list | model spend and the scan schedule |

**2c — machine time (watch runner and compute spend)**

| Switch | What it gives | Watch |
|---|---|---|
| `cloud.containers` | Docker inside a workspace | compute spend |
| `cloud.side_services` | PostgreSQL, MySQL and Redis beside a workspace, no Docker | disk and compute |
| `cloud.environments` | environments built ahead so new workspaces start ready | build machines |
| `cloud.platform_code_index` | a code index so code questions need no workspace | the index machines |
| `cloud.phone_emulator` | an Android phone in a workspace for a built app | compute — a running phone costs |
| `cloud.desktop_screen` | a screen in the runner for programs that are no web page | compute |
| `cloud.thread_machines` | each thread on a machine of its own | spend — every such machine costs what a workspace costs |

**2d — new doors into work (each runs with a person's rights and the same limits)**

`start_outside`, `task_starts`, `comment_commands`, `chat_programs`, `ticket_agents`, `incident_agent`,
`workstream_goal` — all **(AI)**. They let work begin from the API, a schedule, a pull-request comment, a chat
program, a ticket, an alarm, or a numeric goal. **Watch:** the audit of what each door starts; the rights and limits
are the starting person's, and no door gets around sign-in, rights, approvals or limits.

**2e — more AI surfaces (watch model spend)**

`voice_talk`, `dictation_languages`, `company_map`, `data_agent`, `shared_chats` — all **(AI)**. `data_agent` reads
the organisation's databases read-only, with hidden columns and a record of every question; a workspace gets rows,
never the password — **watch** that query record. The rest: model spend.

**2f — reach a person's own computer**

`handoff` **(AI)**, `local_folder` **(AI)**, `terminal_program` **(AI)**, `tunnels`. A chat moves between the desktop
app and a cloud workspace, works with the person's folders, or reaches a workspace over SSH. **Watch:** these touch a
person's own machine; each is the person's own chats only, and a command asks at the computer first.

**2g — attack tests (SCN-6)**

| Switch | What it gives | Watch |
|---|---|---|
| `cloud.attack_tests` **(AI)** | tests against a running app the organisation owns and has proven, after an owner accepts a fresh-sign-in agreement; a gateway lets only the agreed addresses through, and what is found goes into `cloud.findings` | the gateway (only agreed addresses leave); the findings it writes; **and two things to know: until you name the domain of a test system in `PLATFORM_ATTACK_TEST_DOMAINS`, only names under `.test` can be a target, which no public DNS knows ([which names](attack-tests.md#which-names-may-be-a-target)); and a run gets no password of the agreed test accounts, so it tries the rights between two accounts only where it can make an account or a session by itself** |

---

## Wave 3 — one organisation at a time, after its #2294 steps

These change who reaches what, with which rights, or let work into a customer's network. Each description says "turned
on for one organisation at a time." Turn each on for a single organisation, after its steps on #2294, and watch the
named risk. None loses access silently: what was set stays stored while the switch is off.

**3a — into a customer's network** (need `specs.knowledge_relay` and `specs.knowledge_connections`)

`git_relay`, `private_network`. Git servers, package servers, APIs and databases inside a customer's network, reached
through the customer's own relay. **Watch:** only the relay's named systems are reachable; closing the switch ends
open connections within seconds.

**3b — own machines and addresses**

`own_machines`, `ip_list`, `repository_rights`. **Watch:** `ip_list` can lock a whole company out — use its
watch-only mode first; `repository_rights` can close a workspace for someone who may not read one of its repositories.

**3c — identity and credentials**

`org_sign_ins`, `personal_sign_ins` **(AI)**, `personal_secrets` **(AI)**, `person_commits` **(AI)**,
`signed_commits` **(AI)**, `identity_tokens`. **Watch:** with whose rights an agent reads
and writes elsewhere, and who stands as the committer. Secrets stay on the platform and are hidden in every result,
log and record; a workspace gets a short-lived token for one step, never the key.

**3d — money and governance**

`person_budgets`, `rule_sets`, `own_roles`, `message_rules` **(AI)**, `plugin_rules` **(AI)**, `settings_api`.
**Watch:** where several rules meet, the strictest wins; `person_budgets` copies the two months before, once, when you
turn it on.

**3e — cost multiplier and beta**

`gpu_size` (needs a plan that names the `gpu` size and nodes with a card; a card costs many times an ordinary
machine), `beta_allowlist` (only during a closed beta — while on, a first sign-in is refused for anyone not on the
list).

---

## The 16 kill switches — leave on

These default on and are meant to stay on. You turn one **off** only in an incident; each has a section in
[docs/runbooks/kill-switches.md](../runbooks/kill-switches.md). Do not turn them on as part of a rollout — they
already are.

`cloud.ai` · `cloud.azure_devops` · `cloud.bitbucket` · `cloud.browser_tool` · `cloud.code_graph` ·
`cloud.code_history` · `cloud.cowork.direct` · `cloud.desktop_workspaces` · `cloud.email` · `cloud.runner.wake` ·
`cloud.signin` · `cloud.signup` · `cloud.tasks.start` · `cloud.terminal` · `cloud.uploads` · `cloud.workspace.create`
