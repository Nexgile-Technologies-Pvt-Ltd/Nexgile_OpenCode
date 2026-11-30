# @nexgile/agent-resources

The files the agent reads at run time, in one package that the desktop build, the cloud runner image and the web app all read from (FND-05, #440). An agent in the cloud then behaves like the one on the desktop, and the web app shows the same themes.

## What is here

Everything is under `resources/`, so `getBundledAssetsDir(<folder>)` (`packages/shared/src/utils/paths.ts`) works unchanged with `AGENT_RESOURCES_ROOT` as its root:

| Folder | What it holds | Read by |
|---|---|---|
| `docs/` | The agent's built-in docs, artifact guides and templates (kept LF, `.gitattributes`) | `docs/index.ts`, `artifacts/guides.ts` |
| `modes/` | Files the specialist modes run (`spec-audit.mjs`) | `modes/prompt-placeholders.ts` |
| `permissions/` | `default.json`, the default permission rules | `agent/permissions-config.ts` |
| `skills/` | The built-in skills (`<name>/SKILL.md`) | `skills/builtin-skills.ts` |
| `themes/` | The bundled colour themes | `config/storage/themes.ts`, the renderer's `ThemeContext.tsx` |
| `artifact-kit/` | The offline artifact kit (`kit:` files, checked by sha256, never line-converted) | `artifacts/kit.ts`, `ArtifactKitLicences.tsx` |
| `scripts/` | The Python document tools and their smoke tests | the `bin/` wrappers through `NEXGILE_SCRIPTS`, `bun run test:doc-tools` |
| `policy/` | Managed-settings templates for Linux, macOS and Windows | admins (`docs/managed-settings.md`) |
| `workflow-recipes/` | Workflow recipes | `tasks/recipes.ts` |
| `tool-icons/` | Icons of command-line tools | `config/storage/config-file.ts` |
| `config-defaults.json` | Default `config.json` values (`getBundledAssetsDir('.')`) | `config/storage/config-file.ts` |

```ts
import { AGENT_RESOURCES_ROOT, AGENT_RESOURCE_FOLDERS } from '@nexgile/agent-resources'
setBundledAssetsRoot(AGENT_RESOURCES_ROOT) // getBundledAssetsDir('docs') -> <package>/resources/docs
```

A file can also be imported directly: `@nexgile/agent-resources/resources/artifact-kit/manifest.json`. `import.meta.glob` needs a relative path, so `ThemeContext.tsx` globs `packages/agent-resources/resources/themes/*.json` relatively.

`AGENT_RESOURCES_ROOT` comes from `import.meta.url`: import it only from code that runs as an ES module from this package's own files (Bun, Vite, the runner). Bundled into one file, `import.meta.url` names the bundle, so a bundle sets `NEXGILE_BUNDLED_ASSETS_ROOT` instead. The desktop main process is a CommonJS bundle and never loads it: `bootstrapServer` imports it only when it is given no root (the desktop always passes `__dirname`), and the main build keeps it external (`scripts/electron-build-main.ts`, `scripts/electron-dev.ts`).

## What stays in `apps/electron/resources`

Desktop packaging only: the icons (`icon.*`, `icon.icon/`, `Assets.car`, `source.png`, `generate-icons.sh`), the DMG backgrounds, `tray/`, `chrome-extension/`, `office-addin/`, `craft-logos/`, `bin/` (the document tool wrappers and the per-platform `uv`), `release-notes/` (the desktop's "What's new") and `AGENTS.md`.

## Who copies it

- **Desktop:** `apps/electron/scripts/copy-assets.ts` and `scripts/electron-build-resources.ts` (and `scripts/electron-dev.ts`) copy both `apps/electron/resources/` and this package's `resources/` into `apps/electron/dist/resources/` with `copyResources()` from `scripts/build/resource-copy.ts`. A name that exists in both folders stops the build; when one of the two holds only files git ignores (a `__pycache__` or `.DS_Store` left at the old path in a checkout made before the move), the message says to delete that folder. The packaged app keeps the same layout as before the move (`dist/resources/<folder>`), so installed apps and the auto-updater see no difference.
- **Headless server:** `bun run server:dev` sets `NEXGILE_BUNDLED_ASSETS_ROOT` to this package; `bootstrapServer` falls back to `AGENT_RESOURCES_ROOT` when neither the option nor the variable is set.
- **Cloud runner image:** RUN-02 copies this package into the image.
- **Web app:** WEB-01 loads the themes from here.

Upstream Craft Agents still has `docs`, `permissions`, `scripts`, `themes`, `tool-icons` and `config-defaults.json` under `apps/electron/resources/`; the rename map in `docs/upstream-merges.md` sends upstream changes here. `scripts/__tests__/agent-resources-location.test.ts` fails when one of the folders comes back at its old path or a file outside `docs/` names an old path.
