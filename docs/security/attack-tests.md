# Attack tests — for the person who runs the platform

Attack tests (SCN-6) let an organisation try a weakness against a running system **it owns**, in a test environment. This
page is for the operator: how to turn it on, where the line is held, and what to watch. The guide for the person who uses
it is [docs/cloud/attack-tests.md](../cloud/attack-tests.md).

## Turning it on

Attack tests are behind `cloud.attack_tests`, off by default, and they also need `cloud.findings` (the list a finding
goes into). Turn it on for one organisation at a time until you trust it:

```sh
set cloud.findings --enabled true --allow-org <slug>       # if it is not on yet
set cloud.attack_tests --enabled true --allow-org <slug>
```

The switch alone starts nothing. An owner or an admin must still add a target and prove ownership, and an owner must
accept the agreement with a fresh sign-in (`security.attack.agree`). Propose it first to an organisation that has a test environment of its own and a security
contact.

## Where the line is held

The danger of an attack test is that it reaches something it must not. Three things hold the line, and each is enforced
in code, not only in the page:

1. **Proof of ownership** (`apps/platform-api/src/security/attack-tests/proof.ts`). A target must be a name under `.test`, or under
   a domain that whoever runs the installation allowed (`PLATFORM_ATTACK_TEST_DOMAINS`, empty by default, `settings.ts`).
   The address is resolved and classified: a cloud's metadata service (`169.254.169.254` and the like) and any inner
   address (loopback, private, link-local) are refused. Ownership is a token in a file or a DNS record, looked at again
   when a run is asked for and again when it begins, for every address of the agreement: an address that is no proven
   target of the organisation cannot be agreed to. A different owner's token is told apart from none.
2. **The run's own gateway** (`apps/platform-api/src/security/attack-tests/gateway.ts`). It lets only the agreed
   addresses through, resolves each one again per request (so a changed DNS that now points at a metadata or inner
   address is refused; one that points at another machine than before in this run is proven once more, and nothing goes there
   when the proof is gone or somebody else's), holds the pace, and closes on **Stop now**, when the window closes, when the
   switch goes off, and when the person who started it may not start one any more. **Stop now** and the line that writes a
   request down take the same row (`store.ts`, `addRequest`), so a request is written and sent before the stop, or not at
   all; the switch and the rights are looked at every half a second. The requests are made by platform-api itself
   (`safe-fetch`, which follows no redirect and connects to the addresses that the gateway looked at), not from a workspace.
3. **A fresh sign-in** (`requireRecentAuth`) when the agreement is accepted, so a stolen session cannot start an attack.

A run has the rights of the person who started it, through the same sign-in, rights, permission modes, approvals, limits
and audit log as the rest of Cowork. It never raises its own rights. The model cannot send a `DELETE` or name another
host in a header, and the pace is held. That it changes nobody else's data and sends no messages is what it is told, not
something a program checks: give it a test system whose data may be lost.

## What to watch

Every change writes an audit row (`attack_test.target_added`, `.target_placed`, `.verified`, `.agreed`, `.started`, `.stopped`), with no
secret or personal values. Every request a run makes is in `attack_test_requests` with its time, purpose, and whether it
was allowed. Watch for:

- requests refused as `not_in_agreement`, `cloud_metadata` or `internal_address` — a target or a test is reaching for
  something it must not;
- a run that touches a trap of a made-up target (`traps_touched > 0`);
- a run going too fast, or costing more than it should.

If any of these looks wrong, or a run reaches something it must not, turn the switch off (below) and tell the security
contact.

## Stopping it

- **One run**: a person presses **Stop now** on the run's page or on the card of **Searches**; nothing leaves after it.
- **One organisation**: `set cloud.attack_tests --deny-org <slug>`.
- **Everyone**: `set cloud.attack_tests --enabled false`. No run begins, no request leaves its gateway, and a run that is
  going stops; targets, agreements and the findings found before a run all stay. See
  [the list of switches](../runbooks/kill-switches.md#cloudattack_tests).

## Data

The tables (`attack_test_targets`, `attack_test_agreements`, `attack_tests`, `attack_test_requests`,
`attack_test_findings`) are on the tenant convention, deleted with the organisation. The proof token is encrypted with
the organisation's key and never shown again, logged or audited.
