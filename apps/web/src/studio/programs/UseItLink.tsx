/** "Use it from a program" where a workflow or an agent is open (TLK-3): the way to its page, while the part is on in the organisation. */
import { useTranslation } from 'react-i18next'
import { Braces } from 'lucide-react'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { useGap } from '../gaps'
import { studioUseItPath } from '../paths'
import type { UsedKind } from './use-it'

/** `name`: of the agent, where several of them stand beside each other. */
export function UseItLink({ projectId, kind, id, name, className }: { projectId: string; kind: UsedKind; id: string; name?: string; className: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  if (!useGap('opn', org.orgId)) return null
  return (
    <ShellLink href={studioUseItPath(org.slug, projectId, { kind, name: id })} className={className} data-use-it={`${kind}/${id}`}>
      <Braces aria-hidden="true" className="size-4 shrink-0" />{name === undefined ? t('studio.useIt.title') : t('studio.useIt.titleOf', { name })}
    </ShellLink>
  )
}
