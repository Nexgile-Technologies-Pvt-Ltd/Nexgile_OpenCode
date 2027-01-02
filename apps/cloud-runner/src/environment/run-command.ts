/**
 * Runs one command of an environment's description (MCH-3) as every command of a workspace runs: through the runner's
 * launcher, in its sandbox. Nobody can answer it: its standard input is empty and it has no terminal. It ends with its
 * time, and everything that it started ends with it.
 */
import { spawn } from 'node:child_process'
import { getExtraCommandEnv } from '@nexgile/shared/agent/extra-env'
import type { SingleCommand } from '@nexgile/shared/environments'
import { getCommandLauncher, type LaunchPlan } from '@nexgile/shared/sandbox/command-launcher'
import { shellOfThisSystem, wordsForWindowsBash } from '@nexgile/shared/terminal/windows-bash'
import { endGroup } from '@nexgile/shared/utils/end-group'

export interface CommandRun {
  exitCode: number | null
  timedOut: boolean
  /** `stop` was called. */
  stopped: boolean
  /** The command could not be started at all. */
  problem?: string
}

export interface RunningCommand {
  ended: Promise<CommandRun>
  stop(): void
}

export interface CommandOptions {
  cwd: string
  env: Record<string, string>
  /** Folders that it may write besides its own. */
  writable: string[]
  timeoutMs: number
  onOutput(chunk: Uint8Array): void
}

/** What bash is given: the image's own bash reads `commands.sh` first, which puts the workspace's tools on the PATH. */
export function bashArgs(command: SingleCommand): string[] {
  if ('argv' in command) return ['-c', 'exec "$@"', 'bash', ...command.argv]
  return command.strict ? ['-eo', 'pipefail', '-c', command.line] : ['-c', command.line]
}

const KILL_AFTER_MS = 5_000
/** On Windows, where a program that goes on may hold the output of a command that ended: how long what is on its way still comes. */
const LAST_WORDS_MS = 500

export function runCommand(command: SingleCommand, o: CommandOptions): RunningCommand {
  let end: ((why: 'timedOut' | 'stopped') => void) | null = null
  let stopAsked = false
  const ended = (async (): Promise<CommandRun> => {
    const args = bashArgs(command)
    // The launcher gives a command the secrets that the description names. A runner without a sandbox has none, and the
    // command would do its work with an empty token
    const bash = shellOfThisSystem('/bin/bash')
    let plan: Pick<LaunchPlan, 'file' | 'args' | 'env'> = { file: bash, args: wordsForWindowsBash(bash, args), env: { ...o.env, ...getExtraCommandEnv() } }
    const launcher = getCommandLauncher()
    if (launcher) {
      try {
        plan = await launcher({ command: '/bin/bash', args, cwd: o.cwd, env: o.env, purpose: 'setup', writable: o.writable })
      } catch (error) {
        return { exitCode: null, timedOut: false, stopped: stopAsked, problem: error instanceof Error ? error.message : String(error) }
      }
    }
    if (stopAsked) return { exitCode: null, timedOut: false, stopped: true }
    return await new Promise<CommandRun>((done) => {
      const child = spawn(plan.file, plan.args, { cwd: o.cwd, env: plan.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
      const state = { timedOut: false, stopped: false }
      let hard: ReturnType<typeof setTimeout> | null = null
      end = (why) => {
        if (state.timedOut || state.stopped) return
        state[why] = true
        endGroup(child.pid, 'SIGTERM')
        hard = setTimeout(() => endGroup(child.pid), KILL_AFTER_MS)
      }
      const timer = setTimeout(() => end?.('timedOut'), o.timeoutMs)
      let over = false
      const finish = (run: Omit<CommandRun, 'timedOut' | 'stopped'>) => {
        if (over) return
        over = true
        clearTimeout(timer)
        if (hard) clearTimeout(hard)
        end = null
        done({ ...run, ...state })
      }
      child.stdout.on('data', o.onOutput)
      child.stderr.on('data', o.onOutput)
      child.on('error', (error) => finish({ exitCode: null, problem: error.message }))
      // What it left behind in its group goes too; without a sandbox that would live on and hold the output open
      child.on('exit', (code) => {
        if (process.platform !== 'win32') return void setTimeout(() => endGroup(child.pid), 50).unref()
        // Windows does not know any more what it started: that lives on, and nobody hears it
        setTimeout(() => {
          for (const output of [child.stdout, child.stderr]) output.destroy()
          finish({ exitCode: code })
        }, LAST_WORDS_MS).unref()
      })
      child.on('close', (code) => finish({ exitCode: code }))
    })
  })()
  return {
    ended,
    stop() {
      stopAsked = true
      end?.('stopped')
    },
  }
}
