/**
 * What a process does that works with whole packages (`process.ts`): one task after the other. Messages in: `{ id, of, task, … }`; out:
 * `{ id, ok: true, result }` or `{ id, ok: false, error }` (the name of the error only: its text could quote a file).
 */
import { tidiesUp } from '@nexgile/agent-spec/files'
import { runReleaseTask } from '../releases/tasks.ts'
import { runTestsTask } from '../tests/tasks.ts'
import type { PackageTask } from './pool.ts'
import { runReading } from './tasks.ts'

// all of them read packages, and none may have more than its task (`pool.ts`)
tidiesUp(() => process.memoryUsage.rss(), () => Bun.gc(true))

const run = (task: PackageTask): unknown => (task.of === 'reading' ? runReading(task) : task.of === 'releases' ? runReleaseTask(task) : runTestsTask(task))

process.on('message', async ({ id, ...task }: PackageTask & { id: number }) => {
  try {
    process.send!({ id, ok: true, result: await run(task as PackageTask) })
  } catch (error) {
    process.send!({ id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
})
// the service is gone
process.on('disconnect', () => process.exit())
