/** DSI-3: the components that say they depend on a block, each a link to its page; nothing when there are none. */
import { useTranslation } from 'react-i18next'
import { ShellLink } from '../components/parts'
import { designComponentPath } from '../paths'

export function UsedBy({ orgSlug, projectKey, names }: { orgSlug: string; projectKey: string; names: readonly string[] }) {
  const { t } = useTranslation()
  if (names.length === 0) return null
  return (
    <p className="break-words text-label-sm" data-design-used-by={names.length}>
      <span className="font-medium">{t('specs.designDocs.blocks.usedBy')}: </span>
      {names.map((name, i) => (
        <span key={name}>
          {i > 0 && ', '}
          <ShellLink href={designComponentPath(orgSlug, projectKey, name)} className="underline underline-offset-2">{name}</ShellLink>
        </span>
      ))}
    </p>
  )
}
