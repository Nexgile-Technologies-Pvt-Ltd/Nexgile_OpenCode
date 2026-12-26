/** The knowledge files a list is made from (SCP-1), or the notes of an upgrade (IMP-9), in the order they are read: a search, what it finds, and the chosen ones. */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_LIMITS } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ChoiceList, useChoices } from '../sources/SourceTarget'
import { fileChoices } from '../sources/choices'
import { whyEmpty } from './model'
import type { DemandsClient } from './parts'

export interface ChosenFile {
  id: string
  name: string
}

/** `projectId` null: only the organisation's own files that count in every project (SCP-7). */
export function FilePicker({ client, orgId, projectId, files, limit, busy, fault, onFiles }: {
  client: Pick<DemandsClient, 'call'>
  orgId: string
  projectId: string | null
  files: readonly ChosenFile[]
  /** Other than for a list: how many files there can be, and what is said then. */
  limit?: { max: number; full: string }
  busy: boolean
  fault: string | null
  onFiles(files: ChosenFile[]): void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const load = useMemo(() => (q: string) => fileChoices(client, { orgId, projectId }, q, t), [client, orgId, projectId, t])
  const { state, retry } = useChoices(load, query)
  const isFull = files.length >= (limit?.max ?? DEMAND_LIMITS.filesPerList)
  const taken = new Set(files.map((f) => f.id))
  const left = { ...state, items: state.items.filter((f) => !taken.has(f.id)) }
  return (
    <div className="flex min-w-0 flex-col gap-3" data-demand-files={files.length}>
      {files.length > 0 && (
        <ol className="flex min-w-0 flex-col gap-1" aria-label={t('specs.demands.files.chosen')}>
          {files.map((f) => (
            <li key={f.id} className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border px-2 py-1 text-label-sm" data-demand-file={f.id}>
              <span className="min-w-0 wrap-anywhere" dir="auto">{f.name}</span>
              <SecondaryButton className="h-7 shrink-0 px-2 text-label-sm" disabled={busy} onClick={() => onFiles(files.filter((x) => x.id !== f.id))} aria-label={t('specs.demands.files.removeOf', { name: f.name })}>{t('specs.demands.files.remove')}</SecondaryButton>
            </li>
          ))}
        </ol>
      )}
      {isFull ? (
        <p className="text-label-sm text-foreground/70">{limit?.full ?? t('specs.demands.files.full', { max: DEMAND_LIMITS.filesPerList })}</p>
      ) : (
        <ChoiceList
          name="file"
          searchLabel={t(files.length === 0 ? 'specs.demands.files.search' : 'specs.demands.files.another')}
          listLabel={t('specs.sources.add.fileList')}
          query={query}
          state={left}
          empty={t({ taken: 'specs.demands.files.noMore', nothing: 'specs.sources.add.nothing', none: 'specs.sources.add.noFiles' }[whyEmpty(query, state.items.length)])}
          fault={fault}
          onQuery={setQuery}
          onChoose={(id) => {
            const file = state.items.find((f) => f.id === id)
            if (file) onFiles([...files, { id, name: file.text }])
          }}
          onRetry={retry}
        />
      )}
    </div>
  )
}
