---
owner: RUN-16
last_reviewed: 2026-12-10
alerts: [RunnerSandboxUnavailable]
---
# The command sandbox is unavailable

Status: Draft (OPS-04 M2, #463, for RUN-16). Alert: `RunnerSandboxUnavailable` (page), in
`infra/observability/alerts/runners.yaml`. How commands are sandboxed is "Commands in the cloud (RUN-16)" in
[apps/cloud-runner/README.md](../../apps/cloud-runner/README.md).

## What it means

In a workspace, bubblewrap could not start a command's sandbox (`runner_sandbox_launch_total{result="unavailable"}`).
The image sets `NEXGILE_SANDBOX_REQUIRED=1`, so the command did not run at all: nothing ran outside the sandbox. People
see the agent's hooks, setup commands, terminals, language servers or MCP servers fail with the sandbox's refusal;
the agent cannot do most of its work.

It pages because it means the runner's isolation is broken where it runs: a node or pod setting that removed the
kernel features bubblewrap needs (user and PID namespaces, `/proc` mounts), a runner image without a working `bwrap`,
or a change to the pod's security profile. A runner whose start probe fails is kept out of service by its `sandbox`
readiness check, so this alert usually means the probe passed at start and launches fail later, or only some kinds of
launch fail.

## Dashboard

The runners dashboard's security row. In Explore:

- `sum by (instance, nexgile_workspace_id, purpose, result) (increase(runner_sandbox_launch_total{job="nexgile-runner"}[30m]))`:
  every purpose (`hook`, `setup`, `mcp`, `terminal`, `lsp`, `script`, `other`) or one?
- How many runners: `count(sum by (instance) (increase(runner_sandbox_launch_total{result="unavailable"}[30m])) > 0)`
  against the running runners (`runners_running`).
- Logs: `{service_name="nexgile-runner"} | json | event="sandbox.launch_refused"` (purpose and the refusal's reason),
  and the start line `runner.sandbox` of the same runner.

## First 5 minutes

1. One runner or many? Many, on the same nodes or since the same time: the node pool or the runner image changed.
   One: that runner's process (a cap such as `NEXGILE_SANDBOX_NPROC`, a full `/tmp`) or its node.
2. Read the refusal's reason: "must be a whole number" or "not an executable file" is the runner's own settings (an
   image or start change); "Operation not permitted" or namespace errors are the node or the pod's security profile.
3. Was a runner image, a node image or the pod's security settings (OPS-02's `infra/tofu`, PLT-07's hosted provider)
   changed in the last day?
4. Does a freshly started workspace pass its `sandbox` readiness check? Stop and start one test workspace and read its
   `runner.sandbox` line.

## Mitigations

- **A bad runner image**: roll it back (OPS-03's `cloud-rollback.yml`); restart the affected workspaces.
- **A node pool or security profile change**: move the runners back to nodes with the previous settings (drain the
  changed ones) and put the profile back as `infra/tofu` has it.
- **One runner**: stop and start its workspace; it lands on a new process (and usually a new node).
- Never set `NEXGILE_SANDBOX_REQUIRED` to anything but `1` to "make commands work": in staging and production the
  runner refuses to start without it, and that is on purpose.

## When to escalate

- More than a few runners, or every new start failing its `sandbox` check: SEV2, page the second person and call the
  owner of RUN-16.
- Any sign a command ran without the sandbox (a `sandboxed` launch missing where one was expected, files outside the
  workspace changed): follow [security-incident.md](security-incident.md).
