/**
 * A fake command-line tool (a stand-in `gh`) on the app's PATH, played by a Node script.
 *
 * macOS and Linux: a `#!/bin/sh` file that runs the script with this Node. Windows: the app runs
 * its tools without a shell, which finds only an `.exe` there, so the script is compiled into one
 * with Bun (kept by the script's content, so each version is built once); Git Bash runs it too.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function installFakeCommand(bin: string, name: string, script: string): void {
  mkdirSync(bin, { recursive: true })
  const scriptPath = join(bin, `fake-${name}.js`)
  writeFileSync(scriptPath, script)
  if (process.platform !== 'win32') {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`)
    chmodSync(join(bin, name), 0o755)
    return
  }
  const hash = createHash('sha256').update(script).digest('hex').slice(0, 16)
  const built = join(tmpdir(), 'nexgile-e2e-fake-commands', `${name}-${hash}.exe`)
  if (!existsSync(built)) {
    mkdirSync(join(built, '..'), { recursive: true })
    execFileSync('bun', ['build', '--compile', scriptPath, '--outfile', built], { stdio: 'pipe' })
  }
  const target = join(bin, `${name}.exe`)
  try { linkSync(built, target) } catch { copyFileSync(built, target) }
}
