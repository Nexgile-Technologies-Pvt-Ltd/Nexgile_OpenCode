/** Draws the whole graph (KNW-5): at most 2,000 marks, as often as somebody moves it. Whatever it needs is given to it, so the same picture can go onto the screen and into a file. */
import { type Camera, onScreen, type Point, type Size } from './camera.ts'
import type { Mark, Scene, SceneCircle, SceneLine } from './scene.ts'

/** Colours as the page has them now, and its letters. */
export interface Look {
  ground: string
  text: string
  second: string
  /** A line where there are few, where there are more, and where there are very many. */
  lines: readonly [string, string, string]
  /** One that somebody points at. */
  strong: string
  accent: string
  /** Of each kind: around it and in it. The last one is for all kinds that have no colour of their own. */
  hues: Array<{ edge: string; fill: string; open: string }>
  font: string
}
export interface Marked {
  chosen: Mark | null
  pointed: Mark | null
  /** The places of a way, one after the other. */
  way: readonly string[]
  /** Where something lies over the picture, such as its buttons: no words stand there. */
  kept: readonly Rect[]
}
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

type Rgb = readonly [number, number, number]
const written = ([r, g, b]: Rgb): string => `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`
const mixed = (a: Rgb, b: Rgb, part: number): string => written([0, 1, 2].map((i) => a[i]! * part + b[i]! * (1 - part)) as unknown as Rgb)

