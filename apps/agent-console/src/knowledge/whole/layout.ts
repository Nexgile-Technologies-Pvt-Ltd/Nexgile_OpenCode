/**
 * Where each circle of the whole graph lies (KNW-5, docs/agents/knowledge-facts.md, "The whole graph"). The kinds of things stand apart, near those with which facts join them, and whatever a
 * circle has inside lies inside of it. The same facts give the same places every time. Pure.
 */
import type { Answer } from '../../api/client.ts'

export type WholePicture = Answer<'knowledge_facts.whole'>
export type Circle = WholePicture['circles'][number]
export type Line = WholePicture['lines'][number]

/** In units of the picture. At its first sight one of them is about a pixel. */
export interface Spot {
  x: number
  y: number
  r: number
}

/** The largest kind, and the smallest one: its name still fits into it. */
const [LARGEST, SMALLEST] = [100, 50]
/** Between two kinds: with a line there is room for its words. */
const [BESIDE, JOINED] = [30, 104]
/** Beside a circle a line passes at this distance, and where there are several lines, one more of these for each. */
const [PAST, EACH] = [22, 16]
const ROUNDS = 300
/** So many beginnings are tried, and the clearest picture of them is taken. With many kinds each one takes longer, so there are fewer. */
const [TRIES, FEWEST] = [14, 3]
const triesFor = (kinds: number): number => (kinds < 3 ? 1 : Math.max(FEWEST, Math.min(TRIES, Math.floor((TRIES * 150) / kinds ** 2))))
const GOLDEN = Math.PI * (3 - Math.sqrt(5))

interface Pair {
  a: number
  b: number
  /** How far another circle keeps away from the lines between them. */
  past: number
}
/** `wide`: how many times wider than high the place for the picture is. */
export function placesOfKinds(circles: readonly Pick<Circle, 'place' | 'things'>[], lines: readonly Pick<Line, 'from' | 'to' | 'facts'>[], wide = 1.5): Map<string, Spot> {
  const most = Math.max(1, ...circles.map(({ things }) => things))
  const at = new Map(circles.map(({ place }, index) => [place, index]))
  const joined = new Map<number, Pair>()
  const weight = circles.map(() => 0)
  const n = circles.length
  for (const { from, to, facts } of lines) {
    const [a, b] = [at.get(from), at.get(to)]
    if (a === undefined || b === undefined || a === b) continue
    const key = Math.min(a, b) * n + Math.max(a, b)
    joined.set(key, { a: Math.min(a, b), b: Math.max(a, b), past: (joined.get(key)?.past ?? PAST - EACH) + EACH })
    weight[a]! += facts
    weight[b]! += facts
  }
  const pairs = [...joined.values()]
  const radii = circles.map(({ things }) => Math.max(SMALLEST, LARGEST * Math.sqrt(things / most)))
  // the one with the most facts in the middle, and the others around it
  const order = circles.map((_, index) => index).sort((a, b) => weight[b]! - weight[a]! || a - b)
  let best: { spots: Spot[]; worth: number } | null = null
  for (let attempt = 0; attempt < triesFor(n); attempt++) {
    const spots = settled(radii, order, pairs, wide, attempt)
    const worth = worthOf(spots, pairs, wide)
    if (!best || worth > best.worth + 1e-9) best = { spots, worth }
  }
  // the middle of all of them is the middle of the picture
  const spots = best!.spots
  const box = boxOf(spots)
  return new Map(circles.map(({ place }, index) => [place, { x: spots[index]!.x - (box.left + box.right) / 2, y: spots[index]!.y - (box.top + box.bottom) / 2, r: spots[index]!.r }]))
}

