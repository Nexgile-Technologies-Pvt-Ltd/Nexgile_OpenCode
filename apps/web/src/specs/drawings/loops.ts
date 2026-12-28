/**
 * A loop without an end in the page of a clickable design (KNW-5). In a browser that gives the frame a process of its own, our page goes on
 * and closes the drawing (`DrawingStage`). A phone, and Safari, may run both in one: there the loop would stop our page as well, so nobody
 * could close anything. So each loop in the page's scripts first calls a function of our bridge, which ends it when it takes too long.
 *
 * That is for mistakes. Script that the page writes itself, as text, is not looked through: it is up to the browser then.
 */
import { parse } from 'acorn'
import { LOOP_CALL } from './bridge'

const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement'])
const SCRIPT_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript'])

interface Part {
  type: string
  start: number
  end: number
  [name: string]: unknown
}
const isPart = (value: unknown): value is Part => typeof value === 'object' && value !== null && typeof (value as Part).type === 'string'

/** The script with our call at the start of each loop's body. What cannot be read stays as it is: the browser says what is wrong with it. */
export function withLoopCalls(code: string, isModule = false): string {
  if (!/\b(?:for|while|do)\b/.test(code)) return code
  let program: Part
  try {
    program = parse(code, { ecmaVersion: 'latest', sourceType: isModule ? 'module' : 'script' }) as unknown as Part
  } catch {
    return code
  }
  const added: Array<{ at: number; text: string }> = []
  const open: Part[] = [program]
  while (open.length > 0) {
    const part = open.pop()!
    if (LOOPS.has(part.type)) {
      const body = part.body as Part
      if (body.type === 'BlockStatement') added.push({ at: body.start + 1, text: `${LOOP_CALL}();` })
      else added.push({ at: body.start, text: `{${LOOP_CALL}();` }, { at: body.end, text: '}' })
    }
    for (const value of Object.values(part)) {
      if (Array.isArray(value)) open.push(...value.filter(isPart))
      else if (isPart(value)) open.push(value)
    }
  }
  added.sort((a, b) => a.at - b.at)
  let from = 0
  const text: string[] = []
  for (const one of added) {
    text.push(code.slice(from, one.at), one.text)
    from = one.at
  }
  return text.join('') + code.slice(from)
}

/** Where the tag that begins at `from` ends: after its `>`, which may also stand in a value. */
function endOfTag(html: string, from: number): number {
  let quote = ''
  for (let at = from; at < html.length; at++) {
    const char = html[at]!
    if (quote !== '') {
      if (char === quote) quote = ''
    } else if (char === '>') return at + 1
    else if (char === '"' || char === "'") quote = char
  }
  return -1
}

/** The page, with our call in the loops of its scripts. Nothing else of it changes. It goes through the page once, whatever is in it. */
export function pageWithLoopCalls(html: string): string {
  const begin = /<script(?=[\s/>])/gi
  const end = /<\/script(?=[\s/>])/gi
  const text: string[] = []
  let done = 0
  for (let tag = begin.exec(html); tag; tag = begin.exec(html)) {
    const start = endOfTag(html, begin.lastIndex)
    if (start < 0) break
    end.lastIndex = start
    const close = end.exec(html)
    if (!close) break
    const type = /\stype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(html.slice(tag.index, start))
    const name = (type?.[1] ?? type?.[2] ?? type?.[3] ?? '').trim().toLowerCase()
    if (name === 'module' || SCRIPT_TYPES.has(name)) {
      text.push(html.slice(done, start), withLoopCalls(html.slice(start, close.index), name === 'module'))
      done = close.index
    }
    begin.lastIndex = end.lastIndex
  }
  return text.join('') + html.slice(done)
}
