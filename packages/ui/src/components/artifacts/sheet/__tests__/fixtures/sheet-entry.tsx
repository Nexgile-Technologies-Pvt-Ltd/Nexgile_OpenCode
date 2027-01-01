/** Two sheets beside each other that somebody works in, for sheet-copy.browser.test.ts. What is in them stands on the page as `data-content`. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { SheetContent } from '@nexgile/shared/artifact-types/sheet'
import { TooltipProvider } from '../../../../tooltip'
import { SheetGrid } from '../../SheetGrid'

const COSTS: SheetContent = {
  sheets: [{
    name: 'Costs',
    cells: { A1: { v: '007' }, B1: { v: 12.5, fmt: 'currency', cur: 'EUR' }, C1: { f: 'B1*2', fmt: 'currency', cur: 'EUR' }, D1: { f: 'C1+1' } },
  }],
}

function Sheet({ label, first }: { label: string; first: SheetContent }) {
  const [content, setContent] = useState(first)
  return <section data-sheet={label} data-content={JSON.stringify(content.sheets[0]!.cells)}><SheetGrid label={label} content={content} onChange={setContent} /></section>
}

createRoot(document.getElementById('root')!).render(<TooltipProvider>
  <Sheet label="Costs" first={COSTS} />
  <Sheet label="Other" first={{ sheets: [{ name: 'Costs', cells: {} }] }} />
  <textarea aria-label="Beside" />
</TooltipProvider>)
