/**
 * `useFlagOffByDefault`, `useAnyFlagOffByDefault` and `useFlagInAny` answer `'wait'`, `'on'` or `'off'`, and each of the three counts as a yes where a condition asks.
 * Settings > AI did so with "Chats can be looked back at" and showed it to everybody while the part was off (LST #2305). Nothing else says it: a text with
 * something in it is a fine condition for TypeScript and for the page.
 */
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { join } from 'node:path'
import ts from 'typescript'

const SRC = join(import.meta.dir, '../..')
const HOOKS: ReadonlySet<string> = new Set(['useFlagOffByDefault', 'useAnyFlagOffByDefault', 'useFlagInAny'])

/** Whether `node` itself stands where a yes or a no is asked for. */
function isCondition(node: ts.Node): boolean {
  const at = node.parent
  if (ts.isParenthesizedExpression(at)) return isCondition(at)
  if (ts.isPrefixUnaryExpression(at)) return at.operator === ts.SyntaxKind.ExclamationToken
  if (ts.isIfStatement(at)) return at.expression === node
  if (ts.isConditionalExpression(at)) return at.condition === node
  if (!ts.isBinaryExpression(at)) return false
  return [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(at.operatorToken.kind) && (at.left === node || isCondition(at))
}

/** The lines of a file that take one of the three answers for a yes: the call itself, or the name that it was given. */
function wrongIn(file: string, text: string): string[] {
  if (![...HOOKS].some((hook) => text.includes(`${hook}(`))) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const wrong = new Set<string>()
  const say = (node: ts.Node) => wrong.add(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`)
  const walk = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && HOOKS.has(node.expression.text)) {
      if (isCondition(node)) say(node)
      const given = ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name : null
      if (given) {
        let inside: ts.Node = node
        while (inside.parent && !ts.isFunctionLike(inside)) inside = inside.parent
        const look = (one: ts.Node): void => {
          if (ts.isIdentifier(one) && one !== given && one.text === given.text && isCondition(one)) say(one)
          one.forEachChild(look)
        }
        look(inside)
      }
    }
    node.forEachChild(walk)
  }
  walk(source)
  return [...wrong]
}

describe('a switch that is off by default has three answers', () => {
  test('no page takes one of them for a yes', async () => {
    const wrong: string[] = []
    for await (const file of new Glob('**/*.{ts,tsx}').scan(SRC)) {
      if (!file.includes('__tests__')) wrong.push(...wrongIn(file, await Bun.file(join(SRC, file)).text()))
    }
    expect(wrong, 'compare the answer: … === \'on\'').toEqual([])
  })

  test('the look finds them: by name, in the condition itself, behind a "not" and beside another condition; a compared answer is right', () => {
    const wrong = (body: string) => wrongIn('page.tsx', `export function Page({ more }: { more: boolean }) {\n${body}\n}`).map((line) => Number(line.split(':')[1]))
    expect(wrong(`const has = useFlagOffByDefault('cloud.look_back', null)\nreturn <div>{has && <p>1</p>}</div>`)).toEqual([3])
    expect(wrong(`const has = useAnyFlagOffByDefault([], null)\nif (!has) return null\nreturn has ? <p /> : null`)).toEqual([3, 4])
    expect(wrong(`return useFlagInAny('cloud.look_back', []) && <p />`)).toEqual([2])
    expect(wrong(`const has = useFlagOffByDefault('cloud.look_back', null)\nreturn more && (has) && <p />`)).toEqual([3])
    expect(wrong(`const has = useFlagOffByDefault('cloud.look_back', null)\nreturn has === 'on' && more ? <p>{has}</p> : null`)).toEqual([])
    expect(wrong(`const has = useFlagOffByDefault('cloud.look_back', null) === 'on'\nreturn has && <p />`)).toEqual([])
  })
})
