/**
 * The patterns of `matches`. They look like the regular expressions everybody knows, but run on a small machine of our own, for two
 * reasons: its time grows with the length of the text and never faster, whatever the pattern is, and it gives the same answer in every
 * browser and program.
 *
 * What a pattern may hold: characters, `.`, `[a-z]`, `[^a-z]`, `\d \D \w \W \s \S \t \n \r`, a backslash before a sign, `( )`, `(?: )`,
 * `|`, `* + ? {2} {2,} {2,5}`, and `^` and `$` for the start and the end of the text. No backward references, no look-around, no names.
 */

export const MAX_PATTERN_LENGTH = 500
/** `matches` refuses a longer text, because reading only its start could give a wrong answer. */
export const MAX_MATCHED_LENGTH = 10_000
const MAX_STATES = 600
const MAX_NESTING = 30
const MAX_CODE_POINT = 0x10ffff

export class PatternError extends Error {}

type Range = readonly [from: number, to: number]
type Node =
  | { kind: 'set'; ranges: readonly Range[] }
  | { kind: 'all'; of: Node[] }
  | { kind: 'one'; of: Node[] }
  | { kind: 'repeat'; of: Node; min: number; max: number }
  | { kind: 'start' }
  | { kind: 'end' }

const DIGIT: Range[] = [[0x30, 0x39]]
const WORD: Range[] = [[0x30, 0x39], [0x41, 0x5a], [0x5f, 0x5f], [0x61, 0x7a]]
const SPACE: Range[] = [
  [0x09, 0x0d], [0x20, 0x20], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a], [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f],
  [0x3000, 0x3000], [0xfeff, 0xfeff],
]
const LINE_END: Range[] = [[0x0a, 0x0a], [0x0d, 0x0d], [0x2028, 0x2029]]

function joined(ranges: readonly Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  const result: Array<[number, number]> = []
  for (const [from, to] of sorted) {
    const last = result.at(-1)
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to)
    else result.push([from, to])
  }
  return result
}

function allBut(ranges: readonly Range[]): Range[] {
  const result: Range[] = []
  let next = 0
  for (const [from, to] of joined(ranges)) {
    if (from > next) result.push([next, from - 1])
    next = to + 1
  }
  if (next <= MAX_CODE_POINT) result.push([next, MAX_CODE_POINT])
  return result
}

const CLASSES: ReadonlyMap<string, readonly Range[]> = new Map([
  ['d', DIGIT], ['D', allBut(DIGIT)], ['w', WORD], ['W', allBut(WORD)], ['s', SPACE], ['S', allBut(SPACE)],
])
const CONTROLS: ReadonlyMap<string, number> = new Map([['t', 0x09], ['n', 0x0a], ['r', 0x0d]])

class PatternParser {
  private readonly chars: string[]
  private at = 0

  constructor(pattern: string) {
    this.chars = Array.from(pattern)
  }

  parse(): Node {
    const node = this.oneOf(0)
    if (this.at < this.chars.length) throw new PatternError('A ")" has no "(" before it. Write "\\\\)" for the sign itself.')
    return node
  }

  private get char(): string | undefined {
    return this.chars[this.at]
  }

  private oneOf(depth: number): Node {
    if (depth > MAX_NESTING) throw new PatternError(`Brackets are nested more than ${MAX_NESTING} deep.`)
    const options = [this.sequence(depth)]
    while (this.char === '|') {
      this.at++
      options.push(this.sequence(depth))
    }
    return options.length === 1 ? options[0]! : { kind: 'one', of: options }
  }

  private sequence(depth: number): Node {
    const items: Node[] = []
    while (this.char !== undefined && this.char !== '|' && this.char !== ')') items.push(this.repeated(this.single(depth)))
    return items.length === 1 ? items[0]! : { kind: 'all', of: items }
  }

