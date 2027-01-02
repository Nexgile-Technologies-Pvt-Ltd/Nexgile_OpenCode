/**
 * RPO-6: `#codebase` in a cloud workspace, in a repository with more files than the index of a session's folder takes:
 * the real indexes of the runner beside it (`RepoCodeIndexes`) over a repository of 60 files, with room for 40 of them,
 * and for 12 in the session's own.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { configureCodebaseIndexes, DEFAULT_WALK_LIMITS, disposeAllCodebaseIndexes, getCodebaseIndex, type CodeRules, type IndexAreas } from '@nexgile/shared/codebase-index'
import { onMainframe } from '../../../../shared/src/codebase-index/__tests__/on-mainframe.ts'
import { RepoCodeIndexes } from '../code-index'
import { codebaseStatus, resolveCodebaseContext, suggestCodebaseArguments } from './codebase'
import { hitsHere, mergeResults, provideHostedCode } from './hosted-code'
import type { ContextIgnore } from './ignore'

const CLAIMS = 'systems/claims/server/src/main/java/com/example/claims'
const ORDERS = 'systems/orders/server/src/main/java/com/example/orders'
const PARTS = { docs: 'md', [CLAIMS]: 'java', [ORDERS]: 'java', 'systems/payroll': 'java' } as const

let base: string
let clone: string
let areas: IndexAreas
let codeRules: CodeRules | undefined
let indexes: RepoCodeIndexes

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(clone, path)), { recursive: true })
  writeFileSync(join(clone, path), text)
}
/** The file number `i` of a part: its class has a name of its own. */
const nameOf = (part: string, i: number) => `${part.split('/').at(-1)}Rule${String(i).padStart(2, '0')}`
const textOf = (part: string, i: number) => (part === 'docs' ? `# ${nameOf(part, i)}\n\nThe ${nameOf(part, i)} is explained here.\n` : `public class ${nameOf(part, i)} {\n    boolean mayApprove${nameOf(part, i)}(int amount) { return amount < ${i}; }\n}\n`)
const pathOf = (part: keyof typeof PARTS, i: number) => `${part}/${nameOf(part, i)}.${PARTS[part]}`

// Git for Windows gives a file the line ends of Windows: what this test writes and what Git checks out would differ
const before = process.env.GIT_CONFIG_NOSYSTEM
beforeAll(() => { process.env.GIT_CONFIG_NOSYSTEM = '1' })
afterAll(() => {
  if (before === undefined) delete process.env.GIT_CONFIG_NOSYSTEM
  else process.env.GIT_CONFIG_NOSYSTEM = before
})

beforeEach(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'hosted-code-')))
  const origin = join(base, 'origin.git')
  clone = join(base, 'workspace', 'large')
  mkdirSync(clone, { recursive: true })
  git(base, 'init', '--quiet', '--bare', '-b', 'main', origin)
  git(clone, 'init', '--quiet', '-b', 'main')
  for (const part of Object.keys(PARTS) as Array<keyof typeof PARTS>) for (let i = 0; i < 15; i++) put(pathOf(part, i), textOf(part, i))
  git(clone, 'add', '-A')
  git(clone, 'commit', '--quiet', '-m', 'A large system')
  git(clone, 'remote', 'add', 'origin', origin)
  git(clone, 'push', '--quiet', 'origin', 'main')
  git(clone, 'fetch', '--quiet', 'origin')
  areas = { first: [CLAIMS], open: [] }
  codeRules = undefined
  indexes = new RepoCodeIndexes({
    roots: () => [{ repository: 'acme/large', path: join(base, 'workspace', '.index', 'acme__large'), defaultBranch: 'main', mountPath: clone, areas, codeRules }],
    cacheDir: null,
    watch: false,
    room: () => ({ bytes: 0, openBytes: 0, minFiles: 40 }),
  })
  configureCodebaseIndexes({ cacheDir: null, watch: false, limits: { maxFiles: 12 } })
  provideHostedCode(indexes)
  await indexes.catchUp()
})

afterEach(() => {
  provideHostedCode(null)
  indexes.dispose()
  disposeAllCodebaseIndexes()
  configureCodebaseIndexes({ cacheDir: null, watch: false, limits: DEFAULT_WALK_LIMITS })
  rmSync(base, { recursive: true, force: true })
})

