/** Browser fixture of ../filters-search.browser.test.ts: the bar above a list whose search is said by an address, as Back and the menu change it. */
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { FiltersBar } from '../../FiltersBar'
import { EMPTY_VIEW_STATE } from '../../model/query-url'

setupI18n([initReactI18next])

const written: string[] = []

function Page() {
  const [q, setQ] = useState('')
  useEffect(() => {
    /** An address that comes while the page has so much to do that nothing else gets its turn for a while. */
    const go = (words: string, busyMs = 0) => {
      flushSync(() => setQ(words))
      const end = performance.now() + busyMs
      while (performance.now() < end);
    }
    Object.assign(window, { go, written })
  }, [])
  return (
    <FiltersBar
      state={{ ...EMPTY_VIEW_STATE, filters: q ? { q } : {} }} myWork={false} people={[]} phases={[]} columns={[]} choices={[]} onToggleColumn={() => undefined}
      onChange={(next) => {
        written.push(next.filters.q ?? '')
        setQ(next.filters.q ?? '')
      }}
    />
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
