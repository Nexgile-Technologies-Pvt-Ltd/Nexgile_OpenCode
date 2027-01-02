/** What an administrator wants to turn and another one has to agree to, where the settings file asks for two (`twoPeople: [parts]`). */
import { useRef } from 'react'
import { NobodyElse } from '../../people/NobodyElse.tsx'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { titleOf } from '../title.ts'
import { type PartNow, personOf, type WaitingPart } from '../words.ts'
import { Refused } from './Refused.tsx'
import { Stops } from './Turn.tsx'

export interface WaitingPartsProps {
  area: string
  me: { id: string }
  waiting: readonly WaitingPart[]
  /** What the page knows now: for what is on its way off the page, which is not drawn again. */
  partsNow(): ReadonlyMap<string, PartNow>
  times: Times
  mayChange: boolean
  at: number | null
  refresh(): void
}

export function WaitingParts({ waiting, ...rest }: WaitingPartsProps) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="parts-wait" className="min-w-0">
      <h2 id="parts-wait" className="mb-2 text-title">
        {t('newParts.waiting')}
      </h2>
      <ul className="space-y-3">
        {waiting.map((one) => (
          <li key={one.id} aria-labelledby={`wait-${one.id}`} className="min-w-0 rounded-lg border border-info/40 bg-paper p-4">
            <One one={one} {...rest} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function One({ one, area, me, partsNow, times, mayChange, at, refresh }: Omit<WaitingPartsProps, 'waiting'> & { one: WaitingPart }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const isDone = useRef(false)
  const isMine = one.by.id === me.id
  /** Who agreed, when a change came of it: the answer to that may be lost. */
  const agreed = (): string | undefined => {
    const change = partsNow().get(one.part)?.change
    return change?.reason === one.reason && change.by.id === one.by.id ? change.approvedBy?.id : undefined
  }
  const what = t(one.on ? 'newParts.waiting.on' : 'newParts.waiting.off', { part: titleOf(texts, one.part) })
  const params = { area, proposal: one.id }
  // nobody agrees to turn something off before they could read what stands still
  const stops = useAnswer('new_parts.stops', { params: { area, part: one.part as PartNow['name'] } })
  const send = async (sent: Promise<unknown>): Promise<void> => {
    await sent
    isDone.current = true
  }
  const shared = {
    failed: (failure: Parameters<typeof Refused>[0]['failure']) => <Refused failure={failure} />,
    refresh: () => {
      void stops.refresh()
      refresh()
    },
    at, onDone: refresh, goesAway: true,
  }
  return (
    <>
      <h3 id={`wait-${one.id}`} className="font-semibold wrap-anywhere">
        {what}
      </h3>
      <p className="text-label wrap-anywhere text-secondary">{t(isMine ? 'newParts.waiting.mine' : 'newParts.waiting.by', { who: personOf(texts, one.by), at: times.moment(one.at) })}</p>
      <p className="text-label wrap-anywhere">{t('newParts.history.why', { reason: visible(one.reason) })}</p>
      {mayChange && (
        <div className="mt-3 flex flex-wrap gap-3">
          {!isMine && (
            <ReasonDialog
              label={t('newParts.agree')}
              named={t('newParts.agree.named', { what })}
              look="main"
              title={t('newParts.agree.title', { what })}
              confirm={t('newParts.agree.now')}
              reasonLabel={null}
              isReady={() => one.on !== false || stops.data !== undefined}
              send={() => send(client('new_parts.approve', { params, body: { digest: one.digest, ...(one.on === false && { knows: stops.data!.stops.map(({ code }) => code) }) } }))}
              said={() => t(isDone.current || agreed() === me.id ? 'newParts.said.agreed' : 'newParts.refused.gone')}
              {...shared}
            >
              {one.on === false && <KnownPart known={stops}>{stops.data && <Stops stops={stops.data.stops} isChannels={one.part === 'channels'} />}</KnownPart>}
              <p className="text-label">{t('newParts.agree.more', { who: personOf(texts, one.by) })}</p>
            </ReasonDialog>
          )}
          <ReasonDialog
            label={t(isMine ? 'newParts.withdraw' : 'newParts.refuse')}
            named={t(isMine ? 'newParts.withdraw.named' : 'newParts.refuse.named', { what })}
            title={t(isMine ? 'newParts.withdraw.title' : 'newParts.refuse.title', { what })}
            confirm={t(isMine ? 'newParts.withdraw.now' : 'newParts.refuse.now')}
            confirmLook="main"
            reasonLabel={t('newParts.why')}
            send={(reason) => send(client('new_parts.refuse', { params, body: { reason } }))}
            said={() => t(!isDone.current && agreed() !== undefined ? 'newParts.refused.gone' : isMine ? 'newParts.said.withdrawn' : 'newParts.said.refused')}
            {...shared}
          >
            <p className="text-label">{t('newParts.refuse.more')}</p>
          </ReasonDialog>
        </div>
      )}
      {isMine && (
        <div className="mt-3 empty:hidden">
          <NobodyElse area={area} role="administrator" />
        </div>
      )}
    </>
  )
}
