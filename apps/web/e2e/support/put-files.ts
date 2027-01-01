import { spawnSync } from 'node:child_process'
import { containerOf } from './killed-runner.ts'

/** Files that are no text, written into a folder of the workspace's checkout as the commands of a chat write them. Returns the folder. */
export function putFiles(workspaceId: string, folder: string, files: Record<string, Uint8Array>): string {
  const run = (script: string, input?: Uint8Array): string => {
    const ran = spawnSync('docker', ['exec', '-i', '-u', '10001', containerOf(workspaceId), 'sh', '-c', script], { input, timeout: 60_000, maxBuffer: 1024 * 1024 })
    if (ran.status !== 0) throw new Error(`docker exec answered ${ran.status}: ${ran.stderr.toString().slice(0, 300)}`)
    return ran.stdout.toString().trim()
  }
  // The code index beside it (`.index`) is a git folder too
  const checkout = run('dirname "$(find /data/workspace -maxdepth 6 -name .git -not -path "/data/workspace/.*" 2>/dev/null | head -1)"')
  run(`mkdir -p '${checkout}/${folder}'`)
  for (const [name, bytes] of Object.entries(files)) run(`cat > '${checkout}/${folder}/${name}'`, bytes)
  return `${checkout}/${folder}`
}
