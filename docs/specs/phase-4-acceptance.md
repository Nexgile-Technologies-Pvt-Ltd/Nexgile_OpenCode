# Phase 4 acceptance

What proves that Phase 4 of the platform plan is done, how to run that proof, and what its last runs measured.
Plan §8 says Phase 4 is done when "two people edit the same requirements document at once, one approves the phase,
work items are generated, one runs as a cloud task whose PR links back, and the desktop app lists the same work items
over MCP". Each issue of the phase tests its own part; SPC-18's journey
(`apps/web/e2e/specs/phase4-journey.e2e.ts`, tag `@phase4`) tests them together, as a team of four people does them,
several at the same moment.

## What the journey does

A fresh organisation with four people, each in a browser context of their own (seeded people on the local stack):

| Name in the journey | Seeded person | Organisation role | Project role |
|---|---|---|---|
| Asha | `owner@acme.test` | owner | Owner |
| Ben | `editor@acme.test` | editor | Editor |
| Chen | `member@acme.test` | editor | Editor |
| Vik | `viewer@acme.test` | viewer (view-only) | none: reads through the organisation role |

`admin@acme.test` is not invited: they play a person of another organisation. Asha makes project `NEX` (visible to the
organisation, so Vik reads it as a Viewer), connects a
copy of the fake GitHub's `specs-demo` repository and a cloud workspace on it; Ben and Chen are that workspace's
editors. The cloud thread's model is a scripted one (`apps/web/e2e/specs/support/phase4-model.ts`): it writes a file,
commits, pushes its branch, opens a pull request `NEX-1: Count failed sign-ins` whose body links the item, and reports
the run finished.

Each step is a `test.step` whose title names the issues that own it, so a failure goes to the right owner:

