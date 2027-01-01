/** SCN-7: the fingerprints of code: the same for a copy with other names and other formatting, and none for what says little. */
import { describe, expect, it } from 'bun:test'
import { languageOf, GRAM, isGenerated, MAX_FILE_CHARS, printsOf, tokensOf, WINDOW } from '../fingerprints.ts'

const FUNCTION = `/** Calls \`fn\` at most once in \`wait\` milliseconds. */
export function throttle(fn, wait, opts) {
  let last = 0, timer = null
  const trailing = !(opts && opts.trailing === false)
  function later(self, args) {
    last = Date.now()
    timer = null
    fn.apply(self, args)
  }
  return function throttled(...args) {
    const now = Date.now()
    const left = wait - (now - last)
    if (left <= 0 || left > wait) {
      if (timer) { clearTimeout(timer); timer = null }
      last = now
      return fn.apply(this, args)
    }
    if (!timer && trailing) timer = setTimeout(() => later(this, args), left)
  }
}
`
const prints = (path: string, text: string, all?: true) => [...printsOf(tokensOf(text, languageOf(path)!), all ? { all } : {}).hash]
const shared = (a: readonly number[], b: readonly number[]) => { const of = new Set(b); return a.filter((n) => of.has(n)).length / a.length }

describe('a copy has the same fingerprints', () => {
  const own = prints('a.js', FUNCTION)

  it('there are some, each a whole number that JSON keeps', () => {
    expect(own.length).toBeGreaterThan(8)
    for (const n of own) expect(Number.isSafeInteger(n) && n >= 0).toBe(true)
    expect(JSON.parse(JSON.stringify(own))).toEqual(own)
  })

  it('with other names', () => {
    const names: Record<string, string> = { throttle: 'limit', fn: 'callback', wait: 'ms', opts: 'settings', last: 'previous', timer: 'handle', later: 'atTheEnd', args: 'parameters', left: 'rest', now: 'here', self: 'owner', trailing: 'atEnd', throttled: 'limited' }
    const copy = FUNCTION.replace(/[A-Za-z]+/g, (word) => names[word] ?? word)
    expect(copy).toContain('function limit(callback, ms, settings)')
    expect(prints('b.ts', copy)).toEqual(own)
  })

  it('with other formatting, without comments, semicolons and with commas at the end', () => {
    const copy = FUNCTION.replace(/\/\*\*[\s\S]*?\*\/\n/, '// ours\n').replace(/^( +)/gm, (s) => '\t'.repeat(s.length / 2)).replace(/ = null$/gm, ' = null;').replace('later(this, args)', 'later(this,\n  args,\n)').replaceAll(' {\n', '\n{\n').replaceAll('let ', 'var ')
    expect(prints('c.js', copy)).toEqual(own)
  })

  it('wherever it was pasted into, and with what stands around it', () => {
    const around = `import { a } from './a'\n${'export const one = a(1)\n'.repeat(3)}\n${FUNCTION}\nexport function other(x) { return x ? a(x) : undefined }\n`
    // of a passage of GRAM + WINDOW - 1 tokens one number at least is the same: the ends of the copy may differ
    expect(shared(own, prints('d.js', around, true))).toBe(1)
    expect(shared(own, prints('d.js', around))).toBeGreaterThan(0.8)
  })

  it('and the lines where it stands', () => {
    const p = printsOf(tokensOf(`\n\n\n${FUNCTION}`, 'c'))
    expect(p.from[0]).toBeGreaterThanOrEqual(5)
    expect(Math.max(...p.to)).toBeLessThanOrEqual(24)
    expect(p.tokens).toBeGreaterThan(GRAM + WINDOW)
  })
})

