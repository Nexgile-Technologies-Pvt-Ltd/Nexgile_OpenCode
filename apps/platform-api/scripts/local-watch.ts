/**
 * platform-api's entry under `bun run local:dev` (scripts/local-dev.ts), in watch mode.
 *
 * Bun's watch mode sees only files below the folder Bun was started in. Started in apps/platform-api, as
 * `bun run dev` is, it never restarts the service for a saved file of packages/*. So local:dev starts Bun in the
 * repository's root, with this file as the entry and `infra/dev/local-api.bunfig.toml` as Bun's settings: the root's
 * own bunfig.toml preloads the AI fetch interceptor, which must never run in this service (src/index.ts refuses to
 * start with it).
 *
 * The service itself still runs in apps/platform-api, because it resolves the relative paths of its settings
 * against the working folder: this file moves there before the service loads.
 */
import { resolve } from 'node:path'

process.chdir(resolve(import.meta.dir, '..'))
await import('../src/index.ts')
