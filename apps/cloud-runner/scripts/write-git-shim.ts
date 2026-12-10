/**
 * RUN-21: writes the runner's Git shim into the image (infra/Dockerfile.runner), for the runner's Git sandbox folder
 * (`/run/nexgile/git-sandbox`) and this Bun, so it is the same file the runner would write (`preinstalledShimDir`).
 * `/run/nexgile` is mounted `noexec` in every deployment, so the shim cannot be written there at start.
 *
 *   bun apps/cloud-runner/scripts/write-git-shim.ts [folder]   # default /opt/nexgile/git-sandbox/bin
 *
 * The folder is created 0755 and the shim written 0755; run it as root so both belong to root.
 */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IMAGE_SHIM_DIR, preinstalledShimDir, RUN_GIT_SANDBOX_DIR } from '../src/git-sandbox/settings.ts'
import { shimScript } from '../src/git-sandbox/shim.ts'

const folder = process.argv[2] ?? IMAGE_SHIM_DIR
mkdirSync(folder, { recursive: true, mode: 0o755 })
chmodSync(folder, 0o755)
const file = join(folder, 'git')
writeFileSync(file, shimScript({ dir: RUN_GIT_SANDBOX_DIR, runtime: process.execPath }), { mode: 0o755 })
chmodSync(file, 0o755)
if (preinstalledShimDir(RUN_GIT_SANDBOX_DIR, process.execPath, folder) !== folder) {
  process.stderr.write(`write-git-shim: ${file} does not check as the runner's shim\n`)
  process.exit(1)
}
process.stdout.write(`write-git-shim: ${file} for ${RUN_GIT_SANDBOX_DIR} on ${process.execPath}\n`)
