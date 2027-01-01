/**
 * Where each box of the company map stands (GRF-1, docs/cloud/company-map-graph.md). Boxes stand in cells of a wide grid, so that none lies on
 * another one, lines are often straight, and there is room between them for the word of a line. What belongs together stands beside each other.
 *
 * What has a place already keeps it, and what is new gets a free one near what it belongs to. So a picture that somebody knows stays the one that
 * they know. The same boxes and lines give the same picture every time, in whatever order they come. Pure.
 */
export interface Place {
  x: number
  y: number
}
/** From one box to another one. `weight`: how much they belong together. */
export interface Join {
  from: string
  to: string
  weight?: number
}
export interface ArrangeOptions {
  /** The middle of each box that has a place already. */
  kept?: ReadonlyMap<string, Place>
  /** How many times wider than high the picture should be. */
  wide?: number
  /** They are one group in a picture with so many boxes that each group has to be quick. */
  isLarge?: boolean
}

/** A box, and the distance from the middle of one cell to the next one. */
export const BOX = { width: 168, height: 52 } as const
export const CELL = { width: 288, height: 128 } as const
/** Between two parts of the map that nothing joins, in cells. */
const APART = 1
/** With more lines than this, it is not counted how often they cross: that alone would take longer than all the rest. */
const COUNTED = 160
const ROUNDS = 24
/** A part with more boxes than this is put together out of neighbourhoods: everything with everything would take minutes for 10,000 boxes. */
const MANY = 500
/** The same in a picture that is large as a whole. */
const MANY_IN_LARGE = 60
/** So many boxes are in a neighbourhood at most, and so many cells lie between the middles of two of them. */
const AROUND = 28
export const QUARTER = { columns: 6, rows: 7 } as const

interface Cell {
  c: number
  r: number
}
const nameOf = (c: number, r: number): number => (c + 5000) * 10_000 + r + 5000

/** The middle of each box. */
export function arrange(keys: readonly string[], joins: readonly Join[], { kept = new Map(), wide = 1.6, isLarge = false }: ArrangeOptions = {}): Map<string, Place> {
  const sorted = [...new Set(keys)].sort()
  const at = new Map(sorted.map((key, index) => [key, index]))
  const near: Array<Map<number, number>> = sorted.map(() => new Map())
  for (const { from, to, weight = 1 } of joins) {
    const [a, b] = [at.get(from), at.get(to)]
    if (a === undefined || b === undefined || a === b) continue
    near[a]!.set(b, (near[a]!.get(b) ?? 0) + weight)
    near[b]!.set(a, (near[b]!.get(a) ?? 0) + weight)
  }
  const places = new Map<string, Place>()
  const isOld = sorted.some((key) => kept.has(key))
  if (isOld) {
    for (const key of sorted) if (kept.has(key)) places.set(key, kept.get(key)!)
    beside(sorted, near, places)
    return places
  }
  const parts = partsOf(near).map((part) => solved(part, near, wide, isLarge ? MANY_IN_LARGE : MANY))
  for (const { part, cells, left, top } of packed(parts, wide)) part.forEach((node, i) => places.set(sorted[node]!, { x: (cells[i]!.c + left) * CELL.width, y: (cells[i]!.r + top) * CELL.height }))
  return places
}

/** The same places without the room of boxes that are left out now: rows and columns where nothing stands are gone, and everything stays left and right, above and below what it was. */
export function closedUp(places: ReadonlyMap<string, Place>): Map<string, Place> {
  const near = (values: number[], most: number): Map<number, number> => {
    const sorted = [...new Set(values)].sort((a, b) => a - b)
    const to = new Map<number, number>()
    sorted.forEach((value, i) => to.set(value, i === 0 ? 0 : to.get(sorted[i - 1]!)! + Math.min(value - sorted[i - 1]!, most)))
    return to
  }
  const [xs, ys] = [near([...places.values()].map(({ x }) => x), CELL.width), near([...places.values()].map(({ y }) => y), CELL.height)]
  return new Map([...places].map(([key, { x, y }]) => [key, { x: xs.get(x)!, y: ys.get(y)! }]))
}

