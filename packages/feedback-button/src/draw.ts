/**
 * A picture of what the window shows, drawn from the page itself: boxes, borders, texts, fields, images and icons, in the
 * order in which they lie above each other. It is a likeness, not a photograph: shadows, pseudo-elements and pictures behind
 * a text are left out, and an image of another address, which a script may not read, is a grey box.
 *
 * It asks the network for nothing, needs nothing of the page's content policy, and what is secret is never drawn, not even
 * to be covered afterwards.
 */
import { GAP, type Secrets } from './secrets.ts'

type Pen = CanvasRenderingContext2D
const CLEAR = /^(?:transparent|rgba\(\d+, \d+, \d+, 0\))$/
const GREY = '#9aa5a3'
const NOT_A_GAP = new RegExp(`[^${GAP}]+`, 'g')
export const MOST_PIXELS = 6_000_000

/** Whether the canvas stays readable with this in it. */
function canBeRead(image: CanvasImageSource): boolean {
  try {
    const probe = document.createElement('canvas')
    probe.width = probe.height = 1
    const pen = probe.getContext('2d')!
    pen.drawImage(image, 0, 0, 1, 1)
    pen.getImageData(0, 0, 1, 1)
    return true
  } catch {
    return false
  }
}

/** The children as they are shown: of the shadow root, and in a slot what was put into it. */
function childrenOf(element: Element): Node[] {
  if (element.shadowRoot) return Array.from(element.shadowRoot.childNodes)
  const slotted = element instanceof HTMLSlotElement ? element.assignedNodes() : []
  return slotted.length ? slotted : Array.from(element.childNodes)
}

interface Layer {
  order: number
  paint(): void
}

