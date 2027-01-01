/** What this person looked at in the area, as its record has it. It is asked for when somebody opens it. */
import { useState } from 'react'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import type { Door } from './DoorCard.tsx'

const EVERY_MS = 10_000

export function Looks({ area, door: { id, looks, person } }: { area: string; door: Door }) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  if (looks === 0) return <p className="text-label text-secondary">{t('help.looks.none')}</p>
  return (
    <details onToggle={({ currentTarget }) => setOpen(currentTarget.open)}>
      <summary className="cursor-pointer text-label font-medium">{t('help.looks', { count: looks, looks: String(looks) })}</summary>
      {isOpen && <List area={area} door={id} person={visible(person)} />}
    </details>
  )
}

function List({ area, door, person }: { area: string; door: string; person: string }) {
  const { t, language } = useTexts()
  const [before, setBefore] = useState<number | null>(null)
  const known = useAnswer('help_doors.looks', { params: { area, door }, query: before === null ? {} : { before } }, { every: EVERY_MS })
  const { data } = known
  return (
    <section className="mt-2">
      <h2 className="sr-only">{t('help.looks.of', { name: person })}</h2>
      <KnownPart known={known} isSecond>
        {data?.looks.length === 0 && <p className="text-label">{t('help.looks.elsewhere')}</p>}
        <ul className="grid gap-1 text-label empty:hidden">
          {data?.looks.map(({ number, at, what, about }) => (
            <li key={number} className="wrap-anywhere">
              <span id={`${door}-${number}`} className="text-secondary">{momentIn(language, Date.parse(at))}:</span> {t(`help.look.${what}`)}
              {what === 'run' && about !== null && <> <Link to={`areas/${area}/runs/${about}`} aria-describedby={`${door}-${number}`}>{t('help.look.toRun')}</Link></>}
            </li>
          ))}
        </ul>
      </KnownPart>
      <ListPages label={t('help.looks.pages')} back={before === null ? null : { text: t('help.looks.newest'), go: () => setBefore(null) }} on={data?.next == null ? null : { text: t('help.looks.earlier'), go: () => setBefore(data.next) }} />
    </section>
  )
}
