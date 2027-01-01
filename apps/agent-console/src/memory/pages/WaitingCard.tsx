import { useId, useRef } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { MayCome } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { asOf, ProposalList } from './Proposals.tsx'

/** So many of them stand on the page of what agents remember. */
const NEWEST = 3

/** Below what agents remember: the newest ones that wait. Without one there is no card. */
export function WaitingCard({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('memory.proposals', { params: { area: area.id } })
  const { data } = known
  const hadSome = useRef(false)
  if (data && data.count > 0) hadSome.current = true
  // after the last answer the card stays, so the keyboard does not lose its place
  if (!data) return <MayCome known={known} />
  if (data.count === 0 && !hadSome.current) return null
  return (
    <section aria-labelledby={id} className="mt-6 max-w-3xl rounded-lg border bg-paper px-4 py-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-label-lg font-semibold">
          {t('memories.waits.card')}
        </h2>
        {data.count > 0 && <Pill tone="info">{t('memories.waits.some', { count: data.count })}</Pill>}
      </div>
      {data.count === 0 && <p className="text-label text-secondary">{t('memories.waits.done.unknown')}</p>}
      <ProposalList area={area.id} timeZone={data.timeZone} proposals={data.proposals.slice(0, NEWEST)} as={asOf(area)} isShort at={known.at} refresh={known.refresh} />
      {data.count > NEWEST && (
        <div className="mt-3">
          <LinkButton to={areaPath(area.id, 'memory', 'waiting')}>{t('memories.waits.all', { count: data.count })}</LinkButton>
        </div>
      )}
    </section>
  )
}