export function drawPage(secrets: Secrets, ours: (element: Element) => boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const scale = Math.min(Math.max(devicePixelRatio, 1), 2, Math.sqrt(MOST_PIXELS / (innerWidth * innerHeight)))
  canvas.width = Math.round(innerWidth * scale)
  canvas.height = Math.round(innerHeight * scale)
  const pen = canvas.getContext('2d')!
  const range = document.createRange()

  /** One text, a line at a time: a part that stands on several lines is halved, at a space when there is one. */
  const drawText = (node: Text, style: CSSStyleDeclaration) => {
    const data = secrets.texts.get(node) ?? node.data
    const keepsSpaces = /^(?:pre|break)/.test(style.whiteSpace)
    pen.font = style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    pen.fillStyle = style.color
    pen.direction = style.direction as CanvasDirection
    pen.textAlign = 'left'
    if ('letterSpacing' in pen) pen.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
    const part = (from: number, to: number) => {
      while (from < to && /\s/.test(data[from]!)) from++
      if (from >= to) return
      range.setStart(node, from)
      range.setEnd(node, to)
      const rects = range.getClientRects()
      const box = rects[0]
      if (!box) return
      if (rects.length > 1 && to - from > 1) {
        const middle = (from + to) >> 1
        let cut = data.lastIndexOf(' ', middle)
        if (cut <= from) cut = data.indexOf(' ', middle)
        if (cut <= from || cut >= to - 1) cut = /[\uDC00-\uDFFF]/.test(data[middle]!) && middle - 1 > from ? middle - 1 : middle
        part(from, cut)
        part(cut, to)
        return
      }
      if (box.y > innerHeight || box.y + box.height < 0 || !box.width) return
      let words = data.slice(from, to)
      if (!keepsSpaces) words = words.replace(/\s+/g, ' ')
      if (style.textTransform === 'uppercase') words = words.toUpperCase()
      else if (style.textTransform === 'lowercase') words = words.toLowerCase()
      else if (style.textTransform === 'capitalize') words = words.replace(/(^|\s)\S/g, (first) => first.toUpperCase())
      const { fontBoundingBoxAscent: up = box.height * 0.8, fontBoundingBoxDescent: down = box.height * 0.2 } = pen.measureText(words)
      pen.fillText(words, box.x, box.y + (box.height - up - down) / 2 + up, box.width + 1)
      if (/underline|line-through/.test(style.textDecorationLine)) pen.fillRect(box.x, box.y + (style.textDecorationLine === 'underline' ? (box.height + up - down) / 2 + 2 : box.height / 2), box.width, 1)
    }
    for (const run of data.matchAll(NOT_A_GAP)) part(run.index, run.index + run[0].length)
  }

  const outline = (box: DOMRect, style: CSSStyleDeclaration) => {
    const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, box.width / 2, box.height / 2)
    pen.beginPath()
    if (radius && pen.roundRect) pen.roundRect(box.x, box.y, box.width, box.height, style.borderTopLeftRadius.includes('%') ? Math.min(box.width, box.height) / 2 : radius)
    else pen.rect(box.x, box.y, box.width, box.height)
  }

  const drawBox = (box: DOMRect, style: CSSStyleDeclaration) => {
    // of a gradient its first colour, of a picture grey: a white text on it stays readable
    const fill = !CLEAR.test(style.backgroundColor) ? style.backgroundColor : /url\(/.test(style.backgroundImage) ? GREY : /(?:rgba?|color|oklch|oklab|lab|lch)\([^)]*\)/.exec(style.backgroundImage)?.[0]
    if (fill && style.webkitBackgroundClip !== 'text') {
      outline(box, style)
      pen.fillStyle = fill
      pen.fill()
    }
    const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map((side) => ({ width: style[`border${side}Style`] === 'none' ? 0 : parseFloat(style[`border${side}Width`]) || 0, color: style[`border${side}Color`] }))
    const [top, right, bottom, left] = sides as [(typeof sides)[0], (typeof sides)[0], (typeof sides)[0], (typeof sides)[0]]
    if (top.width && sides.every((side) => side.width === top.width && side.color === top.color)) {
      const half = top.width / 2
      outline(new DOMRect(box.x + half, box.y + half, Math.max(0, box.width - top.width), Math.max(0, box.height - top.width)), style)
      pen.strokeStyle = top.color
      pen.lineWidth = top.width
      pen.stroke()
      return
    }
    const side = (x: number, y: number, width: number, height: number, color: string) => {
      if (width <= 0 || height <= 0 || CLEAR.test(color)) return
      pen.fillStyle = color
      pen.fillRect(x, y, width, height)
    }
    side(box.x, box.y, box.width, top.width, top.color)
    side(box.x, box.y + box.height - bottom.width, box.width, bottom.width, bottom.color)
    side(box.x, box.y, left.width, box.height, left.color)
    side(box.x + box.width - right.width, box.y, right.width, box.height, right.color)
  }

  /** What stands in a field: its words, a tick, a dot. */
  const drawField = (field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, box: DOMRect, style: CSSStyleDeclaration) => {
    const inner = { x: box.x + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth), y: box.y + parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth) }
    if (/^(?:checkbox|radio)$/.test(field.type)) {
      const isOn = (field as HTMLInputElement).checked
      pen.beginPath()
      if (field.type === 'radio') pen.arc(box.x + box.width / 2, box.y + box.height / 2, box.width / 2 - 1, 0, 7)
      else pen.rect(box.x + 1, box.y + 1, box.width - 2, box.height - 2)
      pen.strokeStyle = pen.fillStyle = isOn ? '#0b57d0' : GREY
      pen.lineWidth = 1.5
      if (isOn) pen.fill()
      pen.stroke()
      return
    }
    if (/^(?:range|color|file|image|hidden)$/.test(field.type)) return
    const words = field instanceof HTMLSelectElement ? field.selectedOptions[0]?.text : field.value || ('placeholder' in field ? field.placeholder : '')
    if (!words) return
    outline(box, style)
    pen.clip()
    pen.font = style.font || `${style.fontSize} ${style.fontFamily}`
    pen.fillStyle = style.color
    pen.direction = style.direction as CanvasDirection
    pen.textAlign = style.direction === 'rtl' ? 'right' : 'left'
    if (!(field as HTMLInputElement).value) pen.globalAlpha *= 0.6
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2
    const room = Math.max(1, box.width - 2 * (inner.x - box.x))
    const x = style.direction === 'rtl' ? box.x + box.width - (inner.x - box.x) : inner.x
    if (!(field instanceof HTMLTextAreaElement)) {
      pen.textBaseline = 'middle'
      if (/^(?:button|submit|reset)$/.test(field.type)) {
        pen.textAlign = 'center'
        pen.fillText(words, box.x + box.width / 2, box.y + box.height / 2)
      } else pen.fillText(words, x, box.y + box.height / 2)
      return
    }
    pen.textBaseline = 'top'
    let y = inner.y - field.scrollTop + (line - parseFloat(style.fontSize)) / 2
    for (const paragraph of words.split('\n')) {
      let row = ''
      for (const word of paragraph.split(' ')) {
        const longer = row ? `${row} ${word}` : word
        if (row && pen.measureText(longer).width > room) {
          pen.fillText(row, x, y, room)
          y += line
          row = word
        } else row = longer
      }
      pen.fillText(row, x, y, room)
      y += line
    }
  }

  const drawImage = (image: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, box: DOMRect, style: CSSStyleDeclaration) => {
    const width = 'naturalWidth' in image ? image.naturalWidth : 'videoWidth' in image ? image.videoWidth : image.width
    const height = 'naturalHeight' in image ? image.naturalHeight : 'videoHeight' in image ? image.videoHeight : image.height
    if (!width || !height) return
    if (!canBeRead(image)) {
      pen.fillStyle = GREY
      pen.fillRect(box.x, box.y, box.width, box.height)
      return
    }
    const fit = style.objectFit
    const by = fit === 'contain' || fit === 'scale-down' ? Math.min(box.width / width, box.height / height) : fit === 'cover' ? Math.max(box.width / width, box.height / height) : 0
    const [w, h] = by ? [width * by, height * by] : [box.width, box.height]
    outline(box, style)
    pen.clip()
    pen.drawImage(image, box.x + (box.width - w) / 2, box.y + (box.height - h) / 2, w, h)
  }

  /** An icon: its shapes with the place, colour and width the page gives them. */
  const drawShapes = (shape: SVGElement) => {
    if (shape instanceof SVGUseElement) return
    if (shape instanceof SVGGeometryElement) {
      const at = shape.getScreenCTM()
      const style = getComputedStyle(shape)
      if (!at || style.visibility !== 'visible') return
      pen.save()
      pen.transform(at.a, at.b, at.c, at.d, at.e, at.f)
      const number = (name: string) => (shape as unknown as Record<string, SVGAnimatedLength | undefined>)[name]?.baseVal.value ?? 0
      const path = new Path2D(shape instanceof SVGPathElement ? shape.getAttribute('d') ?? '' : '')
      if (shape instanceof SVGRectElement) path.rect(number('x'), number('y'), number('width'), number('height'))
      else if (shape instanceof SVGCircleElement) path.arc(number('cx'), number('cy'), number('r'), 0, 7)
      else if (shape instanceof SVGEllipseElement) path.ellipse(number('cx'), number('cy'), number('rx'), number('ry'), 0, 0, 7)
      else if (shape instanceof SVGLineElement) {
        path.moveTo(number('x1'), number('y1'))
        path.lineTo(number('x2'), number('y2'))
      } else if (shape instanceof SVGPolylineElement || shape instanceof SVGPolygonElement) {
        for (const point of Array.from(shape.points)) path.lineTo(point.x, point.y)
        if (shape instanceof SVGPolygonElement) path.closePath()
      }
      if (style.fill !== 'none') {
        pen.fillStyle = style.fill
        pen.fill(path, style.fillRule as CanvasFillRule)
      }
      if (style.stroke !== 'none') {
        pen.strokeStyle = style.stroke
        pen.lineWidth = parseFloat(style.strokeWidth) || 1
        pen.lineCap = style.strokeLinecap as CanvasLineCap
        pen.lineJoin = style.strokeLinejoin as CanvasLineJoin
        pen.stroke(path)
      }
      pen.restore()
    }
    for (const child of Array.from(shape.children)) drawShapes(child as SVGElement)
  }

  const inOrder = (layers: Layer[]) => layers.sort((a, b) => a.order - b.order).forEach((layer) => layer.paint())

  /**
   * An element with all that is in it. `clips` are the boxes outside which nothing of it is seen. What is positioned lies
   * above what is not (`after`), and what has a z-index above that (`above`, of the nearest element that keeps its own order).
   */
  const draw = (element: Element, opacity: number, clips: DOMRect[], after: Layer[], above: Layer[]) => {
    if (ours(element) || secrets.elements.has(element)) return
    const style = getComputedStyle(element)
    const alpha = opacity * Number(style.opacity)
    if (style.display === 'none' || !alpha || (style.display !== 'contents' && element.checkVisibility && !element.checkVisibility())) return
    const outside = style.position === 'fixed' ? [] : clips
    const isLayer = style.zIndex !== 'auto'
    const paint = () => {
      const box = element.getBoundingClientRect()
      const isInside = box.x < innerWidth && box.y < innerHeight && box.x + box.width > 0 && box.y + box.height > 0
      const cutsOff = style.overflowX !== 'visible' && element !== document.body && element !== document.documentElement
      if (cutsOff && !isInside) return
      const isSeen = style.visibility === 'visible'
      if (isInside && isSeen) {
        within(outside, alpha, () => {
          for (const rect of Array.from(style.display === 'inline' ? element.getClientRects() : [box])) drawBox(rect as DOMRect, style)
          if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) drawField(element, box, style)
          else if (element instanceof HTMLImageElement || element instanceof HTMLCanvasElement || element instanceof HTMLVideoElement) drawImage(element, box, style)
          else if (element instanceof SVGSVGElement) drawShapes(element)
        })
      }
      if (element instanceof SVGElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) return
      const inner = cutsOff ? [...outside, box] : outside
      const mine: Layer[] = []
      const higher: Layer[] = isLayer ? [] : above
      for (const child of childrenOf(element)) {
        if (child instanceof Element) draw(child, alpha, inner, mine, higher)
        else if (child instanceof Text && isSeen && child.data.trim()) within(inner, alpha, () => drawText(child, style))
      }
      inOrder(mine)
      if (isLayer) inOrder(higher)
    }
    const order = Number(style.zIndex) || 0
    if (isOpenOnTop(element)) top.push({ order: 0, paint })
    else if (order > 0) above.push({ order, paint })
    else if (style.position !== 'static' && order === 0) after.push({ order, paint })
    else paint()
  }
  const within = (clips: DOMRect[], alpha: number, work: () => void) => {
    pen.save()
    for (const clip of clips) {
      pen.beginPath()
      pen.rect(clip.x, clip.y, clip.width, clip.height)
      pen.clip()
    }
    pen.globalAlpha = alpha
    pen.textBaseline = 'alphabetic'
    work()
    pen.restore()
  }
  /** Open dialogs and popovers: above everything else. */
  const top: Layer[] = []

  pen.scale(scale, scale)
  const page = [document.documentElement, document.body].map((element) => element && getComputedStyle(element).backgroundColor).find((color) => color && !CLEAR.test(color))
  pen.fillStyle = page || '#fff'
  pen.fillRect(0, 0, innerWidth, innerHeight)
  const after: Layer[] = []
  const above: Layer[] = []
  draw(document.documentElement, 1, [], after, above)
  for (const layers of [after, above, top]) inOrder(layers)
  return canvas
}

function isOpenOnTop(element: Element): boolean {
  try {
    return element.matches(':modal') || element.matches(':popover-open')
  } catch {
    // an older browser does not know the second one, so no popover is open there
    return false
  }
}