/** The parts of the map that nothing joins with each other, the largest first. Those that stand alone come together at the end. */
function partsOf(near: readonly Map<number, number>[]): number[][] {
  const seen = new Uint8Array(near.length)
  const parts: number[][] = []
  const alone: number[] = []
  for (let first = 0; first < near.length; first++) {
    if (seen[first]) continue
    seen[first] = 1
    const part = [first]
    for (let i = 0; i < part.length; i++) {
      for (const next of near[part[i]!]!.keys()) {
        if (seen[next]) continue
        seen[next] = 1
        part.push(next)
      }
    }
    if (part.length === 1) alone.push(first)
    else parts.push(part.sort((a, b) => a - b))
  }
  parts.sort((a, b) => b.length - a.length || a[0]! - b[0]!)
  return alone.length > 0 ? [...parts, alone] : parts
}

interface Solved {
  part: number[]
  cells: Cell[]
  columns: number
  rows: number
}

function solved(part: number[], near: readonly Map<number, number>[], wide: number, many: number): Solved {
  const inside = new Map(part.map((node, i) => [node, i]))
  const links: Array<Array<{ to: number; weight: number }>> = part.map((node) => [...near[node]!].flatMap(([to, weight]) => (inside.has(to) ? [{ to: inside.get(to)!, weight }] : [])).sort((a, b) => a.to - b.to))
  // how many cells are beside each other, so that the picture has the form of the page
  const columnsFor = (n: number): number => Math.max(1, Math.round(Math.sqrt((n * wide * CELL.height) / CELL.width)))
  if (part.length > many && links.some((to) => to.length > 0)) return fitted(part, quartered(links, wide))
  if (links.every((to) => to.length === 0)) {
    const columns = Math.max(columnsFor(part.length), Math.min(part.length, 4))
    return fitted(part, part.map((_, i) => ({ c: i % columns, r: Math.floor(i / columns) })))
  }
  return fitted(part, improved(squeezed(improved(snapped(pulled(links, wide)), links, wide)), links, wide))
}
function fitted(part: number[], cells: Cell[]): Solved {
  const [left, top] = [Math.min(...cells.map(({ c }) => c)), Math.min(...cells.map(({ r }) => r))]
  return { part, cells: cells.map(({ c, r }) => ({ c: c - left, r: r - top })), columns: Math.max(...cells.map(({ c }) => c)) - left + 1, rows: Math.max(...cells.map(({ r }) => r)) - top + 1 }
}

// --- Many boxes ---------------------------------------------------------------------------------------------------------------------------------

/**
 * Of thousands of boxes: first who stands together, each time the one with the most lines and what hangs on it, then these neighbourhoods beside each other, and then the boxes in each of them.
 * So somebody who comes closer finds around a thing what belongs to it.
 */
