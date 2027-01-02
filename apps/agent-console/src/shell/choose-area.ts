/** `lost`: the name of an area in which this window has seen the person. They had a role there a moment ago, and have none now. */
import { withLateTexts } from '../i18n/index.ts'

export const CHOOSE_AREA = { path: 'choose-area', load: async () => (await withLateTexts(import('./ChooseArea.tsx'), 'elsewhere', 'shell.areas')).ChooseArea }
