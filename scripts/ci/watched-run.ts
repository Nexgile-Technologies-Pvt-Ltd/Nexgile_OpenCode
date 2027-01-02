/**
 * A command of a job that is ended when it says nothing any more, and says itself what is still open then.
 *
 * Two parts of the unit tests were stopped by GitHub after 60 minutes on 1 January 2027 (run 53078293332): on macOS nothing had come for 54
 * minutes, and on Windows every file had answered 24 minutes before and Bun did not end. The red tests of both were named by nobody, because the
 * step that names them comes after this one.
 */
import { spawnSync } from 'node:child_process'

/** Nothing of the tests is silent for so long: four files run at a time, and the longest takes five minutes. */
export const SILENT_MS = 10 * 60_000
/** For what is still on its way when the command has ended. */
const LAST_WORDS_MS = 5_000
/** The code of `timeout` for a command that it ended. */
export const ENDED_BY_US = 124

/**
 * GitHub looks at every line with several regular expressions, and its log stands still for as long as that takes: 16 minutes for one line of a
 * million letters. A test with such a name took 33 and 36 minutes from two parts of the unit tests, and the second was stopped at its limit
 * (run 53237416659, 2 January 2027).
 */
export const LONGEST_LINE = 10_000
const NEW_LINE = 10

export interface Ended {
  code: number
  /** What it said on both, the second one first. */
  output: string
}

/** Shows what comes, in whatever pieces, with no line longer than `LONGEST_LINE` bytes; of a longer one it says how much is left out. */
export function shortLines(show: (bytes: Uint8Array) => void): { take(bytes: Uint8Array): void; end(): void } {
  let inLine = 0
  let leftOut = 0
  const sayLeftOut = (): void => {
    if (leftOut > 0) show(new TextEncoder().encode(` … (${leftOut} more bytes in this line)`))
    leftOut = 0
  }
  return {
    take(bytes) {
      let from = 0
      for (let at = 0; at < bytes.length; ) {
        const found = bytes.indexOf(NEW_LINE, at)
        const end = found === -1 ? bytes.length : found
        let cut = leftOut > 0 ? at : Math.min(end, at + Math.max(0, LONGEST_LINE - inLine))
        // a letter of several bytes stays whole
        while (leftOut === 0 && cut < end && (bytes[cut]! & 0xc0) === 0x80) cut++
        if (cut < end) {
          if (cut > from) show(bytes.subarray(from, cut))
          leftOut += end - cut
          from = end
        }
        inLine += end - at
        if (found === -1) break
        sayLeftOut()
        inLine = 0
        at = found + 1
      }
      if (from < bytes.length) show(bytes.subarray(from))
    },
    end: sayLeftOut,
  }
}

interface Watched {
  cwd: string
  env?: Record<string, string | undefined>
  /** For a test. */
  silentMs?: number
  /** Where what it says is shown. A test keeps it. */
  out?: (bytes: Uint8Array) => void
  errors?: (bytes: Uint8Array) => void
}

/** What runs below `pid`, each with its command, so that whoever reads the log sees what did not end. */
function below(pid: number): { pid: number; line: string }[] {
  const asked =
    process.platform === 'win32'
      ? spawnSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)" }'], { encoding: 'utf8', timeout: 30_000 })
      : spawnSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', timeout: 30_000 })
  const all = [...(asked.stdout ?? '').matchAll(/^\s*(\d+)\s+(\d+)\s+(.*)$/gm)].map(([, own, parent, line]) => ({ pid: Number(own), parent: Number(parent), line: line!.trim().slice(0, 300) }))
  const found = new Map<number, string>()
  for (let before = -1; before !== found.size; ) {
    before = found.size
    for (const one of all) if (one.pid !== pid && (one.parent === pid || found.has(one.parent))) found.set(one.pid, one.line)
  }
  return [...found].map(([own, line]) => ({ pid: own, line }))
}

/** Runs a command, shows what it says (long lines shortened), keeps all of it, and ends it with all that it started after `silentMs` without a word. */
export async function watchedRun(command: string[], { cwd, env = process.env, silentMs = SILENT_MS, out = (bytes) => void process.stdout.write(bytes), errors = (bytes) => void process.stderr.write(bytes) }: Watched): Promise<Ended> {
  const child = Bun.spawn(command, { cwd, env, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  const said = { out: '', errors: '' }
  let last = performance.now()
  const read = async (stream: ReadableStream<Uint8Array>, name: 'out' | 'errors', show: (bytes: Uint8Array) => void): Promise<void> => {
    const decoder = new TextDecoder()
    const shown = shortLines(show)
    for await (const bytes of stream) {
      last = performance.now()
      shown.take(bytes)
      said[name] += decoder.decode(bytes, { stream: true })
    }
    shown.end()
    said[name] += decoder.decode()
  }
  const words = Promise.all([read(child.stdout, 'out', out), read(child.stderr, 'errors', errors)])
  // a program that it left behind can hold the other end for ever
  const whole = child.exited.then(async (code) => (await Promise.race([words, Bun.sleep(LAST_WORDS_MS)]), code))
  let isEnded = false
  let clock: ReturnType<typeof setInterval> | undefined
  const silence = new Promise<number>((resolve) => {
    clock = setInterval(() => {
      if (performance.now() - last < silentMs) return
      clearInterval(clock)
      isEnded = true
      const open = below(child.pid)
      errors(new TextEncoder().encode(`\n${process.env.GITHUB_ACTIONS ? '::error::' : ''}Nothing was said for ${Math.round(silentMs / 1000)} seconds, so this command is ended: ${command.join(' ')}\nWhat it had started:\n${open.map(({ pid, line }) => `  ${pid} ${line}`).join('\n') || '  nothing'}\n`))
      for (const { pid } of [{ pid: child.pid }, ...open]) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          // it ended by itself
        }
      }
      void Promise.race([whole, Bun.sleep(2 * LAST_WORDS_MS)]).then(() => resolve(ENDED_BY_US))
    }, Math.min(silentMs, 5_000))
  })
  try {
    const code = await Promise.race([whole, silence])
    return { code: isEnded ? ENDED_BY_US : code, output: `${said.errors}\n${said.out}` }
  } finally {
    clearInterval(clock)
  }
}
