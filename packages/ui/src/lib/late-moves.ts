/**
 * For the tests of the web app and of the Console: finds in a file what leads a person to another page later than their press, when an answer came. Whoever has gone on to
 * another page by then must stay there, so such a move has to ask first whether they are still where they pressed.
 */

/** What a dialog or a part of a page tells its page when something is done: it knows it from an answer, so the page leads on with `useWayFromHere` or `useWayOn`. */
const TOLD = /\bon(Added|Answered|Begun|Brought|Called|Changed|Copied|Corrected|Created|Decided|Deleted|Done|Ended|Finished|Forgotten|Found|Given|Gone|Imported|Joined|Kept|Left|Made|Marked|Merged|Moved|Noted|Published|Refused|Removed|Renamed|Restored|Saved|Sent|Split|Started|Stopped|Stored|Taken|Tried|Undone|Uploaded|Went|Withdrawn)\s*:\s*(async\s*)?(\([^()]*\)|[\w$]+)?\s*$/

interface Frame { kind: 'function' | 'block' | 'template'; isAsync: boolean; isLate: boolean }

/** The functions of a file that move by themselves, such as `const open = (id) => navigateShell(…)`: who calls one of them late leads on late. */
function movers(js: string, move: string, guards: RegExp): string[] {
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
    if (body.includes(`${move}(`) && !guards.test(body)) found.push(head[1] ?? head[2]!)
  }
  return found
}

/**
 * The moves that run after an `await` of their function, in a `.then(…)` or in what a page is told by a part of it, each with its own statement up to the call. `js`: the code
 * without types. `move`: what goes to another page, `navigateShell` or `address.go`. `guards`: what asks before whether the person is still there.
 */
export function lateMoves(js: string, move: string, guards: RegExp): string[] {
  const [first, ...rest] = move.split('.')
  /** What stands behind the word, up to the bracket. */
  const tail = [...rest.map((part) => `.${part}`), '('].join('')
  const moves = new Map([...movers(js, move, guards).map((name) => [name, '('] as const), [first!, tail] as const])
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
      const behind = moves.get(word)
      if (behind !== undefined && js[at - 1] !== '.' && js.startsWith(behind, at + word.length)) {
        const own = js.slice(Math.max(...[';', '{', '}'].map((end) => js.lastIndexOf(end, at))) + 1, at)
        // `() => navigateShell(…)` is a function too
        if (/=>\s*$/.test(own) ? /\.then\((\(?[^()]*\)?) =>\s*$/.test(own) || TOLD.test(js.slice(Math.max(0, at - 300), at).replace(/=>\s*$/, '')) : inside().isLate) if (!guards.test(own)) found.push(own.trim())
      }
      at += word.length - 1
    }
    at++
  }
  return found
}
