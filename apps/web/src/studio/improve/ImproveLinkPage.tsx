/**
 * `/improve-agent?runtime=…&package=…` (EVA-4, docs/agents/improve.md): the link of the Console of a Runtime from the low marks of a round of judging to what goes
 * wrong most with the agents of this package.
 */
import { useMemo } from 'react'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { queryOf } from '../tests/place'
import { packageOfLink } from '../try/place'
import { ProjectOfLink } from '../try/project-of-link'

export function ImproveLinkPage({ client = platform }: Partial<ShellPageProps> & { client?: StudioClient }) {
  const search = useShellSearch()
  const of = useMemo(() => packageOfLink(search), [search])
  return <ProjectOfLink client={client} of={of} what="improve" pathOf={(orgSlug, projectId) => studioProjectPath(orgSlug, projectId, 'tests', queryOf({ page: 'improve' }))} />
}
