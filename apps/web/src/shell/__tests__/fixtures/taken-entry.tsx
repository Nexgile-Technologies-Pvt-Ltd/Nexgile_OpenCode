/** A page whose code comes late takes the words that wait for it. `?busy`: the header changes while the page is drawn. `plain`: as before, without `useTaken`. */
import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useTaken } from '../../use-taken'

const [isBusy, isPlain] = [location.search.includes('busy'), location.search.includes('plain')]
const made = { taken: 0, drawn: 0, isDone: false }
Object.assign(window, { made })
let waiting: string | null = 'the words'
let setHeader: (n: number) => void = () => {}
function take(): string | null {
  made.taken++
  const words = waiting
  waiting = null
  return words
}

/** A part of the page that takes its time, so that the browser gets a turn between two of them. */
function Part({ n }: { n: number }) {
  const from = performance.now()
  while (performance.now() - from < 6);
  made.drawn++
  return <i>{n}</i>
}
function Words({ words }: { words: string | null }) {
  return <main data-words={words ?? ''}>{Array.from({ length: 12 }, (_, n) => <Part key={n} n={n} />)}</main>
}
function Taking() {
  return <Words words={useTaken('words', take)} />
}
function Plain() {
  const [words] = useState(take)
  return <Words words={words} />
}
function Page() {
  const [visit, setVisit] = useState(1)
  return (
    <>
      {isPlain ? <Plain key={visit} /> : <Taking key={visit} />}
      <button type="button" onClick={() => setVisit(visit + 1)}>Again</button>
    </>
  )
}
const Late = lazy(() => new Promise<{ default: typeof Page }>((done) => setTimeout(() => done({ default: Page }), 50)))
function Header() {
  const [n, setN] = useState(0)
  useEffect(() => {
    setHeader = setN
  }, [])
  return <header>{n}</header>
}

if (isBusy) {
  const turn = new MessageChannel()
  turn.port1.onmessage = () => {
    if (made.drawn < 3) return turn.port2.postMessage(0)
    if (made.drawn < 12) made.isDone = true
    setHeader(1)
  }
  turn.port2.postMessage(0)
}
createRoot(document.getElementById('root')!).render(<><Header /><Suspense fallback="…"><Late /></Suspense></>)
