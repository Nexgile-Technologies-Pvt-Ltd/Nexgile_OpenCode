/**
 * Runs one of the bundled Python tools that make a Word file or a workbook. In a cloud workspace it goes through the sandbox of the commands: uv keeps the
 * environment of such a tool in the cache folder of the home folder, which commands write too, and what one of them changed there would run beside the runner.
 */
import { spawn } from 'node:child_process'
import { createSanitizedEnv, definedEnv } from '@nexgile/session-tools-core'
import { launchWorkspaceScript } from '@nexgile/shared/sandbox/script-launch'

/** `folder`: what it reads and what it makes. */
export async function runOfficeTool(runtime: { command: string; argsPrefix: string[] }, args: string[], folder: string, timeoutMs: number): Promise<{ code: number | null; output: string }> {
  const all = [...runtime.argsPrefix, ...args]
  let launch: Awaited<ReturnType<typeof launchWorkspaceScript>>
  try {
    launch = await launchWorkspaceScript({ command: runtime.command, args: all, env: definedEnv(createSanitizedEnv()), cwd: folder, writable: [folder] })
  } catch (error) {
    return { code: null, output: error instanceof Error ? error.message : String(error) }
  }
  const ended = await new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(launch?.command ?? runtime.command, launch?.args ?? all, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...(launch ? { env: launch.env } : {}) })
    let output = ''
    const keep = (text: string) => {
      output = (output + text).slice(-4000)
    }
    child.stdout.setEncoding('utf8').on('data', keep)
    child.stderr.setEncoding('utf8').on('data', keep)
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: null, output: String(error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, output })
    })
  })
  launch?.release()
  return ended
}