function quartered(links: ReadonlyArray<ReadonlyArray<{ to: number; weight: number }>>, wide: number): Cell[] {
  const { groups, groupOf } = neighbourhoods(links)
  const between = groups.map(() => new Map<number, number>())
  links.forEach((to, a) => {
    for (const { to: b, weight } of to) if (groupOf[a] !== groupOf[b]) between[groupOf[a]!]!.set(groupOf[b]!, (between[groupOf[a]!]!.get(groupOf[b]!) ?? 0) + weight)
  })
  const quarters = squeezed(snapped(pulled(between.map((others) => [...others].map(([to, count]) => ({ to, weight: 1 + Math.log2(count) / 2 }))), (wide * CELL.height * QUARTER.rows) / (CELL.width * QUARTER.columns) * (CELL.width / CELL.height))))
  const cells: Cell[] = []
  groups.forEach((group, nth) => {
    const { c, r } = quarters[nth]!
    const own = new Map(group.map((node, i) => [node, i]))
    around(group.map((node) => links[node]!.flatMap(({ to, weight }) => (own.has(to) ? [{ to: own.get(to)!, weight }] : [])))).forEach((cell, i) => {
      cells[group[i]!] = { c: c * QUARTER.columns + cell.c, r: r * QUARTER.rows + cell.r }
    })
  })
  return cells
}
/** The boxes of each neighbourhood, the one in its middle first. Every box is in one. */
function neighbourhoods(links: ReadonlyArray<ReadonlyArray<{ to: number }>>): { groups: number[][]; groupOf: Int32Array } {
  const groupOf = new Int32Array(links.length).fill(-1)
  const groups: number[][] = []
  const byLines = links.map((_, i) => i).sort((a, b) => links[b]!.length - links[a]!.length || a - b)
  for (const first of byLines) {
    if (groupOf[first] !== -1) continue
    const group = [first]
    groupOf[first] = groups.length
    for (let i = 0; i < group.length && group.length < AROUND; i++) {
      for (const { to } of links[group[i]!]!) {
        if (groupOf[to] !== -1 || group.length >= AROUND) continue
        groupOf[to] = groups.length
        group.push(to)
      }
    }
    groups.push(group)
  }
  // what was left alone between full ones goes together with others that were, beside one of those that it belongs to
  const small = new Map<number, number>()
  groups.forEach((group, nth) => {
    if (group.length > AROUND / 4) return
    const near = Math.min(...group.flatMap((node) => links[node]!.map(({ to }) => groupOf[to]!)).filter((other) => other !== nth && groups[other]!.length > AROUND / 4))
    const to = small.get(near)
    if (to === undefined || groups[to]!.length + group.length > AROUND) return void small.set(near, nth)
    for (const node of group) groupOf[node] = to
    groups[to]!.push(...group)
    groups[nth] = []
  })
  const names = new Map(groups.flatMap((group, nth) => (group.length > 0 ? [nth] : [])).map((nth, i) => [nth, i]))
  groupOf.forEach((nth, node) => { groupOf[node] = names.get(nth)! })
  return { groups: groups.filter((group) => group.length > 0), groupOf }
}
/** The cells of a neighbourhood around its middle, the nearest first. */
const SEATS: readonly Cell[] = Array.from({ length: (QUARTER.columns - 1) * (QUARTER.rows - 1) }, (_, i) => ({ c: (i % (QUARTER.columns - 1)) - 2, r: Math.floor(i / (QUARTER.columns - 1)) - 2 }))
  .sort((a, b) => Math.hypot(a.c * 1.2, a.r) - Math.hypot(b.c * 1.2, b.r) || a.r - b.r || a.c - b.c)
/** The first one in the middle, and each of the others in the free place that is nearest to those that it belongs to. */
function around(links: ReadonlyArray<ReadonlyArray<{ to: number; weight: number }>>): Cell[] {
  const free = [...SEATS]
  const cells: Cell[] = []
  links.forEach((to, i) => {
    const friends = to.flatMap(({ to: other }) => cells[other] ?? [])
    let best = 0
    if (friends.length > 0) {
      let least = Infinity
      free.forEach((seat, at) => {
        const far = friends.reduce((sum, friend) => sum + Math.hypot((seat.c - friend.c) * 1.2, seat.r - friend.r), 0) + 0.1 * Math.hypot(seat.c, seat.r)
        if (far < least - 1e-9) [best, least] = [at, far]
      })
    }
    cells[i] = free.splice(best, 1)[0]!
  })
  return cells
}

// --- One part of the map ------------------------------------------------------------------------------------------------------------------------

