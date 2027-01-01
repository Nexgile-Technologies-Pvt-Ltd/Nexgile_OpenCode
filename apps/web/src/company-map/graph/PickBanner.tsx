/** Above the picture or the list while somebody is asked for another box: what to press now, and how to get out of it. */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'

/** A screen reader says nothing of a place that comes together with its words, so they come right after it. */
const SOON_MS = 80

export function PickBanner({ is, text, problem, onStop, children }: { is: string; text: string; /** What they pressed is none. */ problem?: string | false; onStop(): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const [said, setSaid] = useState('')
  const now = problem || text
  useEffect(() => {
    const soon = setTimeout(() => setSaid(now), SOON_MS)
    return () => clearTimeout(soon)
  }, [now])
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-map-picking={is}>
      <p dir="auto" className="min-w-0 flex-1 basis-60 wrap-anywhere">
        {text}
        {problem && <strong className="block font-medium">{problem}</strong>}
      </p>
      <p role="status" className="sr-only">{said}</p>
      {children}
      <SecondaryButton className="gap-1.5" onClick={onStop} data-pick-stop=""><X aria-hidden="true" className="size-4" />{t('common.cancel')}</SecondaryButton>
    </div>
  )
}
