/** In the list of the tables of a project (FLW-4): that one comes from the library, and that a newer version of it is there. */
import { useTranslation } from 'react-i18next'
import type { StudioProjectDecisionTable } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Badge } from '../skills/parts'

export function CopyBadge({ of }: { of: StudioProjectDecisionTable | undefined }) {
  const { t } = useTranslation()
  if (of?.is !== 'copy' || of.version === null) return null
  const newer = of.table !== null && of.table.version !== null && of.table.version > of.version ? of.table.version : null
  return newer === null
    ? <Badge look="plain" data-table-copy={of.version}>{t('studio.tableLibrary.copy', { version: formatNumber(of.version) })}</Badge>
    : <Badge look="old" data-table-copy={of.version} data-table-newer={newer}>{t('studio.tableLibrary.copyOlder', { version: formatNumber(of.version), newer: formatNumber(newer) })}</Badge>
}
