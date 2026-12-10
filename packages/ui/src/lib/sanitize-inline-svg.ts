/**
 * SVG text that is put into the page as markup (WEB-10 step 7, shared by the desktop and the web).
 *
 * Two kinds of SVG reach `dangerouslySetInnerHTML`: source and skill icons (`icon-cache.ts`), which
 * in the cloud come from the connected repository, and Mermaid diagrams (`MarkdownMermaidBlock`,
 * `MermaidPreviewOverlay`), whose labels come from a chat answer or a document. Both go through here
 * (`beautiful-mermaid` escapes HTML in a label today; this holds if it stops).
 *
 * DOMPurify with its SVG profiles (`svg`, `svgFilters`): only SVG elements and attributes, no
 * `script`, no `foreignObject` (so no HTML inside the picture), no `on*` attribute, no `javascript:`
 * or other script URL, no animation of an `href`. Its own instance, so the hook below never reaches
 * the copy `mermaid` uses. Two choices on top of the profile:
 *
 * - `<use>` stays (icons drawn from `<defs>` need it) but only with a reference to the same file
 *   (`#id`); any other `href` on it is removed, so it cannot load another file.
 * - The result is the first `<svg>` element alone: text or anything around it is dropped, and input
 *   that has no `<svg>` gives `''`.
 *
 * Without a DOM (a test or a script that has no `window`) DOMPurify cannot run, and this returns
 * `''`, never the input.
 */
import DOMPurify, { type Config, type DOMPurify as Purifier } from 'dompurify'

export interface InlineSvgOptions {
  /**
   * Remove `width` and `height` from the root `<svg>` so it fills its container (icons). Only the
   * root: a `<rect>` keeps its size.
   */
  stripSize?: boolean
}

const CONFIG: Config = {
  USE_PROFILES: { svg: true, svgFilters: true },
  ADD_TAGS: ['use'],
}

const HREF_ATTRIBUTES = ['href', 'xlink:href']

let purifier: Purifier | null | undefined

function getPurifier(): Purifier | null {
  if (purifier !== undefined) return purifier
  if (typeof window === 'undefined' || typeof document === 'undefined') return null
  const instance = DOMPurify(window)
  if (!instance.isSupported) {
    purifier = null
    return null
  }
  instance.addHook('afterSanitizeAttributes', node => {
    if (node.nodeName.toLowerCase() !== 'use') return
    for (const name of HREF_ATTRIBUTES) {
      const value = node.getAttribute(name)
      if (value !== null && !value.trim().startsWith('#')) node.removeAttribute(name)
    }
  })
  purifier = instance
  return instance
}

/** The SVG cleaned for inline use, or `''` when nothing safe is left (or there is no DOM). */
export function sanitizeInlineSvg(svg: string, options: InlineSvgOptions = {}): string {
  const purify = getPurifier()
  if (!purify || !svg) return ''
  const fragment = purify.sanitize(svg, { ...CONFIG, RETURN_DOM_FRAGMENT: true })
  // DOMPurify 3.5 types the fragment as possibly null (a document it could not parse)
  if (!fragment) return ''
  let root: Element | null = null
  for (const child of Array.from(fragment.childNodes)) {
    if (child.nodeType === 1 && (child as Element).localName === 'svg') {
      root = child as Element
      break
    }
  }
  if (!root) return ''
  if (options.stripSize) {
    root.removeAttribute('width')
    root.removeAttribute('height')
  }
  return root.outerHTML
}
