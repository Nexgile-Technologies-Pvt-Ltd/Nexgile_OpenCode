/**
 * What the engine finds beside itself, the same as in the desktop app: the commands for documents, `uv`, the runtime of the agent's helper
 * programs, and the reader of PowerShell commands. `scripts/build.ts` puts them there; a checkout has them in their own folders.
 */
import { join, resolve } from 'node:path'
import { offerShippedTools } from '@nexgile/server-core/runtime/shipped-tools'
import { setPowerShellValidatorRoot } from '@nexgile/shared/agent'
import { SANDBOX_BRIDGE_RUNTIME_ENV } from '@nexgile/shared/sandbox'

export function offerShippedFiles(): void {
  const installed = process.env.NEXGILE_IS_PACKAGED === 'true' ? process.env.NEXGILE_APP_ROOT : undefined
  if (installed) {
    process.env.NEXGILE_CODEMODE_DIR = process.env.NEXGILE_APP_BUILD_DIR = installed
    offerShippedTools({ base: installed, scripts: join(installed, 'resources', 'scripts') })
    setPowerShellValidatorRoot(join(installed, 'resources'))
    // The way out of the sandbox runs on a runtime for JavaScript, which this program is not by itself
    process.env[SANDBOX_BRIDGE_RUNTIME_ENV] ??= process.env.NEXGILE_BUN
    return
  }
  const root = resolve(import.meta.dir, '..', '..', '..', '..')
  offerShippedTools({ base: join(root, 'apps', 'electron'), scripts: join(root, 'packages', 'agent-resources', 'resources', 'scripts') })
  setPowerShellValidatorRoot(join(root, 'packages', 'shared', 'src', 'agent'))
}
