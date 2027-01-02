/** The areas of a person, for whoever chooses one: a list of their names, and with many of them a search and the last ones above it. */
import { useId, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import type { AreaOfMe } from '../pages/index.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { FIELD } from '../ui/field.ts'
import { nameInList } from '../ui/ForTests.tsx'
import { Link } from '../ui/Link.tsx'
import { useHeard } from '../ui/Voice.tsx'
import { byName, lastAreas, MANY_AREAS } from './areas.ts'
import { areasWith } from './find-areas.ts'
import { Waiting } from './OtherAreas.tsx'
import { useWaiting } from './waiting.ts'

export interface AreaListProps {
  areas: readonly AreaOfMe[]
  /** Where the person is now. */
  area?: AreaOfMe | null
  pathOf(area: AreaOfMe): string
  /** They went to one, in this window. */
  onChoose?(): void
  field?: Ref<HTMLInputElement>
  /** Of the headings above the lists. */
  Heading?: 'h2' | 'h3'
}

export function AreaList({ areas, area = null, pathOf, onChoose, field, Heading = 'h2' }: AreaListProps) {
  const { address, memory } = useConsole()
  const { t, language } = useTexts()
  const id = useId()
  const [search, setSearch] = useState('')
  const waiting = useWaiting(areas)
  const all = byName(areas, language)
  const isLong = areas.length > MANY_AREAS
  const isFinding = search.trim() !== ''
  const found = areasWith(all, search)
  const last = isLong && !isFinding ? lastAreas(memory.get('lastAreas')).flatMap((one) => (one === area?.id ? [] : (areas.find((it) => it.id === one) ?? []))) : []
  const says = !isFinding ? t('shell.areas.all', { count: all.length }) : found.length === 0 ? t('shell.areas.nothing') : t('shell.areas.found', { count: found.length })
  useHeard(() => (isLong ? says : null), { when: search.trim() })
  // whoever has written enough of a name goes there without a way through the list
  const go = (event: KeyboardEvent): void => {
    const [only, ...others] = found
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || !isFinding || !only || others.length > 0) return
    event.preventDefault()
    onChoose?.()
    address.go(pathOf(only))
  }
  const list = (some: readonly AreaOfMe[], label?: string): ReactNode => (
    <ul aria-labelledby={label} className="divide-y divide-subtle rounded-lg border">
      {some.map((one) => (
        <li key={one.id}>
          <Link to={pathOf(one)} aria-current={one.id === area?.id ? 'true' : undefined} onClick={(event) => !event.ctrlKey && !event.metaKey && !event.shiftKey && onChoose?.()} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-fill-hover aria-[current]:font-semibold">
            <span className="min-w-0 break-words">{nameInList(t, one)}</span>
            {waiting.has(one.id) && <Waiting waiting={waiting.get(one.id)!} />}
          </Link>
        </li>
      ))}
    </ul>
  )
  if (!isLong) return list(all)
  return (
    <>
      <label htmlFor={`${id}-find`} className="mb-1 block text-label text-secondary">{t('shell.areas.find')}</label>
      <input ref={field} id={`${id}-find`} type="search" value={search} maxLength={200} autoComplete="off" onChange={(event) => setSearch(event.target.value)} onKeyDown={go} className={FIELD} />
      {last.length > 0 && (
        <>
          <Heading id={`${id}-last`} className="mt-5 mb-2 text-label font-medium">{t('shell.areas.last')}</Heading>
          {list(last, `${id}-last`)}
        </>
      )}
      <Heading id={`${id}-all`} className="mt-5 mb-2 text-label font-medium">{says}</Heading>
      {found.length > 0 && list(found, `${id}-all`)}
    </>
  )
}