  private single(depth: number): Node {
    const char = this.chars[this.at++]!
    switch (char) {
      case '^': return { kind: 'start' }
      case '$': return { kind: 'end' }
      case '.': return { kind: 'set', ranges: allBut(LINE_END) }
      case '[': return { kind: 'set', ranges: this.set() }
      case '\\': {
        const escaped = this.escape()
        return { kind: 'set', ranges: typeof escaped === 'number' ? [[escaped, escaped]] : escaped }
      }
      case '(': {
        if (this.char === '?') {
          if (this.chars[this.at + 1] !== ':') {
            throw new PatternError('"(?" is only known as "(?:". Looking ahead, looking back and names are not possible.')
          }
          this.at += 2
        }
        const inner = this.oneOf(depth + 1)
        if (this.chars[this.at++] !== ')') throw new PatternError('A "(" is not closed. Write "\\\\(" for the sign itself.')
        return inner
      }
      case '*': case '+': case '?':
        throw new PatternError(`"${char}" has nothing before it that it could repeat. Write "\\\\${char}" for the sign itself.`)
      case '{': case '}': case ']':
        throw new PatternError(`Write "\\\\${char}" for the sign "${char}" itself.`)
      default: {
        const code = char.codePointAt(0)!
        return { kind: 'set', ranges: [[code, code]] }
      }
    }
  }

  private escape(): number | readonly Range[] {
    const char = this.chars[this.at++]
    if (char === undefined) throw new PatternError('The pattern ends with a backslash.')
    const known = CLASSES.get(char) ?? CONTROLS.get(char)
    if (known !== undefined) return known
    if (/[1-9]/.test(char)) throw new PatternError(`"\\${char}" points back to a bracket. That is not possible here.`)
    if (/[\p{L}\p{N}]/u.test(char)) {
      throw new PatternError(`"\\${char}" is not known. Possible are \\d \\D \\w \\W \\s \\S \\t \\n \\r and a backslash before a sign.`)
    }
    return char.codePointAt(0)!
  }

  private set(): Range[] {
    const ranges: Range[] = []
    const isNot = this.char === '^'
    if (isNot) this.at++
    for (;;) {
      const char = this.chars[this.at++]
      if (char === undefined) throw new PatternError('A "[" is not closed. Write "\\\\[" for the sign itself.')
      if (char === ']') break
      const first = char === '\\' ? this.escape() : char.codePointAt(0)!
      if (typeof first !== 'number') {
        ranges.push(...first)
        continue
      }
      if (this.char !== '-' || this.chars[this.at + 1] === ']' || this.chars[this.at + 1] === undefined) {
        ranges.push([first, first])
        continue
      }
      this.at++
      const next = this.chars[this.at++]!
      const last = next === '\\' ? this.escape() : next.codePointAt(0)!
      if (typeof last !== 'number') throw new PatternError('A range such as "a-z" needs one character on each side of the "-".')
      if (last < first) {
        throw new PatternError(`"${String.fromCodePoint(first)}-${String.fromCodePoint(last)}" is the wrong way round.`)
      }
      ranges.push([first, last])
    }
    if (ranges.length === 0) throw new PatternError('"[]" holds no character.')
    return isNot ? allBut(ranges) : joined(ranges)
  }

  private repeated(node: Node): Node {
    const char = this.char
    let [min, max] = [1, 1]
    if (char === '*') [min, max] = [0, Infinity]
    else if (char === '+') max = Infinity
    else if (char === '?') min = 0
    else if (char === '{') {
      const end = this.chars.indexOf('}', this.at)
      const inside = /^(\d{1,4})(?:(,)(\d{1,4})?)?$/.exec(this.chars.slice(this.at + 1, end < 0 ? undefined : end).join(''))
      if (end < 0 || !inside) throw new PatternError('Write a number of repeats as "{2}", "{2,}" or "{2,5}", and "\\\\{" for the sign itself.')
      min = Number(inside[1])
      max = inside[3] !== undefined ? Number(inside[3]) : inside[2] ? Infinity : min
      if (max < min) throw new PatternError(`"{${min},${max}}" is the wrong way round.`)
      this.at = end
    } else return node
    if (node.kind === 'start' || node.kind === 'end') throw new PatternError('"^" and "$" cannot be repeated.')
    this.at++
    // "as few as possible" makes no difference for a yes or no
    if (this.char === '?') this.at++
    if (this.char === '*' || this.char === '+' || this.char === '?' || this.char === '{') {
      throw new PatternError('Two repeats follow each other. Put the first one into brackets.')
    }
    return { kind: 'repeat', of: node, min, max }
  }
}

type State =
  | { kind: 'set'; set: number; next: number }
  | { kind: 'either'; first: number; second: number }
  | { kind: 'start'; next: number }
  | { kind: 'end'; next: number }
  | { kind: 'found' }

