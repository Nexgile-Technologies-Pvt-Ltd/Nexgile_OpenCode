# @nexgile/code-graph

Our CodeGraph engine (NxGraph) as Nexgile Code runs it. The whole feature: [docs/cloud/code-graph.md](../../docs/cloud/code-graph.md).

- `vendor/`: the engine, packed from a commit of
  [CodingAgent_CodeGraph](https://github.com/Nexgile-Technologies-Pvt-Ltd/CodingAgent_CodeGraph) by
  `scripts/vendor-code-graph.ts` (its header has the steps to update it). `src/engine.json` names the version, the
  commit and the archive's hash.
- `host/host.cjs`: the helper process, the only code that loads the engine. `build` writes a graph, `serve` answers
  questions from finished ones. Plain CommonJS, run as it is.
- `src/`: what the app needs to start the helper and read its files (`protocol.ts` has the messages). Importing it loads
  no engine.

The engine is an optional dependency: platform-api's image installs without it (`--omit=optional`), since only the
desktop app, a self-hosted server and the runner build graphs.

`bun test ./packages/code-graph` runs the real engine and needs Node.js 22.5 or later on the PATH.
