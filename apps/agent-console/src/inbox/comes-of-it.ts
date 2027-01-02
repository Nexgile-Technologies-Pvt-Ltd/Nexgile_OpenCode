/** What would come of a yes, with the texts that only a change of a ready connection needs. A start does not load it. */
import { withLateTexts } from '../i18n/index.ts'

export const COMES_OF_IT = { path: 'inbox/comes', load: async () => (await withLateTexts(import('./pages/ComesOfIt.tsx'), 'content.kind', 'files', 'inbox.comes', 'inbox.files', 'inbox.values')).ComesOfIt }
