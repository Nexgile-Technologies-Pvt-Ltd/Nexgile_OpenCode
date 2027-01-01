/** With which version of the company map an answer was worked out (CMP-7), and the way to what counted then. Nothing for an answer that does not rest on the map. */
import { useTranslation } from 'react-i18next'
import type { CompanyMapVersionMark } from '@nexgile/platform-client'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../../studio/ontology/parts'
import { mapPath } from '../paths'
import { THUMB, versionsQuery } from './place'
import { versionInText } from './words'

/** `isShort`: one of a list, where the version alone says enough. `asksTheMap`: asked again, it counts as the map says it then, and not as on the day when it was kept. */
export default function WorkedOutWith({ slug, version, isShort = false, asksTheMap = false }: { slug: string; version: CompanyMapVersionMark | undefined; isShort?: boolean; asksTheMap?: boolean }) {
  const { t } = useTranslation()
  if (!version) return null
  const name = versionInText(t, version)
  const href = mapPath(slug, 'versions', versionsQuery({ to: version.at }))
  if (isShort) return <span className="text-secondary" data-map-version={version.number ?? version.at}>{t('companyMap.versions.with')} <ShellLink href={href} className={LINK}>{name}</ShellLink></span>
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-label-sm text-secondary" data-map-version={version.number ?? version.at}>
      <span className="wrap-anywhere">{t(asksTheMap ? 'companyMap.versions.keptWith' : 'companyMap.versions.workedOut', { version: name })}</span><ShellLink href={href} className={`${LINK} ${THUMB}`}>{t('companyMap.versions.then')}</ShellLink>
    </p>
  )
}