/** First each box goes near those that it belongs to, and away from the others. In cells. */
function pulled(links: ReadonlyArray<ReadonlyArray<{ to: number; weight: number }>>, wide: number): Place[] {
  const n = links.length
  const [x, y, dx, dy] = [new Float64Array(n), new Float64Array(n), new Float64Array(n), new Float64Array(n)]
  // the one with the most lines in the middle, and around it what hangs on it, each branch in a slice of its own that is as wide as it has boxes
  const stretch = Math.sqrt((wide * CELL.height) / CELL.width)
  const { order, parent, depth } = treeOf(links)
  const size = new Float64Array(n).fill(1)
  for (let i = n - 1; i > 0; i--) size[parent[order[i]!]!]! += size[order[i]!]!
  const [from, used] = [new Float64Array(n), new Float64Array(n)]
  const until = new Float64Array(depth[order[n - 1]!]! + 1)
  for (const node of order) until[depth[node]!]!++
  for (let d = 1; d < until.length; d++) until[d]! += until[d - 1]!
  for (const node of order.slice(1)) {
    const up = parent[node]!
    from[node] = from[up]! + used[up]!
    const slice = (size[node]! / n) * 2 * Math.PI
    used[up]! += slice
    const far = 0.55 * Math.sqrt((until[depth[node]! - 1]! + until[depth[node]!]!) / 2)
    x[node] = far * Math.cos(from[node]! + slice / 2) * stretch
    y[node] = (far * Math.sin(from[node]! + slice / 2)) / stretch
  }
  const rounds = n > 1500 ? 40 : n > 600 ? 70 : 140
  for (let round = 0; round < rounds; round++) {
    const warmth = 1 - round / rounds
    dx.fill(0)
    dy.fill(0)
    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b < n; b++) {
        let [ex, ey] = [x[b]! - x[a]!, y[b]! - y[a]!]
        let square = ex * ex + ey * ey
        if (square > 8) continue
        if (square < 1e-4) {
          ex = 0.01 * ((b % 7) - 3.5)
          ey = 0.01 * ((a % 5) - 2.5)
          square = ex * ex + ey * ey
        }
        const by = 1.15 / square
        dx[a]! -= ex * by
        dy[a]! -= ey * by
        dx[b]! += ex * by
        dy[b]! += ey * by
      }
      dx[a]! -= (x[a]! * 0.03) / stretch
      dy[a]! -= y[a]! * 0.03 * stretch
      for (const { to, weight } of links[a]!) {
        const [ex, ey] = [x[to]! - x[a]!, y[to]! - y[a]!]
        const far = Math.hypot(ex, ey)
        const by = 0.32 * Math.min(weight, 3) * (far - 1) * (far > 0 ? 1 / far : 0)
        dx[a]! += ex * by
        dy[a]! += ey * by
      }
    }
    const most = 0.05 + 0.9 * warmth
    for (let a = 0; a < n; a++) {
      const long = Math.hypot(dx[a]!, dy[a]!)
      const by = Math.min(0.5, most / (long || 1))
      x[a]! += dx[a]! * by
      y[a]! += dy[a]! * by
    }
  }
  return links.map((_, i) => ({ x: x[i]!, y: y[i]! }))
}
/** What hangs on what, from the box with the most lines on, and how many lines each one is away from it. */
function treeOf(links: ReadonlyArray<ReadonlyArray<{ to: number }>>): { order: number[]; parent: Int32Array; depth: Int32Array } {
  const first = links.reduce((best, to, i) => (to.length > links[best]!.length ? i : best), 0)
  const [parent, depth] = [new Int32Array(links.length).fill(-1), new Int32Array(links.length)]
  parent[first] = first
  const order = [first]
  for (let i = 0; i < order.length; i++) {
    const node = order[i]!
    for (const { to } of links[node]!) {
      if (parent[to] !== -1) continue
      parent[to] = node
      depth[to] = depth[node]! + 1
      order.push(to)
    }
  }
  return { order, parent, depth }
}

