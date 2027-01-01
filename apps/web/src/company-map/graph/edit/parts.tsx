/** Small parts of the dialogs in which somebody changes the map (GRF-2). */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { LoadingStatus } from '../../../shell/LoadingState'
import { detailString } from '../../../shell/errors'
import type { Known } from './use-known'

/** What people wrote, in the quotes of the language of the page. */
export const quoted = (t: TFunction, text: string): string => t('companyMap.graph.edit.quoted', { text })

/** So much hangs on an entry that no page could show what becomes of it. */
const TOO_MUCH = 'company_map_texts'
export function ReadingStatus({ known: { error, again } }: { known: Known }) {
  const { t } = useTranslation()
  const place = useRef<HTMLDivElement>(null)
  // a dialog opens before there is anything to fill in, so the focus is on Cancel then
  useEffect(() => {
    const dialog = place.current?.closest('dialog')
    return () => {
      const isWaiting = dialog?.open && (isFocusLost() || document.activeElement === dialog || document.activeElement?.closest('button, dialog')?.matches('button'))
      if (isWaiting) dialog.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled])')?.focus()
    }
  }, [])
  if (error === null) return <div ref={place}><LoadingStatus>{t('companyMap.graph.edit.reading')}</LoadingStatus></div>
  const isTooMuch = detailString(error, 'limit') === TOO_MUCH
  return (
    <div ref={place} className="flex min-w-0 flex-col items-start gap-2" data-edit-failed="">
      <Notice>{t(isTooMuch ? 'companyMap.graph.edit.tooMuch' : 'companyMap.graph.edit.notRead')}</Notice>
      {!isTooMuch && <SecondaryButton onClick={again}>{t('companyMap.failed.again')}</SecondaryButton>}
    </div>
  )
}
/** There is more in an entry than this person may see, so whatever they wrote would write over something that they do not know. */
export function ClosedNote({ names }: { names?: string }) {
  const { t } = useTranslation()
  return <Notice tone="info"><p data-edit-closed="">{names === undefined ? t('companyMap.refused.more') : t('companyMap.graph.edit.closed', { names })}</p></Notice>
}
