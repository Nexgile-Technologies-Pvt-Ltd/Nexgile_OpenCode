/**
 * Browser fixture of ../diagram.browser.test.ts: the diagrams of a text, drawn by the real renderer and cleaned by the real DOMPurify.
 * Only the worker is played in the page, because this build has none (the real one: `e2e/specs/specs-diagrams.e2e.ts`).
 */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { renderRawInlineMermaidSvg } from '@nexgile/ui/markdown/mermaid-raw-svg'
import { createDiagramDrawer, type DiagramWorkerLike } from '../../diagram-drawer'
import { Diagram } from '../../Diagram'
import { previewOf } from '../../mermaid-preview'
import { ATTACKS } from './attacks'

export interface DiagramPage {
  /** Draws these texts one below the other; the first `folded` stand in a closed part. */
  show(sources: string[], folded?: number): void
  attacks: readonly string[]
  /** How many times the code that draws does not arrive. */
  missing: number
  started: number
}
const page = window as unknown as DiagramPage
page.attacks = ATTACKS
page.missing = 0
page.started = 0

setupI18n([initReactI18next])

const draw = createDiagramDrawer({
  start: () => {
    page.started++
    const worker: DiagramWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage: ({ id, source }) => { setTimeout(() => worker.onmessage?.({ data: { id, preview: previewOf(source, renderRawInlineMermaidSvg) } }), 20) },
      terminate() {},
    }
    const isMissing = page.missing-- > 0
    setTimeout(() => (isMissing ? worker.onerror?.(new Event('error')) : worker.onmessage?.({ data: { isReady: true } })), 20)
    return worker
  },
})

const root = createRoot(document.getElementById('root')!)
let round = 0
page.show = (sources, folded = 0) => {
  const all = sources.map((source, n) => <Diagram key={n} source={source} draw={draw} />)
  root.render(<div key={++round} style={{ width: 700 }}>{folded > 0 && <details data-folded="">{all.slice(0, folded)}</details>}{all.slice(folded)}</div>)
}
page.show([])
