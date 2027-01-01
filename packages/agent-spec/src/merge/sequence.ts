/** Joining two changes of a list of pieces: the paragraphs of a text, the statements of a policy file, the lines of a block. */

/** `base[from, to)` became `side[start, end)`. */
interface Replaced {
  from: number
  to: number
  start: number
  end: number
}

/** Above this many differences two lists count as different texts, and no join is tried. */
const MOST_DIFFERENCES = 2_000

/** What `side` replaced in `base`, in order (Myers' shortest edit script); null when too much is different. */
export function replacedParts(base: readonly string[], side: readonly string[]): Replaced[] | null {
  let head = 0
  while (head < base.length && head < side.length && base[head] === side[head]) head++
  let tail = 0
  while (tail < base.length - head && tail < side.length - head && base[base.length - 1 - tail] === side[side.length - 1 - tail]) tail++
  const n = base.length - head - tail
  const m = side.length - head - tail
  if (n === 0 && m === 0) return []
  if (n === 0 || m === 0) return [{ from: head, to: head + n, start: head, end: head + m }]

  const most = Math.min(n + m, MOST_DIFFERENCES)
  const at = (k: number) => k + most + 1
  let reach: Int32Array = new Int32Array(2 * most + 3)
  const steps: Int32Array[] = []
  let found = false
  for (let d = 0; d <= most && !found; d++) {
    steps.push(reach.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && reach[at(k - 1)]! < reach[at(k + 1)]!) ? reach[at(k + 1)]! : reach[at(k - 1)]! + 1
      let y = x - k
      while (x < n && y < m && base[head + x] === side[head + y]) {
        x++
        y++
      }
      reach[at(k)] = x
      if (x >= n && y >= m) {
        found = true
        break
      }
    }
  }
  if (!found) return null

  // Back from the end: the pairs that stayed equal.
  const same: [number, number][] = []
  let x = n
  let y = m
  for (let d = steps.length - 1; d >= 0; d--) {
    reach = steps[d]!
    const k = x - y
    const before = k === -d || (k !== d && reach[at(k - 1)]! < reach[at(k + 1)]!) ? k + 1 : k - 1
    const fromX = d === 0 ? 0 : reach[at(before)]!
    const fromY = d === 0 ? 0 : fromX - before
    while (x > fromX && y > fromY) {
      x--
      y--
      same.push([x, y])
    }
    x = fromX
    y = fromY
  }
  same.reverse()

  const parts: Replaced[] = []
  let b = 0
  let s = 0
  for (const [i, j] of [...same, [n, m] as const]) {
    if (i > b || j > s) parts.push({ from: head + b, to: head + i, start: head + s, end: head + j })
    b = i + 1
    s = j + 1
  }
  return parts
}

export interface SequenceConflict {
  base: string[]
  theirs: string[]
  mine: string[]
}

export type JoinedSequence = { pieces: string[] } | { conflicts: SequenceConflict[] }
/** Whose words stand where two changes do not go together, for a person who will decide. Without a side nothing is joined then. */
export type Side = 'theirs' | 'mine'
/** Beside the two sides: what was there before both. That is for versions that are joined to find what two others have in common. */
export type Words = Side | 'base'

/**
 * Both changes in one list. Two changes that touch the same piece are a conflict, unless both made the same of it. When both put
 * something new in the same place, theirs comes first.
 *
 * `isCode`: a line of a program belongs to the one beside it. So two changes with no line between them are a conflict, too.
 */
export function joinSequences(base: readonly string[], theirs: readonly string[], mine: readonly string[], prefer?: Words | ((conflict: SequenceConflict) => Words | undefined), isCode = false): JoinedSequence {
  const theirParts = replacedParts(base, theirs)
  const myParts = replacedParts(base, mine)
  const sideOf = (conflict: SequenceConflict): Words | undefined => (typeof prefer === 'function' ? prefer(conflict) : prefer)
  if (!theirParts || !myParts) {
    const all = { base: [...base], theirs: [...theirs], mine: [...mine] }
    const side = sideOf(all)
    return side ? { pieces: all[side] } : { conflicts: [all] }
  }

  const touch = isCode ? touchOrMeet : touchOnly
  const isInside = (from: number, to: number) => from < to || (isCode && from === to)
  const pieces: string[] = []
  const conflicts: SequenceConflict[] = []
  let at = 0
  let t = 0
  let m = 0
  const keep = (until: number) => {
    for (; at < until; at++) pieces.push(base[at]!)
  }
  while (t < theirParts.length || m < myParts.length) {
    const a = theirParts[t]
    const b = myParts[m]
    if (a && b && sameNewText(a, b, theirs, mine)) {
      keep(a.from)
      pieces.push(...theirs.slice(a.start, a.end))
      t++
      m++
      continue
    }
    if (a && b && touch(a, b)) {
      // Everything of both sides that hangs together through the pieces it replaces.
      const from = Math.min(a.from, b.from)
      let to = Math.max(a.to, b.to)
      const firstA = t
      const firstB = m
      t++
      m++
      for (;;) {
        const nextA = theirParts[t]
        const nextB = myParts[m]
        if (nextA && isInside(nextA.from, to)) {
          to = Math.max(to, nextA.to)
          t++
        } else if (nextB && isInside(nextB.from, to)) {
          to = Math.max(to, nextB.to)
          m++
        } else break
      }
      const theirText = sideText(base, theirs, theirParts.slice(firstA, t), from, to)
      const myText = sideText(base, mine, myParts.slice(firstB, m), from, to)
      keep(from)
      if (theirText.length === myText.length && theirText.every((piece, i) => piece === myText[i])) pieces.push(...theirText)
      else {
        const conflict = { base: base.slice(from, to), theirs: theirText, mine: myText }
        const side = sideOf(conflict)
        if (side) pieces.push(...conflict[side])
        else conflicts.push(conflict)
      }
      at = to
      continue
    }
    const first = !b || (a && (a.from < b.from || (a.from === b.from && a.to <= b.to))) ? a! : b
    const side = first === a ? theirs : mine
    keep(first.from)
    for (let i = first.start; i < first.end; i++) pieces.push(side[i]!)
    at = first.to
    if (first === a) t++
    else m++
  }
  keep(base.length)
  return conflicts.length > 0 ? { conflicts } : { pieces }
}

/** Whether two changes are about the same pieces. New text at the edge of a replaced piece, or two new texts in one place, are not. */
function touchOnly(a: Replaced, b: Replaced): boolean {
  if (a.from === a.to && b.from === b.to) return false
  if (a.from === a.to) return a.from > b.from && a.from < b.to
  if (b.from === b.to) return b.from > a.from && b.from < a.to
  return a.from < b.to && b.from < a.to
}

const touchOrMeet = (a: Replaced, b: Replaced): boolean => a.from <= b.to && b.from <= a.to

/** Both put the same new text in the same place. */
function sameNewText(a: Replaced, b: Replaced, theirs: readonly string[], mine: readonly string[]): boolean {
  if (a.from !== a.to || b.from !== b.to || a.from !== b.from || a.end - a.start !== b.end - b.start) return false
  for (let i = 0; i < a.end - a.start; i++) if (theirs[a.start + i] !== mine[b.start + i]) return false
  return true
}

function sideText(base: readonly string[], side: readonly string[], parts: readonly Replaced[], from: number, to: number): string[] {
  const out: string[] = []
  let at = from
  for (const part of parts) {
    out.push(...base.slice(at, part.from), ...side.slice(part.start, part.end))
    at = part.to
  }
  out.push(...base.slice(at, to))
  return out
}