/** The colours are those of the page, in each look of it: the light one, the dark one, and one that somebody has chosen in their system. */
export function lookOf(element: HTMLElement, hues: number): Look {
  const probe = element.ownerDocument.createElement('span')
  probe.style.forcedColorAdjust = 'none'
  element.append(probe)
  const dot = Object.assign(element.ownerDocument.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  // whatever way of writing a colour the browser has, one point of it says what it is
  const read = (name: string, on?: Rgb): Rgb => {
    probe.style.color = `var(${name})`
    if (!dot) return [0, 0, 0]
    dot.clearRect(0, 0, 1, 1)
    if (on) {
      dot.fillStyle = written(on)
      dot.fillRect(0, 0, 1, 1)
    }
    dot.fillStyle = getComputedStyle(probe).color
    dot.fillRect(0, 0, 1, 1)
    const [r, g, b] = dot.getImageData(0, 0, 1, 1).data
    return [r!, g!, b!]
  }
  const [ground, text, control] = [read('--surface-sunken'), read('--text'), read('--border-control')]
  const isDark = ground[0] + ground[1] + ground[2] < 384
  const own = [...Array.from({ length: hues }, (_, i) => read(`--figure-${i + 1}`)), control]
  const look: Look = {
    ground: written(ground), text: written(text), second: written(read('--text-secondary', ground)), lines: [mixed(control, ground, 0.75), mixed(control, ground, 0.42), mixed(control, ground, 0.22)], strong: mixed(text, ground, 0.8), accent: written(read('--accent-text')),
    hues: own.map((hue) => ({ edge: written(hue), fill: mixed(hue, ground, isDark ? 0.34 : 0.2), open: mixed(hue, ground, isDark ? 0.13 : 0.08) })), font: getComputedStyle(element).fontFamily,
  }
  probe.remove()
  return look
}

/** How a line goes on the screen: from edge to edge, with a point that bends it. Null: it is not seen. */
export interface Path {
  x1: number
  y1: number
  cx: number
  cy: number
  x2: number
  y2: number
  long: number
}
const BEND = 26
export function pathOf(line: SceneLine, camera: Camera, size: Size): Path | null {
  const [a, b] = [onScreen(camera, size, line.a), onScreen(camera, size, line.b)]
  const [ra, rb] = [line.a.r * camera.zoom, line.b.r * camera.zoom]
  if (line.from === line.to) return null
  const [x, y] = [b.x - a.x, b.y - a.y]
  const far = Math.hypot(x, y)
  if (far <= ra + rb + 2) return null
  const aside = line.bend * Math.min(BEND, far * 0.12) * 2
  const [cx, cy] = [(a.x + b.x) / 2 - (y / far) * aside, (a.y + b.y) / 2 + (x / far) * aside]
  const margin = Math.abs(aside) + 8
  if (Math.max(a.x, b.x) < -margin || Math.min(a.x, b.x) > size.width + margin || Math.max(a.y, b.y) < -margin || Math.min(a.y, b.y) > size.height + margin) return null
  const [fromA, fromB] = [Math.hypot(cx - a.x, cy - a.y), Math.hypot(cx - b.x, cy - b.y)]
  return { x1: a.x + ((cx - a.x) / fromA) * ra, y1: a.y + ((cy - a.y) / fromA) * ra, cx, cy, x2: b.x + ((cx - b.x) / fromB) * (rb + 1.5), y2: b.y + ((cy - b.y) / fromB) * (rb + 1.5), long: far - ra - rb }
}
const on = ({ x1, y1, cx, cy, x2, y2 }: Path, at: number): Point => ({ x: (1 - at) ** 2 * x1 + 2 * (1 - at) * at * cx + at ** 2 * x2, y: (1 - at) ** 2 * y1 + 2 * (1 - at) * at * cy + at ** 2 * y2 })
/** Where the facts between the things of one circle go: a round at its edge, on the side where no other line is. */
const loopOf = ({ round }: SceneLine, { x, y }: Point, r: number) => { const own = Math.max(7, r * 0.24); const far = r + own * 0.55; return { x: x + Math.cos(round) * far, y: y + Math.sin(round) * far, r: own } }
/** From here on a circle has such a round. */
const LOOPS = 16

/** In pixels: a finger or a mouse means a line that is so near. */
const NEAR = 7
/** The line at this point of the screen. */
export function lineAt({ lines, byPlace }: Scene, camera: Camera, size: Size, point: Point): SceneLine | null {
  let best: { line: SceneLine; far: number } | null = null
  for (const line of lines) {
    let far = Infinity
    const path = pathOf(line, camera, size)
    if (path) {
      const slack = NEAR + Math.abs(line.bend) * BEND
      if (point.x < Math.min(path.x1, path.x2) - slack || point.x > Math.max(path.x1, path.x2) + slack || point.y < Math.min(path.y1, path.y2) - slack || point.y > Math.max(path.y1, path.y2) + slack) continue
      let before = on(path, 0)
      for (let i = 1; i <= 16; i++) {
        const next = on(path, i / 16)
        far = Math.min(far, toStretch(point, before, next))
        before = next
      }
    } else if (line.from === line.to && !byPlace.get(line.from)?.isOpen && line.a.r * camera.zoom >= LOOPS) {
      const loop = loopOf(line, onScreen(camera, size, line.a), line.a.r * camera.zoom)
      far = Math.abs(Math.hypot(point.x - loop.x, point.y - loop.y) - loop.r)
    }
    if (far <= NEAR && (!best || far < best.far)) best = { line, far }
  }
  return best?.line ?? null
}
function toStretch(point: Point, a: Point, b: Point): number {
  const [x, y] = [b.x - a.x, b.y - a.y]
  const part = Math.min(1, Math.max(0, ((point.x - a.x) * x + (point.y - a.y) * y) / (x * x + y * y || 1)))
  return Math.hypot(point.x - a.x - x * part, point.y - a.y - y * part)
}

/** How wide words are does not change from one picture to the next. */
const widths = new Map<string, number>()
const cut = new Map<string, string>()
const KEPT = 8_000
function widthOf(ctx: CanvasRenderingContext2D, text: string): number {
  const key = `${ctx.font} ${text}`
  let width = widths.get(key)
  if (width === undefined) {
    if (widths.size > KEPT) widths.clear()
    widths.set(key, (width = ctx.measureText(text).width))
  }
  return width
}
/** As much of the text as fits. Empty: not even some letters do. */
function fitted(ctx: CanvasRenderingContext2D, text: string, most: number): string {
  if (widthOf(ctx, text) <= most) return text
  const key = `${ctx.font} ${Math.floor(most / 4)} ${text}`
  let short = cut.get(key)
  if (short === undefined) {
    const signs = [...text]
    let [fits, not] = [0, signs.length]
    while (not - fits > 1) {
      const half = (fits + not) >> 1
      if (ctx.measureText(`${signs.slice(0, half).join('')}…`).width <= Math.floor(most / 4) * 4) fits = half
      else not = half
    }
    if (cut.size > KEPT) cut.clear()
    cut.set(key, (short = fits < 2 ? '' : `${signs.slice(0, fits).join('').trimEnd()}…`))
  }
  return short
}

/** The text in at most so many lines, broken where a word ends. */
const broken = new Map<string, { lines: string[]; isCut: boolean }>()
function inLines(ctx: CanvasRenderingContext2D, text: string, most: number, count: number): { lines: string[]; isCut: boolean } {
  if (widthOf(ctx, text) <= most) return { lines: [text], isCut: false }
  const key = `${ctx.font} ${Math.floor(most / 4)} ${count} ${text}`
  let done = broken.get(key)
  if (!done) {
    const words = text.split(' ')
    let first = 0
    while (count > 1 && first < words.length - 1 && widthOf(ctx, words.slice(0, first + 1).join(' ')) <= most) first++
    const lines = (first === 0 ? [text] : [words.slice(0, first).join(' '), words.slice(first).join(' ')]).map((line) => fitted(ctx, line, most))
    if (broken.size > KEPT) broken.clear()
    broken.set(key, (done = { lines: lines.filter((line) => line !== ''), isCut: lines.some((line) => line === '' || line.endsWith('…')) }))
  }
  return done
}

const TAU = Math.PI * 2
/** So many names stand beside their circles, and so many lines have their words, before a picture is only letters. */
const [MOST_NAMES, MOST_WORDS] = [140, 36]
const widthFor = (facts: number): number => Math.min(1 + Math.log10(Math.max(facts, 1)) * 0.75, 4.5)

export function paint(ctx: CanvasRenderingContext2D, scene: Scene, camera: Camera, size: Size, look: Look, marked: Marked): void {
  const { circles, lines, byPlace } = scene
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineCap = 'round'
  const seen: Array<{ circle: SceneCircle; x: number; y: number; r: number }> = []
  for (const circle of circles) {
    const { x, y } = onScreen(camera, size, circle.spot)
    const r = circle.spot.r * camera.zoom
    if (r > 0.5 && x + r > -30 && x - r < size.width + 30 && y + r > -30 && y - r < size.height + 30) seen.push({ circle, x, y, r })
  }
  const hueOf = ({ hue }: SceneCircle) => look.hues[hue ?? look.hues.length - 1]!
  const onWay = new Set(marked.way)
  const focus = marked.pointed ?? marked.chosen
  const steps = new Set(marked.way.slice(1).flatMap((place, i) => [`${marked.way[i]} ${place}`, `${place} ${marked.way[i]}`]))
  /** What somebody points at, with whatever it is joined with, or the way that they have asked for. Everything else steps back. */
  const isMeant = ({ key, from, to }: SceneLine): boolean => (focus === null ? steps.has(`${from} ${to}`) : focus.is === 'line' ? focus.key === key : from === focus.place || to === focus.place)
  const hasMeant = lines.some(isMeant)

  // what is open lies at the bottom, the outer ones below the inner ones
  const round = (x: number, y: number, r: number): void => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, TAU)
  }
  for (const { circle, x, y, r } of seen) {
    if (!circle.isOpen) continue
    round(x, y, r)
    ctx.fillStyle = hueOf(circle).open
    ctx.fill()
  }

  const inView = new Set(seen.map(({ circle }) => circle.place))
  const drawn: Array<{ line: SceneLine; path: Path | null; isMeant: boolean }> = []
  for (const line of lines) {
    // a line that only passes by, from one end that nobody sees to another one, says nothing here
    if (!inView.has(line.from) && !inView.has(line.to)) continue
    const isLoop = line.from === line.to
    if (isLoop && (byPlace.get(line.from)!.isOpen || line.a.r * camera.zoom < LOOPS)) continue
    const path = pathOf(line, camera, size)
    if (path || isLoop) drawn.push({ line, path, isMeant: isMeant(line) })
  }
  // lines of the same look are one path, so that two thousand of them are quick. Where there are many, each one is fainter, and those that somebody means lie above
  const usual = hasMeant ? 2 : drawn.length > 220 ? 2 : drawn.length > 50 ? 1 : 0
  for (const isMeantNow of [false, true]) {
    const paths = new Map<number, { line: Path2D; heads: Path2D }>()
    for (const { line, path, isMeant: isThis } of drawn) {
      if (isThis !== isMeantNow) continue
      const width = Math.round(widthFor(line.facts) * (isThis || usual === 0 ? 1 : 0.6) * 2) / 2
      const { line: stroke, heads } = paths.get(width) ?? paths.set(width, { line: new Path2D(), heads: new Path2D() }).get(width)!
      if (path) {
        stroke.moveTo(path.x1, path.y1)
        stroke.quadraticCurveTo(path.cx, path.cy, path.x2, path.y2)
        if (path.long > 34) headAt(heads, path, 4 + width)
      } else {
        const loop = loopOf(line, onScreen(camera, size, line.a), line.a.r * camera.zoom)
        stroke.moveTo(loop.x + loop.r, loop.y)
        stroke.arc(loop.x, loop.y, loop.r, 0, TAU)
      }
    }
    ctx.strokeStyle = ctx.fillStyle = isMeantNow ? look.strong : look.lines[usual]!
    for (const [width, { line, heads }] of paths) {
      ctx.lineWidth = width
      ctx.stroke(line)
      ctx.fill(heads)
    }
  }
  for (const { circle, x, y, r } of seen) {
    if (!circle.isOpen) continue
    round(x, y, r)
    ctx.strokeStyle = hueOf(circle).edge
    ctx.lineWidth = 1
    ctx.stroke()
  }
  if (marked.way.length > 1) {
    ctx.strokeStyle = look.accent
    ctx.lineWidth = 3.5
    ctx.beginPath()
    for (let i = 1; i < marked.way.length; i++) {
      const [a, b] = [byPlace.get(marked.way[i - 1]!), byPlace.get(marked.way[i]!)]
      if (!a || !b || a === b) continue
      const [from, to] = [onScreen(camera, size, a.spot), onScreen(camera, size, b.spot)]
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(to.x, to.y)
    }
    ctx.stroke()
  }

  const taken: Rect[] = [...marked.kept]
  const isFree = ({ x, y, width, height }: Rect): boolean => taken.every((other) => x >= other.x + other.width || other.x >= x + width || y >= other.y + other.height || other.y >= y + height)
  const isMarked = (place: string): boolean => onWay.has(place) || (marked.chosen?.is === 'circle' && marked.chosen.place === place) || (marked.pointed?.is === 'circle' && marked.pointed.place === place)
  const closed = seen.filter(({ circle }) => !circle.isOpen)
  for (const { circle, x, y, r } of closed) {
    round(x, y, r)
    ctx.fillStyle = hueOf(circle).fill
    ctx.fill()
    ctx.strokeStyle = onWay.has(circle.place) ? look.accent : hueOf(circle).edge
    ctx.lineWidth = onWay.has(circle.place) ? 3 : r < 4 ? 0.75 : 1.25
    ctx.stroke()
  }
  for (const mark of [marked.chosen, marked.pointed]) {
    const circle = mark?.is === 'circle' ? byPlace.get(mark.place) : undefined
    if (!circle) continue
    const { x, y } = onScreen(camera, size, circle.spot)
    round(x, y, circle.spot.r * camera.zoom + 4)
    ctx.strokeStyle = mark === marked.chosen ? look.accent : look.strong
    ctx.lineWidth = mark === marked.chosen ? 3 : 2
    ctx.stroke()
  }

  // names in the circles, the ones of what somebody has marked and the large ones first
  closed.sort((a, b) => Number(isMarked(b.circle.place)) - Number(isMarked(a.circle.place)) || b.r - a.r)
  let names = 0
  for (const { circle, x, y, r } of closed) {
    const isThing = circle.what === 'thing'
    if (r >= 21) {
      const weight = isThing ? 500 : 650
      let letters = Math.round(Math.min(Math.max(r * 0.27, 11), isThing ? 13 : 17))
      ctx.font = `${weight} ${letters}px ${look.font}`
      // rather smaller letters than fewer, and rather two lines than letters that nobody reads
      while (letters > 11 && inLines(ctx, circle.short, r * 1.7, 2).isCut) ctx.font = `${weight} ${--letters}px ${look.font}`
      const { lines: rows, isCut } = inLines(ctx, circle.short, r * 1.7, r >= 24 ? 2 : 1)
      // the name of a kind is never cut off: it stands below its circle, where it does not fit into it
      if (rows.length > 0 && (!isCut || circle.inside !== null)) {
        const all = !isThing && r >= 27 && (rows.length === 1 || r >= 36) ? [...rows, circle.number] : rows
        const high = letters * 1.22
        ctx.fillStyle = look.text
        all.forEach((row, i) => {
          if (i === rows.length) ctx.font = `400 ${letters}px ${look.font}`
          ctx.fillText(row, x, y + (i - (all.length - 1) / 2) * high)
        })
        continue
      }
    }
    if (names >= MOST_NAMES || (r < 6 && !isMarked(circle.place) && circle.inside !== null)) continue
    ctx.font = `${isThing ? 500 : 650} 12px ${look.font}`
    const name = fitted(ctx, isThing ? circle.short : `${circle.short} ${circle.number}`, isMarked(circle.place) || circle.inside === null ? 220 : 130)
    const width = widthOf(ctx, name)
    const box = { x: x - width / 2 - 3, y: y + r + 3, width: width + 6, height: 16 }
    if (!isMarked(circle.place) && (!isFree(box) || closed.some((other) => other.circle !== circle && other.r > 5 && overlaps(other, box)))) continue
    taken.push(box)
    names++
    ground(ctx, look, box)
    ctx.fillStyle = look.text
    ctx.fillText(name, x, box.y + 8)
  }

  // the name of an open one stands at its upper edge
  for (const { circle, x, y, r } of seen) {
    if (!circle.isOpen || r < 48 || y - r < 0) continue
    ctx.font = `650 13px ${look.font}`
    const name = fitted(ctx, `${circle.title} ${circle.number}`, Math.max(90, r))
    const width = widthOf(ctx, name)
    const box = { x: x - width / 2 - 5, y: y - r - 9, width: width + 10, height: 18 }
    if (!isFree(box)) continue
    taken.push(box)
    ground(ctx, look, box)
    ctx.fillStyle = look.text
    ctx.fillText(name, x, box.y + 9)
  }

  // the words of the lines, where there is room for them
  let words = 0
  const outer = closed.filter(({ r }) => r > 5)
  for (const isFirst of [true, false]) {
    for (const { line, path, isMeant: isThis } of drawn) {
      if (words >= MOST_WORDS) break
      if (isThis !== isFirst || (!isFirst && hasMeant)) continue
      ctx.font = `${isFirst ? 550 : 400} 12px ${look.font}`
      const text = `${line.words} ${line.number}`
      const width = widthOf(ctx, text)
      const spots = path ? placesFor(path, width) : loopWords(loopOf(line, onScreen(camera, size, line.a), line.a.r * camera.zoom), width)
      for (const spot of spots) {
        const box = { x: spot.x - width / 2 - 4, y: spot.y - 9, width: width + 8, height: 18 }
        if (box.x < 2 || box.x + box.width > size.width - 2 || box.y < 2 || box.y + box.height > size.height - 2 || !isFree(box) || outer.some((circle) => overlaps(circle, box))) continue
        taken.push(box)
        words++
        ground(ctx, look, box)
        ctx.fillStyle = isFirst ? look.text : look.second
        ctx.fillText(text, spot.x, spot.y)
        break
      }
    }
  }
}

