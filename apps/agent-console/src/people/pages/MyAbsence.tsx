/** "I am away until …", beside what waits for the person: what comes then goes to those who are here, and the person hears of it when they are back. */
import { useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { dayIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { AwayDialog } from './AwayDialog.tsx'

export function MyAbsence({ area }: { area: string }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { data, at, refresh } = useAnswer('me.get')
  const absence = data?.areas.find(({ id }) => id === area)?.absence ?? null
  const [said, setSaid] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'sends' | Lost | ApiError>('idle')
  const back = async (): Promise<void> => {
    setState('sends')
    setSaid(null)
    try {
      await client('me.end_absence')
      setSaid(t('away.mine.backDone'))
      setState('idle')
    } catch (error) {
      setState(failureOf(error))
    }
    await refresh()
  }
  // no answer came, and the page has heard since that it holds
  const now = state instanceof Lost && absence === null ? t('away.mine.backDone') : said
  const day = (one: string): string => dayIn(language, one)
  return (
    <div data-part="away" className="mb-4">
      <Said when={now} className="mb-3 empty:hidden">
        {now && <Notice kind="good">{now}</Notice>}
      </Said>
      {/* the button stays the same one, so an open dialog is still there when the page hears the days before the dialog does */}
      <div className={absence ? 'rounded-lg border bg-paper px-4 py-3' : undefined}>
        {absence && (
          <div className="mb-3 space-y-3">
            <p className="font-medium">
              {absence.isNow ? t(absence.saidBy === 'self' ? 'away.mine.now' : 'away.mine.nowByOther', { until: day(absence.lastDay) }) : t('away.mine.later', { from: day(absence.firstDay), until: day(absence.lastDay) })}
            </p>
            <p className="text-label text-secondary">{t('away.mine.means')}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          {absence && (
            <Button disabled={state === 'sends'} onClick={() => void back()}>
              {t(absence.isNow ? 'away.mine.back' : 'away.mine.stays')}
            </Button>
          )}
          <AwayDialog
            label={t(absence ? 'away.mine.change' : 'away.mine')}
            title={t('away.mine.title')}
            more={t('away.mine.more')}
            absence={absence}
            at={at}
            send={(body) => client('me.set_absence', { body })}
            refresh={() => void refresh()}
            onDone={() => {
              setSaid(t('away.mine.done'))
              setState('idle')
              void refresh()
            }}
          />
        </div>
      </div>
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && absence !== null && <NoAnswer text="away.unsure" at={at} lost={state} />}
      </div>
      {state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
