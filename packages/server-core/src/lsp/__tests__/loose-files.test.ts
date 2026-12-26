import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { looseFilesWith, MAX_LOOSE_FILES, nameAt } from '../loose-files'

describe('nameAt', () => {
  it('is the whole name around the place, from its first letter to right behind its last', () => {
    const text = 'const $préis_2 = 1'
    for (const offset of [6, 9, 14]) expect(nameAt(text, offset)).toBe('$préis_2')
    expect(nameAt(text, 16)).toBe('')
    expect(nameAt('', 0)).toBe('')
  })
})

describe('looseFilesWith', () => {
  let root: string
  beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-loose-'))) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  const put = (name: string, text: string): void => {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
  const find = async (path: string, name: string): Promise<string[]> =>
    (await looseFilesWith({ root, path: join(root, path), name, extensions: ['.ts', '.js'], projectFiles: ['tsconfig.json', 'jsconfig.json'] }))
      .map(file => file.path.slice(root.length + 1).replaceAll('\\', '/'))

  it('finds what mentions the name or imports the file, and leaves out what a project or Git speaks for', async () => {
    execFileSync('git', ['init', '-q', root])
    put('.gitignore', 'dist/\n')
    put('e2e/cart.ts', 'export default function emptyCart() {}\n')
    put('e2e/a.ts', "import { emptyCart } from './cart'\n")
    put('e2e/b.JS', "import clear from './cart.js'\n")
    put('e2e/c.ts', '// the cart is empty\n')
    put('e2e/d.md', 'emptyCart\n')
    put('dist/a.js', 'emptyCart()\n')
    put('node_modules/shop/a.js', 'emptyCart()\n')
    put('web/tsconfig.json', '{}')
    put('web/src/deep/a.ts', 'emptyCart()\n')
    put('tools/jsconfig.json', '{}')
    put('tools/a.js', 'emptyCart()\n')
    put('bundle.js', `emptyCart();${' '.repeat(1024 * 1024)}`)
    expect((await find('e2e/cart.ts', 'emptyCart')).sort()).toEqual(['e2e/a.ts', 'e2e/b.JS'])
    expect(await find('e2e/cart.ts', '')).toEqual([])

    // One project file at the top speaks for all
    put('jsconfig.json', '{}')
    expect(await find('e2e/cart.ts', 'emptyCart')).toEqual([])
  })

  it('takes those that import the file first where a name stands in too many files', async () => {
    for (let i = 0; i < MAX_LOOSE_FILES + 20; i++) put(`a/${i}.ts`, 'const page = 1\n')
    put('z/uses.ts', "import { page } from '../pages'\n")
    put('pages.ts', 'export const page = 1\n')
    const found = await find('pages.ts', 'page')
    expect(found).toHaveLength(MAX_LOOSE_FILES)
    expect(found[0]).toBe('z/uses.ts')
  })

  it('finds nothing, and says no error, in a folder that is gone', async () => {
    rmSync(root, { recursive: true, force: true })
    expect(await find('a.ts', 'page')).toEqual([])
  })
})
