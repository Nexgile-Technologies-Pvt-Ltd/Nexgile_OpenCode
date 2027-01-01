/**
 * In a form that offers the people or the specs of a project to choose from: that they could not be read, with Retry. Nothing while all is
 * well. They belong to the page that reads the list (`useProjectMembers`, `useSpecsByName`), and a form in a window of it says it too.
 */
import { platform } from '../../shell/platform'
import { useListNotRead } from '../hooks/use-list-not-read'
import { specsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { membersStore } from '../project-people'
import { NotRead } from './choices'

interface OfProject {
  orgId: string
  projectId: string
  client?: SpecsClient | undefined
}

export function PeopleNotRead({ orgId, projectId, client = platform }: OfProject) {
  return <NotRead choices={useListNotRead(membersStore(client, orgId, projectId), 'people')} />
}

export function SpecsNotRead({ orgId, projectId, client = platform }: OfProject) {
  return <NotRead choices={useListNotRead(specsStore(orgId, projectId, client), 'specs')} />
}
