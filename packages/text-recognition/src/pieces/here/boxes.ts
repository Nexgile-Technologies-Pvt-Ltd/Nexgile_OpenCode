/** The lines of text in the map that the model for lines draws: a value for each dot that says how surely it belongs to a line. */
import type { Cut } from '../dots.ts'

/** `angle`: by how many degrees the line lies turned to the right, between -45 and 45 for one that is longer than it is high. */
export interface LineBox extends Cut {
  certainty: number
}

/** As the publisher of the model says. */
const DOT_FROM = 0.2
const BOX_FROM = 0.45
/** The model draws a line thinner than it is. */
const WIDER = 1.4
const LEAST_DOTS = 12

export function boxesIn(map: Float32Array, width: number, height: number): LineBox[] {
  const seen = new Uint8Array(width * height)
  const boxes: LineBox[] = []
  const stack: number[] = []
  for (let start = 0; start < map.length; start++) {
    if (seen[start] === 1 || map[start]! <= DOT_FROM) continue
    seen[start] = 1
    stack.push(start)
    let [dots, sum] = [0, 0]
    // of each row only its two ends can be corners
    const ends = new Map<number, [number, number]>()
    while (stack.length > 0) {
      const at = stack.pop()!
      const [x, y] = [at % width, Math.floor(at / width)]
      dots++
      sum += map[at]!
      const end = ends.get(y)
      if (!end) ends.set(y, [x, x])
      else {
        if (x < end[0]) end[0] = x
        if (x > end[1]) end[1] = x
      }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy]
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          const next = ny * width + nx
          if (seen[next] === 1 || map[next]! <= DOT_FROM) continue
          seen[next] = 1
          stack.push(next)
        }
      }
    }
    if (dots < LEAST_DOTS || sum / dots < BOX_FROM) continue
    const box = smallestBox([...ends].flatMap(([y, [from, to]]): Array<[number, number]> => [[from, y], [to + 1, y], [from, y + 1], [to + 1, y + 1]]))
    const more = (box.w * box.h * WIDER) / (2 * (box.w + box.h))
    boxes.push({ ...box, w: box.w + 2 * more, h: box.h + 2 * more, certainty: sum / dots })
  }
  return boxes
}

/** The smallest box around these places, turned as it has to be. */
export function smallestBox(places: ReadonlyArray<readonly [number, number]>): Cut {
  const hull = hullOf(places)
  let best: Cut | null = null
  for (let i = 0; i < hull.length; i++) {
    const [a, b] = [hull[i]!, hull[(i + 1) % hull.length]!]
    const turn = Math.atan2(b[1] - a[1], b[0] - a[0])
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity]
    for (const [x, y] of hull) {
      const [u, v] = [x * cos + y * sin, y * cos - x * sin]
      u0 = Math.min(u0, u)
      u1 = Math.max(u1, u)
      v0 = Math.min(v0, v)
      v1 = Math.max(v1, v)
    }
    if (best && (u1 - u0) * (v1 - v0) >= best.w * best.h) continue
    const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2]
    best = { x: u * cos - v * sin, y: u * sin + v * cos, w: u1 - u0, h: v1 - v0, angle: (turn * 180) / Math.PI }
  }
  return upright(best ?? { x: places[0]?.[0] ?? 0, y: places[0]?.[1] ?? 0, w: 0, h: 0, angle: 0 })
}

/** The same box, named by the turn that is nearest to level. */
function upright(box: Cut): Cut {
  let { w, h, angle } = box
  while (angle > 45) {
    angle -= 90
    ;[w, h] = [h, w]
  }
  while (angle <= -45) {
    angle += 90
    ;[w, h] = [h, w]
  }
  return { ...box, w, h, angle }
}

function hullOf(places: ReadonlyArray<readonly [number, number]>): Array<readonly [number, number]> {
  const sorted = [...places].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: typeof sorted) => {
    const out: typeof sorted = []
    for (const place of list) {
      while (out.length >= 2 && cross(out.at(-2)!, out.at(-1)!, place) <= 0) out.pop()
      out.push(place)
    }
    return out.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.reverse())]
}
const cross = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
