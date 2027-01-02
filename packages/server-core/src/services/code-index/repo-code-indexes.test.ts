/**
 * RPO-5.2: what `RepoCodeIndexes` answers for a repository that is not open (its clone gone or its index out of
 * memory), against a real Git repository: `searchHeld` finds the same place as while it was open, `copyBytes` says what
 * the kept index takes, and a deleted copy stays deleted.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { RepoCodeIndexes, type CodeIndexRoot } from './repo-code-indexes'

setDefaultTimeout(30_000)

const REPO = 'acme/billing'
const LIMITS = { maxHits: 5, excerpt: 3 }

let tmp: string
let root: CodeIndexRoot
let connected: CodeIndexRoot[]
let indexes: RepoCodeIndexes

function git(cwd: string, ...args: string[]): void {
  const run = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`)
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const make = (cacheDir: string | null) => new RepoCodeIndexes({ roots: () => connected, cacheDir, watch: false })

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'held-search-'))
  const work = join(tmp, 'work')
  const clone = join(tmp, 'workspace', 'acme', 'billing')
  git(tmp, 'init', '--bare', '-q', '-b', 'main', 'remote.git')
  git(tmp, 'clone', '-q', join(tmp, 'remote.git'), work)
  write(join(work, 'src/tax.ts'), `// Taxes\n\nexport function applyVat(net: number) {\n  const key = '${'gh' + 'p_'}${'a1B2'.repeat(9)}'\n  return net * 1.19\n}\n`)
  write(join(work, 'README.md'), '# Billing\n')
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'first')
  git(work, 'push', '-q', 'origin', 'HEAD:main')
  mkdirSync(dirname(clone), { recursive: true })
  git(tmp, 'clone', '-q', join(tmp, 'remote.git'), clone)
  root = { repository: REPO, path: join(tmp, 'workspace', '.index', 'acme__billing'), defaultBranch: 'main', mountPath: clone }
  connected = [root]
  indexes = make(join(tmp, 'cache'))
  await indexes.open(REPO)
})

afterEach(() => {
  indexes.dispose()
  rmSync(tmp, { recursive: true, force: true })
})

describe('searchHeld', () => {
  it('finds the line in memory and in the kept copy alike, with credentials masked', async () => {
    const live = await indexes.searchHeld({ repository: REPO }, 'applyVat', LIMITS)
    expect(live).toMatchObject({ files: 2, truncated: false, hits: [{ path: 'src/tax.ts', line: 3, symbols: ['applyVat'] }] })
    expect(live!.hits[0]!.text.split('\n')).toHaveLength(3)
    expect(live!.hits[0]!.text).toContain('applyVat')
    expect(live!.hits[0]!.text).not.toContain('a1B2a1B2')

    await indexes.close(REPO)
    expect(await indexes.searchHeld({ repository: REPO }, 'applyVat', LIMITS)).toEqual(live!)
  })

  it('answers by the path when the repository is no longer connected, and without text when its files are gone', async () => {
    connected = []
    await indexes.forget(REPO)
    expect(await indexes.searchHeld({ repository: REPO }, 'applyVat', LIMITS)).toBeNull()
    rmSync(root.path, { recursive: true, force: true })
    const kept = await indexes.searchHeld({ repository: REPO, path: root.path }, 'applyVat', LIMITS)
    expect(kept).toMatchObject({ files: 2, hits: [{ path: 'src/tax.ts', symbols: ['applyVat'], text: '' }] })
  })

  it('has nothing to say without an index', async () => {
    expect(await indexes.searchHeld({ repository: 'acme/other' }, 'applyVat', LIMITS)).toBeNull()
    expect(await indexes.searchHeld({ repository: 'acme/other', path: join(tmp, 'nowhere') }, 'applyVat', LIMITS)).toBeNull()
    const inMemory = make(null)
    expect(await inMemory.searchHeld({ repository: REPO }, 'applyVat', LIMITS)).toBeNull()
    expect(inMemory.copyBytes(root.path)).toBeNull()
    inMemory.dropCopy(root.path)
    inMemory.dispose()
  })
})

describe('the kept copy', () => {
  it('has a change the index saw by itself when the repository is closed right after it, and is not written after that', async () => {
    const watching = new RepoCodeIndexes({ roots: () => connected, cacheDir: join(tmp, 'cache-2'), watch: true })
    await watching.open(REPO)
    const found = async () => (await watching.searchHeld({ repository: REPO }, 'refundCharge', LIMITS))!.hits.map(h => h.path)
    expect(await found()).toEqual([])
    write(join(root.path, 'src/tax.ts'), 'export function refundCharge() {\n  return 1\n}\n')
    for (let i = 0; i < 100 && (await found()).length === 0; i++) await Bun.sleep(50)
    await watching.close(REPO)
    expect(await found()).toEqual(['src/tax.ts'])
    watching.dropCopy(root.path)
    await Bun.sleep(300)
    expect(watching.copyBytes(root.path)).toBeNull()
    watching.dispose()
  })

  it('is on the disk when the repository is closed, and stays deleted', async () => {
    await indexes.close(REPO)
    expect(indexes.copyBytes(root.path)).toBeGreaterThan(0)
    indexes.dropCopy(root.path)
    expect(indexes.copyBytes(root.path)).toBeNull()
    // nothing that was still to be written brings it back
    await Bun.sleep(300)
    expect(indexes.copyBytes(root.path)).toBeNull()
    expect(await indexes.searchHeld({ repository: REPO }, 'applyVat', LIMITS)).toBeNull()
    indexes.dropCopy(root.path)
  })
})

describe('status', () => {
  it('is "indexing" until the commit is known, so that nobody reads "ready" without one', async () => {
    const first = make(null)
    const seen = new Set<string>()
    const look = () => {
      const [status] = first.status()
      if (status) seen.add(`${status.state} ${status.commit ? 'with' : 'without'} its commit`)
    }
    let isDone = false
    const opened = first.open(REPO).then(() => { isDone = true })
    while (!isDone) {
      look()
      await new Promise(resolve => setImmediate(resolve))
    }
    await opened
    look()
    expect([...seen]).toEqual(['indexing without its commit', 'ready with its commit'])
    first.dispose()
  })
})
