/**
 * Whoever presses a button and goes on to another page before the answer comes stays on that page. So what leads on after an answer goes through `wayFromHere`, taken at the
 * press, or `useWayFromHere` in a page, and not through `navigateShell`. This reads the whole app for a `navigateShell` that runs later than its press.
 */
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '../..')

/** Where it is right that `navigateShell` runs later, how often, and why. What asks whether the person is still there in the statement of the move itself needs no line here: see `GUARDS`. */
const RIGHT: Record<string, readonly [count: number, why: string]> = {
  'settings/components/LeaveOrgDialog.tsx': [1, 'no page of an organisation is there for somebody who left it'],
  'settings/pages/GeneralPage.tsx': [2, 'no page of a deleted organisation is there; with a new address of the organisation, each page has a new one'],
  // pages before the product, with nothing beside them to go on to
  'guest/GuestInvitePage.tsx': [4, 'an invitation'],
  'pages/EmailSignIn.tsx': [1, 'nobody is signed in yet'],
  'pages/InvitePage.tsx': [3, 'an invitation'],
  'pages/WelcomePage.tsx': [1, 'the first page of somebody without an organisation'],
  'pages/first-run/CompanyCard.tsx': [1, 'the first page of somebody without an organisation'],
  'pages/first-run/FirstRunPage.tsx': [2, 'the first page of somebody without an organisation'],
  'pages/WayBackPage.tsx': [1, 'the way back from the sign-in of a company'],
  'privacy/RestoreOrgPage.tsx': [1, 'an organisation that is deleted has no other page'],
  'oauth/ConsentPage.tsx': [2, 'a program asks for access'],
  'oauth/DevicePage.tsx': [1, 'a program asks for access'],
  'setup-step/FinishStep.tsx': [1, 'somebody from outside who does one step sees nothing else'],
  'setup-step/SetupStepPage.tsx': [2, 'somebody from outside who does one step sees nothing else'],
  // they ask before, in a statement of its own
  'cloud/agents/CoworkPage.tsx': [1, 'the page that looks for the workspace stops when it is left'],
  'cloud/agents/direct-home.ts': [1, 'compares the address of the press'],
  'cloud/published/OnePublished.tsx': [1, 'the page stops reading when it is left'],
  'shell/ProductNav.tsx': [1, 'compares the address of the press'],
  'specs/components/CopyProjectDialog.tsx': [1, 'a dialog that was closed keeps nothing'],
  'specs/items/RunInCloudDialog.tsx': [1, 'a dialog that was closed keeps nothing'],
  'specs/plan/BuildCard.tsx': [1, 'says instead that nothing was started'],
  'specs/start/SpecStartPage.tsx': [2, 'keeps the words instead'],
  'studio/as-file/TakeInDialog.tsx': [1, 'a dialog that was closed stays closed'],
  'studio/start/StudioStartPage.tsx': [1, 'keeps the words instead'],
}

/** Asked right before the move: whether the person is still where they pressed. */
const GUARDS = /\b(isThere|isStillThere|isActive)\(\)|\b(here|live|wanted|open|alive)\.current\b|\blive\b/

/** What a dialog or a part of a page tells its page when something is done: it knows it from an answer, so the page leads on with `useWayFromHere`. */
const TOLD = /\bon(Added|Answered|Brought|Changed|Copied|Created|Decided|Deleted|Done|Ended|Finished|Forgotten|Gone|Imported|Joined|Left|Made|Merged|Moved|Published|Refused|Removed|Renamed|Restored|Saved|Sent|Split|Started|Stored|Taken|Uploaded|Went)\s*:\s*(async\s*)?(\([^()]*\)|[\w$]+)?\s*$/

interface Frame { kind: 'function' | 'block' | 'template'; isAsync: boolean; isLate: boolean }

/** The functions of a file that call `navigateShell` themselves, such as `const open = (id) => navigateShell(…)`: who calls one of them late leads on late. */
function movers(js: string): string[] {
  const found: string[] = []
  for (const head of js.matchAll(/(?:const ([a-z][\w$]*) = (?:useCallback\()?(?:async )?(?:\([^)]*\)|[\w$]+) =>|function ([a-z][\w$]*)\([^)]*\)) ?/g)) {
    const from = head.index + head[0].length
    let end = from
    if (js[from] === '{') {
      let depth = 0
      do depth += js[end] === '{' ? 1 : js[end] === '}' ? -1 : 0
      while (depth > 0 && ++end < js.length)
    } else end = js.indexOf('\n', from)
    const body = js.slice(from, end)
    if (body.includes('navigateShell(') && !GUARDS.test(body)) found.push(head[1] ?? head[2]!)
  }
  return found
}

