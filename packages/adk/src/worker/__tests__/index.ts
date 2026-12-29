/** What the tests of the Runtime take from here: `import … from '@nexgile/adk/worker/__tests__'`. */
import { join } from 'node:path'

export type { Mode, NewCall, PlayedCall, PlayedFile, RuntimeOfTests, Times } from './played-runtime.ts'
export { started, until, workerTests, type StartedWorker } from './worker-tests.ts'

/** A worker with the functions that `workerTests` asks for. */
export const PROBE = join(import.meta.dir, 'probe.ts')
