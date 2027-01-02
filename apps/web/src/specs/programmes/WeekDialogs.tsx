/** The questions before the page of a week is written anew, sent or deleted (SGN-4.2). */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProgrammeWeek } from '@nexgile/platform-client'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { DeleteForGood, type DeleteForGoodProps } from '../components/DeleteForGood'
import { insideWeek } from '../inside'
import { programmeProblem } from './model'

interface Asked {
  onClose(): void
  onConfirm(): Promise<void>
}

export function WriteAgainDialog({ onClose, onConfirm }: Asked) {
  const { t } = useTranslation()
  return (
    <ConfirmDialog
      name="write-week-again"
      title={t('specs.programmes.weeks.againTitle')}
      description={<p>{t('specs.programmes.weeks.againIntro')}</p>}
      confirmLabel={t('specs.programmes.weeks.again')}
      busyLabel={t('specs.programmes.weeks.writing')}
      describe={programmeProblem}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  )
}

/** Numbers in the text that are none of this week's or the last one's: made up, or counted by somebody elsewhere. */
export function UnknownNumbers({ numbers }: { numbers: readonly string[] }) {
  const { t } = useTranslation()
  if (numbers.length === 0) return null
  return (
    <div className="flex flex-col gap-1 rounded-md border border-info/50 bg-info/10 px-3 py-2 text-label-sm" data-week-unknown-numbers={numbers.length}>
      <p>{t('specs.programmes.weeks.unknownNumbers')}</p>
      <p className="font-medium wrap-anywhere">{numbers.join(', ')}</p>
    </div>
  )
}

type ReadWeek = Pick<ProgrammeWeek, 'unknownNumbers' | 'version'>

export function SendWeekDialog({ week, date, onClose, onConfirm }: Pick<Asked, 'onClose'> & { week: ReadWeek; date: string; /** Sends the page as it was when the question was asked. */ onConfirm(read: ReadWeek): Promise<void> }) {
  const { t } = useTranslation()
  // the page behind the question reads itself again: what goes out is the text the person read
  const [read] = useState(week)
  return (
    <ConfirmDialog
      name="send-week"
      title={t('specs.programmes.weeks.sendTitle', { date })}
      description={<p>{t('specs.programmes.weeks.sendIntro')}</p>}
      confirmLabel={t('specs.programmes.weeks.sendConfirm')}
      busyLabel={t('specs.programmes.weeks.sending')}
      describe={programmeProblem}
      onClose={onClose}
      onConfirm={() => onConfirm(read)}
    >
      <UnknownNumbers numbers={read.unknownNumbers} />
    </ConfirmDialog>
  )
}

export function DeleteWeekDialog({ date, onClose, ...what }: Pick<Asked, 'onClose'> & Pick<DeleteForGoodProps<ProgrammeWeek>, 'row' | 'read' | 'remove' | 'onDeleted'> & { date: string }) {
  const { t } = useTranslation()
  return (
    <DeleteForGood
      name="delete-week"
      inside={insideWeek}
      title={t('specs.programmes.weeks.deleteTitle', { date })}
      description={() => <p>{t('specs.programmes.weeks.deleteIntro')}</p>}
      confirmLabel={t('specs.releases.delete.button')}
      busyLabel={t('specs.releases.delete.busy')}
      describe={programmeProblem}
      onClose={onClose}
      {...what}
    />
  )
}
