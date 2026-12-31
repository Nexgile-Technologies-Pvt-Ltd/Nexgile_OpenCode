/** The files of a point, each to be saved with a press (GRD-3). */
import { useTranslation } from 'react-i18next'
import { Download } from 'lucide-react'
import type { StudioRulePaper } from '@nexgile/platform-client'
import { formatBytes } from '../../../format'
import { saveBlobAs } from '../../../settings/audit-export'
import { FOCUS } from '../../changes/parts'
import { useStep } from '../../release/parts'
import { Refused } from '../parts'
import type { Steps } from './PapersPage'
import { papersProblem } from './words'

/** Saves it under the name that it came with. Nothing of it is ever shown in the page. */
export function useSaveFile({ client, orgId, set }: Pick<Steps, 'client' | 'orgId' | 'set'>) {
  const { busy, error, run } = useStep(undefined, papersProblem)
  const save = ({ id, name }: StudioRulePaper) => void run(id, async () => {
    const res = await client.download('studio.rulePapers.file', { params: { orgId, set, fileId: id } })
    saveBlobAs(await res.blob(), name)
  })
  return { busy, error, save }
}

export function FileNames({ files, ...of }: Pick<Steps, 'client' | 'orgId' | 'set'> & { files: readonly StudioRulePaper[] }) {
  const { t } = useTranslation()
  const { busy, error, save } = useSaveFile(of)
  if (files.length === 0) return null
  return (
    <>
      <ul role="list" aria-label={t('studio.contentRules.papers.files')} className="flex min-w-0 flex-wrap gap-2">
        {files.map((file) => (
          <li key={file.id} className="min-w-0 max-w-full">
            <button
              type="button" onClick={() => save(file)} disabled={busy !== null} aria-label={t('studio.contentRules.papers.downloadWithSize', { name: file.name, size: formatBytes(file.bytes) })} data-paper={file.id}
              className={`${FOCUS} inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2 text-start text-label-sm hover:bg-fill-hover disabled:opacity-60 max-md:min-h-11`}
            >
              <Download aria-hidden="true" className="size-3.5 shrink-0 text-secondary" /><span dir="auto" className="min-w-0 wrap-anywhere">{file.name}</span>{' '}<span className="shrink-0 text-secondary tabular-nums">{formatBytes(file.bytes)}</span>
            </button>
          </li>
        ))}
      </ul>
      <Refused error={error} problemOf={papersProblem} />
    </>
  )
}
