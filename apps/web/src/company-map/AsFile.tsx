/** The entry as the text of a file (CMP-4), for whoever keeps the map in Git or wants to copy it. It is folded in: nobody has to read it. */
import { useMemo } from 'react'
import { bytesOfDraft } from '@nexgile/agent-spec/files'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapEntry } from '@nexgile/platform-client'
import { SUMMARY } from '../studio/layout'
import { useMapText } from '../studio/ontology/map-text'
import { CopyIt } from '../settings/pages/cloud-sign-in/parts'
import { fileOfText } from './write/package'

export function AsFile({ entry: { kind, content } }: { entry: Pick<CompanyMapEntry, 'kind' | 'content'> }) {
  const t = useMapText()
  const text = useMemo(() => new TextDecoder().decode(bytesOfDraft(fileOfText(kind), content)), [kind, content])
  return (
    <details className="min-w-0" data-entry-file="">
      <summary className={SUMMARY}>{t('companyMap.asFile.title')}</summary>
      <div className="mt-3 flex min-w-0 flex-col items-start gap-2">
        <pre dir="ltr" tabIndex={0} aria-label={t('companyMap.asFile.title')} className="max-h-96 w-full min-w-0 overflow-auto rounded-md border border-border bg-sunken px-3 py-2.5 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{written(text)}</pre>
        <CopyIt name={t('companyMap.asFile.title')} value={text}>{t('common.copy')}</CopyIt>
      </div>
    </details>
  )
}
