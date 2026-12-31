/** A repository in a folder of its own, made with the real program, and the way in which a box gives its objects. */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type GitObject, readBatch } from '../index.ts'

export class MadeUpRepository {
  readonly dir = mkdtempSync(join(tmpdir(), 'git-'))
  constructor({ bare = false }: { bare?: boolean } = {}) {
    this.git('init', '-q', '-b', 'main', ...(bare ? ['--bare'] : []), '.')
  }
  run(args: readonly string[], input?: string | Uint8Array): { code: number; out: Buffer; err: string } {
    const env = { PATH: process.env.PATH!, HOME: this.dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Repair clerk', GIT_AUTHOR_EMAIL: 'agent@runtime.invalid', GIT_COMMITTER_NAME: 'Repair clerk', GIT_COMMITTER_EMAIL: 'agent@runtime.invalid', LC_ALL: 'C' }
    const { status, stdout, stderr } = spawnSync('git', args, { cwd: this.dir, env, maxBuffer: 1 << 28, ...(input !== undefined && { input }) })
    return { code: status ?? 1, out: stdout, err: stderr.toString() }
  }
  git(...args: string[]): string {
    const { code, out, err } = this.run(args)
    if (code !== 0) throw new Error(`git ${args.join(' ')}: ${err}`)
    return out.toString().trim()
  }
  write(files: Readonly<Record<string, string | Uint8Array | null | { link: string } | { program: string }>>): this {
    for (const [path, content] of Object.entries(files)) {
      const at = join(this.dir, path)
      mkdirSync(dirname(at), { recursive: true })
      if (content === null || (typeof content === 'object' && 'link' in content)) rmSync(at, { force: true, recursive: true })
      if (content === null) continue
      if (typeof content === 'object' && 'link' in content) symlinkSync(content.link, at)
      else if (typeof content === 'object' && 'program' in content) {
        writeFileSync(at, content.program)
        chmodSync(at, 0o755)
      } else writeFileSync(at, content)
    }
    return this
  }
  commit(message: string, files: Parameters<MadeUpRepository['write']>[0] = {}): string {
    this.write(files).git('add', '-A')
    this.git('commit', '-q', '--allow-empty', '-m', message)
    return this.git('rev-parse', 'HEAD')
  }
  objects = (ids: readonly string[]): Promise<ReadonlyMap<string, GitObject | null>> => Promise.resolve(readBatch(this.run(['cat-file', '--batch'], ids.map((id) => `${id}\n`).join('')).out))
  wayTo = (known: readonly string[]) => (id: string): Promise<string[]> => Promise.resolve(known.flatMap((one) => this.run(['rev-list', '--ancestry-path', `${id}..${one}`]).out.toString().split('\n').filter(Boolean)))
  fresh(head: string, known: readonly string[]): Set<string> {
    return new Set(this.git('rev-list', head, ...known.map((one) => `^${one}`)).split('\n').filter(Boolean))
  }
  end(): void {
    rmSync(this.dir, { recursive: true, force: true })
  }
}
