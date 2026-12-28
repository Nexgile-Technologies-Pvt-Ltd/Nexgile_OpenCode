/**
 * **Download as Word or PDF** (SGN-3): which of the two, and what goes into the file beside the accepted text (nothing is
 * ticked at first), then the file being made, then its download, which also starts by itself once. The file is a job of the server: closing the
 * dialog does not stop it, and a page's file or a parity plan's tells the person when it is ready.
 *
 * `DocumentFileDialogHost` stands once in the Specs area and opens for `openFileDialog`.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, DOCUMENT_FILE_FORMATS, ONE_PAGE_PAPERS, type CombinedDownloadModule, type DocumentFileFormat, type DocumentFilePart, type OnePagePaper, type PlatformClient, type SpecDocumentFile } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { FileProgress } from './FileProgress'
import { useVariantChoice } from '../variants/VariantChoice'
import { askForFile, fileDownloadPath, fileProblem, isFinished, isOfCommonText, partsFor, refusedAtOnce, startDownload, useFileDialogRequest, usualPaper, variantsOf, type FileDialogRequest, type FileTarget } from './model'
import { useDocumentFile } from './useDocumentFile'

type FileClient = Pick<PlatformClient, 'call'>

const FORMAT_KEYS: Record<DocumentFileFormat, string> = { docx: 'specs.docFiles.format.docx', pdf: 'specs.docFiles.format.pdf' }

/** Comments and suggestions are Word's own there; a PDF shows them. */
const PART_KEYS: Record<DocumentFilePart, { label: string; hint: Record<DocumentFileFormat, string> }> = {
  comments: { label: 'specs.docFiles.include.comments', hint: { docx: 'specs.docFiles.include.commentsHint', pdf: 'specs.docFiles.include.commentsHintPdf' } },
  suggestions: { label: 'specs.docFiles.include.suggestions', hint: { docx: 'specs.docFiles.include.suggestionsHint', pdf: 'specs.docFiles.include.suggestionsHintPdf' } },
  approvals: { label: 'specs.docFiles.include.approvals', hint: { docx: 'specs.docFiles.include.approvalsHint', pdf: 'specs.docFiles.include.approvalsHint' } },
  sources: { label: 'specs.docFiles.include.sources', hint: { docx: 'specs.docFiles.include.sourcesHint', pdf: 'specs.docFiles.include.sourcesHint' } },
}

const MODULE_KEYS: Record<CombinedDownloadModule, string> = {
  requirements: 'specs.repo.combined.requirements',
  specs: 'specs.repo.combined.allDocuments',
  product: 'specs.docFiles.file.of.product',
  design: 'specs.docFiles.file.of.design',
  complete: 'specs.repo.combined.complete',
}

const PAPER_KEYS: Record<OnePagePaper, string> = { a4: 'specs.docFiles.pages.a4', letter: 'specs.docFiles.pages.letter' }

/** The parts that carry people's names: the dialog says so once one is ticked. */
const NAMES: ReadonlySet<DocumentFilePart> = new Set(['comments', 'suggestions', 'approvals'])

export interface FileChoicesProps {
  target: FileTarget
  format: DocumentFileFormat
  include: ReadonlySet<DocumentFilePart>
  module: CombinedDownloadModule | undefined
  disabled: boolean
  /** SCP-10: the choice of a variant, in a project that has some; and whether one is chosen. */
  variant?: { field: ReactNode; isChosen: boolean }
  /** PGE-7: the paper on whose one page everything is to stand; null: as many pages as the text needs. Only of a document written for one page. */
  onePage?: OnePagePaper | null
  onOnePage?(paper: OnePagePaper | null): void
  onFormat(format: DocumentFileFormat): void
  onInclude(part: DocumentFilePart, on: boolean): void
  onModule(module: CombinedDownloadModule): void
}

