/** What waits for the person in their other areas: in the frame of every page, and beside what waits in this one. */
import type { ReactNode } from 'react'
import type { AreaOfMe } from '../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { nameInList } from '../ui/ForTests.tsx'
import { Link } from '../ui/Link.tsx'
import { Menu } from '../ui/Menu.tsx'
import { visible } from '../ui/outside.ts'
import { Pill } from '../ui/Pill.tsx'
import { byName, withOwnNames } from './areas.ts'
import { inboxOf, inNumbers, useWaiting } from './waiting.ts'

interface Waits {
  area: AreaOfMe
  waiting: number
}

/** `area`: where the person is. */
function useOthers(area: string): Waits[] {
  const { language } = useTexts()
  const areas = withOwnNames<AreaOfMe>(useAnswer('me.get').data?.areas ?? [])
  const waiting = useWaiting(areas)
  return byName(areas, language).flatMap((one) => (one.id !== area && waiting.has(one.id) ? [{ area: one, waiting: waiting.get(one.id)! }] : []))
}

/** The pages for employees and the Console each know only their own ways, so from one to the other the browser goes by itself. */
function ToInbox({ area, onClick, className, children }: { area: AreaOfMe; onClick?(): void; className: string; children: ReactNode }) {
  const { address } = useConsole()
  const to = inboxOf(area)
  return address.leadsTo(to) === null ? <a href={address.base + to} className={className}>{children}</a> : <Link to={to} onClick={onClick} className={className}>{children}</Link>
}

/** Beside the choice of the area. Where nothing waits in another one, nothing stands there. */
export function OtherAreas({ area }: { area: string }) {
  const { t } = useTexts()
  const others = useOthers(area)
  if (others.length === 0) return null
  const count = others.reduce((sum, { waiting }) => sum + waiting, 0)
  return (
    <Menu label={t('elsewhere.wait', { count, number: inNumbers(count) })} hasArrow className="max-h-[60vh] overflow-y-auto max-sm:fixed max-sm:inset-x-4 max-sm:w-auto">
      {(close) => others.map((one) => (
        <ToInbox key={one.area.id} area={one.area} onClick={close} className="flex min-h-9 items-center justify-between gap-3 rounded-lg px-3 py-2 text-label-sm font-medium hover:bg-fill-hover pointer-coarse:min-h-11">
          <span className="min-w-0 wrap-anywhere">{nameInList(t, { ...one.area, name: visible(one.area.name) })}</span>
          <Waiting waiting={one.waiting} />
        </ToInbox>
      ))}
    </Menu>
  )
}

export function Waiting({ waiting }: { waiting: number }) {
  const { t } = useTexts()
  return <span className="shrink-0"><Pill tone="info">{t('elsewhere.number', { number: inNumbers(waiting) })}</Pill></span>
}

/** So many of them stand in the sentence. The frame has them all. */
const MOST_NAMED = 5

/** Whoever reads "nothing waits" in an inbox reads too that it is not so everywhere. */
export function InOtherAreas({ area }: { area: string }) {
  const { t } = useTexts()
  const others = useOthers(area)
  if (others.length === 0) return null
  const more = others.length - MOST_NAMED
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-label">
      <p className="text-secondary">{t('elsewhere.also')}</p>
      <ul className="contents">
        {others.slice(0, MOST_NAMED).map((one) => (
          <li key={one.area.id} className="min-w-0">
            <ToInbox area={one.area} className="inline-flex min-h-6 max-w-full items-center gap-2 font-medium underline underline-offset-2 pointer-coarse:min-h-11">
              <span className="min-w-0 wrap-anywhere">{nameInList(t, { ...one.area, name: visible(one.area.name) })}</span>
              <Waiting waiting={one.waiting} />
            </ToInbox>
          </li>
        ))}
        {more > 0 && <li>{t('elsewhere.more', { count: more })}</li>}
      </ul>
    </div>
  )
}
