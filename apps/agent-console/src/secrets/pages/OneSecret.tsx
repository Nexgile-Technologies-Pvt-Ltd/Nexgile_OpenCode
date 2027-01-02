/** One secret of the area: renewing it with every place that uses it, what was done with it, and what stands about it. */
import { useEffect, useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { titleOf } from '../words.ts'
import { FactsCard } from './FactsCard.tsx'
import { HistoryCard } from './HistoryCard.tsx'
import { KeyCard } from './KeyCard.tsx'
import { RenewCard } from './RenewCard.tsx'

interface OneSecretProps {
  area: AreaOfMe
  name: string
  /** The way back to the list. */
  back: string
  /** The list does not stand on this page. */
  isAlone: boolean
  /** Something about it is different now, so the list has to be asked again. */
  changed(): void
}

export function OneSecret({ area, name, back, isAlone, changed }: OneSecretProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const known = useAnswer('secrets.get', { params: { area: area.id, secret: name } })
  const { data: one } = known
  const box = useRef<HTMLDivElement>(null)
  const isNew = useRef(true)
  useEffect(() => {
    if (!one || !isNew.current) return
    isNew.current = false
    // whoever has chosen it in the list goes on where it stands now, and whoever writes a search stays there
    if (!isAlone && address.hasMoved && !document.activeElement?.matches('select, input, textarea')) box.current?.querySelector<HTMLElement>('h2')?.focus()
  }, [one, isAlone])
  // this person deletes it here, and the news comes before the answer, or instead of it
  const [isLeaving, setLeaving] = useState(false)
  const wasDeleted = isLeaving && known.error?.status === 404
  useEffect(() => {
    if (wasDeleted) address.go(back)
  }, [wasDeleted])
  const shown = wasDeleted ? { ...known, error: null } : known
  const refresh = async (): Promise<void> => {
    changed()
    await known.refresh()
  }
  const about = { area, one: one!, at: known.at, refresh }
  const cards = one && (
    <div ref={box} className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
      {one.purposes === null || one.purposes.includes('files') ? <RenewCard {...about} /> : <KeyCard {...about} />}
      <div className="min-w-0 space-y-4">
        {one.seesHistory && <HistoryCard area={area.id} name={name} title={titleOf(one)} newest={`${one.change} ${one.next?.id} ${one.next?.tested?.at} ${one.value?.at}`} />}
        <FactsCard {...about} leaves={setLeaving} gone={() => address.go(back)} />
      </div>
    </div>
  )
  if (!isAlone) return <KnownPart known={shown} isSecond>{cards}</KnownPart>
  return (
    <Page
      title={one ? titleOf(one) : visible(name)}
      of={t('secrets.title')}
      known={shown}
      above={
        <p className="mb-2 text-label">
          <Link to={back} className="underline underline-offset-2">
            {t('secrets.back')}
          </Link>
        </p>
      }
    >
      {cards}
      <AreaClock timeZone={one?.timeZone} />
    </Page>
  )
}
