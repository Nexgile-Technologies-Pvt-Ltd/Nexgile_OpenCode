/**
 * The difference of two texts, line by line, as people know it from a review: the changed lines with three others around them (TOL-5). The shortest way
 * from one text to the other is found as Git does it (Myers, "An O(ND) Difference Algorithm").
 */
export type DiffLine = { is: 'same' | 'new' | 'gone'; text: string }
export interface Hunk {
  /** The first line of it, in the text of before and in the new one. 0: there is no such text. */
  before: number
  after: number
  lines: DiffLine[]
}
export interface Diff {
  added: number
  removed: number
  hunks: Hunk[]
  /** One of the two has no line break at its end, and the other one has. */
  isEndOther?: true
}

/** So many lines may be new or gone. Beyond that, the texts are other ones, and nobody reads them line by line. */
const MOST_WAY = 2_000
const AROUND = 3

export function linesOf(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** `isWhole`: the two texts have so little in common that all of the one is gone and all of the other one is new. */
export function diffOf(before: string, after: string): Diff & { isWhole?: true } {
  const [a, b] = [linesOf(before), linesOf(after)]
  let first = 0
  while (first < a.length && first < b.length && a[first] === b[first]) first++
  let last = 0
  while (last < a.length - first && last < b.length - first && a[a.length - 1 - last] === b[b.length - 1 - last]) last++
  const [left, right] = [a.slice(first, a.length - last), b.slice(first, b.length - last)]
  const way = wayBetween(left, right)
  const all: DiffLine[] = way ?? [...left.map((text) => ({ is: 'gone' as const, text })), ...right.map((text) => ({ is: 'new' as const, text }))]
  const same = (text: string): DiffLine => ({ is: 'same', text })
  const lines = [...a.slice(0, first).map(same), ...all, ...a.slice(a.length - last).map(same)]
  const isEndOther = before !== '' && after !== '' && before.endsWith('\n') !== after.endsWith('\n')
  return {
    added: all.filter(({ is }) => is === 'new').length, removed: all.filter(({ is }) => is === 'gone').length, hunks: hunksOf(lines), ...(isEndOther && { isEndOther }), ...(way === null && { isWhole: true as const }),
  }
}

function hunksOf(lines: readonly DiffLine[]): Hunk[] {
  const hunks: Hunk[] = []
  let [before, after, quiet] = [1, 1, Infinity]
  let open: Hunk | null = null
  for (const [at, one] of lines.entries()) {
    if (one.is === 'same') {
      quiet++
      // so far behind a change it still belongs to it, or it stands between two that are near to each other
      if (open && quiet <= AROUND) open.lines.push(one)
      else if (open && lines.slice(at + 1, at + 1 + AROUND).every(({ is }) => is === 'same')) open = null
      else if (open) open.lines.push(one)
    } else {
      if (!open) {
        const around = lines.slice(Math.max(0, at - AROUND), at)
        open = { before: before - around.length, after: after - around.length, lines: [...around] }
        hunks.push(open)
      }
      open.lines.push(one)
      quiet = 0
    }
    if (one.is !== 'new') before++
    if (one.is !== 'gone') after++
  }
  return hunks.map(({ before: from, after: to, lines: own }) => ({ before: own.some(({ is }) => is !== 'new') ? from : 0, after: own.some(({ is }) => is !== 'gone') ? to : 0, lines: own }))
}

/** Null: it is longer than anybody reads. */
function wayBetween(a: readonly string[], b: readonly string[]): DiffLine[] | null {
  if (a.length === 0 || b.length === 0) return [...a.map((text) => ({ is: 'gone' as const, text })), ...b.map((text) => ({ is: 'new' as const, text }))]
  const most = Math.min(MOST_WAY, a.length + b.length)
  const middle = most + 1
  const far = new Int32Array(2 * middle + 1)
  const steps: Int32Array[] = []
  for (let way = 0; way <= most; way++) {
    steps.push(far.slice(middle - way - 1, middle + way + 2))
    for (let line = -way; line <= way; line += 2) {
      let x = line === -way || (line !== way && far[middle + line - 1]! < far[middle + line + 1]!) ? far[middle + line + 1]! : far[middle + line - 1]! + 1
      let y = x - line
      while (x < a.length && y < b.length && a[x] === b[y]) [x, y] = [x + 1, y + 1]
      far[middle + line] = x
      if (x >= a.length && y >= b.length) return back(a, b, steps)
    }
  }
  return null
}

function back(a: readonly string[], b: readonly string[], steps: readonly Int32Array[]): DiffLine[] {
  const lines: DiffLine[] = []
  let [x, y] = [a.length, b.length]
  for (let way = steps.length - 1; way >= 0; way--) {
    const before = steps[way]!
    const at = (line: number) => before[line + way + 1]!
    const line = x - y
    const isDown = line === -way || (line !== way && at(line - 1) < at(line + 1))
    const from = isDown ? line + 1 : line - 1
    const [fromX, fromY] = way === 0 ? [0, 0] : [at(from), at(from) - from]
    // where the one new or gone line has led, and from there on both texts say the same
    const begins = way === 0 || isDown ? fromX : fromX + 1
    while (x > begins) {
      lines.push({ is: 'same', text: a[x - 1]! })
      ;[x, y] = [x - 1, y - 1]
    }
    if (way === 0) break
    if (isDown) lines.push({ is: 'new', text: b[y - 1]! })
    else lines.push({ is: 'gone', text: a[x - 1]! })
    ;[x, y] = [fromX, fromY]
  }
  return lines.reverse()
}
