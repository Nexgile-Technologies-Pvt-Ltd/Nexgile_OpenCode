import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert } from 'lucide-react'
import { Info_Alert } from '@/components/info'
import { PartLoading } from '@/components/ui/part-loading'
import { Button } from '@/components/ui/button'
import type { Meanwhile } from '@/hooks/useMeanwhile'
import { cn } from '@/lib/utils'

// The viewer colours the code of every language: nobody waits for it who has not asked for the difference
const ShikiDiffViewer = React.lazy(() => import('@/components/shiki/ShikiDiffViewer').then(part => ({ default: part.ShikiDiffViewer })))

interface ChangedMeanwhileProps<T> {
  meanwhile: Meanwhile<T>
  /** What it is, as text: for "Show the difference" */
  text: (value: T) => string
  /** Names the kind of text for its colours */
  filePath?: string
  className?: string
}

/**
 * Somebody else saved what this form changes, or deleted it, while the person was typing (`useMeanwhile`). It stands
 * beside Save, which waits until they chose: both changes in one where they do not touch the same, their own, or the
 * newer one.
 */
export function ChangedMeanwhile<T>({ meanwhile, text, filePath = 'text.md', className }: ChangedMeanwhileProps<T>) {
  const { t } = useTranslation()
  const [isShown, setShown] = React.useState(false)
  const id = React.useId()
  const { theirs, both } = meanwhile
  const isOpen = theirs !== null
  React.useEffect(() => { if (!isOpen) setShown(false) }, [isOpen])
  if (!theirs) return null
  const theirsNow = theirs.value
  return (
    <Info_Alert variant="info" icon={<CircleAlert aria-hidden="true" />} className={cn('min-w-0', className)} data-testid="changed-meanwhile">
      <div role="alert">
        <Info_Alert.Title>{t(theirsNow === null ? 'changedMeanwhile.deleted' : 'changedMeanwhile.changed')}</Info_Alert.Title>
        <Info_Alert.Description>
          {t(theirsNow === null ? 'changedMeanwhile.deletedHint' : both !== null ? 'changedMeanwhile.fits' : 'changedMeanwhile.sameLines')}
        </Info_Alert.Description>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {theirsNow === null ? (
          <Button type="button" size="sm" variant="secondary" onClick={meanwhile.keepMine}>{t('changedMeanwhile.putBack')}</Button>
        ) : (
          <>
            {both !== null && <Button type="button" size="sm" variant="primary" onClick={meanwhile.keepBoth}>{t('changedMeanwhile.keepBoth')}</Button>}
            <Button type="button" size="sm" variant="secondary" onClick={meanwhile.keepMine}>{t('changedMeanwhile.keepMine')}</Button>
            <Button type="button" size="sm" variant="secondary" onClick={meanwhile.takeTheirs}>{t('changedMeanwhile.takeTheirs')}</Button>
            <Button type="button" size="sm" variant="ghost" aria-expanded={isShown} aria-controls={id} onClick={() => setShown(now => !now)}>
              {t(isShown ? 'changedMeanwhile.hideDifference' : 'changedMeanwhile.showDifference')}
            </Button>
          </>
        )}
      </div>
      {isShown && theirsNow !== null && (
        <div id={id} className="mt-2 min-w-0" data-testid="changed-meanwhile-difference">
          <p className="mb-1 text-label-sm text-secondary">{t('changedMeanwhile.differenceHint')}</p>
          <div className="max-h-[40vh] min-w-0 overflow-auto rounded-md border border-subtle bg-background">
            <React.Suspense fallback={<PartLoading />}>
              <ShikiDiffViewer original={text(theirsNow)} modified={text(meanwhile.mine)} filePath={filePath} diffStyle="unified" />
            </React.Suspense>
          </div>
        </div>
      )}
    </Info_Alert>
  )
}
