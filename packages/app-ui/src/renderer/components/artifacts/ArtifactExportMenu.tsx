/**
 * The Export menu's items (ART-36, #269), shared by the viewer, the chat card and the gallery:
 * Download (the content as its own file), each format (Save as…), then **Add to project
 * Library** (a copy that names the artifact and version; only for an artifact of a project) and
 * **Save to folder…** (a folder the person picks), each listing the formats again.
 *
 * The menus are Radix dropdowns with their own item components, so they are passed in.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Download, FolderInput, Globe, Library, Link2, Send, Upload } from 'lucide-react'
import type { ArtifactConfig } from '@nexgile/core/types'
import { artifactProjectId } from '@nexgile/shared/artifacts/retention'
import type { ArtifactExportDestination } from '@nexgile/shared/artifacts/export-formats'
import type { ArtifactExporter } from './artifact-exporters'

type ItemProps = { onSelect?: (event: Event) => void; disabled?: boolean; children?: React.ReactNode } & Record<`data-${string}`, string | undefined>

export interface ArtifactExportMenuParts {
  Item: React.ComponentType<ItemProps>
  Separator: React.ComponentType
  Sub: React.ComponentType<{ children?: React.ReactNode }>
  SubTrigger: React.ComponentType<{ children?: React.ReactNode } & Record<`data-${string}`, string | undefined>>
  SubContent: React.ComponentType<{ children?: React.ReactNode }>
}

export interface ArtifactExportMenuItemsProps {
  parts: ArtifactExportMenuParts
  artifact: Pick<ArtifactConfig, 'type' | 'language' | 'provenance' | 'owner'>
  /** The formats the policy offers (`allowedArtifactExportersFor`). */
  exporters: ArtifactExporter[]
  /** Download (the content as its own file), when the policy offers its extension. */
  download?: { extension: string; run: () => void }
  disabled?: boolean
  onExport: (exporterId: string, destination: ArtifactExportDestination) => void
  /** ART-41: Send a copy… (a .nexgile-artifact file), when the policy lets copies leave */
  share?: () => void
  /** SHW-3: gives it an address that others open while the workspace sleeps, where the host can */
  putOnline?: () => void
  /** ART-41: Publish to Claude, for a type that draws as a page; `reason` says why it is unavailable */
  publish?: { reason?: string; published?: boolean; run: () => void }
}

export function ArtifactExportMenuItems({ parts, artifact, exporters, download, disabled, onExport, share, putOnline, publish }: ArtifactExportMenuItemsProps) {
  const { t } = useTranslation()
  const { Item, Separator, Sub, SubTrigger, SubContent } = parts
  const label = (exporter: ArtifactExporter) => t(exporter.labelKey, exporter.labelValues?.(artifact) ?? {})
  const offering = (destination: ArtifactExportDestination) => exporters.filter(e => e.destinations?.includes(destination))
  const inProject = Boolean(artifactProjectId(artifact as ArtifactConfig))
  const toLibrary = inProject ? offering('library') : []
  const toFolder = offering('folder')

  return (
    <>
      {download && (
        <Item disabled={disabled} onSelect={() => download.run()}>
          <Download />
          {t('artifacts.viewer.downloadAs', { extension: download.extension })}
        </Item>
      )}
      {exporters.map(exporter => (
        <Item key={exporter.id} disabled={disabled} onSelect={() => onExport(exporter.id, 'download')} data-export-id={exporter.id}>
          <Upload />
          {label(exporter)}
        </Item>
      ))}
      {(toLibrary.length > 0 || toFolder.length > 0) && <Separator />}
      {toLibrary.length > 0 && (
        <Sub>
          <SubTrigger data-testid="artifact-export-to-library">
            <Library />
            {t('artifacts.export.toLibrary')}
          </SubTrigger>
          <SubContent>
            {toLibrary.map(exporter => (
              <Item key={exporter.id} disabled={disabled} onSelect={() => onExport(exporter.id, 'library')} data-export-library-id={exporter.id}>
                {label(exporter)}
              </Item>
            ))}
          </SubContent>
        </Sub>
      )}
      {toFolder.length > 0 && (
        <Sub>
          <SubTrigger data-testid="artifact-export-to-folder">
            <FolderInput />
            {t('artifacts.export.toFolder')}
          </SubTrigger>
          <SubContent>
            {toFolder.map(exporter => (
              <Item key={exporter.id} disabled={disabled} onSelect={() => onExport(exporter.id, 'folder')} data-export-folder-id={exporter.id}>
                {label(exporter)}
              </Item>
            ))}
          </SubContent>
        </Sub>
      )}
      {(share || putOnline || publish) && <Separator />}
      {putOnline && (
        <Item disabled={disabled} onSelect={() => putOnline()} data-testid="artifact-put-online">
          <Link2 />
          {t('artifacts.share.putOnline')}
        </Item>
      )}
      {share && (
        <Item disabled={disabled} onSelect={() => share()} data-testid="artifact-send-copy">
          <Send />
          {t('artifacts.share.sendCopyMenu')}
        </Item>
      )}
      {publish && (
        <Item
          disabled={disabled || Boolean(publish.reason)}
          onSelect={() => publish.run()}
          data-testid="artifact-publish-claude"
          data-unavailable={publish.reason ? 'true' : undefined}
        >
          <Globe />
          <span className="flex min-w-0 flex-col">
            <span>{publish.published ? t('artifacts.share.republish') : t('artifacts.share.publish')}</span>
            {publish.reason && <span className="text-label-sm text-tertiary" data-testid="artifact-publish-claude-reason">{publish.reason}</span>}
          </span>
        </Item>
      )}
    </>
  )
}
