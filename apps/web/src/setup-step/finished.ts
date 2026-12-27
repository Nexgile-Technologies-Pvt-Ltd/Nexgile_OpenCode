/**
 * The step that the person has just said they are done with (`FinishStep.tsx`), for the page that thanks them
 * (`SetupStepPage.tsx`). It is closed to them by then, so nothing can be read about it any more. Only this page load knows it.
 */
import type { MySetupHandover } from '@nexgile/platform-client'

export type FinishedStep = Pick<MySetupHandover, 'orgName' | 'askedBy'>

let last: FinishedStep | null = null

export const finishedStep = (): FinishedStep | null => last
export function rememberFinished(step: FinishedStep | null): void {
  last = step
}