/** From one beginning on, each circle moves until those that belong together are near each other, and no line goes through another one. */
function settled(radii: readonly number[], order: readonly number[], pairs: readonly Pair[], wide: number, attempt: number): Spot[] {
  const n = radii.length
  const spots: Spot[] = radii.map((r) => ({ x: 0, y: 0, r }))
  const stretch = Math.sqrt(wide)
  const turned = attempt % 2 === 0 ? 1 : -1
  order.forEach((index, i) => {
    const far = 190 * Math.sqrt(i)
    const angle = turned * i * GOLDEN + attempt * 0.9
    Object.assign(spots[index]!, { x: far * Math.cos(angle) * stretch, y: (far * Math.sin(angle)) / stretch })
  })
  const [dx, dy] = [new Float64Array(n), new Float64Array(n)]
  const push = (a: number, b: number, by: number, x: number, y: number): void => {
    dx[a]! -= x * by
    dy[a]! -= y * by
    dx[b]! += x * by
    dy[b]! += y * by
  }
  for (let round = 0; round < ROUNDS; round++) {
    const calm = 1 - round / ROUNDS
    dx.fill(0)
    dy.fill(0)
    for (let a = 0; a < n; a++) {
      dx[a]! -= (spots[a]!.x * 0.016) / stretch
      dy[a]! -= spots[a]!.y * 0.016 * stretch
      for (let b = a + 1; b < n; b++) {
        const { x, y, far } = between(spots[a]!, spots[b]!, b)
        // everybody keeps away from everybody, and most from the near ones
        push(a, b, 700 / Math.max(far, spots[a]!.r + spots[b]!.r), x, y)
      }
    }
    for (const { a, b, past } of pairs) {
      const { x, y, far } = between(spots[a]!, spots[b]!, b)
      push(a, b, -(far - spots[a]!.r - spots[b]!.r - JOINED) * 0.09, x, y)
      // a line that goes through another circle would look like one of that circle
      for (let c = 0; c < n; c++) {
        if (c === a || c === b) continue
        const off = besideLine(spots[c]!, spots[a]!, spots[b]!)
        if (off === null || off.far >= spots[c]!.r + past) continue
        const by = (spots[c]!.r + past - off.far) * (0.15 + 0.35 * (1 - calm))
        dx[c]! += off.x * by
        dy[c]! += off.y * by
        for (const end of [a, b]) {
          dx[end]! -= (off.x * by) / 2
          dy[end]! -= (off.y * by) / 2
        }
      }
    }
    for (let a = 0; a < n; a++) {
      const length = Math.hypot(dx[a]!, dy[a]!)
      const by = Math.min(1, (3 + 60 * calm) / (length || 1))
      spots[a]!.x += dx[a]! * by
      spots[a]!.y += dy[a]! * by
    }
    apart(spots, round > ROUNDS * 0.6 ? 1 : 0.5)
  }
  for (let round = 0; round < 200 && apart(spots, 1); round++) {}
  return spots
}

/** How well one can read it: how large it is in its place, without lines that cross each other or go through a circle. */
function worthOf(spots: readonly Spot[], pairs: readonly Pair[], wide: number): number {
  const { left, top, right, bottom } = boxOf(spots)
  const large = 1_000 / Math.max((right - left) / wide, bottom - top, 1)
  let wrong = 0
  pairs.forEach((one, i) => {
    const [a, b] = [spots[one.a]!, spots[one.b]!]
    for (const [c, spot] of spots.entries()) {
      const off = c === one.a || c === one.b ? null : besideLine(spot, a, b)
      if (off && off.far < spot.r + 10) wrong += 0.12
    }
    for (const other of pairs.slice(i + 1)) {
      if (one.a === other.a || one.a === other.b || one.b === other.a || one.b === other.b) continue
      if (cross(a, b, spots[other.a]!, spots[other.b]!)) wrong += 0.05
    }
  })
  return large * Math.max(0.05, 1 - Math.min(wrong, 0.95) - wrong * 0.001)
}
const side = (a: Spot, b: Spot, c: Spot): number => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
const cross = (a: Spot, b: Spot, c: Spot, d: Spot): boolean => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)

/** The way from the one to the other, one unit long, and how far it is. Two at the same place get a way of their own. */
function between(a: Spot, b: Spot, index: number): { x: number; y: number; far: number } {
  const [x, y] = [b.x - a.x, b.y - a.y]
  const far = Math.hypot(x, y)
  if (far > 1e-6) return { x: x / far, y: y / far, far }
  return { x: Math.cos(index * GOLDEN), y: Math.sin(index * GOLDEN), far: 1e-6 }
}

/** How a circle lies beside a line between two others. Null: not beside it but beyond one of its ends. */
function besideLine(circle: Spot, a: Spot, b: Spot): { x: number; y: number; far: number } | null {
  const [x, y] = [b.x - a.x, b.y - a.y]
  const long = x * x + y * y
  if (long < 1) return null
  const part = ((circle.x - a.x) * x + (circle.y - a.y) * y) / long
  if (part <= 0.05 || part >= 0.95) return null
  const [ox, oy] = [circle.x - a.x - x * part, circle.y - a.y - y * part]
  const far = Math.hypot(ox, oy)
  const length = Math.sqrt(long)
  return far > 1e-6 ? { x: ox / far, y: oy / far, far } : { x: -y / length, y: x / length, far: 0 }
}

