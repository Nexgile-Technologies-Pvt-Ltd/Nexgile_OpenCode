/** What stands under "more" on a card in a conversation. A start does not load it: it comes once the card stands there. */
import { withLateTexts } from '../i18n/index.ts'

export const MORE_TO_KNOW = { path: 'inbox/more', load: async () => (await withLateTexts(import('./pages/MoreToKnow.tsx'), 'content.kind', 'files', 'inbox.changes', 'inbox.data', 'inbox.files', 'inbox.now', 'inbox.values', 'inbox.why', 'runs.content')).MoreToKnow }
