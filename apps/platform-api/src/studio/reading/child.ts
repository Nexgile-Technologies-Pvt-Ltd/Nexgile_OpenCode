/**
 * What a process does that works with whole packages (`process.ts`): one task after the other. Messages in: `{ id, of, task, … }`; out:
 * `{ id, ok: true, result }` or `{ id, ok: false, error }` (the name of the error only: its text could quote a file).
 */
import { tidiesUp } from '@nexgile/agent-spec/files'
import type { PackageTask } from './pool.ts'

// all of them read packages, and none may have more than its task (`pool.ts`)
tidiesUp(() => process.memoryUsage.rss(), () => Bun.gc(true))
/** With more than this it tidies up when nobody waits for it: after its answer, so that it can stay for the next task (`process.ts`). */
const TIDIES_FROM = 300 * 1024 * 1024
const tidyUp = () => setTimeout(() => process.memoryUsage.rss() > TIDIES_FROM && Bun.gc(true))

/**
 * Each part of the program is loaded with its first task, because somebody waits for the start of the process too. A check knows every ready system and
 * all rules of access; to say what is different between two versions takes none of that, and starts in half the time.
 */
async function run(task: PackageTask): Promise<unknown> {
  if (task.of === 'releases') return (await import('../releases/tasks.ts')).runReleaseTask(task)
  if (task.of === 'tests') return (await import('../tests/tasks.ts')).runTestsTask(task)
  if (task.task === 'compare') return (await import('../comparison/compare.ts')).compareVersions(task)
  return (await import('./tasks.ts')).runReading(task)
}

process.on('message', async ({ id, ...task }: PackageTask & { id: number }) => {
  try {
    process.send!({ id, ok: true, result: await run(task as PackageTask) })
  } catch (error) {
    process.send!({ id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
  tidyUp()
})
// the service is gone
process.on('disconnect', () => process.exit())
