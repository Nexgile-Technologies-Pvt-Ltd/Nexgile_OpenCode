/**
 * Parts that draw only what is in view, for page-search.browser.test.ts: eight in one another, a file of code, a table, a long PDF, and one that leaves.
 * With `?more` a list with "Show more" above a text, in the page; with `?more=box` in a part that scrolls.
 */
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { SheetContent } from '@nexgile/shared/artifact-types/sheet'
import { CodeArtifactRenderer } from '../../../components/artifacts/renderers/CodeArtifactRenderer'
import { SheetGrid } from '../../../components/artifacts/sheet/SheetGrid'
import { PdfPages } from '../../../components/overlay/PdfPages'
import { TooltipProvider } from '../../../components/tooltip'
import { useMoreLines, usePageSearch } from '../../page-search'

const LINES = 6000
const ROWS = 2000
const BULBS = 400
const code = Array.from({ length: LINES }, (_, n) => `export const lamp${n} = light(${n}) // the lamp number ${n}`).join('\n')
const sheet: SheetContent = { sheets: [{ name: 'Lamps', cells: Object.fromEntries(Array.from({ length: ROWS }, (_, n) => [[`A${n + 1}`, { v: `Shade ${n + 1}` }], [`C${n + 1}`, { v: n }]]).flat()) }] }

function Late({ name, children }: { name: string; children?: ReactNode }) {
  const isSearched = usePageSearch()
  return <div data-late={name}>{isSearched && <p>The words of {name}{children}</p>}</div>
}

function Page() {
  const [isThere, setThere] = useState(true)
  return (
    <TooltipProvider>
      <button type="button" onClick={() => setThere((was) => !was)}>In and out</button>
      <input aria-label="Own search" onKeyDown={(event) => { if (event.key === 'f' && event.ctrlKey) event.preventDefault() }} />
      {isThere && ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].reduceRight<ReactNode>((inside, name) => <Late name={name}>{inside}</Late>, null)}
      <CodeArtifactRenderer artifact={{ id: 'a', name: 'lamps.ts', type: 'code', language: 'typescript' } as never} content={code} surface={'viewer' as never} {...({} as object)} />
      <SheetGrid label="Lamps" content={sheet} onChange={() => {}} />
      <PdfPages count={300} size={{ width: 600, height: 800 }} renderPage={(page, _, isText) => <>{!isText && <canvas width={6} height={8} />}<span>Page {page} of the manual</span></>} />
    </TooltipProvider>
  )
}

function More() {
  const [most, setMost] = useMoreLines(20)
  return (
    <>
      <ul>{Array.from({ length: BULBS }, (_, n) => `Bulb ${n + 1}`).slice(0, most).map((one) => <li key={one}>{one}</li>)}</ul>
      {most < BULBS && <button type="button" onClick={() => setMost(most + 20)}>Show more</button>}
      <div style={{ height: 1000 }} />
      <p data-below="">What stands below it</p>
      {Array.from({ length: 60 }, (_, n) => <p key={n}>Line {n} below it</p>)}
    </>
  )
}

const more = new URLSearchParams(location.search).get('more')
createRoot(document.getElementById('root')!).render(more === null ? <Page /> : more === 'box' ? <div style={{ height: '90vh', overflowY: 'auto' }}><More /></div> : <More />)
