/**
 * What is behind a piece of code on the screen, as the browser paints it: the colours that `code-colors.ts` needs to
 * keep code readable. A block of code can stand in an answer, on a page of a document or on a line that was added in a
 * difference, and each theme has its own colours there.
 *
 * Apart from `code-colors.ts`, because the part of an app that switches the theme needs only this one, without a
 * highlighter.
 */
import { useSyncExternalStore } from 'react'

let look = 0
const listeners = new Set<() => void>()

/** To be called after the colours of the page changed: code on the screen is coloured for its new background. */
export function codeSurfacesChanged(): void {
  look += 1
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const currentLook = () => look

/** Changes when the colours of the page did, for the effects that measure a background. */
export function useCodeLook(): number {
  return useSyncExternalStore(subscribe, currentLook, currentLook)
}

let pixel: CanvasRenderingContext2D | null | undefined

/**
 * The colour of these layers, the lowest one first, as `#rrggbb`: the browser paints them over each other in one pixel,
 * so every way to write a colour works and a layer can be translucent. Null without a canvas (a test, a server) and
 * where even the lowest layer lets something through.
 */
export function paintedColor(layers: readonly string[]): string | null {
  if (pixel === undefined) {
    try {
      pixel = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    } catch {
      pixel = null
    }
  }
  if (!pixel) return null
  pixel.clearRect(0, 0, 1, 1)
  for (const layer of layers) {
    // A colour that the browser cannot read leaves the one before in place
    pixel.fillStyle = 'transparent'
    pixel.fillStyle = layer
    pixel.fillRect(0, 0, 1, 1)
  }
  const [r = 0, g = 0, b = 0, a = 0] = pixel.getImageData(0, 0, 1, 1).data
  return a < 255 ? null : `#${[r, g, b].map(value => value.toString(16).padStart(2, '0')).join('')}`
}

const CLEAR = /^(?:transparent|rgba\(0, 0, 0, 0\))?$/

/** The backgrounds from `element` outwards up to the first one that lets nothing through, the lowest one first. */
function layersBehind(element: Element): string[] {
  const layers: string[] = []
  for (let node: Element | null = element; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor
    if (CLEAR.test(color)) continue
    layers.unshift(color)
    if (paintedColor([color])) return layers
  }
  // Nothing of the page itself: the window's own colour, or a picture behind it
  layers.unshift(document.documentElement.classList.contains('dark') ? '#18181b' : '#ffffff')
  return layers
}

/**
 * The background behind each of these elements, as `#rrggbb`, each colour once. Layers given in `over` are painted on
 * the background of the first element, each list for one more colour: the tints of a difference, which stand in custom
 * properties (`--diff-add`) before a line exists that has them.
 */
export function codeSurfaces(elements: ReadonlyArray<Element | null | undefined>, over: ReadonlyArray<readonly string[]> = []): string[] {
  const found = new Set<string>()
  const add = (color: string | null) => { if (color) found.add(color) }
  let first: string[] | undefined
  for (const element of elements) {
    if (!element) continue
    const layers = layersBehind(element)
    first ??= layers
    add(paintedColor(layers))
  }
  const source = elements.find(Boolean)
  if (source && first && over.length) {
    const style = getComputedStyle(source)
    for (const names of over) add(paintedColor([...first, ...names.map(name => style.getPropertyValue(name).trim())]))
  }
  return [...found]
}
