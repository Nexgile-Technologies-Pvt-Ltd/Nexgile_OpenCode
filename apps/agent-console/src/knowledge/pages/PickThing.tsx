/** Looks for a thing among the facts that somebody has chosen (KNW-5): to fly to it in the picture, and for both ends of a way. */
import { useEffect, useId, useRef, useState } from 'react'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { type FactsView, kindName } from '../facts.ts'
import type { OfWhole } from './WholeFacts.tsx'

/** So many names are in the list at once. Whoever looks for another one writes more of it. */
const FOUND = 8
/** A name is asked for when nobody has written for this long. */
const REST_MS = 250

export function PickThing({ area, base, view, query, label, onPick }: { area: string; base: string; view: FactsView; query: OfWhole['query']; label: string; onPick(thing: { id: string; name: string }): void }) {
  const { t } = useTexts()
  const id = useId()
  const [written, setWritten] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(written.trim()), REST_MS)
    return () => clearTimeout(timer)
  }, [written])
  const known = useAnswer('knowledge_facts.whole_things', { params: { area, base }, query: { ...query, limit: FOUND, search } }, { every: 120_000, waits: search === '' })
  const { data } = known
  const last = useRef(data)
  if (data) last.current = data
  const found = search === '' || written.trim() === '' ? undefined : (data ?? (known.error ? undefined : last.current))
  useHeard(() => (data && search !== '' ? (data.things.length === 0 ? t('bases.whole.find.none') : t('shell.list.shows', { count: data.things.length })) : null), { when: `${search} ${data === undefined}` })
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-label text-secondary">
        {label}
      </label>
      <input id={id} type="search" value={written} maxLength={200} onChange={({ target }) => setWritten(target.value)} className={FIELD} />
      {search !== '' && !found && (known.error ? <Failed {...known} /> : <Waiting label={t('shell.loading')} isLost={known.isLost} />)}
      {found && (
        <div className="mt-2">
          {found.things.length === 0 ? (
            <p className="text-label text-secondary">{t('bases.whole.find.none')}</p>
          ) : (
            <ul aria-label={t('bases.facts.found.things')} className="flex flex-wrap gap-2">
              {found.things.map((thing) => (
                <li key={thing.id} className="max-w-full">
                  <Button
                    onClick={() => {
                      setWritten('')
                      setSearch('')
                      onPick(thing)
                    }}
                  >
                    <span className="min-w-0 text-start">
                      <bdi>{visible(thing.name)}</bdi> <span className="font-normal text-secondary">{kindName(view, thing.kind)}</span>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {found.next !== null && <p className="mt-2 text-label text-secondary">{t('bases.facts.find.more')}</p>}
        </div>
      )}
    </div>
  )
}
