/** The versions of a project, or what is different between two of them (STU-7). Everything is in the address, see `pairOf`. */
import { useMemo } from 'react'
import { platform } from '../../shell/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useShellSearch } from '../../shell/router'
import { useGap } from '../gaps'
import type { ProjectViewProps } from '../project/views'
import { pairOf } from './comparison'
import { ComparisonPage } from './ComparisonPage'
import { VersionList } from './VersionList'

export default function VersionsView({ project, version, files, read }: ProjectViewProps) {
  const org = useCurrentOrg()
  const query = new URLSearchParams(useShellSearch())
  const hasLocks = useGap('org', org.orgId) && !org.personal
  const pair = pairOf(query, version)
  const { model } = read.package
  const newest = useMemo(() => ({ version, files, model }), [version, files, model])
  const at = { client: platform, orgId: org.orgId, orgSlug: org.slug, projectId: project.id }
  return pair ? <ComparisonPage key={`${pair.of ?? ''} ${pair.from} ${pair.to}`} {...at} pair={pair} query={query} newest={newest} /> : <VersionList {...at} newest={version} lockIds={hasLocks ? (project.locks ?? []).map(({ id }) => id).join(' ') : null} />
}
