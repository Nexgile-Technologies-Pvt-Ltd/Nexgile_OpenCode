/**
 * CWK-4: one command of the agent that tries out what has no pages and answers no requests (`try_command`): a library, a command line, a job.
 *
 * It runs through the runner's command launcher (`@nexgile/shared/sandbox/command-launcher`): in a sandbox of its own, without a network and
 * without the workspace's secrets, in the folder of the code, which it can read and not change. Where there is no such launcher (the
 * desktop) nothing runs.
 */
import { spawn } from 'node:child_process'
import { getCommandLauncher, hostHasSandbox, type LaunchPlan } from '@nexgile/shared/sandbox/command-launcher'
import { outputTail } from '@nexgile/shared/threads/worktrees'

export const TRY_COMMAND_MS = 2 * 60_000
/** What is kept of an output while the command runs; the agent sees the end of it. */
const KEPT_CHARS = 64_000

export interface TriedCommand {
  output: string
  exitCode: number | null
  timedOut: boolean
}

export const tryCommandsHere = (): boolean => hostHasSandbox()

export async function runTryCommand(input: { sessionId: string; command: string; cwd: string; readable: readonly string[]; timeoutMs?: number; signal?: AbortSignal }): Promise<TriedCommand> {
  const launcher = getCommandLauncher()
  if (!launcher || !hostHasSandbox()) throw new Error('Commands cannot be tried here.')
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  const plan = await launcher({
    command: input.command, shell: true, cwd: input.cwd, env, purpose: 'script', sessionId: input.sessionId,
    cwdReadOnly: true, readable: [...input.readable], network: 'blocked',
  })
  // a stop that came while the sandbox was made is not heard again
  input.signal?.throwIfAborted()
  return run(plan, input.cwd, input.timeoutMs ?? TRY_COMMAND_MS, input.signal)
}

function run(plan: LaunchPlan, cwd: string, timeoutMs: number, signal: AbortSignal | undefined): Promise<TriedCommand> {
  return new Promise((done, fail) => {
    let output = ''
    let timedOut = false
    const child = spawn(plan.file, plan.args, { cwd, env: plan.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
    const end = () => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch { /* already gone */ }
    }
    const add = (text: string) => {
      output += text
      if (output.length > 2 * KEPT_CHARS) output = output.slice(-KEPT_CHARS)
    }
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    const timer = setTimeout(() => {
      timedOut = true
      end()
    }, timeoutMs)
    signal?.addEventListener('abort', end, { once: true })
    const finished = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', end)
    }
    child.on('error', error => {
      finished()
      fail(error)
    })
    child.on('close', exitCode => {
      finished()
      done({ output: outputTail(output), exitCode, timedOut })
    })
  })
}

/** What the agent reads of a command that ran. */
export function triedCommandText(ran: TriedCommand, timeoutMs = TRY_COMMAND_MS): string {
  const how = ran.timedOut ? `It was stopped after ${Math.round(timeoutMs / 1000)} seconds.` : ran.exitCode === 0 ? 'It ended well (exit code 0).' : `It ended with exit code ${ran.exitCode ?? 'unknown'}.`
  return `${how}\n\n${ran.output.trim() ? `The end of what it wrote:\n${ran.output.trim()}` : 'It wrote nothing.'}`
}
