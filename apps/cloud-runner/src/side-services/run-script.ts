/** The script that fills a database (`db/seed.sh`), as any command of the workspace: in its sandbox, in the checkout that has it, with the variables of the databases. */
import { runCommand } from '../environment/run-command.ts'
import type { OneServiceOptions } from './one-service.ts'

/** `one-service.ts` has a limit of its own, which comes earlier. */
const LIMIT_MS = 24 * 60 * 60_000

export const scriptRunner = (run: typeof runCommand = runCommand): OneServiceOptions['runScript'] => async (path, folder, signal, say) => {
  signal.throwIfAborted()
  const decoder = new TextDecoder()
  let open = ''
  let last = ''
  const line = (text: string) => {
    const shown = text.trimEnd()
    if (shown) last = shown
    say(shown)
  }
  const command = run({ argv: ['bash', path] }, {
    cwd: folder, writable: [], timeoutMs: LIMIT_MS,
    env: Object.fromEntries(Object.entries(process.env).filter((one): one is [string, string] => one[1] !== undefined)),
    onOutput: (chunk) => {
      const lines = `${open}${decoder.decode(chunk, { stream: true })}`.split('\n')
      // Something that never ends its line is cut, not kept
      open = lines.pop()!.slice(-10_000)
      lines.forEach(line)
    },
  })
  const stop = () => command.stop()
  signal.addEventListener('abort', stop, { once: true })
  const { exitCode, problem } = await command.ended.finally(() => signal.removeEventListener('abort', stop))
  if (open) line(open)
  signal.throwIfAborted()
  if (problem !== undefined) throw new Error(problem)
  if (exitCode !== 0) throw new Error(`It ended with exit code ${exitCode}${last ? `: ${last}` : '.'}`)
}
