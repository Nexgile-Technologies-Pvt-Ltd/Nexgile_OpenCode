/**
 * The agent Runtime as a program. What it does is in `packages/agent-runtime`; this folder only reads the settings, connects the parts,
 * and opens the port.
 *
 *     bun run src/main.ts version    prints the version
 *
 * `run` comes with the parts that it connects (#1367 and the issues after it).
 */
import { VERSION } from './version.ts'

/** The port of the Runtime on a developer's machine, and the one it takes without a setting. */
export const DEFAULT_PORT = 4150

export interface Output {
  out(text: string): void
  err(text: string): void
}

/** Runs one command; the answer is the exit code. */
export function main(args: string[], output: Output): number {
  const [command] = args
  if (command === 'version') {
    output.out(VERSION)
    return 0
  }
  output.err(command === undefined ? 'Name a command: version' : `Unknown command ${JSON.stringify(command)}. There is: version`)
  return 2
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2), { out: text => console.log(text), err: text => console.error(text) })
}
