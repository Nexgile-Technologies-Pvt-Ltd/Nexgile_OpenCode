# @nexgile/web

**Product:** Cloud (product 2) and Specs (product 3)

Browser client for the cloud and specs products.

The browser host for `packages/app-ui`, the same screens the desktop app uses, with:

- a Vite entry and a web adapter for the methods that are Electron-only today (file pickers, open URL, notifications, theme, window controls);
- sign-in and organisation pages;
- the **Agents** area: connect a Git repository and run agent tasks in a cloud workspace, as in the desktop app;
- the **Specs** area: collaborative spec building (requirements, design, tasks), comments, suggestions, approvals and work items.

It talks to `apps/platform-api` through `packages/platform-client`, and to a workspace runner through the RPC gateway.

## Status

Scaffold only: this folder holds no working code yet. It exists so the repository has its target layout
(see [the platform restructure plan](../../docs/platform-restructure-plan.md), section 5). The work is tracked in the GitHub issues for this folder.
