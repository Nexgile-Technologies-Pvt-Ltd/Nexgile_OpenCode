/** The field with its texts. A page with the button to stop something does not bring them along: it is near to the most that a page may weigh. */
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import type { UntilFieldProps } from './UntilField.tsx'

const PAGE = { path: 'agents/until', load: async () => (await withLateTexts(import('./UntilField.tsx'), 'agents.stop.until')).UntilField }

export const OpenUntilField = (props: UntilFieldProps) => <OpenPage<UntilFieldProps> page={PAGE} {...props} />
