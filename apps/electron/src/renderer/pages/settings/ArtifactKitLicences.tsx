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
import type { ArtifactKitManifest } from '@nexgile/shared/artifacts/kit-catalog'
import kitManifest from '../../../../resources/artifact-kit/manifest.json'

const manifest = kitManifest as ArtifactKitManifest

export function ArtifactKitLicences() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const entries = manifest.files

  return (
    <>
      <SettingsRow label={t('settings.about.licences')} description={t('settings.about.licencesDesc', { count: entries.length })}>
        <Button variant="secondary" size="md" aria-expanded={open} aria-controls="artifact-kit-licences" onClick={() => setOpen(value => !value)}>
          {open ? t('settings.about.licencesHide') : t('settings.about.licencesShow')}
        </Button>
      </SettingsRow>
      {open && (
        <div id="artifact-kit-licences" data-testid="artifact-kit-licences" className="max-h-80 overflow-y-auto border-t border-border/50 px-4 py-2">
          <table className="w-full text-left text-label-sm">
            <caption className="sr-only">{t('settings.about.licences')}</caption>
            <thead className="text-tertiary">
              <tr>
                <th scope="col" className="py-1 pr-3 font-medium">{t('settings.about.licencesComponent')}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t('settings.about.licencesVersion')}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t('settings.about.licencesLicence')}</th>
                <th scope="col" className="py-1 font-medium">{t('settings.about.licencesFile')}</th>
              </tr>
            </thead>
            <tbody className="text-secondary">
              {entries.map(entry => (
                <tr key={entry.file} data-kit-file={entry.file} className="border-t border-border/30">
                  <td className="py-1 pr-3">
                    {entry.name}
                    {entry.contains?.length ? (
                      <div data-kit-contains className="text-tertiary">
                        {t('settings.about.licencesIncludes', { packages: entry.contains.join(', ') })}
                      </div>
                    ) : null}
                  </td>
                  <td className="py-1 pr-3 tabular-nums">{entry.version}</td>
                  <td className="py-1 pr-3">{entry.license}</td>
                  <td className="py-1 font-mono text-tertiary">kit:{entry.file}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