/** Where in the pattern the text can be at one moment. */
interface Place {
  /** The sets of characters that the next one may be in, by the ids of their states. */
  waiting: Int32Array
  isFound: boolean
  isFoundAtEnd: boolean
  /** False when there are too many places to remember them all. */
  isKept: boolean
  /** For each kind of character the place it leads to, filled when it is needed. */
  next: Array<Place | undefined>
}

/** What follows a state without reading a character. */
interface Reached {
  waiting: Int32Array
  isFound: boolean
  isFoundAtEnd: boolean
}

const IN_WORD = /[\p{LC}\p{N}]/u
const isOfWord = (text: string, at: number): boolean => {
  const code = text.charCodeAt(at)
  if (code < 128) return (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)
  return IN_WORD.test(text.slice(code >= 0xdc00 && code <= 0xdfff ? at - 1 : at, code >= 0xd800 && code <= 0xdbff ? at + 2 : at + 1))
}
/** Whether the place `at` lies between two letters or digits. */
const isInWord = (text: string, at: number): boolean => at > 0 && at < text.length && isOfWord(text, at - 1) && isOfWord(text, at)

/** A pattern that meets more places than this is walked without keeping them. */
const MAX_PLACES = 1_000

export class Pattern {
  private readonly states: State[] = []
  private readonly sets: Array<readonly Range[]> = []
  private readonly setIds = new Map<string, number>()
  /** Where a new kind of character begins: all characters between two of them are the same for this pattern. */
  private readonly borders: number[]
  private readonly kindOfAscii: Uint16Array
  /** For each state and each kind of character, one after the other: 1 when the state takes it. */
  private readonly takes: Uint8Array
  /** What follows each state, one after the other: those of state 5 are from `starts[5]` up to `starts[6]`. */
  private readonly after: Int32Array
  private readonly starts: Int32Array
  /** For each state: 1 when the pattern is found behind it, 2 when it is found there if the text ends. */
  private readonly ends: Uint8Array
  private readonly places = new Map<number, Place[]>()
  private placeCount = 0
  private readonly marks: Uint32Array
  private mark = 0
  private readonly buffer: Int32Array
  private readonly first: Place
  /** What is reached when the pattern begins at a later character. Null when it can begin only at the start of the text. */
  private readonly later: Reached | null

  /** Throws a `PatternError` with a sentence for the person who wrote the pattern. */
  constructor(source: string) {
    if (source.length > MAX_PATTERN_LENGTH) throw new PatternError(`A pattern has at most ${MAX_PATTERN_LENGTH} characters.`)
    const node = new PatternParser(source.normalize('NFC')).parse()
    const entry = this.build(node, this.state({ kind: 'found' }))
    this.borders = [...new Set(this.sets.flatMap((ranges) => ranges.flatMap(([from, to]) => [from, to + 1])))].sort((a, b) => a - b)
    this.kindOfAscii = Uint16Array.from({ length: 128 }, (_, code) => this.findKind(code))
    const kinds = this.borders.length + 1
    const holds = this.sets.map((ranges) => this.kindsIn(ranges))
    const after: number[] = []
    this.takes = new Uint8Array(this.states.length * kinds)
    this.starts = new Int32Array(this.states.length + 1)
    this.ends = new Uint8Array(this.states.length)
    this.states.forEach((state, id) => {
      if (state.kind === 'set') {
        this.takes.set(holds[state.set]!, id * kinds)
        const reached = this.reach(state.next, false)
        for (const next of reached.waiting) after.push(next)
        this.ends[id] = reached.isFound ? 3 : reached.isFoundAtEnd ? 2 : 0
      }
      this.starts[id + 1] = after.length
    })
    this.after = Int32Array.from(after)
    this.marks = new Uint32Array(this.states.length)
    this.buffer = new Int32Array(this.states.length)
    const later = this.reach(entry, false)
    this.later = later.waiting.length > 0 || later.isFoundAtEnd ? later : null
    this.first = { ...this.reach(entry, true), isKept: true, next: [] }
  }

  /**
   * True when the pattern is found somewhere in the text. `spend` is told about the work: one for each character, and one for each
   * state that has to be looked at when a place is reached for the first time.
   */
  test(text: string, spend: (work: number) => void): boolean {
    let place = this.first
    spend(text.length)
    for (let i = 0; i < text.length; i++) {
      if (place.isFound) return true
      if (place.waiting.length === 0 && !this.later) return false
      const code = text.codePointAt(i)!
      if (code > 0xffff) i++
      const kind = code < 128 ? this.kindOfAscii[code]! : this.findKind(code)
      let next = place.next[kind]
      if (!next) {
        spend(place.waiting.length)
        next = this.step(place, kind)
        if (next.isKept) place.next[kind] = next
      }
      place = next
    }
    return place.isFound || place.isFoundAtEnd
  }

