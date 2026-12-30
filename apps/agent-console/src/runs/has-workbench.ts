/** Apart from `WorkbenchView.tsx`, which is loaded with the page about a workbench. */
import type { RunEventView } from './types.ts'

/** Whether a run has such a page at all. An agent can have a workbench in any step, and begins it with its first command. */
export const hasWorkbench = (steps: Readonly<Record<string, { kind: string }>>, events: readonly RunEventView[]): boolean =>
  Object.values(steps).some(({ kind }) => kind === 'workbench') || events.some(({ event }) => event.type === 'workbench.opened')
