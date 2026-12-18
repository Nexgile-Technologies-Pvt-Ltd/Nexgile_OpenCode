/**
 * @nexgile/platform-api: control plane, specs service, runner gateway and MCP endpoint.
 *
 * Start it from this folder (`bun run dev`, `bun run start`, `bun src/index.ts`): Bun reads bunfig.toml only from the
 * current folder, and the repository root's bunfig.toml preloads the AI fetch interceptor, which must never run here.
 * `bun run local:dev` is the one exception: it starts Bun in the root, so that watch mode sees packages/*, with
 * `--config=infra/dev/local-api.bunfig.toml` instead of the root's file (scripts/local-watch.ts).
 */
import { INTERCEPTOR_FILE, loadedInterceptor } from './interceptor-guard.ts'
import { createLogger } from './observability/logger.ts'

const interceptor = loadedInterceptor()
if (interceptor) {
  createLogger({ env: 'development', version: process.env.NEXGILE_VERSION || 'dev', level: 'info', format: 'json' }).fatal(
    `The AI fetch interceptor (${INTERCEPTOR_FILE}) is loaded; platform-api must not run with it. Start the service from apps/platform-api (bun run --cwd apps/platform-api start), not from the repository root.`,
    { event: 'interceptor_loaded', path: interceptor.replaceAll('\\', '/').replace(/^.*\/(packages\/)/, '$1') },
  )
  process.exit(1)
}

const { main } = await import('./main.ts')
await main()
