import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createContextIgnore } from './ignore'
import { projectNames } from './names'

describe('names of a project', () => {
  let root: string
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], { cwd: root })

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'names-'))
    git('init', '-q')
    write('src/old.ts', 'export function sortOrders() {}\nexport class OrderBook {}\nconst abc = 1\n')
    write('secret/keys.ts', 'export function openVault() {}\n')
    write('package.json', JSON.stringify({ dependencies: { 'date-fns': '1' }, devDependencies: { vitest: '1' } }))
    write('dist/bundle.min.js', 'function bundled() {}')
    git('add', '-A')
    git('commit', '-qm', 'first')
    write('src/total.ts', 'export function applyVoucher(a: number) { return a }\n')
    git('add', '-A')
    git('commit', '-qm', 'second')
    write('src/new file.ts', 'interface CartLine {}\n')
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('lists files, what they declare and packages, those of the last work first', async () => {
    const names = await projectNames(root)
    expect(names.slice(0, 2)).toEqual(['new file.ts', 'total.ts'])
    expect(names.slice(0, 6)).toContain('applyVoucher')
    expect(names).toEqual(expect.arrayContaining(['old.ts', 'sortOrders', 'OrderBook', 'date-fns', 'vitest', 'package.json']))
    expect(names).not.toContain('abc')
    expect(names).not.toContain('bundled')
    expect(new Set(names).size).toBe(names.length)
  })

  it('leaves out what the agent ignore files keep from models', async () => {
    write('.nexgileignore', 'secret/\n')
    const ignore = createContextIgnore({ workingDirectory: root })
    expect(ignore.active).toBe(true)
    const names = await projectNames(root, ignore)
    expect(names).toContain('sortOrders')
    expect(names.filter(name => /vault|keys/i.test(name))).toEqual([])
  })

  it('outside git it lists the files, and of nothing it says nothing', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'names-plain-'))
    try {
      writeFileSync(join(plain, 'notes.md'), 'hello')
      expect(await projectNames(plain)).toEqual(['notes.md'])
      expect(await projectNames(join(plain, 'missing'))).toEqual([])
    } finally {
      rmSync(plain, { recursive: true, force: true })
    }
  })
})
