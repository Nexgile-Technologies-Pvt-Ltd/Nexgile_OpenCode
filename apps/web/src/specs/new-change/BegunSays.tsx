/** What this person began to describe in this browser and nothing was made of yet, wherever they come from (QAL-1). */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { useSession } from '../../shell/session'
import { startChangePath } from '../paths'
import { projectAllows } from '../permissions'
import { begunChange } from './new-change'

/** What this person began in this browser, and nothing was made of it. Once the project has a page nobody can tell without the chat: it may be of that. */
export function useBegunChange({ project }: { project: Pick<SpecProjectDetail, 'id'> }): ReturnType<typeof begunChange> {
  const userId = useSession().session?.user.id ?? ''
  const [begun] = useState(() => begunChange(userId, project.id))
  return begun
}

/** One line with the way back to it: over folders without a requirement page, and where somebody was sent away for the code. */
export function BegunSays({ org, project }: { org: { slug: string }; project: Pick<SpecProjectDetail, 'id' | 'key'> }) {
  const { t } = useTranslation()
  const begun = useBegunChange({ project })
  if (!begun) return null
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm wrap-anywhere" data-begun-says="">
      <span>{begun.words === null ? `${t('specs.help.empty.requirements.begun.heading')}.` : t('specs.help.empty.requirements.begun.line', { words: begun.words })}</span>
      <ShellLink href={startChangePath(org.slug, project.key)} className="font-medium text-accent underline-offset-2 hover:underline" data-begun-change="">{t('specs.help.empty.requirements.begun.goOn')}</ShellLink>
    </p>
  )
}

/** The same where the code was connected, for who may make a page: that was a detour, and nothing else there leads back. */
export function BegunBefore({ org, project, client }: { org: { orgId: string; slug: string }; project: Pick<SpecProjectDetail, 'id' | 'key' | 'allowed'>; client: SpecsClient }) {
  const begun = useBegunChange({ project })
  return begun && projectAllows(project, 'spec.create') ? <WithoutPages org={org} project={project} client={client} /> : null
}
function WithoutPages({ org, project, client }: Parameters<typeof BegunBefore>[0]) {
  const { snapshot } = useProjectSpecs(org.orgId, project.id, client)
  return snapshot.status === 'ready' && snapshot.items.length === 0 && <BegunSays org={org} project={project} />
}
