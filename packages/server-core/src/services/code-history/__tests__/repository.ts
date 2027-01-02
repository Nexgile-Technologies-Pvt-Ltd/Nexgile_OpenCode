/** A repository built for a test: one call for each commit, with the files as they are after it. */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { removeFolderNow } from '@nexgile/shared/utils/remove-folder'

export const AUTHOR = 'Paula Person'

export class BuiltRepository {
  readonly path = realpathSync(mkdtempSync(join(tmpdir(), 'code-history-')))
  private day = 0

  constructor() {
    this.git('init', '-q', '-b', 'main')
    this.git('config', 'uploadpack.allowFilter', 'true')
    this.git('config', 'uploadpack.allowAnySHA1InWant', 'true')
  }

  git(...args: string[]): string {
    return git(this.path, args, this.day)
  }

  /** Writes the files (null: deletes) and commits everything; gives the commit. Each one is a day after the last. */
  commit(message: string, files: Record<string, string | null> = {}): string {
    this.day++
    for (const [file, text] of Object.entries(files)) {
      const path = join(this.path, file)
      if (text === null) rmSync(path)
      else {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, text)
      }
    }
    this.git('add', '-A')
    this.git('commit', '-q', '--allow-empty', '-m', message)
    return this.git('rev-parse', 'HEAD')
  }

  /** A clone as the runner makes them: every commit, and only the contents that are checked out. */
  clone(...options: string[]): string {
    const path = join(realpathSync(mkdtempSync(join(tmpdir(), 'code-history-clone-'))), 'clone')
    git(tmpdir(), ['clone', '-q', ...options, `file://${this.path}`, path], 0)
    return path
  }

  remove(): void {
    removeFolderNow(this.path)
  }
}

export function git(cwd: string, args: readonly string[], day = 0): string {
  const date = `${new Date(Date.UTC(2020, 0, 1) + day * 86_400_000).toISOString().slice(0, 19)}+00:00`
  const run = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: AUTHOR, GIT_AUTHOR_EMAIL: 'paula@acme.test', GIT_COMMITTER_NAME: AUTHOR, GIT_COMMITTER_EMAIL: 'paula@acme.test', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}
