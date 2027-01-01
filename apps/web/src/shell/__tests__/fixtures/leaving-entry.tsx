/** Browser fixture of ../leaving.browser.test.ts: a page whose code does not come, as Firefox and Safari leave it when a link leads away. The link stands in its frame. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { NotLoaded } from '../../CrashFallback'

function Page() {
  const [isLost, setLost] = useState(false)
  const there = new URLSearchParams(window.location.search).get('there') ?? ''
  return (
    <>
      <a href={there} onClick={() => setTimeout(() => setLost(true), 100)}>To the other system</a>
      <button type="button" onClick={() => setLost(true)}>Lose the page</button>
      {isLost && <NotLoaded />}
    </>
  )
}
setupI18n([initReactI18next])
createRoot(document.getElementById('root')!).render(<Page />)
