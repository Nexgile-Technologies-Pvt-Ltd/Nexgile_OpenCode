# 0019. Our CodeGraph engine inside Nexgile Code

- Status: Proposed
- Date: 2026-12-22
- Decision: D19
- Decided by: Dubey
- Decision record:

## Context

The agent finds code by searching text and reading files. For "what calls this" and "what would this change break" in a large repository that takes many steps and still misses calls that no text search shows (interfaces, events, routes). CodeGraph, our own engine (https://github.com/Nexgile-Technologies-Pvt-Ltd/CodingAgent_CodeGraph), answers these from a graph of symbols and links that it builds with parsers, on the machine, without a model and without the network.

What the repository already had:

- The skill `cortex-graph` and the mode rules named tools (`nxgraph_*`) of an engine the product did not ship, so they worked only where a person had set the engine up as an MCP server themselves.
- The code index (SAG-07) keeps a worktree of each connected repository's default branch in the cloud, where no session works, and moves it to each new commit.

What the engine needs: Node.js 22.5 or later (`node:sqlite`), 198 MB on disk, and memory that grows with the repository (`docs/cloud/code-graph.md`, "Memory and time"). It is a private repository and not on the public npm registry.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Ship the engine in the product, in a helper process, behind the product's own tools | A 14 MB file in Git for each engine version; 198 MB installed | Works for everyone without setup; the product decides about memory, freshness, hidden files and answers | A new version of the engine can break a build |
| B. Offer it as an MCP server (`nxgraph serve --mcp`) | Little | Nothing new to maintain | Its own daemon, watcher and memory per project; its answers show files `.nexgileignore` hides; nothing in the cloud |
| C. Load the engine inside the app and the runner | Least code | No second process | Its memory and minutes of CPU take the app or the runner down with them; Bun cannot load it (`node:sqlite`) |
| D. One shared graph service in the cloud | A service, a store and access checks of its own | Large repositories, one build per commit | Customers' code in one more place; much more to build and review first |

## Recommendation

Option A, with these choices:

- **The engine is a packed file in the repository** (`packages/code-graph/vendor/`), made from a published version by a script that gives the same bytes each time. An install from GitHub Packages would need a token on every developer's machine and in every CI job.
- **A build that ships the engine takes the newest published version first** (`bun run code-graph:latest`), tests it and stops when it fails or cannot be read. Only these builds need the token.
- **A process of its own** for building and one for reading, with a memory limit, a time limit and low priority. A build publishes a finished graph with a rename, so questions are answered from the last finished one the whole time.
- **One graph per repository**, not per thread: built from the main folder (desktop) or the code index's worktree (cloud), while source is read from the asker's own checkout.
- **Off** is one setting for a person and one kill switch (`cloud.code_graph`) for the cloud, and it deletes the graphs.

Option D stays open for repositories too large for a workspace: it can write the same files this option reads.

## Decision

Not recorded on an issue yet; build the default under Until accepted. Dubey asked for the integration on 2026-12-22 ("go ahead and integrate our codegraph in our open code repo", production grade); On the same day Dubey chose GitHub Packages for engine updates only, and that each build takes the newest version, without a scheduled job. This ADR becomes Accepted when an issue comment records the choices above.

## Consequences

- **Good:** the agent has the tools in every project without setup, on the desktop and in the cloud, in 38 languages.
- **Good:** nothing leaves the machine, and hidden files and files with secrets stay out of the answers.
- **Bad:** the installers' unpacked size grows by 198 MB (80 MB of it the ABAP grammar), the download by about 14 MB.
- **Bad:** a workspace of the smallest size has too little memory for the graph of a large repository; the agent then works as before.
- **Good:** a fix in the engine reaches users with the next build, without a change here.
- **Bad:** two builds of the same commit can hold different engine versions; `NXGRAPH_VERSION` fixes one, and a release asks once for all its platforms.
- **Bad:** each engine version committed here adds about 14 MB to the Git history.

## Issues this unblocks

None waits on it.

## Until accepted

The engine ships in the product and runs in a helper process, on by default, with a setting and a kill switch that turn it off.

## How to revisit

When the Git history grows too much, install the engine from GitHub Packages (one line of `packages/code-graph/package.json`) and give every install a token. When large repositories matter in the cloud, build their graphs on a machine made for it (option D), in a new ADR.