describe('what does not make one', () => {
  it('other code of the same length has none in common', () => {
    const other = `export async function readAll(folder, wanted) {
  const found = new Map()
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) { for (const [k, v] of await readAll(join(folder, entry.name), wanted)) found.set(k, v); continue }
    if (!wanted.test(entry.name)) continue
    try {
      found.set(entry.name, JSON.parse(await readFile(join(folder, entry.name), 'utf8')))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return found
}`
    expect(shared(prints('e.js', other), prints('a.js', FUNCTION, true))).toBe(0)
  })

  it('a table of numbers, a list of texts, a short loop, an empty file', () => {
    expect(prints('t.js', `const t = [${Array.from({ length: 400 }, (_, i) => i).join(', ')}]`)).toEqual([])
    expect(prints('t.js', `const t = [\n${Array.from({ length: 200 }, (_, i) => `  'word ${i}',`).join('\n')}\n]`)).toEqual([])
    expect(prints('t.js', 'for (let i = 0; i < n; i++) s += i\n')).toEqual([])
    for (const text of ['', '\n\n', '// only a comment', '/* open']) expect(prints('t.js', text)).toEqual([])
  })

  it('texts, numbers and comments are in none: they do not change them', () => {
    const [a, b] = [`f("secret of the house", 12) // key ${'x'.repeat(20)}`, `f('something else', 99) /* other */`].map((line) => FUNCTION.replace('const now = Date.now()', `const now = Date.now(); ${line}`))
    expect(prints('a.js', a!)).toEqual(prints('a.js', b!))
  })
})

describe('the languages', () => {
  it('knows code by the end of its name', () => {
    expect(['a.ts', 'src/B.PY', 'x.rb', 'q.sql', 'c.vue', 'd.go'].map((p) => languageOf(p) !== null)).toEqual(Array(6).fill(true))
    expect(['README.md', 'a.json', 'yarn.lock', '.ts', 'Makefile', 'a.', ''].map(languageOf)).toEqual(Array(7).fill(null))
  })

  it('reads the comments and texts of each', () => {
    const of = (path: string, text: string) => tokensOf(text, languageOf(path)!).count
    expect(of('a.py', 'x = 1 # y = 2\n"""a\nb"""\n')).toBe(of('a.py', "x = 1\n'''other'''\n"))
    expect(of('a.sql', 'select a -- b, c\nfrom t')).toBe(of('a.sql', 'select a from t'))
    expect(of('a.sh', 'echo "a # b" # c')).toBe(of('a.sh', "echo 'x'"))
    expect(of('a.ts', 'const s = `a ${b(`c`)} d`; // e')).toBeGreaterThan(3)
  })

  it('ends with any text, however it breaks off', () => {
    for (const text of ['"', "'", '`${', '`${`${', '/*', '"""', '\\', '\u0000\u0001', '\ud800', '/'.repeat(50), '}'.repeat(200), '#'.repeat(9)]) for (const path of ['a.ts', 'a.py', 'a.rb', 'a.sql', 'a.vue']) expect(() => prints(path, text.repeat(3))).not.toThrow()
  })
})

describe('generated code', () => {
  it('is known by its name or by what its head says', () => {
    for (const path of ['a.min.js', 'src/api.generated.ts', 'x_pb2.py', 'dist/a.js', 'src/__generated__/b.ts', 'x.g.dart']) expect([path, isGenerated(path, 'code')]).toEqual([path, true])
    for (const head of ['// Code generated by protoc. DO NOT EDIT.', '/* @generated */', '# This file was automatically generated']) expect(isGenerated('a.ts', `${head}\ncode`)).toBe(true)
    expect(isGenerated('a.js', `${'x'.repeat(9_000)}\n`)).toBe(true)
    expect(isGenerated('src/distance.ts', FUNCTION)).toBe(false)
  })
})

it('20,000 lines take less than a few seconds, and a file is compared up to its limit', () => {
  const text = Array.from({ length: 1_000 }, (_, i) => FUNCTION.replaceAll('throttle', `throttle${i}`)).join('\n')
  expect(text.split('\n').length).toBeGreaterThan(20_000)
  expect(text.length).toBeLessThan(MAX_FILE_CHARS)
  const began = performance.now()
  expect(prints('big.js', text).length).toBeGreaterThan(5_000)
  expect(performance.now() - began).toBeLessThan(8_000)
})
