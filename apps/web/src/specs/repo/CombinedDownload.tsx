/**
 * **Download as one file** (EDT-6): a page's documents as one Markdown file with a title, the date and a table of
 * contents (`specs.downloads.combined`; the server joins them, apps/platform-api/src/specs/repo-sync/combined.ts).
 *
 * - The Specs page offers the requirements of its specs, or all their documents; while a filter is on, only the specs
 *   the filter shows (`specIds`), and nothing while it shows none or the list is still loading. The Product and Design
 *   pages offer their documents.
 * - DOC-7: without a filter the Specs page also offers the complete specification: the project's documents and every
 *   spec's, in the order of its folders. `folderId` is one folder of it (`contents/PartDownloads.tsx`).
 * - The answer is read with the platform client, then saved through a download link (`saveBlobAs`), so a refusal is a
 *   sentence on the page rather than a file holding an error. The button is busy until the file is saved, and a second
 *   click meanwhile sends nothing.
 * - SCP-10: in a project with variants, `variant` is the one whose text the file holds (`useVariantChoice`).
 * - More specs than one file holds (200) is said at once, without a request; the server's own limits (200 specs, 2,000
 *   documents, 50 MB) have their sentence too.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { REPO_SYNC_LIMITS, type CombinedDownloadModule, type PlatformClient } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { codeOf, detailNumber, detailString } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { SpecsProblemNotice } from '../components/parts'
import { DocumentFileButton } from '../doc-files'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { useVariantChoice } from '../variants/VariantChoice'

export type CombinedDownloadClient = Pick<PlatformClient, 'download'>

/** The name the answer's `Content-Disposition` gives, else `<project key>-<module>.md`. */
export function combinedFileName(header: string | null, projectKey: string, module: CombinedDownloadModule): string {
  const named = header ? /filename="([^"/\\]+)"/.exec(header)?.[1] : undefined
  return named ?? `${projectKey.toLowerCase()}-${module}.md`
}

/** The sentence for a failed download: the limits of one file have their own, the rest are the Specs sentences. */
export function combinedProblem(error: unknown): SpecsProblem {
  if (codeOf(error) === 'limit_reached') {
    const limit = detailString(error, 'limit')
    const max = detailNumber(error, 'max')
    if (limit === 'specs_per_download') return { key: 'specs.repo.combined.tooManySpecs', values: { max: max ?? REPO_SYNC_LIMITS.specsPerTransfer } }
    if (limit === 'documents_per_download') return { key: 'specs.repo.combined.tooManyDocuments', values: { max: max ?? REPO_SYNC_LIMITS.filesPerTransfer } }
    if (limit === 'download_bytes') return { key: 'specs.repo.combined.tooLarge' }
  }
  return specsProblem(error)
}

export interface CombinedRequest {
  orgId: string
  projectId: string
  projectKey: string
  module: CombinedDownloadModule
  specIds?: readonly string[] | undefined
  folderId?: string | undefined
  variant?: readonly string[] | undefined
}

/** More specs than one file holds: said without a request. */
export function tooManySpecs(specIds: readonly string[] | undefined): SpecsProblem | null {
  return specIds && specIds.length > REPO_SYNC_LIMITS.specsPerTransfer ? { key: 'specs.repo.combined.tooManySpecs', values: { max: REPO_SYNC_LIMITS.specsPerTransfer } } : null
}

/** The file of `specs.downloads.combined` and its name; throws the client's error. */
export async function fetchCombined(client: CombinedDownloadClient, request: CombinedRequest): Promise<{ blob: Blob; fileName: string }> {
  const { orgId, projectId, projectKey, module, specIds, folderId, variant } = request
  const query = { module, ...(specIds ? { specIds: specIds.join(',') } : {}), ...(folderId ? { folderId } : {}), ...(variant?.length ? { variant: variant.join(',') } : {}) }
  const res = await client.download('specs.downloads.combined', { params: { orgId, projectId }, query })
  return { blob: await res.blob(), fileName: combinedFileName(res.headers.get('content-disposition'), projectKey, module) }
}