/** Where the words of a line can stand: on it, and beside it where two lines are too near each other. */
function placesFor(path: Path, width: number): Point[] {
  const along = [0.5, 0.4, 0.6, 0.3, 0.7].map((at) => on(path, at))
  return [...along, ...along.flatMap(({ x, y }) => [{ x: x + width / 2 + 9, y }, { x: x - width / 2 - 9, y }])]
}
const loopWords = ({ x, y, r }: { x: number; y: number; r: number }, width: number): Point[] => [{ x: x + r + 6 + width / 2, y }, { x: x - r - 6 - width / 2, y }, { x, y: y - r - 12 }, { x, y: y + r + 12 }]
const overlaps = ({ x, y, r }: { x: number; y: number; r: number }, box: Rect): boolean => Math.hypot(x - Math.min(Math.max(x, box.x), box.x + box.width), y - Math.min(Math.max(y, box.y), box.y + box.height)) < r
function ground(ctx: CanvasRenderingContext2D, look: Look, { x, y, width, height }: Rect): void {
  ctx.globalAlpha = 0.86
  ctx.fillStyle = look.ground
  ctx.fillRect(x, y, width, height)
  ctx.globalAlpha = 1
}
/** Which way round a line is read. */
function headAt(heads: Path2D, { cx, cy, x2, y2 }: Path, long: number): void {
  const far = Math.hypot(x2 - cx, y2 - cy) || 1
  const [x, y] = [(x2 - cx) / far, (y2 - cy) / far]
  heads.moveTo(x2, y2)
  heads.lineTo(x2 - x * long - y * long * 0.5, y2 - y * long + x * long * 0.5)
  heads.lineTo(x2 - x * long + y * long * 0.5, y2 - y * long - x * long * 0.5)
  heads.closePath()
}
