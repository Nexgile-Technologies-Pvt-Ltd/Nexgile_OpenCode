/**
 * Run Python 3 with the given arguments, on any OS (FND-02).
 *
 *   bun scripts/run-python.ts -m unittest <modules…>
 *
 * Uses the first that works of `python3`, `python` (Windows runners have no
 * `python3`, and its Store alias prints a message instead of running) and
 * `uv run --no-project python` (CI installs uv). Exits with Python's exit code.
 */

export type Probe = (argv: string[]) => string | undefined

const CANDIDATES: string[][] = [['python3'], ['python'], ['uv', 'run', '--no-project', 'python']]

/** `argv --version` output, or undefined when it does not run. */
export const probeCommand: Probe = argv => {
  if (!Bun.which(argv[0]!)) return undefined
  try {
    const result = Bun.spawnSync([...argv, '--version'], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
    if (result.exitCode !== 0) return undefined
    return `${result.stdout.toString()}${result.stderr.toString()}`.trim()
  } catch {
    return undefined
  }
}

/** The command that starts Python 3, or undefined when none does. */
export function findPython(probe: Probe = probeCommand, candidates: string[][] = CANDIDATES): string[] | undefined {
  return candidates.find(argv => /^Python 3\./m.test(probe(argv) ?? ''))
}

if (import.meta.main) {
  const python = findPython()
  if (!python) {
    console.error('Python 3 not found: install python3 (or python on Windows), or uv (https://docs.astral.sh/uv/).')
    process.exit(127)
  }
  const result = Bun.spawnSync([...python, ...process.argv.slice(2)], { stdout: 'inherit', stderr: 'inherit', stdin: 'inherit' })
  process.exit(result.exitCode ?? 1)
}
