import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { FileSpreadsheet, FileText, Presentation } from 'lucide-react'
import { cn } from '../../lib/utils'
import { IsolatedFrame } from '../frames/IsolatedFrame'
import { usePlatform } from '../../context/PlatformContext'
import { formatFileSize, officeFileKind, type OfficeFileKind } from './office-files'

/**
 * A card per Office file a turn wrote (ART-44, #277): name, type, size and a first-page thumbnail,
 * with Open. The thumbnail is the same read-only page the preview draws (converted in the main
 * process, cached by digest), shown small in a frame with no scripts. Opening goes through the
 * app's file opener, which previews an Office file in the app.
 */

const KIND: Record<OfficeFileKind, { icon: typeof FileText; label: string; tint: string }> = {
  docx: { icon: FileText, label: 'Word', tint: 'text-info' },
  xlsx: { icon: FileSpreadsheet, label: 'Excel', tint: 'text-success' },
  pptx: { icon: Presentation, label: 'PowerPoint', tint: 'text-accent' },
}

/** The thumbnail frame draws the page this wide and scales it down to the card. */
const PAGE_WIDTH = 800
const CARD_WIDTH = 224
const THUMB_HEIGHT = 126

type Preview = { status: 'loading' } | { status: 'ready'; html: string; size: number } | { status: 'error' }

/** The page with its scrollbars hidden: a thumbnail shows the top of the first page only. */
const THUMB_STYLE = '<style>html,body{overflow:hidden!important}</style>'

function thumbnailPage(html: string): string {
  const head = html.search(/<\/head>/i)
  return head >= 0 ? html.slice(0, head) + THUMB_STYLE + html.slice(head) : THUMB_STYLE + html
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

function OfficeFileCard({ path }: { path: string }) {
  const { t } = useTranslation()
  const { onOpenFile, onPreviewOfficeFile } = usePlatform()
  const kind = officeFileKind(path) ?? 'docx'
  const { icon: Icon, label, tint } = KIND[kind]
  const [preview, setPreview] = React.useState<Preview>({ status: onPreviewOfficeFile ? 'loading' : 'error' })

  React.useEffect(() => {
    if (!onPreviewOfficeFile) return
    let stale = false
    setPreview({ status: 'loading' })
    onPreviewOfficeFile(path)
      .then(result => {
        if (!stale) setPreview(result.ok ? { status: 'ready', html: result.html, size: result.size } : { status: 'error' })
      })
      .catch(() => { if (!stale) setPreview({ status: 'error' }) })
    return () => { stale = true }
  }, [path, onPreviewOfficeFile])

  const scale = CARD_WIDTH / PAGE_WIDTH
  const open = () => onOpenFile?.(path)

  return (
    <div
      data-office-file={path}
      data-testid="office-file-card"
      className="flex flex-col overflow-hidden rounded-[10px] bg-background shadow-minimal"
      style={{ width: CARD_WIDTH }}
    >
      <button
        type="button"
        onClick={open}
        aria-label={t('chat.officeFiles.open', { name: fileName(path) })}
        className="relative block overflow-hidden border-b border-foreground/5 bg-foreground/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        style={{ height: THUMB_HEIGHT }}
      >
        {preview.status === 'ready' ? (
          // The document's own paper, drawn at page width and scaled to the card
          // eslint-disable-next-line craft-styles/no-raw-palette-colors -- the document's own paper
          <div className="absolute inset-0 bg-white">
            <IsolatedFrame
              sandbox=""
              scripts={false}
              component="OfficeFileCards"
              html={thumbnailPage(preview.html)}
              title={fileName(path)}
              tabIndex={-1}
              aria-hidden
              data-testid="office-file-thumbnail"
              className="pointer-events-none block border-0 origin-top-left"
              style={{ width: PAGE_WIDTH, height: THUMB_HEIGHT / scale, transform: `scale(${scale})` }}
            />
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            <Icon className={cn('size-8 opacity-60', tint)} aria-hidden />
          </div>
        )}
      </button>
      <div className="flex items-center gap-2 px-2.5 py-2">
        <Icon className={cn('size-4 shrink-0', tint)} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[0.8125rem] font-medium text-foreground" title={path}>{fileName(path)}</div>
          <div className="truncate text-[0.6875rem] text-foreground/65" data-testid="office-file-meta">
            {preview.status === 'ready' ? `${label} · ${formatFileSize(preview.size)}` : label}
          </div>
        </div>
        <button
          type="button"
          onClick={open}
          className="h-6 shrink-0 rounded-[6px] px-2 text-[0.75rem] text-foreground/70 bg-foreground/[0.05] hover:bg-foreground/[0.09] hover:text-foreground transition-colors cursor-pointer"
        >
          {t('chat.officeFiles.openShort')}
        </button>
      </div>
    </div>
  )
}

export function OfficeFileCards({ paths }: { paths: readonly string[] }) {
  const { t } = useTranslation()
  if (paths.length === 0) return null
  return (
    <div role="group" aria-label={t('chat.officeFiles.label')} className="flex flex-wrap gap-2">
      {paths.map(path => <OfficeFileCard key={path} path={path} />)}
    </div>
  )
}
