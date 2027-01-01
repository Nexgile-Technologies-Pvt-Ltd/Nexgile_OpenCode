/** The shapes of the map on a canvas, and the colours that the page has now (GRF-1). */
import { ICONS, type IconName } from './icons.ts'
import { isFromRight, type MapLook, type Measure, type Shape } from './shapes.ts'

const paths = new Map<string, Path2D>()
function signOf(name: IconName): Path2D {
  const there = paths.get(name)
  if (there) return there
  const path = new Path2D(ICONS[name].join(' '))
  paths.set(name, path)
  return path
}

export const fontOf = (size: number, weight: number, font: string): string => `${weight} ${size}px ${font}`

/** How wide a text is, asked once for each text: the same ones come again in every picture. */
export function measureWith(font: string): Measure {
  const ctx = document.createElement('canvas').getContext('2d')
  const known = new Map<string, number>()
  return (text, size, weight) => {
    if (!ctx) return text.length * size * 0.6
    // letters grow evenly, so one size is enough
    const name = `${weight} ${text}`
    let width = known.get(name)
    if (width === undefined) {
      if (known.size > 20_000) known.clear()
      ctx.font = fontOf(100, weight, font)
      width = ctx.measureText(text).width / 100
      known.set(name, width)
    }
    return width * size
  }
}

export function draw(ctx: CanvasRenderingContext2D, shapes: readonly Shape[], { width, height }: { width: number; height: number }, font: string): void {
  ctx.textBaseline = 'middle'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  let dash: readonly number[] | undefined
  const dashed = (next: readonly number[] | undefined): void => {
    if (next === dash) return
    dash = next
    ctx.setLineDash((next as number[] | undefined) ?? [])
  }
  for (const shape of shapes) {
    switch (shape.is) {
      case 'dots':
        ctx.fillStyle = shape.fill
        for (let x = shape.x; x < width; x += shape.gap) for (let y = shape.y; y < height; y += shape.gap) ctx.fillRect(x - 0.6, y - 0.6, 1.2, 1.2)
        break
      case 'rect':
        ctx.beginPath()
        ctx.roundRect(shape.x, shape.y, shape.width, shape.height, Math.min(shape.r, shape.width / 2, shape.height / 2))
        if (shape.fill) {
          ctx.fillStyle = shape.fill
          ctx.fill()
        }
        if (shape.stroke) {
          dashed(shape.dash)
          ctx.strokeStyle = shape.stroke
          ctx.lineWidth = shape.wide ?? 1
          ctx.stroke()
        }
        break
      case 'line': {
        const [from, middle, to] = shape.points
        dashed(shape.dash)
        ctx.beginPath()
        ctx.moveTo(from.x, from.y)
        ctx.quadraticCurveTo(middle.x, middle.y, to.x, to.y)
        ctx.strokeStyle = shape.stroke
        ctx.lineWidth = shape.wide
        ctx.stroke()
        break
      }
      case 'head': {
        const { at, angle, size } = shape
        ctx.beginPath()
        ctx.moveTo(at.x, at.y)
        for (const side of [-0.42, 0.42]) ctx.lineTo(at.x - size * Math.cos(angle + side), at.y - size * Math.sin(angle + side))
        ctx.closePath()
        ctx.fillStyle = shape.fill
        ctx.fill()
        break
      }
      case 'text':
        ctx.font = fontOf(shape.size, shape.weight, font)
        ctx.textAlign = shape.align
        ctx.direction = isFromRight(shape.text) ? 'rtl' : 'ltr'
        ctx.fillStyle = shape.fill
        ctx.fillText(shape.text, shape.x, shape.y)
        break
      case 'icon':
        dashed(undefined)
        ctx.save()
        ctx.translate(shape.x, shape.y)
        ctx.scale(shape.size / 24, shape.size / 24)
        ctx.strokeStyle = shape.stroke
        ctx.lineWidth = 2
        ctx.stroke(signOf(shape.name))
        ctx.restore()
        break
    }
  }
  dashed(undefined)
  ctx.direction = 'ltr'
}

/** What each colour of the map is on the page. The same names as in `packages/ui`. */
const TOKENS: Record<Exclude<keyof MapLook, 'font' | 'hues'>, string> = {
  ground: '--surface-sunken', dot: '--border-strong', box: '--surface-raised', edge: '--border-control', text: '--text', second: '--text-secondary', accent: '--accent-text', glow: '--accent-tint-strong',
  draft: '--info-solid', draftText: '--info-text', outdated: '--destructive-solid', outdatedText: '--destructive-text', group: '--accent-tint', groupEdge: '--border',
}
/** The colours for what somebody tells apart, as in the figures of an answer. */
const HUES = ['--figure-1', '--figure-2', '--figure-3', '--figure-4', '--figure-5', '--figure-6'] as const
/** The colours and letters that the page has at this element, now: light, dark, or what somebody chose in their system. */
export function mapLookOf(element: HTMLElement): MapLook {
  const probe = document.createElement('span')
  probe.style.forcedColorAdjust = 'none'
  element.append(probe)
  const dot = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  // whatever way of writing a colour the browser has, one point of it says what it is, on the ground where it lies
  const read = (name: string, on?: string): string => {
    probe.style.color = `var(${name})`
    if (!dot) return getComputedStyle(probe).color
    dot.clearRect(0, 0, 1, 1)
    if (on) {
      dot.fillStyle = on
      dot.fillRect(0, 0, 1, 1)
    }
    dot.fillStyle = getComputedStyle(probe).color
    dot.fillRect(0, 0, 1, 1)
    const [r, g, b] = dot.getImageData(0, 0, 1, 1).data
    return `rgb(${r}, ${g}, ${b})`
  }
  const ground = read(TOKENS.ground)
  const look = Object.fromEntries(Object.entries(TOKENS).map(([name, token]) => [name, name === 'ground' ? ground : read(token, ground)])) as Record<keyof typeof TOKENS, string>
  const hues = HUES.map((token) => read(token, ground))
  const { fontFamily } = getComputedStyle(element)
  probe.remove()
  return { ...look, hues, font: fontFamily }
}
