/** One made-up page as a trial of a reader (`page_reading.try`): how much of it was found, how long it took and what it cost, or what is wrong. Nothing is changed. */
import { useState } from 'react'
import { isBlocked, useSend } from '../../inbox/use-send.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { dollarsIn } from '../../ui/dollars.ts'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { type PageReading, type Tried, TRY_TAKES } from './known.ts'
import { foundIn } from './words.ts'

interface TryReaderProps {
  area: AreaOfMe
  known: Pick<Shown<PageReading>, 'at' | 'refresh'>
  by: string
  /** For whoever hears the page, where several of these buttons stand below each other. */
  name: string
  /** What stands in the form of a service that is not saved yet. Null: something is missing there, and the form says so. */
  settings?(): Record<string, unknown> | null
}

export function TryReader({ area, known, by, name, settings }: TryReaderProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { state, send } = useSend(known.refresh)
  const [tried, setTried] = useState<Tried | null>(null)
  if (!maySee({ needs: 'page_reading.try' }, area.roles)) return null
  const tryIt = (): void => {
    const own = settings?.()
    if (own === null) return
    setTried(null)
    void send(() => client('page_reading.try', { params: { area: area.id }, body: { by, ...(own && { settings: own }) } }, { timeoutMs: TRY_TAKES }), async (now) => {
      setTried(now)
      await known.refresh()
    })
  }
  const { problem = null, score = null, ms = null, costUsd = '0' } = tried ?? {}
  return (
    <div className="space-y-2 text-label">
      <Button disabled={isBlocked(state, known.at)} aria-label={`${t('reads.try')}: ${name}`} onClick={tryIt}>
        {t(state.kind === 'sends' ? 'reads.try.now' : 'reads.try')}
      </Button>
      <Said when={tried} className="block empty:hidden">
        {score && t('reads.try.found', { found: foundIn(texts, score), seconds: ((ms ?? 0) / 1000).toLocaleString(language, { maximumFractionDigits: 1 }), cost: dollarsIn(language, costUsd) })}
      </Said>
      {problem && (
        <div role="alert">
          <Notice kind="bad" title={t(`reads.try.problem.${problem.why}`)}>
            <p lang="en" className="wrap-anywhere">
              {visible(problem.message)}
            </p>
          </Notice>
        </div>
      )}
      <div role="alert" className="empty:hidden">
        {/* the page cannot see whether a page was read there, so it never says that none was */}
        {state.kind === 'unsure' && <Notice kind="bad">{t('reads.try.unsure')}</Notice>}
      </div>
      {state.kind === 'error' && <ErrorNotice error={state.error} />}
    </div>
  )
}