export interface CombinedDownloadProps {
  orgId: string
  projectId: string
  projectKey: string
  module: CombinedDownloadModule
  /** The specs the page's filter shows (Specs page), or undefined for every one. */
  specIds?: readonly string[] | undefined
  /** SCP-10: the variant whose text the file holds; none for the common text. */
  variant?: readonly string[] | undefined
  /** The button's words (default "Download as one file"). */
  label?: string
  disabled?: boolean
  describedBy?: string
  client?: CombinedDownloadClient
  /** Saves the file (tests); a download link by default. */
  save?(blob: Blob, fileName: string): void
}

export function CombinedDownloadButton({ orgId, projectId, projectKey, module, specIds, variant, label, disabled = false, describedBy, client = platform, save = saveBlobAs }: CombinedDownloadProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function download() {
    if (running.current || disabled) return
    const tooMany = tooManySpecs(specIds)
    setProblem(tooMany)
    if (tooMany) return
    running.current = true
    setBusy(true)
    try {
      const file = await fetchCombined(client, { orgId, projectId, projectKey, module, specIds, variant })
      save(file.blob, file.fileName)
    } catch (error) {
      if (mounted.current) setProblem(combinedProblem(error))
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-2" data-combined-download-wrap={module}>
      <SecondaryButton
        onClick={() => void download()}
        disabled={disabled || busy}
        aria-disabled={disabled || busy}
        aria-busy={busy}
        aria-describedby={describedBy}
        data-combined-download={module}
        data-busy={busy ? '' : undefined}
      >
        {busy ? t('specs.repo.combined.preparing') : label ?? t('specs.repo.combined.button')}
      </SecondaryButton>
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}

/**
 * The Specs page's: the requirements (or bugfix) documents of the specs, or all their documents, and without a filter the
 * complete specification. `specIds` is undefined without a filter; with one, the ids it shows.
 */
export function SpecsCombinedDownload({ orgId, projectId, projectKey, specIds, ready, client }: { orgId: string; projectId: string; projectKey: string; specIds: readonly string[] | undefined; ready: boolean; client?: CombinedDownloadClient }) {
  const { t } = useTranslation()
  const id = `combined-download-${projectId}`
  const none = specIds !== undefined && specIds.length === 0
  const variant = useVariantChoice(orgId, projectId, { disabled: !ready || none })
  return (
    <div className="flex flex-wrap items-start gap-2 text-label-sm" role="group" aria-labelledby={id} data-combined-download-group="specs">
      <span id={id} className="self-center font-medium">
        {specIds === undefined ? t('specs.repo.combined.specsAll') : t('specs.repo.combined.specsShown', { count: specIds.length })}
      </span>
      {variant.field}
      {specIds === undefined && <CombinedDownloadButton orgId={orgId} projectId={projectId} projectKey={projectKey} module="complete" variant={variant.codes} label={t('specs.repo.combined.complete')} disabled={!ready} {...(client ? { client } : {})} />}
      <CombinedDownloadButton orgId={orgId} projectId={projectId} projectKey={projectKey} module="requirements" specIds={specIds} variant={variant.codes} label={t('specs.repo.combined.requirements')} disabled={!ready || none} {...(client ? { client } : {})} />
      <CombinedDownloadButton orgId={orgId} projectId={projectId} projectKey={projectKey} module="specs" specIds={specIds} variant={variant.codes} label={t('specs.repo.combined.allDocuments')} disabled={!ready || none} {...(client ? { client } : {})} />
      <DocumentFileButton orgId={orgId} target={{ of: 'page', projectId, modules: specIds === undefined ? ['complete', 'requirements', 'specs'] : ['requirements', 'specs'], specIds, variant: variant.codes }} disabled={!ready || none} />
    </div>
  )
}
