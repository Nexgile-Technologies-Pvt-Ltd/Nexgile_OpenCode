/** "Nothing is left to do here": a person says it of a run that ended in the middle, or of several at once, with a reason (#2215). */
import { useRef } from 'react'
import type { Answer } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'

/** So many go with one request. */
export const MOST_SETTLED = 100

export interface SettleProps {
  area: string
  runs: readonly string[]
  /** Chosen in a list, which cannot tell after a lost answer whether it was written down. Else the page of the run shows it in the place of this button. */
  isChosen?: boolean
  /** Asks the page for what holds, and when it heard that last. */
  refresh(): void
  at: number | null
  /** What gets the focus when the button is gone. */
  next?(): HTMLElement | null
  /** `note`: what the person has to hear about it that the page does not say itself, or null. */
  onDone(note: string | null): void
}

export function Settle({ area, runs, isChosen = false, refresh, at, next, onDone }: SettleProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const results = useRef<Answer<'runs.settle'>['results']>([])
  const note = (): string | null => {
    const not = results.current.filter(({ outcome }) => outcome !== 'settled')
    if (not.length === 0) return null
    if (runs.length > 1) return `${t('runs.behind.settle.done', { count: runs.length - not.length })} ${t('runs.behind.settle.some', { count: not.length })}`
    return t(not[0]!.outcome === 'goes_on' ? 'runs.behind.settle.goes_on' : 'runs.behind.settle.not')
  }
  return (
    <ReasonDialog
      label={t(isChosen ? 'runs.behind.settle.chosen' : 'runs.behind.settle')} title={t('runs.behind.settle.title', { count: runs.length })} confirm={t('runs.behind.settle.now')} confirmLook="main"
      reasonLabel={t('runs.behind.settle.why')} at={at} refresh={refresh} goesAway={next ?? true}
      send={async (reason) => {
        results.current = (await client('runs.settle', { params: { area }, body: { runs: [...runs], reason } })).results
      }}
      failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard && !isChosen ? 'shell.notDone' : 'runs.behind.settle.unsure')}</Notice>)}
      said={() => note() ?? t('runs.behind.settle.done', { count: runs.length })} onDone={() => onDone(note())}
    >
      <p className="text-label">{t('runs.behind.settle.what')}</p>
    </ReasonDialog>
  )
}
