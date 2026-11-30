/**
 * Whether the app compiler keeps every worker it starts for the life of the process, set by the test run's preload
 * (`scripts/test-preload.ts`, DSK-13). On Bun 1.3.10, once a worker that imported Tailwind has ended, the main
 * thread's later parsing can break the next `new Worker`: its modules are not found (a name of NUL bytes or
 * spaces) or the process crashes. One `bun test` process loads some 1,700 files after the first app test, so it
 * ends none. Kept apart from app-build.ts so the preload loads nothing else.
 */
let keep = false

export function keepAppBuildWorkers(): void {
  keep = true
}

export function appBuildWorkersKept(): boolean {
  return keep
}
