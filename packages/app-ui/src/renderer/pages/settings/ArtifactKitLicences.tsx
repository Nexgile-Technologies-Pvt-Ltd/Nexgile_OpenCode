/**
 * Settings → About → Licences (ART-09, #242): every component of the bundled artifact kit (the libraries,
 * stylesheets and fonts pages load as `kit:<file>`), with its version and licence, read from the kit's
 * manifest.json, the same list the kit: protocol serves from. A file built from several packages (the app
 * libraries, ART-66) names the others it includes, each with its version and licence.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { SettingsRow } from '@/components/settings'
import { useSplitHeaderTable } from '@/components/ui/split-header-table'
import { cn } from '@/lib/utils'
import type { ArtifactKitManifest } from '@nexgile/shared/artifacts/kit-catalog'
import kitManifest from '../../../../../../apps/electron/resources/artifact-kit/manifest.json'

const manifest = kitManifest as ArtifactKitManifest

/** The columns: their header's words and the padding after each (the last has none) */
const COLUMNS = [
  { key: 'settings.about.licencesComponent', after: 'pr-3' },
  { key: 'settings.about.licencesVersion', after: 'pr-3' },
  { key: 'settings.about.licencesLicence', after: 'pr-3' },
  { key: 'settings.about.licencesFile', after: '' },
] as const

export function ArtifactKitLicences() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const entries = manifest.files
  // The header stays above the rows and their scrollbar starts below it (see useSplitHeaderTable)
  const split = useSplitHeaderTable(open ? 'open' : 'closed')

  return (
    <>
      <SettingsRow label={t('settings.about.licences')} description={t('settings.about.licencesDesc', { count: entries.length })}>
        <Button variant="secondary" size="md" aria-expanded={open} aria-controls="artifact-kit-licences" onClick={() => setOpen(value => !value)}>
          {open ? t('settings.about.licencesHide') : t('settings.about.licencesShow')}
        </Button>
      </SettingsRow>
      {open && (
        <div id="artifact-kit-licences" data-testid="artifact-kit-licences" role="table" aria-label={t('settings.about.licences')} className="border-t border-border/50 text-left text-label-sm">
          <div ref={split.headerScrollRef} className="overflow-hidden border-b border-border/30 px-4">
            <table ref={split.headerTableRef} role="presentation" className="table-fixed">
              <colgroup>
                {COLUMNS.map(column => <col key={column.key} />)}
              </colgroup>
              <thead role="rowgroup" className="text-tertiary">
                <tr role="row">
                  {COLUMNS.map(column => (
                    <th key={column.key} role="columnheader" className={cn('pb-1 pt-3 font-medium', column.after)}>{t(column.key)}</th>
                  ))}
                </tr>
              </thead>
            </table>
          </div>
          <div ref={split.bodyScrollRef} className="max-h-80 overflow-y-auto px-4 pb-2">
            <table ref={split.bodyTableRef} role="presentation" className="w-full">
              {/* Never seen: makes each column as wide as its header needs */}
              <thead aria-hidden="true">
                <tr data-measure-row="" className="invisible">
                  {COLUMNS.map(column => (
                    <th key={column.key} className={cn('py-0 font-medium', column.after)}>
                      <div className="h-0 overflow-hidden">{t(column.key)}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup" className="text-secondary">
                {entries.map(entry => (
                  <tr key={entry.file} role="row" data-kit-file={entry.file} className="border-t border-border/30 first:border-t-0">
                    <td role="cell" className="py-1 pr-3">
                      {entry.name}
                      {entry.contains?.length ? (
                        <div data-kit-contains className="text-tertiary">
                          {t('settings.about.licencesIncludes', { packages: entry.contains.join(', ') })}
                        </div>
                      ) : null}
                    </td>
                    <td role="cell" className="py-1 pr-3 tabular-nums">{entry.version}</td>
                    <td role="cell" className="py-1 pr-3">{entry.license}</td>
                    <td role="cell" className="py-1 font-mono text-tertiary">kit:{entry.file}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}
