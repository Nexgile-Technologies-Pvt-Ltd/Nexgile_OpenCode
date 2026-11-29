/**
 * Stages the artifact kit for a test in a child process (`kit-stage.ts`'s command line). Staging
 * builds the kit's React modules, and reading their export names loads React's production build
 * (`scripts/artifact-kit-app.ts` sets NODE_ENV=production for that require). In the test process
 * that left a production `react` in the module cache, and a later file that renders with
 * `react-dom/server` (a development build) failed on it: `IsolatedFrame.test.tsx` under the issue's
 * own `bun test packages/ui/src/components/frames packages/ui/src/components/overlay apps/web/frames`.
 */
import { join, resolve } from 'node:path'

export async function stageKitInChild(dir: string): Promise<void> {
  const child = Bun.spawn([process.execPath, 'run', join(import.meta.dir, '..', 'kit-stage.ts'), dir], {
    cwd: resolve(import.meta.dir, '..', '..', '..', '..'),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const code = await child.exited
  if (code !== 0) throw new Error(`kit-stage.ts exited with ${code}: ${await new Response(child.stderr).text()}`)
}
