# CI

## Tests skipped on older Bun

CI pins Bun 1.3.10 (`bun-version` in `.github/workflows/*.yml`; the app bundles the same release, `BUN_VERSION` in
`scripts/build/common.ts`). A few unit tests hit bugs that Bun fixed later. Each of them is skipped only while `Bun.version` is older than the first release that
passes it (the cookie-database tests: while `node:sqlite` is missing), and its file prints one line saying what it
skips and why (`bun test` shows it as a warning). On Bun 1.4.4 or later every one of them runs.

The app runs this code in Electron's Node, which has none of these bugs. The headless server (`packages/server`,
`bun run src/index.ts`) runs on Bun, so on a Bun older than 1.4.0 its file watchers (file hooks, mode and skill
folders) can miss changes in the same way.

| File | Skipped tests | Runs from | Bun bug |
| --- | --- | --- | --- |
| `apps/electron/src/main/chrome-extension/__tests__/chrome-extension.test.ts` | the 13 that connect a fake extension (all but "says how to connect…" and "normalizes addresses…") | 1.4.4 | What a `node:http` server writes to an upgraded socket never reaches the client, so `ws` cannot answer the WebSocket handshake. The origin-check test is skipped with them: without a connection it would pass without checking anything. |
| `packages/server-core/src/office/__tests__/office.test.ts` | the 11 office bridge tests that call it over HTTPS ("reports a port that is taken" still runs) | 1.3.11 | The HTTPS client refuses the bridge's certificate for 127.0.0.1 and localhost although it names both (`ERR_TLS_CERT_ALTNAME_INVALID`; curl, Node and Bun 1.3.11 accept it). |
| `packages/shared/src/file-events/__tests__/file-hook-dispatcher.test.ts` | "runs File Create / Save / Delete hooks…" | 1.4.0 | A recursive `fs.watch` misses changes in a subfolder just after it starts. |
| same file | "starts an agent session for agent actions…", "skips ignored files" | 1.3.14 | `fs.watch` drops events that arrive close together. |
| `packages/shared/src/file-events/__tests__/project-file-watcher.test.ts` | "reports create, save and delete", "skips node_modules and ignored paths" | 1.3.14 | `fs.watch` drops events that arrive close together, and in about one run in five the first file written in a subfolder just after the watch starts. |
| `packages/server-core/src/handlers/rpc/mode-file-watcher.test.ts` | "notifies on agent files, .roomodes, rules folders and custom_modes.yaml…" | 1.3.14 | `fs.watch` drops events that arrive close together. |
| `packages/server-core/src/handlers/rpc/skill-file-watcher.test.ts` | "waits for a skills folder that does not exist yet in its parent" | 1.4.0 | `fs.watch` drops events that arrive close together. |
| `apps/electron/src/main/debug/__tests__/node-adapter.test.ts` | "turns a Windows script URL into a Windows path" | 1.4.0 | `fileURLToPath(url, { windows: true })` ignores the `windows` option off Windows. |
| `apps/electron/src/main/__tests__/browser-pane-manager.test.ts` | "a script that does not compile names its syntax error: nothing ran" | 1.4.0 | `new vm.Script(code)` compiles only when the script runs, so it never throws a `SyntaxError` and the agent's `evaluate` cannot tell a script that does not compile from one that threw. |
| `apps/electron/src/main/browser-cookie-import/__tests__/cookie-import.test.ts` | the 11 that open a cookie database | 1.4.0 | No `node:sqlite` (`process.getBuiltinModule('node:sqlite')` is `undefined`). The tests that check it is loaded only when a database is opened still run. |

Two differences were fixed in the tests instead, so they run on every Bun:

- `office.test.ts` "makes a CA and a localhost certificate that verify": `X509Certificate.checkIssued` answers
  `true`/`false` in Node and Bun 1.4.0 or later, but the issuer or `undefined` before; the test checks it both ways
  with `toBeTruthy()`/`toBeFalsy()`.
- `packages/shared/src/sandbox/__tests__/session-sandbox.test.ts` "chains allowed tunnels through an upstream
  proxy": its `CONNECT` requests now carry `Host`, as HTTP/1.1 clients send it; Bun before 1.4.0 answers 400
  without one.

When CI moves to a newer Bun, remove the skips that release makes pointless and the rows here with them.
