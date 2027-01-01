/** How many entries of the map stand on a source (CMP-3), with the way to them. */
import { useTranslation } from 'react-i18next'
import type { CompanySource } from '@nexgile/platform-client'
import { LINK } from '../../cloud/looks'
import { formatNumber } from '../../format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { entriesOfSource } from '../paths'

export function Entries({ source: { key, otherKeys, entries } }: { source: Pick<CompanySource, 'key' | 'otherKeys' | 'entries'> }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  if (entries === null || entries === 0) return t('companyMap.sources.noEntries')
  const counted = t('companyMap.sources.entries', { count: entries, number: formatNumber(entries) })
  // the list of the entries looks for one key, and after two were joined some entries name the one and some the other
  return otherKeys.length > 0 ? counted : <ShellLink href={entriesOfSource(slug, key)} className={LINK} data-entries-of={key}>{counted}</ShellLink>
}
