# Specs launch

Current stage: internal

How Nexgile Specs goes from internal use to general availability (OPS-10, #422). Specs follows the stages, the
stage-change pull request and the pause rules of [cloud.md](cloud.md), with `--product specs`, once the Specs P0
issues are done (S01). This page holds Specs' own current stage, its sign-offs and its history. Every row of the
gate is in [checklist.md](checklist.md): Specs needs G02 to G22 and S01 to S06 at the closed beta.

**Status: Confirmed.** As for Cloud, the stage limits were confirmed on 2026-12-03 (the owner's decision, delegated to
dev209), as the History table records.

## What differs from Cloud

- The rows: Specs needs S01 to S06 on top of G02 to G22 (G01 is Cloud's P0 list; S01 is Specs').
  - S02: Specs' SLOs.
  - S03: OPS-12's Specs isolation suite.
  - S04: OPS-08's L6 and L7.
  - S05: the Specs retest letter.
  - S06: the help pages and the Specs kill switches.
- The kill switches to toggle on staging before the closed beta (S06) are the `specs.*` switches of OPS-16's registry
  ([kill-switches.md](../runbooks/kill-switches.md)).
- The limits are counted the same way, from the launch status. Until Specs has an allow-list of its own, the closed
  beta's organisations are the Cloud beta's: `specs.enabled` is the switch that turns Specs off for everyone.
- Two synthetic checks moved here from OPS-04 (#463), as its Specs criterion says while SPC-02 and HND-01 do not run
  in staging: the two-client co-editing probe (minutes in which it connects and sees its own edit relayed, as the
  series `nexgile_synthetic_specs_collab_up`, which S02 reads) and an MCP `initialize`. They go live with their SLIs
  once both run in staging, beside the Cloud checks of `infra/observability/synthetics/`
  ([observability.md](../cloud/observability.md#synthetic-checks)). Until the first does, S02 cannot pass.
- To pause Specs alone, turn it off with `bun run admin flags kill specs.enabled --reason "<incident>" --operator <email>`
  instead of pausing sign-ups. Pausing sign-ups, as [cloud.md](cloud.md#pausing) says, stops both products.

## Changing stage

As in [cloud.md](cloud.md#changing-stage), with `--product specs`:

```bash
bun run launch:check --product specs --stage closed-beta --env production \
  --status-file status.json --web-url https://app.<domain> --json launch-specs-closed-beta.json
```

The pull request changes the "Current stage" line of this page and adds a row to its History table.

## Sign-offs

How to sign off: as in [cloud.md](cloud.md#sign-offs). Specs keeps its own lines, even where Cloud signs off the same
thing, so each product's record is complete.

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
- [ ] S05 Specs retest letter
- [ ] S06 Every specs kill switch toggled on staging
- [ ] P01 Test charge and refund in test mode
- [ ] P01 Test charge and refund in live mode
- [ ] P02 Counsel signed off the terms with paid plans and the price list
- [ ] P03 Aryan confirmed invoicing and tax handling
- [ ] GA03 Docs review in 15 minutes or less
- [ ] GA03 Support met its GA response targets for 90 percent of tickets over 30 days
- [ ] GA06 On-call rota has at least 3 people
- [ ] GA07 Counsel signed off the terms without beta clauses

## History

| Date | Change | Record |
|---|---|---|
| 2026-12-02 | Page created at stage 0 (internal); stage limits proposed, waiting for Aryan's confirmation | OPS-10 #422 |
| 2026-12-03 | Stage limits confirmed (owner's decision, delegated to dev209) | [#422](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/422#issuecomment-7363075053) |
