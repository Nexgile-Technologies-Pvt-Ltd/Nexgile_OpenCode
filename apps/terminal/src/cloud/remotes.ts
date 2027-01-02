import { execFileSync } from 'node:child_process'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'

/** The addresses of the Git hosts of the folder; none when it is no repository. */
export function remotesHere(folder: string): string[] {
  try {
    const said = execFileSync(programOnPath('git'), ['-C', folder, 'config', '--get-regexp', '^remote\\..*\\.url$'], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    return said.split('\n').flatMap((line) => line.slice(line.indexOf(' ') + 1).trim() || [])
  } catch {
    return []
  }
}
