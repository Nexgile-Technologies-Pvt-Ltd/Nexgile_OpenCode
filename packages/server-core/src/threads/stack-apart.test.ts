/** PRQ-10 (#2324): a large branch is taken apart, against real repositories: the parts together are the very tree of the branch. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { partFileName } from '@nexgile/shared/threads/stack-parts'
import { BranchApart, withChanges, type LargeBranch } from './stack-apart'
import { StackGit } from './stack-git'

let dir: string
let repo: string
let apart: BranchApart
let scratch: string

const run = (args: string[], encoding?: BufferEncoding) => execFileSync('git', args, { cwd: repo, maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'pipe'], ...(encoding ? { encoding } : {}) })
const sh = (...args: string[]) => (run(args, 'utf8') as string).trim()
const write = (file: string, content: string | Buffer) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true })
  writeFileSync(join(repo, file), content)
}
const save = (message: string) => {
  sh('add', '-A')
  sh('commit', '-qm', message)
  return sh('rev-parse', 'HEAD')
}
const read = async (branch = 'large'): Promise<LargeBranch> => apart.read(repo, { branch, commit: sh('rev-parse', branch), base: 'main', into: 'main' })
const make = (large: LargeBranch, parts: Array<{ key: string; files?: string[] }>) => apart.make(repo, large, parts.map(part => ({ ...part, message: `Part ${part.key}` })), {}, 'card1')
const many = (n: number, text = (i: number) => `line ${i}`) => Array.from({ length: n }, (_, i) => `${text(i + 1)}\n`).join('')
const names = (range: string) => sh('diff', '--name-only', range).split('\n').filter(Boolean)

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'prq10-apart-')))
  repo = join(dir, 'shop')
  scratch = join(dir, 'scratch')
  mkdirSync(repo)
  sh('init', '-q', '-b', 'main')
  for (const [key, value] of [['user.name', 'Dev'], ['user.email', 'dev@example.test'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) sh('config', key!, value!)
  write('src/a.ts', many(40))
  write('src/b.ts', many(5))
  write('docs/old.md', many(20, i => `old ${i}`))
  write('tool.sh', 'echo\n')
  write('gone.txt', 'gone\n')
  write('place', 'a file\n')
  save('init')
  sh('switch', '-qc', 'large')
  apart = new BranchApart(new StackGit({ scratch, noHooks: () => [] }), scratch)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('PRQ-10: a large branch is taken apart', () => {
  it('into files of every kind: the last part is the branch, byte for byte, and nothing else changed', async () => {
    write('src/a.ts', many(40, i => (i === 3 || i === 20 || i === 39 ? `new ${i}` : `line ${i}`)))
    write('pic.bin', Buffer.from([0, 255, 10, 0, 13, 10, 7]))
    write('crlf.txt', 'a\r\nb\r\nno end')
    renameSync(join(repo, 'docs/old.md'), join(repo, 'docs/new.md'))
    chmodSync(join(repo, 'tool.sh'), 0o755)
    rmSync(join(repo, 'gone.txt'))
    rmSync(join(repo, 'place'))
    write('place/inside.txt', 'now a folder\n')
    symlinkSync('src/a.ts', join(repo, 'link'))
    write('ünï cödé "q"\t#1.txt', 'x\n')
    const tip = save('everything')
    write('src/a.ts', 'not committed\n')
    const status = sh('status', '--porcelain')

    const large = await read()
    expect(large.files.find(file => file.path === 'docs/new.md')).toMatchObject({ from: 'docs/old.md', added: 0, removed: 0 })
    expect(large.files.find(file => file.path === 'src/a.ts')!.changes).toHaveLength(3)
    expect(large.files.filter(file => file.changes).map(file => file.path)).toEqual(['src/a.ts'])
    const parts = await make(large, [{ key: 'one', files: ['src/a.ts#2', 'docs/old.md'] }, { key: 'two', files: ['pic.bin', 'tool.sh', 'place/', 'src/a.ts#3'] }, { key: 'three' }])

    expect(sh('rev-parse', `${parts[2]!.commit}^{tree}`)).toBe(sh('rev-parse', `${tip}^{tree}`))
    expect(names(`main..${parts[0]!.commit}`)).toEqual(['docs/new.md', 'src/a.ts'])
    expect(run(['show', `${parts[0]!.commit}:src/a.ts`], 'utf8')).toBe(many(40, i => (i === 20 ? 'new 20' : `line ${i}`)))
    expect(run(['show', `${parts[1]!.commit}:src/a.ts`], 'utf8')).toBe(many(40, i => (i === 20 || i === 39 ? `new ${i}` : `line ${i}`)))
    expect(sh('ls-tree', parts[1]!.commit, 'tool.sh')).toStartWith('100755')
    expect(parts.map(part => sh('rev-parse', `${part.commit}^`))).toEqual([sh('rev-parse', 'main'), parts[0]!.commit, parts[1]!.commit])
    expect(parts.map(part => part.files.map(partFileName).filter(name => name.startsWith('src/')))).toEqual([['src/a.ts#2'], ['src/a.ts#3'], ['src/a.ts#1']])
    expect(sh('status', '--porcelain')).toBe(status)
    expect(sh('rev-parse', 'large')).toBe(tip)
    expect(existsSync(scratch) ? readdirSync(scratch) : []).toEqual([])
    expect(sh('for-each-ref', '--format=%(refname)', 'refs/nexgile/stack/').split('\n')).toHaveLength(3)
  })

  it('the same work done twice is the same commits', async () => {
    write('src/a.ts', many(40, i => (i % 9 ? `line ${i}` : `new ${i}`)))
    write('x.ts', 'x\n')
    save('change')
    const parts = [{ key: 'one', files: ['x.ts'] }, { key: 'two' }]
    const first = (await make(await read(), parts)).map(part => part.commit)
    expect((await make(await read(), parts)).map(part => part.commit)).toEqual(first)
  })

  it('a branch that took its base in meanwhile: only its own change is divided', async () => {
    write('x.ts', 'x\n')
    save('x')
    sh('switch', '-q', 'main')
    write('from-main.ts', 'm\n')
    save('main moved')
    sh('switch', '-q', 'large')
    sh('merge', '-q', '--no-edit', 'main')
    write('y.ts', 'y\n')
    save('y')
    const large = await read()
    expect(large.files.map(file => file.path)).toEqual(['x.ts', 'y.ts'])
    expect(large.from).toBe(sh('rev-parse', 'main'))
    const parts = await make(large, [{ key: 'one', files: ['y.ts'] }, { key: 'two' }])
    expect(names(`main..${parts[0]!.commit}`)).toEqual(['y.ts'])
  })

  it('says who wrote it, and what a change is', async () => {
    write('src/b.ts', many(5, i => (i === 2 ? 'zwei' : i === 5 ? 'fünf' : `line ${i}`)))
    save('mine')
    sh('commit', '-q', '--allow-empty', '--author', 'Zoë Müller <zoe@example.test>', '-m', 'theirs')
    sh('commit', '-q', '--allow-empty', '-m', 'mine too')
    const large = await read()
    expect(large.authors).toEqual(['Dev <dev@example.test>', 'Zoë Müller <zoe@example.test>'])
    const shown = await apart.show(repo, large, ['src/b.ts'], 10_000)
    expect(shown).toContain('change 1: @@ -2 +2 @@')
    expect(shown).toContain('change 2: @@ -5 +5 @@')
    expect(shown).toContain('+fünf')
    expect(await apart.show(repo, large, ['src/b.ts'], 30)).toContain('more than fits here')
    await expect(apart.show(repo, large, ['nowhere'], 30)).rejects.toThrow('does not change `nowhere`')
  })

  it('refuses a branch without a change of its own, and one that has nothing in common with its base', async () => {
    await expect(read()).rejects.toThrow('changes nothing that `main` does not have already')
    sh('switch', '-q', '--orphan', 'other')
    write('z', 'z\n')
    save('z')
    await expect(read('other')).rejects.toThrow('nothing in common')
  })

  it('a file whose end changes: with and without a last line break', () => {
    const before = Buffer.from('a\nb\nc')
    const after = Buffer.from('A\nb\nc\nd')
    expect(withChanges(before, after, [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1 }]).toString()).toBe('A\nb\nc')
    expect(withChanges(before, after, [{ oldStart: 3, oldLines: 1, newStart: 3, newLines: 2 }]).toString()).toBe('a\nb\nc\nd')
    expect(withChanges(Buffer.from('a\nb\n'), Buffer.from('0\na\n'), [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1 }]).toString()).toBe('0\na\nb\n')
    expect(withChanges(Buffer.from('a\nb\n'), Buffer.from('0\na\n'), [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 0 }]).toString()).toBe('a\n')
  })
})

/** `STACK_APART_SEEDS=60` tries more of them. */
const SEEDS = Number(process.env.STACK_APART_SEEDS ?? 10)

