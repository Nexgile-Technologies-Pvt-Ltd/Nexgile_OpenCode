/**
 * `/try-models?runtime=…&package=…&agent=…&area=…&models=…` (MDL-4, docs/agents/try-a-draft.md): the link of the Console of a Runtime to a new conversation with
 * these models.
 */
import { useMemo } from 'react'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import type { StudioClient } from '../home-store'
import { studioProjectPath } from '../paths'
import { packageOfLink, queryOfStart, startOf } from './place'
import { ProjectOfLink } from './project-of-link'

export function TryLinkPage({ client = platform }: Partial<ShellPageProps> & { client?: StudioClient }) {
  const search = useShellSearch()
  const [start, of] = useMemo(() => {
    const read = startOf(search)
    return [read, read && packageOfLink(search)]
  }, [search])
  return <ProjectOfLink client={client} of={of} what="try" pathOf={(orgSlug, projectId) => studioProjectPath(orgSlug, projectId, 'try', queryOfStart(start!))} />
}