  /**
   * Every place where the pattern fits: from each start the longest one, in order and without overlaps. A place never begins or ends inside a
   * word or a number, so `K-[0-9]{6}` does not fit in `K-1234567`. At most `longest` characters long, and never empty.
   *
   * The work grows with the length of the text, but with a pattern such as `a|a*b` as much as `longest` times: `spend` may throw to end it.
   * It rests after every 5,000 characters.
   */
  *findAll(text: string, longest: number, spend: (work: number) => void): Generator<void, Array<[start: number, end: number]>> {
    const { found } = yield* this.walk(text, longest, spend, false)
    return found
  }

  /**
   * Where the first place begins that `findAll` could still find, or change, when the text goes on. The length of the text when there is none:
   * then nothing in it changes any more.
   */
  openFrom(text: string, longest: number, spend: (work: number) => void): number {
    const walk = this.walk(text, longest, spend, true)
    for (;;) {
      const step = walk.next()
      if (step.done) return step.value.open
    }
  }

  private *walk(text: string, longest: number, spend: (work: number) => void, goesOn: boolean): Generator<void, { found: Array<[start: number, end: number]>; open: number }> {
    const { after, ends, starts, states, takes, later, first } = this
    const kinds = this.borders.length + 1
    const found: Array<[number, number]> = []
    // for each state where the place began that has reached it, now and behind the next character; -1 for none
    let [from, next] = [new Int32Array(states.length).fill(-1), new Int32Array(states.length).fill(-1)]
    let [now, soon]: [number[], number[]] = [[], []]
    let best: [number, number] | null = null
    let [work, rest] = [0, 5_000]
    for (let at = 0; at < text.length || best; ) {
      // whether the word ends here, and what else fits, only the rest of the text says
      if (goesOn && at >= text.length) break
      if (at >= text.length || (best && now.length === 0)) {
        // nothing that began as early can still become longer
        const [, end]: [number, number] = best!
        found.push(best!)
        for (const id of now) from[id] = -1
        now = []
        at = end
        best = null
        continue
      }
      if (!best && !isInWord(text, at)) {
        for (const id of (at === 0 ? first : later)?.waiting ?? []) {
          if (from[id] !== -1) continue
          from[id] = at
          now.push(id)
        }
      }
      const code = text.codePointAt(at)!
      const kind = code < 128 ? this.kindOfAscii[code]! : this.findKind(code)
      const behind = at + (code > 0xffff ? 2 : 1)
      const isLast = behind >= text.length
      const mayEnd = !isInWord(text, behind)
      work += now.length + 1
      for (const id of now) {
        const start = from[id]!
        from[id] = -1
        if (takes[id * kinds + kind] === 0 || behind - start > longest) continue
        if (mayEnd && (ends[id]! & 1 || (isLast && ends[id] !== 0)) && (!best || start <= best[0])) best = [start, behind]
        for (let i = starts[id]!; i < starts[id + 1]!; i++) {
          const to = after[i]!
          work++
          if (next[to] === -1) soon.push(to)
          else if (next[to]! <= start) continue
          next[to] = start
        }
      }
      if (best) {
        // what began later than the best one is none
        const [begin]: [number, number] = best
        const kept = soon.filter((id) => next[id]! <= begin)
        for (const id of soon) if (next[id]! > begin) next[id] = -1
        soon = kept
      }
      ;[from, next, now, soon] = [next, from, soon, []]
      at = behind
      if (work > rest) {
        spend(work)
        ;[work, rest] = [0, 5_000]
        yield
      }
    }
    spend(work)
    const open: number = best?.[0] ?? now.reduce((first, id) => Math.min(first, from[id]!), text.length)
    return { found, open }
  }

