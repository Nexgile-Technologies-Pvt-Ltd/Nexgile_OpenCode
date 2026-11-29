/**
 * Type-check workers/pages when it exists (FND-02).
 *
 *   bun scripts/typecheck-pages-worker.ts
 *
 * The OSS export has no workers/pages, so this skips with a message. It replaces
 * `if [ -d workers/pages ]; then …; fi` in the root `typecheck:pages-worker`
 * script, because Bun Shell (which runs package.json scripts on Windows) has no
 * `[`/`test` builtin.
 */

import { existsSync } from 'fs'
import { join, resolve } from 'path'

/** The folder to type-check, or undefined when there is no pages worker. */
export function pagesWorkerDir(root: string): string | undefined {
  const dir = join(root, 'workers', 'pages')
  return existsSync(join(dir, 'package.json')) ? dir : undefined
}

if (import.meta.main) {
  const dir = pagesWorkerDir(resolve(import.meta.dir, '..'))
  if (!dir) {
    console.log('workers/pages not present (OSS export) - skipping')
  } else {
    const result = Bun.spawnSync([process.execPath, 'run', 'typecheck'], { cwd: dir, stdout: 'inherit', stderr: 'inherit', stdin: 'ignore' })
    process.exit(result.exitCode ?? 1)
  }
}
