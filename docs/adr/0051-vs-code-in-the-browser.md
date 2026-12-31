# 0051. VS Code in the browser is code-server in a person's own sandbox, with Open VSX as its store

- Status: Accepted
- Date: 2026-12-31
- Decision: D51
- Decided by: dev111, in SHW-6, as the plan #2293 of the owner asks for an open build and for a look at both licences; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2344

## Context

Developers want the editor that they know, with their extensions, on the files of a workspace. The app's own editor (`packages/app-ui/src/renderer/components/workbench/CodeEditor.tsx`) has no extensions. The program that Microsoft gives out under the name Visual Studio Code is not open: its licence allows no such service. Its source is (Code - OSS, MIT), and others build it for the browser.

The extensions come from a store. The terms of the Visual Studio Marketplace, read on 2026-12-31 (section 2b): "Marketplace Offerings are intended for use only with In-Scope Products and Services", which are Microsoft's, and other forks of VS Code are named among those that may not use it.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. code-server (MIT), a build for the browser with a server, given out by its makers for each version of the source | 215 MB to fetch once for each workspace, 344 MB on the disk, 430 to 470 MB of memory while it is open | The whole editor, extensions that run in the workspace, a debugger, tasks | It follows each version of VS Code some days later |
| B. A build of our own from the source | The same, and a build of about an hour for each version | The same | Security updates wait for us |
| C. The editor of Microsoft with its tunnel | Nothing here | The Marketplace | Its licence does not allow it as part of a service, and the files would go through another company |
| D. More of the editor that the app has | Months | One look | Never the extensions, which is what is asked for |

For the store:

| Option | Its terms | |
|---|---|---|
| Visual Studio Marketplace | Only with Microsoft's own products | not possible |
| Open VSX of the Eclipse Foundation | No limit on the program that uses it; each extension keeps the licence of who made it | chosen |
| A store of the installation in the same form (the software of Open VSX is open) | Its own | possible: `RUNNER_EXTENSION_STORE_URL` |

## Recommendation

A with Open VSX. It is the smallest thing to keep up to date, and both licences allow it.

## Decision

Accepted on 2026-12-31.

- **It is not in the image.** A workspace fetches it when somebody asks for it (`apps/cloud-runner/src/layers/`), with its size and SHA-256 written down in `apps/cloud-runner/src/web-editor/version.ts`. Who never opens it pays nothing.
- **One for each person.** It runs in the sandbox of a terminal, as every command does. An extension is a program of that person in the workspace and reaches what their terminal reaches: the workspace's files, its variables, the hosts of its list. It does not see the runner or the editor of somebody else.
- **It has an address of its own**, as every preview has, so nothing in it runs in the page of the platform. Only the person whose editor it is gets in, and their right is asked again as long as it is open.
- **Settings and the names of extensions belong to the person**, not to the workspace. The platform keeps them encrypted for each organisation and gives them to the next workspace.
- **Nothing reports home.** Telemetry is off, and what is not under an open licence, or is an agent beside ours, is left out when the archive is unpacked: the assistant of another company, the sign-in at Microsoft and the tunnel through its servers.
- The words "VS Code" in the app only say what it is, as Microsoft's rules for its names allow. The program shows its own name.

## Consequences

- Some extensions are only in the Marketplace, first of all those that Microsoft makes and gives out for its own products alone (Python's language server, C#, remote work). For most there is an open one in Open VSX.
- A workspace needs `open-vsx.org` and `openvsx.eclipsecontent.org` in the organisation's list of hosts to get extensions. Without them the editor works, with what is installed.
- A person's settings are as safe as the workspaces in which they open the editor: a program there can change them ([the guide](../cloud/web-editor.md#what-it-can-reach) says it).
- We take a new version of code-server when it closes a hole, and at least every three months ([how](../cloud/web-editor.md#another-version)).

## Issues this unblocks

LST-6 (#2406).

## Until accepted

Nothing waits: the choice is made. It is behind the switch `cloud.web_editor`, which is off.

## How to revisit

When the makers of code-server stop following the source, or when Open VSX changes its terms. The panel, the routes and the kept settings stay the same then; only `version.ts` and what `front.mjs` starts change.
