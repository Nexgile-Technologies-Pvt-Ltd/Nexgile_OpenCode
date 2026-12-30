/**
 * A page of the settings that is open while a colleague changes the same settings. It follows by itself: who reads old settings believes
 * them, and who changes one of them decides on what is no longer there. The server tells of each change in the events of the project.
 */
import { useProjectEventsOf } from '../design-docs/links-store'

/** `verbs`: what stands in the history of the project for these settings (one that ends with a dot: all that begin with it). `read` gets them again, without a sign of loading. */
export function useChangedSettings(orgId: string, projectId: string | null, verbs: readonly `specs.${string}`[], read: () => void): void {
  useProjectEventsOf(orgId, projectId, ({ verb }) => verbs.some((one) => (one.endsWith('.') ? verb.startsWith(one) : verb === one)), read)
}