const found = async (query: string, folder = clone, ignore?: ContextIgnore) => (await resolveCodebaseContext(query, undefined, folder, { ignore })).body
/** The headings of the hits. */
const hits = (body: string) => [...body.matchAll(/^### (\S+):\d+-\d+/gm)].map(m => m[1])

describe('#codebase in a repository with more files than its index takes', () => {
  it("finds a file eight folders deep in a chosen folder, and one that only the repository's index has", async () => {
    // the folder's own index has 12 files, all of the chosen folder; the repository's has 40
    const body = await found('claimsRule03')
    expect(hits(body)[0]).toBe(pathOf(CLAIMS, 3))
    expect(body).toContain(`(symbol and keyword search over 40 of 60 files, chosen by area: ${CLAIMS}, the others are not indexed)`)
    for (const i of [13, 14]) expect(hits(await found(nameOf(CLAIMS, i)))[0]).toBe(pathOf(CLAIMS, i))
    expect(hits(await found('docsRule09'))[0]).toBe(pathOf('docs', 9))
    expect(await found('docsRule09')).toContain('The docsRule09 is explained here.')
    // each file once, however many indexes have it
    const all = hits(await found('approve amount rule'))
    expect(all.length).toBe(8)
    expect(new Set(all).size).toBe(8)
  })

  it("answers from the repository's index alone while the folder's own is still built, and with both after that", async () => {
    put(pathOf('docs', 9), '# docsRule09\n\nSomething else.\n')
    const own = getCodebaseIndex(clone)
    const building = spyOn(own, 'ensureReady').mockImplementation(() => new Promise(() => {}))
    const early = async (query: string) => (await resolveCodebaseContext(query, undefined, clone, { ownIndexWaitMs: 0 })).body
    const first = await early('claimsRule03')
    expect(own.status()).toMatchObject({ state: 'idle', fileCount: 0 })
    expect(hits(first)[0]).toBe(pathOf(CLAIMS, 3))
    expect(first).toContain('search over 40 of 60 files')
    // as beside it: what the session's folder says otherwise is only named
    expect(hits(await early('docsRule09'))).not.toContain(pathOf('docs', 9))
    building.mockRestore()

    await own.ensureReady()
    put(pathOf(CLAIMS, 3), 'public class claimsRule03 { int changedHere; }\n')
    await own.refresh()
    expect(await early('claimsRule03')).toContain('int changedHere;')
  })

  it("does not wait for the repository's index, and says how many files it holds when it holds them all", async () => {
    provideHostedCode({ firstFolders: () => [], reading: () => ({}), beside: () => null })
    expect(hits((await resolveCodebaseContext('docsRule03', undefined, clone, { ownIndexWaitMs: 0 })).body)[0]).toBe(pathOf('docs', 3))
    disposeAllCodebaseIndexes()
    provideHostedCode({
      firstFolders: f => indexes.firstFolders(f), reading: () => ({}),
      beside: f => ({ ...indexes.beside(f)!, held: { files: 60, total: 60, areas: [] } }),
    })
    expect(await found('docsRule09')).toContain('(symbol and keyword search over 60 indexed files)')
  })

  it("masks passwords in the code of a connected repository, also what only the session's folder has; not on the desktop", async () => {
    const file = `${CLAIMS}/config/claimsStore.properties`
    areas = { first: [`${CLAIMS}/config`], open: [] }
    put(file, 'claims.store.url=jdbc:postgresql://db.internal.test/claims\nclaims.store.password=Low-Low-Low-1\n')
    const body = await found('claimsStore')
    expect(hits(body)[0]).toBe(file)
    expect(body).toContain('claims.store.password=[REDACTED]')
    expect(body).not.toContain('Low-Low')
    provideHostedCode(null)
    expect(await found('claimsStore')).toContain('claims.store.password=Low-Low-Low-1')
  })

  it('answers alone where nothing is provided, as on the desktop', async () => {
    provideHostedCode(null)
    const body = await found('docsRule03')
    expect(body).toContain('(symbol and keyword search over 12 indexed files, the folder is larger than the index limit so some files are not indexed)')
    expect(hits(body)[0]).toBe(pathOf('docs', 3))
    expect(hits(await found('claimsRule03'))).not.toContain(pathOf(CLAIMS, 3))
    await expect(found('systems')).rejects.toThrow('No code in large matches "systems" (12 indexed files')
  })

  it("shows what the session's folder says: a changed file by name only, a deleted one not at all, a changed one of its own index as it is now", async () => {
    put(pathOf('docs', 9), '# docsRule09\n\nSomething else.\n')
    rmSync(join(clone, pathOf('docs', 10)))
    put(pathOf(CLAIMS, 3), 'public class claimsRule03 { int changedHere; }\n')
    const changed = await found('docsRule09')
    expect(hits(changed)).not.toContain(pathOf('docs', 9))
    expect(changed).not.toContain('is explained here.\n```\n\n### docs/docsRule09')
    expect(changed).toContain(`Other files that may be relevant:\n`)
    expect(changed).toContain(`- ${pathOf('docs', 9)}`)
    const gone = await found('docsRule10').catch((e: Error) => e.message)
    expect(gone).not.toContain(pathOf('docs', 10))
    expect(await found('claimsRule03')).toContain('int changedHere;')
  })

  it("follows a new list of folders, a run's first, and an empty one", async () => {
    const own = async () => (await suggestCodebaseArguments(clone, 'Rule', 50)).map(s => s.detail!.split(' · ')[1]!.split('/').slice(0, 2).join('/'))
    expect((await own()).slice(0, 1)).toEqual(['systems/claims'])
    provideHostedCode({ firstFolders: f => indexes.firstFolders(f), reading: () => ({}), beside: () => null })
    areas = { first: [CLAIMS], open: ['systems/payroll'] }
    expect(indexes.firstFolders(clone)).toEqual(['systems/payroll', CLAIMS])
    await found('payrollRule01').catch(() => {})
    await until(async () => hits(await found('payrollRule01').catch(() => '')).includes(pathOf('systems/payroll', 1)))
    areas = { first: [], open: [] }
    await until(async () => hits(await found('docsRule01').catch(() => '')).includes(pathOf('docs', 1)))
  })

  it("reads the session's folder with the repository's code page, also once it was named later, and as before while CIX-9 is off", async () => {
    const program = 'CREATE TABLE UEBERSTUNDEN (\n  VERGÜTUNG INTEGER\n);\n'
    mkdirSync(join(clone, CLAIMS, 'host'), { recursive: true })
    writeFileSync(join(clone, CLAIMS, 'host', 'hours.sql'), onMainframe(program))
    writeFileSync(join(clone, CLAIMS, 'host', 'Maße.vb'), Buffer.from('Class Maße\n  Dim Größe As Integer\nEnd Class\n', 'latin1'))
    areas = { first: [`${CLAIMS}/host`], open: [] }
    const at = (query: string) => found(query).catch((e: Error) => e.message)
    expect(await at('Größe')).toContain('The file is in Windows-1252, not in UTF-8.')
    expect(await at('UEBERSTUNDEN')).not.toContain('hours.sql')

    codeRules = { choices: [], codePage: 'ibm273' }
    expect(indexes.reading(join(clone, 'systems'))).toEqual({ codePage: 'ibm273' })
    await until(async () => (await at('UEBERSTUNDEN')).includes(`${CLAIMS}/host/hours.sql:1-3`))
    expect(await at('UEBERSTUNDEN')).toContain('The file is in EBCDIC (IBM-273), not in UTF-8. Keep that when you change it.\n```sql\n1: CREATE TABLE UEBERSTUNDEN (\n2:   VERGÜTUNG INTEGER')

    codeRules = { choices: [], codePage: 'ibm273', plainFiles: true }
    await until(async () => !(await at('UEBERSTUNDEN')).includes('hours.sql'))
    expect(await at('Größe')).not.toContain('Windows-1252')
    expect([indexes.reading(clone), indexes.reading(base)]).toEqual([{ codePage: 'ibm273', plainFiles: true }, null])
  })

  it("works in a thread's worktree and in a folder of the repository, with paths of that folder", async () => {
    const thread = join(base, 'worktrees', 'thread-1')
    git(clone, 'worktree', 'add', '--quiet', '-b', 'thread-1', thread, 'main')
    expect(indexes.firstFolders(thread)).toEqual([CLAIMS])
    expect(hits(await found('docsRule09', thread))[0]).toBe(pathOf('docs', 9))

    const systems = join(clone, 'systems')
    expect(indexes.firstFolders(systems)).toEqual([CLAIMS.slice('systems/'.length)])
    const body = await found('claimsRule14', systems)
    expect(hits(body)[0]).toBe(pathOf(CLAIMS, 14).slice('systems/'.length))
    // how much of a part is indexed is not counted
    expect(body).toContain('12 indexed files, the folder is larger')
    expect(indexes.beside(systems)!.held).toBeNull()
    expect((await indexes.beside(systems)!.search('docsRule09', { maxHits: 5, maxChars: 5000, maxHitsPerFile: 1, only: () => true })).hits.every(h => !h.path.startsWith('docs'))).toBe(true)
    // no repository, another one, a folder that is not there, a folder whose name starts the same
    const other = join(base, 'workspace', 'large-2')
    git(base, 'clone', '--quiet', clone, other)
    for (const folder of [base, other, join(base, 'nowhere')]) expect([indexes.firstFolders(folder), indexes.beside(folder)]).toEqual([null, null])
  })

  it('leaves out what the ignore files hide, wherever it was found', async () => {
    const ignore: ContextIgnore = {
      active: true,
      check: path => (path.includes(`${join(clone, 'docs')}`) ? { relativePath: 'docs', pattern: 'docs/', source: 'global' } : null),
      checkRead(path) { return this.check(path, false) },
      withRoot() { return this },
    }
    const body = await found('Rule09', clone, ignore)
    expect(body).not.toContain('docs/')
    expect((await suggestCodebaseArguments(clone, 'Rule', 50, ignore)).map(s => s.detail!).filter(d => d.includes('docs/'))).toEqual([])
  })

  it('suggests names of both, the one typed in full first, and says in the menu how much is indexed', async () => {
    const wanted = nameOf('systems/payroll', 9)
    // the payroll is nearest the root after the documents: only the larger index has it
    expect((await suggestCodebaseArguments(clone, wanted, 5))[0]).toMatchObject({ value: wanted })
    const many = await suggestCodebaseArguments(clone, 'Rule', 10)
    expect(many).toHaveLength(10)
    expect(new Set(many.map(s => s.value)).size).toBe(10)
    expect(codebaseStatus(clone)).toMatchObject({ state: 'ready', itemCount: 40, truncated: true })
  })

  it('does not wait for an index that is not there yet', async () => {
    provideHostedCode(new RepoCodeIndexes({ roots: () => [{ repository: 'acme/large', path: join(base, 'x'), defaultBranch: 'main', mountPath: clone, areas }], cacheDir: null, watch: false }))
    const body = await found('claimsRule03')
    expect(hits(body)[0]).toBe(pathOf(CLAIMS, 3))
    expect(body).toContain('12 indexed files, the folder is larger')
  })
})

async function until(done: () => Promise<boolean>): Promise<void> {
  const end = Date.now() + 5_000
  while (!(await done())) {
    if (Date.now() > end) throw new Error('It did not happen within 5 seconds.')
    await new Promise(r => setTimeout(r, 20))
  }
}

describe('a hit of the repository', () => {
  it('counts for the folder when the file says the same there, also when only the ends of its lines differ, as on Windows', async () => {
    const [own, hosted] = [join(base, 'own'), join(base, 'hosted')]
    const files = { 'same.ts': ['a\nb\n', 'a\nb\n'], 'windows.ts': ['a\nb\n', 'a\r\nb\r\n'], 'changed.ts': ['a\nc\n', 'a\nb\n'], 'longer.ts': ['a\nb\nc\n', 'a\r\nb\r\n'], 'return.ts': ['a\rb', 'ab'], 'gone.ts': [null, 'a\n'] } as const
    for (const folder of [own, hosted]) mkdirSync(folder)
    for (const [name, [here, there]] of Object.entries(files)) {
      if (here !== null) writeFileSync(join(own, name), here)
      writeFileSync(join(hosted, name), there)
    }
    const hit = (path: string) => ({ path, startLine: 1, endLine: 2, score: 1, symbols: [], text: 'a' })
    const found = await hitsHere({ hits: Object.keys(files).map(hit), otherFiles: [], terms: [] }, hosted, own)
    expect(found.hits.map(h => h.path)).toEqual(['same.ts', 'windows.ts'])
    expect(found.otherFiles).toEqual(['changed.ts', 'longer.ts', 'return.ts'])
  })
})

describe('two results as one', () => {
  const hit = (path: string, startLine: number, score: number, text = 'x') => ({ path, startLine, endLine: startLine + 1, score, symbols: [], text })
  it('has the best files first, the hits of one file together, and no more than there is room for', () => {
    const own = { hits: [hit('a', 1, 5), hit('a', 9, 1), hit('b', 1, 2)], otherFiles: ['o'], terms: ['t'] }
    const more = { hits: [hit('c', 1, 9), hit('d', 1, 3)], otherFiles: ['p', 'o'] }
    expect(mergeResults(own, more, { maxHits: 4, maxChars: 100 })).toEqual({ hits: [hit('c', 1, 9), hit('a', 1, 5), hit('a', 9, 1), hit('d', 1, 3)], otherFiles: ['b', 'o', 'p'], terms: ['t'] })
    // a hit that is too long makes room for a shorter one after it
    expect(mergeResults(own, { hits: [hit('c', 1, 9, 'x'.repeat(99))], otherFiles: [] }, { maxHits: 4, maxChars: 3 })).toMatchObject({ hits: own.hits, otherFiles: ['c', 'o'] })
    expect(mergeResults({ hits: [], otherFiles: [], terms: [] }, { hits: [], otherFiles: [] }, { maxHits: 4, maxChars: 3 })).toEqual({ hits: [], otherFiles: [], terms: [] })
  })
})
