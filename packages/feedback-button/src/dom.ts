/** Elements made one by one, never from a text of HTML: a page with a strict policy (Trusted Types) refuses the latter. */
type Props = Record<string, unknown>

/** An element: `on…` are listeners, `text` its text, `false`, `null` and `undefined` leave an attribute out. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string | null | false | undefined)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  for (const name in props) {
    const value = props[name]
    if (name.slice(0, 2) === 'on') element.addEventListener(name.slice(2), value as EventListener)
    else if (name === 'text') element.textContent = String(value)
    else if (value !== false && value !== null && value !== undefined) element.setAttribute(name, value === true ? '' : String(value))
  }
  for (const child of children) if (child) element.append(child)
  return element
}

/** One of our line icons, for the eye only. */
export function icon(path: string, size = 16): SVGSVGElement {
  const make = (name: string, attributes: Record<string, string | number>) => {
    const element = document.createElementNS('http://www.w3.org/2000/svg', name)
    for (const attribute in attributes) element.setAttribute(attribute, String(attributes[attribute]))
    return element
  }
  const svg = make('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })
  svg.append(make('path', { d: path }))
  return svg as SVGSVGElement
}

/**
 * A style sheet for a shadow root. A constructed one is not stopped by the page's `style-src`; a browser without them gets
 * an element with the page's nonce.
 */
export function addStyles(root: ShadowRoot, css: string, nonce: string): void {
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    root.adoptedStyleSheets = [sheet]
  } catch {
    const style = h('style', { text: css })
    style.nonce = nonce
    root.prepend(style)
  }
}
