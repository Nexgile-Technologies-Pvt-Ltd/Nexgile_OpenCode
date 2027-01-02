/** The entry as the text of a file (CMP-4), for whoever keeps the map in Git or wants to copy it. It is folded in: nobody has to read it, and it is written when somebody opens it. */
import { Suspense, useState } from 'react'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { LoadingRows } from '../shell/LoadingState'
import { SUMMARY } from '../studio/layout'
import { useMapText } from '../studio/ontology/map-text'

const FileText = lazyPart(() => import('./FileText').then((code) => ({ default: code.FileText })))

export function AsFile({ entry }: { entry: Pick<CompanyMapEntry, 'kind' | 'content'> }) {
  const t = useMapText()
  const [isOpen, setOpen] = useState(false)
  return (
    <details className="min-w-0" data-entry-file="" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={SUMMARY}>{t('companyMap.asFile.title')}</summary>
      {isOpen && <Suspense fallback={<LoadingRows label={t('companyMap.loading')} className="mt-3" />}><FileText entry={entry} /></Suspense>}
    </details>
  )
}
