/**
 * Waits until `bun run cloud:status` calls every started service healthy (`global-setup.ts`). One look is not enough:
 * right after its "ready" the web dev server reads its dependencies for about 16 seconds and answers nothing meanwhile,
 * and a part of the suite that asked in those seconds failed before its first test (CI run 51988468419).
 */
export interface StatusRun {
  /** The exit code of `cloud:status`: 0 when every started service is healthy. */
  status: number | null
  stdout: string
  stderr: string
}

/** Throws with the table of the last look when the stack is not healthy after `timeoutMs`; it looks at least once. */
export async function waitForWholeStack(look: () => StatusRun, timeoutMs = 120_000, pauseMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const run = look()
    if (run.status === 0) return
    if (Date.now() + pauseMs > deadline) {
      throw new Error(`bun run cloud:status says a service of the local stack is not healthy, ${Math.round(timeoutMs / 1000)} s after the first look:\n${run.stdout}${run.stderr}`)
    }
    await new Promise(r => setTimeout(r, pauseMs))
  }
}
