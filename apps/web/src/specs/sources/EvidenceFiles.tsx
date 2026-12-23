/**
 * RUL-1 step 6: how many of the files a feature's links cover hold code that a rule rests on, and which do not. For
 * information only: nothing is shown until it is known, nor when the feature links no file or its repository cannot be
 * read (the Code coverage panel of the Design page says why).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentCodeFiles, RequirementSource } from '@nexgile/platform-client'
import type { SourcesClient } from './store'

export function EvidenceFilesView({ files }: { files: DocumentCodeFiles | null }) {
  const { t } = useTranslation()
  const repositories = (files?.repositories ?? []).filter((r) => (r.files ?? 0) > 0)
  if (repositories.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-2 border-t border-border pt-3 text-label-sm" aria-label={t('specs.sources.files.label')} data-evidence-files={repositories.length}>
      {repositories.map((r) => {
        const without = r.files! - r.withEvidence!
        return (
          <li key={r.repositoryId} className="flex min-w-0 flex-col gap-1">
            <p className="min-w-0 break-words" data-evidence-files-of={r.repositoryId}>
              {t('specs.sources.files.count', { with: r.withEvidence, count: r.files! })}
              {repositories.length > 1 && <span className="text-foreground/70"> {r.fullName}</span>}
            </p>
            {without > 0 && (
              <details className="min-w-0">
                <summary className="w-fit cursor-pointer rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.sources.files.without', { count: without })}</summary>
                <ul className="mt-1 flex min-w-0 flex-col gap-0.5 font-mono" data-evidence-files-without={without}>
                  {r.without.map((path) => (
                    <li key={path} className="min-w-0 break-all">
                      {path}
                    </li>
                  ))}
                </ul>
                {without > r.without.length && <p className="text-foreground/70">{t('specs.sources.files.more', { count: without - r.without.length })}</p>}
              </details>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export interface EvidenceFilesProps {
  client: SourcesClient
  orgId: string
  documentId: string
  sources: readonly RequirementSource[]
}

/** The files that hold evidence, as one text: when it changes, the figure is read again. */
const evidenceKey = (sources: readonly RequirementSource[]): string =>
  [...new Set(sources.flatMap((s) => (s.code && s.code.state !== 'gone' && s.code.state !== 'wrong' ? [`${s.code.repositoryId} ${(s.code.now ?? s.code).path}`] : [])))].sort().join('\n')

export function EvidenceFiles({ client, orgId, documentId, sources }: EvidenceFilesProps) {
  const [files, setFiles] = useState<DocumentCodeFiles | null>(null)
  const key = evidenceKey(sources)
  useEffect(() => {
    let stale = false
    client.call('specs.sources.codeFiles', { params: { orgId, documentId } }).then(
      (found) => {
        if (!stale) setFiles(found)
      },
      // a figure for information: without it the tab is as good (what was shown stays)
      () => undefined,
    )
    return () => {
      stale = true
    }
  }, [client, documentId, key, orgId])
  return <EvidenceFilesView files={files} />
}
