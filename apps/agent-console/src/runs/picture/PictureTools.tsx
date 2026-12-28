/** Above a picture: a step is found by its title, and the size changes. */
import { findSteps, fitZoom, nextZoom, type Picture, pixel, ZOOMS } from '@nexgile/agent-picture'
import { type FormEvent, type ReactNode, type RefObject, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'

export interface PictureToolsProps {
  /** Its steps by their keys, with what the search looks at. */
  texts: ReadonlyMap<string, string>
  found: ReadonlySet<string>
  onFound(keys: readonly string[]): void
  /** Goes to a step. */
  onStep(key: string): void
  zoom: number
  onZoom(zoom: number): void
  size: { width: number; height: number }
  room: RefObject<HTMLDivElement>
  children?: ReactNode
}

/** What the search looks at. */
export const searchedIn = ({ steps }: Pick<Picture, 'steps'>, prefix = ''): Array<readonly [string, string]> => steps.map(({ key, title, id }) => [prefix + key, `${title} ${id}`.toLowerCase()] as const)

export function PictureTools({ texts, found, onFound, onStep, zoom, onZoom, size, room, children }: PictureToolsProps) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const [query, setQuery] = useState('')
  const [place, setPlace] = useState(0)
  const keys = [...found]
  const look = (next: string): void => {
    setQuery(next)
    setPlace(0)
    onFound(findSteps(texts, next))
  }
  /** Each press goes to the next one. */
  const go = (event: FormEvent): void => {
    event.preventDefault()
    if (keys.length === 0) return voice.say(t('picture.find.none'))
    onStep(keys[place % keys.length]!)
    setPlace(place + 1)
  }
  const fit = (): void => {
    const box = room.current
    if (box) onZoom(fitZoom(size, { width: box.clientWidth / pixel(), height: box.clientHeight / pixel() }))
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-paper px-3 py-2">
      <form role="search" onSubmit={go} className="flex min-w-40 flex-1 items-center gap-2 sm:max-w-72">
        <input type="search" aria-label={t('picture.find')} placeholder={t('picture.find')} value={query} onChange={(event) => look(event.currentTarget.value)} className={FIELD} />
        <span className="text-label whitespace-nowrap text-secondary tabular-nums">{query.trim() !== '' && t('picture.find.count', { count: keys.length })}</span>
      </form>
      {children}
      <div className="ms-auto flex items-center gap-1">
        <Button aria-label={t('picture.zoom.smaller')} title={t('picture.zoom.smaller')} disabled={zoom <= ZOOMS[0]} onClick={() => onZoom(nextZoom(zoom, -1))} className="px-3">
          −
        </Button>
        <span className="w-12 text-center text-label tabular-nums">{Math.round(zoom * 100)} %</span>
        <Button aria-label={t('picture.zoom.larger')} title={t('picture.zoom.larger')} disabled={zoom >= ZOOMS.at(-1)!} onClick={() => onZoom(nextZoom(zoom, 1))} className="px-3">
          +
        </Button>
        <Button onClick={fit}>{t('picture.zoom.whole')}</Button>
      </div>
    </div>
  )
}
