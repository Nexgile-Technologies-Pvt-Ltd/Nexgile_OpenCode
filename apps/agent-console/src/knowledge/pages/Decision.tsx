/** The word of the owner: a new version waits, and nobody finds anything of it before they have said yes. */
import { useState } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { FIELD } from '../../ui/field.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { basePath } from '../address.ts'
import { makerName, whatChanged } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { Refused } from './Refused.tsx'

/** A year from today, by the day of the area. */
export function yearFrom(now: number, timeZone: string): string {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(now).split('-').map(Number) as [number, number, number]
  // there is no 29 February in the next year
  return new Date(Date.UTC(year + 1, month - 1, month === 2 && day === 29 ? 28 : day)).toISOString().slice(0, 10)
}

export function Decision({ area, base, known }: OfBase) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { latest, inUse, may, owner, timeZone } = base
  const versions = useAnswer('knowledge_bases.versions', { params: { area: area.id, base: base.id }, query: { limit: 50 } })
  const waiting = versions.data?.versions.filter(({ state }) => state === 'waits') ?? []
  const [until, setUntil] = useState('')
  const params = { area: area.id, base: base.id }
  const refresh = (): void => void Promise.all([known.refresh(), versions.refresh()])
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
            <ReasonDialog
              label={t('bases.approve')}
              look="main"
              title={t('bases.approve.title', { version: latest })}
              confirm={t('bases.approve.go')}
              reasonLabel={null}
              isForm
              onOpen={() => setUntil(yearFrom(Date.now(), timeZone))}
              send={() => client('knowledge_bases.approve', { params, body: { version: latest, ...(until !== '' && { until }) } })}
              failed={(failure) => <Refused failure={failure} />}
              refresh={refresh}
              at={known.at}
              hasArrived={() => base.state !== 'waits'}
              said={() => t('bases.approve.said', { version: latest })}
              onDone={refresh}
              goesAway
            >
              <p className="text-label">{t('bases.approve.more')}</p>
              <label className="block max-w-56 text-label">
                <span className="mb-1 block font-medium">{t('bases.approve.until')}</span>
                <input type="date" value={until} onChange={(event) => setUntil(event.target.value)} className={FIELD} />
              </label>
            </ReasonDialog>
            <ReasonDialog
              label={t('bases.refuse')}
              title={t('bases.refuse.title', { version: latest })}
              confirm={t('bases.refuse.go')}
              confirmLook="danger"
              reasonLabel={t('bases.refuse.reason')}
              send={(note) => client('knowledge_bases.refuse', { params, body: { note } })}
              failed={(failure) => <Refused failure={failure} />}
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