/** The calls of `navigateShell` that run after an `await` of their function, in a `.then(…)` or in what a page is told by a part of it, each with its own statement up to the call. */
function lateMoves(code: string): string[] {
  const js = new Bun.Transpiler({ loader: 'tsx', target: 'browser' }).transformSync(code)
  const moves = new Set(['navigateShell', ...movers(js)])
  const frames: Frame[] = [{ kind: 'function', isAsync: false, isLate: false }]
  const found: string[] = []
  const inside = () => frames.findLast(({ kind }) => kind === 'function')!
  /** Where the bracket that closes at `end` was opened. */
  const openOf = (end: number): number => {
    let depth = 0
    for (let at = end; at >= 0; at--) {
      if (js[at] === ')') depth++
      else if (js[at] === '(' && --depth === 0) return at
    }
    return 0
  }
  const frameAt = (at: number): Frame => {
    let end = at - 1
    while (/\s/.test(js[end] ?? '')) end--
    const isArrow = js.slice(end - 1, end + 1) === '=>'
    if (isArrow) { end -= 2; while (/\s/.test(js[end] ?? '')) end-- }
    const isTold = isArrow && TOLD.test(js.slice(Math.max(0, end - 200), end + 1))
    if (js[end] !== ')') return isArrow ? { kind: 'function', isAsync: /\basync\s+[\w$]+$/.test(js.slice(Math.max(0, end - 60), end + 1)), isLate: isTold } : { kind: 'block', isAsync: false, isLate: false }
    const before = js.slice(Math.max(0, openOf(end) - 120), openOf(end)).trimEnd()
    if (!isArrow && /\b(if|for|while|switch|catch|with)$/.test(before)) return { kind: 'block', isAsync: false, isLate: false }
    return { kind: 'function', isAsync: isArrow ? /\basync$/.test(before) : /\basync\s+(function\s*)?[\w$]*$/.test(before), isLate: isTold || /\.(then|finally)\($/.test(before) }
  }
  let at = 0
  while (at < js.length) {
    const char = js[at]!
    if (char === '"' || char === "'") {
      for (at++; js[at] !== char; at++) if (js[at] === '\\') at++
    } else if (char === '`' || (char === '}' && frames.at(-1)!.kind === 'template')) {
      if (char === '}') frames.pop()
      for (at++; js[at] !== '`' && js.slice(at, at + 2) !== '${'; at++) if (js[at] === '\\') at++
      if (js[at] === '$') { frames.push({ kind: 'template', isAsync: false, isLate: false }); at++ }
    } else if (char === '/' && js[at + 1] === '*') {
      at = js.indexOf('*/', at) + 1
    } else if (char === '/' && /(^|[=(,:!&|?{};[>]|\breturn)\s*$/.test(js.slice(Math.max(0, at - 12), at))) {
      let isSet = false
      for (at++; isSet || js[at] !== '/'; at++) {
        if (js[at] === '\\') at++
        else if (js[at] === '[') isSet = true
        else if (js[at] === ']') isSet = false
      }
    } else if (char === '{') frames.push(frameAt(at))
    else if (char === '}') frames.pop()
    else if (/[\w$]/.test(char)) {
      const word = /^[\w$]+/.exec(js.slice(at, at + 200))![0]
      if (word === 'await') inside().isLate ||= inside().isAsync
      if (moves.has(word) && js[at - 1] !== '.' && js[at + word.length] === '(') {
        const own = js.slice(Math.max(...[';', '{', '}'].map((end) => js.lastIndexOf(end, at))) + 1, at)
        // `() => navigateShell(…)` is a function too
        if (/=>\s*$/.test(own) ? /\.then\((\(?[^()]*\)?) =>\s*$/.test(own) || TOLD.test(js.slice(Math.max(0, at - 300), at).replace(/=>\s*$/, '')) : inside().isLate) found.push(own.trim())
      }
      at += word.length - 1
    }
    at++
  }
  return found
}

describe('what leads on after an answer', () => {
  test('is found wherever it stands', () => {
    expect(lateMoves("async function a() { navigateShell('/o'); await b(); navigateShell('/p') }")).toHaveLength(1)
    expect(lateMoves("const a = async () => { try { await b() } catch { return } if (c) { navigateShell('/p') } }")).toHaveLength(1)
    expect(lateMoves("const a = <B onDone={async (x) => { await c(`${x}}`); navigateShell('/p') }} />")).toHaveLength(1)
    expect(lateMoves("b().then(() => { navigateShell('/p') }); b().then(() => navigateShell('/p'))")).toHaveLength(2)
    expect(lateMoves("const a = <B onDeleted={() => navigateShell('/p')} />; const c = <B onMade={(x) => { d(); if (x) { navigateShell('/p') } }} />; useB({ onSaved: ({ x }) => navigateShell('/p') })")).toHaveLength(3)
    expect(lateMoves("const open = (id) => navigateShell(id); function show(id) { c(); navigateShell(id) } const a = <B onMade={(x) => { open(x) }} />; async function d() { await b(); show('/p'); e.open() } open('/p')")).toHaveLength(2)
    expect(lateMoves("const a = <B onDeleted={() => leadOn('/p')} onPick={(x) => navigateShell('/p')} onClose={() => { navigateShell('/p') }} />")).toHaveLength(0)
    expect(lateMoves("async function a() { await b(); c = () => navigateShell('/p'); return () => { navigateShell('/p') } }")).toHaveLength(0)
    expect(lateMoves("async function a() { const go = wayFromHere(); await b(); go('/p') }")).toHaveLength(0)
  })

  test('does not take the person away from another page', async () => {
    const found: string[] = []
    for await (const file of new Glob('**/*.{ts,tsx}').scan(SRC)) {
      const name = file.replaceAll('\\', '/')
      if (name.includes('__tests__')) continue
      const code = await Bun.file(join(SRC, file)).text()
      if (!code.includes('navigateShell(')) continue
      const late = lateMoves(code).filter((own) => !GUARDS.test(own))
      if (late.length > 0) found.push(`${name}: ${late.length}`)
    }
    expect(found.sort()).toEqual(Object.entries(RIGHT).map(([name, [count]]) => `${name}: ${count}`).sort())
  })
})
