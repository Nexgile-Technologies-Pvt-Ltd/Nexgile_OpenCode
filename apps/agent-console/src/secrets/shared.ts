/** What the pages of connections, models, channels, addresses and memory show of the secrets of the area. It has its own code and texts, which come when such a page is there. */
import { withLateTexts } from '../i18n/index.ts'

export const SHARED_SECRET = { path: 'secrets/shared', load: async () => (await withLateTexts(import('./pages/SharedSecret.tsx'), 'changes', 'secrets')).SharedSecret }
export const SHARED_CHOICE = { path: 'secrets/choice', load: async () => (await withLateTexts(import('./pages/SharedChoice.tsx'), 'secrets')).SharedChoice }