/** Moves circles away from each other that are too near. False: none was. */
function apart(spots: Spot[], by: number): boolean {
  let isMoved = false
  for (let a = 0; a < spots.length; a++) {
    for (let b = a + 1; b < spots.length; b++) {
      const { x, y, far } = between(spots[a]!, spots[b]!, b)
      const over = spots[a]!.r + spots[b]!.r + BESIDE - far
      if (over <= 0.01) continue
      isMoved = true
      const half = (over / 2) * by
      spots[a]!.x -= x * half
      spots[a]!.y -= y * half
      spots[b]!.x += x * half
      spots[b]!.y += y * half
    }
  }
  return isMoved
}

/** Of a circle, so much of it is for what lies inside: a line is around it, and its name stands above. */
const INNER = 0.88
/** Of a circle, nothing inside is larger than this, also when it is alone in there. */
const ALONE = 0.4
/** Between two that touch each other, a little of the ground is seen. */
const THIN = 0.93

/** Circles of these sizes, side by side in a circle with the middle 0 and the radius 1. `weights`: their areas. */
export function packed(weights: readonly number[]): Spot[] {
  const order = weights.map((_, index) => index).sort((a, b) => weights[b]! - weights[a]! || a - b)
  let sum = 0
  // the seeds of a sunflower: each one farther out by its own area, and a golden angle on
  const spots = order.map((index, i): Spot => {
    const area = weights[index]!
    const far = Math.sqrt((sum + (i === 0 ? 0 : area / 2)) * 1.18)
    sum += area
    return { x: far * Math.cos(i * GOLDEN), y: far * Math.sin(i * GOLDEN), r: Math.sqrt(area) }
  })
  for (let round = 0; round < 60; round++) {
    let isMoved = false
    for (let a = 0; a < spots.length; a++) {
      const one = spots[a]!
      for (let b = a + 1; b < spots.length; b++) {
        const other = spots[b]!
        const [x, y, near] = [other.x - one.x, other.y - one.y, one.r + other.r]
        if (Math.abs(x) >= near || Math.abs(y) >= near) continue
        const far = Math.hypot(x, y) || 1e-6
        if (near - far <= near * 0.01) continue
        isMoved = true
        const by = (near - far) / 2 / far
        one.x -= x * by
        one.y -= y * by
        other.x += x * by
        other.y += y * by
      }
    }
    if (!isMoved) break
  }
  const outer = Math.max(...spots.map(({ x, y, r }) => Math.hypot(x, y) + r))
  const [largest] = spots
  const scale = largest ? Math.min(1 / outer, ALONE / largest.r) : 1
  const placed: Spot[] = []
  order.forEach((index, i) => (placed[index] = { x: spots[i]!.x * scale, y: spots[i]!.y * scale, r: spots[i]!.r * scale * THIN }))
  return placed
}

/** A thing with many facts is larger, and never so much that the others beside it are dots. */
const MOST_FACTS = 9
const weightOf = ({ what, things, facts }: Circle): number => (what === 'thing' ? Math.min(Math.max(facts, 1), MOST_FACTS) : things)

/** Every circle with its place. `kinds`: where the outermost ones lie. What is inside of a circle that is not here is left out. `known` keeps what was reckoned before. */
export function placesOf(circles: readonly Circle[], kinds: ReadonlyMap<string, Spot>, known: Map<string, Spot[]> = new Map()): Map<string, Spot> {
  const inside = new Map<string, Circle[]>()
  for (const circle of circles) if (circle.inside !== null) inside.set(circle.inside, [...(inside.get(circle.inside) ?? []), circle])
  const spots = new Map<string, Spot>()
  const place = (outer: string): void => {
    const children = inside.get(outer)
    const around = spots.get(outer)
    if (!children || !around) return
    const weights = children.map(weightOf)
    const key = `${outer} ${weights.join(' ')}`
    const own = known.get(key) ?? packed(weights)
    known.set(key, own)
    children.forEach((child, i) => {
      const { x, y, r } = own[i]!
      spots.set(child.place, { x: around.x + x * around.r * INNER, y: around.y + y * around.r * INNER, r: r * around.r * INNER })
      place(child.place)
    })
  }
  for (const { place: kind, inside: outer } of circles) {
    const spot = outer === null ? kinds.get(kind) : undefined
    if (!spot) continue
    spots.set(kind, spot)
    place(kind)
  }
  return spots
}

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
/** All of them. Nothing at all is one empty point. */
export function boxOf(spots: Iterable<Spot>): Box {
  let box: Box | null = null
  for (const { x, y, r } of spots) {
    box = box ? { left: Math.min(box.left, x - r), top: Math.min(box.top, y - r), right: Math.max(box.right, x + r), bottom: Math.max(box.bottom, y + r) } : { left: x - r, top: y - r, right: x + r, bottom: y + r }
  }
  return box ?? { left: 0, top: 0, right: 0, bottom: 0 }
}
