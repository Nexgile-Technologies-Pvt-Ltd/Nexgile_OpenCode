import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { join, relative } from 'node:path'
import { Glob } from 'bun'
import ts from 'typescript'
import type { Route } from '../../../shared/routes'
import { NAVIGATE_EVENT, navigateFromHere, sayRoute, stillHere } from '../navigate'

const RENDERER = join(import.meta.dir, '../..')

describe('an answer that leads on (#2490)', () => {
  const before = globalThis.window
  let route: string | null = 'hooks/project/lint'
  let went: string[] = []
  let stop = () => {}
  beforeEach(() => {
    const target = new EventTarget()
    target.addEventListener(NAVIGATE_EVENT, (event) => went.push((event as CustomEvent<{ route: string }>).detail.route))
    globalThis.window = target as unknown as Window & typeof globalThis
    route = 'hooks/project/lint'
    went = []
    stop = sayRoute(() => route)
  })
  afterEach(() => {
    stop()
    globalThis.window = before
  })

  it('takes the person on when they are still where they pressed', () => {
    const go = navigateFromHere()
    expect(go('hooks' as Route)).toBe(true)
    expect(went).toEqual(['hooks'])
  })

  it('leaves whoever has gone on to another page where they are', () => {
    const [go, isHere] = [navigateFromHere(), stillHere()]
    route = 'allSessions/session/2'
    expect([go('hooks' as Route), isHere(), went]).toEqual([false, false, []])
  })

  it('opens the chat that was pressed last, whichever answers first', () => {
    const [first, second] = [navigateFromHere(), navigateFromHere()]
    expect([first('allSessions/session/1' as Route), second('allSessions/session/2' as Route)]).toEqual([false, true])
    expect(went).toEqual(['allSessions/session/2'])
  })

  it('goes where nobody says the route, as before the app is drawn', () => {
    stop()
    expect(navigateFromHere()('allSessions' as Route)).toBe(true)
  })
})

/** `navigate()` after an `await` or in a `then`, where that is right, with the reason. */
const RIGHT: Record<string, string> = {
  'App.tsx: navigate(routes.view.allSessions(session.id))': 'the chat that a window was opened for, while the app starts',
  "components/browser/BrowserDock.tsx: navigate(routes.view.settings('browser'))": 'what is waited for belongs to the other entries of the menu',
}

function lateNavigations(file: string, text: string): string[] {
  const found: string[] = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const isFunction = (node: ts.Node) => ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)
  const waitsIn = (fn: ts.Node, end: number): boolean => {
    let waits = false
    const look = (node: ts.Node) => {
      if (waits || (node !== fn && isFunction(node))) return
      if (ts.isAwaitExpression(node) && node.getEnd() <= end) waits = true
      else ts.forEachChild(node, look)
    }
    look(fn)
    return waits
  }
  const visit = (node: ts.Node) => {
    ts.forEachChild(node, visit)
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'navigate') return
    if (ts.isIfStatement(node.parent.parent) && node.parent.parent.expression.getText() === 'isHere()') return
    let fn: ts.Node = node.parent
    while (fn.parent && !isFunction(fn)) fn = fn.parent
    const isAnswer = ts.isCallExpression(fn.parent ?? fn) && ts.isPropertyAccessExpression((fn.parent as ts.CallExpression).expression) && (fn.parent as ts.CallExpression).expression.getText().endsWith('.then')
    if (isAnswer || (fn.parent && waitsIn(fn, node.getStart()))) found.push(`${file}: ${node.getText()}`)
  }
  visit(source)
  return found
}

describe('the whole app', () => {
  it('finds a navigate() that waits for an answer', () => {
    expect(lateNavigations('a.ts', 'const a = async () => { await drop(); navigate(list) }')).toHaveLength(1)
    expect(lateNavigations('a.ts', 'void drop().then(() => navigate(list))')).toHaveLength(1)
    expect(lateNavigations('a.ts', 'const a = async () => { navigate(list); await drop() }; const b = () => navigate(list)')).toHaveLength(0)
    expect(lateNavigations('a.ts', 'const a = async () => { await drop(); toast(done, { onClick: () => navigate(list) }) }')).toHaveLength(0)
  })

  it('takes nobody away with an answer that comes late: navigateFromHere() does', async () => {
    const found: string[] = []
    for await (const path of new Glob('**/*.{ts,tsx}').scan({ cwd: RENDERER, absolute: true })) {
      if (path.includes('__tests__')) continue
      const text = await Bun.file(path).text()
      if (/\bnavigate\(/.test(text)) found.push(...lateNavigations(relative(RENDERER, path).replaceAll('\\', '/'), text))
    }
    expect(found.filter((one) => RIGHT[one] === undefined)).toEqual([])
    expect(found.toSorted()).toEqual(Object.keys(RIGHT).toSorted())
  })
})
