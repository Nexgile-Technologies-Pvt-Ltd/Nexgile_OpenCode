/** The end of a pause in a dialog. What is not loaded yet does not hold up whoever stops something: until then it has no end. */
import { OpenPage } from '../../shell/OpenPage.tsx'
import type { UntilFieldProps } from './UntilField.tsx'

export interface End {
  /** Null: until somebody takes it away. */
  until: string | null
  isWrong: boolean
}
export const NO_END: End = { until: null, isWrong: false }

const PAGE = { path: 'agents/end', load: async () => (await import('./OpenUntilField.tsx')).OpenUntilField }

export const PauseEnd = (props: UntilFieldProps) => <OpenPage<UntilFieldProps> page={PAGE} {...props} />
