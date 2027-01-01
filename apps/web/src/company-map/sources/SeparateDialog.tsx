/** "It was a mistake" (CMP-3): a way is taken from a source again, with the source that it came with. */
import { useTranslation } from 'react-i18next'
import type { CompanySource, CompanySourceWay } from '@nexgile/platform-client'
import { Refused } from '../../cloud/data/parts'
import { useStep } from '../../cloud/use-step'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { apart, shortName } from '../../shell/display'
import { placeOfWay, sourceProblem } from './words'

export function SeparateDialog({ source, way, onClose, onSeparate }: { source: CompanySource; way: CompanySourceWay; onClose(): void; onSeparate(): Promise<void> }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const { part, kind, connectionId, name } = way
  const about = part
    ? t('companyMap.sources.separate.part', { name: apart(shortName(part.name)) })
    : t(kind === 'runtime' ? 'companyMap.sources.separate.runtime' : connectionId === null ? 'companyMap.sources.separate.gone' : 'companyMap.sources.separate.cowork')
  return (
    <SettingsDialog
      name="separate-source" wide busy={busy} onClose={onClose} title={t('companyMap.sources.separate.title', { name: apart(shortName(source.name)) })}
      description={<><p className="font-medium wrap-anywhere">{t('companyMap.sources.ways.as', { place: placeOfWay(way, t), name: apart(shortName(name)) })}</p><p>{about}</p></>}
      onSubmit={() => run(async () => { await onSeparate(); onClose() })}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-separate-now="">{t(busy ? 'companyMap.sources.separate.busy' : 'companyMap.sources.separate.button')}</PrimaryButton></>}
    >
      <Refused error={error} describe={sourceProblem} />
    </SettingsDialog>
  )
}
