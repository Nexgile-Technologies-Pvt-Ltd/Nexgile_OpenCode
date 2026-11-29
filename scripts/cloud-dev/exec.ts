/** Runs a command and captures its output, with a timeout. Never throws for a missing binary. */
import { spawn } from 'node:child_process'

export interface ExecResult {
  code: number | null
  stdout: string
  stderr: string
  /** The binary was not found or could not start. */
  missing?: boolean
  timedOut?: boolean
}

export interface ExecOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  timeoutMs?: number
  input?: string
}

export function exec(cmd: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolvePromise) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const done = (result: ExecResult) => { if (!settled) { settled = true; resolvePromise(result) } }
    let child
    try {
      child = spawn(cmd[0]!, cmd.slice(1), { cwd: opts.cwd, env: opts.env as NodeJS.ProcessEnv | undefined, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (error) {
      done({ code: null, stdout: '', stderr: String(error), missing: true })
      return
    }
    const timer = opts.timeoutMs ? setTimeout(() => { child.kill('SIGKILL'); done({ code: null, stdout, stderr, timedOut: true }) }, opts.timeoutMs) : undefined
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString() })
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (timer) clearTimeout(timer)
      done({ code: null, stdout, stderr: stderr + String(error.message), missing: error.code === 'ENOENT' })
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      done({ code, stdout, stderr })
    })
    if (opts.input !== undefined) child.stdin.end(opts.input)
    else child.stdin.end()
  })
}
