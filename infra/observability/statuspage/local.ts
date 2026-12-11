/**
 * One run of the bundled status page updater with the synthetic checks' pinned k6 image, on this machine's network,
 * as Synthetic Monitoring runs it in production (one iteration, the two secrets from a secret source). For the tests
 * and updater-check.ts; it needs Docker. It does not block: the fakes it talks to answer from this same process.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { K6_IMAGE } from '../synthetics/run-local.ts'

export interface UpdaterRun {
  /** k6's exit code: 0 when every check of the run held, 99 when one failed. */
  exit: number | null
  /** What the run printed with `console.log` and `console.error`, and k6's error line, in order. */
  lines: string[]
  output: string
}

/** The messages of k6's log lines (`level=info msg="…" source=console`, and the error of a failed run without k6's prefix). */
export function k6Messages(output: string): string[] {
  const out: string[] = []
  for (const line of output.split('\n')) {
    const m = /level=(?:info|error|warning) msg="((?:[^"\\]|\\.)*)"/.exec(line)
    if (m) out.push(m[1]!.replace(/\\n.*$/s, '').replace(/\\"/g, '"').replace(/^(?:Uncaught \(in promise\) )?GoError: /, ''))
  }
  return out
}

export async function runUpdater(source: string, tokens: { statuspage: string; alerts?: string }): Promise<UpdaterRun> {
  // The script and the secrets live only for this run, readable by this user alone (k6 runs as it)
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-statuspage-'))
  chmodSync(dir, 0o700)
  try {
    writeFileSync(join(dir, 'updater.js'), source, { mode: 0o600 })
    const secrets = [`nexgile-statuspage-token=${tokens.statuspage}`, ...(tokens.alerts === undefined ? [] : [`nexgile-alerts-read-token=${tokens.alerts}`])]
    writeFileSync(join(dir, 'secrets.txt'), `${secrets.join('\n')}\n`, { mode: 0o600 })
    const child = Bun.spawn(
      [
        'docker', 'run', '--rm', '--network', 'host',
        '--user', `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`, '-e', 'HOME=/tmp',
        '-v', `${dir}:/updater:ro`,
        K6_IMAGE, 'run', '--quiet', '--no-usage-report', '--secret-source=file=/updater/secrets.txt', '/updater/updater.js',
      ],
      { stdout: 'pipe', stderr: 'pipe', timeout: 90_000 },
    )
    const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    const output = `${stdout}${stderr}`
    return { exit, lines: k6Messages(output), output }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
