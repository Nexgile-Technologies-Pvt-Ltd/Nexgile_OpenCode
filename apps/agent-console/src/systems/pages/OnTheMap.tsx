/** What of the company map stands on a connection, as the packages in use have it: what nobody can ask any more without it, and what then lacks a part. */
import { useState } from 'react'
import { usePageSearch } from '@nexgile/ui/page-search'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { OfMap } from '../state.ts'

/** So many of a list are there at once. A map can have a thousand entries. */
const FIRST = 10

export function OnTheMap({ entries }: { entries: readonly OfMap[] }) {
  const { t } = useTexts()
  if (entries.length === 0) return null
  const lists = (['stops', 'goesOn'] as const).map((id) => ({ id, entries: entries.filter(({ goesOn }) => goesOn === (id === 'goesOn')) }))
  return (
    <section aria-labelledby="on-the-map" data-on-the-map className="mb-3 max-w-3xl space-y-3 rounded-lg border bg-paper px-4 py-4 text-label">
      <h2 id="on-the-map" className="text-label-lg font-semibold">
        {t('connections.map.title')}
      </h2>
      {lists.map(
        (list) =>
          list.entries.length > 0 && (
            <div key={list.id} data-map-list={list.id}>
              <h3 className="mb-1">{t(`connections.map.${list.id}`)}</h3>
              <List entries={list.entries.slice(0, FIRST)} />
              {list.entries.length > FIRST && (
                <More entries={list.entries.slice(FIRST)} />
              )}
            </div>
          ),
      )}
    </section>
  )
}

/** What is behind the first ones: worked out only when somebody opens it, because a thousand of them take longer than the rest of the page. */
function More({ entries }: { entries: readonly OfMap[] }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="mt-1">
      <summary className="min-h-8 cursor-pointer content-center underline underline-offset-2 pointer-coarse:min-h-11">{t('connections.map.more', { count: entries.length })}</summary>
      {(isOpen || isSearched) && <List entries={entries} />}
    </details>
  )
}

/** In the question before somebody takes it away: what nobody can ask any more then. */
export function StopsOnTheMap({ entries }: { entries: readonly OfMap[] }) {
  const { t, language } = useTexts()
  const stops = entries.filter(({ goesOn }) => !goesOn)
  const named = [...new Set(stops.map(({ title }) => visible(title)))].slice(0, 5)
  return stops.length === 0 ? null : <p>{t('connections.map.stops.now', { entries: new Intl.ListFormat(language).format(named), count: stops.length })}</p>
}

function List({ entries }: { entries: readonly OfMap[] }) {
  const { t, language } = useTexts()
  const listed = new Intl.ListFormat(language)
  return (
    <ul className="list-disc space-y-1 ps-5">
      {entries.map(({ kind, id, title, package: of, others, goesOn }) => (
        <li key={`${of}/${kind}/${id}`} className="wrap-anywhere">
          <span className="font-medium">{visible(title)}</span>{' '}
          <span className="text-secondary">
            {[t(`connections.map.kind.${kind}`), others.length > 0 && t(goesOn ? 'connections.map.also' : 'connections.map.needs', { connections: listed.format(others.map(visible)) }), t('connections.map.in', { package: visible(of) })].filter(Boolean).join(' · ')}
          </span>
        </li>
      ))}
    </ul>
  )
}