| Step | What happens | Owners | Budget |
|---|---|---|---|
| 1 | Asha creates the feature spec "Account lockout", adds Ben and Chen as Editors; Vik reads the project through the view-only role | SPC-16, SPC-01 | |
| 2 | Asha and Ben type over criteria 1 and 2 of the requirements at the same time for 20 seconds; each sees the other's caret and name; both pages and the stored Markdown agree | SPC-02, SPC-03, SPC-15 | p95 of the delay from a key typed on one page to it showing on the other: 500 ms |
| 3 | Chen, in Suggesting, replaces "5 attempts" with "3 attempts"; Ben accepts it while Chen comments mentioning Ben; Ben gets one mention notification and replies; Chen resolves the thread | SPC-04, SPC-05, PLT-12 | |
| 4 | Two approvals required with Ben as an approver; Asha and Ben confirm at the same moment: the phase is approved once (one `specs.phase.approved` in the project's activity), each approval keeps its approval version, and Chen's open editor shows the approved banner and turns read-only | SPC-07 | 2 s for each |
| 5 | Asha approves the design alone, types three tasks into the empty `tasks.md` (starting with `- [ ] `) and approves them: `NEX-1` to `NEX-3`; she assigns `NEX-1` to Ben and `NEX-2` to Chen, who are each told once | SPC-07, SPC-03, SPC-10, PLT-12 | |
| 6 | Ben and Chen press **Run in cloud** on `NEX-1` at the same moment: one run starts, by Ben; Chen is refused | HND-02, SPC-10 | |
| 7 | The thread starts: `NEX-1` is In progress on all four pages; its pull request is titled `NEX-1: …` and links the item; with its checks passing the item is In review | HND-02, SPC-12 | 10 s from the run moving the item to In progress (its history's time) to all four pages showing it |
| 8 | An MCP client signs in as Chen (OAuth, consent in Chen's browser), lists `NEX-2` only and starts it; Asha's open work item list shows it | HND-01, HND-06, SPC-10 | 5 s |
| 9 | The pull request is merged on GitHub: `NEX-1` is Done; its history names a person, the agent and GitHub | SPC-12 | |
| 10 | Asha exports the spec: one new branch and pull request whose `.nexgile/specs/account-lockout/*.md` files equal the stored Markdown | SPC-13 | |
| 11 | Vik opens every document, the resolved thread and the item, and the API refuses Vik's edit, suggestion, comment and approval (403); the outsider gets 404 from the API and the not-found page | SPC-01 | |
| 12 | The requirements history lists Asha, Ben and Chen as authors and the two approval versions of step 4 | SPC-06 | |
| 13 | Asha reopens the design; Chen can edit again, types a sentence offline, reloads while the document cannot connect, and comes back: Asha sees the sentence, stored once | SPC-02, SPC-03, SPC-07 | 2 s to Editing again; 5 s from coming back to Asha seeing it |
| 14 | The spec page, the work item page and the work item list pass axe (no serious or critical violation) | WEB-11, SPC-16, SPC-10 | |

After the steps, each of the four lists the project (and only it) in the organisation, and the seeded "Acme Dev"
organisation holds as many members, projects, specs and work items as before the run (read through the API before and
after).

The concurrent actions (two typists, two approvals, two **Run in cloud** presses) are `Promise.all` over two browser
contexts. Every action goes through the web app, the API as a signed-in person, or MCP; nothing writes to the database
and no test-only route of the product is used. The fake GitHub's own `/_dev/` routes stand in for what people do on
GitHub (the checks finishing, the merge).

## The step log and budgets

The journey writes `apps/web/e2e/reports/phase4-journey.json` as it goes (`E2E_PHASE4_REPORT` names another file):

```json
{
  "journey": "phase4",
  "startedAt": "2026-12-03T20:30:00.000Z",
  "budgetScale": 1,
  "steps": [
    { "step": 2, "title": "Asha and Ben type …", "owners": ["SPC-02", "SPC-03", "SPC-15"], "start": "…", "end": "…",
      "pass": true, "values": { "keys": 166, "typingP95Ms": 61, "typingP95MsBudget": 500, "maxMs": 140 } }
  ]
}
```

A step is written when it starts and again when it ends, so a failed run keeps every step up to the failing one, with
its first error line. It holds step names, times and numbers only: no cookie, token or document text.

A step that misses its budget fails with "step <n> (<owners>): <value> <ms> ms is over its budget of <ms> ms".
`E2E_PHASE4_BUDGET_SCALE` multiplies every budget (default 1); `E2E_PHASE4_BUDGET_SCALE=0.01` makes the journey fail
at step 2, which shows the budgets are enforced.

## Running it locally

The cloud run (steps 6 and 7) runs its thread in a runner container, so the stack needs the runner image and
`NEXGILE_DEV_RUNNERS=provider`; without them the journey is skipped, saying so.

```bash
bun run runner:image
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_REUSE_STACK=1 bun run test:e2e:web -- --project=chromium --grep @phase4
# watching the four browsers
NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_REUSE_STACK=1 bun run test:e2e:web:headed -- --grep @phase4
```

`NEXGILE_DEV_RUNNERS=provider` can instead go into `infra/.env.local`. On Linux, RUN-09's AppArmor profile must be
loaded (`sudo infra/runner/security/load-apparmor.sh`) and OPS-01's notes on `PLATFORM_INTERNAL_HOST` and
`NEXGILE_DEV_CONTAINER_HOST` apply ([local stack](../cloud/local-stack.md)). Where Docker Hub refuses the base image
pull (429), build from a mirror of the same digest:
`bash infra/runner/build-image.sh --build-arg BUN_IMAGE=mirror.gcr.io/oven/bun@sha256:<the Dockerfile's digest>`.

The journey takes about 2.5 minutes on the local stack (140 s in a 4-core cloud container); the browsers are Chromium
only (the frame-timed typing step measures the stack, not the browser).

## In CI

CI is to run it in a `phase4` job of `.github/workflows/web-e2e.yml`, on every pull request the workflow runs for and
on every push to `main`, beside the main suite (which then leaves `@phase4` out): the job builds the runner image from
`cloud-runner.yml`'s build cache, loads the AppArmor profile, starts the stack with `NEXGILE_DEV_RUNNERS=provider`,
runs `--grep @phase4` in Chromium, and uploads the step log, the Playwright report and traces and the stack logs as
`phase4-journey-<attempt>` after the secret scan, kept 30 days. OPS-03 calls this workflow as its deploy gate, so a
failing journey would then block a deploy.

That job is written but not yet on `main`: pushing a change to a workflow file needs GitHub's `workflow` permission,
which SPC-18's push did not have. The change is on issue #504 for someone with that permission to push. Until then the
main suite runs `@phase4` too, and the journey skips there (no runner containers), saying so.

## On staging

OPS-03 is to run `@phase4` against staging after each staging deploy, with a failure blocking promotion. On staging
the development sign-in does not run, so with `E2E_STORAGE_STATE_DIR` set the journey takes its staging path
(`apps/web/e2e/specs/support/phase4-staging.ts`):

- **People:** OPS-03's `scripts/deploy/staging-sign-in.ts` writes storage state for the entries `specs-asha`,
  `specs-ben`, `specs-chen` and `specs-vik` of the `staging` environment's `NEXGILE_STAGING_TEST_USERS` into
  `E2E_STORAGE_STATE_DIR`; `E2E_PHASE4_PEOPLE` (`{ "asha": "<email>", "ben": …, "chen": …, "vik": …, "outsider": … }`,
  no passwords) gives the journey their emails. `outsider`, a person in none of the journey's organisations, is
  optional: without it step 11's 404 for an outsider is checked on the local stack only, and the step log says so.
  The journey refuses a value that is not JSON, misses one of the four, names one person twice, has a key it does not
  know or an email that cannot name a storage state file, without printing the value.
- **Model:** OPS-08's staging fake model with the script `infra/load/fake-llm/scripts/phase4.json`, as an "OpenAI
  Compatible" connection: `E2E_PHASE4_MODEL_URL` is its base URL as the runner reaches it, `E2E_PHASE4_MODEL_ID` its
  model id (default `fake-phase4`). It runs the same four steps as the local scripted model, but cannot read the task,
  so its pull request's body names `NEX-1` without the item's link; step 7 checks for the key there. RUN-09 must list
  the journey's organisations (`e2e-…`) as allowed to reach it.
- **"Acme Dev"** is the local stack's seed, so the closing check of its counts runs on the local stack only.
- **GitHub:** connecting staging's test installation and merging through its REST API need the test GitHub App and
  repository, which wait on the owner (issue #580, section B). Until they exist the journey skips on staging itself
  (a web address that is not this machine), saying so; local staging (below) uses the fake GitHub.
- **Clean-up:** the organisation is left for OPS-03's daily clean-up of `E2E ` organisations older than 24 hours.

### Local staging

Until OPS-03's staging and its test people exist (issue #580, sections A and D), the staging path runs against the
local stack standing in for staging: provider runners, the built web app (`--web=dist`) and the fake GitHub.
`apps/web/e2e/specs/support/local-staging.ts` seeds the four people (`specs-asha@specs.test` …, and
`specs-outsider@specs.test`) by signing each in through the development provider's page as a new person, writes their
storage states the way `staging-sign-in.ts` is to (`<folder>/specs-asha.json` …, mode 0600, the web origin's cookies
only), serves OPS-08's fake model with `phase4.json` behind the stack's model front (the address runner containers
may reach), and writes the variables to `<folder>/phase4.env`. It keeps the model running until it is stopped.

```bash
bun run runner:image
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --web=dist --detach
NEXGILE_DEV_RUNNERS=provider bun apps/web/e2e/specs/support/local-staging.ts --out /tmp/phase4-staging &
set -a; . /tmp/phase4-staging/phase4.env; set +a
NEXGILE_DEV_RUNNERS=provider bun run test:e2e:web -- --project=chromium --grep @phase4
kill %1    # takes the fake model off the front
```

The journey's organisations are kept, as on staging; `bun run cloud:reset --yes` clears them.

## Results

| Run | Where | Result | Step 2 typing p95 | Whole journey |
|---|---|---|---|---|
| 2026-12-03 21:13 UTC | local stack, provider runners, 4-core container, Chromium | pass, 14 of 14 steps | 14 ms | 138 s |
| 2026-12-03 21:15 UTC | the same, next run | pass, 14 of 14 steps | 11 ms | 141 s |
| 2026-12-03 21:18 UTC | the same, next run | pass, 14 of 14 steps | 13 ms | 142 s |
| 2026-12-03 21:21 UTC | the same, `E2E_PHASE4_BUDGET_SCALE=0.01` | fails at step 2: "step 2 (SPC-02, SPC-03, SPC-15): typingP95Ms 18 ms is over its budget of 5 ms" | 18 ms | stopped at step 2 |
| 2026-12-10 00:00 UTC | local staging (above): the staging path with `specs-asha`, `specs-ben`, `specs-chen`, `specs-vik` and `specs-outsider` from their storage states, OPS-08's model with `phase4.json`, the built web app | pass, 14 of 14 steps | 8 ms | 97 s |
| 2026-12-10 00:02 UTC | the same, next run | pass, 14 of 14 steps | 10 ms | 95 s |
| 2026-12-10 00:04 UTC | the same, next run | pass, 14 of 14 steps | 18 ms | 100 s |
| 2026-12-10 00:06 UTC | local stack, provider runners, the built web app (no `E2E_STORAGE_STATE_DIR`) | pass, 14 of 14 steps | 11 ms | 93 s |

In the three passing runs the other budgets measured: the lock 420 to 542 ms and Chen read-only 484 to 592 ms (2 s),
In progress on all four pages 1.7 to 2.8 s after the run moved it (10 s), the MCP change on Asha's list 868 to 889 ms
(5 s), Editing again 947 to 1050 ms (2 s), and Asha seeing the offline sentence 811 to 1318 ms (5 s).

Earlier runs found five product bugs, fixed beside SPC-18 in the issues that own them: typing `- [ ] ` started a
bullet list instead of a task (SPC-03); the Approve dialog could approve a revision older than the text just typed
(SPC-07, 409 `stale_revision`); queries sent together on one transaction hung Bun's SQL until its idle timeout and then
stalled the job worker (SPC-10, SPC-12, HND-02); an assignment notice was dropped when the same person was assigned an
item of the same key in another organisation within five minutes (SPC-10); and going offline could leave the editor
saying "Saved" until the socket's closing handshake ended (SPC-03).

In the four 2026-12-10 runs the lock took 285 to 405 ms and Chen read-only 300 to 440 ms (2 s), In progress 409 to
656 ms (10 s), the MCP change on Asha's list 821 to 926 ms (5 s), Editing again 418 to 443 ms (2 s) and the offline
sentence 807 to 1300 ms (5 s). The first local staging runs found three more bugs, fixed in SPC-18's commit: the
mention typed `@spe`, which every `specs-` person matches, so the journey now types the shortest prefix only Ben has;
the built web app's server (`web:serve`, WEB-10) closed an event stream after 10 quiet seconds, because Bun's default
idle timeout applied (now 255 s, the most Bun allows); and OPS-08's fake model answered Auto mode's reviewer with prose,
so the cloud run's first command waited for a person (it now allows at once).

The run on staging itself waits for OPS-03's staging deploy, the staging test people and the test GitHub App, which
moved to #580 (A, B and D); local staging stands in for it until then, and its link goes here once it has passed.

## The desktop check

By hand, once per phase: in the desktop app add a source of type MCP, transport `http`, URL `<cloud>/mcp`, sign-in
OAuth; sign in as Chen in the browser; in a chat with that source ask for "my work items": `NEX-2` is listed. The
result is on issue #504.

Last done 2026-12-10 against local staging, as `specs-chen@specs.test`, with the desktop app built from SPC-18's tree
under Xvfb and Playwright in place of hands: **Settings > Account > Nexgile Cloud > Sign in** (which makes the source
`nexgile-specs`, MCP over http to `<cloud>/mcp`, OAuth) with Chen's browser a page signed in as Chen; the consent page
said "Signed in as specs-chen@specs.test", the source was connected, **Work items** listed `NEX-2` (once per journey
organisation), and with **Nexgile Specs** turned on in the chat's Sources a DeepSeek (`deepseek-chat`) chat asked "What
are my work items?" called `list_work_items` and answered with `NEX-2` only. Its `get_work_item` on the key, which five
organisations share, came back as an MCP SDK schema error rather than `ambiguous_item` (reported on HND-01, #386).

Before that, 2026-12-03 against the local stack, with the desktop app built from SPC-18's tree under Xvfb and Playwright
in place of hands (the source written as its `config.json`, **Sign in to Nexgile Cloud** pressed on the MCP Servers
page, Chen's browser a page signed in as Chen): the consent page said "Signed in as member@acme.test", **Allow** brought
the source to Connected with 10 tools, and a DeepSeek (`deepseek-chat`) chat asked "What are my work items?" called
`list_work_items` once and answered with one item, `NEX-2` (Chen's), and not `NEX-1` or `NEX-3`.
