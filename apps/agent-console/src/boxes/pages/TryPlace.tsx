/** Begins one machine or browser in the account outside and has our own program try from the inside what must not go (`outside_places.try`). Nothing of the area goes there, and nothing is changed. */
import { useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Place, Where } from '../where.ts'

/** A machine or a browser over there begins in seconds, and what tries from the inside waits for lines that nobody answers. */
const TRY_TAKES = 120_000

interface TryPlaceProps {
  area: AreaOfMe
  known: Pick<Shown<Where>, 'at' | 'refresh'>
  place: Pick<Place, 'id' | 'title' | 'runs'>
  /** What stands in the form and is not saved yet. Null: something is missing there, and the form says so. */
  settings(): Record<string, unknown> | null
}

export function TryPlace({ area, known, place: { id, title, runs }, settings }: TryPlaceProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { state, send } = useSend(known.refresh)
  const [tried, setTried] = useState<Answer<'outside_places.try'> | null>(null)
  const tryIt = (): void => {
    const own = settings()
    if (own === null) return
    setTried(null)
    void send(() => client('outside_places.try', { params: { area: area.id, place: id }, body: { settings: own } }, { timeoutMs: TRY_TAKES }), async (now) => {
      setTried(now)
      await known.refresh()
    })
  }
  return (
    <div className="space-y-2 rounded-lg border border-subtle px-3 py-2 text-label">
      <p className="text-secondary">{t(`places.try.what.${runs}`, { service: title })}</p>
      <Button disabled={isBlocked(state, known.at)} onClick={tryIt}>
        {t(state.kind === 'sends' ? 'places.try.now' : 'places.try')}
      </Button>
      <Said when={tried} className="block empty:hidden">
        {tried?.works && t('places.try.works', { count: tried.trials.filter(({ refused }) => refused).length, seconds: (tried.ms / 1000).toLocaleString(language, { maximumFractionDigits: 1 }) })}
      </Said>
      {tried && !tried.works && (
        <div role="alert">
          <Notice kind="bad" title={t('places.try.not')}>
            {tried.why && (
              <p lang="en" className="wrap-anywhere">
                {visible(tried.why)}
              </p>
            )}
          </Notice>
        </div>
      )}
      <div role="alert" className="empty:hidden">
        {/* the page cannot see whether a trial was made, so it never says that it was not */}
        {state.kind === 'unsure' && <Notice kind="bad">{t('places.try.unsure')}</Notice>}
      </div>
      {state.kind === 'error' && <ErrorNotice error={state.error} />}
    </div>
  )
}
