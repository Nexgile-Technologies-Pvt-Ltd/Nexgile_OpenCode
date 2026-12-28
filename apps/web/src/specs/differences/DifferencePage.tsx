/**
 * The address of one difference between code and documents (DFT-1), which the comments of pull requests and the marks on documents
 * link. Until a difference has a page of its own (DFT-3) it leads to the project, whose home says what waits.
 */
import { useEffect } from 'react'
import { navigateShell } from '../../shell/router'
import { SkeletonRows } from '../components/parts'
import { WithProject } from '../pages/ProjectHomePage'
import { projectPath } from '../paths'

export default function DifferencePage({ projectKey }: { projectKey: string }) {
  return <WithProject projectKey={projectKey} render={(org, project) => <Onward to={projectPath(org.slug, project.key)} />} />
}

function Onward({ to }: { to: string }) {
  useEffect(() => navigateShell(to, { replace: true }), [to])
  return <SkeletonRows />
}
