import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { INSTALLED_APP, REPO_ROOT } from './app'

/** Fail fast with a clear message when the app hasn't been built yet. */
export default function globalSetup(): void {
  if (INSTALLED_APP) {
    // Testing an installed package (NEXGILE_E2E_APP_EXECUTABLE): the dev build isn't used
    if (!existsSync(INSTALLED_APP)) throw new Error(`NEXGILE_E2E_APP_EXECUTABLE ${INSTALLED_APP} does not exist`)
    return
  }
  const required = [
    'apps/electron/dist/main.cjs',
    'apps/electron/dist/bootstrap-preload.cjs',
    'apps/electron/dist/renderer/index.html',
    'packages/pi-agent-server/dist/index.js',
  ]
  const missing = required.filter(path => !existsSync(join(REPO_ROOT, path)))
  if (missing.length > 0) {
    throw new Error(
      `The desktop app is not built (missing: ${missing.join(', ')}). Run \`bun run electron:build\` from the repo root first.`,
    )
  }
}
