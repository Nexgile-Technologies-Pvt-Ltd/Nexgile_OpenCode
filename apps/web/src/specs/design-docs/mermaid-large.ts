/**
 * A diagram in its own size, over the page. In a text or beside its source a drawing gets the width of a column, so one of ten or
 * more boxes is far too small to read there. Here it can be made larger and smaller, its text copied, and a picture of it saved.
 * What does not fit is scrolled to. Plain DOM, as the editor's node view that opens it.
 */
import { formatPercent } from '../../format'
import { copyText } from '../components/copy-text'
import { drawingOf, sizeOf } from './drawing-svg'
import { pictureName } from './picture-name'
import './diagram.css'

type Translate = (key: string) => string

const LEAST = 0.1
const MOST = 4
/** One press on + or -. */
const STEP = 1.25
/** A small drawing opens larger than it is, but not coarse. */
const OPENS_AT_MOST = 1.5
/** The longest side of a saved picture: a browser draws none that is larger. */
const MOST_PIXELS = 8_000

/** A picture for a letter or a slide: on light paper, also where the person works in the dark theme. */
async function pictureOf(drawing: SVGSVGElement): Promise<Blob> {
  const [{ svgToPng }, { ARTIFACT_COLOR_TOKENS }] = await Promise.all([import('@nexgile/ui/svg-frame'), import('@nexgile/shared/artifacts/design-tokens')])
  const { paper, ink, 'ink-muted': muted, accent, well } = ARTIFACT_COLOR_TOKENS.light
  const picture = drawing.cloneNode(true) as SVGSVGElement
  for (const side of ['width', 'height', 'display']) picture.style.removeProperty(side)
  // A picture cannot read the colours of the page
  for (const [name, colour] of Object.entries({ bg: paper, fg: ink, line: muted, accent, muted, surface: well, border: muted })) picture.style.setProperty(`--${name}`, colour)
  const { width, height } = sizeOf(drawing)
  return svgToPng(new XMLSerializer().serializeToString(picture), { width, height }, { scale: Math.min(2, MOST_PIXELS / Math.max(width, height)), background: paper })
}

function save(picture: Blob, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(picture)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

/** Opens the dialog and gives it back; `place` is where the diagram stands on the page. Escape, **Close** and a click beside it close it; the focus goes back to where it was. */
export function openLargeDiagram({ svg, source }: { svg: string; source: string }, t: Translate, place: Element | null = null): HTMLDialogElement | null {
  const drawing = drawingOf(svg)
  if (!drawing) return null
  const name = pictureName(place)
  const dialog = document.createElement('dialog')
  dialog.className = 'spec-diagram-large'
  dialog.setAttribute('aria-label', t('specs.designDocs.mermaid.preview'))
  dialog.setAttribute('data-mermaid-large', '')

  const button = (action: string, words: string, press: (event: MouseEvent) => void, sign?: string) => {
    const it = document.createElement('button')
    it.type = 'button'
    it.className = 'spec-diagram-button'
    it.textContent = sign ?? words
    if (sign) it.setAttribute('aria-label', words)
    it.dataset.diagramAction = action
    it.addEventListener('click', press)
    return it
  }

  const area = document.createElement('div')
  area.className = 'spec-diagram-large-area'
  // The arrow keys scroll it: a drawing may be wider and higher than the screen
  area.tabIndex = 0
  area.autofocus = true
  area.setAttribute('role', 'region')
  area.setAttribute('aria-label', t('specs.designDocs.mermaid.preview'))
  area.append(drawing)

  const { width, height } = sizeOf(drawing)
  const percent = document.createElement('output')
  let scale = 1
  const zoomTo = (wanted: number) => {
    const next = Math.min(MOST, Math.max(LEAST, wanted))
    // What is in the middle stays there
    const [x, y] = [(area.scrollLeft + area.clientWidth / 2) / area.scrollWidth, (area.scrollTop + area.clientHeight / 2) / area.scrollHeight]
    scale = next
    drawing.style.width = `${width * scale}px`
    drawing.style.height = `${height * scale}px`
    area.scrollLeft = x * area.scrollWidth - area.clientWidth / 2
    area.scrollTop = y * area.scrollHeight - area.clientHeight / 2
    percent.textContent = formatPercent(Math.round(scale * 100))
    // Not `disabled`: the button that was pressed last keeps the focus, and with it the keys go on
    smaller.ariaDisabled = String(scale <= LEAST)
    larger.ariaDisabled = String(scale >= MOST)
  }
  /** 2 rem are the space around it. */
  const whole = () => Math.min((area.clientWidth - 32) / width, (area.clientHeight - 32) / height)
  const smaller = button('smaller', t('specs.designDocs.mermaid.zoomOut'), () => zoomTo(scale / STEP), '−')
  const larger = button('larger', t('specs.designDocs.mermaid.zoomIn'), () => zoomTo(scale * STEP), '+')

  const said = document.createElement('span')
  said.className = 'spec-diagram-large-said'
  said.setAttribute('role', 'status')
  /** Once for each press, however often somebody presses while it works; a double press is one, also when the work was quicker than the second half. */
  const work = (action: string, words: string, run: () => Promise<void>, done: string, failed: string) => {
    let isBusy = false
    return button(action, words, (event) => {
      if (isBusy || event.detail > 1) return
      isBusy = true
      said.textContent = ''
      run().then(() => t(done), () => t(failed)).then((text) => {
        said.textContent = text
        isBusy = false
      })
    })
  }

  const bar = document.createElement('div')
  bar.className = 'spec-diagram-large-bar'
  bar.append(
    smaller,
    percent,
    larger,
    button('whole', t('specs.designDocs.mermaid.fit'), () => zoomTo(whole())),
    work('copy', t('specs.designDocs.mermaid.copyText'), () => copyText(source), 'specs.designDocs.mermaid.copied', 'specs.designDocs.mermaid.copyFailed'),
    work('save', t('specs.designDocs.mermaid.savePicture'), async () => save(await pictureOf(drawing), name), 'specs.designDocs.mermaid.saved', 'specs.designDocs.mermaid.saveFailed'),
    said,
    button('close', t('common.close'), () => dialog.close()),
  )

  dialog.append(bar, area)
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
  dialog.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === '+' || event.key === '=') zoomTo(scale * STEP)
    else if (event.key === '-') zoomTo(scale / STEP)
    else if (event.key === '0') zoomTo(whole())
    else return
    event.preventDefault()
  })
  // Two fingers on a touchpad, or the wheel with Ctrl, as on a map
  area.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    zoomTo(scale * Math.exp(-event.deltaY / 200))
  }, { passive: false })
  dialog.addEventListener('close', () => dialog.remove())
  document.body.append(dialog)
  dialog.showModal()
  zoomTo(Math.max(1, Math.min(whole(), OPENS_AT_MOST)))
  return dialog
}
