/**
 * MCH-11: whether this runner can work on a company's Windows or Mac, before the machine gets a workspace (apps/own-machine/src/native/native.ts starts it as the
 * agent's account): Git, the shell of the agent's commands, the terminal's Node.js with its native part, and on macOS the sandbox of the system. One line on the error output says what is missing.
 */
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const isWindows = process.platform === 'win32'
const fail = (line: string): never => {
  process.stderr.write(`${line}\n`)
  process.exit(1)
}
function runs(what: string, program: string, args: string[], expected?: string): void {
  const r = spawnSync(program, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true, cwd: tmpdir() })
  if (r.status !== 0 || (expected !== undefined && r.stdout.trim() !== expected)) fail(`${what} does not work: ${(r.error?.message ?? (r.stderr || r.stdout)).trim().split('\n').at(-1)?.slice(0, 250) || `exit ${r.status}`}`)
}

runs('Git', 'git', ['--version'])
runs('The shell', isWindows ? (process.env.CLAUDE_CODE_GIT_BASH_PATH ?? 'bash.exe') : '/bin/bash', ['-c', 'echo ok'], 'ok')
if (!isWindows) runs('The sandbox of macOS', '/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/bin/echo', 'ok'], 'ok')
const node = process.env.NEXGILE_PTY_NODE
if (node) runs('The terminal', node, [join(import.meta.dir, 'pty-check.mjs')])
process.stdout.write('ok\n')
