/**
 * What the list of a project's work items reads before its rows, for `shell/read-ahead.ts`, which asks for it while the code of
 * the page is still on the way. They are no questions of the shell: it fetches this file at the address of the list only, whose page needs
 * the routes of Specs for its rows in any case (`shell/api-routes.ts`).
 */
import type { PlatformClient, WorkItemGroups, WorkItemPhases } from '@nexgile/platform-client'
// where their routes are
import '../page-code'

export interface ListQuestions {
  phases(): Promise<WorkItemPhases>
  /** The counts of the list By phase without a filter. */
  phaseGroups(): Promise<WorkItemGroups>
}

export const listQuestions = (client: Pick<PlatformClient, 'call'>, orgId: string, projectId: string): ListQuestions => ({
  phases: () => client.call('specs.phases.list', { params: { orgId, projectId } }),
  phaseGroups: () => client.call('specs.workItems.groups', { params: { orgId, projectId }, query: { groupBy: 'phase' } }),
})
