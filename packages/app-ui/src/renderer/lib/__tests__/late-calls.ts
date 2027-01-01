import { join, relative } from 'node:path'
import { Glob } from 'bun'
import ts from 'typescript'

const RENDERER = join(import.meta.dir, '../..')

const isFunction = (node: ts.Node) => ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)

function waitsIn(fn: ts.Node, end: number): boolean {
  let waits = false
  const look = (node: ts.Node) => {
    if (waits || (node !== fn && isFunction(node))) return
    if (ts.isAwaitExpression(node) && node.getEnd() <= end) waits = true
    else ts.forEachChild(node, look)
  }
  look(fn)
  return waits
}

/** The calls that `isMeant` picks and that run after an `await` of their function, or as the answer in a `then`. */
export function lateCalls(file: string, text: string, isMeant: (call: ts.CallExpression) => boolean): string[] {
  const found: string[] = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const visit = (node: ts.Node) => {
    ts.forEachChild(node, visit)
    if (!ts.isCallExpression(node) || !isMeant(node)) return
    let fn: ts.Node = node.parent
    while (fn.parent && !isFunction(fn)) fn = fn.parent
    const isAnswer = ts.isCallExpression(fn.parent ?? fn) && ts.isPropertyAccessExpression((fn.parent as ts.CallExpression).expression) && (fn.parent as ts.CallExpression).expression.getText().endsWith('.then')
    if (isAnswer || (fn.parent && waitsIn(fn, node.getStart()))) found.push(`${file}: ${node.getText()}`)
  }
  visit(source)
  return found
}

/** The same in the whole app. `words`: what a file must hold to be read at all. */
export async function lateCallsOfTheApp(words: RegExp, isMeant: (call: ts.CallExpression) => boolean): Promise<string[]> {
  const found: string[] = []
  for await (const path of new Glob('**/*.{ts,tsx}').scan({ cwd: RENDERER, absolute: true })) {
    if (path.includes('__tests__')) continue
    const text = await Bun.file(path).text()
    if (words.test(text)) found.push(...lateCalls(relative(RENDERER, path).replaceAll('\\', '/'), text, isMeant))
  }
  return found
}
