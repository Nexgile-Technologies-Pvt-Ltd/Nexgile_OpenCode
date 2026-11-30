/**
 * The kit fonts a deck or design draws with (ART-55, #292), carried inside its SVG.
 *
 * A frame is shown as an <img> of its SVG, and an SVG image loads nothing: a face it names that the
 * system does not have falls back to Arial. So the faces from the bundled kit that the canvas names
 * (its theme's text and display faces, and any element's own) are read once from `kit:fonts/…`,
 * turned into `@font-face` rules with data: URLs, and put in each frame's `<style>`
 * (`RenderOptions.fontFaceCss`). Only the upright file of each family is carried: the canvas draws
 * no italic titles, and every face is variable, so one file covers each weight.
 *
 * Reading is async and cached for the app's life. `canvasFontCss` is the synchronous view of what
 * is loaded so far: a frame drawn before its fonts arrive falls back, and is drawn again when
 * `loadCanvasFonts` resolves (`useCanvasFonts` in CanvasViews). A family that cannot be read (no
 * kit, an export window without the protocol) stays on its fallback stack.
 *
 * Browser-safe; `fetch` is the only I/O, and the caller can pass its own.
 */

import { DESIGN_KIT_FONT_FILES } from '@nexgile/shared/artifacts/design-styles'
import { artifactDocumentKitUrl } from '@nexgile/shared/artifacts/frame-policy'
import type { CompiledCanvas } from './canvas-spec'

export type FontFileReader = (file: string) => Promise<ArrayBuffer>

const defaultReader: FontFileReader = async file => {
  // `kit:fonts/…` in the desktop app, the frames origin's kit in the web (WEB-13)
  const response = await fetch(artifactDocumentKitUrl(`fonts/${file}`))
  if (!response.ok) throw new Error(`kit:fonts/${file}: ${response.status}`)
  return response.arrayBuffer()
}

/** family → its @font-face rule, once read */
const loaded = new Map<string, string>()
/** family → the read in flight (or done) */
const pending = new Map<string, Promise<void>>()

/** The first family name of a font stack, unquoted. */
function firstFamily(stack: string | undefined): string | undefined {
  return stack?.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '') || undefined
}

/** The kit families the canvas names, in a stable order. */
export function canvasFontFamilies(canvas: CompiledCanvas): string[] {
  const names = new Set<string>()
  const add = (stack: string | undefined) => {
    const family = firstFamily(stack)
    if (family && DESIGN_KIT_FONT_FILES[family]) names.add(family)
  }
  add(canvas.theme.fontFamily)
  add(canvas.theme.displayFont)
  for (const frame of canvas.frames) {
    for (const el of frame.elements) {
      if ((el.type === 'text' || el.type === 'shape') && el.fontFamily) add(el.fontFamily)
    }
  }
  return [...names].sort()
}

function base64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes)
  let binary = ''
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode(...view.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** The @font-face rule of one family's upright file, its bytes inline. */
export function fontFaceRule(family: string, weight: string, bytes: ArrayBuffer): string {
  return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};src:url(data:font/woff2;base64,${base64(bytes)}) format("woff2")}`
}

/** What is loaded so far of the canvas's kit fonts, as CSS ('' while nothing is). */
export function canvasFontCss(canvas: CompiledCanvas): string {
  return canvasFontFamilies(canvas).map(family => loaded.get(family) ?? '').join('')
}

/** Reads the canvas's kit fonts (each family once per app) and returns their CSS. Never throws. */
export async function loadCanvasFonts(canvas: CompiledCanvas, read: FontFileReader = defaultReader): Promise<string> {
  await Promise.all(
    canvasFontFamilies(canvas).map(family => {
      let job = pending.get(family)
      if (!job) {
        const file = DESIGN_KIT_FONT_FILES[family]!.find(([, style]) => style === 'normal')
        job = file
          ? read(file[0]).then(
              bytes => void loaded.set(family, fontFaceRule(family, file[2], bytes)),
              () => {
                // Not readable here: allow a later try (another window may have the protocol)
                pending.delete(family)
              },
            )
          : Promise.resolve()
        pending.set(family, job)
      }
      return job
    }),
  )
  return canvasFontCss(canvas)
}

/** True when every kit font the canvas names is loaded. */
export function canvasFontsReady(canvas: CompiledCanvas): boolean {
  return canvasFontFamilies(canvas).every(family => loaded.has(family))
}

/** For tests: forget what was read. */
export function resetCanvasFontsForTests(): void {
  loaded.clear()
  pending.clear()
}
