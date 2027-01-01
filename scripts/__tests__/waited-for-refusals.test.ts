import { expect, test } from 'bun:test'
import { join } from 'node:path'
import ts from 'typescript'

/**
 * Every `expect(…).rejects` and `expect(…).resolves` of every test is waited for.
 * Up to version 1.4 Bun stood still at such a line until the answer was there, with or without "await". From 1.5 on
 * it goes on at once: what the test looks at next, and what it clears away, then meets work that is not done yet.
 */

const ROOT = join(import.meta.dir, '../..')

/** The lines of this text at which an answer is looked at and nobody waits for it. */
function forgotten(file: string, text: string): number[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lines: number[] = []
  const look = (node: ts.Node): void => {
    if (ts.isExpressionStatement(node) || ts.isVoidExpression(node)) {
      let at: ts.Node = node.expression
      let later = false
      while (ts.isCallExpression(at) || ts.isPropertyAccessExpression(at) || ts.isParenthesizedExpression(at)) {
        if (ts.isPropertyAccessExpression(at) && (at.name.text === 'rejects' || at.name.text === 'resolves')) later = true
        at = at.expression
      }
      if (later && ts.isIdentifier(at) && at.text === 'expect') lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
    }
    ts.forEachChild(node, look)
  }
  look(source)
  return lines
}

test('finds a line that nobody waits for, and only that', () => {
  const text = [
    "test('one', async () => {",
    "  await expect(ask()).rejects.toThrow('no')",
    "  expect(ask()).rejects.toThrow('no')",
    '  void expect(ask()).resolves.not.toBe(1)',
    '  const both = Promise.all([expect(ask()).rejects.toThrow(), expect(1).toBe(1)])',
    "  for (const one of [1, 2]) expect(ask(one), 'why').resolves.toEqual({ rejects: 1 })",
    '  expect(answer.rejects).toBe(1)',
    '  return expect(ask()).rejects.toThrow()',
    '})',
  ].join('\n')
  expect(forgotten('one.test.ts', text)).toEqual([3, 4, 6])
})

test('every test of the repository waits for it', async () => {
  const listed = Bun.spawnSync(['git', 'ls-files', '--', '*.ts', '*.tsx'], { cwd: ROOT }).stdout.toString().trim().split('\n')
  expect(listed.length).toBeGreaterThan(5_000)
  const places: string[] = []
  let looked = 0
  for (const file of listed) {
    const text = await Bun.file(join(ROOT, file)).text().catch(() => '')
    if (!/\.(?:rejects|resolves)\b/.test(text)) continue
    looked++
    // most files wait everywhere, and that is seen without reading them as a program
    if (text.split('\n').every((line) => (line.match(/\.(?:rejects|resolves)\b/g)?.length ?? 0) <= (line.match(/\bawait expect\(/g)?.length ?? 0))) continue
    places.push(...forgotten(file, text).map((line) => `${file}:${line}: write "await" before this expect`))
  }
  expect(looked).toBeGreaterThan(300)
  expect(places).toEqual([])
}, 60_000)
