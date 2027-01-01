/** The word of the owner: a new version waits, and nobody finds anything of it before they have said yes. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useState } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { FIELD } from '../../ui/field.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { basePath } from '../address.ts'
import { versionsOf } from '../versions.ts'
import { makerName, whatChanged } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { Refused } from './Refused.tsx'

/** A year from today, by the day of the area. */
export function yearFrom(now: number, timeZone: string): string {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(now).split('-').map(Number) as [number, number, number]
  // there is no 29 February in the next year
  return new Date(Date.UTC(year + 1, month - 1, month === 2 && day === 29 ? 28 : day)).toISOString().slice(0, 10)
}

export function Decision({ area, base, known }: Pick<OfBase, 'area' | 'base' | 'known'>) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { latest, inUse, may, owner, timeZone } = base
  const versions = useAnswer('knowledge_bases.versions', versionsOf(area.id, base.id))
  const waiting = versions.data?.versions.filter(({ state }) => state === 'waits') ?? []
  const params = { area: area.id, base: base.id }
  const refresh = (): void => void Promise.all([known.refresh(), versions.refresh()])
  const refusing = useSaw(latest)
  return (
    <div className="mb-4 max-w-3xl">
      <Notice title={t(may.approve ? 'bases.waits.you' : 'bases.waits.owner', { version: latest, owner })}>
        <p>{t(inUse === 0 ? 'bases.waits.none' : 'bases.waits.now', { version: inUse })}</p>
        <ul className="my-1 list-disc ps-5">
          {waiting.slice(0, 5).map((version) => (
            <li key={version.number} className="wrap-anywhere">
              {whatChanged(texts, version)} · {t('bases.byAt', { who: makerName(texts, version.by), at: momentIn(language, Date.parse(version.at), timeZone) })}
            </li>
          ))}
          {waiting.length > 5 && <li>{t('bases.andMore', { count: waiting.length - 5 })}</li>}
        </ul>
        {may.change && (
          <Link to={basePath(area.id, base.id, 'versions', { from: inUse === 0 ? '0' : inUse, to: latest })} className="font-medium underline underline-offset-2">
            {t('bases.waits.look')}
          </Link>
        )}
        {may.approve && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Approve area={area.id} base={base} version={latest} label={t('bases.approve')} more={t('bases.approve.more')} at={known.at} hasArrived={(_until, version) => base.inUse >= version} refresh={refresh} goesAway />
            <ReasonDialog
              label={t('bases.refuse')}
              title={t('bases.refuse.title', { version: refusing.saw })}
              confirm={t('bases.refuse.go')}
              confirmLook="danger"
              reasonLabel={t('bases.refuse.reason')}
              onOpen={refusing.open}
              send={(note) => refusing.send((version) => client('knowledge_bases.refuse', { params, body: { note, version } }))}
              failed={(failure) => (failure.error?.reason === 'changed' ? <Notice kind="bad">{t('bases.refuse.newer', { version: latest })}</Notice> : <Refused failure={failure} />)}
              refresh={refresh}
              at={known.at}
              hasArrived={() => base.state !== 'waits'}
              said={() => t('bases.refuse.said')}
              onDone={refresh}
              goesAway
            >
              <p className="text-label">{t(inUse === 0 ? 'bases.refuse.moreNone' : 'bases.refuse.more', { version: inUse })}</p>
            </ReasonDialog>
          </div>
        )}
      </Notice>
    </div>
  )
}

interface ApproveProps {
  area: string
  base: Pick<OfBase['base'], 'id' | 'timeZone'>
  version: number
  /** On the button that opens it. */
  label: string
  /** What the yes is good for. */
  more: string
  at: number | null
  /** `version`: the one that they have said yes to. */
  hasArrived(until: string, version: number): boolean
  refresh(): void
  goesAway?: true
}

/** With the last day on which agents may decide by the version: nobody says yes for ever. */
export function Approve({ area, base, version: newest, label, more, at, hasArrived, refresh, goesAway }: ApproveProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [until, setUntil] = useState('')
  /** The one that they have read. What comes meanwhile gets no yes with it, and goes on waiting. */
  const { saw: version, open } = useSaw(newest)
  return (
    <ReasonDialog
      label={label}
      look="main"
      title={t('bases.approve.title', { version })}
      confirm={t('bases.approve.go')}
      reasonLabel={null}
      isForm
      onOpen={() => {
        open()
        setUntil(yearFrom(serverNow(), base.timeZone))
      }}
      send={() => client('knowledge_bases.approve', { params: { area, base: base.id }, body: { version, ...(until !== '' && { until }) } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => hasArrived(until, version)}
      said={() => t(goesAway ? 'bases.approve.said' : 'bases.approve.saidAgain', { version })}
      onDone={refresh}
      goesAway={goesAway}
    >
      <p className="text-label">{more}</p>
      {goesAway && newest > version && <Notice>{t('bases.approve.newer', { version, newest })}</Notice>}
      <label className="block max-w-56 text-label">
        <span className="mb-1 block font-medium">{t('bases.approve.until')}</span>
        <input type="date" value={until} onChange={(event) => setUntil(event.target.value)} className={FIELD} />
      </label>
    </ReasonDialog>
  )
}
