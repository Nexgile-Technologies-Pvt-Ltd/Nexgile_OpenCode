---
owner: RUN-09
last_reviewed: 2026-12-10
alerts: [RunnerMetadataAddress]
---
# A workspace tried to reach the cloud metadata address

Status: Draft (OPS-04 M2, #463, for RUN-09). Alert: `RunnerMetadataAddress` (page), in
`infra/observability/alerts/runners.yaml`.

## What it means

Something running in a workspace (the agent's commands, a hook, a terminal, a language server, the agent's browser)
tried to connect to a cloud metadata service (`169.254.169.254` and the other addresses of `METADATA_ADDRESSES` in
`apps/cloud-runner/src/egress-allow-list.ts`), and the runner's egress gateway refused it
(`runner_egress_decisions_total{reason="metadata"}`). The metadata service hands out the host's cloud credentials, so
this is the classic first step of escaping a workspace.

The connection was refused: nothing was read. The page is for the intent: a prompt injection steering the agent, a
malicious repository or dependency, or a person testing the walls. Ordinary software almost never does this inside a
workspace (some cloud SDKs probe it at start; those show as one attempt, not a series).

## Dashboard

The runners dashboard's security row. In Explore:

- `sum by (nexgile_workspace_id, reason) (increase(runner_egress_decisions_total{job="nexgile-runner",allowed="false"}[1h]))`:
  the same workspace probing private addresses too (`RunnerEgressProbing`)?
- Logs: the runner's `egress.decision` lines of that workspace with `reason="metadata"` (host, port, address; never a
  path or body): `{service_name="nexgile-runner"} | json | workspace_id="<id>" | event="egress.decision"`.
- What ran just before: the same workspace's lines in the minutes before (tool calls, `terminal.*`, hooks), and the
  organisation's audit rows of that workspace.

## First 5 minutes

1. One attempt or a series? One attempt to `169.254.169.254` right after a tool or package started is often an SDK's
   probe: note it and watch. A series, other metadata addresses, or attempts with private addresses too is deliberate.
2. Which process? The lines just before name the tool call, terminal or hook that ran. A command the agent ran after
   reading a web page, an issue or a file points at prompt injection; a hook or setup command points at the
   repository.
3. Is the same organisation doing it in other workspaces (group by `nexgile_workspace_id` across the organisation's
   workspaces)?
4. Confirm the host's metadata service is not reachable from inside the runner pod at all (the network policy of
   OPS-02 blocks it below the runner too). If a check shows it reachable, that is the incident.

## Mitigations

- **Deliberate, or unclear**: stop the workspace from running anything else while you look:
  `bun run admin suspend --workspace <id> --reason "<incident>" --operator <you>` (OPS-13). Its data is kept.
- **Prompt injection through content**: tell the organisation's owners what the agent was steered to do; the content
  (a page, an issue) is evidence, keep its address.
- **A malicious repository or package**: suspend the organisation's workspaces that use it and follow
  [abuse.md](abuse.md).

## When to escalate

- More than one attempt, or any sign the metadata service answered: follow [security-incident.md](security-incident.md)
  at once, SEV2 at least, and call the owner of OPS-05.
- The same pattern in several organisations: SEV1; it may be a campaign against the product.
- A single SDK probe: a ticket for the owner of RUN-09 to list it as known.
