/** The document's newest job on an open page, also one that somebody else, another tab or an automation starts meanwhile. */
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { useProjectEventsOf } from '../design-docs/links-store'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import type { AgentJobStore } from './store'

/** Whether an event says that a job of the document changed. A job without a document, such as a check of the whole spec, may concern it. */
export const isJobEventOf = (event: Pick<ProjectEvent, 'type' | 'documentId'>, documentId: string): boolean =>
  event.type === 'agent_job.changed' && (event.documentId === undefined || event.documentId === documentId)

export function useJobEvents(ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'shared' | 'projectEvents'>, store: Pick<AgentJobStore, 'load'>): void {
  useProjectEventsOf(ctx.orgId, eventsProjectOf(ctx), (event) => isJobEventOf(event, ctx.documentId), () => void store.load(true))
}
