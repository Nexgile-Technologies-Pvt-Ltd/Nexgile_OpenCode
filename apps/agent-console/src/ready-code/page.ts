/** The page as others open it: its code and its texts come when somebody goes there. */
import { withLateTexts } from '../i18n/index.ts'

export const READY_CODE = { path: 'ready-code', load: async () => (await withLateTexts(import('./pages/UseFromProgram.tsx'), 'readyCode')).UseFromProgram }
