/** What was done in other systems under a number. Its code and words come when somebody looks for one. */
import type { AreaOfMe } from '../../pages/index.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'

const FOUND = { path: 'runs/actions', load: async () => (await withLateTexts(import('./ActionsFound.tsx'), 'runs.actions')).ActionsFound }

export const ActionsOfNumber = (props: { area: AreaOfMe; number: string }) => <OpenPage page={FOUND} {...props} isQuiet />
