/**
 * A cleaned drawing as an element of the page. The cleaned text (`diagram-drawer.ts`) is parsed in a detached document, which runs
 * nothing and loads nothing, and only its `<svg>` is moved in: no Specs source writes markup into the page (`xss.test.tsx`).
 *
 * Several diagrams stand on one page, and each says `#arrowhead` and `text { … }`, which hold for the whole page. So a drawing gets
 * names of its own: without them the arrows of all go away when the first is folded in, and its letters change other pictures.
 */
let drawings = 0

/** A colour of the block (`classDef x fill:url(…)`) may name another place, also written with escapes: only the drawing's own parts are looked up. */
const ELSEWHERE = /\\|url\((?!\s*['"]?#)/i
const HREF = /^(?:xlink:)?href$/

/** The highest that a drawing is in a text; what is larger is made smaller, and **Show large** shows it whole. */
const MOST_HEIGHT = 480

export function drawingOf(svg: string): SVGSVGElement | null {
  const parsed = new DOMParser().parseFromString(svg, 'text/html').body.firstElementChild
  if (parsed?.localName !== 'svg') return null
  const drawing = document.importNode(parsed, true) as unknown as SVGSVGElement
  const own = `drawing-${++drawings}`
  for (const part of [drawing, ...drawing.querySelectorAll('*')]) {
    for (const { name, value } of [...part.attributes]) {
      if (ELSEWHERE.test(value) || (HREF.test(name) && !value.startsWith('#'))) part.removeAttribute(name)
      else if (name === 'id') part.id = `${own}-${value}`
      else if (HREF.test(name)) part.setAttribute(name, `#${own}-${value.slice(1)}`)
      else if (/url\(/i.test(value)) part.setAttribute(name, value.replace(/url\(\s*(['"]?)#/gi, `url($1#${own}-`))
    }
  }
  drawing.id = own
  for (const style of drawing.querySelectorAll('style')) style.textContent = onlyIn(own, style.textContent ?? '')
  drawing.setAttribute('aria-hidden', 'true')
  return drawing
}

/** The rules of a drawing's own style, for that drawing alone. */
function onlyIn(id: string, css: string): string {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  return [...sheet.cssRules]
    .map((rule) => (rule instanceof CSSStyleRule ? `${rule.selectorText === 'svg' ? `#${id}` : `#${id} :is(${rule.selectorText})`} { ${rule.style.cssText} }` : ELSEWHERE.test(rule.cssText) ? '' : rule.cssText))
    .join('\n')
}

export const sizeOf = (drawing: SVGSVGElement): { width: number; height: number } => {
  const [width, height] = [drawing.getAttribute('width'), drawing.getAttribute('height')].map((side) => Number.parseFloat(side ?? '') || 0) as [number, number]
  return { width, height }
}

/** In a text: in its own size, smaller where there is no room for it, never larger. */
export function fitIntoText(drawing: SVGSVGElement): void {
  const { width, height } = sizeOf(drawing)
  if (!width || !height) return
  drawing.style.display = 'block'
  drawing.style.height = 'auto'
  drawing.style.width = `min(100%, ${Math.round(height > MOST_HEIGHT ? (width * MOST_HEIGHT) / height : width)}px)`
}