/** Then each one gets the free cell that is nearest to it. Those in the middle choose first. */
function snapped(spots: readonly Place[]): Cell[] {
  const taken = new Set<number>()
  const cells: Cell[] = []
  const order = spots.map((_, i) => i).sort((a, b) => Math.hypot(spots[a]!.x, spots[a]!.y) - Math.hypot(spots[b]!.x, spots[b]!.y) || a - b)
  for (const i of order) {
    const cell = freeNear(spots[i]!, (c, r) => taken.has(nameOf(c, r)))
    taken.add(nameOf(cell.c, cell.r))
    cells[i] = cell
  }
  return cells
}
/** The free cell that is nearest to a point, in cells. A row is nearer than a column: it is less high than that one is wide. */
function freeNear({ x, y }: Place, isTaken: (c: number, r: number) => boolean): Cell {
  const [c0, r0] = [Math.round(x), Math.round(y)]
  let best: (Cell & { far: number }) | null = null
  for (let ring = 0; best === null || (ring - 1) * 0.5 <= best.far; ring++) {
    for (let c = c0 - ring; c <= c0 + ring; c++) {
      for (let r = r0 - ring; r <= r0 + ring; r++) {
        if (Math.max(Math.abs(c - c0), Math.abs(r - r0)) !== ring || isTaken(c, r)) continue
        const far = Math.hypot(c - x, (r - y) * 0.75)
        if (!best || far < best.far - 1e-9) best = { c, r, far }
      }
    }
  }
  return { c: best.c, r: best.r }
}

/** Without the columns and rows in which nothing stands. */
function squeezed(cells: readonly Cell[]): Cell[] {
  const without = (values: number[]): Map<number, number> => new Map([...new Set(values)].sort((a, b) => a - b).map((value, i) => [value, i]))
  const [columns, rows] = [without(cells.map(({ c }) => c)), without(cells.map(({ r }) => r))]
  return cells.map(({ c, r }) => ({ c: columns.get(c)!, r: rows.get(r)! }))
}

/** At last boxes change their cells as long as the picture becomes easier to read: short lines, none through a box, and few that cross each other. */
function improved(cells: Cell[], links: ReadonlyArray<ReadonlyArray<{ to: number; weight: number }>>, wide: number): Cell[] {
  const n = cells.length
  const owner = new Map(cells.map(({ c, r }, i) => [nameOf(c, r), i]))
  const lines: Array<{ a: number; b: number; weight: number }> = links.flatMap((to, a) => to.flatMap(({ to: b, weight }) => (a < b ? [{ a, b, weight }] : [])))
  const isCounted = lines.length <= COUNTED
  const costOfLine = ({ a, b, weight }: { a: number; b: number; weight: number }): number => {
    const [from, to] = [cells[a]!, cells[b]!]
    const [c, r] = [to.c - from.c, to.r - from.r]
    // a line to the side has more room for its word than one aslant
    return Math.hypot(c * 1.1, r * 0.8) ** 1.4 * Math.min(weight, 3) + (c !== 0 && r !== 0 ? 0.25 : 0) + 7 * through(from, to, (x, y) => owner.has(nameOf(x, y)))
  }
  const crossings = (a: number, b: number): number => {
    if (!isCounted) return 0
    let count = 0
    for (const other of lines) if (other.a !== a && other.a !== b && other.b !== a && other.b !== b && isCrossed(cells[a]!, cells[b]!, cells[other.a]!, cells[other.b]!)) count++
    return count
  }
  const costOf = (node: number): number => {
    let cost = Math.hypot(cells[node]!.c - middle.c, (cells[node]!.r - middle.r) * Math.min(wide * (CELL.height / CELL.width) * 1.4, 2)) * 0.05
    for (const { to, weight } of links[node]!) cost += costOfLine({ a: node, b: to, weight }) + 3.5 * crossings(node, to)
    return cost
  }
  /** How many lines of others go through this cell. */
  const inTheWay = (node: number): number => {
    const cell = cells[node]!
    let count = 0
    for (const { a, b } of lines) if (a !== node && b !== node && isThrough(cells[a]!, cells[b]!, cell)) count++
    return count
  }
  const middle = { c: cells.reduce((sum, { c }) => sum + c, 0) / n, r: cells.reduce((sum, { r }) => sum + r, 0) / n }
  const costFor = (nodes: readonly number[]): number => nodes.reduce((sum, node) => sum + costOf(node) + (isCounted ? 7 * inTheWay(node) : 0), 0)
  const put = (node: number, { c, r }: Cell): void => {
    cells[node] = { c, r }
    owner.set(nameOf(c, r), node)
  }
  for (let round = 0; round < (n > 600 ? 6 : ROUNDS); round++) {
    let isBetter = false
    for (let node = 0; node < n; node++) {
      const to = links[node]!
      const from = cells[node]!
      const center = to.length === 0 ? from : { c: Math.round(to.reduce((sum, link) => sum + cells[link.to]!.c, 0) / to.length), r: Math.round(to.reduce((sum, link) => sum + cells[link.to]!.r, 0) / to.length) }
      const around = to.length === 1 ? 2 : 1
      const tries: Cell[] = []
      for (const [middle, far] of [[center, around], [from, 1]] as const) for (let c = -far; c <= far; c++) for (let r = -far; r <= far; r++) tries.push({ c: middle.c + c, r: middle.r + r })
      let best: { cell: Cell; gain: number } | null = null
      for (const cell of tries) {
        if (cell.c === from.c && cell.r === from.r) continue
        const other = owner.get(nameOf(cell.c, cell.r))
        const moved = other === undefined ? [node] : [node, other]
        const before = costFor(moved)
        owner.delete(nameOf(from.c, from.r))
        if (other !== undefined) put(other, from)
        put(node, cell)
        const gain = before - costFor(moved)
        owner.delete(nameOf(cell.c, cell.r))
        if (other !== undefined) put(other, cell)
        put(node, from)
        if (gain > 1e-6 && (!best || gain > best.gain + 1e-9)) best = { cell, gain }
      }
      if (!best) continue
      isBetter = true
      const other = owner.get(nameOf(best.cell.c, best.cell.r))
      owner.delete(nameOf(from.c, from.r))
      if (other !== undefined) put(other, from)
      put(node, best.cell)
    }
    if (!isBetter) break
  }
  return cells
}

