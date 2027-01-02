/** What a run was started with, while its events say nothing yet: on its own page, and for whoever decides whether the many runs of one sender go on. */
import { OutsideBox, Values } from '../../inbox/pages/Values.tsx'
import { useAnswer, useTexts } from '../../state/console.tsx'
import type { Times } from '../times.ts'

export interface BroughtProps {
  area: string
  run: string
  times: Times
  /** Above it, where it is not plain which run is meant. */
  title?: string
}

export function Brought({ area, run, times, title }: BroughtProps) {
  const { t } = useTexts()
  const { data } = useAnswer('runs.brought', { params: { area, run } })
  if (!data) return null
  if (data.input === null) return <p className="text-label">{t('runs.brought.hidden')}</p>
  return (
    <OutsideBox source={title ?? t('runs.brought')} note={t('inbox.fromOutside')}>
      <Values value={data.input} fields={data.fields} times={times} />
    </OutsideBox>
  )
}
