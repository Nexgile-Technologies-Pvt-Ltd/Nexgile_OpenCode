import { useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'

export interface UnseenProps {
  /** False: the case had its run already. */
  isNew: boolean
}

/** After a start: the run goes on, and whoever began it does not find it, because their roles do not see the class of its case. */
export function Unseen({ isNew }: UnseenProps) {
  const { t } = useTexts()
  return (
    <Notice kind={isNew ? 'good' : undefined} title={t(isNew ? 'classes.start.unseen' : 'classes.start.there')}>
      {t('classes.start.unseen.more')}
    </Notice>
  )
}