  private findKind(code: number): number {
    let [low, high] = [0, this.borders.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.borders[middle]! <= code) low = middle + 1
      else high = middle
    }
    return low
  }

  private kindsIn(ranges: readonly Range[]): Uint8Array {
    const holds = new Uint8Array(this.borders.length + 1)
    let range = 0
    for (let kind = 1; kind <= this.borders.length; kind++) {
      const from = this.borders[kind - 1]!
      while (range < ranges.length && ranges[range]![1] < from) range++
      if (range < ranges.length && ranges[range]![0] <= from) holds[kind] = 1
    }
    return holds
  }

  private step(place: Place, kind: number): Place {
    const { after, buffer, ends, marks, starts, takes, later } = this
    const kinds = this.borders.length + 1
    const mark = ++this.mark
    let [count, sum, end] = [0, 0, 0]
    for (let i = 0; i < place.waiting.length; i++) {
      const id = place.waiting[i]!
      if (takes[id * kinds + kind] === 0) continue
      end |= ends[id]!
      for (let at = starts[id]!; at < starts[id + 1]!; at++) {
        const next = after[at]!
        if (marks[next] === mark) continue
        marks[next] = mark
        buffer[count++] = next
        // the sum does not depend on the order in which the states are reached
        sum = (sum + Math.imul(next + 1, 0x9e3779b1)) | 0
      }
    }
    // the pattern may begin at each character, unless it begins with "^"
    if (later) {
      end |= later.isFound ? 3 : later.isFoundAtEnd ? 2 : 0
      for (const next of later.waiting) {
        if (marks[next] === mark) continue
        marks[next] = mark
        buffer[count++] = next
        sum = (sum + Math.imul(next + 1, 0x9e3779b1)) | 0
      }
    }
    const [isFound, isFoundAtEnd] = [(end & 1) !== 0, end !== 0]
    const others = this.places.get(sum)
    const same = others?.find((known) => known.waiting.length === count && known.isFound === isFound && known.isFoundAtEnd === isFoundAtEnd && known.waiting.every((id) => marks[id] === mark))
    if (same) return same
    const found: Place = { waiting: buffer.slice(0, count), isFound, isFoundAtEnd, isKept: this.placeCount < MAX_PLACES, next: [] }
    if (found.isKept) {
      this.placeCount++
      if (others) others.push(found)
      else this.places.set(sum, [found])
    }
    return found
  }

  private reach(from: number, isAtStart: boolean): Reached {
    const waiting: number[] = []
    const seen = new Set<number>()
    const open = [from]
    const atEnd: number[] = []
    const follow = (isAtEnd: boolean): boolean => {
      let isFound = false
      for (let id = open.pop(); id !== undefined; id = open.pop()) {
        if (seen.has(id)) continue
        seen.add(id)
        const state = this.states[id]!
        if (state.kind === 'found') isFound = true
        else if (state.kind === 'set') waiting.push(id)
        else if (state.kind === 'either') open.push(state.first, state.second)
        else if (state.kind === 'end') (isAtEnd ? open : atEnd).push(state.next)
        else if (isAtStart) open.push(state.next)
      }
      return isFound
    }
    const isFound = follow(false)
    const now = Int32Array.from(waiting)
    // what stands behind "$" is reached only when the text ends here, and then no character follows
    open.push(...atEnd)
    return { waiting: now, isFound, isFoundAtEnd: isFound || follow(true) }
  }

  private state(state: State): number {
    if (this.states.length >= MAX_STATES) throw new PatternError('The pattern has too many repeats. Make the numbers in "{ }" smaller.')
    return this.states.push(state) - 1
  }

  /** Adds the states for a part of the pattern that is followed by the state `next`, and returns where it begins. */
  private build(node: Node, next: number): number {
    switch (node.kind) {
      case 'set': {
        const key = node.ranges.join(';')
        let set = this.setIds.get(key)
        if (set === undefined) this.setIds.set(key, (set = this.sets.push(node.ranges) - 1))
        return this.state({ kind: 'set', set, next })
      }
      case 'start': return this.state({ kind: 'start', next })
      case 'end': return this.state({ kind: 'end', next })
      case 'all': return node.of.reduceRight((after, part) => this.build(part, after), next)
      case 'one': return node.of.map((option) => this.build(option, next)).reduce((second, first) => this.state({ kind: 'either', first, second }))
      case 'repeat': {
        let after = next
        if (node.max === Infinity) {
          const loop: State = { kind: 'either', first: next, second: next }
          after = this.state(loop)
          loop.first = this.build(node.of, after)
        } else {
          for (let i = node.min; i < node.max; i++) after = this.state({ kind: 'either', first: this.build(node.of, after), second: next })
        }
        for (let i = 0; i < node.min; i++) after = this.build(node.of, after)
        return after
      }
    }
  }
}
