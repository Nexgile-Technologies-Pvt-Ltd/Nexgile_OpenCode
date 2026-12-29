/**
 * The form **Mark as do not touch** of a page (MAP-5): once in the frame of a project, for whoever may add an entry to the open points.
 * It opens when something on the page asks for it (`marking.ts`), and is loaded then.
 */
import { Suspense, useEffect } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows, seesLess } from '../permissions'
import { askToMark, offerMarking, useToMark } from './marking'

const MarkDialog = lazyPart(() => import('./MarkDialog').then((m) => ({ default: m.MarkDialog })))

export function MarkHost({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const points = useFlag('specs.open_points', org.orgId)
  const oddities = useFlag('specs.oddities', org.orgId)
  const isOffered = points && oddities && projectAllows(project, 'document.comment') && !seesLess(project)
  useEffect(() => (isOffered ? offerMarking(project.id) : undefined), [isOffered, project.id])
  const asked = useToMark()
  if (!isOffered || !asked) return null
  return (
    <Suspense>
      <MarkDialog org={org} project={project} client={client} asked={asked} onClose={() => askToMark(null)} />
    </Suspense>
  )
}
