---
owner: CTL-4
last_reviewed: 2026-12-31
alerts: []
---
# An organisation that is reached only from its own addresses

Status: written with CTL-4 (#2384). Started by people: a support request from an organisation in which nobody, or somebody, is let in any more, or a question about
which address counts. What customers read is [Sign-in only from your addresses](../cloud/allowed-addresses.md). Nexgile has it behind the switch `cloud.ip_list`
([kill switches](kill-switches.md#cloudip_list)) and turns it on for one organisation after the other.

## Somebody is refused

1. They read from which address they came. Compare it with the list: an Owner or Admin sees both on **Settings**, **Sign-in and data**, with everybody who was refused.
2. An Owner who is refused presses **Send me a way back** on that page. The link lets their browser in for an hour.
3. **Nobody of the organisation can come in**, and no Owner reads their email: check who asks as for a lost account ([account-recovery.md](account-recovery.md)), then
   `bun run admin flags set cloud.ip_list --deny-org <slug> …` takes the check away for this organisation. The list stays. Take it back when they repaired it.
4. Everybody of every organisation with a list is refused, or `address_list_no_address` stands in the log: the proxy in front does not say from where people come any
   more. Repair `PLATFORM_TRUST_PROXY_HOPS` or the proxy. Turning `cloud.ip_list` off lets everybody in from anywhere, so do that only for an organisation that asks for it.

## How it works

- **Which address counts.** The one that the last trusted proxy saw. `PLATFORM_TRUST_PROXY_HOPS` says how many proxies stand in front
  ([platform-api](../cloud/platform-api.md), [measured on Fly.io](../cloud/fly.md)). What a caller writes into `X-Forwarded-For` or `CF-Connecting-IP` itself does not count. When the
  header is missing or shorter than it has to be, there is no address: the caller is refused where a list is on, and the log has `address_list_no_address`. With 0 proxies
  the address of the connection counts.
- **How it stays fast.** Each copy of platform-api holds the lists in memory, hears of a change at once and looks every 10 seconds. A request costs no question to the
  database. When a copy could not look for a minute, it asks for each request until it can. A copy that has never read the lists or the switches lets nobody in who might
  be refused.
- **Where it is checked.** `authorize()` asks for every caller of an organisation. What does not go through it asks `deps.addressLists` and stands with its reason in
  `apps/platform-api/src/modules/address-lists/__tests__/doors.ts`. A new route, socket or decision without a line there fails a test, and another test calls every route of an
  organisation from an address that is not in its list.
- **What to watch.** `address_list_refusals_total{mode}` counts both modes. `address_lists_read_failed` in the log says that the lists could not be read.

## When to escalate

Somebody came in from an address that is not in a list that is on: that is a security incident ([security-incident.md](security-incident.md)).
