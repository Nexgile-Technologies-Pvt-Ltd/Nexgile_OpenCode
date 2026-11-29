# @nexgile/app-ui

**Product:** shared by the desktop app (product 1) and the web app for cloud and specs (products 2 and 3).

The app's screens and their client-side plumbing, moved out of `apps/electron/src` so a second host (`apps/web`) can use them:

| Folder | What it is | Moved from |
|--------|------------|------------|
| `src/renderer` | The React app: screens, atoms, hooks, actions, playground | `apps/electron/src/renderer` |
| `src/shared` | Client-side types, routes, settings registry, menu schema | `apps/electron/src/shared` |
| `src/transport` | RPC client side: `buildClientApi`, `CHANNEL_MAP`, codec, and re-exports of `WsRpcClient` / `WsRpcServer` from `@nexgile/server-core` | `apps/electron/src/transport` |

The move kept every file at the same depth, so relative imports inside these folders, and the CSS `@source` and `@import` paths in
`src/renderer/index.css`, did not change.

## How the desktop app uses it

- `apps/electron/vite.config.ts` builds the renderer from `packages/app-ui/src/renderer` into `apps/electron/dist/renderer`.
  The `@` alias points at `packages/app-ui/src/renderer`; `@config` still points at `packages/shared/src/config`.
- The Electron main process and preload import `@nexgile/app-ui/shared/<file>` and `@nexgile/app-ui/transport/<file>`
  (extensionless; the `exports` map in `package.json` adds `.ts`). Tests that reach into the renderer import
  `@nexgile/app-ui/renderer/<path>.ts(x)` with an explicit extension.
- Theme JSON files and the artifact-kit manifest live in `packages/agent-resources/resources` (`@nexgile/agent-resources`, FND-05);
  two renderer files import them from there: `src/renderer/context/ThemeContext.tsx` globs the themes by relative path
  (`import.meta.glob` takes no package name) and `src/renderer/pages/settings/ArtifactKitLicences.tsx` imports
  `@nexgile/agent-resources/resources/artifact-kit/manifest.json`.

## Commands

```bash
bun run typecheck        # from this folder, or `bun run typecheck:app-ui` from the repo root
bun run lint             # same rules as apps/electron (eslint.config.mjs re-exports them)
bun test packages/app-ui # from the repo root
```

## Not done yet

- The renderer still calls `window.electronAPI` (built by `buildClientApi` in `src/transport/build-api.ts`). A web host must provide
  the same object; renaming it is a separate change.
- See [the platform restructure plan](../../docs/platform-restructure-plan.md), sections 5.4 and 6.
