/** The map as a picture for a letter or a slide (MAP-2): on light paper, also where the person works in the dark theme. */
import { saveAs } from '../../studio/save-as'

/** What a picture outside of the page has to say itself, since it cannot read the styles of the page. */
const STYLES = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linejoin', 'stroke-linecap', 'font-family', 'unicode-bidi', 'paint-order'] as const
const SHAPES = 'path, rect, circle, text'
/** The longest side of a saved picture: a browser draws none that is larger. */
const PIXELS_MAX = 8_000

/** `paper` with its own styles, readable without the page. */
export function wholePicture(paper: SVGSVGElement): string {
  const copy = paper.cloneNode(true) as SVGSVGElement
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  const [own, copied] = [paper.querySelectorAll(SHAPES), copy.querySelectorAll<SVGElement>(SHAPES)]
  own.forEach((element, i) => {
    const style = getComputedStyle(element)
    for (const name of STYLES) copied[i]!.style.setProperty(name, style.getPropertyValue(name))
  })
  return new XMLSerializer().serializeToString(copy)
}

export async function savePicture(paper: SVGSVGElement, name: string): Promise<void> {
  const { svgToPng } = await import('@nexgile/ui/svg-frame')
  const { width, height } = paper.viewBox.baseVal
  const picture = await svgToPng(wholePicture(paper), { width, height }, { scale: Math.min(2, PIXELS_MAX / Math.max(width, height)), background: '#fff' })
  saveAs(picture, `${name}.png`)
}
