import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import ts from 'typescript'
import type { Route } from '../../../shared/routes'
import { NAVIGATE_EVENT, navigateFromHere, sayRoute, stillHere } from '../navigate'
import { lateCalls, lateCallsOfTheApp } from './late-calls'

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

const isNavigation = (call: ts.CallExpression) => ts.isIdentifier(call.expression) && call.expression.text === 'navigate' &&
  !(ts.isIfStatement(call.parent.parent) && call.parent.parent.expression.getText() === 'isHere()')

describe('the whole app', () => {
  it('finds a navigate() that waits for an answer', () => {
    expect(lateCalls('a.ts', 'const a = async () => { await drop(); navigate(list) }', isNavigation)).toHaveLength(1)
    expect(lateCalls('a.ts', 'void drop().then(() => navigate(list))', isNavigation)).toHaveLength(1)
    expect(lateCalls('a.ts', 'const a = async () => { navigate(list); await drop() }; const b = () => navigate(list)', isNavigation)).toHaveLength(0)
    expect(lateCalls('a.ts', 'const a = async () => { await drop(); toast(done, { onClick: () => navigate(list) }) }', isNavigation)).toHaveLength(0)
  })

  it('takes nobody away with an answer that comes late: navigateFromHere() does', async () => {
    const found = await lateCallsOfTheApp(/\bnavigate\(/, isNavigation)
    expect(found.filter((one) => RIGHT[one] === undefined)).toEqual([])
    expect(found.toSorted()).toEqual(Object.keys(RIGHT).toSorted())
  })
})
