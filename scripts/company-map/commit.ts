import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
/** The newest commit of `main` under this state, with `+` when there is more than it: a commit that is not pushed yet gets another name when it is. */
export function commitNow(): string {
  const git = (...args: string[]): string => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' }).stdout.trim()
  const base = git('merge-base', 'HEAD', 'origin/main') || git('rev-parse', 'HEAD')
  const isMore = git('rev-parse', 'HEAD') !== base || git('status', '--porcelain', '--', 'apps', 'packages', 'scripts', 'infra') !== ''
  return `${base.slice(0, 9)}${isMore ? '+' : ''}`
}
