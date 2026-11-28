# @nexgile/platform-api

**Product:** Cloud (product 2) and Specs (product 3)

Control plane, specs service, runner gateway and MCP endpoint.

- identity, organisations, members and roles;
- GitHub App installation and short-lived repository tokens;
- workspace and runner lifecycle, and a WebSocket gateway that forwards the RPC channels to a workspace runner;
- the specs module: documents, live co-editing, comments, suggestions, versions, approvals, work items and audit;
- an HTTP MCP endpoint so coding agents (desktop, cloud and others) can read specs and pick up work items.

Its schema and migrations live in `packages/db`.

## Status

Scaffold only: this folder holds no working code yet. It exists so the repository has its target layout
(see [the platform restructure plan](../../docs/platform-restructure-plan.md), section 5). The work is tracked in the GitHub issues for this folder.
