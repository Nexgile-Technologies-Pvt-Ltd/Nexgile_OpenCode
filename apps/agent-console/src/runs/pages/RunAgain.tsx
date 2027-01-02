/** A step that failed can run again: the button for it, and why there is none. Few runs have failed, so their code and texts come when one has. */
import { withLateTexts } from '../../i18n/index.ts'
import { maySee } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import type { RunAgainProps, WhyNotProps } from './AgainButton.tsx'

const BUTTON = { path: 'runs/again', load: async () => (await withLateTexts(import('./AgainButton.tsx'), 'agents.problem', 'runs.again', 'runs.asker', 'runs.fact', 'runs.problem')).AgainButton }
const WHY_NOT = { path: 'runs/why-not', load: async () => (await withLateTexts(import('./AgainButton.tsx'), 'agents.problem', 'runs.again', 'runs.asker', 'runs.fact', 'runs.problem')).WhyNot }

/** There is no button while something else has to be done before: `WhyNotAgain` says what. */
export function RunAgain(props: RunAgainProps) {
  const from = props.known.data?.goesOnFrom
  return from && !from.after && maySee({ needs: 'runs.retry_step' }, props.area.roles) ? <OpenPage<RunAgainProps> page={BUTTON} {...props} /> : null
}

export const WhyNotAgain = (props: WhyNotProps) => (props.run.state === 'failed' ? <OpenPage<WhyNotProps> page={WHY_NOT} {...props} /> : null)