/** How many boxes stand between two others so near to the line that it touches them. */
function through(from: Cell, to: Cell, isBox: (c: number, r: number) => boolean): number {
  const [c, r] = [to.c - from.c, to.r - from.r]
  const steps = Math.max(Math.abs(c), Math.abs(r))
  let count = 0
  for (let i = 1; i < steps; i++) {
    const [x, y] = [from.c + (c * i) / steps, from.r + (r * i) / steps]
    for (let column = Math.floor(x); column <= Math.ceil(x); column++) for (let row = Math.floor(y); row <= Math.ceil(y); row++) if (isTouched(x - column, y - row) && isBox(column, row)) count++
  }
  return count
}
const isTouched = (c: number, r: number): boolean => Math.abs(c) * CELL.width < BOX.width / 2 + 14 && Math.abs(r) * CELL.height < BOX.height / 2 + 10
/** Whether a line goes over the box in this cell. */
function isThrough(from: Cell, to: Cell, cell: Cell): boolean {
  if (cell.c < Math.min(from.c, to.c) || cell.c > Math.max(from.c, to.c) || cell.r < Math.min(from.r, to.r) || cell.r > Math.max(from.r, to.r)) return false
  const steps = Math.max(Math.abs(to.c - from.c), Math.abs(to.r - from.r))
  for (let i = 1; i < steps; i++) if (isTouched(from.c + ((to.c - from.c) * i) / steps - cell.c, from.r + ((to.r - from.r) * i) / steps - cell.r)) return true
  return false
}
const side = (a: Cell, b: Cell, p: Cell): number => Math.sign((b.c - a.c) * (p.r - a.r) - (b.r - a.r) * (p.c - a.c))
const isApart = (a: number, b: number, c: number, d: number): boolean => Math.max(a, b) <= Math.min(c, d) || Math.max(c, d) <= Math.min(a, b)
const isCrossed = (a: Cell, b: Cell, c: Cell, d: Cell): boolean => !(a.c !== b.c && c.c !== d.c && isApart(a.c, b.c, c.c, d.c)) && !(a.r !== b.r && c.r !== d.r && isApart(a.r, b.r, c.r, d.r)) && side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0

