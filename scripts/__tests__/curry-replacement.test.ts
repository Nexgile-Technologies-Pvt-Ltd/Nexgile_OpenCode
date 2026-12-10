/**
 * DSK-14 (#441): the npm package `curry` has no licence, so the owner had it replaced by the repository's own MIT
 * implementation (packages/curry), installed in its place through the root package.json's `overrides`. These cases
 * check its API against what curry 1.2.0 does and what its dependents call, that every dependent loads this package,
 * and that bash-parser (the shell command checks of @nexgile/shared) still parses through it.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const REPO = resolve(import.meta.dir, '../..')
const PACKAGE = join(REPO, 'packages', 'curry')
const requireHere = createRequire(import.meta.url)
const curry = requireHere(join(PACKAGE, 'src', 'index.js')) as {
  <F extends (...args: never[]) => unknown>(fn: F): (...args: unknown[]) => unknown
  to(arity: number, fn: (...args: never[]) => unknown): (...args: unknown[]) => unknown
  adaptTo(arity: number, fn: (...args: never[]) => unknown): (...args: unknown[]) => unknown
  adapt(fn: (...args: never[]) => unknown): (...args: unknown[]) => unknown
}

describe('curry', () => {
  const add3 = (a: number, b: number, c: number) => a + 10 * b + 100 * c

  test('takes fn.length arguments over any number of calls, then calls fn with exactly that many', () => {
    const f = curry(add3) as (...args: number[]) => unknown
    expect(f(1, 2, 3)).toBe(321)
    expect((f(1) as (...a: number[]) => unknown)(2, 3)).toBe(321)
    expect(((f(1, 2) as (...a: number[]) => (...b: number[]) => unknown)() as (...a: number[]) => unknown)(3)).toBe(321)
    expect((((f(1) as (b: number) => unknown)(2)) as (c: number) => unknown)(3)).toBe(321)
    // Extra arguments are dropped, as curry 1.2.0 drops them
    const seen: unknown[][] = []
    const g = curry(function (a: unknown, b: unknown) { seen.push([...arguments]); return [a, b] }) as (...args: unknown[]) => unknown
    expect(g('a', 'b', 'c')).toEqual(['a', 'b'])
    expect(seen).toEqual([['a', 'b']])
  })

  test('every function it returns reports how many arguments it still needs, and partial applications are independent', () => {
    const f = curry(add3) as ((...args: number[]) => unknown) & { length: number }
    expect(f.length).toBe(3)
    const one = f(1) as ((...args: number[]) => unknown) & { length: number }
    expect(one.length).toBe(2)
    expect((one(2) as { length: number }).length).toBe(1)
    expect(one(5, 5)).toBe(551)
    expect(one(2, 3)).toBe(321)
    expect((f() as { length: number }).length).toBe(3)
  })

  test('a function of no arguments is called at once, with this null', () => {
    let self: unknown = 'unset'
    const f = curry(function (this: unknown) { 'use strict'; self = this; return 'called' })
    expect(f()).toBe('called')
    expect(self).toBeNull()
  })

  test('curry.to curries to a given arity (itself curried), as bash-parser\'s filter uses it', () => {
    const rest = (...args: number[]) => args.reduce((sum, n) => sum + n, 0)
    const two = curry.to(2, rest) as (...args: number[]) => unknown
    expect(((two(1) as (b: number) => unknown))(2)).toBe(3)
    expect(two(1, 2, 3)).toBe(3)
    expect(((curry.to(3) as (fn: typeof rest) => (...args: number[]) => unknown)(rest)(1, 2, 3))).toBe(6)
  })

  test('curry.adapt and curry.adaptTo take the context first: the first argument becomes the last one of fn', () => {
    const replaceIn = (from: string, to: string, text: string) => text.split(from).join(to)
    const inText = curry.adapt(replaceIn) as (text: string) => (from: string) => (to: string) => string
    expect(inText('banana')('a')('o')).toBe('bonono')
    const all = curry.adaptTo(3, (...args: never[]) => args) as (...args: unknown[]) => unknown
    expect(all(1, 2, 3)).toEqual([2, 3, 1])
    expect((all(1) as (...args: unknown[]) => unknown)(2, 3)).toEqual([2, 3, 1])
    // An array context is spread, as Array.prototype.concat spreads it in curry 1.2.0
    expect(all([1, 'x'], 2, 3)).toEqual([2, 3, 1, 'x'])
  })
})

describe('the override', () => {
  test('the root package.json installs this package as curry, and the lockfile has no npm curry', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { overrides: Record<string, string> }
    expect(pkg.overrides.curry).toBe('workspace:*')
    const own = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as Record<string, unknown>
    expect([own.name, own.license, own.main]).toEqual(['curry', 'MIT', './src/index.js'])
    expect(readFileSync(join(PACKAGE, 'LICENSE'), 'utf8')).toStartWith('MIT License\n\nCopyright (c) 2026 Nexgile Technologies Pvt Ltd.')
    const lock = readFileSync(join(REPO, 'bun.lock'), 'utf8')
    expect(lock).toContain('"curry": ["curry@workspace:packages/curry"]')
    expect(lock).not.toMatch(/"curry@1\.2\.0"/)
  })

  test('every package that depends on curry loads this one', () => {
    for (const dependent of ['bash-parser', 'map-iterable', 'iterable-transform-replace', 'transform-spread-iterable']) {
      const from = createRequire(requireHere.resolve(`${dependent}/package.json`))
      expect({ dependent, curry: realpathSync(from.resolve('curry')) }).toEqual({ dependent, curry: join(PACKAGE, 'src', 'index.js') })
    }
  })

  test('the licence policy has no exception for curry any more', () => {
    const policy = JSON.parse(readFileSync(join(REPO, 'scripts/licenses/policy.json'), 'utf8')) as { exceptions: Array<{ package: string }> }
    expect(policy.exceptions.map((e) => e.package)).not.toContain('curry')
  })

  test('bash-parser parses through it: pipes, lists, expansions and redirects (map-iterable, filter, replace)', () => {
    const parse = requireHere('bash-parser') as (source: string, options?: Record<string, unknown>) => { type: string; commands: Array<Record<string, unknown>> }
    const ast = parse('FOO=1 echo "$HOME" | grep -v x && ls ${DIR:-.} > out.txt; cat out.txt')
    expect(ast.type).toBe('Script')
    expect(ast.commands.map((c) => c.type)).toEqual(['LogicalExpression', 'Command'])
    const logical = ast.commands[0] as { op: string; left: { type: string; commands: Array<{ name: { text: string } }> }; right: { name: { text: string }; suffix: Array<{ type: string; text?: string; op?: { text: string } }> } }
    expect(logical.op).toBe('and')
    expect(logical.left.type).toBe('Pipeline')
    expect(logical.left.commands.map((c) => c.name.text)).toEqual(['echo', 'grep'])
    expect(logical.right.name.text).toBe('ls')
    expect(logical.right.suffix.map((s) => s.type)).toEqual(['Word', 'Redirect'])
    expect(() => parse('echo "unterminated')).toThrow()
  })
})
