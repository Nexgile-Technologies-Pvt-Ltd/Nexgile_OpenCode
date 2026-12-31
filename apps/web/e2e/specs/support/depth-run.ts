/**
 * `bun run specs:depth` as a test of the browser runs it (MSR-2): the same program on the same stack, in the organisation of
 * the test and with the model that it scripts, so without the recorder and its money. Called with one JSON argument; the last
 * line of what it prints is the result.
 */
import { exitCodeOf, runDepth, type RunOptions } from '../../../../../scripts/specs-depth/run/run.ts'
import { thisMachine } from '../../../../../scripts/specs-depth/run/here.ts'

export interface DepthRunInput {
  options: RunOptions
  runsDir: string
  org: { id: string; slug: string }
  owner: string
}

if (import.meta.main) {
  const { options, runsDir, org, owner } = JSON.parse(process.argv[2]!) as DepthRunInput
  const host = {
    ...thisMachine({ say: console.log, isInterrupted: () => false, owner }),
    runsDir,
    check: async () => {},
    makeOrg: async () => org,
    money: () => ({ spentUsd: () => 0, over: () => null, trouble: () => [], done: () => {} }),
  }
  const result = await runDepth(options, host)
  console.log(JSON.stringify({ ...result, code: exitCodeOf(result, options.parts) }))
}
