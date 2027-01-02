/** What is planned for one connection or for an area. Its code comes with the page on which it stands. */
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import type { PauseCardProps } from './pages/PauseCard.tsx'

const PAGE = { path: 'pauses', load: async () => (await withLateTexts(import('./pages/PauseCard.tsx'), 'agents.stop', 'agents.stop.covers', 'pauses')).PauseCard }

export const Pauses = (props: PauseCardProps) => <OpenPage<PauseCardProps> page={PAGE} {...props} />
