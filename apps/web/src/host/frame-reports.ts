/**
 * The frame problem reports that development and test builds keep on the window for the end-to-end
 * tests (WEB-13, `frames.ts`). A module of its own so that a production build, where `frames.ts`
 * never calls it, leaves it out entirely, source map included (`build/guards.ts` fails a production
 * chunk that names the global).
 */
import type { FrameProblemReport } from '@nexgile/ui/frames'

/** The global the end-to-end tests read. */
export const FRAME_REPORTS_GLOBAL = '__nexgileWebFrameReports'

export type FrameReportsWindow = { [FRAME_REPORTS_GLOBAL]?: FrameProblemReport[] }

/** A fresh report list on `target` (default: the window), or null without one. */
export function keepFrameReports(target?: FrameReportsWindow): FrameProblemReport[] | null {
  const where = target ?? (typeof window === 'undefined' ? undefined : (window as unknown as FrameReportsWindow))
  if (!where) return null
  const reports: FrameProblemReport[] = []
  where[FRAME_REPORTS_GLOBAL] = reports
  return reports
}
