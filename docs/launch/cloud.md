# Cloud launch

Current stage: internal

How Nexgile Cloud goes from internal use to general availability (OPS-10, #422): the stages and their limits, how the
stage changes, when the launch pauses, and the sign-offs `bun run launch:check --product cloud` reads. Every row of
the gate is in [checklist.md](checklist.md); the guide for beta organisations is
[beta-onboarding.md](beta-onboarding.md).

**Status: Confirmed.** The stage limits below were confirmed on 2026-12-03 (the owner's decision, delegated to
dev209), as the History table at the end of this page records. The "Current stage" line above changes only through a
stage-change pull request (see [Changing stage](#changing-stage)). `scripts/launch/__tests__/stages.test.ts` checks
that the line names a stage and that this page has a line for every sign-off the gate asks of Cloud.

## Stages

| Stage | Who | Limits | Enter when | Leave when |
|---|---|---|---|---|
| 0 Internal (`internal`) | Nexgile staff organisations in production | The beta allow-list holds the staff domain only | Production is deployed (OPS-03), and PLT-03's sign-in client for production is registered at the account server (staging needs its own client first, PLT-03 step 14) | 14 days of daily use; G11 is measured over them |
| 1 Closed beta (`closed-beta`) | Invited organisations | 10 organisations, 50 people, `PLATFORM_MAX_RUNNING_RUNNERS` 20 or less | `launch:check --stage closed-beta` passes and Aryan signs the stage change | 14 days at the beta SLO targets, no open follow-up of a severity 1 or 2 incident, no data-loss or cross-tenant incident, and every beta organisation interviewed once |
| 2 Open beta (`open-beta`) | The waitlist, invited in batches | 100 organisations, at most 25 new a week, the runner cap at 50% of OPS-08's measured capacity | `launch:check --stage open-beta` passes | The GA criteria below hold |
| 3 GA (`ga`) | Everyone (`cloud.beta_allowlist` off) | The runner cap at 70% of measured capacity, autoscaling on | `launch:check --stage ga` passes and Aryan signs | Not applicable |
| Paid (`paid`) | Paying organisations | As at GA | `launch:check --stage paid` passes (P01 to P04) | Not applicable |

`launch:check` counts the people and organisations of a stage from the launch status (`externalOrgs` and
`externalUsers`, `GET /internal/v1/ops/launch-status`). Organisations whose owners are all on a staff domain
(`PLATFORM_STAFF_EMAIL_DOMAINS`) are left out, and so are the synthetic one (`nexgile-synthetic`) and the load-test
ones (`nexgile-load-*`).

### GA criteria

These are the rows of `--stage ga`, GA01 to GA07 in [checklist.md](checklist.md#general-availability---stage-ga):

- the GA SLO targets met over the last 30 days;
- OPS-08's GA scenario passed at full scale;
- OPS-09 closed: the help pages, a docs review in 15 minutes or less, and support at its GA response targets for 90%
  of tickets over 30 days;
- every P1 issue labelled `product: cloud` closed, or deferred in writing by Aryan;
- a quarterly region game day within 90 days (OPS-06);
- an on-call rota of at least 3 people;
- terms without beta clauses, signed off by counsel (OPS-14).

## Changing stage

1. Run the gate for the next stage against production and keep its JSON:

   ```bash
   bun run launch:check --product cloud --stage closed-beta --env production \
     --status-file status.json --web-url https://app.<domain> --json launch-closed-beta.json
   ```

   `status.json` is the output of `bun scripts/launch-status.ts`, run from `apps/platform-api` as a one-off task of
   the current platform-api image ([checklist.md](checklist.md)).
2. Open a pull request that changes the "Current stage" line of this page, adds a row to the History table, and
   attaches the JSON. Aryan approves it. The gate must be open: every required row passes.
3. After the merge, an operator applies the stage's flags and allow-list with OPS-16's commands, giving the pull
   request as the reason ([kill-switches.md](../runbooks/kill-switches.md)):
   - Closed beta: `bun run admin beta add --org <slug> --note "<pull request>" --operator <email>` for each invited
     organisation. `cloud.beta_allowlist` stays on.
   - Open beta: the waitlist in batches, `bun run admin beta invite --waitlist <id> --operator <email>`, at most 25 new
     organisations a week.
   - GA: `bun run admin flags set cloud.beta_allowlist --enabled false --reason "<pull request>" --operator <email>`.
   - Each stage sets `PLATFORM_MAX_RUNNING_RUNNERS` to its runner cap through the deploy (OPS-03).

## Pausing

Pause sign-ups and stop inviting **at once** when any of these happens:

- any cross-tenant exposure, or confirmed data loss;
- a severity 1 incident that lasts more than 1 hour;
- the 30-day error budget of any SLO is spent ([slo.md](../cloud/slo.md)).

To pause:

```bash
bun run admin flags kill cloud.signup --reason "<incident>" --operator <email>
```

Then stop sending invitations: no `beta add` and no `beta invite` until the restart decision. People already in
keep working; turning the product off for them is a separate decision, made with the kill switches of
[kill-switches.md](../runbooks/kill-switches.md).

Record the pause in the History table below: the date, the reason and the incident. The incident's postmortem
(OPS-04) records it too. To restart, Aryan decides once the cause is fixed, and the History table records the
decision. Then `bun run admin flags set cloud.signup --enabled true --reason "<decision>" --operator <email>`.

OPS-04's incident process (`docs/runbooks/incident-response.md`, OPS-04 M3) links to this section; once that runbook
exists, `scripts/launch/__tests__/stages.test.ts` fails until it does.

## Sign-offs

The manual parts of the gate. To sign one off, tick its line and add who checked, the day, and a link to the private
record (never the record itself), for example
`- [x] G08 Pen test retest letter (checked by <name>, 2027-01-20, https://drive.example/private/retest)`. A sign-off
with a window of 30 or 90 days ([checklist.md](checklist.md)) has to be done again before it runs out: add a new line,
since the newest dated line counts.

- [ ] G08 Pen test retest letter
- [ ] G10 Suspension drill on staging
- [ ] G12 Test page reached on-call within 5 minutes
- [ ] G12 On-call rota has at least 2 people
- [ ] G16 Counsel signed off the legal texts
- [ ] G16 Counsel answered on hosted use of the Claude Agent SDK
- [ ] G17 Aryan accepted the cost figures
- [ ] G17 Budget alerts active
- [ ] G18 Every kill switch toggled on staging
- [ ] G19 Beta support mailbox answered a test message
- [ ] G19 Onboarding guide followed by someone outside the team
- [ ] G22 Production email passes SPF, DKIM and DMARC
- [ ] P01 Test charge and refund in test mode
- [ ] P01 Test charge and refund in live mode
- [ ] P02 Counsel signed off the terms with paid plans and the price list
- [ ] P03 Aryan confirmed invoicing and tax handling
- [ ] GA03 Docs review in 15 minutes or less
- [ ] GA03 Support met its GA response targets for 90 percent of tickets over 30 days
- [ ] GA06 On-call rota has at least 3 people
- [ ] GA07 Counsel signed off the terms without beta clauses

## After launch

`.github/workflows/launch-check.yml` runs `launch:check --stage <current stage>` against production every Monday,
for Cloud and for Specs, and keeps each report as the run's `launch-<product>` artefact for 90 days. While a required
row of the current stage is not a pass, it keeps one issue open, "Launch gate: Cloud rows not passing" (label
`launch: gate`), listing those rows (for example a drill that is overdue), and it closes the issue when they pass
again. At stage 0 there is nothing launched to watch: the gate is skipped, and an open issue is closed. In the first
week of each quarter the same workflow opens a reminder issue (label `launch: reminder`) for HND-04's re-check of the
four required MCP clients (#452) and RUN-11's terms review of the subscription sign-ins
([cloud-providers.md](../cloud-providers.md#terms-review-run-11-step-1)).

Run it by hand (Actions > Launch check > Run workflow) with `force_failure` to see the issue a failing row opens; the
next run without it closes the issue. `today` acts as if the run were on another day, for example `2027-01-04` for the
quarter's reminder. `scripts/launch-weekly.ts` opens and closes the issues; it is the only step with a token that can
write them. The production status comes from the one-off task above, started with the `launch_status_role_id` role of
OPS-02's ci-access module (GitHub environment `production-launch-status`); until OPS-02 M4 adds that step, the rows
that need the status read "unknown" in the issue.

## History

| Date | Change | Record |
|---|---|---|
| 2026-12-02 | Page created at stage 0 (internal); stage limits proposed, waiting for Aryan's confirmation | OPS-10 #422 |
| 2026-12-03 | Stage limits confirmed (owner's decision, delegated to dev209) | [#422](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/422#issuecomment-7363075053) |
