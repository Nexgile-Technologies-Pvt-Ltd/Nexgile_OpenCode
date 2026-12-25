/** The two workers of the code editor (STU-6). Each page starts its own, and closes them when it goes. */
import type { CheckAnswer } from './checking'
import { FilesWorker, type WorkerLike } from './files-worker'
import type { HintsAnswer, HintsQuestion } from './hints-worker'

/** The largest package that the format allows takes less. */
const CHECK_LIMIT_MS = 30_000
/** After this nobody waits for a hint any more. */
const HINTS_LIMIT_MS = 5_000

// Vite finds the program of a worker by this very form
export const startCheck = () => new FilesWorker<undefined, CheckAnswer>(() => new Worker(new URL('./check-worker.ts', import.meta.url), { type: 'module', name: 'studio-check' }) as unknown as WorkerLike<undefined, CheckAnswer>, CHECK_LIMIT_MS)
export const startHints = () => new FilesWorker<HintsQuestion, HintsAnswer>(() => new Worker(new URL('./hints-worker.ts', import.meta.url), { type: 'module', name: 'studio-hints' }) as unknown as WorkerLike<HintsQuestion, HintsAnswer>, HINTS_LIMIT_MS)