/** What goes into the file (unit tests render it with `react-dom/server`). */
export function FileChoices({ target, format, include, module, disabled, variant, onePage = null, onOnePage, onFormat, onInclude, onModule }: FileChoicesProps) {
  const { t } = useTranslation()
  const id = useId()
  // the text alone fits on one page
  const parts = onePage === null ? partsFor(target) : []
  const isOut = (part: DocumentFilePart) => variant?.isChosen === true && isOfCommonText(part)
  const modules = target.of === 'page' ? target.modules : []
  const folder = target.of === 'page' ? target.folder : undefined
  return (
    <>
      {folder && <p className="text-label-sm wrap-anywhere" data-document-file-folder="">{t('specs.docFiles.ofFolder', { folder: folder.title })}</p>}
      <fieldset disabled={disabled} className="flex flex-col gap-1 text-label-sm">
        <legend className="mb-1 font-medium">{t('specs.docFiles.format.label')}</legend>
        {DOCUMENT_FILE_FORMATS.map((f) => (
          <label key={f} className="flex items-center gap-2">
            <input type="radio" className="size-4 shrink-0 accent-accent-solid" name={`${id}-format`} checked={format === f} onChange={() => onFormat(f)} data-document-file-format={f} />
            {t(FORMAT_KEYS[f])}
          </label>
        ))}
      </fieldset>
      {onOnePage && (
        <fieldset disabled={disabled} className="flex flex-col gap-1 text-label-sm">
          <legend className="mb-1 font-medium">{t('specs.docFiles.pages.label')}</legend>
          {[...ONE_PAGE_PAPERS, null].map((paper) => (
            <label key={paper ?? 'any'} className="flex items-center gap-2">
              <input type="radio" className="size-4 shrink-0 accent-accent-solid" name={`${id}-pages`} checked={onePage === paper} onChange={() => onOnePage(paper)} data-document-file-pages={paper ?? 'any'} />
              {t(paper === null ? 'specs.docFiles.pages.any' : PAPER_KEYS[paper])}
            </label>
          ))}
        </fieldset>
      )}
      {modules.length > 1 && (
        <fieldset disabled={disabled} className="flex flex-col gap-1 text-label-sm">
          <legend className="mb-1 font-medium">{t('specs.docFiles.which')}</legend>
          {modules.map((m) => (
            <label key={m} className="flex items-center gap-2">
              <input type="radio" className="size-4 shrink-0 accent-accent-solid" name={`${id}-module`} checked={module === m} onChange={() => onModule(m)} data-document-file-module={m} />
              {t(folder && m === 'complete' ? 'specs.docFiles.wholeFolder' : MODULE_KEYS[m])}
            </label>
          ))}
        </fieldset>
      )}
      {variant?.field && (
        <div className="flex flex-col gap-1 text-label-sm">
          <span className="font-medium">{t('specs.variants.download.label')}</span>
          {variant.field}
          {parts.some(isOut) && <p id={`${id}-common`} className="text-foreground/70" data-document-file-common="">{t('specs.variants.download.common')}</p>}
        </div>
      )}
      {parts.length > 0 && (
        <fieldset disabled={disabled} className="flex flex-col gap-2 text-label-sm">
          <legend className="mb-1 font-medium">{t('specs.docFiles.include.label')}</legend>
          {parts.map((part) => (
            <label key={part} className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={include.has(part) && !isOut(part)}
                disabled={isOut(part)}
                onChange={(event) => onInclude(part, event.target.checked)}
                aria-labelledby={`${id}-${part}`}
                aria-describedby={isOut(part) ? `${id}-common` : `${id}-${part}-hint`}
                className="mt-0.5 size-4 shrink-0 accent-accent-solid"
                data-document-file-include={part}
              />
              <span className="flex min-w-0 flex-col">
                <span id={`${id}-${part}`}>{t(PART_KEYS[part].label)}</span>
                <span id={`${id}-${part}-hint`} className="text-foreground/70">{t(PART_KEYS[part].hint[format])}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {parts.some((p) => NAMES.has(p) && include.has(p) && !isOut(p)) && <p className="text-label-sm text-foreground/70" data-document-file-names="">{t('specs.docFiles.names')}</p>}
    </>
  )
}

export interface DocumentFileDialogProps {
  orgId: string
  target: FileTarget
  onClose(): void
  client?: FileClient
  /** Starts the download of a file that became ready (tests). */
  download?(href: string): void
}

export function DocumentFileDialog({ orgId, target, onClose, client = platform, download = startDownload }: DocumentFileDialogProps) {
  const { t } = useTranslation()
  const [format, setFormat] = useState<DocumentFileFormat>('docx')
  const [include, setInclude] = useState<ReadonlySet<DocumentFilePart>>(new Set())
  const isForOnePage = target.of === 'document' && target.onePage === true
  const [onePage, setOnePage] = useState<OnePagePaper | null>(() => (isForOnePage ? usualPaper() : null))
  const [module, setModule] = useState(target.of === 'page' ? target.modules[0] : undefined)
  const [asking, setAsking] = useState(false)
  const [asked, setAsked] = useState<SpecDocumentFile | null>(null)
  const [refusal, setRefusal] = useState<SpecsProblem | null>(null)
  const key = useRef(createIdempotencyKey())
  const { file, problem, retry } = useDocumentFile(client, orgId, asked?.id ?? null, asked)
  const now = asked && file?.id === asked.id ? file : asked
  const making = now !== null && !isFinished(now)
  const locked = asking || making || now?.status === 'ready'
  const variant = useVariantChoice(orgId, variantsOf(target), { client, disabled: locked, ...(target.of === 'page' && target.variant ? { start: target.variant } : {}), shown: target.of === 'document' })
  const downloaded = useRef<string | null>(null)

  useEffect(() => {
    if (now?.status !== 'ready' || downloaded.current === now.id) return
    downloaded.current = now.id
    download(fileDownloadPath(orgId, now.id))
  }, [now, orgId, download])

  async function start() {
    if (asking || (now && !isFinished(now))) return
    const tooMany = refusedAtOnce(target)
    setRefusal(tooMany)
    if (tooMany) return
    setAsking(true)
    try {
      setAsked(await askForFile(client, orgId, target, { format, include: partsFor(target).filter((p) => include.has(p)), ...(module ? { module } : {}), ...(onePage ? { onePage } : {}), variant: variant.codes }, key.current))
    } catch (error) {
      setAsked(null)
      setRefusal(fileProblem(error))
    } finally {
      // the next press asks for a new file
      key.current = createIdempotencyKey()
      setAsking(false)
    }
  }

  function toggle(part: DocumentFilePart, on: boolean) {
    setInclude((before) => {
      const next = new Set(before)
      if (on) next.add(part)
      else next.delete(part)
      return next
    })
  }

  return (
    <SettingsDialog
      name="document-file"
      wide
      title={t('specs.docFiles.title')}
      description={<p>{t(target.of === 'parity' ? 'specs.docFiles.descriptionParity' : target.of === 'cutover' ? 'specs.docFiles.descriptionCutover' : 'specs.docFiles.description')}</p>}
      busy={asking}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        void start()
      }}
      actions={
        now?.status === 'ready' ? (
          <>
            <SecondaryButton onClick={onClose} data-document-file-close="">{t('specs.docFiles.close')}</SecondaryButton>
            <a href={fileDownloadPath(orgId, now.id)} download className={PRIMARY_BUTTON_CLASS} data-document-file-download="">{t('specs.docFiles.download')}</a>
          </>
        ) : making ? (
          <SecondaryButton onClick={onClose} data-document-file-close="">{t('specs.docFiles.close')}</SecondaryButton>
        ) : (
          <>
            <SecondaryButton onClick={onClose} disabled={asking}>{t('specs.docFiles.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={asking} aria-disabled={asking} data-document-file-start="">
              {asking ? t('specs.docFiles.starting') : now?.status === 'failed' ? t('specs.docFiles.again') : t('specs.docFiles.start')}
            </PrimaryButton>
          </>
        )
      }
    >
      <FileChoices target={target} format={format} include={include} module={module} disabled={locked} variant={{ field: variant.field, isChosen: variant.codes.length > 0 }} onFormat={setFormat} onInclude={toggle} onModule={setModule} {...(isForOnePage ? { onePage, onOnePage: setOnePage } : {})} />
      <SpecsProblemNotice problem={refusal ?? problem} {...(refusal ? {} : { onRetry: retry })} />
      {now && !problem && <FileProgress file={now} mayClose={target.of === 'page' || target.of === 'parity' || target.of === 'cutover'} />}
    </SettingsDialog>
  )
}

/** Opens the dialog a button asked for; `place` is the address in the area, and leaving it closes the dialog. */
export function DocumentFileDialogHost({ place, client }: { place: string; client?: FileClient }) {
  const request = useFileDialogRequest()
  // a request from before this page is not for it
  const [seen, setSeen] = useState(request?.seq ?? 0)
  const [opened, setOpened] = useState<{ request: FileDialogRequest; place: string } | null>(null)
  if (request && request.seq !== seen) {
    setSeen(request.seq)
    setOpened({ request, place })
  }
  if (!opened || opened.place !== place) return null
  return <DocumentFileDialog key={opened.request.seq} orgId={opened.request.orgId} target={opened.request.target} onClose={() => setOpened(null)} {...(client ? { client } : {})} />
}