/** The parts beside each other, in rows, so that the whole has about the form of the page. */
function packed(parts: readonly Solved[], wide: number): Array<Solved & { left: number; top: number }> {
  const area = parts.reduce((sum, { columns, rows }) => sum + (columns + APART) * (rows + APART), 0)
  const most = Math.max(Math.ceil(Math.sqrt((area * wide * CELL.height) / CELL.width)), ...parts.map(({ columns }) => columns))
  let [left, top, high] = [0, 0, 0]
  return parts.map((part) => {
    if (left > 0 && left + part.columns > most) [left, top, high] = [0, top + high + APART, 0]
    const placed = { ...part, left, top }
    left += part.columns + APART
    high = Math.max(high, part.rows)
    return placed
  })
}

/** What is new goes near what it belongs to, and nothing else moves. */
function beside(sorted: readonly string[], near: readonly Map<number, number>[], places: Map<string, Place>): void {
  const taken = [...places.values()]
  // by rows of cells, so that not every box is asked for each place
  const byRow = new Map<number, Place[]>()
  const rowOf = (y: number): number => Math.round(y / CELL.height)
  const keep = (place: Place): void => void (byRow.get(rowOf(place.y)) ?? byRow.set(rowOf(place.y), []).get(rowOf(place.y))!).push(place)
  taken.forEach(keep)
  const isTaken = (c: number, r: number): boolean => [r - 1, r, r + 1].some((row) => byRow.get(row)?.some(({ x, y }) => Math.abs(x - c * CELL.width) < BOX.width + 24 && Math.abs(y - r * CELL.height) < BOX.height + 24))
  let waiting = sorted.flatMap((key, index) => (places.has(key) ? [] : [index]))
  // thousands of new ones, as of a program that read another database, are a picture of their own below the old one
  if (waiting.length > MANY) {
    const own = new Set(waiting.map((index) => sorted[index]!))
    const joins = waiting.flatMap((index) => [...near[index]!].flatMap(([other, weight]) => (other > index && own.has(sorted[other]!) ? [{ from: sorted[index]!, to: sorted[other]!, weight }] : [])))
    const all = arrange([...own], joins, { isLarge: true })
    const [left, top] = [Math.min(...taken.map(({ x }) => x)) - Math.min(...[...all.values()].map(({ x }) => x)), Math.max(...taken.map(({ y }) => y)) - Math.min(...[...all.values()].map(({ y }) => y)) + 3 * CELL.height]
    for (const [key, { x, y }] of all) places.set(key, { x: x + left, y: y + top })
    return
  }
  const edge = { x: Math.min(0, ...taken.map(({ x }) => x)), y: Math.max(0, ...taken.map(({ y }) => y)) + 2 * CELL.height }
  while (waiting.length > 0) {
    // the one that belongs to the most of those that stand already comes first
    const known = (index: number): number => [...near[index]!.keys()].reduce((sum, other) => sum + (places.has(sorted[other]!) ? 1 : 0), 0)
    const next = waiting.reduce((best, index) => (known(index) > known(best) ? index : best))
    const friends = [...near[next]!.keys()].flatMap((other) => places.get(sorted[other]!) ?? [])
    const point = friends.length > 0 ? { x: friends.reduce((sum, { x }) => sum + x, 0) / friends.length, y: friends.reduce((sum, { y }) => sum + y, 0) / friends.length } : edge
    const { c, r } = freeNear({ x: point.x / CELL.width, y: point.y / CELL.height }, isTaken)
    const place = { x: c * CELL.width, y: r * CELL.height }
    places.set(sorted[next]!, place)
    keep(place)
    waiting = waiting.filter((index) => index !== next)
  }
}