describe('PRQ-10: random branches, each taken apart at random', () => {
  // the same numbers every time
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }

  it('the sum is always the branch, and each part has what it was given', async () => {
    sh('switch', '-q', 'main')
    const base = sh('rev-parse', 'main')
    let [divided, single] = [0, 0]
    for (let seed = 1; seed <= SEEDS; seed++) {
      const next = random(seed)
      const pick = (n: number) => Math.floor(next() * n)
      sh('switch', '-qC', `large${seed}`, base)
      for (let i = 0; i < 4; i++) write(`m/${i}.txt`, many(30 + pick(40), n => `${i} ${n}`))
      write('m/end', 'one\ntwo')
      const before = save('before')
      for (let i = 0; i < 4; i++) {
        const lines = many(30 + pick(40), n => `${i} ${n}`).split('\n')
        for (let k = pick(12); k > 0; k--) lines.splice(pick(lines.length), pick(4), ...Array.from({ length: pick(4) }, () => `new ${pick(9)}`))
        write(`m/${i}.txt`, lines.join(next() < 0.3 ? '\r\n' : '\n') + (next() < 0.5 ? '\n' : ''))
      }
      if (next() < 0.5) write('m/end', next() < 0.5 ? 'one\ntwo\n' : 'zero\none\ntwo\nthree')
      if (next() < 0.4) rmSync(join(repo, 'src/b.ts'))
      if (next() < 0.4) renameSync(join(repo, 'docs/old.md'), join(repo, 'moved.md'))
      for (let i = pick(5); i >= 0; i--) write(`n${pick(3)}/${i}.ts`, many(pick(20) + 1))
      const tip = save('after')
      const large = await apart.read(repo, { branch: `large${seed}`, commit: tip, base: 'main', into: before })
      const parts = Array.from({ length: 2 + pick(4) }, (_, i) => ({ key: `p${i}`, files: [] as string[] }))
      for (const file of large.files) {
        if (file.changes && file.changes.length > 1 && next() < 0.8) for (let n = 1; n <= file.changes.length; n++) parts[pick(parts.length)]!.files.push(`${file.path}#${n}`)
        else parts[pick(parts.length)]!.files.push(file.path)
      }
      const full = parts.filter(part => part.files.length > 0)
      if (full.length < 2) continue
      const made = await make(large, full)
      divided += 1
      single += made.flatMap(part => part.files).filter(file => file.changes).length
      expect(sh('rev-parse', `${made.at(-1)!.commit}^{tree}`)).toBe(sh('rev-parse', `${tip}^{tree}`))
      let parent = before
      for (const part of made) {
        expect(names(`${parent}..${part.commit}`).sort()).toEqual([...new Set(part.files.flatMap(({ file }) => [file.path]))].sort())
        const [, added = '0'] = /(\d+) insertion/.exec(sh('diff', '--shortstat', parent, part.commit)) ?? []
        expect([seed, part.key, Number(added)]).toEqual([seed, part.key, part.size.added])
        parent = part.commit
      }
    }
    expect(divided).toBeGreaterThan(SEEDS * 0.8)
    expect(single).toBeGreaterThan(SEEDS * 3)
  }, 120_000)
})
